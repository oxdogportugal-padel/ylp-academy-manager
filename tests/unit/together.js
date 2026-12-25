/* Two people working at the same moment, and records the planner would never
 * send: nothing may be lost, doubled or overfilled. Invented names only. */
'use strict';
const { sdk, api } = require('./_boot.js');
const S = require('../../functions/api/sessions.js');
const F = require('../../functions/api/fees.js');
const { DB, setUser, reset } = sdk.__test;
console.error = () => {};

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail !== undefined ? ' -> ' + JSON.stringify(detail) : '')); }
}
function call(payload, asUser) {
  setUser(asUser);
  return new Promise((resolve) => {
    const req = { method: 'POST', url: '/execute', headers: { host: 'x.catalystserverless.eu' }, body: payload };
    const res = { writeHead(code) { this.code = code; }, end(b) { resolve(Object.assign({ _status: this.code }, JSON.parse(b))); } };
    api(req, res);
  });
}

(async () => {
  console.log('\nmerging two edits of a class (pure)');
  const k0 = { venueId: '1', coachId: '2', field: null, day: 0, start: '18:00', duration: 60, level: 3, capacity: null, playerIds: ['a', 'b'] };
  const w = (o) => Object.assign({}, k0, o);
  let m = S.mergeClass(w({ playerIds: ['a', 'b', 'x'] }), w({ playerIds: ['a', 'b', 'y'] }), k0);
  check('two people adding different players: both stay', m.record.playerIds.join() === 'a,b,x,y' && m.others, m);
  m = S.mergeClass(w({ start: '20:00' }), w({ playerIds: ['a'] }), k0);
  check('one moves it, the other takes someone out: both happen', m.record.start === '20:00' && m.record.playerIds.join() === 'a', m);
  m = S.mergeClass(w({ playerIds: ['b'] }), w({ level: 4 }), k0);
  check('editing the level does not bring back a removed player', m.record.playerIds.join() === 'b' && m.record.level === 4, m);
  m = S.mergeClass(k0, w({ playerIds: ['a', 'b', 'x', 'x'] }), k0);
  check('a player listed twice counts once', m.record.playerIds.join() === 'a,b,x' && !m.others, m);
  m = S.mergeClass(w({ capacity: 6 }), w({ capacity: null, level: 4 }), k0);
  check('an untouched "academy default" does not undo a new size', m.record.capacity === 6, m);
  m = S.mergeClass(w({ playerIds: ['a', 'x'] }), w({ playerIds: ['a', 'b'] }), null);
  check('without a base, what is sent replaces what is stored', m.record.playerIds.join() === 'a,b', m);

  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const OP = { email_id: 'op@ylp.pt', first_name: 'O', last_name: 'P' };
  const ANA = { email_id: 'ana@hyve.pt', first_name: 'Ana', last_name: 'S' };
  const ZED = { email_id: 'zed@gaia.pt', first_name: 'Zed', last_name: 'G' };
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  const save = (collection, record, who, base) => call(Object.assign({ path: 'save', collection, record }, base ? { base } : {}), who || ANA);
  const club = (await save('venues', { name: 'Riverside', courts: 2 })).id;
  const coach = (await save('coaches', { name: 'Nina', certLevel: 3, venueIds: [club] })).id;
  const P = [];
  for (let i = 0; i < 8; i++) P.push((await save('players', { name: 'P ' + i, level: 3 })).id);
  const K = { venueId: club, coachId: coach, day: 0, start: '18:00', duration: 60, level: 3, capacity: null };
  const seats = (id) => DB.ClassEnrollments.filter((e) => String(e.ClassId) === String(id)).map((e) => String(e.PlayerId));

  console.log('\ntwo people, one class');
  const kid = (await save('classes', Object.assign({}, K, { playerIds: [P[0]] }))).id;
  const seen = Object.assign({ id: kid }, K, { playerIds: [P[0]] });
  const ed = (o) => Object.assign({}, seen, o);
  let r = await save('classes', ed({ playerIds: [P[0], P[1]] }), ANA, seen);
  check('a plain save says nothing about others', r._status === 200 && !r.others, r);
  r = await save('classes', ed({ playerIds: [P[0], P[2]] }), ANA, seen);
  check('a save from an older screen keeps the first one', seats(kid).sort().join() === [P[0], P[1], P[2]].sort().join(), seats(kid));
  check('…and says the class had changed', r.others === true, r);
  await save('classes', ed({ start: '19:00' }), ANA, seen);
  check('moving it from an older screen leaves the players alone', seats(kid).length === 3 && DB.Classes.find((c) => c.ROWID === kid).StartTime === '19:00');
  const log = DB.AuditLog[DB.AuditLog.length - 1];
  check('the log says what was stored, not what was sent', /3 player\(s\)/.test(log.Summary), log.Summary);

  console.log('\nseats');
  r = await save('classes', ed({ playerIds: P.slice(0, 5) }), ANA, seen);
  check('more players than seats is refused', r._status === 409 && r.error === 'class-full', r);
  check('…and nothing changed', seats(kid).length === 3);
  r = await save('classes', Object.assign({}, K, { playerIds: P }));
  check('a new class too full is not created', r._status === 409 && DB.Classes.length === 1, r);
  const big = (await save('classes', Object.assign({}, K, { capacity: 6, playerIds: P.slice(0, 6) }))).id;
  check('the class’s own size counts, not only the academy’s', seats(big).length === 6);
  const bigSeen = Object.assign({ id: big }, K, { capacity: 6, playerIds: P.slice(0, 6) });
  r = await save('classes', Object.assign({}, bigSeen, { capacity: 4 }), ANA, bigSeen);
  const small = Object.assign({}, bigSeen, { capacity: 4 });
  r = await save('classes', Object.assign({}, small, { playerIds: P.slice(0, 5) }), ANA, small);
  check('an overfull class can still be emptied', r._status === 200 && seats(big).length === 5, r);

  console.log('\nat the same instant (with a slow, uneven database)');
  /* every database answer takes a random moment, so requests interleave */
  const wait = () => new Promise((ok) => setTimeout(ok, Math.random() * 3));
  const init = sdk.initialize;
  const slow = (o, names) => names.forEach((n) => { const f = o[n]; o[n] = async (...a) => { await wait(); const x = await f(...a); await wait(); return x; }; });
  sdk.initialize = (req, opts) => {
    const app = init(req, opts);
    if (!(opts && opts.scope === 'admin')) return app;
    return Object.assign({}, app, {
      zcql: () => { const z = app.zcql(); slow(z, ['executeZCQLQuery']); return z; },
      datastore: () => ({ table: (n) => { const t = app.datastore().table(n); slow(t, ['insertRow', 'insertRows', 'updateRow', 'deleteRow', 'deleteRows']); return t; } })
    });
  };
  let doubled = 0, over = 0, lost = 0, lied = 0;
  for (let i = 0; i < 25; i++) {
    DB.ClassEnrollments = DB.ClassEnrollments.filter((e) => String(e.ClassId) !== kid);
    [P[0], P[1]].forEach((p, j) => DB.ClassEnrollments.push({ ROWID: String(900 + i * 10 + j), AcademyId: A.id, ClassId: kid, PlayerId: p, Status: 'active' }));
    const b = ed({ playerIds: [P[0], P[1]] });
    const out = await Promise.all([P[2], P[2], P[3], P[4]].map((p) => save('classes', Object.assign({}, b, { playerIds: b.playerIds.concat([p]) }), ANA, b)));
    const now = seats(kid);
    if (new Set(now).size !== now.length) doubled++;
    if (new Set(now).size > 4) over++;
    if (!now.includes(P[0]) || !now.includes(P[1])) lost++;
    if (out[2]._status === 200 && !now.includes(P[3])) lied++;
    if (out[3]._status === 200 && !now.includes(P[4])) lied++;
  }
  check('nobody ever holds two seats', doubled === 0, doubled);
  check('the class never goes over its size', over === 0, over);
  check('nobody already there loses their seat', lost === 0, lost);
  check('whoever was told yes has the seat', lied === 0, lied);

  await call({ path: 'academy', rules: { classCapacity: 4, feeByWeekly: { 1: 45, 2: 80 } } }, ANA);
  let extra = 0, wrong = 0;
  for (let i = 0; i < 15; i++) {
    DB.Charges.length = 0;
    const [x, y] = await Promise.all([0, 1].map(() => call({ path: 'fees/generate', period: '2026-12' }, ANA)));
    const who = DB.Charges.map((c) => String(c.PlayerId));
    if (new Set(who).size !== who.length || !who.length) extra++;
    if (x.created + y.created !== who.length) wrong++;
  }
  check('creating the month twice at once charges each player once', extra === 0, extra);
  check('…and the two answers add up to what was created', wrong === 0, wrong);
  const paid = F.extraMonthly([{ id: '9', playerId: 'a', monthly: true, status: 'due' }, { id: '10', playerId: 'a', monthly: true, status: 'paid' },
    { id: '11', playerId: 'a', monthly: false, status: 'due' }, { id: '12', playerId: 'b', monthly: true, status: 'due' }]);
  check('of two fees the paid one stays; one-off charges are not touched', paid.join() === '9', paid);

  const today = S.todayIn('Europe/Lisbon');
  const next = (day, from) => S.sessionDates(from, S.addDays(from, 6), day)[0];
  const mon = next(0, S.addDays(today, 1));
  const guestK = (await save('classes', Object.assign({}, K, { start: '20:00', capacity: 1, playerIds: [] }))).id;
  const owe = (id, pid, o) => DB.Makeups.push(Object.assign({ ROWID: id, AcademyId: A.id, PlayerId: pid, FromClassId: kid, FromDate: S.addDays(today, -20),
    Reason: 'excused', Status: 'open', ToClassId: null, ToDate: null, ExpiresOn: S.addDays(today, 10), ClosureId: null }, o));
  let packed = 0;
  for (let i = 0; i < 15; i++) {
    DB.Makeups.length = 0; owe('71', P[5]); owe('72', P[6]);
    await Promise.all(['71', '72'].map((id) => call({ path: 'makeup/book', id, classId: guestK, date: S.ymd(mon) }, ANA)));
    if (DB.Makeups.filter((x) => x.Status === 'booked').length > 1) packed++;
  }
  check('one free seat never takes two make-ups', packed === 0, packed);
  sdk.initialize = init;

  console.log('\nmake-ups the academy cancels');
  DB.Makeups.length = 0;
  owe('81', P[5], { Status: 'booked', ToClassId: guestK, ToDate: mon, ExpiresOn: mon });
  await call({ path: 'closure', closure: { classId: guestK, from: S.ymd(mon), to: S.ymd(mon), makeup: false } }, ANA);
  let mk = DB.Makeups.find((x) => x.ROWID === '81');
  check('the make-up is owed again with its full time', mk.Status === 'open' && mk.ExpiresOn === S.addDays(mon, 30), mk);
  r = await call({ path: 'makeup/book', id: '81', classId: guestK, date: S.ymd(S.addDays(mon, 7)) }, ANA);
  check('…so next week works', r._status === 200, r);
  check('it never gets less time than it had', S.renewExpiry(20991231, mon, today, {}) === 20991231);
  owe('82', P[6], { Status: 'booked', ToClassId: guestK, ToDate: S.addDays(mon, -14), ExpiresOn: S.addDays(mon, -10) });
  await call({ path: 'delete', collection: 'classes', id: guestK }, ANA);
  mk = DB.Makeups.find((x) => x.ROWID === '81');
  check('deleting the class gives it back too', mk.Status === 'open' && mk.ExpiresOn === S.addDays(mon, 37), mk);
  check('one already used is not owed a second time', DB.Makeups.find((x) => x.ROWID === '82').Status === 'booked');

  console.log('\nrecords the planner would never send');
  const zClub = (await save('venues', { name: 'Gaia', courts: 1 }, ZED)).id;
  const zCoach = (await save('coaches', { name: 'Rui', certLevel: 1, venueIds: [zClub] }, ZED)).id;
  const zPlayer = (await save('players', { name: 'Z', level: 2 }, ZED)).id;
  for (const [what, coll, rec] of [
    ['another academy’s club', 'classes', { venueId: zClub }], ['another academy’s coach', 'classes', { coachId: zCoach }],
    ['another academy’s player', 'classes', { playerIds: [zPlayer] }], ['no club', 'classes', { venueId: '' }]]) {
    const n = DB.Classes.length;
    r = await save(coll, Object.assign({}, K, { playerIds: [] }, rec));
    check(`a class with ${what} is refused`, r._status === 400 && r.error === 'bad-reference' && DB.Classes.length === n, r);
  }
  check('a coach at another academy’s club is refused', (await save('coaches', { name: 'X', certLevel: 1, venueIds: [zClub] })).error === 'bad-reference');
  for (const [what, coll, rec] of [['a player with no name', 'players', { name: ' ', level: 3 }], ['a player with level "abc"', 'players', { name: 'X', level: 'abc' }],
    ['a class on day 9', 'classes', Object.assign({}, K, { day: 9 })], ['a class at 25:00', 'classes', Object.assign({}, K, { start: '25:00' })]]) {
    r = await save(coll, rec);
    check(`${what} is refused`, r._status === 400 && r.error === 'bad-record', r);
  }
  r = await save('players', { id: '424242', name: 'Gone', level: 3 });
  check('editing something already deleted says so', r._status === 404 && r.error === 'gone', r);

  console.log('\na request remembers its player');
  const rq = { name: 'P 0', level: 3, venueId: club, sessions: 2, windows: [], placed: ['x'], playerId: P[0] };
  const rid = (await save('requests', rq)).id;
  const back = async () => (await call({ path: 'data' }, ANA)).requests.find((x) => x.id === rid);
  check('the link is kept', (await back()).playerId === P[0]);
  r = await save('requests', Object.assign({}, rq, { id: rid, playerId: zPlayer }));
  check('a player who is not here is not linked', r._status === 200 && (await back()).playerId === null, r);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
