/* Monthly fees: the pure helpers, then the API end to end against the fake SDK.
 * Invented names only. */
'use strict';
const F = require('../../functions/api/fees.js');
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
  console.log('\nmonths and due dates');
  check('a month converts both ways', F.pint('2026-12') === 202612 && F.pstr(202612) === '2026-12');
  check('a month that does not exist is refused', F.pint('2026-13') === 0 && F.pint('Dec') === 0);
  check('months add across years', F.addMonths(202612, 1) === 202701 && F.addMonths(202601, -1) === 202512 && F.addMonths(202612, -12) === 202512);
  check('the due day stays inside a short month', F.dueDate(202602, 31) === 20260228 && F.dueDate(202612, 8) === 20261208);

  console.log('\nprices are settings');
  const R = { feeCurrency: 'EUR', feeDueDay: 10, feeByWeekly: { 1: 45, 2: '80', 3: '' } };
  check('defaults: euros, due on the 8th, no prices', JSON.stringify(F.feeRules({})) === JSON.stringify({ feeCurrency: 'EUR', feeDueDay: 8, feeByWeekly: {}, pauseFee: 'days', auto: false }));
  check('an empty price is no price, not zero', F.feeRules(R).feeByWeekly['3'] === undefined && F.feeRules(R).feeByWeekly['2'] === 80);
  check('nonsense falls back', F.feeRules({ feeCurrency: 'XYZ', feeDueDay: 40 }).feeCurrency === 'EUR' && F.feeRules({ feeDueDay: 40 }).feeDueDay === 8);
  const classes = [{ id: 'k1', playerIds: ['a', 'b', 'c'] }, { id: 'k2', playerIds: ['b', 'c'] }, { id: 'k3', playerIds: ['c'] }];
  check('one class a week: the 1× price', JSON.stringify(F.feeFor({ id: 'a' }, classes, R)) === JSON.stringify({ amount: 45, weekly: 1, source: 'list' }));
  check('two classes: the 2× price', F.feeFor({ id: 'b' }, classes, R).amount === 80);
  check('three, with no 3× price: unpriced, never guessed', F.feeFor({ id: 'c' }, classes, R).source === 'unpriced' && F.feeFor({ id: 'c' }, classes, R).amount === null);
  check('a player\'s own fee wins', F.feeFor({ id: 'c', monthlyFee: 60 }, classes, R).amount === 60);
  check('a player in no class pays nothing', F.feeFor({ id: 'z' }, classes, R).source === 'none');

  console.log('\ngenerating a month');
  const players = [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Bea' }, { id: 'c', name: 'Caio' }, { id: 'd', name: 'Duda', monthlyFee: 0 },
                   { id: 'e', name: 'Edu' }, { id: 'f', name: 'Fred', monthlyFee: 30 }];
  let plan = F.planMonth({ players, classes: classes.concat([{ id: 'k4', playerIds: ['d'] }]), period: 202612, existing: [], rules: R });
  check('everyone priced gets a charge, due on the academy\'s day',
    plan.create.map((c) => c.playerId + ':' + c.amount + '@' + c.dueOn).join(',') === 'a:45@20261210,b:80@20261210,f:30@20261210', plan.create);
  check('unpriced players are reported, not charged', plan.unpriced.length === 1 && plan.unpriced[0].playerId === 'c');
  check('a fee of 0 makes no charge', plan.free === 1);
  plan = F.planMonth({ players, classes, period: 202612, rules: R,
    existing: [{ playerId: 'a', period: 202612, monthly: true }, { playerId: 'b', period: 202612, monthly: false }] });
  check('running it twice does not double a fee; a one-off charge does not count',
    plan.already === 1 && !plan.create.some((c) => c.playerId === 'a') && plan.create.some((c) => c.playerId === 'b'));

  console.log('\npayments');
  check('paid needs a known method', F.statusChange('paid', 'gold', 20261205, 20261206) === null);
  check('paid takes today when no day is given', JSON.stringify(F.statusChange('paid', 'mbway', 0, 20261206)) === JSON.stringify({ Status: 'paid', Method: 'mbway', PaidOn: 20261206 }));
  check('not paid in the future', F.statusChange('paid', 'cash', 20261207, 20261206) === null);
  check('back to due clears how and when', JSON.stringify(F.statusChange('due', 'cash', 20261205, 20261206)) === JSON.stringify({ Status: 'due', Method: null, PaidOn: null }));
  check('overdue: due and past its day', F.isOverdue({ status: 'due', dueOn: 20261201 }, 20261206) && !F.isOverdue({ status: 'paid', dueOn: 20261201 }, 20261206));

  /* ─────────── the API ─────────── */
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'info@youlovepadel.pt', Status: 'active' });
  const OP = { email_id: 'info@youlovepadel.pt', first_name: 'Luis', last_name: 'C' };
  const OWNER = { email_id: 'ana@hyve.pt', first_name: 'Ana', last_name: 'S' };
  const OTHER = { email_id: 'bruno@gaia.pt', first_name: 'Bruno', last_name: 'C' };
  const COACH = { email_id: 'nina@hyve.pt', first_name: 'Nina', last_name: 'H' };
  const VIEWER = { email_id: 'vera@hyve.pt', first_name: 'Vera', last_name: 'V' };
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'bruno@gaia.pt', maxClubs: 1, maxUsers: 2 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer']]) {
    await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  }
  const club = (await call({ path: 'save', collection: 'venues', record: { name: 'Riverside', courts: 2 } }, OWNER)).id;
  const nina = (await call({ path: 'save', collection: 'coaches', record: { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club] } }, OWNER)).id;
  const pid = [];
  for (const [n, fee] of [['P One', null], ['P Two', null], ['P Three', 25]]) {
    pid.push((await call({ path: 'save', collection: 'players', record: { name: n, level: 3, monthlyFee: fee } }, OWNER)).id);
  }
  const k1 = (await call({ path: 'save', collection: 'classes', record: { venueId: club, coachId: nina, day: 0, start: '18:00', duration: 60, level: 3, playerIds: pid } }, OWNER)).id;
  await call({ path: 'save', collection: 'classes', record: { venueId: club, coachId: nina, day: 2, start: '18:00', duration: 60, level: 3, playerIds: [pid[1]] } }, OWNER);
  let d = await call({ path: 'data' }, OWNER);
  check('a player\'s own fee is saved and read back', d.players.find((p) => p.id === pid[2]).monthlyFee === 25 && d.players.find((p) => p.id === pid[0]).monthlyFee === null);
  check('an academy starts with no charges', Array.isArray(d.charges) && d.charges.length === 0);

  let r = await call({ path: 'fees/generate', period: '2026-12' }, OWNER);
  check('with no price list only the player with their own fee is charged', r.created === 1 && r.unpriced.length === 2, r);
  await call({ path: 'academy', name: 'The Hyve', rules: Object.assign({}, d.academy.rules, { feeByWeekly: { 1: 45, 2: 80 }, feeDueDay: 10 }) }, OWNER);
  r = await call({ path: 'fees/generate', period: '2026-12' }, OWNER);
  check('after setting prices the rest are charged, none twice', r.created === 2 && r.already === 1 && r.total === 125, r);
  d = await call({ path: 'data' }, OWNER);
  const dec = d.charges.filter((c) => c.period === '2026-12');
  check('the month holds three charges, each due on the day set when it was made',
    dec.length === 3 && dec.every((c) => c.status === 'due') && dec.find((c) => c.playerId === pid[2]).dueOn === '2026-12-08' &&
    dec.find((c) => c.playerId === pid[0]).dueOn === '2026-12-10', dec);
  check('the description says how many classes', dec.find((c) => c.playerId === pid[1]).description === '2x/week' && dec.find((c) => c.playerId === pid[1]).amount === 80);
  check('the player\'s name travels with the charge', dec.every((c) => /^P /.test(c.playerName)));
  check('every write is audited', DB.AuditLog.some((a) => a.Action === 'fees'));

  const c1 = dec.find((c) => c.playerId === pid[0]).id;
  r = await call({ path: 'charge/status', id: c1, status: 'paid', method: 'mbway', paidOn: '2026-12-03' }, OWNER);
  check('marking paid', r.ok === true, r);
  d = await call({ path: 'data' }, OWNER);
  let c = d.charges.find((x) => x.id === c1);
  check('paid, with how and when', c.status === 'paid' && c.method === 'mbway' && c.paidOn === '2026-12-03', c);
  r = await call({ path: 'charge/status', id: c1, status: 'paid', method: 'bitcoin' }, OWNER);
  check('an unknown method is refused', r._status === 400 && r.error === 'bad-payment');
  r = await call({ path: 'charge/status', id: c1, status: 'due' }, OWNER);
  d = await call({ path: 'data' }, OWNER);
  c = d.charges.find((x) => x.id === c1);
  check('undo puts it back to due, forgetting how', c.status === 'due' && !c.method && !c.paidOn, c);

  r = await call({ path: 'charge', charge: { playerId: pid[0], description: 'Tournament entry', amount: 15, dueOn: '2026-12-20' } }, OWNER);
  check('a one-off charge', !!r.id, r);
  d = await call({ path: 'data' }, OWNER);
  c = d.charges.find((x) => x.id === r.id);
  check('…is kept apart from the monthly fee', c && c.kind === 'other' && c.period === '2026-12' && c.amount === 15);
  r = await call({ path: 'fees/generate', period: '2026-12' }, OWNER);
  check('and does not stop or double the monthly fee', r.created === 0 && r.already === 3, r);
  r = await call({ path: 'charge', charge: { id: c.id, description: 'Tournament entry (doubles)', amount: 20, dueOn: '2026-12-21' } }, OWNER);
  d = await call({ path: 'data' }, OWNER);
  check('a charge can be edited', d.charges.find((x) => x.id === c.id).amount === 20);
  check('nonsense amounts are refused', (await call({ path: 'charge', charge: { playerId: pid[0], description: 'x', amount: -3, dueOn: '2026-12-20' } }, OWNER))._status === 400);
  r = await call({ path: 'charge/delete', id: c.id }, OWNER);
  d = await call({ path: 'data' }, OWNER);
  check('and deleted', !d.charges.some((x) => x.id === c.id));

  console.log('\nwho sees money');
  d = await call({ path: 'data' }, COACH);
  check('a coach gets no charges', Array.isArray(d.charges) && d.charges.length === 0);
  check('…and no fees on players', d.players.every((p) => p.monthlyFee === null));
  d = await call({ path: 'data' }, VIEWER);
  check('a viewer gets no charges and no fees', d.charges.length === 0 && d.players.every((p) => p.monthlyFee === null));
  for (const [p, body] of [['fees/generate', { period: '2026-12' }], ['charge/status', { id: c1, status: 'paid', method: 'cash' }],
                           ['charge', { charge: { playerId: pid[0], description: 'x', amount: 5, dueOn: '2026-12-20' } }], ['charge/delete', { id: c1 }]]) {
    check(`a coach cannot ${p}`, (await call(Object.assign({ path: p }, body), COACH))._status === 403);
    check(`a viewer cannot ${p}`, (await call(Object.assign({ path: p }, body), VIEWER))._status === 403);
  }
  r = await call({ path: 'charge/status', id: c1, status: 'paid', method: 'cash' }, OTHER);
  check('another academy cannot touch the charge', r._status !== 200 && DB.Charges.find((x) => String(x.ROWID) === String(c1)).Status === 'due', r);
  d = await call({ path: 'data' }, OTHER);
  check('…nor see it', d.charges.length === 0);
  r = await call({ path: 'charge', charge: { playerId: pid[0], description: 'x', amount: 5, dueOn: '2026-12-20' } }, OTHER);
  check('…nor charge its players', r._status === 404, r);
  check('the operator acting as the academy sees them', (await call({ path: 'data', asAcademy: A.id }, OP)).charges.length === 3);

  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
