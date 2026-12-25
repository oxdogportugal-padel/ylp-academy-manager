/* Who is sent what, what deleting an academy leaves behind (nothing), and how
 * long old history is kept. Invented names only. */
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

(async () => {
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'op@ylp.pt', Status: 'active' });
  const OP = U('op@ylp.pt'), ANA = U('ana@hyve.pt'), NINA = U('nina@hyve.pt'), VERA = U('vera@hyve.pt'), CARL = U('carl@hyve.pt'), ZED = U('zed@gaia.pt');
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  const G = await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'zed@gaia.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer'], ['carl@hyve.pt', 'coordinator']]) await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  await call({ path: 'academy', rules: { classCapacity: 4, feeByWeekly: { 1: 45 }, feeCurrency: 'EUR', feeDueDay: 8, msgPayHow: 'IBAN PT50 0000', msgPhonePrefix: '351' } }, ANA);
  const fill = async (who, coachEmail) => {
    const save = (collection, record) => call({ path: 'save', collection, record }, who);
    const club = (await save('venues', { name: 'Riverside', courts: 2 })).id;
    const coach = (await save('coaches', { name: 'Nina', certLevel: 3, email: coachEmail, venueIds: [club] })).id;
    const kid = (await save('players', { name: 'Kid One', level: 3, minor: true, guardianName: 'G One', guardianContact: '912 000 000', consentGiven: true, consentMethod: 'email' })).id;
    const k = (await save('classes', { venueId: club, coachId: coach, day: 0, start: '18:00', duration: 60, level: 3, capacity: null, playerIds: [kid] })).id;
    await save('requests', { name: 'W One', level: 3, venueId: club, sessions: 1, windows: [{ day: 1, from: '18:00', to: '20:00' }], placed: [] });
    await call({ path: 'fees/generate', period: '2026-12' }, who);
    await call({ path: 'note', playerId: kid, body: 'Good backhand' }, who);
    await call({ path: 'feedback', message: 'hello' }, who);
    return { club, coach, kid, k };
  };
  const a = await fill(ANA, 'nina@hyve.pt');
  await fill(ZED, 'rui@gaia.pt');

  console.log('\nwhat each role is sent');
  for (const path of ['session', 'boot', 'data']) {
    for (const [who, u] of [['a coach', NINA], ['a viewer', VERA]]) {
      const r = await call({ path }, u), txt = JSON.stringify(r.academy) + JSON.stringify(r.players || []) + JSON.stringify(r.coaches || []);
      check(`${path}: ${who} gets no prices, payment details or owner's email`, r._status === 200 && !/feeByWeekly|feeDueDay|IBAN|ana@hyve/.test(txt), txt);
      check(`${path}: …but still the rules the planner needs`, r.academy.rules.classCapacity === 4 && r.academy.rules.msgPhonePrefix === '351');
    }
    const o = (await call({ path }, CARL)).academy;
    check(`${path}: a coordinator gets them all`, o.rules.feeByWeekly['1'] === 45 && /IBAN/.test(o.rules.msgPayHow) && o.ownerEmail === 'ana@hyve.pt', o);
  }
  const v = await call({ path: 'data' }, VERA);
  check('a viewer sees coaches without their email', v.coaches.length === 1 && v.coaches[0].name === 'Nina' && v.coaches[0].email === '', v.coaches);
  check('a coach still finds their own classes', (await call({ path: 'data' }, NINA)).classes.length === 1);
  check('an operator visiting sees everything', (await call({ path: 'data', asAcademy: A.id }, OP)).academy.rules.feeByWeekly['1'] === 45);

  console.log('\nhow long history is kept');
  check('24 months unless chosen', S.keepMonths({}) === 24 && S.keepMonths(null) === 24 && S.keepMonths({ keepMonths: 'x' }) === 24 && S.keepMonths({ keepMonths: -3 }) === 24);
  check('never under a year; 0 is for good', S.keepMonths({ keepMonths: 1 }) === 12 && S.keepMonths({ keepMonths: 0 }) === 0 && S.keepCutoff({ keepMonths: 0 }, 20261225) === 0);
  check('the last day to go is the one before the anniversary', S.keepCutoff({}, 20261225) === 20241224, S.keepCutoff({}, 20261225));
  check('leap days do not slip', S.keepCutoff({ keepMonths: 12 }, 20280229) === 20270227, S.keepCutoff({ keepMonths: 12 }, 20280229));

  const today = S.todayIn('Europe/Lisbon'), cut = S.keepCutoff({}, today);
  const old = (academy, id, d) => {
    DB.Attendance.push({ ROWID: 'a' + id, AcademyId: academy, ClassId: a.k, SessionDate: d, PlayerId: a.kid, Status: 'present' });
    DB.Closures.push({ ROWID: 'c' + id, AcademyId: academy, FromDate: S.addDays(d, -3), ToDate: d, OwesMakeup: 0 });
    DB.Makeups.push({ ROWID: 'm' + id, AcademyId: academy, PlayerId: a.kid, FromDate: S.addDays(d, -30), ExpiresOn: d, Status: 'open' });
    DB.AuditLog.push({ ROWID: 'l' + id, AcademyId: academy, Email: 'x', Action: 'update', CREATEDTIME: S.ymd(d) + ' 23:10:00:123' });
  };
  old(A.id, 1, cut); old(A.id, 2, S.addDays(cut, 1)); old(G.id, 3, cut);
  for (let i = 0; i < 700; i++) DB.Attendance.push({ ROWID: 'x' + i, AcademyId: A.id, ClassId: a.k, SessionDate: cut - 10000, PlayerId: a.kid, Status: 'present' });
  const has = (t, id) => DB[t].some((r) => r.ROWID === id);
  const before = [DB.Players.length, DB.PlayerNotes.length, DB.Charges.length].join();
  const rev = await call({ path: 'version' }, ANA);
  check('the 30-second check still answers', rev._status === 200 && !!rev.revision, rev);
  check('what is too old is gone, all of it', !DB.Attendance.some((r) => /^x/.test(r.ROWID)) && ['Attendance:a1', 'Closures:c1', 'Makeups:m1', 'AuditLog:l1'].every((x) => !has(...x.split(':'))));
  check('one day younger stays', ['Attendance:a2', 'Closures:c2', 'Makeups:m2', 'AuditLog:l2'].every((x) => has(...x.split(':'))));
  check('another academy is not touched', ['Attendance:a3', 'Closures:c3', 'Makeups:m3', 'AuditLog:l3'].every((x) => has(...x.split(':'))));
  check('players, notes, levels and payments stay', [DB.Players.length, DB.PlayerNotes.length, DB.Charges.length].join() === before);
  const line = DB.AuditLog.find((l) => l.Action === 'cleanup');
  check('the log says what was deleted', !!line && /701 attendance/.test(line.Summary) && line.Role === 'automatic', line);
  await call({ path: 'academy', rules: { keepMonths: 0 } }, ZED);
  await call({ path: 'version' }, ZED);
  check('an academy that keeps everything keeps everything', has('Attendance', 'a3') && has('AuditLog', 'l3'));

  console.log('\ndeleting an academy');
  check('with clubs: refused', (await call({ path: 'admin/academy/delete', id: A.id, confirm: 'The Hyve' }, OP))._status === 409);
  DB.CourtAllocations.push({ ROWID: 'q1', AcademyId: A.id });
  DB.Clubs = DB.Clubs.filter((c) => c.AcademyId !== A.id);
  const count = (id) => Object.keys(DB).reduce((n, t) => n + DB[t].filter((r) => String(r.AcademyId) === String(id)).length, 0);
  const all = count(A.id), others = count(G.id);
  let r = await call({ path: 'admin/academy/delete', id: A.id }, OP);
  check('without its name typed: refused, nothing gone', r._status === 400 && r.error === 'confirm' && count(A.id) === all, r);
  check('only an operator can', (await call({ path: 'admin/academy/delete', id: A.id, confirm: 'The Hyve' }, ANA))._status === 403 && count(A.id) === all);
  /* a database so slow that the first go runs out of time */
  const clock = Date.now; let skew = 0; Date.now = () => clock() + (skew += 900);
  r = await call({ path: 'admin/academy/delete', id: A.id, confirm: 'The Hyve' }, OP);
  Date.now = clock;
  check('out of time: says there is more, and the academy is still there to finish', r.more === true && DB.Academies.some((x) => x.ROWID === A.id), r);
  r = await call({ path: 'admin/academy/delete', id: A.id, confirm: 'The Hyve' }, OP);
  check('asked again, it finishes', r.ok === true && !DB.Academies.some((x) => x.ROWID === A.id), r);
  const left = Object.keys(DB).filter((t) => DB[t].some((x) => String(x.AcademyId) === String(A.id)));
  check('nothing of it is left but the line saying it was deleted', left.join() === 'AuditLog' && count(A.id) === 1 && DB.AuditLog.some((l) => l.Action === 'admin:delete'), left);
  check('no name, guardian or note anywhere', !/G One/.test(JSON.stringify(DB.Players.filter((p) => p.AcademyId === A.id))) && DB.Players.length === 1);
  check('the other academy is whole', count(G.id) === others, [count(G.id), others]);
  check('deleting it twice: not found', (await call({ path: 'admin/academy/delete', id: A.id, confirm: 'The Hyve' }, OP))._status === 404);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
