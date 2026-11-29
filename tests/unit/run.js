const { sdk, api, PERF } = require('./_boot.js');
const { DB, USERS, INVITES, RESETS, setUser, reset } = sdk.__test;

function call(method, payload, asUser) {
  setUser(asUser || null);
  return new Promise((resolve) => {
    const qs = `path=${payload.path}` + (payload.asAcademy ? `&as=${payload.asAcademy}` : '');
    const req = { method, url: method === 'GET' ? `/execute?${qs}` : '/execute',
                  headers: { host: 'x.catalystserverless.eu' },
                  body: method === 'GET' ? undefined : payload };
    const res = { writeHead(){}, end(b){ resolve(JSON.parse(b)); } };
    Promise.resolve(api(req, res)).catch((e) => resolve({ error: 'THREW: ' + e.message }));
  });
}

const OPERATOR = { email_id: 'info@youlovepadel.pt', first_name: 'Luis', last_name: 'Castro' };
const OWNER_A  = { email_id: 'ana@hyve.pt',  first_name: 'Ana',  last_name: 'S' };
const OWNER_B  = { email_id: 'bruno@gaia.pt', first_name: 'Bruno', last_name: 'C' };

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label); }
  else { fail++; console.log('  FAIL ' + label + (detail !== undefined ? ' -> ' + JSON.stringify(detail) : '')); }
}

