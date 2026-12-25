/* Another coach for one session. Invented names only. */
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


console.log('\nwhich substitutes still count');
const K = [{ id: 'k', day: 0, coachId: 'a' }], mon = 20261207, sub = (more) => Object.assign({ id: '1', classId: 'k', date: mon, coachId: 'b' }, more);
const n = (list) => S.liveSubs(list, K, ['a', 'b', 'c']).length;
check('a normal one', n([sub()]) === 1);
check('one per session: the first', n([sub(), sub({ id: '2', coachId: 'c' })]) === 1);
check('the class has moved to another weekday', n([sub({ date: 20261208 })]) === 0);
check('the substitute now teaches it every week', n([sub({ coachId: 'a' })]) === 0);
check('the coach or the class is gone', n([sub({ coachId: 'x' }), sub({ classId: 'x' })]) === 0);

(async () => {
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), NINA = U('nina@hyve.pt'), RUI = U('rui@hyve.pt'), SARA = U('sara@hyve.pt'), VERA = U('vera@hyve.pt'), ZED = U('zed@gaia.pt');
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['rui@hyve.pt', 'coach'], ['sara@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer']]) await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  const save = async (collection, record, who) => (await call({ path: 'save', collection, record }, who || ANA)).id;
  const today = S.todayIn('Europe/Lisbon'), D = (k) => S.ymd(S.addDays(today, k)), wd = S.weekday(today);
  const club = await save('venues', { name: 'Riverside', courts: 2 });
  const nina = await save('coaches', { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club] });
  const rui = await save('coaches', { name: 'Rui', certLevel: 3, email: 'rui@hyve.pt', venueIds: [club], hours: [{ day: 1, from: '18:00', to: '20:00' }] });
  const sara = await save('coaches', { name: 'Sara', certLevel: 3, email: 'sara@hyve.pt', venueIds: [club] });
  const kid = await save('players', { name: 'Kid One', level: 3, notes: 'private remark', minor: true, guardianName: 'G One', guardianContact: '912 000 000', monthlyFee: 40 });
  const own = await save('players', { name: 'Rui Own', level: 3, notes: 'serve' });
  const k = await save('classes', { venueId: club, coachId: nina, day: wd, start: '18:00', duration: 60, level: 3, capacity: null, playerIds: [kid] });
  await save('classes', { venueId: club, coachId: rui, day: wd, start: '20:00', duration: 60, level: 3, capacity: null, playerIds: [own] });
  const put = (date, coachId, who, classId) => call({ path: 'substitute', classId: classId || k, date, coachId }, who || ANA);
  const data = (who) => call({ path: 'data' }, who);
  const mark = (date, who) => call({ path: 'attendance', classId: k, date, marks: { [kid]: 'present' } }, who);

  console.log('\nchoosing one');
  check('before: Rui does not see the class', !(await data(RUI)).classes.some((c) => c.id === k));
  check('before: nor may he mark it', (await mark(D(0), RUI))._status === 403);
  check('it is saved', (await put(D(0), rui))._status === 200 && DB.Substitutions.length === 1);
  let d = await data(ANA);
  check('the owner sees who and when', d.substitutes.length === 1 && d.substitutes[0].coachId === rui && d.substitutes[0].date === D(0), d.substitutes);
  check('the weekly class keeps its coach', d.classes.find((c) => c.id === k).coachId === nina);
  check('the log says who', DB.AuditLog.some((l) => l.Action === 'substitute' && /Rui/.test(l.Summary)));
  check('other planners notice', !!d.academy.revision);

  console.log('\nwhat the substitute gets');
  await call({ path: 'attendance', classId: k, date: D(-7), marks: { [kid]: 'absent' } }, ANA);
  d = await data(RUI);
  const kd = d.players.find((p) => p.id === kid) || {};
  check('the class, marked as a cover', d.classes.length === 2 && d.classes.find((c) => c.id === k).cover === true && !d.classes.find((c) => c.id !== k).cover, d.classes);
  check('its players, with the guardian to call', kd.guardianContact === '912 000 000', kd);
  check('but no private notes, nor fees', kd.notes === '' && kd.monthlyFee === null);
  check('their own players keep their notes', d.players.find((p) => p.id === own).notes === 'serve');
  check('attendance of that day only', d.attendance.length === 0, d.attendance);
  const nn = d.coaches.find((c) => c.id === nina);
  check('the usual coach by name only', nn.name === 'Nina' && nn.email === '' && nn.hours.length === 0, nn);
  check('they may mark that day', (await mark(D(0), RUI))._status === 200);
  check('…and no other', (await mark(D(-7), RUI))._status === 403);
  check('…nor read the history or write notes', (await call({ path: 'player/history', id: kid }, RUI))._status === 403 && (await call({ path: 'note', playerId: kid, body: 'x' }, RUI))._status === 403);
  d = await data(NINA);
  check('the usual coach sees who stands in, not their hours', d.substitutes.length === 1 && d.coaches.find((c) => c.id === rui).name === 'Rui' && d.coaches.find((c) => c.id === rui).hours.length === 0, d.coaches);
  d = await data(SARA);
  check('a third coach sees nothing of it', d.substitutes.length === 0 && d.classes.length === 0 && d.coaches.length === 1);
  check('a viewer sees it', (await data(VERA)).substitutes.length === 1);

  console.log('\na week later');
  await put(D(-7), sara);
  check('seven days after, they still see it and may mark it', (await data(SARA)).classes.length === 1 && (await mark(D(-7), SARA))._status === 200);
  await put(D(-14), sara); await put(D(-7), null);
  check('after that, no more', (await data(SARA)).classes.length === 0 && (await mark(D(-14), SARA))._status === 403);

  console.log('\nchanging and refusing');
  await put(D(0), sara);
  check('changing it leaves one', DB.Substitutions.filter((x) => String(x.SessionDate) === String(today)).length === 1 && (await mark(D(0), RUI))._status === 403);
  check('choosing the usual coach gives it back', (await put(D(0), nina))._status === 200 && !(await data(ANA)).substitutes.some((x) => x.date === D(0)));
  check('coaches and viewers cannot', (await put(D(0), rui, RUI))._status === 403 && (await put(D(0), rui, VERA))._status === 403);
  check('another academy cannot', (await put(D(0), rui, ZED))._status === 404);
  const zc = await save('coaches', { name: 'Zoe', certLevel: 3, venueIds: [] }, ZED);
  check('nor can its coach be chosen', (await put(D(0), zc)).error === 'bad-reference');
  check('a day the class does not run', (await put(D(1), rui)).error === 'wrong-day');
  check('years away', (await put(D(7 * 60), rui)).error === 'bad-dates');
  const c = await call({ path: 'closure', closure: { classId: k, from: D(7), to: D(7) } }, ANA);
  check('a cancelled session', (await put(D(7), rui)).error === 'closed', c);

  console.log('\ntwo people at once');
  const before = DB.Substitutions.length;
  const two = await Promise.all([put(D(14), rui), put(D(14), sara)]);
  const left = DB.Substitutions.filter((x) => String(x.SessionDate) === String(S.addDays(today, 14)));
  check('one stays', left.length === 1 && DB.Substitutions.length === before + 1, left);
  check('whoever was told yes is the one who stays', two.some((r) => r._status === 200), two.map((r) => [r._status, r.error]));

  console.log('\nnothing left behind');
  await call({ path: 'delete', collection: 'coaches', id: sara }, ANA);
  check('a deleted coach stands in for nobody from now on', !DB.Substitutions.some((x) => String(x.CoachId) === String(sara) && Number(x.SessionDate) >= today) && !(await data(ANA)).substitutes.some((x) => x.coachId === sara));
  await put(D(21), rui);
  await call({ path: 'delete', collection: 'classes', id: k }, ANA);
  check('a deleted class has no substitutes to come', !DB.Substitutions.some((x) => Number(x.SessionDate) > today) && (await data(ANA)).substitutes.length === 0, DB.Substitutions);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
