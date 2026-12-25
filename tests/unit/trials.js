/* Trial classes: one session before joining. Invented names only. */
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



console.log('\nseats');
{
  const k = { id: 'k', playerIds: ['a', 'b'] }, g = (p) => ({ status: 'booked', toClassId: 'k', toDate: 20261207, playerId: p });
  check('a guest takes a seat that day', S.seatsLeft(k, 20261207, 4, [], [g('x')]) === 1);
  check('a guest who has joined the class takes one seat, not two', S.seatsLeft(k, 20261207, 4, [], [g('a')]) === 2);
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
  for (const n of ['One', 'Two', 'Three', 'Tess', 'Tom', 'Tia']) P.push(await save('players', { name: n, level: 3, contact: '912000000', notes: 'secret' }));
  const [p1, p2, p3, tess, tom, tia] = P;
  const base = { venueId: club, coachId: nina, day: wd, start: '18:00', duration: 90, level: 3, capacity: 4, playerIds: [p1, p2, p3] };
  const k = await save('classes', base);
  const book = (playerId, n, who, more) => call(Object.assign({ path: 'trial/book', playerId, classId: k, date: D(n) }, more), who || ANA);
  /* a trial that has already happened */
  let PAST = 9000;
  const past = (playerId, n, more) => { const x = Object.assign({ ROWID: String(++PAST), AcademyId: A.id, PlayerId: playerId, ClassId: k, SessionDate: S.addDays(today, n), Outcome: '' }, more); DB.Trials.push(x); return x.ROWID; };

  console.log('\nbooking');
  let r = await book(tess, 7);
  check('a trial is booked', r._status === 200 && DB.Trials.length === 1, r);
  check('the planner gets it', (await data()).trials.some((x) => x.id === r.id && x.playerId === tess && x.date === D(7) && x.outcome === ''));
  check('not the same person twice', (await book(tess, 7)).error === 'in-class');
  check('it takes the last seat', (await book(tom, 7)).error === 'full');
  check('not on another weekday, nor in the past', (await book(tom, 8)).error === 'wrong-day' && (await book(tom, -7)).error === 'past');
  check('not someone who has a weekly class', (await book(p1, 14)).error === 'has-class');
  await call({ path: 'closure', closure: { classId: k, from: D(21), to: D(21) } }, ANA);
  check('not into a cancelled session', (await book(tom, 21)).error === 'closed');
  check('two people at once for the last seat: at most one gets it', (await Promise.all([book(tom, 14), book(tia, 14)])).filter((x) => x._status === 200).length <= 1 &&
    DB.Trials.filter((x) => Number(x.SessionDate) === S.addDays(today, 14)).length <= 1);
  DB.Trials = DB.Trials.filter((x) => Number(x.SessionDate) !== S.addDays(today, 14));

  console.log('\nwho may');
  check('coaches and viewers may not book', (await book(tom, 14, NINA))._status === 403 && (await book(tom, 14, VERA))._status === 403);
  check('nor answer or remove', (await call({ path: 'trial/outcome', id: r.id, outcome: 'no' }, NINA))._status === 403 && (await call({ path: 'trial/delete', id: r.id }, VERA))._status === 403);
  check('another academy cannot touch it', (await call({ path: 'trial/outcome', id: r.id, outcome: 'no' }, ZED))._status === 404 &&
    (await call({ path: 'trial/delete', id: r.id }, ZED))._status === 404 && (await book(null, 14, ZED, { id: r.id }))._status === 404 && (await data(ZED)).trials.length === 0);
  check('nor book its own player into this class', (await book(tom, 14, ZED))._status >= 400 && DB.Trials.length === 1);
  let d = await data(NINA);
  const seen = d.players.find((x) => x.id === tess);
  check('the coach of the class sees who is coming, without notes', d.trials.length === 1 && seen && seen.contact === '912000000' && seen.notes === '', seen);
  check('another coach does not', (await data(RUI)).trials.length === 0 && !(await data(RUI)).players.length);
  check('a viewer sees no contact', (await data(VERA)).players.find((x) => x.id === tess).contact === '');

  console.log('\nafterwards');
  const old = past(tom, -14), recent = past(tia, -7);
  d = await data(NINA);
  check('two weeks later the coach no longer has their details', !d.players.some((x) => x.id === tom) && d.players.some((x) => x.id === tia), d.trials);
  check('attendance can be taken for them, and owes nothing', (r = await call({ path: 'attendance', classId: k, date: D(-7), marks: { [tia]: 'excused' } }, NINA)).refused.length === 0 && r.makeupsOwed === 0, r);
  check('they are charged nothing', !(await call({ path: 'fees/generate', period: D(0).slice(0, 7) }, ANA)).created);
  await call({ path: 'trial/outcome', id: recent, outcome: 'no' }, ANA);
  check('"not joining" is kept, and can be undone', DB.Trials.find((x) => x.ROWID === recent).Outcome === 'no' &&
    (await call({ path: 'trial/outcome', id: recent, outcome: '' }, ANA))._status === 200 && DB.Trials.find((x) => x.ROWID === recent).Outcome === '');
  check('"joined" cannot be claimed by hand', (await call({ path: 'trial/outcome', id: recent, outcome: 'joined' }, ANA))._status === 400);
  await save('classes', Object.assign({ id: k }, base, { playerIds: [p1, p2, p3, tom] }), Object.assign({ id: k }, base));
  check('a weekly seat makes it "joined"', DB.Trials.find((x) => x.ROWID === old).Outcome === 'joined' && DB.Trials.find((x) => x.ROWID === recent).Outcome === '');
  const full = Object.assign({ id: k }, base, { playerIds: [p1, p2, p3, tom] });
  await save('classes', Object.assign({}, full, { playerIds: [p1, p2, tom] }), full);

  console.log('\nwhen things change');
  const up = DB.Trials.find((x) => String(x.PlayerId) === String(tess)).ROWID;
  r = await call({ path: 'closure', closure: { classId: k, from: D(7), to: D(7) } }, ANA);
  check('cancelling the session says a trial needs another', r.trialsToRebook === 1 && r.makeupsToRebook === 0, r);
  r = await book(null, 14, ANA, { id: up });
  check('which can be given', r._status === 200 && r.id === up && DB.Trials.filter((x) => String(x.PlayerId) === String(tess)).length === 1 &&
    Number(DB.Trials.find((x) => x.ROWID === up).SessionDate) === S.addDays(today, 14), r);
  await call({ path: 'delete', collection: 'players', id: tess }, ANA);
  check('deleting the player drops a trial to come', !DB.Trials.some((x) => x.ROWID === up));
  await call({ path: 'delete', collection: 'players', id: tia }, ANA);
  const anon = DB.Trials.find((x) => x.ROWID === recent);
  check('one that happened stays as a number, with no one\'s id', anon && anon.PlayerId === null && anon.Outcome === 'no', anon);
  check('removing one takes its mark too', await (async () => {
    const again = await save('players', { name: 'Tina', level: 3 }), id = past(again, -7);
    await call({ path: 'attendance', classId: k, date: D(-7), marks: { [again]: 'present' } }, ANA);
    const had = DB.Attendance.some((x) => String(x.PlayerId) === String(again));
    await call({ path: 'trial/delete', id }, ANA);
    return had && !DB.Attendance.some((x) => String(x.PlayerId) === String(again)) && !DB.Trials.some((x) => x.ROWID === id);
  })());
  const log = DB.AuditLog.filter((x) => x.Action === 'trial');
  check('it is all in the activity log, without names', log.length >= 5 && !log.some((x) => /Tess|Tom|Tia|Tina/.test(x.Summary)), log.map((x) => x.Summary));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