(async () => {
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'info@youlovepadel.pt', Status: 'active' });

  console.log('\nidentity');
  check('unauthenticated is refused', (await call('GET', { path: 'session' }, null)).error === 'Not signed in');
  let s = await call('GET', { path: 'session' }, OPERATOR);
  check('operator recognised', s.isOperator === true, s);
  check('operator has no academy of their own', s.academy === null, s);

  console.log('\noperator creates two academies, each invites its owner');
  let a = await call('POST', { path: 'admin/academy', academy: {
    name: 'The Hyve', ownerEmail: 'ana@hyve.pt', ownerName: 'Ana S',
    maxClubs: 2, maxUsers: 3, plan: 'ACTIVE' } }, OPERATOR);
  let b = await call('POST', { path: 'admin/academy', academy: {
    name: 'Clube Gaia', ownerEmail: 'bruno@gaia.pt', ownerName: 'Bruno C',
    maxClubs: 1, maxUsers: 2, plan: 'TRIAL' } }, OPERATOR);
  check('academy A created', !!a.id, a);
  check('academy B created', !!b.id, b);
  check('owner A invited by email', a.invited === true && INVITES[0].email === 'ana@hyve.pt', INVITES);
  check('owner B invited by email', b.invited === true && INVITES[1].email === 'bruno@gaia.pt', INVITES);
  check('the invitation returns people to the app on Slate, not the empty project domain',
    INVITES.every(i => /^https:\/\/[^/]+\.onslate\.eu\/$/.test(i.redirect || '')), INVITES.map(i => i.redirect));
  check('owner recorded on the academy row', DB.AcademyUsers.filter(u => u.Role === 'owner').length === 2);
  check('creating an academy without an owner email is refused',
    (await call('POST', { path: 'admin/academy', academy: { name: 'No Owner' } }, OPERATOR)).error !== undefined);

  console.log('\nnon-operator cannot reach the operator surface');
  check('admin/academies refused', (await call('GET', { path: 'admin/academies' }, OWNER_A)).error === 'Not an operator');
  check('admin/academy refused',
    (await call('POST', { path: 'admin/academy', academy: { name: 'Sneaky', ownerEmail: 'x@y.pt' } }, OWNER_A)).error === 'Not an operator');

  console.log('\ntenancy comes from identity');
  s = await call('GET', { path: 'session' }, OWNER_A);
  check('owner A lands on academy A', s.academy && s.academy.id === a.id, s);
  check('owner A role is owner', s.role === 'owner', s);
  const sb = await call('GET', { path: 'session' }, OWNER_B);
  check('owner B lands on academy B', sb.academy && sb.academy.id === b.id, sb);

  console.log('\nacademy data is scoped');
  await call('POST', { path: 'save', collection: 'venues', record: { name: 'Riverside', courts: 3 } }, OWNER_A);
  await call('POST', { path: 'save', collection: 'venues', record: { name: 'Gaia Courts', courts: 2 } }, OWNER_B);
  const dataA = await call('GET', { path: 'data' }, OWNER_A);
  const dataB = await call('GET', { path: 'data' }, OWNER_B);
  check('A sees only its own club', dataA.venues.length === 1 && dataA.venues[0].name === 'Riverside', dataA.venues);
  check('B sees only its own club', dataB.venues.length === 1 && dataB.venues[0].name === 'Gaia Courts', dataB.venues);

  console.log('\ncross-tenant writes are refused even with a known ROWID');
  const bVenueId = dataB.venues[0].id;
  const steal = await call('POST', { path: 'save', collection: 'venues',
    record: { id: bVenueId, name: 'Hijacked', courts: 9 } }, OWNER_A);
  check('A cannot edit B\'s club', steal.error !== undefined, steal);
  check('B\'s club is untouched', DB.Clubs.find(c => String(c.ROWID) === bVenueId).Name === 'Gaia Courts');
  const del = await call('POST', { path: 'delete', collection: 'venues', id: bVenueId }, OWNER_A);
  check('A cannot delete B\'s club', del.error !== undefined, del);
  check('B\'s club still exists', DB.Clubs.some(c => String(c.ROWID) === bVenueId));

  console.log('\nclient-supplied academy id is ignored, not trusted');
  await call('POST', { path: 'save', collection: 'players',
    record: { name: 'Mole', level: 5, AcademyId: b.id, academyId: b.id } }, OWNER_A);
  check('new player is stamped with A, not the id the client sent',
    DB.Players.every(p => String(p.AcademyId) === String(a.id)), DB.Players.map(p => p.AcademyId));

  console.log('\nplan limits');
  await call('POST', { path: 'save', collection: 'venues', record: { name: 'Second A', courts: 2 } }, OWNER_A);
  const third = await call('POST', { path: 'save', collection: 'venues', record: { name: 'Third A', courts: 2 } }, OWNER_A);
  check('third club refused on a 2-club plan', /plan includes 2/.test(third.error || ''), third);
  const secondB = await call('POST', { path: 'save', collection: 'venues', record: { name: 'Second B', courts: 1 } }, OWNER_B);
  check('second club refused on a 1-club plan', /plan includes 1/.test(secondB.error || ''), secondB);

  console.log('\nseats and invitations');
  const u2 = await call('POST', { path: 'admin/user', user: { academyId: a.id, email: 'rui@hyve.pt', name: 'Rui T', role: 'coach' } }, OPERATOR);
  check('second user invited', u2.invited === true, u2);
  const u3 = await call('POST', { path: 'admin/user', user: { academyId: a.id, email: 'eva@hyve.pt', name: 'Eva M' } }, OPERATOR);
  check('third user fills the 3 seats', u3.invited === true, u3);
  const u4 = await call('POST', { path: 'admin/user', user: { academyId: a.id, email: 'zoe@hyve.pt' } }, OPERATOR);
  check('fourth user refused at the seat limit', /Seat limit/.test(u4.error || ''), u4);
  const dupe = await call('POST', { path: 'admin/user', user: { academyId: b.id, email: 'bruno@gaia.pt' } }, OPERATOR);
  check('duplicate email on the same academy refused', /already/.test(dupe.error || ''), dupe);

  console.log('\nnested data round-trips');
  const co = await call('POST', { path: 'save', collection: 'coaches',
    record: { name: 'Alex', certLevel: 3, venueIds: [dataA.venues[0].id] } }, OWNER_A);
  const kl = await call('POST', { path: 'save', collection: 'classes',
    record: { venueId: dataA.venues[0].id, coachId: co.id, day: 1, start: '19:00',
              duration: 90, level: 5, capacity: null, playerIds: [] } }, OWNER_A);
  const pl = await call('POST', { path: 'save', collection: 'players', record: { name: 'Ana P', level: 5 } }, OWNER_A);
  await call('POST', { path: 'save', collection: 'classes',
    record: { id: kl.id, venueId: dataA.venues[0].id, coachId: co.id, day: 1, start: '19:00',
              duration: 90, level: 5, capacity: null, playerIds: [pl.id] } }, OWNER_A);
  let d2 = await call('GET', { path: 'data' }, OWNER_A);
  check('roster hydrated from the join table', d2.classes[0].playerIds.length === 1, d2.classes[0]);
  check('coach club link hydrated', d2.coaches[0].venueIds.length === 1, d2.coaches[0]);
  await call('POST', { path: 'save', collection: 'classes',
    record: { id: kl.id, venueId: dataA.venues[0].id, coachId: co.id, day: 1, start: '19:00',
              duration: 90, level: 5, capacity: null, playerIds: [] } }, OWNER_A);
  check('removing a player deletes exactly one enrollment', DB.ClassEnrollments.length === 0, DB.ClassEnrollments);

  console.log('\nsuspension and orphans');
  await call('POST', { path: 'admin/academy', academy: { id: b.id, name: 'Clube Gaia', plan: 'SUSPENDED', maxClubs: 1, maxUsers: 2 } }, OPERATOR);
  check('suspended academy is locked out', (await call('GET', { path: 'data' }, OWNER_B)).error === 'suspended');
  check('deleting an academy with clubs refused', /club/.test((await call('POST', { path: 'admin/academy/delete', id: b.id }, OPERATOR)).error || ''));
  check('user with no academy gets a clear answer',
    (await call('GET', { path: 'data' }, { email_id: 'nobody@nowhere.pt' })).error === 'no-academy');

  console.log('\ninterface language per academy');
  const acA = () => DB.Academies.find(r => String(r.ROWID) === String(a.id));
  check('an academy created without a language defaults to Portuguese',
    (await call('GET', { path: 'session' }, OWNER_A)).academy.language === 'pt');
  const fr = await call('POST', { path: 'admin/academy', academy: {
    name: 'Padel Lyon', ownerEmail: 'chloe@lyon.fr', language: 'fr', maxClubs: 1, maxUsers: 1 } }, OPERATOR);
  const lyon = DB.Academies.find(r => String(r.ROWID) === String(fr.id));
  check('the operator picks the language at creation', JSON.parse(lyon.Settings).language === 'fr', lyon.Settings);
  const bogus = await call('POST', { path: 'admin/academy', academy: {
    name: 'Bogus', ownerEmail: 'x@bogus.de', language: 'de', maxClubs: 1, maxUsers: 1 } }, OPERATOR);
  check('an unsupported language falls back to Portuguese',
    JSON.parse(DB.Academies.find(r => String(r.ROWID) === String(bogus.id)).Settings).language === 'pt');
  await call('POST', { path: 'admin/academy', academy: { id: a.id, name: 'The Hyve', language: 'es',
    plan: 'ACTIVE', maxClubs: 2, maxUsers: 3 } }, OPERATOR);
  check('the operator can change it later', (await call('GET', { path: 'data' }, OWNER_A)).academy.language === 'es');
  const listed = await call('GET', { path: 'admin/academies' }, OPERATOR);
  check('the operator list shows each academy\'s language',
    listed.academies.find(x => x.id === fr.id).language === 'fr', listed.academies.map(x => x.language));
  await call('POST', { path: 'academy', name: 'The Hyve', rules: { levelTolerance: 2, language: 'en', tutorialDone: ['x@y'] } }, OWNER_A);
  const st = JSON.parse(acA().Settings);
  check('an owner saving rules cannot change the language', st.language === 'es', st);
  check('an owner saving rules does keep the new rule', st.levelTolerance === 2, st);
  check('an owner cannot write the tutorial list', !(st.tutorialDone || []).includes('x@y'), st);

  console.log('\nfirst-login tour');
  let dd = await call('GET', { path: 'data' }, OWNER_A);
  check('a new user has not done the tour', dd.academy.tutorialDone === false, dd.academy);
  check('the raw settings never reach the browser', dd.academy.settings === undefined, Object.keys(dd.academy));
  await call('POST', { path: 'tutorial', done: true }, OWNER_A);
  dd = await call('GET', { path: 'data' }, OWNER_A);
  check('finishing the tour is remembered', dd.academy.tutorialDone === true, dd.academy);
  const rui = { email_id: 'rui@hyve.pt', first_name: 'Rui' };
  check('it is remembered per person, not per academy',
    (await call('GET', { path: 'data' }, rui)).academy.tutorialDone === false);
  await call('POST', { path: 'academy', name: 'The Hyve', rules: { levelTolerance: 1 } }, OWNER_A);
  check('a rules save keeps tour progress',
    (await call('GET', { path: 'data' }, OWNER_A)).academy.tutorialDone === true);
  check('and keeps the language', JSON.parse(acA().Settings).language === 'es');

  console.log('\noperator opens an academy\'s planner');
  const asA = await call('GET', { path: 'data', asAcademy: a.id }, OPERATOR);
  check('an operator can open any academy', asA.academy && asA.academy.id === a.id && Array.isArray(asA.venues), asA.error);
  const sessAs = await call('GET', { path: 'session', asAcademy: a.id }, OPERATOR);
  check('the session says it is an operator visit', sessAs.actingAs === true && sessAs.academy.id === a.id, sessAs);
  check('an operator can open a suspended academy to look into it',
    (await call('GET', { path: 'data', asAcademy: b.id }, OPERATOR)).academy !== undefined);
  check('an unknown academy is refused',
    (await call('GET', { path: 'session', asAcademy: '999' }, OPERATOR)).error === 'Academy not found');
  const sneak = await call('GET', { path: 'data', asAcademy: b.id }, OWNER_A);
  check('a non-operator naming another academy still gets only their own',
    sneak.academy && sneak.academy.id === a.id, sneak.academy);
  await call('POST', { path: 'save', asAcademy: b.id, collection: 'players', record: { name: 'Sneaky', level: 3 } }, OWNER_A);
  const sneaky = DB.Players.find(x => x.Name === 'Sneaky');
  check('and cannot write into it — the row lands in their own academy', sneaky && String(sneaky.AcademyId) === String(a.id), sneaky);
  const tutBefore = JSON.stringify(DB.Academies.find(r => String(r.ROWID) === String(a.id)).Settings);
  await call('POST', { path: 'tutorial', asAcademy: a.id, done: true }, OPERATOR);
  check('an operator visit leaves the tour list alone',
    JSON.stringify(DB.Academies.find(r => String(r.ROWID) === String(a.id)).Settings) === tutBefore);

  console.log('\nresending invitations');
  const ruiRow = DB.AcademyUsers.find(u => u.Email === 'rui@hyve.pt');
  const nInv = INVITES.length;
  const oldId = USERS.find(u => u.email_id === 'rui@hyve.pt').user_id;
  const r1 = await call('POST', { path: 'admin/user/resend', id: ruiRow.ROWID }, OPERATOR);
  check('someone who never accepted gets a fresh invitation', r1.sent === 'invite' && INVITES.length === nInv + 1, r1);
  check('their unused login was replaced, not duplicated',
    USERS.filter(u => u.email_id === 'rui@hyve.pt').length === 1 && USERS.find(u => u.email_id === 'rui@hyve.pt').user_id !== oldId);
  check('the fresh invitation also returns them to the app', /onslate\.eu\/$/.test(INVITES[INVITES.length - 1].redirect || ''));
  USERS.find(u => u.email_id === 'ana@hyve.pt').is_confirmed = true;
  const ana = DB.AcademyUsers.find(u => u.Email === 'ana@hyve.pt');
  const nUsers = USERS.length;
  const r2 = await call('POST', { path: 'admin/user/resend', id: ana.ROWID }, OPERATOR);
  check('someone who already accepted gets a set-a-password email instead', r2.sent === 'reset' && RESETS[0].email === 'ana@hyve.pt', r2);
  check('their login is left alone', USERS.length === nUsers && USERS.some(u => u.email_id === 'ana@hyve.pt' && u.is_confirmed));
  check('the reset email returns them to the app too', /onslate\.eu\/$/.test(RESETS[0].redirect || ''));
  check('a non-operator cannot resend', (await call('POST', { path: 'admin/user/resend', id: ana.ROWID }, OWNER_A)).error === 'Not an operator');
  check('an unknown user is a clear 404', (await call('POST', { path: 'admin/user/resend', id: '1' }, OPERATOR)).error === 'User not found');

  console.log('\nroles: owners and coordinators change, coaches and viewers look');
  const COACH = { email_id: 'rui@hyve.pt', first_name: 'Rui' };          // added above as role coach
  const VIEW  = { email_id: 'vera@hyve.pt', first_name: 'Vera' };
  DB.AcademyUsers.push({ ROWID: '880001', AcademyId: a.id, Email: 'vera@hyve.pt', Role: 'viewer', Status: 'active' });
  const coachData = await call('GET', { path: 'data' }, COACH);
  check('a coach can read the academy', Array.isArray(coachData.classes) && coachData.role === 'coach', coachData.role);
  const nP = DB.Players.length;
  check('a coach cannot create', (await call('POST', { path: 'save', collection: 'players', record: { name: 'X', level: 2 } }, COACH)).error === 'read-only');
  check('a viewer cannot create', (await call('POST', { path: 'save', collection: 'players', record: { name: 'Y', level: 2 } }, VIEW)).error === 'read-only');
  check('nothing was written', DB.Players.length === nP);
  const somePlayer = DB.Players.find(x => String(x.AcademyId) === String(a.id));
  check('a viewer cannot delete', (await call('POST', { path: 'delete', collection: 'players', id: somePlayer.ROWID }, VIEW)).error === 'read-only');
  check('the row is still there', DB.Players.some(x => x.ROWID === somePlayer.ROWID));
  check('a coach cannot change the rules', (await call('POST', { path: 'academy', name: 'Hacked', rules: {} }, COACH)).error === 'read-only');
  check('a viewer can still send feedback', (await call('POST', { path: 'feedback', message: 'looks good' }, VIEW)).ok === true);
  const created = await call('POST', { path: 'save', collection: 'players', record: { name: 'Owner OK', level: 4 } }, OWNER_A);
  check('an owner still can', !!created.id, created);
  DB.AcademyUsers.push({ ROWID: '880002', AcademyId: a.id, Email: 'cora@hyve.pt', Role: 'coordinator', Status: 'active' });
  check('a coordinator still can', !!(await call('POST', { path: 'save', collection: 'players', record: { name: 'Coord OK', level: 4 } }, { email_id: 'cora@hyve.pt' })).id);
  check('an operator in the academy can',
    !!(await call('POST', { path: 'save', asAcademy: a.id, collection: 'players', record: { name: 'Op OK', level: 4 } }, OPERATOR)).id);

  console.log('\naudit log');
  const logA = (await call('POST', { path: 'admin/audit', academyId: a.id }, OPERATOR)).entries || [];
  const find = (fn) => logA.find(fn);
  check('a create is logged with who and what',
    !!find(e => e.action === 'create' && e.target === 'players' && /Owner OK/.test(e.summary) && e.email === 'ana@hyve.pt' && e.role === 'owner'), logA.slice(0, 3));
  check('an operator change is marked as operator',
    !!find(e => /Op OK/.test(e.summary) && e.role === 'operator' && e.email === 'info@youlovepadel.pt'));
  check('refused writes leave no trace', !find(e => e.email === 'rui@hyve.pt' || e.email === 'vera@hyve.pt'));
  await call('POST', { path: 'delete', collection: 'players', id: created.id }, OWNER_A);
  const afterDel = (await call('POST', { path: 'admin/audit', academyId: a.id }, OPERATOR)).entries;
  check('a delete says what was deleted', afterDel[0].action === 'delete' && /Owner OK/.test(afterDel[0].summary), afterDel[0]);
  check('rule changes say which rules', !!afterDel.find(e => e.action === 'settings' && /levelTolerance/.test(e.summary)), afterDel.filter(e => e.action === 'settings'));
  check('operator console actions are logged too', !!afterDel.find(e => e.action === 'admin:academy' && e.role === 'operator'));
  check('only this academy\'s entries come back', afterDel.every(e => e.academyId === a.id));
  check('newest first', afterDel.every((e, i) => i === 0 || String(afterDel[i - 1].at) >= String(e.at)));
  check('a non-operator cannot read the log', (await call('POST', { path: 'admin/audit', academyId: a.id }, OWNER_A)).error === 'Not an operator');
  const sdkMod = require('./_boot.js').sdk;
  const realTable = sdkMod.__test.DB.AuditLog;
  delete sdkMod.__test.DB.AuditLog;                                            // the table goes missing…
  const still = await call('POST', { path: 'save', collection: 'players', record: { name: 'No Log', level: 3 } }, OWNER_A);
  sdkMod.__test.DB.AuditLog = realTable;
  check('…and a change still goes through', !!still.id, still);

  console.log('\nfeedback inbox');
  const fb = (await call('GET', { path: 'admin/feedback' }, OPERATOR)).feedback;
  check('feedback is listed with its context', fb.length >= 1 && fb[0].message && 'context' in fb[0], fb[0]);
  const fst = await call('POST', { path: 'admin/feedback/status', id: fb[0].id, status: 'done' }, OPERATOR);
  check('it can be marked done', fst.status === 'done' && DB.Feedback.find(f => f.ROWID === fb[0].id).Status === 'done');
  check('a non-operator cannot', (await call('POST', { path: 'admin/feedback/status', id: fb[0].id, status: 'new' }, OWNER_A)).error === 'Not an operator');

  console.log('\ncoaches see only their own classes');
  const COACH_U = { email_id: 'rui@hyve.pt', first_name: 'Rui' };
  let cv = await call('GET', { path: 'data' }, COACH_U);
  check('a coach not linked to a coach record sees nothing, and is told why',
    cv.coachUnlinked === true && cv.classes.length === 0 && cv.players.length === 0, cv);
  const venueA = DB.Clubs.find(c => String(c.AcademyId) === String(a.id)).ROWID;
  const c1 = await call('POST', { path: 'save', collection: 'coaches', record: { name: 'Rui T', certLevel: 3, email: 'Rui@Hyve.pt ', venueIds: [venueA] } }, OWNER_A);
  const c2 = await call('POST', { path: 'save', collection: 'coaches', record: { name: 'Other', certLevel: 3, venueIds: [venueA] } }, OWNER_A);
  check('the email is stored lower-case and trimmed', DB.Coaches.find(c => c.ROWID === c1.id).Email === 'rui@hyve.pt');
  check('two coaches cannot share an email',
    (await call('POST', { path: 'save', collection: 'coaches', record: { name: 'Dup', certLevel: 1, email: 'rui@hyve.pt' } }, OWNER_A)).error === 'email-taken');
  check('a bad email is refused',
    (await call('POST', { path: 'save', collection: 'coaches', record: { name: 'Bad', certLevel: 1, email: 'not-an-email' } }, OWNER_A)).error === 'bad-email');
  check('re-saving a coach with its own email is fine',
    !!(await call('POST', { path: 'save', collection: 'coaches', record: { id: c1.id, name: 'Rui T', certLevel: 3, email: 'rui@hyve.pt', venueIds: [venueA] } }, OWNER_A)).id);
  const pIn  = await call('POST', { path: 'save', collection: 'players', record: { name: 'In Rui', level: 5 } }, OWNER_A);
  const pOut = await call('POST', { path: 'save', collection: 'players', record: { name: 'Not Rui', level: 5 } }, OWNER_A);
  const kMine  = await call('POST', { path: 'save', collection: 'classes', record: { venueId: venueA, coachId: c1.id, day: 2, start: '18:00', duration: 60, level: 5, playerIds: [pIn.id] } }, OWNER_A);
  const kOther = await call('POST', { path: 'save', collection: 'classes', record: { venueId: venueA, coachId: c2.id, day: 3, start: '18:00', duration: 60, level: 5, playerIds: [pOut.id] } }, OWNER_A);
  cv = await call('GET', { path: 'data' }, COACH_U);
  check('the coach gets their own classes only', cv.classes.length === 1 && cv.classes[0].id === kMine.id, cv.classes.map(k => k.id));
  check('and only the players in them', cv.players.length === 1 && cv.players[0].id === pIn.id, cv.players.map(x => x.name));
  check('the waiting list is not sent to a coach', cv.requests.length === 0);
  check('nor the other coaches', cv.coaches.length === 1 && cv.coaches[0].id === c1.id);
  check('the planner is told which coach this is', cv.coachId === c1.id);
  const ownerView = await call('GET', { path: 'data' }, OWNER_A);
  check('the owner still sees everything', ownerView.classes.some(k => k.id === kOther.id) && ownerView.coachId === null);
  check('a coach still cannot write', (await call('POST', { path: 'save', collection: 'classes', record: { id: kMine.id, venueId: venueA, coachId: c1.id, day: 2, start: '19:00', duration: 60, level: 5, playerIds: [] } }, COACH_U)).error === 'read-only');

  console.log('\nplayers under 18: guardian and consent');
  const noGuardian = await call('POST', { path: 'save', collection: 'players', record: { name: 'Kid', level: 2, minor: true } }, OWNER_A);
  check('a minor without a guardian is refused', noGuardian.error === 'guardian-required', noGuardian);
  const kid = await call('POST', { path: 'save', collection: 'players', record: { name: 'Kid', level: 2, minor: true,
    guardianName: 'Parent P', guardianContact: '+351 900 000 000', consentGiven: true, consentMethod: 'signed form',
    consent: { at: '1999-01-01 00:00:00', by: 'forged@x.pt', method: 'forged' }, _consent: { at: 'forged', by: 'forged', method: 'forged' } } }, OWNER_A);
  const kidRow = () => DB.Players.find(x => x.ROWID === kid.id);
  check('with a guardian it saves', !!kid.id, kid);
  check('consent is stamped by the server, with who recorded it',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(kidRow().ConsentAt) && kidRow().ConsentBy === 'ana@hyve.pt' && kidRow().ConsentMethod === 'signed form', kidRow());
  check('a stamp sent by the browser is ignored', kidRow().ConsentAt !== '1999-01-01 00:00:00' && kidRow().ConsentBy !== 'forged@x.pt');
  const stamp = kidRow().ConsentAt;
  await call('POST', { path: 'save', collection: 'players', record: { id: kid.id, name: 'Kid', level: 2.5, minor: true,
    guardianName: 'Parent P', guardianContact: '+351 900 000 000', consentGiven: true, consentMethod: 'signed form' } }, { email_id: 'cora@hyve.pt' });
  check('editing the player keeps the original stamp', kidRow().ConsentAt === stamp && kidRow().ConsentBy === 'ana@hyve.pt');
  await call('POST', { path: 'save', collection: 'players', record: { id: kid.id, name: 'Kid', level: 2.5, minor: true,
    guardianName: 'Parent P', guardianContact: '+351 900 000 000', consentGiven: false } }, OWNER_A);
  check('withdrawing consent clears it', !kidRow().ConsentAt && !kidRow().ConsentBy);
  const logK = (await call('POST', { path: 'admin/audit', academyId: a.id }, OPERATOR)).entries.filter(e => e.action === 'consent');
  check('recording and withdrawing are both in the audit log',
    logK.some(e => /consent recorded · signed form/.test(e.summary)) && logK.some(e => /consent withdrawn/.test(e.summary)), logK);
  check('the audit log never holds guardian details',
    !(await call('POST', { path: 'admin/audit', academyId: a.id }, OPERATOR)).entries.some(e => /900 000|Parent P/.test(e.summary)));
  await call('POST', { path: 'save', collection: 'players', record: { id: kid.id, name: 'Kid', level: 2.5, minor: false,
    guardianName: 'Parent P', guardianContact: '+351 900 000 000' } }, OWNER_A);
  check('a player no longer marked under 18 keeps no guardian details', !kidRow().GuardianName && !kidRow().GuardianContact);

  console.log('\nwho sees contact details');
  await call('POST', { path: 'save', collection: 'players', record: { id: pIn.id, name: 'In Rui', level: 5, contact: 'inrui@mail.pt',
    minor: true, guardianName: 'G', guardianContact: '911', consentGiven: true, consentMethod: 'email' } }, OWNER_A);
  const asViewer = await call('GET', { path: 'data' }, { email_id: 'vera@hyve.pt' });
  const vIn = asViewer.players.find(x => x.id === pIn.id);
  check('a viewer gets no contact or guardian details', vIn && !vIn.contact && !vIn.guardianContact && !vIn.guardianName, vIn);
  check('but can see that consent exists', vIn.consent && !!vIn.consent.at && !vIn.consent.by, vIn.consent);
  const cIn = (await call('GET', { path: 'data' }, COACH_U)).players.find(x => x.id === pIn.id);
  check('the player\'s own coach does get the guardian contact', cIn && cIn.guardianContact === '911', cIn);

  console.log('\nperformance: one call to open, cheap change checks, batched writes');
  const bootA = await call('GET', { path: 'boot' }, OWNER_A);
  const sessA = await call('GET', { path: 'session' }, OWNER_A);
  const dataNow = await call('GET', { path: 'data' }, OWNER_A);
  check('boot answers what session + data answer', bootA.email === sessA.email && bootA.role === dataNow.role &&
    bootA.academy.id === dataNow.academy.id && JSON.stringify(bootA.classes) === JSON.stringify(dataNow.classes) &&
    JSON.stringify(bootA.players) === JSON.stringify(dataNow.players), Object.keys(bootA));
  const bootNone = await call('GET', { path: 'boot' }, { email_id: 'nobody@nowhere.pt' });
  check('boot for someone with no academy says so without failing', bootNone.academy === null && !bootNone.error, bootNone);
  const bootOp = await call('GET', { path: 'boot' }, OPERATOR);
  check('boot tells an operator they are one', bootOp.isOperator === true && bootOp.academy === null);
  check('boot lets an operator open a suspended academy', !!(await call('GET', { path: 'boot', asAcademy: b.id }, OPERATOR)).academy);
  check('boot refuses a suspended academy to its own users', (await call('GET', { path: 'boot' }, OWNER_B)).error === 'suspended');
  const bootCoach = await call('GET', { path: 'boot' }, { email_id: 'rui@hyve.pt' });
  check('boot applies the coach view', bootCoach.coachId && bootCoach.requests.length === 0);

  const v1 = (await call('GET', { path: 'version' }, OWNER_A)).revision;
  await call('GET', { path: 'data' }, OWNER_A);
  check('reading leaves the revision alone', (await call('GET', { path: 'version' }, OWNER_A)).revision === v1);
  await call('POST', { path: 'save', collection: 'players', record: { name: 'Rev Test', level: 3 } }, OWNER_A);
  const v2 = (await call('GET', { path: 'version' }, OWNER_A)).revision;
  check('a change moves the revision', v2 && v2 !== v1, [v1, v2]);
  await call('POST', { path: 'save', collection: 'players', record: { name: 'Rev Test 2', level: 3 } }, { email_id: 'cora@hyve.pt' });
  check('a change by someone else moves it too', (await call('GET', { path: 'version' }, OWNER_A)).revision !== v2);
  const vB = (await call('GET', { path: 'version', asAcademy: b.id }, OPERATOR)).revision;
  await call('POST', { path: 'save', collection: 'players', record: { name: 'Only A', level: 3 } }, OWNER_A);
  check('a change in one academy leaves another\'s revision alone', (await call('GET', { path: 'version', asAcademy: b.id }, OPERATOR)).revision === vB);
  await call('GET', { path: 'version' }, OWNER_A);
  check('the change check costs no query beyond the sign-in lookups', PERF[PERF.length - 1].queries <= 3, PERF[PERF.length - 1]);

  const nEnrol = DB.ClassEnrollments.length;
  let rowsCalls = 0, rowCalls = 0;
  const realInit = sdk.initialize;
  sdk.initialize = (r, o) => { const x = realInit(r, o); if (!(o && o.scope === 'admin')) return x;
    return Object.assign({}, x, { datastore: () => ({ table: (n) => { const t = x.datastore().table(n);
      return Object.assign({}, t, { insertRows: (a) => { if (n === 'ClassEnrollments') rowsCalls++; return t.insertRows(a); },
                                    insertRow: (a) => { if (n === 'ClassEnrollments') rowCalls++; return t.insertRow(a); } }); } }) }); };
  const four = [];
  for (let i = 0; i < 4; i++) four.push((await call('POST', { path: 'save', collection: 'players', record: { name: 'Batch ' + i, level: 5 } }, OWNER_A)).id);
  await call('POST', { path: 'save', collection: 'classes', record: { venueId: venueA, coachId: c1.id, day: 5, start: '10:00', duration: 60, level: 5, playerIds: four } }, OWNER_A);
  sdk.initialize = realInit;
  check('four players join a class in one batched write', rowsCalls === 1 && rowCalls === 0 && DB.ClassEnrollments.length === nEnrol + 4, { rowsCalls, rowCalls });

  const last = PERF[PERF.length - 1];
  check('every request logs path, status, time and query count',
    last.perf === 'save' && last.status === 200 && Number.isFinite(last.ms) && Number.isFinite(last.identityMs) && Number.isFinite(last.queries), last);
  check('an unauthenticated request is logged too', (await call('GET', { path: 'session' }, null)) && PERF[PERF.length - 1].status === 401);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
