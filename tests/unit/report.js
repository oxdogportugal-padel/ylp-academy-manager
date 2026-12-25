/* What each coach gave in a month. Invented names only. */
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


console.log('\nwhich sessions count');
/* Mondays of December 2026: 7, 14, 21, 28 */
const V = (more) => Object.assign({ classId: 'k', venueId: 'v', coachId: 'a', coachName: 'Ana', day: 0, start: '18:00', duration: 90, from: 20261101, to: 0 }, more);
const given = (o) => S.givenSessions(Object.assign({ versions: [V()], closures: [], subs: [], from: 20261201, to: 20261231, today: 20270105, now: 0 }, o));
const dates = (list) => list.map((x) => x.date % 100).join();
check('every Monday of the month', dates(given()) === '7,14,21,28');
check('not a cancelled one, nor a day the club was closed', dates(given({ closures: [{ classId: 'k', from: 20261207, to: 20261207 }, { classId: null, venueId: 'v', from: 20261224, to: 20261231 }] })) === '14,21');
check('nor before the class existed', dates(given({ versions: [V({ from: 20261214 })] })) === '14,21,28');
const s1 = given({ subs: [{ classId: 'k', date: 20261214, coachId: 'b', coachName: 'Rui' }] });
check('the substitute gets that one', s1.map((x) => x.coachId).join('') === 'abaa' && s1[1].coachName === 'Rui' && s1[1].insteadOf === 'a');
const two = given({ versions: [V({ to: 20261216 }), V({ from: 20261217, day: 1, coachId: 'b', start: '10:00' })] });
check('a class that moved counts as it was, then as it is', two.map((x) => `${x.date % 100}${x.coachId}`).join() === '7a,14a,22b,29b', two);
check('never twice', dates(given({ versions: [V({ to: 20261214 }), V({ to: 20261214 }), V({ from: 20261215 })] })) === '7,14,21,28');
const mid = given({ today: 20261214, now: 19 * 60 });
check('a session counts once it is over', mid.map((x) => x.done).join() === 'true,false,false,false' && given({ today: 20261214, now: 19 * 60 + 30 })[1].done === true);
check('a change after today\'s session counts from tomorrow', S.changeFrom(V(), 20261214, 20 * 60) === 20261215 && S.changeFrom(V(), 20261214, 12 * 60) === 20261214 && S.changeFrom(V(), 20261215, 23 * 60) === 20261215);

