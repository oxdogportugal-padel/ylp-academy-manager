'use strict';
/**
 * Dated sessions — pure helpers.
 *
 * A class is a weekly template (Tuesday 19:00). A session is one dated
 * occurrence of it (Tuesday 9 December 19:00). Attendance, cancellations and
 * make-up classes all hang off sessions, and everything here works on plain
 * objects so it can be tested without a database. No imports, on purpose.
 *
 * Dates travel as YYYYMMDD integers (20261209) on the server and in the Data
 * Store — ZCQL compares them as numbers — and as "YYYY-MM-DD" strings in the
 * browser. Weekdays are 0 = Monday, as in Classes.DayOfWeek.
 */

/* The make-up rules are academy settings, not constants. These are the
   defaults for an academy that never chose. */
const MAKEUP_DEFAULTS = {
  makeupOnAbsence: 'excused',   // 'excused' | 'any' | 'none'
  makeupValidDays: 30           // days after the missed session it can be booked for
};
const ABSENCE_RULES = ['excused', 'any', 'none'];
const MARKS = ['present', 'absent', 'excused'];

function makeupRules(r) {
  const o = Object.assign({}, MAKEUP_DEFAULTS);
  if (r && ABSENCE_RULES.includes(r.makeupOnAbsence)) o.makeupOnAbsence = r.makeupOnAbsence;
  const v = Number(r && r.makeupValidDays);
  if (v >= 1 && v <= 365) o.makeupValidDays = Math.round(v);
  return o;
}

/* "2026-12-09" → 20261209; anything that is not a real calendar day → 0 */
function dint(s) {
  if (typeof s === 'number') return dint(ymd(s));
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return 0;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return 0;
  return +(m[1] + m[2] + m[3]);
}
/* 20261209 → "2026-12-09"; empty for nothing */
function ymd(n) {
  n = Number(n);
  if (!n) return '';
  const s = String(n);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}
function toUTC(n) { const s = String(n); return new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8))); }
function fromUTC(d) { return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); }
function addDays(n, k) { const d = toUTC(n); d.setUTCDate(d.getUTCDate() + k); return fromUTC(d); }
function weekday(n) { return (toUTC(n).getUTCDay() + 6) % 7; }

