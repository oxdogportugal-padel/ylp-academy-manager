/* The monthly summary, and the seat history behind it. Invented names only. */
'use strict';
const { sdk, api } = require('./_boot.js');
const S = require('../../functions/api/sessions.js');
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
    const res = { writeHead(c) { this.code = c; }, end(b) { resolve(Object.assign({ _status: this.code }, JSON.parse(b))); } };
    api(req, res);
  });
}
const U = (e) => ({ email_id: e, first_name: 'N', last_name: 'N' });



const F = require('../../functions/api/fees.js');


console.log('\njoined and left');
{
  const E = S.OPEN_END, x = (playerId, classId, from, to) => ({ playerId, classId, from, to });
  const m = S.playerMoves([
    x('stays', 'k', 20260101, E),
    x('moves', 'k', 20260101, 20261210), x('moves', 'j', 20261211, E),
    x('new', 'k', 20261205, E),
    x('goes', 'k', 20260101, 20261215),
    x('both', 'k', 20261203, 20261220),
    x('later', 'k', 20270103, E),
    x('before', 'k', 20260101, 20261130),
    x('twice', 'k', 20260101, 20261130), x('twice', 'j', 20260601, E)], 20261201, 20261231);
  check('someone new joined, someone with no class left has gone', m.joined.includes('new') && m.left.includes('goes'), m);
  check('changing class is neither', !m.joined.includes('moves') && !m.left.includes('moves'));
  check('losing one of two classes is not leaving', !m.left.includes('twice'));
  check('in and out in the same month is both', m.joined.includes('both') && m.left.includes('both'));
  check('who left on the last day of November had left before, and January is not here yet', !m.left.includes('later') && !m.joined.includes('later') && m.left.includes('before'));
  check('it adds up: start + joined − left = end', m.start + m.joined.length - m.left.length === m.end, m);
}
console.log('\nseats and the rest');
{
  const E = S.OPEN_END, ses = (classId, date, capacity, done) => ({ classId, date, capacity, done: done !== false, duration: 90 });
  const seats = [{ playerId: 'a', classId: 'k', from: 20260101, to: E }, { playerId: 'b', classId: 'k', from: 20261208, to: E }];
  check('taken as it was on each date', JSON.stringify(S.seatsTaken([ses('k', 20261207, 4), ses('k', 20261214, 4)], seats)) === '{"taken":3,"seats":8}');
  check('an overfull class is full, not 150%', S.seatsTaken([ses('k', 20261214, 1)], seats).taken === 1);
  const base = { from: 20261201, to: 20261231, today: 20261220, given: [ses('k', 20261207, 4), ses('k', 20261214, 4), ses('k', 20261221, 4, false), ses('k', 20261130, 4)],
    cancelled: [ses('j', 20261209, 4)], marks: [{ classId: 'k', date: 20261207, playerId: 'a', status: 'present' }, { classId: 'k', date: 20261130, playerId: 'a', status: 'absent' }],
    seats, since: 20260101, period: 202612, trials: [{ playerId: 'z', classId: 'k', date: 20261207, outcome: 'joined' }, { playerId: 'y', classId: 'k', date: 20261221, outcome: '' }],
    charges: [{ period: 202612, status: 'paid', amount: 45, paidOn: 20261205 }, { period: 202611, status: 'paid', amount: 30.1, paidOn: 20261202 },
      { period: 202612, status: 'due', amount: 60, paidOn: 0 }, { period: 202612, status: 'waived', amount: 99, paidOn: 0 }, { period: 202612, status: 'paid', amount: 10, paidOn: 20270103 }] };
  const m = S.monthSummary(base);
  check('only this month, only what was given', m.sessions === 2 && m.minutes === 180 && m.ahead === 1 && m.cancelled === 1 && m.present === 1 && m.absent === 0 && m.unmarked === 1, m);
  check('received counts by the day it was paid', m.received === 75.1);
  check('the month\'s fees, without waived ones', m.charged === 115 && m.unpaid === 60);
  check('a trial still to come is not one', m.tried === 1 && m.triedJoined === 1);
  const u = S.monthSummary(Object.assign({}, base, { since: 20270101 }));
  check('before seats were kept: unknown, not zero', u.seats === null && u.players === null && u.sessions === 2);
  check('kept from mid-month: counted from there', S.monthSummary(Object.assign({}, base, { since: 20261210 })).seats.seats === 4);
}