(async () => {
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), NINA = U('nina@hyve.pt'), CARL = U('carl@hyve.pt'), VERA = U('vera@hyve.pt'), ZED = U('zed@gaia.pt');
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['carl@hyve.pt', 'coordinator'], ['vera@hyve.pt', 'viewer']]) await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  const save = async (collection, record, base) => (await call({ path: 'save', collection, record, base }, ANA)).id;
  const today = S.todayIn('Europe/Lisbon'), D = (k) => S.ymd(S.addDays(today, k)), wd = S.weekday(S.addDays(today, -1));
  const club = await save('venues', { name: 'Riverside', courts: 2 });
  const nina = await save('coaches', { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club] });
  const rui = await save('coaches', { name: 'Rui', certLevel: 3, venueIds: [club] });
  const kid = await save('players', { name: 'Kid', level: 3 });
  const base = { venueId: club, coachId: nina, day: wd, start: '18:00', duration: 90, level: 3, capacity: null, playerIds: [kid] };
  const k = await save('classes', base);
  /* the class ran yesterday and every week before; it was created 60 days ago */
  DB.Classes[0].CREATEDTIME = D(-60) + ' 09:00:00:000';
  const rep = async (who, date) => call({ path: 'coach/hours', period: (date || D(-1)).slice(0, 7) }, who || ANA);
  /* the sessions of the last weeks, whatever months they fall in */
  const all = async (who) => { const seen = {}, out = [];
    for (const d of [D(-61), D(-31), D(-1), D(0)]) { const p = d.slice(0, 7); if (!seen[p]) { seen[p] = 1; out.push(...(await rep(who, d)).sessions); } }
    return out.sort((a, b) => (a.date < b.date ? -1 : 1)); };
  const on = async (n) => (await all()).find((x) => x.date === D(n)) || null;

  console.log('\nthe month, from the academy');
  let r = await rep();
  check('sessions come with coach, length and club', r._status === 200 && r.sessions.every((x) => x.coach === 'Nina' && x.duration === 90 && x.venueId === club), r);
  check('nothing before the class was created', (await all()).every((x) => x.date >= D(-60)) && (await all()).filter((x) => x.done).length === 9, (await all()).map((x) => x.date));
  await call({ path: 'attendance', classId: k, date: D(-1), marks: { [kid]: 'present' } }, ANA);
  check('it says where attendance was taken', (await on(-1)).marked === true && (await on(-8)).marked === false);
  await call({ path: 'substitute', classId: k, date: D(-8), coachId: rui }, ANA);
  check('the substitute gets the hours', (await on(-8)).coach === 'Rui' && (await on(-8)).insteadOf === 'Nina');
  await call({ path: 'closure', closure: { classId: k, from: D(-15), to: D(-15) } }, ANA);
  check('a cancelled session does not count', (await on(-15)) === null);

  console.log('\nchanging a class leaves the past alone');
  await save('classes', Object.assign({ id: k }, base, { level: 4 }), Object.assign({ id: k }, base));
  check('a change of level or players writes no history', DB.ClassHistory.length === 0);
  const b2 = Object.assign({ id: k }, base, { level: 4 });
  await save('classes', Object.assign({}, b2, { coachId: rui, start: '10:00', duration: 60 }), b2);
  check('a change of coach and time does', DB.ClassHistory.length === 1 && DB.ClassHistory[0].CoachName === 'Nina' && String(DB.ClassHistory[0].FromDate) === String(S.addDays(today, -60)), DB.ClassHistory);
  let y = await on(-1), nx = await on(6);
  check('last week stays Nina\'s 90 minutes', y.coach === 'Nina' && y.duration === 90 && y.start === '18:00', y);
  check('from now on it is Rui\'s hour', !nx || (nx.coach === 'Rui' && nx.duration === 60), nx);
  await save('classes', Object.assign({}, b2, { coachId: rui, start: '11:00', duration: 60 }), Object.assign({}, b2, { coachId: rui, start: '10:00', duration: 60 }));
  check('changing it twice on one day adds nothing', DB.ClassHistory.length === 1);

  console.log('\ndeleting');
  const before = (await all()).filter((x) => x.done).map((x) => x.date + x.coach + x.duration).join();
  await call({ path: 'delete', collection: 'classes', id: k }, ANA);
  check('a deleted class keeps what was given', (await all()).filter((x) => x.done).map((x) => x.date + x.coach + x.duration).join() === before);
  check('…and nothing to come', (await all()).every((x) => x.done));
  check('the cancelled session is still not counted', (await on(-15)) === null);
  check('the planner no longer hears of it', (await call({ path: 'data' }, ANA)).closures.length === 0);
  await call({ path: 'delete', collection: 'coaches', id: nina }, ANA); await call({ path: 'delete', collection: 'coaches', id: rui }, ANA);
  check('nor do deleted coaches lose their name', (await on(-1)).coach === 'Nina' && (await on(-8)).coach === 'Rui' && (await on(-8)).insteadOf === 'Nina', await on(-8));

  console.log('\nwho may ask');
  check('a coordinator may', (await rep(CARL))._status === 200);
  check('coaches and viewers may not', (await rep(NINA))._status === 403 && (await rep(VERA))._status === 403);
  check('another academy gets its own: nothing', (await rep(ZED)).sessions.length === 0);
  check('a month that is not one', (await call({ path: 'coach/hours', period: '2026-13' }, ANA)).error === 'bad-period');
  check('a month past the academy\'s history says so', (await rep(ANA, D(-900))).incomplete === true && (await rep()).incomplete === false);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
