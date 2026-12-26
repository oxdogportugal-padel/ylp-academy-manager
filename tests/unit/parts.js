/* Payments over part of a charge or several: the pure rules, then the API end
 * to end against the fake SDK. Invented names only. */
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
  console.log('\nthe rules');
  check('what is left, to the cent', F.owed({ status: 'due', amount: 0.3 }, [{ amount: 0.1 }]) === 0.2 && F.owed({ status: 'paid', amount: 45 }, []) === 0);
  let plan = F.planPayment([{ chargeId: '1', amount: 45 }, { chargeId: '2', amount: 10.1 }], { 1: 45, 2: 30 });
  check('one payment settles one charge and part of another', plan[0].settles && !plan[1].settles && plan[1].amount === 10.1, plan);
  check('more than is owed is refused', F.planPayment([{ chargeId: '1', amount: 46 }], { 1: 45 }) === 'too-much');
  check('nothing owed any more', F.planPayment([{ chargeId: '1', amount: 5 }], { 1: 0 }) === 'charge-changed');
  check('nonsense is refused', [[], null, [{ chargeId: '1', amount: 0 }], [{ chargeId: '1', amount: 1.234 }], [{ chargeId: '1', amount: 5 }, { chargeId: '1', amount: 5 }]]
    .every((x) => F.planPayment(x, { 1: 45 }) === 'bad-amount'));

  reset();
  const OP = { email_id: 'op@ylp.pt', first_name: 'O', last_name: 'P' };
  const ANA = { email_id: 'ana@hyve.pt', first_name: 'Ana', last_name: 'S' };
  const ZED = { email_id: 'zed@gaia.pt', first_name: 'Zed', last_name: 'G' };
  const NINA = { email_id: 'nina@hyve.pt', first_name: 'Nina', last_name: 'H' };
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/user', user: { academyId: A.id, email: 'nina@hyve.pt', role: 'viewer' } }, OP);
  const pl = (await call({ path: 'save', collection: 'players', record: { name: 'P One', level: 3 } }, ANA)).id;
  const today = S.todayIn('Europe/Lisbon'), day = S.ymd(today), prevDay = S.ymd(F.addMonths(F.periodOf(today), -1) * 100 + 15);
  const make = async (amount) => (await call({ path: 'charge', charge: { playerId: pl, description: 'Fee', amount, dueOn: day } }, ANA)).id;
  const pay = (items, who, more) => call(Object.assign({ path: 'payment', items, method: 'cash', paidOn: day }, more), who || ANA);
  const get = async (id) => (await call({ path: 'data' }, ANA)).charges.find((c) => c.id === id);
  const a = await make(45), b = await make(30);

  console.log('\ntaking money');
  let r = await pay([{ chargeId: a, amount: 45 }, { chargeId: b, amount: 10 }], ANA, { paidOn: prevDay });
  let ca = await get(a), cb = await get(b);
  check('one payment, two charges', r.received === 55 && ca.status === 'paid' && ca.method === 'cash' && ca.paidOn === prevDay && cb.status === 'due' && cb.parts.length === 1 && cb.parts[0].amount === 10, { r, ca, cb });
  check('it is in the activity log, without a name', DB.AuditLog.some((x) => /received 55 · cash/.test(x.Summary) && !/P One/.test(x.Summary)));
  check('the summary counts it on the day it came in', await call({ path: 'month/summary', period: day.slice(0, 7) }, ANA)
    .then((x) => x.previous.received === 55 && x.month.received === 0 && x.month.charged === 75 && x.month.unpaid === 20), await call({ path: 'month/summary', period: day.slice(0, 7) }, ANA));
  check('more than the rest is refused', (await pay([{ chargeId: b, amount: 21 }])).error === 'too-much');
  check('the amount cannot go below what is paid', (await call({ path: 'charge', charge: { id: b, description: 'Fee', amount: 9, dueOn: day } }, ANA)).error === 'below-paid');
  await pay([{ chargeId: b, amount: 20 }]);
  check('the rest settles it', (await get(b)).status === 'paid');
  check('…and only the rest counts on that day', (await call({ path: 'month/summary', period: day.slice(0, 7) }, ANA)).month.received === 20);
  check('paying it again is refused', (await pay([{ chargeId: b, amount: 5 }])).error === 'charge-changed');
  const part = (await get(b)).parts[0].id;
  check('a part of a settled charge stays', (await call({ path: 'payment/delete', id: part }, ANA)).error === 'settled');
  await call({ path: 'charge/status', id: b, status: 'due' }, ANA);
  check('undoing leaves the part', (await get(b)).parts.length === 1);
  await call({ path: 'charge', charge: { id: b, description: 'Fee', amount: 10, dueOn: day } }, ANA);
  check('lowering it to what is paid settles it', await get(b).then((c) => c.status === 'paid' && c.paidOn === prevDay));
  await call({ path: 'charge/status', id: b, status: 'due' }, ANA);
  check('the part can then be removed', (await call({ path: 'payment/delete', id: part }, ANA)).ok && (await get(b)).parts.length === 0);
  check('a day to come is refused', (await pay([{ chargeId: b, amount: 5 }], ANA, { paidOn: S.ymd(S.addDays(today, 1)) })).error === 'bad-payment');

  console.log('\ntwo people at once');
  const c = await make(40);
  const two = await Promise.all([pay([{ chargeId: c, amount: 30 }]), pay([{ chargeId: c, amount: 30 }])]);
  let now = await get(c);
  check('never more than was owed', now.parts.reduce((s, x) => s + x.amount, 0) <= 40 && two.some((x) => x.error === 'charge-changed'), { two, now });
  const d = await make(40);
  const mix = await Promise.all([pay([{ chargeId: d, amount: 40 }]), pay([{ chargeId: d, amount: 15 }])]);
  now = await get(d);
  check('all of it and a part: the two never add up to too much', !(now.status === 'paid' && now.parts.length), { mix, now });

  console.log('\nwho may');
  check('a viewer cannot', (await pay([{ chargeId: c, amount: 1 }], NINA))._status === 403 && (await call({ path: 'payment/delete', id: '1' }, NINA))._status === 403);
  check('another academy cannot pay it', (await pay([{ chargeId: c, amount: 1 }], ZED))._status === 404);
  const e = await make(12); await pay([{ chargeId: e, amount: 2 }]);
  const ep = (await get(e)).parts[0].id;
  check('…nor remove a part', (await call({ path: 'payment/delete', id: ep }, ZED))._status === 404 && (await get(e)).parts.length === 1);
  check('…nor delete the charge', (await call({ path: 'charge/delete', id: e }, ZED))._status !== 200 && (await get(e)).parts.length === 1);
  await call({ path: 'charge/delete', id: e }, ANA);
  check('a deleted charge takes its parts with it', !DB.PartPayments.some((x) => String(x.ChargeId) === e));

  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})();