/* Today where the academy is, not where the server is. */
function todayIn(tz, now) {
  const at = now || new Date();
  try {
    return dint(new Intl.DateTimeFormat('en-CA', {
      timeZone: tz || 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(at));
  } catch (e) {
    return fromUTC(at);
  }
}

/* Every date from `from` to `to` (inclusive) that falls on `day`. */
function sessionDates(from, to, day) {
  const out = [];
  if (!from || !to || to < from) return out;
  for (let n = addDays(from, (day - weekday(from) + 7) % 7); n <= to; n = addDays(n, 7)) out.push(n);
  return out;
}

/* Does a closure cover this session? A closure names one class, one club, or
   (neither) the whole academy, over a date range. Dates here are integers. */
function closureFor(closures, cls, n) {
  return (closures || []).find((c) => n >= c.from && n <= c.to &&
    (c.classId ? c.classId === cls.id : (!c.venueId || c.venueId === cls.venueId))) || null;
}

/* What a mark earns: a make-up, and why — or nothing. Guests (players there on
   a make-up) never earn one; the caller only asks for the class's own players. */
function creditReason(status, rules) {
  const r = makeupRules(rules);
  if (r.makeupOnAbsence === 'none') return null;
  if (status === 'excused') return 'excused';
  if (status === 'absent' && r.makeupOnAbsence === 'any') return 'absent';
  return null;
}

/* Seats free in one session: capacity, less the class's own players, plus those
   of them already known to be away that day, less the guests booked into it
   (make-ups and trials). A guest who has since joined the class has a seat
   already. `attendance` rows and `makeups` use integer dates here; `paused`
   are the ids of players on a pause that day, who are away unless they came. */
function seatsLeft(cls, n, capacity, attendance, makeups, paused) {
  const roster = cls.playerIds || [];
  const marks = (attendance || []).filter((a) => a.classId === cls.id && a.date === n);
  const away = roster.filter((pid) => {
    const m = marks.find((a) => a.playerId === pid);
    return m ? m.status === 'absent' || m.status === 'excused' : (paused || []).includes(pid);
  }).length;
  const guests = (makeups || []).filter((m) => m.status === 'booked' && m.toClassId === cls.id && m.toDate === n &&
    !roster.includes(m.playerId)).length;
  return capacity - roster.length + away - guests;
}

/* The changes one attendance save makes, worked out before anything is
   written. `existing` are the session's stored marks, `credits` the make-ups
   that already came from this session, `marks` what the browser sent
   ({playerId: 'present'|'absent'|'excused'|''}). Only the class's own players
   and the guests booked into this session can be marked; "present" waits for
   the day itself. */
function planAttendance({ roster, guests, existing, credits, marks, date, today, rules, paused }) {
  const out = { insert: [], update: [], remove: [], creditAdd: [], creditRemove: [], refused: [] };
  const valid = makeupRules(rules).makeupValidDays;
  Object.keys(marks || {}).forEach((pid) => {
    const status = marks[pid] || '';
    const own = roster.includes(pid);
    if (!own && !guests.includes(pid)) { out.refused.push({ playerId: pid, why: 'not-in-session' }); return; }
    if (status && !MARKS.includes(status)) { out.refused.push({ playerId: pid, why: 'bad-mark' }); return; }
    if (status === 'present' && date > today) { out.refused.push({ playerId: pid, why: 'future' }); return; }

    const had = existing.find((a) => a.playerId === pid);
    if (!status) { if (had) out.remove.push(had.id); }
    else if (!had) out.insert.push({ playerId: pid, status });
    else if (had.status !== status) out.update.push({ id: had.id, status });

    if (!own) return;
    /* on a pause: they were not expected, so nothing is owed for it */
    const reason = (paused || []).includes(pid) ? null : creditReason(status, rules);
    const credit = credits.find((m) => m.playerId === pid && !m.closureId);
    if (reason && !credit) out.creditAdd.push({ playerId: pid, reason, expires: addDays(date, valid) });
    /* a corrected mark takes back a make-up nobody has used yet; a booked one stays */
    if (!reason && credit && credit.status === 'open') out.creditRemove.push(credit.id);
  });
  return out;
}

/* Make-ups owed when sessions are cancelled: one per player per affected
   session, unless that player already holds one for it or is on a pause. */
function planClosureCredits({ classes, from, to, have, today, rules, pauses }) {
  const valid = makeupRules(rules).makeupValidDays;
  const out = [];
  classes.forEach((cls) => {
    sessionDates(from, to, cls.day).forEach((n) => {
      const paused = pausedIds(pauses, n);
      (cls.playerIds || []).forEach((pid) => {
        if (paused.includes(pid)) return;
        if (have.some((m) => m.playerId === pid && m.fromClassId === cls.id && m.fromDate === n)) return;
        out.push({ playerId: pid, fromClassId: cls.id, fromDate: n, expires: addDays(Math.max(n, today), valid) });
      });
    });
  });
  return out;
}

/* A make-up the academy itself put back (it cancelled the session it was
   booked into, or removed the class) must still be usable: it gets the full
   number of days again, counted from the lost session, and never less than it
   already had. */
function renewExpiry(expires, lostOn, today, rules) {
  const fresh = addDays(Math.max(Number(lostOn) || 0, today), makeupRules(rules).makeupValidDays);
  return Math.max(Number(expires) || 0, fresh);
}

/* ── two people saving the same class ──
   The browser sends the class as it wants it (`want`) and as it was when that
   person opened it (`base`). Only what they changed is applied to what is
   stored now, so a colleague's change made in between survives. The roster
   merges player by player; every other detail as a whole (if both changed the
   same one, the last save wins). Without a base, `want` replaces what is
   stored. `others` says whether the stored class had moved on. */
const CLASS_FIELDS = ['venueId', 'coachId', 'field', 'day', 'start', 'duration', 'level', 'capacity'];
const same = (a, b) => String(a === null || a === undefined ? '' : a) === String(b === null || b === undefined ? '' : b);
const uniq = (ids) => Array.from(new Set((ids || []).map(String)));
function mergeClass(stored, want, base) {
  const from = base || stored;
  const out = {};
  let others = false;
  CLASS_FIELDS.forEach((f) => {
    const mine = base ? want[f] !== undefined && !same(want[f], from[f]) : true;
    out[f] = mine ? want[f] : stored[f];
    if (base && !same(stored[f], from[f])) others = true;
  });
  const now = uniq(stored.playerIds), had = uniq(from.playerIds);
  const wanted = want.playerIds === undefined ? had : uniq(want.playerIds);
  const removed = had.filter((p) => !wanted.includes(p));
  const added = wanted.filter((p) => !had.includes(p) && !now.includes(p));
  if (base && (now.some((p) => !had.includes(p)) || had.some((p) => !now.includes(p)))) others = true;
  out.playerIds = now.filter((p) => !removed.includes(p)).concat(added);
  return { record: out, added, removed, others };
}

/* How long dated history is kept, in months: an academy setting (0 = for
   good). Never under a year, which is what a player's card looks back on. */
const KEEP_MONTHS = 24;
function keepMonths(rules) {
  const raw = rules && rules.keepMonths, v = Number(raw);
  if (raw === undefined || raw === null || raw === '' || !Number.isFinite(v) || v < 0) return KEEP_MONTHS;
  return v === 0 ? 0 : Math.min(120, Math.max(12, Math.round(v)));
}
/* The last day old enough to go, or 0 when nothing ever does. */
function keepCutoff(rules, today) {
  const m = keepMonths(rules);
  if (!m) return 0;
  const d = toUTC(today), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - m);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return addDays(fromUTC(d), -1);
}

/* Weekly hours — of a club's courts or of a coach: [{day, from, to, courts}].
   Returns them clean and in order, or null when a line makes no sense or two
   overlap. `courts` is how many the club has; leave it out for a coach. */
function checkHours(list, courts) {
  if (!Array.isArray(list) || list.length > 100) return null;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/, out = [];
  for (const h of list) {
    if (!h || h.day === null || h.day === '') return null;
    const day = Number(h.day), from = String(h.from), to = String(h.to);
    if (![0, 1, 2, 3, 4, 5, 6].includes(day) || !time.test(from) || !time.test(to) || from >= to) return null;
    const line = { day, from, to };
    if (courts !== undefined) {
      line.courts = Number(h.courts);
      if (!Number.isInteger(line.courts) || line.courts < 1 || line.courts > courts) return null;
    }
    out.push(line);
  }
  out.sort((a, b) => a.day - b.day || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  return out.some((h, i) => i && out[i - 1].day === h.day && out[i - 1].to > h.from) ? null : out;
}

/* Substitutes that still mean something: [{id, classId, date (int), coachId}].
   One per session; a class that has since moved to another weekday, or a
   coach who now teaches it every week, leaves nothing to stand in for. */
function liveSubs(subs, classes, coachIds) {
  const seen = new Set();
  return (subs || []).filter((x) => {
    const k = classes.find((c) => c.id === x.classId), key = `${x.classId}|${x.date}`;
    if (!k || weekday(x.date) !== k.day || x.coachId === k.coachId || !coachIds.includes(x.coachId) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* Minutes since midnight in the academy's time zone. */
function minutesIn(tz, now) {
  const at = now || new Date();
  try {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Europe/Lisbon', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
    const v = (k) => Number(p.find((x) => x.type === k).value);
    return v('hour') * 60 + v('minute');
  } catch (e) {
    return at.getUTCHours() * 60 + at.getUTCMinutes();
  }
}
const mins = (hhmm) => Number(String(hhmm).slice(0, 2)) * 60 + Number(String(hhmm).slice(3, 5));
const ended = (k, n, today, now) => n < today || (n === today && mins(k.start) + k.duration <= now);

/* A class changed or deleted now: the first date the change counts for.
   Today, unless today's session has already been given. */
function changeFrom(k, today, now) {
  return k.day === weekday(today) && ended(k, today, today, now) ? addDays(today, 1) : today;
}
/* The first date a class created at that moment can have been given. */
function firstDate(k, created, minute) { return changeFrom(k, created, minute); }

/* Every session of a stretch of days that was not cancelled, and who gave it.
   `versions` are the classes as they were: {classId, venueId, coachId, day,
   start, duration, from, to} — `to` is 0 for a class as it is now. */
function givenSessions({ versions, closures, subs, from, to, today, now }) {
  const out = [], seen = new Set();
  for (const v of versions) {
    const last = v.to ? Math.min(to, v.to) : to;
    for (const n of sessionDates(Math.max(from, v.from), last, v.day)) {
      const key = `${v.classId}|${n}`;
      if (seen.has(key) || closureFor(closures, { id: v.classId, venueId: v.venueId }, n)) continue;
      seen.add(key);
      const sub = (subs || []).find((x) => x.classId === v.classId && x.date === n && x.coachId !== v.coachId);
      out.push({ classId: v.classId, venueId: v.venueId, date: n, start: v.start, duration: v.duration,
                 coachId: sub ? sub.coachId : v.coachId, coachName: (sub ? sub.coachName : v.coachName) || '',
                 capacity: v.capacity || 0,
                 insteadOf: sub ? v.coachId : null, insteadOfName: sub ? v.coachName || '' : '', done: ended(v, n, today, now) });
    }
  }
  return out.sort((a, b) => a.date - b.date || mins(a.start) - mins(b.start));
}

/* ── pauses: a player away for a while ──
   {playerId, from, to}, whole days, integer dates. `to` is the last day away;
   one with no end yet is stored as OPEN_END. The weekly seat stays theirs and
   is free, that day only, for a guest. */
const OPEN_END = 99991231;
function pausedIds(pauses, n) {
  return (pauses || []).filter((p) => p.from <= n && p.to >= n).map((p) => p.playerId);
}
/* The dates of a pause, checked: null when they make no sense. */
function pauseDates(from, to, today) {
  const a = dint(from), b = to ? dint(to) : OPEN_END;
  if (!a || !b || b < a) return null;
  if (a < addDays(today, -366) || a > addDays(today, 366)) return null;
  if (b !== OPEN_END && b > addDays(a, 1100)) return null;
  return { from: a, to: b };
}

/* ── who had a weekly seat, and when ──
   `seats` are {playerId, classId, from, to}, whole days, integer dates; one
   still held has no end (OPEN_END). */
const seatOn = (x, n) => x.from <= n && x.to >= n;

/* Players at the start of a stretch of days, who came in, who went, and how
   many are left. Moving from one class to another is neither. */
function playerMoves(seats, from, to) {
  const by = {}, joined = [], left = [];
  let start = 0, end = 0;
  (seats || []).filter((x) => x.from <= x.to).forEach((x) => { (by[x.playerId] = by[x.playerId] || []).push(x); });
  Object.keys(by).forEach((pid) => {
    const before = by[pid].some((x) => seatOn(x, addDays(from, -1))), after = by[pid].some((x) => seatOn(x, to));
    const came = !before && by[pid].some((x) => x.from >= from && x.from <= to);
    if (before) start++;
    if (after) end++;
    if (came) joined.push(pid);
    if ((before || came) && !after) left.push(pid);
  });
  return { start, joined, left, end };
}

/* Weekly seats taken, of the seats there were, over sessions as givenSessions
   returns them. */
function seatsTaken(sessions, seats) {
  const by = {}, out = { taken: 0, seats: 0 };
  (seats || []).forEach((x) => { (by[x.classId] = by[x.classId] || []).push(x); });
  (sessions || []).forEach((k) => {
    const n = new Set((by[k.classId] || []).filter((x) => seatOn(x, k.date)).map((x) => x.playerId)).size;
    out.seats += k.capacity; out.taken += Math.min(n, k.capacity);
  });
  return out;
}

/* One month in numbers. Everything comes in as plain rows of a longer stretch;
   `since` is the first day seats were kept: before it seats and players are
   null, never a guess. */
function monthSummary({ from, to, today, given, cancelled, marks, seats, since, charges, period, trials }) {
  const inside = (n) => n >= from && n <= to, done = given.filter((x) => x.done && inside(x.date));
  const count = (st) => marks.filter((m) => inside(m.date) && m.status === st).length;
  const marked = new Set(marks.map((m) => `${m.classId}|${m.date}`)), known = Math.max(from, since);
  const sum = (list) => Math.round(list.reduce((a, c) => a + c.amount, 0) * 100) / 100;
  /* `parts` are payments of part of a charge; the rest of a paid one came in on
     its own day. What was waived counts only for what was paid of it. */
  const own = charges.filter((c) => c.period === period), parts = (c) => sum(c.parts || []);
  const came = (c) => (c.parts || []).filter((x) => inside(x.paidOn))
    .concat(c.status === 'paid' && inside(c.paidOn) ? [{ amount: c.amount - parts(c) }] : []);
  const absent = (x) => marks.some((m) => m.classId === x.classId && m.date === x.date && m.playerId === x.playerId && m.status !== 'present');
  const tried = trials.filter((x) => inside(x.date) && x.date <= today && !absent(x) &&
    given.some((k) => k.done && k.classId === x.classId && k.date === x.date));
  return {
    sessions: done.length, minutes: done.reduce((a, x) => a + x.duration, 0),
    ahead: given.filter((x) => !x.done && inside(x.date)).length, cancelled: cancelled.filter((x) => inside(x.date)).length,
    present: count('present'), excused: count('excused'), absent: count('absent'),
    unmarked: done.filter((x) => !marked.has(`${x.classId}|${x.date}`)).length,
    seats: known > to || known > today ? null : seatsTaken(done.filter((x) => x.date >= known), seats),
    players: known > to || known > today ? null : playerMoves(seats, known, to),
    received: sum([].concat(...charges.map(came))),
    charged: sum(own.map((c) => ({ amount: c.status === 'waived' ? parts(c) : c.amount }))),
    unpaid: sum(own.filter((c) => c.status === 'due').map((c) => ({ amount: c.amount - parts(c) }))),
    tried: tried.length, triedJoined: tried.filter((x) => x.outcome === 'joined').length
  };
}

module.exports = {
  playerMoves, seatsTaken, monthSummary,
  OPEN_END, pausedIds, pauseDates,
  minutesIn, changeFrom, firstDate, givenSessions,
  liveSubs,
  checkHours,
  KEEP_MONTHS, keepMonths, keepCutoff,
  renewExpiry, mergeClass,
  MAKEUP_DEFAULTS, makeupRules, dint, ymd, addDays, weekday, todayIn, sessionDates,
  closureFor, creditReason, seatsLeft, planAttendance, planClosureCredits
};