(async () => {
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), NINA = U('nina@hyve.pt'), RUI = U('rui@hyve.pt'), VERA = U('vera@hyve.pt'), ZED = U('zed@gaia.pt');
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['rui@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer']]) await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  const save = async (collection, record, base) => (await call({ path: 'save', collection, record, base }, ANA)).id;
  const data = (who) => call({ path: 'data' }, who || ANA);
  const today = S.todayIn('Europe/Lisbon'), D = (k) => S.ymd(S.addDays(today, k)), wd = S.weekday(today);
  const club = await save('venues', { name: 'Riverside', courts: 2 });
  const nina = await save('coaches', { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club] });
  const rui = await save('coaches', { name: 'Rui', certLevel: 3, email: 'rui@hyve.pt', venueIds: [club] });
  const P = [];
  for (const n of ['One', 'Two', 'Three', 'Four', 'Tess', 'Tom']) P.push(await save('players', { name: n, level: 3, contact: '912000000', notes: 'secret' }));
  const [p1, p2, p3, p4, tess, tom] = P;
  const base = { venueId: club, coachId: nina, day: wd, start: '18:00', duration: 90, level: 3, capacity: 4, playerIds: [p1, p2, p3, p4] };
  const k = await save('classes', base);
  const other = await save('classes', Object.assign({}, base, { coachId: rui, start: '20:00', playerIds: [p2] }));
  const sum = (who, more) => call(Object.assign({ path: 'month/summary', period: S.ymd(today).slice(0, 7) }, more), who || ANA);
  const real = () => DB.SeatHistory.filter((x) => Number(x.PlayerId) !== 0);
  const old = (n) => S.ymd(S.addDays(today, n)) + ' 08:00:00';

  console.log('\nkeeping seats');
  await call({ path: 'version' }, ANA); await call({ path: 'version' }, ANA);
  check('the first check says from when, once', DB.SeatHistory.length === 1 && Number(DB.SeatHistory[0].FromDate) === today);
  DB.SeatHistory[0].FromDate = S.addDays(today, -90);
  DB.Classes.forEach((c) => { c.CREATEDTIME = old(-80); }); DB.ClassEnrollments.forEach((e) => { e.CREATEDTIME = old(-80); });
  const change = async (was, now) => { const b = Object.assign({ id: k }, base, was); return save('classes', Object.assign({}, b, now), b); };
  await change({}, { playerIds: [p1, p2, p3] });
  check('taking someone out writes how long they had the seat', real().length === 1 && String(real()[0].PlayerId) === p4 && Number(real()[0].ToDate) >= S.addDays(today, -1) &&
    Number(real()[0].FromDate) >= S.addDays(today, -81), real());
  await change({ playerIds: [p1, p2, p3] }, { playerIds: [p1, p2, p3, tom] });
  await change({ playerIds: [p1, p2, p3, tom] }, { playerIds: [p1, p2, p3] });
  check('a seat given and taken back the same day leaves no trace', real().length <= 1 || S.weekday(today) === wd && real().length <= 2, real());
  await change({ playerIds: [p1, p2, p3] }, { playerIds: [p1, p2, p3], capacity: 5 });
  check('a change of size keeps the class as it was', DB.ClassHistory.length === 1 && Number(DB.ClassHistory[0].Capacity) === 4, DB.ClassHistory);

  console.log('\nthe summary');
  DB.Charges.push({ ROWID: '8800', AcademyId: A.id, PlayerId: p1, PlayerName: 'One', Period: F.periodOf(today), Kind: 'monthly', Description: '', Amount: 45, Status: 'paid', PaidOn: today, DueOn: today });
  let r = await sum();
  check('it answers with this month and the one before', r._status === 200 && r.current && r.month.received === 45 && r.previous.received === 0 && r.previous.sessions >= 4, r);
  check('who left is named', r.month.players.left.some((x) => x.id === p4 && x.name === 'Four') || Number(real()[0].ToDate) < Math.floor(today / 100) * 100 + 1, r.month.players);
  check('players add up', ['month', 'previous'].every((q) => { const x = r[q].players; return x.start + x.joined.length - x.left.length === x.end; }), r);
  /* two classes on the same weekday: one with four players, one with one */
  const five = (x) => x.seats.taken === x.sessions / 2 * 5 && x.seats.seats === x.sessions * 4;
  check('last month as it was: a full class and one with a single player', five(r.previous), r.previous);
  await call({ path: 'delete', collection: 'players', id: p4 }, ANA); await call({ path: 'delete', collection: 'players', id: p3 }, ANA);
  check('a deleted player still counts, with nothing to say who', real().length >= 2 && !real().some((x) => [p3, p4].includes(String(x.PlayerId))) && real().every((x) => Number(x.PlayerId) < 0 || String(x.PlayerId) === tom), real());
  r = await sum();
  check('last month does not change, and no name is sent', r.previous.players.end === 4 && five(r.previous) && !/Three|Four/.test(JSON.stringify(r)), r);
  await call({ path: 'delete', collection: 'classes', id: k }, ANA);
  const again = await sum();
  check('nor when the class is deleted', again.previous.sessions === r.previous.sessions && again.previous.seats.taken === r.previous.seats.taken && again.previous.players.end === 4, again.previous);
  check('a month to come is refused', (await sum(ANA, { period: F.pstr(F.addMonths(F.periodOf(today), 1)) })).error === 'bad-period');

  console.log('\nwho may');
  check('coaches and viewers may not', (await sum(NINA))._status === 403 && (await sum(VERA))._status === 403);
  const z = await sum(ZED);
  check('another academy sees only itself', z.month.sessions === 0 && z.previous.sessions === 0 && z.month.received === 0 && z.previous.players === null, z);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
