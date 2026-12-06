/* A player's history and coach notes, end to end against the fake SDK:
 * who may read and write what. Invented names only. */
'use strict';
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
  reset();
  DB.PlatformAdmins.push({ ROWID: '1', Email: 'info@youlovepadel.pt', Status: 'active' });
  const OP = { email_id: 'info@youlovepadel.pt', first_name: 'Luis', last_name: 'C' };
  const OWNER = { email_id: 'ana@hyve.pt', first_name: 'Ana', last_name: 'S' };
  const OTHER = { email_id: 'bruno@gaia.pt', first_name: 'Bruno', last_name: 'C' };
  const NINA = { email_id: 'nina@hyve.pt', first_name: 'Nina', last_name: 'H' };
  const SAM = { email_id: 'sam@hyve.pt', first_name: 'Sam', last_name: 'O' };
  const VIEWER = { email_id: 'vera@hyve.pt', first_name: 'Vera', last_name: 'V' };
  const A = await call({ path: 'admin/academy', academy: { name: 'The Hyve', ownerEmail: 'ana@hyve.pt', maxClubs: 3, maxUsers: 9 } }, OP);
  await call({ path: 'admin/academy', academy: { name: 'Gaia', ownerEmail: 'bruno@gaia.pt', maxClubs: 1, maxUsers: 2 } }, OP);
  for (const [e, role] of [['nina@hyve.pt', 'coach'], ['sam@hyve.pt', 'coach'], ['vera@hyve.pt', 'viewer']]) {
    await call({ path: 'admin/user', user: { academyId: A.id, email: e, role } }, OP);
  }
  const club = (await call({ path: 'save', collection: 'venues', record: { name: 'Riverside', courts: 2 } }, OWNER)).id;
  const nina = (await call({ path: 'save', collection: 'coaches', record: { name: 'Nina', certLevel: 3, email: 'nina@hyve.pt', venueIds: [club] } }, OWNER)).id;
  const sam = (await call({ path: 'save', collection: 'coaches', record: { name: 'Sam', certLevel: 3, email: 'sam@hyve.pt', venueIds: [club] } }, OWNER)).id;
  const p1 = (await call({ path: 'save', collection: 'players', record: { name: 'P One', level: 3 } }, OWNER)).id;
  const p2 = (await call({ path: 'save', collection: 'players', record: { name: 'P Two', level: 4 } }, OWNER)).id;
  const k1 = (await call({ path: 'save', collection: 'classes', record: { venueId: club, coachId: nina, day: 0, start: '18:00', duration: 60, level: 3, playerIds: [p1] } }, OWNER)).id;
  await call({ path: 'save', collection: 'classes', record: { venueId: club, coachId: sam, day: 2, start: '18:00', duration: 60, level: 4, playerIds: [p2] } }, OWNER);

  console.log('\nlevel history');
  let h = await call({ path: 'player/history', id: p1 }, OWNER);
  check('a new player starts their level history', h.notes.length === 1 && h.notes[0].kind === 'level' && h.notes[0].body === '3', h.notes);
  await call({ path: 'save', collection: 'players', record: { id: p1, name: 'P One', level: 3.5 } }, OWNER);
  await call({ path: 'save', collection: 'players', record: { id: p1, name: 'P One', level: 3.5, notes: 'x' } }, OWNER);
  h = await call({ path: 'player/history', id: p1 }, OWNER);
  check('a level change is kept, newest first; a save that keeps the level adds nothing',
    h.notes.length === 2 && h.notes[0].body === '3 → 3.5', h.notes.map((n) => n.body));
  check('the change says who made it', h.notes[0].author === 'Ana S');
  check('level history cannot be deleted', (await call({ path: 'note/delete', id: h.notes[0].id }, OWNER))._status === 400);

  console.log('\nnotes');
  let r = await call({ path: 'note', playerId: p1, body: 'Backhand volley much better', classId: k1, date: '2026-12-07' }, NINA);
  check('a coach writes a note about a player in their class', !!r.id, r);
  check('the note text never reaches the audit log',
    DB.AuditLog.some((a) => a.Action === 'note') && !DB.AuditLog.some((a) => /Backhand/.test(a.Summary || '')));
  r = await call({ path: 'note', playerId: p2, body: 'x' }, NINA);
  check('but not about someone else\'s player', r._status === 403, r);
  check('an empty note is refused', (await call({ path: 'note', playerId: p1, body: '  ' }, NINA))._status === 400);
  check('a viewer cannot write notes', (await call({ path: 'note', playerId: p1, body: 'x' }, VIEWER))._status === 403);
  check('another academy cannot', (await call({ path: 'note', playerId: p1, body: 'x' }, OTHER))._status === 404);
  const own = (await call({ path: 'note', playerId: p1, body: 'Talk to the parents about the weekend camp' }, OWNER)).id;
  h = await call({ path: 'player/history', id: p1 }, NINA);
  const coachNote = h.notes.find((n) => /Backhand/.test(n.body));
  check('the coach reads every note on their player', h.notes.filter((n) => n.kind === 'note').length === 2);
  check('…with the class and session it was about', coachNote.classId === k1 && coachNote.date === '2026-12-07' && coachNote.mine);
  check('a coach cannot delete someone else\'s note', (await call({ path: 'note/delete', id: own }, NINA))._status === 403);
  check('…but can delete their own', (await call({ path: 'note/delete', id: coachNote.id }, NINA)).ok === true);
  check('an owner can delete any note', (await call({ path: 'note/delete', id: own }, OWNER)).ok === true);
  await call({ path: 'note', playerId: p1, body: 'Sore shoulder, go easy' }, NINA);

  console.log('\nwho reads a history');
  await call({ path: 'attendance', classId: k1, date: '2026-11-30', marks: { [p1]: 'excused' } }, NINA);
  await call({ path: 'fees/generate', period: '2026-12' }, OWNER);
  await call({ path: 'academy', name: 'The Hyve', rules: { feeByWeekly: { 1: 45 } } }, OWNER);
  await call({ path: 'fees/generate', period: '2026-12' }, OWNER);
  h = await call({ path: 'player/history', id: p1 }, OWNER);
  check('the owner sees attendance, make-ups, notes and payments',
    h.attendance.length === 1 && h.attendance[0].status === 'excused' && h.makeups.length === 1 && h.charges.length === 1 && h.notes.length === 3, h);
  h = await call({ path: 'player/history', id: p1 }, NINA);
  check('the coach sees attendance and notes but no money and no make-ups', h.attendance.length === 1 && h.charges.length === 0 && h.makeups.length === 0 && h.notes.length === 3);
  check('another coach cannot open the player', (await call({ path: 'player/history', id: p1 }, SAM))._status === 403);
  h = await call({ path: 'player/history', id: p1 }, VIEWER);
  check('a viewer sees attendance and levels, not the notes or money',
    h.attendance.length === 1 && h.notes.every((n) => n.kind === 'level') && h.notes.length === 2 && h.charges.length === 0, h.notes);
  check('another academy cannot read it', (await call({ path: 'player/history', id: p1 }, OTHER))._status === 404);
  check('the operator acting as the academy can', (await call({ path: 'player/history', id: p1, asAcademy: A.id }, OP)).charges.length === 1);

  console.log('\ndeleting a player');
  await call({ path: 'delete', collection: 'players', id: p1 }, OWNER);
  check('their notes and level history go with them', !DB.PlayerNotes.some((n) => String(n.PlayerId) === String(p1)));
  check('…but their charges stay, with the name', DB.Charges.some((c) => String(c.PlayerId) === String(p1) && c.PlayerName === 'P One'));

  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
