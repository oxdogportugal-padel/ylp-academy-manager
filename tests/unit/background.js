/* The background job: monthly fees, invoices and clean-up with nobody signed
 * in, once each, for every academy on its own. Invented names only. */
'use strict';
const S = require('../../functions/api/sessions.js');
const F = require('../../functions/api/fees.js');
const { sdk, api } = require('./_boot.js');
const MCP = require('../../functions/api/mcp.js');
const job = require('../../functions/background/index.js');
const { DB, setUser, reset } = sdk.__test;
const W = require('../fake/mcpserver.js')();
MCP.net.fetch = W.fetch; MCP.net.lookup = W.lookup;
const errors = []; console.error = (...a) => errors.push(a.join(' '));

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail !== undefined ? ' -> ' + JSON.stringify(detail) : '')); }
}
function call(payload, asUser) {
  setUser(asUser || null);
  return new Promise((resolve) => {
    const req = { method: 'POST', url: '/execute', headers: { host: 'x.catalystserverless.eu' }, body: payload };
    const res = { writeHead(c) { this.code = c; }, end(b) { resolve(Object.assign({ _status: this.code }, JSON.parse(b))); } };
    api(req, res);
  });
}
const U = (e) => ({ email_id: e, first_name: 'N', last_name: 'N' });
const info = console.info; let told = null;
console.info = (...a) => { if (/^\{"background"/.test(a[0])) told = JSON.parse(a[0]); else info(...a); };
/* one run, as Catalyst would start it: no user */
async function run() {
  setUser(null); told = null; let how = '';
  await job({}, { catalystHeaders: {}, getRemainingExecutionTimeMs: () => '890000', closeWithSuccess: () => { how += 'ok'; }, closeWithFailure: () => { how += 'failed'; } });
  return Object.assign({ how }, told);
}
/* "today" is what the rules say it is */
const real = S.todayIn; let day = 20270101;
S.todayIn = () => day;

(async () => {
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), ZED = U('zed@gaia.pt'), VERA = U('vera@hyve.pt');
  const mk = async (name, ownerEmail) => (await call({ path: 'admin/academy', academy: { name, ownerEmail, maxClubs: 3, maxUsers: 9 } }, OP)).id;
  const A = await mk('The Hyve', 'ana@hyve.pt'), G = await mk('Gaia', 'zed@gaia.pt'), X = await mk('Closed', 'x@x.pt');
  await call({ path: 'admin/user', user: { academyId: A, email: 'vera@hyve.pt', role: 'viewer' } }, OP);
  const rules = (o) => Object.assign({ classCapacity: 4, feeByWeekly: { 1: 45 }, feeDueDay: 8 }, o);
  const player = (who, name, fee) => call({ path: 'save', collection: 'players', record: { name, level: 3, contact: '912 345 678, p@exemplo.pt', monthlyFee: fee } }, who);
  await call({ path: 'academy', rules: rules({ feeAuto: true }) }, ANA);
  await call({ path: 'academy', rules: rules({}) }, ZED);
  const p1 = (await player(ANA, 'P One', 45)).id, p2 = (await player(ANA, 'P Two', 30)).id;
  const g1 = (await player(ZED, 'G One', 50)).id;
  const fees = (id, per) => DB.Charges.filter((c) => String(c.AcademyId) === String(id) && c.Period === per);

  console.log('\nmonthly fees');
  check('off unless asked for', F.feeRules({}).auto === false && F.feeRules({ feeAuto: 'x' }).auto === false);
  const r1 = await run();
  check('a run with nobody signed in creates the month', r1.how === 'ok' && r1.fees === 2 && fees(A, 202701).length === 2, r1);
  check('due on the academy\'s day', fees(A, 202701).every((c) => c.DueOn === 20270108 && c.Status === 'due'));
  check('an academy that did not ask gets none', !fees(G, 202701).length);
  check('the log says who did it', DB.AuditLog.some((l) => l.Action === 'fees' && l.Email === 'Bandeja' && l.Role === 'automatic' && /2 fee/.test(l.Summary)));
  await call({ path: 'charge/delete', id: fees(A, 202701)[0].ROWID }, ANA);
  await run(); day = 20270103; await run();
  check('one deleted on purpose does not come back', fees(A, 202701).length === 1, fees(A, 202701).length);
  day = 20270206; await run();
  check('turned on or run late in a month: nothing by surprise', !fees(A, 202702).length);
  day = 20270215; await call({ path: 'fees/generate', period: '2027-03' }, ANA);
  await call({ path: 'charge/delete', id: fees(A, 202703)[0].ROWID }, ANA);
  day = 20270301; await run();
  check('a month created by hand is left alone', fees(A, 202703).length === 1);
  day = 20270404; const two = await Promise.all([run(), run()]);
  check('two runs at once charge once', fees(A, 202704).length === 2 && two.length === 2, fees(A, 202704).length);
  day = 20270501;
  DB.AutoRuns.push({ ROWID: '77', AcademyId: A, RunKey: `a${A}-202705`, Kind: 'fees', Day: 0, At: Date.now(), Done: 0 });
  DB.Charges.push({ ROWID: '78', AcademyId: A, PlayerId: p1, PlayerName: 'P One', Period: 202705, Kind: 'monthly', Amount: 45, Status: 'due', DueOn: 20270508 });
  await run();
  check('one still at work is not joined', fees(A, 202705).length === 1);
  DB.AutoRuns.find((x) => x.ROWID === '77').At = Date.now() - 30 * 60000; await run();
  check('one that died half-way is finished, nobody charged twice', fees(A, 202705).length === 2 && new Set(fees(A, 202705).map((c) => String(c.PlayerId))).size === 2);

  console.log('\ninvoices');
  const go = await call({ path: 'invoicing/connect', url: 'https://mcp.invoicexpress.com/mcp' }, ANA);
  const fin = await call(Object.assign({ path: 'invoicing/finish' }, W.approve(go.go)), ANA);
  check('(the app is connected)', fin.app === 'InvoiceXpress', [go, fin]);
  const opt = await call({ path: 'invoicing/options', options: { item: 'Aulas', tax: { name: 'IVA23' }, auto: true, email: false } }, ANA);
  check('(and the VAT chosen)', opt._status === 200, opt);
  for (const c of fees(A, 202705)) await call({ path: 'payment', items: [{ chargeId: c.ROWID, amount: c.Amount }], method: 'mbway', paidOn: '2027-05-01' }, ANA);
  check('(two wait to be issued)', DB.Invoices.filter((x) => x.Status === 'queued').length === 2);
  DB.InvoiceLocks.push({ ROWID: '79', AcademyId: A, LockKey: `a${A}`, At: Date.now() });
  const busy = await run();
  check('while an open planner is issuing, the job stands back', busy.how === 'ok' && busy.issued === 0 && DB.InvoiceLocks.length === 1, busy);
  DB.InvoiceLocks.length = 0;
  const r2 = await run();
  check('issued with the planner closed', r2.issued === 2 && DB.Invoices.every((x) => x.Status === 'issued' && x.Number) && !DB.InvoiceLocks.length, r2);
  check('and never twice', (await run()).issued === 0 && DB.Invoices.length === 2);

  console.log('\nclean-up and trouble');
  const old = (id, ac) => DB.Attendance.push({ ROWID: id, AcademyId: ac, ClassId: '5', PlayerId: '6', SessionDate: 20240101, Status: 'present' });
  DB.Academies.find((a) => String(a.ROWID) === X).PlanStatus = 'SUSPENDED';
  DB.Academies.find((a) => String(a.ROWID) === X).Settings = JSON.stringify(rules({ feeAuto: true }));
  DB.Players.push({ ROWID: '80', AcademyId: X, Name: 'X One', Level: 3, Status: 'active', MonthlyFee: 40 });
  day = 20270601; old('a1', A); old('a2', X); await run();
  check('old history goes, in a suspended academy too', !DB.Attendance.length);
  check('a suspended academy is charged nothing', !fees(X, 202706).length);
  const st = DB.AutoRuns.find((x) => x.RunKey === `a${A}`);
  check('once a day: the day is remembered', st.Day === 20270601 && st.At > Date.now() - 60000);
  DB.Academies.find((a) => String(a.ROWID) === G).Settings = JSON.stringify(rules({ feeAuto: true }));
  const T = DB.Players; let broke = false;
  day = 20270701; DB.Players = { filter: (f) => { const rows = T.filter(f); if (rows.some((x) => String(x.AcademyId) === String(A))) { broke = true; throw new Error('store down'); } return rows; } };
  const r3 = await run(); DB.Players = T;
  check('trouble in one academy does not stop the others, and is reported', broke && r3.how === 'failed' && r3.errors > 0 && fees(G, 202707).length === 1 && !fees(A, 202707).length, r3);
  check('no name of a player in the logs', !errors.some((e) => /P One|P Two|G One/.test(e)));

  console.log('\nwho sees it');
  const seen = await call({ path: 'data' }, ANA), v = await call({ path: 'data' }, VERA);
  check('the owner is told when it last ran', seen.autoAt > Date.now() - 60000 && seen.academy.rules.feeAuto === true);
  check('a viewer is not', !v.autoAt && v.academy.rules.feeAuto === undefined);
  for (const path of ['background', 'auto', 'admin/background']) check(`no web path starts it: ${path}`, [404, 403].includes((await call({ path }, ANA))._status));
  await call({ path: 'admin/academy/delete', id: A, confirm: 'The Hyve' }, OP);
  check('deleting the academy takes its record too', !DB.AutoRuns.some((x) => String(x.AcademyId) === String(A)));

  S.todayIn = real;
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
