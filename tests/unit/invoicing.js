/* Invoicing through the academy's own app: the pure rules, then connecting,
 * issuing and undoing end to end against a fake MCP server. Invented names. */
'use strict';
const I = require('../../functions/api/invoicing.js');
const S = require('../../functions/api/sessions.js');
const { sdk, api } = require('./_boot.js');
const MCP = require('../../functions/api/mcp.js');
const { DB, setUser, reset } = sdk.__test;
const W = require('../fake/mcpserver.js')();
MCP.net.fetch = W.fetch; MCP.net.lookup = W.lookup;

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
  check('a tax number is checked', I.cleanTaxId('513 171 630') === '513171630' && I.cleanTaxId('PT513171630') === '513171630' && I.cleanTaxId('513171631') === null && I.cleanTaxId('ESB12345678') === 'ESB12345678' && I.cleanTaxId('') === '');
  let bad = [];
  for (const rate of [0, 6, 13, 23]) for (let c = 1; c <= 100000; c += 7) if (!I.sameMoney(Math.round(I.net(c / 100, rate) * (1 + rate / 100) * 100) / 100, c / 100)) bad.push([rate, c]);
  check('the price before VAT always gives the price paid back, to the cent', !bad.length, bad.slice(0, 5));
  check('only public https addresses', ['http://a.pt/x', 'https://localhost/x', 'https://127.0.0.1/', 'https://[::1]/', 'https://a.internal/', 'https://u:p@a.pt/', 'https://a.pt:8443/', 'nonsense', 'https://server/'].every((u) => I.cleanUrl(u) === null) && !!I.cleanUrl('https://mcp.exemplo.pt/mcp'));
  check('no address inside a private network', ['10.1.1.1', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'].every(I.privateIp) && !['8.8.8.8', '2a00:1450::1'].some(I.privateIp));
  check('an app is known by its tools and what they take', I.recognise(W.tools) === 'invoicexpress' && I.recognise(W.tools.slice(1)) === null &&
    I.recognise(W.tools.map((t) => (t.name === 'create_invoice' ? { name: t.name, inputSchema: { properties: { type: {} } } } : t))) === null);
  const setup = { taxes: [{ name: 'IVA23', value: 23 }, { name: 'Isento', value: 0 }], reasons: [{ code: 'M10' }] };
  check('no VAT needs its reason', I.cleanOptions({ item: 'x', tax: { name: 'Isento' } }, setup) === null && I.cleanOptions({ item: 'x', tax: { name: 'Isento', exemption: 'M10' } }, setup).tax.exemption === 'M10' && I.cleanOptions({ item: 'x' }, setup) === null);
  check('a minor\'s document is made out to the guardian', I.buyerOf({ id: '1', name: 'Kid', minor: true, guardianName: 'Rita', guardianContact: '912, rita@x.pt', contact: 'kid@x.pt' }).name === 'Rita' && I.buyerOf({ id: '1', name: 'Kid', minor: true, guardianName: 'Rita', guardianContact: '912, rita@x.pt' }).email === 'rita@x.pt');

  reset();
  const OP = { email_id: 'op@ylp.pt', first_name: 'O', last_name: 'P' }, ANA = { email_id: 'ana@hyve.pt', first_name: 'Ana', last_name: 'S' };
  const ZED = { email_id: 'zed@gaia.pt', first_name: 'Zed', last_name: 'G' }, CO = { email_id: 'co@hyve.pt', first_name: 'Co', last_name: 'O' }, NINA = { email_id: 'nina@hyve.pt', first_name: 'Nina', last_name: 'H' };
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  const B = await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/user', user: { academyId: A.id, email: 'co@hyve.pt', role: 'coordinator' } }, OP);
  await call({ path: 'admin/user', user: { academyId: A.id, email: 'nina@hyve.pt', role: 'viewer' } }, OP);
  const save = (o) => call({ path: 'save', collection: 'players', record: Object.assign({ level: 3 }, o) }, ANA);
  const pl = (await save({ name: 'P One', contact: '912 345 678, one@exemplo.pt', taxId: '513171630' })).id;
  const kid = (await save({ name: 'Kid One', minor: true, guardianName: 'Rita One', guardianContact: '913 000 000' })).id;
  check('a wrong tax number is refused', (await save({ name: 'P Two', taxId: '513171631' })).error === 'bad-taxid');
  const today = S.todayIn('Europe/Lisbon'), day = S.ymd(today);
  const make = async (amount, who, description) => (await call({ path: 'charge', charge: { playerId: who || pl, description: description || 'pack/10', amount, dueOn: day } }, ANA)).id;
  const pay = (id, amount, who) => call({ path: 'payment', items: [{ chargeId: id, amount }], method: 'mbway', paidOn: day }, who || ANA);
  const data = (who) => call({ path: 'data' }, who || ANA), run = (who) => call({ path: 'invoice/run' }, who || ANA);
  const inv = async (id) => (await data()).invoices.filter((x) => x.chargeId === id);

  console.log('\nwithout an app');
  const c0 = await make(10);
  check('payments work as before, and make no document', (await pay(c0, 10)).received === 10 && !DB.Invoices.length && (await data()).invoicing === null);
  check('…and an invoice asks for the app first', (await call({ path: 'invoice/issue', chargeId: c0 }, ANA)).error === 'app-missing');

  console.log('\nconnecting');
  const URL0 = 'https://mcp.invoicexpress.com/mcp', connect = (who) => call({ path: 'invoicing/connect', url: URL0 }, who || ANA);
  check('only the owner connects', (await connect(CO))._status === 403 && (await connect(NINA))._status === 403);
  check('an address inside the network is refused', (await call({ path: 'invoicing/connect', url: 'https://169.254.169.254/' }, ANA)).error === 'app-address');
  W.ips = ['10.0.0.8'];
  check('…also behind a public name', (await connect()).error === 'app-address');
  W.ips = ['34.1.2.3']; W.down = true;
  check('an app that does not answer', (await connect()).error === 'app-unreachable');
  W.down = false; W.dcr = false;
  check('an app that lets nobody register', (await connect()).error === 'app-no-register' && !DB.InvoiceApps.length);
  W.dcr = true;
  let go = await connect(); const q = new URL(go.go).searchParams;
  check('the person is sent to the app\'s own sign-in', /^https:\/\/api-v3\.app\.invoicexpress\.com\/oauth\/authorize\?/.test(go.go) && q.get('code_challenge_method') === 'S256' && q.get('resource') === 'https://mcp.invoicexpress.com' && q.get('scope') === 'mcp:read mcp:drafts mcp:fiscal' && q.get('state').startsWith(`bdj.${A.id}.`), go);
  check('nothing about it says whose academy it is', !/hyve|ana@/i.test(JSON.stringify(W.registered)));
  const fin = (back, who) => call(Object.assign({ path: 'invoicing/finish' }, back), who || ANA);
  check('someone else\'s answer is refused', (await fin(Object.assign(W.approve(go.go), { state: 'bdj.1.x' }))).error === 'app-late' && (await fin(W.approve(go.go), ZED)).error === 'app-late');
  const keepTools = W.tools; W.tools = W.tools.slice(2);
  check('an app Bandeja cannot use is refused', (await fin(W.approve(go.go))).error === 'app-unknown' && (await data()).invoicing === null);
  W.tools = keepTools; go = await connect();
  const back = W.approve(go.go), joined = await fin(back);
  check('connected', joined.app === 'InvoiceXpress' && joined.setup === true, joined);
  check('the same answer does not work twice', (await fin(back)).error === 'app-late');
  let d = await data();
  check('the planner knows the company, not the sign-in', d.invoicing.account === 'Clube Exemplo, Lda' && d.invoicing.options === null && !/at-\d|rt-\d|Secrets/.test(JSON.stringify(d)), d.invoicing);
  check('viewers and other academies see nothing', (await data(NINA)).invoicing === null && (await data(ZED)).invoicing === null);
  check('no document before the VAT is chosen', (await pay(await make(5), 5)).received === 5 && !DB.Invoices.length);

  console.log('\nthe choices');
  const setOpt = (o, who) => call({ path: 'invoicing/options', options: o }, who || ANA);
  const live = await call({ path: 'invoicing/setup' }, ANA);
  check('VAT rates and reasons come from the app', live.taxes.length === 3 && live.reasons.length === 2 && !live.warnings.length, live);
  check('a VAT the app does not have is refused', (await setOpt({ item: 'Aulas', tax: { name: 'IVA99' } })).error === 'bad-vat' && (await setOpt({ item: 'Aulas', tax: { name: 'Isento' } })).error === 'bad-vat');
  check('the owner decides', (await setOpt({ item: 'Aulas', tax: { name: 'IVA23' } }, CO))._status === 403);
  await setOpt({ auto: true, email: true, item: 'Aulas de padel', tax: { name: 'IVA23' } });
  W.account.at_communication_type = 'manual';
  check('an app that does not report by itself is said', (await call({ path: 'invoicing/setup' }, ANA)).warnings[0] === 'manual-report' && (await data()).invoicing.warnings[0] === 'manual-report');
  W.account.at_communication_type = 'auto';

  console.log('\nissuing');
  const c1 = await make(45);
  await pay(c1, 20); let list = await inv(c1);
  check('a payment queues its document', list.length === 1 && list[0].status === 'queued' && list[0].amount === 20 && !!list[0].partId, list);
  check('viewers cannot issue', (await run(NINA))._status === 403);
  let r = await run(CO); list = await inv(c1); let doc = W.docs[W.docs.length - 1];
  check('it is issued, numbered and sent', r.issued === 1 && list[0].status === 'issued' && list[0].number === 'BDJ2026/1' && list[0].emailed && W.emails[0].to === 'one@exemplo.pt', { r, list, e: W.emails });
  check('what the app was told', doc.type === 'invoice_receipts' && doc.status === 'settled' && doc.total === 20 && doc.sent.client.fiscal_id === '513171630' && doc.sent.client.name === 'P One' && doc.sent.items[0].name === 'Aulas de padel' && doc.sent.items[0].description === '10 aulas' && doc.sent.date === `${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)}`, doc.sent);
  await pay(c1, 25); await run(); list = await inv(c1);
  check('each payment has its own', list.length === 2 && list.every((x) => x.status === 'issued') && list.find((x) => !x.partId).amount === 25);
  await run(); check('running again makes nothing', W.docs.length === 2);
  await call({ path: 'invoice/issue', chargeId: c1 }, ANA); await run();
  check('…nor does asking by hand', W.docs.length === 2);
  const ck = await make(30, kid); W.sse = true; await pay(ck, 30); await run(); W.sse = false;
  doc = W.docs[W.docs.length - 1];
  check('a child\'s goes to the guardian, and never names the child', doc.sent.client.name === 'Rita One' && !/Kid/.test(JSON.stringify(doc.sent)) && (await inv(ck))[0].emailed === false, doc.sent);
  const co = await make(12, pl, 'Racket');
  await pay(co, 12);
  check('a one-off without its own VAT is left out', !(await inv(co)).length && (await call({ path: 'invoice/issue', chargeId: co }, ANA)).error === 'no-vat');
  check('the log has it, without a name', DB.AuditLog.some((x) => /1 issued · 0 not issued/.test(x.Summary)));

  console.log('\nwhen something goes wrong');
  const n0 = W.docs.length, c2 = await make(33.33);
  await pay(c2, 33.33); W.lose.create_invoice = 1; r = await run();
  check('the line drops after the app made it', r.why === 'app-unreachable' && (await inv(c2))[0].status === 'working' && W.docs.length === n0 + 1, { r, i: await inv(c2) });
  check('…undoing waits for it', (await call({ path: 'charge/status', id: c2, status: 'due' }, ANA)).error === 'invoice-busy');
  await run();
  check('…and the next try finds it instead of making another', W.docs.length === n0 + 1 && (await inv(c2))[0].status === 'issued', await inv(c2));
  const c3 = await make(15); await pay(c3, 15); W.off = 0.01; r = await run();
  check('a total that is not what was paid is never issued', r.failed === 1 && (await inv(c3))[0].problem === 'wrong-total' && W.docs[W.docs.length - 1].status === 'deleted');
  W.off = 0; await run(); check('…and is not tried in a loop', (await inv(c3))[0].status === 'failed');
  W.refuse.create_invoice = 'Client fiscal id is invalid';
  await call({ path: 'invoice/retry', id: (await inv(c3))[0].id }, ANA); await run();
  check('what the app says is kept', /fiscal id is invalid/.test((await inv(c3))[0].problem));
  delete W.refuse.create_invoice; await call({ path: 'invoice/retry', id: (await inv(c3))[0].id }, ANA); await run();
  check('tried again, it goes', (await inv(c3))[0].status === 'issued');
  W.refuse.email_invoice = 'no'; const c4 = await make(8); await pay(c4, 8); await run(); delete W.refuse.email_invoice;
  check('an email that fails does not undo the document', await inv(c4).then(([x]) => x.status === 'issued' && x.problem === 'email' && !x.emailed));
  const c5 = await make(9); await pay(c5, 9); const n1 = W.docs.length;
  const both = await Promise.all([run(), run(CO)]);
  check('two people at once make one', W.docs.length === n1 + 1 && both.filter((x) => x.issued === 1).length === 1, both);
  DB.InvoiceLocks.push({ ROWID: '99', AcademyId: A.id, LockKey: `a${A.id}`, At: Date.now() - 200000 });
  const c6 = await make(7); await pay(c6, 7);
  check('a lock left behind does not block for good', (await run()).issued === 1 && !DB.InvoiceLocks.length);

  console.log('\nthe sign-in');
  const box = () => JSON.parse(DB.InvoiceApps[0].Secrets).now, old = box().access;
  W.access = {}; const c7 = await make(6); await pay(c7, 6); await run();
  check('an ended sign-in renews itself', (await inv(c7))[0].status === 'issued' && box().access !== old);
  W.access = {}; W.refresh = {}; const c8 = await make(4); await pay(c8, 4); r = await run();
  check('one that was withdrawn is said, and nothing is lost', r.why === 'app-signed-out' && (await data()).invoicing.status === 'signed-out' && (await inv(c8))[0].status === 'queued', r);
  check('undoing an issued one waits for the app', (await call({ path: 'charge/status', id: c5, status: 'due', credit: true }, ANA)).error === 'app-signed-out');
  go = await connect(); r = await fin(W.approve(go.go));
  check('connecting the same company again keeps the choices', r.setup === false && (await data()).invoicing.options.tax.name === 'IVA23' && (await run()).issued === 1);

  console.log('\nundoing');
  r = await call({ path: 'charge/status', id: c5, status: 'due' }, ANA);
  check('an issued document is not undone in silence', r.error === 'invoiced' && (await data()).charges.find((c) => c.id === c5).status === 'paid');
  await call({ path: 'charge/status', id: c5, status: 'due', credit: true }, ANA); await run();
  list = await inv(c5); doc = W.docs[W.docs.length - 1];
  check('it takes a credit note', doc.type === 'credit_notes' && doc.total === 9 && doc.sent.owner_invoice_id === Number(DB.Invoices.find((x) => x.ROWID === list.find((y) => !y.credit).id).DocId) && list.find((x) => !x.credit).status === 'credited' && list.find((x) => x.credit).status === 'issued', list);
  await pay(c5, 9); await run();
  check('paid again, it gets a new one', (await inv(c5)).filter((x) => !x.credit && x.status === 'issued').length === 1);
  const c9 = await make(20); await pay(c9, 5); const p9 = (await inv(c9))[0].partId;
  await call({ path: 'payment/delete', id: p9 }, ANA); const n2 = W.docs.length; await run();
  check('one not issued yet is just called off', W.docs.length === n2 && !(await inv(c9)).length);
  check('an invoiced charge is not deleted or changed', (await call({ path: 'charge/delete', id: c7 }, ANA)).error === 'invoiced-keep' && (await call({ path: 'charge', charge: { id: c7, amount: 60, description: 'x', dueOn: day } }, ANA)).error === 'invoiced-keep');
  check('the document opens from the app', (await call({ path: 'invoice/pdf', id: (await inv(c7))[0].id }, CO)).url.startsWith('https://files.invoicexpress.com/'));
  check('…for this academy only', (await call({ path: 'invoice/pdf', id: (await inv(c7))[0].id }, ZED))._status === 404 && (await call({ path: 'invoice/pdf', id: (await inv(c7))[0].id }, NINA))._status === 403);

  console.log('\nleaving');
  await setOpt({ auto: false, email: false, item: 'Aulas', tax: { name: 'Isento', exemption: 'M10' }, otherTax: { name: 'IVA23' } });
  const cA = await make(11); await pay(cA, 11);
  check('switched off, nothing is queued', !(await inv(cA)).length);
  await call({ path: 'invoice/issue', chargeId: cA }, ANA); await run(); doc = W.docs[W.docs.length - 1];
  check('by hand it still goes, with the reason for no VAT', doc.sent.tax_exemption_reason === 'M10' && doc.total === 11 && doc.sent.items[0].unit_price === 11);
  W.account.fiscal_id = '500000000'; go = await connect(); r = await fin(W.approve(go.go));
  check('another company starts from nothing', r.setup === true && (await data()).invoicing.options === null);
  check('…and cannot open the other one\'s documents', (await call({ path: 'invoice/pdf', id: (await inv(c7))[0].id }, ANA)).error === 'app-signed-out');
  await call({ path: 'invoicing/disconnect' }, ANA);
  check('disconnecting forgets the sign-in and keeps the list', !DB.InvoiceApps.length && (await data()).invoicing === null && (await inv(c7)).length === 1);
  await call({ path: 'admin/academy/delete', id: A.id, confirm: 'The Hyve' }, OP);
  check('deleting the academy leaves nothing', !DB.Invoices.length && !DB.InvoiceApps.length, DB.Invoices.length);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
