/* One person in two academies, old unpaid fees, and reading more than 300 rows
 * in a fixed order. Invented names only. */
'use strict';
const { sdk, api } = require('./_boot.js');
const F = require('../../functions/api/fees.js'), S = require('../../functions/api/sessions.js');
const { DB, setUser, reset } = sdk.__test;
console.error = () => {};
let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail !== undefined ? ' -> ' + JSON.stringify(detail) : '')); }
}
function call(payload, asUser, get) {
  setUser(asUser);
  return new Promise((resolve) => {
    const req = { method: get ? 'GET' : 'POST', headers: { host: 'x.catalystserverless.eu' }, body: payload,
      url: get ? `/execute?path=${payload.path}&in=${payload.inAcademy || ''}` : '/execute' };
    const res = { writeHead(c) { this.code = c; }, end(b) { resolve(Object.assign({ _status: this.code }, JSON.parse(b))); } };
    api(req, res);
  });
}
const U = (e) => ({ email_id: e, first_name: 'N', last_name: 'N' });

(async () => {
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), BEA = U('bea@gaia.pt');
  const mk = (name, ownerEmail) => call({ path: 'admin/academy', academy: { name, ownerEmail, maxClubs: 3, maxUsers: 9 } }, OP);
  const A = await mk('The Hyve', 'ana@hyve.pt'), G = await mk('Gaia', 'bea@gaia.pt'), Z = await mk('Zeta', 'zed@zeta.pt');
  const seat = await call({ path: 'admin/user', user: { academyId: G.id, email: 'ana@hyve.pt', role: 'viewer' } }, OP);
  const club = (name, who, extra) => call(Object.assign({ path: 'save', collection: 'venues', record: { name, courts: 1 } }, extra), who);
  await club('Hyve club', ANA); await club('Gaia club', BEA);

  console.log('\none person, two academies');
  for (const get of [true, false]) {
    let r = await call({ path: 'boot' }, ANA, get);
    check('both are listed, the first one opens', r.academy.name === 'The Hyve' && r.academies.map((a) => a.name).join() === 'The Hyve,Gaia', r.academies);
    r = await call({ path: 'boot', inAcademy: G.id }, ANA, get);
    check('the other opens when asked for, with their role there', r.academy.name === 'Gaia' && r.role === 'viewer' && r.venues[0].name === 'Gaia club' && !r.academy.ownerEmail, r);
  }
  check('session answers the same', (await call({ path: 'session', inAcademy: G.id }, ANA)).academy.name === 'Gaia');
  check('data and the 30-second check follow it', (await call({ path: 'data', inAcademy: G.id }, ANA)).academy.name === 'Gaia');
  check('a viewer there cannot write there', (await club('X', ANA, { inAcademy: G.id }))._status === 403);
  check('…but still owns the first', !!(await club('Second', ANA, { inAcademy: A.id })).id && DB.Clubs.filter((c) => c.AcademyId === A.id).length === 2);
  let r = await call({ path: 'boot' }, BEA);
  check('someone in one academy gets no list', r.academies.length === 0 && r.academy.name === 'Gaia');

  console.log('\nnever anyone else’s academy');
  r = await call({ path: 'boot', inAcademy: Z.id }, ANA);
  check('asking for a stranger’s opens their own', r.academy.name === 'The Hyve', r.academy);
  for (const path of ['data', 'version', 'save', 'delete', 'academy']) {
    r = await call({ path, inAcademy: Z.id, collection: 'venues', record: { name: 'Sneaky', courts: 1 }, id: '1', name: 'Sneaky' }, ANA);
    check(`${path}: refused`, r._status === 403 && r.error === 'lost-academy', r);
  }
  check('and nothing was written anywhere', !DB.Clubs.some((c) => c.Name === 'Sneaky') && !DB.Academies.some((a) => a.Name === 'Sneaky'));
  await call({ path: 'admin/academy', academy: { id: A.id, name: 'The Hyve', plan: 'SUSPENDED', maxClubs: 3, maxUsers: 9 } }, OP);
  r = await call({ path: 'boot', inAcademy: A.id }, ANA);
  check('one suspended: the other opens, no list', r.academy.name === 'Gaia' && r.role === 'viewer' && r.academies.length === 0, r);
  await call({ path: 'admin/academy', academy: { id: G.id, name: 'Gaia', plan: 'SUSPENDED', maxClubs: 3, maxUsers: 9 } }, OP);
  check('both suspended: says so', (await call({ path: 'boot' }, ANA)).error === 'suspended');
  for (const id of [A.id, G.id]) await call({ path: 'admin/academy', academy: { id, name: id === A.id ? 'The Hyve' : 'Gaia', plan: 'ACTIVE', maxClubs: 3, maxUsers: 9 } }, OP);
  DB.AcademyUsers.find((u) => u.ROWID === seat.id).Status = 'removed';
  r = await club('Late', ANA, { inAcademy: G.id });
  check('removed while the page is open: the save is refused, not moved', r.error === 'lost-academy' && !DB.Clubs.some((c) => c.Name === 'Late'), r);

  console.log('\nold unpaid fees');
  const now = F.periodOf(S.todayIn('Europe/Lisbon')), ago = (n) => F.addMonths(now, -n);
  const fee = (id, n, Status) => DB.Charges.push({ ROWID: id, AcademyId: A.id, PlayerId: '5', PlayerName: 'P', Period: ago(n), Kind: 'monthly', Amount: 45, Status, DueOn: ago(n) * 100 + 8 });
  fee('9001', 12, 'due'); fee('9002', 13, 'due'); fee('9003', 40, 'due'); fee('9004', 13, 'paid'); fee('9005', 12, 'paid'); fee('9006', 20, 'waived');
  r = await call({ path: 'data' }, ANA);
  check('what is still owed stays, however old; settled ones stay a year', r.charges.map((c) => c.id).sort().join() === '9001,9002,9003,9005', r.charges.map((c) => c.id));

  console.log('\nmore than 300 rows');
  for (let i = 0; i < 950; i++) DB.Players.splice((i * 7) % (DB.Players.length + 1), 0, { ROWID: String(7000000 + i), AcademyId: A.id, Name: 'P' + i, Level: 3, Status: 'active' });
  r = await call({ path: 'data' }, ANA);
  check('every one read exactly once', r.players.length === 950 && new Set(r.players.map((p) => p.id)).size === 950, r.players.length);
  DB.AuditLog.length = 0;
  for (let i = 0; i < 700; i++) DB.AuditLog.push({ ROWID: String(8000000 + ((i * 11) % 700)), AcademyId: A.id, Email: 'x', Action: 'update', Summary: String(i), CREATEDTIME: `2026-12-${String(1 + Math.floor(i / 50)).padStart(2, '0')} 10:00:${String(i % 50).padStart(2, '0')}:000` });
  let log = 0; const l = console.info; console.info = (x) => { log = JSON.parse(x).queries; };
  r = await call({ path: 'admin/audit', academyId: A.id }, OP); console.info = l;
  check('the activity list is the newest 300, newest first', r.entries.length === 300 && r.entries[0].summary === '699' && r.entries[299].summary === '400', [r.entries.length, r.entries[0]]);
  check('…read in a single query', log === 3, log);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
