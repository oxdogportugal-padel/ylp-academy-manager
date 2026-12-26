/* What coaches are paid: rates by month, and payments. Against the fake SDK.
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
  console.log('\nthe rate of a month');
  const R = [{ coachId: 'a', from: 0, rate: 15 }, { coachId: 'a', from: 202612, rate: 18 }, { coachId: 'b', from: 202612, rate: 0 }];
  check('the latest that had started', F.rateIn(R, 'a', 202611) === 15 && F.rateIn(R, 'a', 202612) === 18 && F.rateIn(R, 'a', 202703) === 18);
  check('not set is not zero', F.rateIn(R, 'b', 202611) === null && F.rateIn(R, 'b', 202701) === 0 && F.rateIn(R, 'c', 202612) === null);

  reset();
  const U = (e) => ({ email_id: e, first_name: 'N', last_name: 'N' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), NINA = U('nina@hyve.pt'), VERA = U('vera@hyve.pt'), ZED = U('zed@gaia.pt');
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer']]) await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  const club = (await call({ path: 'save', collection: 'venues', record: { name: 'Riverside', courts: 2 } }, ANA)).id;
  const nina = (await call({ path: 'save', collection: 'coaches', record: { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club] } }, ANA)).id;
  const k = (await call({ path: 'save', collection: 'classes', record: { venueId: club, coachId: nina, day: 0, start: '18:00', duration: 90, level: 3, capacity: null, playerIds: [] } }, ANA)).id;
  DB.Classes[0].CREATEDTIME = S.ymd(S.addDays(S.todayIn('Europe/Lisbon'), -90)) + ' 09:00:00:000';
  const today = S.todayIn('Europe/Lisbon'), day = S.ymd(today), now = F.periodOf(today), M = (n) => F.pstr(F.addMonths(now, n));
  const rep = (n) => call({ path: 'coach/hours', period: M(n) }, ANA);
  const rate = (v, from, who) => call({ path: 'coach/rate', coachId: nina, rate: v, from }, who || ANA);
  const pay = (amount, seen, who, n) => call({ path: 'coach/pay', coachId: nina, period: M(n === undefined ? -1 : n), amount, method: 'transfer', paidOn: day, seen }, who || ANA);

  console.log('\nrates');
  check('none until one is set', (await rep(-1)).rates.length === 0);
  await rate(15, '');
  check('since always: the past too', (await rep(-1)).rates[0].rate === 15 && (await rep(0)).rates[0].rate === 15);
  await rate(20, M(0));
  check('a raise from this month leaves last month alone', (await rep(-1)).rates[0].rate === 15 && (await rep(0)).rates[0].rate === 20);
  await rate(17.5, M(-1));
  check('an earlier start replaces what came after', (await rep(-2)).rates[0].rate === 15 && (await rep(-1)).rates[0].rate === 17.5 && (await rep(0)).rates[0].rate === 17.5 && DB.CoachRates.length === 2, DB.CoachRates);
  await Promise.all([rate(21, M(0)), rate(22, M(0))]);
  check('set twice at once, one stays', DB.CoachRates.filter((x) => Number(x.FromPeriod) === now).length <= 1, DB.CoachRates);
  check('nonsense is refused', (await rate(-1, '')).error === 'bad-amount' && (await rate('', '')).error === 'bad-amount' && (await rate(10, '2026-13')).error === 'bad-period');

  console.log('\npayments');
  let r = await pay(30, 0);
  let d = await rep(-1);
  check('recorded for its month', r.ok && d.paid.length === 1 && d.paid[0].amount === 30 && d.paid[0].coachId === nina && (await rep(0)).paid.length === 0, d.paid);
  check('paying from an old screen is refused', (await pay(30, 0)).error === 'coach-paid' && (await rep(-1)).paid.length === 1);
  const two = await Promise.all([pay(20, 30), pay(20, 30)]);
  check('two at once never both stay', (await rep(-1)).paid.length <= 2 && two.some((x) => x.error === 'coach-paid'), two);
  for (const x of (await rep(-1)).paid.slice(1)) await call({ path: 'coach/pay/delete', id: x.id }, ANA);
  check('one can be removed', (await rep(-1)).paid.length === 1);
  check('it is in the activity log', DB.AuditLog.some((x) => x.Action === 'coach-pay' && /paid 30/.test(x.Summary)));

  console.log('\nwho may');
  for (const [n, u] of [['a coach', NINA], ['a viewer', VERA]]) {
    check(n + ' neither sees nor changes pay', (await rate(99, '', u))._status === 403 && (await pay(1, 30, u))._status === 403 && (await call({ path: 'coach/hours', period: M(-1) }, u))._status === 403 && !/"rates"|17\.5/.test(JSON.stringify(await call({ path: 'data' }, u))));
  }
  const pid = (await rep(-1)).paid[0].id;
  check('another academy cannot', (await rate(99, '', ZED))._status === 404 && (await pay(1, 0, ZED))._status === 404 && (await call({ path: 'coach/pay/delete', id: pid }, ZED))._status !== 200 && (await rep(-1)).paid.length === 1);
  await call({ path: 'delete', collection: 'classes', id: k }, ANA); await call({ path: 'delete', collection: 'coaches', id: nina }, ANA);
  d = await rep(-1);
  check('a coach who left still shows, with what is owed and paid', d.sessions.length >= 4 && d.sessions[0].coach === 'Nina' && d.rates[0].rate === 17.5 && d.paid[0].coach === 'Nina', d);
  check('…and can still be paid', (await pay(5, 30)).ok === true);

  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
