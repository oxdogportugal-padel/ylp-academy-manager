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
   of them already known to be away that day, less the make-ups booked into it.
   `attendance` rows and `makeups` use integer dates here. */
function seatsLeft(cls, n, capacity, attendance, makeups) {
  const roster = cls.playerIds || [];
  const away = (attendance || []).filter((a) => a.classId === cls.id && a.date === n &&
    roster.includes(a.playerId) && (a.status === 'absent' || a.status === 'excused')).length;
  const guests = (makeups || []).filter((m) => m.status === 'booked' && m.toClassId === cls.id && m.toDate === n).length;
  return capacity - roster.length + away - guests;
}

/* The changes one attendance save makes, worked out before anything is
   written. `existing` are the session's stored marks, `credits` the make-ups
   that already came from this session, `marks` what the browser sent
   ({playerId: 'present'|'absent'|'excused'|''}). Only the class's own players
   and the guests booked into this session can be marked; "present" waits for
   the day itself. */
function planAttendance({ roster, guests, existing, credits, marks, date, today, rules }) {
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
    const reason = creditReason(status, rules);
    const credit = credits.find((m) => m.playerId === pid && !m.closureId);
    if (reason && !credit) out.creditAdd.push({ playerId: pid, reason, expires: addDays(date, valid) });
    /* a corrected mark takes back a make-up nobody has used yet; a booked one stays */
    if (!reason && credit && credit.status === 'open') out.creditRemove.push(credit.id);
  });
  return out;
}

/* Make-ups owed when sessions are cancelled: one per player per affected
   session, unless that player already holds one for it. */
function planClosureCredits({ classes, from, to, have, today, rules }) {
  const valid = makeupRules(rules).makeupValidDays;
  const out = [];
  classes.forEach((cls) => {
    sessionDates(from, to, cls.day).forEach((n) => {
      (cls.playerIds || []).forEach((pid) => {
        if (have.some((m) => m.playerId === pid && m.fromClassId === cls.id && m.fromDate === n)) return;
        out.push({ playerId: pid, fromClassId: cls.id, fromDate: n, expires: addDays(Math.max(n, today), valid) });
      });
    });
  });
  return out;
}

module.exports = {
  MAKEUP_DEFAULTS, makeupRules, dint, ymd, addDays, weekday, todayIn, sessionDates,
  closureFor, creditReason, seatsLeft, planAttendance, planClosureCredits
};
