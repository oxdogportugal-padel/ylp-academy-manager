/* Dated sessions: attendance, cancellations and make-up classes.
 * The pure helpers first, then the API end to end against the fake SDK. */
'use strict';
const S = require('../../functions/api/sessions.js');
const { sdk, api } = require('./_boot.js');
const { DB, setUser, reset } = sdk.__test;

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail !== undefined ? ' -> ' + JSON.stringify(detail) : '')); }
}
function call(payload, asUser) {
  setUser(asUser || null);
  return new Promise((resolve) => {
    const req = { method: 'POST', url: '/execute', headers: { host: 'x.catalystserverless.eu' }, body: payload };
    const res = { writeHead(code) { this.code = code; }, end(b) { resolve(Object.assign({ _status: this.code }, JSON.parse(b))); } };
    Promise.resolve(api(req, res)).catch((e) => resolve({ error: 'THREW: ' + e.message }));
  });
}

(async () => {
  console.log('\ndates');
  check('a real day converts both ways', S.dint('2026-12-09') === 20261209 && S.ymd(20261209) === '2026-12-09');
  check('an impossible day is refused', S.dint('2026-02-30') === 0 && S.dint('9 Dec') === 0);
  check('weekday: 9 Dec 2026 is a Wednesday (2)', S.weekday(20261209) === 2);
  check('adding days crosses months and years', S.addDays(20261230, 3) === 20270102 && S.addDays(20260301, -1) === 20260228);
  check('sessions in a range fall on the class day',
    JSON.stringify(S.sessionDates(20261201, 20261222, 1)) === JSON.stringify([20261201, 20261208, 20261215, 20261222]),
    S.sessionDates(20261201, 20261222, 1));
  check('today is the academy\'s, not the server\'s',
    S.todayIn('Europe/Lisbon', new Date('2026-12-09T23:30:00Z')) === 20261209 &&
    S.todayIn('Asia/Tokyo', new Date('2026-12-09T23:30:00Z')) === 20261210);

  console.log('\nrules are settings');
  check('defaults: excused absences earn a make-up, valid 30 days',
    S.makeupRules({}).makeupOnAbsence === 'excused' && S.makeupRules({}).makeupValidDays === 30);
  check('an academy can choose any absence', S.creditReason('absent', { makeupOnAbsence: 'any' }) === 'absent');
  check('by default a no-show earns nothing', S.creditReason('absent', {}) === null);
  check('and an excused one does', S.creditReason('excused', {}) === 'excused');
  check('"none" switches make-ups for absences off', S.creditReason('excused', { makeupOnAbsence: 'none' }) === null);
  check('nonsense settings fall back to the defaults',
    S.makeupRules({ makeupOnAbsence: 'x', makeupValidDays: -4 }).makeupValidDays === 30);

  console.log('\nclosures and seats');
  const k = { id: 'k1', venueId: 'v1', day: 2, playerIds: ['p1', 'p2', 'p3'] };
  check('a closure for one class closes only that class',
    !!S.closureFor([{ classId: 'k1', from: 20261209, to: 20261209 }], k, 20261209) &&
    !S.closureFor([{ classId: 'k2', from: 20261209, to: 20261209 }], k, 20261209));
  check('a club closure covers its classes', !!S.closureFor([{ venueId: 'v1', from: 20261201, to: 20261231 }], k, 20261209));
  check('another club\'s closure does not', !S.closureFor([{ venueId: 'v2', from: 20261201, to: 20261231 }], k, 20261209));
  check('an academy closure covers everything', !!S.closureFor([{ from: 20261201, to: 20261231 }], k, 20261209));
  check('outside the dates nothing is closed', !S.closureFor([{ from: 20261210, to: 20261231 }], k, 20261209));
  check('seats: 4 places, 3 players → 1 free', S.seatsLeft(k, 20261209, 4, [], []) === 1);
  check('a player away that day frees their seat',
    S.seatsLeft(k, 20261209, 4, [{ classId: 'k1', date: 20261209, playerId: 'p1', status: 'excused' }], []) === 2);
  check('a booked make-up takes one',
    S.seatsLeft(k, 20261209, 4, [], [{ status: 'booked', toClassId: 'k1', toDate: 20261209 }]) === 0);
  check('another day\'s absence changes nothing',
    S.seatsLeft(k, 20261209, 4, [{ classId: 'k1', date: 20261216, playerId: 'p1', status: 'excused' }], []) === 1);

  console.log('\nplanning an attendance save');
  let plan = S.planAttendance({ roster: ['p1', 'p2'], guests: ['g1'], existing: [], credits: [],
    marks: { p1: 'present', p2: 'excused', g1: 'present', x9: 'present' }, date: 20261209, today: 20261209, rules: {} });
  check('marks for the class and its guest are written', plan.insert.length === 3, plan);
  check('a stranger to the session is refused', plan.refused.length === 1 && plan.refused[0].playerId === 'x9');
  check('the excused player is owed a make-up, valid 30 days',
    plan.creditAdd.length === 1 && plan.creditAdd[0].playerId === 'p2' && plan.creditAdd[0].expires === 20270108, plan.creditAdd);
  plan = S.planAttendance({ roster: ['p1'], guests: [], existing: [], credits: [], marks: { p1: 'present' },
    date: 20261216, today: 20261209, rules: {} });
  check('"present" cannot be marked before the day', plan.insert.length === 0 && plan.refused[0].why === 'future');
  plan = S.planAttendance({ roster: ['p1'], guests: [], existing: [], credits: [], marks: { p1: 'excused' },
    date: 20261216, today: 20261209, rules: {} });
  check('"excused" can — the player called ahead', plan.insert.length === 1 && plan.creditAdd.length === 1);
  plan = S.planAttendance({ roster: ['p1'], guests: [], existing: [{ id: 'a1', playerId: 'p1', status: 'excused' }],
    credits: [{ id: 'm1', playerId: 'p1', status: 'open' }], marks: { p1: 'present' }, date: 20261209, today: 20261209, rules: {} });
  check('correcting to present updates the mark', plan.update.length === 1 && plan.update[0].status === 'present');
  check('and takes back the unused make-up', plan.creditRemove.length === 1 && plan.creditRemove[0] === 'm1');
  plan = S.planAttendance({ roster: ['p1'], guests: [], existing: [{ id: 'a1', playerId: 'p1', status: 'excused' }],
    credits: [{ id: 'm1', playerId: 'p1', status: 'booked' }], marks: { p1: 'present' }, date: 20261209, today: 20261209, rules: {} });
  check('a make-up already booked is left alone', plan.creditRemove.length === 0);
  plan = S.planAttendance({ roster: ['p1'], guests: [], existing: [{ id: 'a1', playerId: 'p1', status: 'present' }],
    credits: [], marks: { p1: '' }, date: 20261209, today: 20261209, rules: {} });
  check('an empty mark clears it', plan.remove.length === 1 && plan.remove[0] === 'a1');
  plan = S.planAttendance({ roster: ['p1'], guests: [], existing: [], credits: [{ id: 'm1', playerId: 'p1', closureId: 'c1', status: 'open' }],
    marks: { p1: 'excused' }, date: 20261209, today: 20261209, rules: {} });
  check('a cancellation make-up for the same session is not doubled', plan.creditAdd.length === 1 && plan.creditRemove.length === 0);

  const owed = S.planClosureCredits({ classes: [k], from: 20261201, to: 20261215, today: 20261201, rules: {},
    have: [{ playerId: 'p1', fromClassId: 'k1', fromDate: 20261209 }] });
  check('a closure owes one make-up per player per session, skipping ones already held',
    owed.length === 5, owed.map((o) => o.playerId + '@' + o.fromDate));

  /* ─────────── the API ─────────── */
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'info@youlovepadel.pt', Status: 'active' });
  const OP = { email_id: 'info@youlovepadel.pt', first_name: 'Luis', last_name: 'C' };
  const OWNER = { email_id: 'ana@hyve.pt', first_name: 'Ana', last_name: 'S' };
  const OTHER = { email_id: 'bruno@gaia.pt', first_name: 'Bruno', last_name: 'C' };
  const COACH = { email_id: 'nina@hyve.pt', first_name: 'Nina', last_name: 'H' };
  const COACH2 = { email_id: 'sam@hyve.pt', first_name: 'Sam', last_name: 'O' };
  const VIEWER = { email_id: 'vera@hyve.pt', first_name: 'Vera', last_name: 'V' };
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'bruno@gaia.pt', maxClubs: 1, maxUsers: 2 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['sam@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer']]) {
    await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  }
  const club = (await call({ path: 'save', collection: 'venues', record: { name: 'Riverside', courts: 2 } }, OWNER)).id;
  const club2 = (await call({ path: 'save', collection: 'venues', record: { name: 'North', courts: 2 } }, OWNER)).id;
  const nina = (await call({ path: 'save', collection: 'coaches', record: { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club] } }, OWNER)).id;
  const sam = (await call({ path: 'save', collection: 'coaches', record: { name: 'Sam', certLevel: 3, email: 'sam@hyve.pt', venueIds: [club2] } }, OWNER)).id;
  const P = [];
  for (const n of ['A. Silva', 'B. Costa', 'C. Dias', 'D. Reis', 'E. Lopes']) {
    P.push((await call({ path: 'save', collection: 'players', record: { name: n, level: 3 } }, OWNER)).id);
  }
  const today = S.todayIn('Europe/Lisbon');
  const day = S.weekday(today);
  const next = S.addDays(today, 7), last = S.addDays(today, -7);
  const k1 = (await call({ path: 'save', collection: 'classes', record: { venueId: club, coachId: nina, day, start: '19:00',
    duration: 90, level: 3, capacity: 3, playerIds: [P[0], P[1], P[2]] } }, OWNER)).id;
  const k2 = (await call({ path: 'save', collection: 'classes', record: { venueId: club2, coachId: sam, day, start: '18:00',
    duration: 60, level: 3, capacity: 4, playerIds: [P[3]] } }, OWNER)).id;

  console.log('\nattendance');
  let r = await call({ path: 'attendance', classId: k1, date: S.ymd(last), marks: { [P[0]]: 'present', [P[1]]: 'excused', [P[2]]: 'absent' } }, OWNER);
  check('the owner marks last week\'s session', r.ok === true, r);
  check('three marks stored, with who marked them',
    DB.Attendance.length === 3 && DB.Attendance.every((a) => a.MarkedBy === 'ana@hyve.pt' && a.SessionDate === last), DB.Attendance);
  check('the excused player is owed a make-up (academy default)', r.makeupsOwed === 1 &&
    DB.Makeups.length === 1 && DB.Makeups[0].PlayerId === P[1] && DB.Makeups[0].Reason === 'excused' && DB.Makeups[0].Status === 'open');
  check('it expires 30 days after the missed session', DB.Makeups[0].ExpiresOn === S.addDays(last, 30), DB.Makeups[0]);
  check('the change is audited', DB.AuditLog.some((x) => x.Action === 'attendance' && /make-up/.test(x.Summary)));
  r = await call({ path: 'attendance', classId: k1, date: S.ymd(last), marks: { [P[1]]: 'present' } }, OWNER);
  check('correcting the mark takes the unused make-up back', r.makeupsTakenBack === 1 && DB.Makeups.length === 0, r);
  check('the mark itself is updated, not duplicated', DB.Attendance.length === 3 &&
    DB.Attendance.find((a) => a.PlayerId === P[1]).Status === 'present');
  r = await call({ path: 'attendance', classId: k1, date: S.ymd(S.addDays(today, 1)), marks: { [P[0]]: 'present' } }, OWNER);
  check('a date the class does not run is refused', r.error === 'wrong-day', r);
  r = await call({ path: 'attendance', classId: k1, date: S.ymd(next), marks: { [P[0]]: 'present', [P[1]]: 'excused' } }, OWNER);
  check('next week: "present" waits for the day, "excused" is taken', r.refused.length === 1 &&
    DB.Attendance.filter((a) => a.SessionDate === next).length === 1 && DB.Makeups.length === 1, r);

  console.log('\nwho may take attendance');
  r = await call({ path: 'attendance', classId: k1, date: S.ymd(last), marks: { [P[2]]: 'present' } }, COACH);
  check('the class\'s own coach can', r.ok === true, r);
  r = await call({ path: 'attendance', classId: k1, date: S.ymd(last), marks: { [P[2]]: 'absent' } }, COACH2);
  check('another coach cannot', r._status === 403, r);
  r = await call({ path: 'attendance', classId: k1, date: S.ymd(last), marks: { [P[2]]: 'absent' } }, VIEWER);
  check('a viewer cannot', r._status === 403, r);
  r = await call({ path: 'attendance', classId: k1, date: S.ymd(last), marks: { [P[2]]: 'absent' } }, OTHER);
  check('another academy cannot even find the class', r._status === 404, r);

  console.log('\nwhat each role is sent');
  let d = await call({ path: 'data' }, OWNER);
  check('the owner gets today, attendance and make-ups', d.today === S.ymd(today) && d.attendance.length === 4 && d.makeups.length === 1, d.today);
  check('dates arrive as YYYY-MM-DD', d.attendance.every((a) => /^\d{4}-\d{2}-\d{2}$/.test(a.date)));
  d = await call({ path: 'data' }, COACH2);
  check('a coach gets no attendance from classes not theirs', d.attendance.length === 0 && d.makeups.length === 0, d.attendance);
  d = await call({ path: 'data' }, COACH);
  check('and all of their own', d.attendance.length === 4, d.attendance.length);
  d = await call({ path: 'data' }, OTHER);
  check('another academy sees none of it', d.attendance.length === 0 && d.makeups.length === 0 && d.closures.length === 0);

  console.log('\nbooking a make-up');
  const credit = DB.Makeups[0].ROWID;           // B. Costa, excused next week
  r = await call({ path: 'makeup/book', id: credit, classId: k2, date: S.ymd(next) }, COACH);
  check('a coach cannot book one', r._status === 403);
  r = await call({ path: 'makeup/book', id: credit, classId: k2, date: S.ymd(last) }, OWNER);
  check('not into the past', r.error === 'past', r);
  r = await call({ path: 'makeup/book', id: credit, classId: k1, date: S.ymd(next) }, OWNER);
  check('not into a class the player is already in', r.error === 'in-class', r);
  r = await call({ path: 'makeup/book', id: credit, classId: k2, date: S.ymd(S.addDays(next, 35)) }, OWNER);
  check('not after it expires', r.error === 'expired', r);
  r = await call({ path: 'makeup/book', id: credit, classId: k2, date: S.ymd(next) }, OWNER);
  check('into another class with room: booked', r.ok === true && DB.Makeups[0].Status === 'booked' &&
    DB.Makeups[0].ToClassId === k2 && DB.Makeups[0].ToDate === next, r);
  r = await call({ path: 'makeup/book', id: credit, classId: k2, date: S.ymd(next) }, OWNER);
  check('booking twice is refused', r.error === 'already-booked', r);
  d = await call({ path: 'data' }, COACH2);
  check('the coach of that session now sees the guest and who they are',
    d.makeups.length === 1 && d.players.some((p) => p.id === P[1]), d.makeups);
  r = await call({ path: 'attendance', classId: k2, date: S.ymd(next), marks: { [P[1]]: 'excused' } }, COACH2);
  check('the guest can be marked in that session', r.ok === true && r.refused.length === 0, r);
  check('but a guest\'s absence earns no new make-up', DB.Makeups.length === 1);

  console.log('\nseats are counted per date');
  const extra = [];
  for (let i = 0; i < 3; i++) {
    const ins = await sdk.initialize(null, { scope: 'admin' }).datastore().table('Makeups').insertRow({
      AcademyId: A.id, PlayerId: P[4], FromClassId: k2, FromDate: last, Reason: 'excused', Status: 'open', ExpiresOn: S.addDays(today, 60) });
    extra.push(ins.ROWID);
  }
  r = await call({ path: 'makeup/book', id: extra[0], classId: k1, date: S.ymd(next) }, OWNER);
  check('k1 next week has a seat because B. Costa is away', r.ok === true, r);
  r = await call({ path: 'makeup/book', id: extra[1], classId: k1, date: S.ymd(next) }, OWNER);
  check('the same player cannot be booked twice into one session', r.error === 'in-class', r);
  r = await call({ path: 'makeup/unbook', id: extra[0] }, OWNER);
  check('taking a booking back owes it again', r.ok === true &&
    DB.Makeups.find((m) => m.ROWID === extra[0]).Status === 'open' && !DB.Makeups.find((m) => m.ROWID === extra[0]).ToClassId);
  r = await call({ path: 'makeup/delete', id: extra[2] }, OWNER);
  check('the academy can waive one', r.ok === true && !DB.Makeups.some((m) => m.ROWID === extra[2]));
  r = await call({ path: 'makeup/delete', id: extra[1] }, OTHER);
  check('another academy cannot', r._status !== 200 && DB.Makeups.some((m) => m.ROWID === extra[1]), r);

  console.log('\ncancelling sessions');
  r = await call({ path: 'closure', closure: { classId: k1, from: S.ymd(next), reason: 'Coach ill', makeup: true } }, COACH);
  check('a coach cannot cancel a session', r._status === 403);
  const before = DB.Makeups.length;
  r = await call({ path: 'closure', closure: { classId: k2, from: S.ymd(next), reason: 'Court repairs', makeup: true } }, OWNER);
  check('cancelling one session owes its player a make-up', r.makeupsOwed === 1 &&
    DB.Makeups.filter((m) => m.Reason === 'cancelled' && m.PlayerId === P[3]).length === 1, r);
  check('the make-up booked into it is owed again', r.makeupsToRebook === 1 &&
    DB.Makeups.find((m) => m.ROWID === credit).Status === 'open', DB.Makeups.find((m) => m.ROWID === credit));
  check('two new rows at most (no duplicates)', DB.Makeups.length === before + 1, DB.Makeups.length - before);
  const closed = r.id;
  r = await call({ path: 'attendance', classId: k2, date: S.ymd(next), marks: { [P[3]]: 'present' } }, OWNER);
  check('a cancelled session takes no attendance', r.error === 'closed', r);
  r = await call({ path: 'makeup/book', id: credit, classId: k2, date: S.ymd(next) }, OWNER);
  check('and no make-ups', r.error === 'closed', r);
  r = await call({ path: 'closure/delete', id: closed }, OWNER);
  check('reopening withdraws the make-ups it gave that nobody used',
    r.withdrawn === 1 && !DB.Makeups.some((m) => m.Reason === 'cancelled'), r);

  console.log('\nholidays');
  r = await call({ path: 'closure', closure: { from: S.ymd(today), to: S.ymd(S.addDays(today, 13)), reason: 'Christmas', makeup: false } }, OWNER);
  check('the whole academy closed for two weeks, no make-ups owed', r.makeupsOwed === 0 && DB.Closures.length === 1, r);
  d = await call({ path: 'data' }, OWNER);
  check('the closure reaches the planner', d.closures.length === 1 && d.closures[0].reason === 'Christmas' &&
    d.closures[0].venueId === null && d.closures[0].from === S.ymd(today), d.closures);
  r = await call({ path: 'closure', closure: { venueId: club2, from: S.ymd(S.addDays(today, 21)), to: S.ymd(S.addDays(today, 27)), makeup: true } }, OWNER);
  check('one club closed for a week, make-ups owed for its sessions', r.makeupsOwed === 1, r);
  r = await call({ path: 'closure', closure: { from: '2026-12-20', to: '2026-12-10' } }, OWNER);
  check('backwards dates are refused', r.error === 'bad-dates', r);
  r = await call({ path: 'closure', closure: { from: '2026-01-01', to: '2027-06-01' } }, OWNER);
  check('more than a year is refused', r.error === 'too-long', r);
  r = await call({ path: 'closure', closure: { venueId: club, from: S.ymd(today) } }, OTHER);
  check('another academy cannot close this one\'s club', r._status !== 200, r);

  console.log('\ndeleting keeps nothing dangling');
  await call({ path: 'delete', collection: 'players', id: P[1] }, OWNER);
  check('a removed player\'s marks and make-ups go with them',
    !DB.Attendance.some((a) => a.PlayerId === P[1]) && !DB.Makeups.some((m) => m.PlayerId === P[1]));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
