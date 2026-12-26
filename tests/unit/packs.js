/* Class packs: counting down from attendance, and no monthly fee meanwhile.
 * Invented names only. */
'use strict';
const F = require('../../functions/api/fees.js');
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
  console.log('\ncounting');
  const K = (o) => Object.assign({ id: '1', playerId: 'a', size: 3, from: 20261201, to: 99991231, ended: 0 }, o);
  const M = (d, status, p) => ({ playerId: p || 'a', date: 20261200 + d, status: status || 'present' });
  const use = (k, m, rules, today) => F.packUse(k, m, rules, today || 20261220);
  let u = use([K()], [M(3), M(10), M(10, 'present', 'b')]);
  check('each class attended takes one, nobody else\'s', u[0].left === 1 && u[0].state === 'open', u);
  check('a missed class takes none', use([K()], [M(3, 'excused'), M(4, 'absent')])[0].left === 3);
  check('a no-show does when the academy says so', use([K()], [M(3, 'excused'), M(4, 'absent')], { packNoShow: true })[0].left === 2);
  check('…but not when it earns a make-up', use([K()], [M(4, 'absent')], { packNoShow: true, makeupOnAbsence: 'any' })[0].left === 3);
  u = use([K()], [M(17), M(3), M(10), M(18)]);
  check('used up, on which day, and one over', u[0].state === 'used' && u[0].fullOn === 20261217 && u[0].extra === 1, u);
  u = use([K(), K({ id: '2', from: 20261205 })], [M(3), M(10), M(17), M(18)]);
  check('the oldest first, then the next', u[0].left === 0 && u[1].left === 2 && !u[1].extra, u);
  check('not before it started', use([K({ from: 20261211 })], [M(10), M(17)])[0].left === 2);
  u = use([K({ to: 20261212 })], [M(10), M(17)]);
  check('nor after it expired', u[0].left === 2 && u[0].state === 'expired' && u[0].extra === 1, u);
  check('who pays by pack in a month', F.onPack('a', 202612, [K()]) && !F.onPack('a', 202611, [K()]) && F.onPack('a', 202612, [K({ ended: 20261215 })]) && !F.onPack('a', 202701, [K({ ended: 20261215 })]) && !F.onPack('b', 202612, [K()]));

  reset();
  const U = (e) => ({ email_id: e, first_name: 'N', last_name: 'N' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), NINA = U('nina@hyve.pt'), VERA = U('vera@hyve.pt'), ZED = U('zed@gaia.pt');
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer']]) await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  const save = async (collection, record) => (await call({ path: 'save', collection, record }, ANA)).id;
  const today = S.todayIn('Europe/Lisbon'), D = (n) => S.ymd(S.addDays(today, n)), month = D(0).slice(0, 7);
  const club = await save('venues', { name: 'Riverside', courts: 2 });
  const nina = await save('coaches', { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club] });
  const p1 = await save('players', { name: 'P One', level: 3, monthlyFee: 40 }), p2 = await save('players', { name: 'P Two', level: 3, monthlyFee: 40 });
  await save('classes', { venueId: club, coachId: nina, day: 0, start: '18:00', duration: 60, level: 3, capacity: null, playerIds: [p1, p2] });
  const mark = (p, n, status) => DB.Attendance.push({ ROWID: '77' + p + (n + 5000), AcademyId: A.id, ClassId: '1', SessionDate: S.addDays(today, n), PlayerId: p, Status: status || 'present' });
  const packs = async (who) => (await call({ path: 'data' }, who || ANA)).packs;
  const sell = (o, who) => call(Object.assign({ path: 'pack', playerId: p1, size: 3, price: 90, from: D(-30), to: '', seen: 0 }, o), who || ANA);

  console.log('\nselling');
  mark(p1, -40); mark(p1, -20); mark(p1, -90); mark(p2, -20);
  let r = await sell();
  let k = (await packs())[0], ch = (await call({ path: 'data' }, ANA)).charges[0];
  check('sold, counting from its start', r._status === 200 && k.left === 2 && k.to === '' && k.state === 'open', { r, k });
  check('its price is an ordinary charge', ch.amount === 90 && ch.kind === 'other' && ch.description === 'pack/3' && ch.status === 'due' && k.chargeId === ch.id, ch);
  check('an older screen cannot sell it twice', (await sell()).error === 'pack-sold' && DB.Packs.length === 1 && DB.Charges.length === 1);
  const two = await Promise.all([sell({ playerId: p2 }), sell({ playerId: p2 })]);
  check('two at once: never two packs nor two prices', DB.Packs.filter((x) => String(x.PlayerId) === p2).length <= 1 && DB.Charges.length === DB.Packs.length, two);
  for (const x of (await packs()).filter((y) => y.playerId === p2)) await call({ path: 'pack/delete', id: x.id }, ANA);
  check('sold by mistake: goes with its charge', DB.Packs.length === 1 && DB.Charges.length === 1);
  check('nonsense is refused', (await sell({ seen: 1, size: 0 })).error === 'bad-size' && (await sell({ seen: 1, size: 2.5 })).error === 'bad-size' && (await sell({ seen: 1, price: -1 })).error === 'bad-amount' && (await sell({ seen: 1, to: D(-60) })).error === 'bad-dates');

  console.log('\nand the monthly fee');
  r = await call({ path: 'fees/generate', period: month }, ANA);
  check('only the player without a pack is charged', r.created === 1 && r.packs === 1, r);

  console.log('\nused up, and the next');
  mark(p1, -10); mark(p1, -5);
  k = (await packs())[0];
  check('used up', k.state === 'used' && k.left === 0 && k.fullOn === D(-5), k);
  await sell({ seen: 1, from: D(-4), size: 10, price: 0 });
  const all = await packs();
  check('the old one is closed on the day it ran out', all.length === 2 && all[0].state === 'ended' && all[0].ended === D(-5) && all[1].left === 10, all);
  check('a free one makes no charge', DB.Charges.filter((x) => /^pack/.test(x.Description)).length === 1);
  await call({ path: 'payment', items: [{ chargeId: ch.id, amount: 10 }], method: 'cash', paidOn: D(0) }, ANA);
  check('one with money paid is not removed', (await call({ path: 'pack/delete', id: all[0].id }, ANA)).error === 'pack-paid');

  console.log('\nold marks');
  DB.Packs[1].FromDate = S.addDays(today, -1000); mark(p1, -900); mark(p2, -900);
  await call({ path: 'version' }, ANA); await call({ path: 'boot' }, ANA); await call({ path: 'version' }, ANA);
  check('marks a running pack is counted from are kept, others go', DB.Attendance.some((x) => String(x.PlayerId) === p1 && Number(x.SessionDate) === S.addDays(today, -900)) && !DB.Attendance.some((x) => String(x.PlayerId) === p2 && Number(x.SessionDate) === S.addDays(today, -900)), DB.Attendance.map((x) => [x.PlayerId, x.SessionDate]));

  console.log('\nwho may');
  for (const [n, u2] of [['a coach', NINA], ['a viewer', VERA]]) check(n + ' neither sees nor sells packs', (await packs(u2)).length === 0 && (await sell({}, u2))._status === 403 && (await call({ path: 'pack/end', id: all[1].id }, u2))._status === 403);
  check('another academy cannot', (await sell({}, ZED))._status === 404 && (await call({ path: 'pack/end', id: all[1].id }, ZED))._status !== 200 && (await call({ path: 'pack/delete', id: all[1].id }, ZED))._status === 404 && DB.Packs.length === 2);
  await call({ path: 'pack/end', id: all[1].id }, ANA);
  check('ended: back to the monthly fee', (await packs())[1].state === 'ended' && !F.onPack(p1, F.addMonths(F.periodOf(today), 1), DB.Packs.map((x) => ({ playerId: String(x.PlayerId), from: Number(x.FromDate), ended: Number(x.EndedOn) }))));
  await call({ path: 'delete', collection: 'players', id: p1 }, ANA);
  check('a deleted player takes their packs, not their charges', DB.Packs.length === 0 && DB.Charges.length === 2, DB.Charges.length);

  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
