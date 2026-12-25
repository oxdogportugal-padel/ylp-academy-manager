/* Court hours of a club and working hours of a coach. Invented names only. */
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


console.log('\nchecking the lines');
const h = (day, from, to, courts) => Object.assign({ day, from, to }, courts === undefined ? {} : { courts });
check('they come back in order', JSON.stringify(S.checkHours([h(2, '18:00', '22:00'), h(1, '20:00', '22:00'), h(1, '09:00', '12:00')])) === JSON.stringify([h(1, '09:00', '12:00'), h(1, '20:00', '22:00'), h(2, '18:00', '22:00')]));
check('none is fine', JSON.stringify(S.checkHours([], 3)) === '[]');
check('one ending as the next starts is fine', !!S.checkHours([h(1, '18:00', '20:00', 3), h(1, '20:00', '22:00', 1)], 3));
for (const [why, list, courts] of [['an overlap', [h(1, '18:00', '20:00'), h(1, '19:59', '22:00')]], ['the end before the start', [h(1, '20:00', '18:00')]],
  ['no such day', [h(7, '18:00', '20:00')]], ['a missing day', [h(null, '18:00', '20:00')]], ['no such time', [h(1, '18:00', '24:00')]], ['more courts than the club has', [h(1, '18:00', '20:00', 4)], 3],
  ['no courts', [h(1, '18:00', '20:00', 0)], 3], ['half a court', [h(1, '18:00', '20:00', 1.5)], 3], ['not a list', 'x'], ['an empty line', [null]]]) check('refused: ' + why, S.checkHours(list, courts) === null);

(async () => {
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), NINA = U('nina@hyve.pt'), VERA = U('vera@hyve.pt'), ZED = U('zed@gaia.pt');
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer']]) await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  const save = (collection, record, who) => call({ path: 'save', collection, record }, who || ANA);
  const data = (who) => call({ path: 'data' }, who || ANA);

  console.log('\nsaving and reading');
  const club = { name: 'Riverside', courts: 3, hours: [h(1, '18:00', '22:00', 3), h(3, '18:00', '20:00', 1)] };
  club.id = (await save('venues', club)).id;
  const coach = { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club.id], hours: [h(1, '17:00', '21:00')] };
  coach.id = (await save('coaches', coach)).id;
  let d = await data();
  check('a club keeps its court hours', JSON.stringify(d.venues[0].hours) === JSON.stringify(club.hours), d.venues[0]);
  check('a coach keeps their working hours', JSON.stringify(d.coaches[0].hours) === JSON.stringify(coach.hours), d.coaches[0]);
  check('the rows carry the academy', DB.CourtAllocations.concat(DB.CoachHours).every((r) => String(r.AcademyId) === String(A.id)));
  const ids = () => DB.CourtAllocations.map((r) => r.ROWID).join();
  const was = ids();
  await save('venues', Object.assign({}, club, { name: 'Riverside 2' }));
  check('saving without touching them writes nothing', ids() === was);
  await save('venues', { id: club.id, name: 'Riverside', courts: 3 });
  check('a planner that does not know about hours leaves them alone', DB.CourtAllocations.length === 2);
  await save('venues', Object.assign({}, club, { hours: [h(5, '09:00', '13:00', 2)] }));
  d = await data();
  check('new lines replace the old ones', JSON.stringify(d.venues[0].hours) === JSON.stringify([h(5, '09:00', '13:00', 2)]) && DB.CourtAllocations.length === 1);
  const bad = await save('venues', Object.assign({}, club, { hours: [h(1, '18:00', '22:00', 9)] }));
  check('wrong hours are refused, and nothing changes', bad._status === 400 && bad.error === 'bad-hours' && DB.CourtAllocations.length === 1, bad);
  const none = await save('venues', { name: 'Ghost', courts: 1, hours: [h(1, '22:00', '18:00', 1)] });
  check('a new club with wrong hours is not created', none._status === 400 && !DB.Clubs.some((c) => c.Name === 'Ghost'));
  check('the log says what the hours are', DB.AuditLog.some((l) => /Sat 09:00–13:00 ×2/.test(l.Summary)), DB.AuditLog.slice(-1));

  console.log('\nwho sees and changes them');
  const other = await data(ZED);
  check('another academy sees none', other.venues.length === 0 && other.coaches.length === 0);
  check('…and cannot change them', (await save('venues', club, ZED))._status === 404 && (await save('coaches', coach, ZED))._status === 404 && DB.CourtAllocations.length === 1);
  check('a coach cannot change them', (await save('coaches', Object.assign({}, coach, { hours: [] }), NINA))._status === 403 && DB.CoachHours.length === 1);
  check('a coach sees their own', (await data(NINA)).coaches[0].hours.length === 1);
  const v = await data(VERA);
  check('a viewer sees when there are courts, not when coaches work', v.venues[0].hours.length === 1 && v.coaches[0].hours.length === 0, v.coaches);

  console.log('\nclearing and deleting');
  await save('coaches', Object.assign({}, coach, { hours: [] }));
  check('removing every line means all week again', DB.CoachHours.length === 0);
  await save('coaches', coach);
  await call({ path: 'delete', collection: 'coaches', id: coach.id }, ANA);
  await call({ path: 'delete', collection: 'venues', id: club.id }, ANA);
  check('hours go with their club and coach', DB.CoachHours.length === 0 && DB.CourtAllocations.length === 0);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
