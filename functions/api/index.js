'use strict';
/**
 * Padel Academy Planner — API
 *
 * Advanced I/O function. This is the ONLY path to the data: the browser no
 * longer touches Data Store, and App User table permissions are revoked, so a
 * coordinator with devtools open has nothing to reach.
 *
 * Tenancy comes from identity, never from the request. The caller's email is
 * read from the Catalyst session, looked up in AcademyUsers, and that decides
 * which academy they see. The client cannot name an academy; there is no slug
 * and no academy id in any request a coordinator can make.
 */

const catalyst = require('zcatalyst-sdk-node');

/* The Development ZAID. It differs in Production — registerUser silently
   fails against the wrong one, which is the usual post-promotion surprise. */
const ZAID = '30047977891';

/* Where an invited person lands after setting their password. Without it
   Catalyst sends them to the project's own domain, where nothing is deployed
   (the app lives on Slate), and they see Catalyst's "this page doesn't exist"
   placeholder. `redirect_url` is part of ICatalystSignupConfig in the SDK's own
   types (zcatalyst-sdk-node 3.4.0, lib/utils/pojo/common.d.ts). Like the ZAID,
   this changes in Production. */
const APP_URL = 'https://padel-planner-slate-cfmfcikl.onslate.eu/';

/* Interface languages an academy can run in. The first is the default for an
   academy that never chose one. */
const LANGUAGES = ['pt', 'es', 'fr', 'en'];
const pickLanguage = (v) => (LANGUAGES.includes(v) ? v : LANGUAGES[0]);

/* Academies.Settings is one JSON text column. Most of it is the matching rules,
   which an owner edits; these keys are platform state that rides along in the
   same column and that only the server writes. Splitting them out on read and
   putting them back on write is what stops an owner's rules save from wiping
   the language or everyone's tutorial progress. */
const RESERVED = ['language', 'tutorialDone'];

function parseSettings(text) {
  let o = {};
  try { o = text ? JSON.parse(text) : {}; } catch (e) { o = {}; }
  return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
}
function splitSettings(settings) {
  const rules = {};
  Object.keys(settings).forEach((k) => { if (!RESERVED.includes(k)) rules[k] = settings[k]; });
  return {
    rules,
    language: pickLanguage(settings.language),
    tutorialDone: Array.isArray(settings.tutorialDone) ? settings.tutorialDone.map(String) : []
  };
}

const TABLES = {
  venues:   'Clubs',
  coaches:  'Coaches',
  players:  'Players',
  classes:  'Classes',
  requests: 'Requests'
};

/* ─────────── plumbing ─────────── */

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function getBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (req.body && typeof req.body === 'string') {
      try { return resolve(JSON.parse(req.body)); } catch (e) { return resolve({}); }
    }
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { resolve({}); } });
    req.on('error', reject);
  });
}

const sid = (v) => (v === null || v === undefined ? null : String(v));
const num = (v) => { const n = Number(v); return isNaN(n) ? 0 : n; };

/* ZCQL nests each row under its table name; a join yields one key per table. */
function unwrap(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => {
    if (!r || typeof r !== 'object') return r;
    const keys = Object.keys(r);
    if (keys.length === 1 && r[keys[0]] && typeof r[keys[0]] === 'object') return r[keys[0]];
    const merged = {}; let wrapped = false;
    keys.forEach((k) => {
      if (r[k] && typeof r[k] === 'object' && !Array.isArray(r[k])) { wrapped = true; Object.assign(merged, r[k]); }
    });
    return wrapped ? merged : r;
  });
}

/* ZCQL SELECT is capped at 300 rows, so page explicitly. */
async function query(zcql, sql) {
  const out = [];
  const page = 300;
  for (let offset = 0; ; offset += page) {
    const rows = unwrap(await zcql.executeZCQLQuery(`${sql} LIMIT ${offset}, ${page}`));
    out.push(...rows);
    if (rows.length < page) return out;
  }
}

/* Single quotes are the only injection vector in these strings; every value
   that reaches a WHERE clause goes through here or through Number(). */
const q = (s) => `'${String(s === null || s === undefined ? '' : s).replace(/'/g, "''")}'`;

/* ─────────── identity ─────────── */

/* `asAcademy` is the one place an academy id from the browser is honoured, and
   only for an operator (a PlatformAdmins row, checked here on the server): it
   lets YLP open any academy's planner from the console to help or test. For
   anyone else it is ignored and their membership decides, exactly as before. */
async function resolveCaller(req, asAcademy) {
  const userApp = catalyst.initialize(req);
  let me = null;
  try { me = await userApp.userManagement().getCurrentUser(); } catch (e) { me = null; }
  if (!me || !me.email_id) return null;

  const adminApp = catalyst.initialize(req, { scope: 'admin' });
  /* every ZCQL call of this request goes through here, so the timing log can
     say how many round trips the request made */
  const raw = adminApp.zcql();
  const stats = { queries: 0 };
  const zcql = { executeZCQLQuery: (sql) => { stats.queries++; return raw.executeZCQLQuery(sql); } };
  const email = String(me.email_id).toLowerCase();

  /* independent lookups, one round trip instead of two */
  const [admins, memberships] = await Promise.all([
    query(zcql,
      `SELECT PlatformAdmins.ROWID, PlatformAdmins.Email, PlatformAdmins.Status
       FROM PlatformAdmins WHERE PlatformAdmins.Email = ${q(email)}`),
    query(zcql,
      `SELECT AcademyUsers.ROWID, AcademyUsers.AcademyId, AcademyUsers.Role, AcademyUsers.Status
       FROM AcademyUsers WHERE AcademyUsers.Email = ${q(email)}`)
  ]);
  const isOperator = admins.some((a) => (a.Status || 'active') === 'active');
  const live = memberships.filter((m) => (m.Status || 'invited') !== 'removed');

  const actingAs = isOperator && /^\d+$/.test(String(asAcademy || ''));
  return {
    email,
    name: [me.first_name, me.last_name].filter(Boolean).join(' '),
    isOperator,
    actingAs,
    academyId: actingAs ? sid(asAcademy) : (live.length ? sid(live[0].AcademyId) : null),
    role: actingAs ? 'owner' : (live.length ? (live[0].Role || 'coordinator') : null),
    app: adminApp,
    zcql,
    stats
  };
}

async function loadAcademy(zcql, academyId) {
  const rows = await query(zcql,
    `SELECT Academies.ROWID, Academies.Name, Academies.Settings, Academies.PlanStatus,
            Academies.MaxClubs, Academies.MaxUsers, Academies.OwnerEmail, Academies.Revision
     FROM Academies WHERE Academies.ROWID = ${num(academyId)}`);
  if (!rows.length) return null;
  const a = rows[0];
  const settings = parseSettings(a.Settings);
  const split = splitSettings(settings);
  return {
    id: sid(a.ROWID), name: a.Name, rules: split.rules,
    language: split.language,
    tutorialDone: split.tutorialDone,
    settings,
    plan: a.PlanStatus || 'TRIAL',
    maxClubs: num(a.MaxClubs) || 1,
    maxUsers: num(a.MaxUsers) || 1,
    ownerEmail: a.OwnerEmail || '',
    revision: a.Revision || ''
  };
}

/* ─────────── reading one academy ─────────── */

/* What the browser gets: the rules and the language, plus whether THIS caller
   has finished the tour. The raw settings and the list of who else has are not
   the caller's business. */
function publicAcademy(academy, email) {
  if (!academy) return null;
  const out = Object.assign({}, academy);
  delete out.settings;
  delete out.tutorialDone;
  out.tutorialDone = academy.tutorialDone.includes(String(email || '').toLowerCase());
  return out;
}

async function readAll(zcql, academyId) {
  const where = `AcademyId = ${num(academyId)}`;
  const [clubs, coaches, clubCoaches, players, classes, enrols, reqs, wins] = await Promise.all([
    query(zcql, `SELECT Clubs.ROWID, Clubs.Name, Clubs.Courts, Clubs.Status FROM Clubs WHERE Clubs.${where}`),
    query(zcql, `SELECT Coaches.ROWID, Coaches.Name, Coaches.CertLevel, Coaches.Email, Coaches.Status FROM Coaches WHERE Coaches.${where}`),
    query(zcql, `SELECT ClubCoaches.ROWID, ClubCoaches.ClubId, ClubCoaches.CoachId FROM ClubCoaches WHERE ClubCoaches.${where}`),
    query(zcql, `SELECT Players.ROWID, Players.Name, Players.Level, Players.Contact, Players.Notes, Players.Status,
                        Players.Minor, Players.GuardianName, Players.GuardianContact,
                        Players.ConsentAt, Players.ConsentBy, Players.ConsentMethod
                 FROM Players WHERE Players.${where}`),
    query(zcql, `SELECT Classes.ROWID, Classes.ClubId, Classes.CoachId, Classes.FieldNumber, Classes.DayOfWeek,
                        Classes.StartTime, Classes.DurationMinutes, Classes.Level, Classes.Capacity, Classes.Status
                 FROM Classes WHERE Classes.${where}`),
    query(zcql, `SELECT ClassEnrollments.ROWID, ClassEnrollments.ClassId, ClassEnrollments.PlayerId, ClassEnrollments.Status
                 FROM ClassEnrollments WHERE ClassEnrollments.${where}`),
    query(zcql, `SELECT Requests.ROWID, Requests.PlayerName, Requests.Level, Requests.ClubId,
                        Requests.SessionsPerWeek, Requests.PlacedCount, Requests.Status
                 FROM Requests WHERE Requests.${where}`),
    query(zcql, `SELECT RequestWindows.ROWID, RequestWindows.RequestId, RequestWindows.DayOfWeek,
                        RequestWindows.FromTime, RequestWindows.ToTime
                 FROM RequestWindows WHERE RequestWindows.${where}`)
  ]);

  const alive = (r) => !r.Status || r.Status === 'active';

  const venuesByCoach = {};
  clubCoaches.forEach((x) => {
    const k = sid(x.CoachId);
    (venuesByCoach[k] = venuesByCoach[k] || []).push(sid(x.ClubId));
  });

  const rosterByClass = {};
  enrols.filter(alive).forEach((e) => {
    const k = sid(e.ClassId);
    (rosterByClass[k] = rosterByClass[k] || []).push(sid(e.PlayerId));
  });

  const winsByReq = {};
  wins.forEach((w) => {
    const k = sid(w.RequestId);
    (winsByReq[k] = winsByReq[k] || []).push({
      day: num(w.DayOfWeek), from: String(w.FromTime).slice(0, 5), to: String(w.ToTime).slice(0, 5)
    });
  });

  return {
    venues: clubs.filter(alive).map((c) => ({ id: sid(c.ROWID), name: c.Name, courts: num(c.Courts) })),
    coaches: coaches.filter(alive).map((c) => ({
      id: sid(c.ROWID), name: c.Name, certLevel: num(c.CertLevel), venueIds: venuesByCoach[sid(c.ROWID)] || [],
      email: c.Email || ''
    })),
    players: players.filter(alive).map((p) => ({
      id: sid(p.ROWID), name: p.Name, level: num(p.Level), contact: p.Contact || '', notes: p.Notes || '',
      minor: num(p.Minor) === 1,
      guardianName: p.GuardianName || '', guardianContact: p.GuardianContact || '',
      consent: p.ConsentAt ? { at: p.ConsentAt, by: p.ConsentBy || '', method: p.ConsentMethod || '' } : null
    })),
    classes: classes.filter(alive).map((k) => ({
      id: sid(k.ROWID), venueId: sid(k.ClubId), coachId: sid(k.CoachId),
      field: k.FieldNumber === null || k.FieldNumber === undefined ? null : num(k.FieldNumber),
      day: num(k.DayOfWeek), start: String(k.StartTime).slice(0, 5),
      duration: num(k.DurationMinutes), level: num(k.Level),
      capacity: k.Capacity === null || k.Capacity === undefined ? null : num(k.Capacity),
      playerIds: rosterByClass[sid(k.ROWID)] || []
    })),
    requests: reqs.filter((r) => (r.Status || 'waiting') !== 'cancelled').map((r) => {
      const placed = num(r.PlacedCount);
      return {
        id: sid(r.ROWID), name: r.PlayerName, level: num(r.Level), venueId: sid(r.ClubId),
        sessions: num(r.SessionsPerWeek),
        placed: Array.from({ length: placed }, () => 'placed'),
        windows: winsByReq[sid(r.ROWID)] || []
      };
    })
  };
}

/* ─────────── writing one academy ─────────── */

/* AcademyId is stamped from the session on every write. A client that sends
   its own academy id is ignored rather than trusted. */
function toRow(collection, o, academyId) {
  switch (collection) {
    case 'venues':
      return { AcademyId: academyId, Name: o.name, Courts: num(o.courts), Status: 'active' };
    case 'coaches':
      return { AcademyId: academyId, Name: o.name, CertLevel: num(o.certLevel),
               Email: String(o.email || '').trim().toLowerCase(), Status: 'active' };
    case 'players': {
      /* consent fields come from the server's own stamp (o._consent), never
         straight from the browser */
      const c = o._consent || { at: '', by: '', method: '' };
      return { AcademyId: academyId, Name: o.name, Level: num(o.level),
               Contact: o.contact || '', Notes: o.notes || '', Status: 'active',
               Minor: o.minor ? 1 : 0,
               GuardianName: o.minor ? String(o.guardianName || '').trim() : '',
               GuardianContact: o.minor ? String(o.guardianContact || '').trim() : '',
               ConsentAt: c.at, ConsentBy: c.by, ConsentMethod: c.method };
    }
    case 'classes':
      return { AcademyId: academyId, ClubId: o.venueId, CoachId: o.coachId,
               FieldNumber: o.field === null || o.field === undefined ? null : num(o.field),
               DayOfWeek: num(o.day), StartTime: o.start, DurationMinutes: num(o.duration),
               Level: num(o.level),
               Capacity: o.capacity === null || o.capacity === undefined ? null : num(o.capacity),
               Status: 'active' };
    case 'requests': {
      const placed = (o.placed || []).length;
      return { AcademyId: academyId, PlayerName: o.name, Level: num(o.level), ClubId: o.venueId,
               SessionsPerWeek: num(o.sessions), PlacedCount: placed,
               Status: placed >= num(o.sessions) ? 'placed' : 'waiting' };
    }
    default:
      throw new Error(`Unknown collection: ${collection}`);
  }
}

/* A row is only ever touched after proving it belongs to the caller's academy.
   Without this, a guessed ROWID would be enough to edit another tenant. */
async function assertOwned(zcql, table, rowId, academyId) {
  const rows = await query(zcql,
    `SELECT ${table}.ROWID FROM ${table} WHERE ${table}.ROWID = ${num(rowId)} AND ${table}.AcademyId = ${num(academyId)}`);
  if (!rows.length) throw new Error('Not found in this academy');
}

async function saveRecord(app, zcql, academyId, academy, collection, record) {
  const table = TABLES[collection];
  if (!table) throw new Error(`Unknown collection: ${collection}`);
  const ds = app.datastore().table(table);
  const isNew = !record.id || !/^\d+$/.test(String(record.id));

  if (isNew && collection === 'venues') {
    const existing = await query(zcql,
      `SELECT Clubs.ROWID FROM Clubs WHERE Clubs.AcademyId = ${num(academyId)} AND Clubs.Status = 'active'`);
    if (existing.length >= academy.maxClubs) {
      const err = new Error(`This academy's plan includes ${academy.maxClubs} club(s).`);
      err.code = 'LIMIT';
      throw err;
    }
  }

  const row = toRow(collection, record, academyId);
  let id;
  if (isNew) {
    const created = await ds.insertRow(row);
    id = sid(created && (created.ROWID || created.rowid));
  } else {
    await assertOwned(zcql, table, record.id, academyId);
    await ds.updateRow(Object.assign({ ROWID: record.id }, row));
    id = sid(record.id);
  }

  if (collection === 'classes') await syncEnrollments(app, zcql, academyId, id, record.playerIds || []);
  if (collection === 'coaches') await syncClubCoaches(app, zcql, academyId, id, record.venueIds || []);
  if (collection === 'requests') await syncWindows(app, zcql, academyId, id, record.windows || []);
  return id;
}

async function syncEnrollments(app, zcql, academyId, classId, want) {
  const ds = app.datastore().table('ClassEnrollments');
  const rows = await query(zcql,
    `SELECT ClassEnrollments.ROWID, ClassEnrollments.PlayerId, ClassEnrollments.Status
     FROM ClassEnrollments WHERE ClassEnrollments.ClassId = ${num(classId)}
       AND ClassEnrollments.AcademyId = ${num(academyId)}`);
  const liveRows = rows.filter((r) => !r.Status || r.Status === 'active');
  const have = liveRows.map((r) => sid(r.PlayerId));
  const wanted = want.map(sid);

  const remove = liveRows.filter((r) => !wanted.includes(sid(r.PlayerId))).map((r) => sid(r.ROWID));
  if (remove.length) await ds.deleteRows(remove);

  const add = wanted.filter((p) => !have.includes(p))
    .map((pid) => ({ AcademyId: academyId, ClassId: classId, PlayerId: pid, Status: 'active' }));
  if (add.length) await ds.insertRows(add);
}

async function syncClubCoaches(app, zcql, academyId, coachId, want) {
  const ds = app.datastore().table('ClubCoaches');
  const rows = await query(zcql,
    `SELECT ClubCoaches.ROWID, ClubCoaches.ClubId FROM ClubCoaches
     WHERE ClubCoaches.CoachId = ${num(coachId)} AND ClubCoaches.AcademyId = ${num(academyId)}`);
  const have = rows.map((r) => sid(r.ClubId));
  const wanted = want.map(sid);

  const remove = rows.filter((r) => !wanted.includes(sid(r.ClubId))).map((r) => sid(r.ROWID));
  if (remove.length) await ds.deleteRows(remove);

  const add = wanted.filter((v) => !have.includes(v))
    .map((vid) => ({ AcademyId: academyId, ClubId: vid, CoachId: coachId }));
  if (add.length) await ds.insertRows(add);
}

async function syncWindows(app, zcql, academyId, requestId, windows) {
  const ds = app.datastore().table('RequestWindows');
  const rows = await query(zcql,
    `SELECT RequestWindows.ROWID FROM RequestWindows
     WHERE RequestWindows.RequestId = ${num(requestId)} AND RequestWindows.AcademyId = ${num(academyId)}`);
  if (rows.length) await ds.deleteRows(rows.map((r) => sid(r.ROWID)));
  const add = windows.map((w) => ({ AcademyId: academyId, RequestId: requestId,
    DayOfWeek: num(w.day), FromTime: w.from, ToTime: w.to }));
  if (add.length) await ds.insertRows(add);
}

async function deleteRecord(app, zcql, academyId, collection, id) {
  const table = TABLES[collection];
  if (!table) throw new Error(`Unknown collection: ${collection}`);
  await assertOwned(zcql, table, id, academyId);

  const children = { classes: ['ClassEnrollments', 'ClassId'],
                     coaches: ['ClubCoaches', 'CoachId'],
                     requests: ['RequestWindows', 'RequestId'] }[collection];
  if (children) {
    const [childTable, fk] = children;
    const rows = await query(zcql,
      `SELECT ${childTable}.ROWID FROM ${childTable}
       WHERE ${childTable}.${fk} = ${num(id)} AND ${childTable}.AcademyId = ${num(academyId)}`);
    if (rows.length) await app.datastore().table(childTable).deleteRows(rows.map((r) => sid(r.ROWID)));
  }
  if (collection === 'players') {
    const rows = await query(zcql,
      `SELECT ClassEnrollments.ROWID FROM ClassEnrollments
       WHERE ClassEnrollments.PlayerId = ${num(id)} AND ClassEnrollments.AcademyId = ${num(academyId)}`);
    if (rows.length) await app.datastore().table('ClassEnrollments').deleteRows(rows.map((r) => sid(r.ROWID)));
  }
  await app.datastore().table(table).deleteRow(String(id));
}

/* ─────────── operator surface ─────────── */

async function listAcademies(zcql) {
  const [academies, users, clubs] = await Promise.all([
    query(zcql, `SELECT Academies.ROWID, Academies.Name, Academies.PlanStatus, Academies.MaxClubs,
                        Academies.MaxUsers, Academies.ContactEmail, Academies.OwnerEmail, Academies.Notes,
                        Academies.Settings
                 FROM Academies`),
    query(zcql, `SELECT AcademyUsers.ROWID, AcademyUsers.AcademyId, AcademyUsers.Email,
                        AcademyUsers.Name, AcademyUsers.Role, AcademyUsers.Status FROM AcademyUsers`),
    query(zcql, `SELECT Clubs.ROWID, Clubs.AcademyId, Clubs.Status FROM Clubs`)
  ]);

  const clubCount = {};
  clubs.filter((c) => !c.Status || c.Status === 'active').forEach((c) => {
    const k = sid(c.AcademyId); clubCount[k] = (clubCount[k] || 0) + 1;
  });

  const mapped = academies.map((a) => ({
    id: sid(a.ROWID), name: a.Name, plan: a.PlanStatus || 'TRIAL',
    maxClubs: num(a.MaxClubs), maxUsers: num(a.MaxUsers),
    contact: a.ContactEmail || '', ownerEmail: a.OwnerEmail || '', notes: a.Notes || '',
    language: pickLanguage(parseSettings(a.Settings).language),
    clubsUsed: clubCount[sid(a.ROWID)] || 0
  })).sort((x, y) => String(x.name).localeCompare(String(y.name)));

  return {
    academies: mapped,
    users: users.filter((u) => (u.Status || 'invited') !== 'removed').map((u) => ({
      id: sid(u.ROWID), academyId: sid(u.AcademyId), email: u.Email,
      name: u.Name || '', role: u.Role || 'coordinator', status: u.Status || 'invited'
    }))
  };
}

/* Creates the Catalyst login and sends the password email. This is the only
   place an account can be created — public signup is off by design. */
async function invite(app, email, name) {
  const existing = await app.userManagement().getAllUsers().catch(() => []);
  const already = (existing || []).some(
    (u) => String(u.email_id || '').toLowerCase() === String(email).toLowerCase());
  if (already) return { invited: false, reason: 'already a user' };

  const parts = String(name || '').trim().split(/\s+/);
  await app.userManagement().registerUser(
    { platform_type: 'web', zaid: ZAID, redirect_url: APP_URL },
    { email_id: email,
      first_name: parts[0] || email.split('@')[0],
      last_name: parts.slice(1).join(' ') || '-' }
  );
  return { invited: true };
}

async function seatsUsed(zcql, academyId) {
  const rows = await query(zcql,
    `SELECT AcademyUsers.ROWID, AcademyUsers.Status FROM AcademyUsers
     WHERE AcademyUsers.AcademyId = ${num(academyId)}`);
  return rows.filter((r) => (r.Status || 'invited') !== 'removed').length;
}

/* ─────────── roles ───────────
   owner and coordinator change things; coach and viewer only look. An
   operator who opened the academy from the console acts as an owner. The
   planner hides the controls too, but this is the check that counts. */
const WRITER_ROLES = ['owner', 'coordinator'];
const canWrite = (me) => !!(me.actingAs || WRITER_ROLES.includes(me.role));
const READ_ONLY = { error: 'read-only', message: 'Your role can view this academy but not change it.' };

/* ─────────── what each role is sent ───────────
   owner, coordinator and operators get everything. A viewer gets the week
   without anyone's contact details. A coach gets only their own classes —
   matched by the login email on their coach record — the clubs those are at
   and the players in them (with guardian contact: they may need it at the
   court); the waiting list and the rest of the academy are not sent at all. */
const CONSENT_METHODS = ['signed form', 'email', 'in person', 'other'];
function stripContacts(p) {
  return Object.assign({}, p, { contact: '', notes: '', guardianName: '', guardianContact: '',
    consent: p.consent ? { at: p.consent.at, by: '', method: '' } : null });
}
function viewFor(me, data) {
  if (me.actingAs || WRITER_ROLES.includes(me.role)) return Object.assign({ coachId: null }, data);
  if (me.role !== 'coach') return Object.assign({}, data, { coachId: null, players: data.players.map(stripContacts) });
  const mine = data.coaches.find((c) => c.email && c.email === me.email);
  if (!mine) {
    return { venues: [], coaches: [], players: [], classes: [], requests: [], coachId: null, coachUnlinked: true };
  }
  const classes = data.classes.filter((k) => k.coachId === mine.id);
  const playerIds = new Set(); classes.forEach((k) => (k.playerIds || []).forEach((id) => playerIds.add(id)));
  const venueIds = new Set(classes.map((k) => k.venueId).concat(mine.venueIds || []));
  return {
    coachId: mine.id,
    venues: data.venues.filter((v) => venueIds.has(v.id)),
    coaches: [mine],
    players: data.players.filter((x) => playerIds.has(x.id)),
    classes,
    requests: []
  };
}

/* ─────────── audit log ───────────
   One row per change: who, in which academy, as what, and a line a person can
   read. Operator visits are marked as such. Writing the log must never stop
   the change it describes, so a failure here is logged and swallowed. */
/* Every change goes through audit(), so this is also where the academy's
   Revision is stamped: the planner's 30-second check reads only that value and
   reloads the academy only when it has moved. */
function newRevision() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
async function bumpRevision(app, academyId) {
  try {
    await app.datastore().table('Academies').updateRow({ ROWID: String(academyId), Revision: newRevision() });
  } catch (e) {
    console.error('revision stamp failed:', e && e.message);
  }
}
async function audit(app, me, academyId, action, target, targetId, summary) {
  if (academyId) await bumpRevision(app, academyId);
  try {
    await app.datastore().table('AuditLog').insertRow({
      AcademyId: academyId ? num(academyId) : null,
      Email: me.email,
      Role: (me.actingAs || (me.isOperator && String(action).startsWith('admin'))) ? 'operator' : (me.role || '—'),
      Action: String(action).slice(0, 40),
      Target: target ? String(target).slice(0, 40) : null,
      TargetId: targetId ? String(targetId).slice(0, 40) : null,
      Summary: summary ? String(summary).slice(0, 2000) : null
    });
  } catch (e) {
    console.error('audit log write failed:', e && e.message);
  }
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
function describe(collection, r) {
  if (!r) return '';
  if (collection === 'classes') {
    return `${DAY_NAMES[num(r.day)] || '?'} ${r.start || ''} · ${r.duration || ''} min · level ${r.level}` +
      (Array.isArray(r.playerIds) ? ` · ${r.playerIds.length} player(s)` : '');
  }
  if (collection === 'requests') return `${r.name || ''} · level ${r.level} · ${num(r.sessions)}×/week`;
  if (collection === 'venues') return `${r.name || ''} · ${num(r.courts)} court(s)`;
  if (collection === 'coaches') return `${r.name || ''} · L${num(r.certLevel)}`;
  return `${r.name || ''}${r.level !== undefined ? ' · level ' + r.level : ''}`;
}
/* What a row was, read just before it is deleted, so the log can say it. */
async function describeStored(zcql, collection, id) {
  const cols = { venues: ['Clubs', 'Name'], coaches: ['Coaches', 'Name'], players: ['Players', 'Name'],
                 requests: ['Requests', 'PlayerName'], classes: ['Classes', 'StartTime'] }[collection];
  if (!cols) return '';
  const [table, col] = cols;
  const extra = table === 'Classes' ? `, ${table}.DayOfWeek, ${table}.Level` : '';
  const rows = await query(zcql, `SELECT ${table}.${col}${extra} FROM ${table} WHERE ${table}.ROWID = ${num(id)}`).catch(() => []);
  if (!rows.length) return '';
  const r = rows[0];
  return table === 'Classes' ? `${DAY_NAMES[num(r.DayOfWeek)] || '?'} ${r.StartTime} · level ${r.Level}` : String(r[col] || '');
}

/* ─────────── routing ─────────── */

async function handler(req, res) {
  let path = '';
  /* One log line per request: path, status, total time, time spent finding
     out who is calling, and how many ZCQL round trips it made. Read them in
     Catalyst's function logs (search "perf"). */
  const T = { start: Date.now(), identity: null };
  let me = null;
  const send = (status, data) => {
    console.info(JSON.stringify({ perf: path, status, ms: Date.now() - T.start,
      identityMs: T.identity, queries: me && me.stats ? me.stats.queries : null }));
    return sendJson(res, status, data);
  };
  try {
    const url = new URL(req.url, `https://${req.headers.host}`);
    const body = req.method === 'GET' ? {} : await getBody(req);
    path = body.path || url.searchParams.get('path') || 'session';

    me = await resolveCaller(req, body.asAcademy || url.searchParams.get('as'));
    T.identity = Date.now() - T.start;
    if (!me) return send(401, { error: 'Not signed in' });

    const { zcql, app } = me;

    /* ---- who am I, and what can I see ---- */
    if (path === 'session') {
      const academy = me.academyId ? await loadAcademy(zcql, me.academyId) : null;
      if (me.actingAs && !academy) return send(404, { error: 'Academy not found' });
      return send(200, {
        email: me.email, name: me.name, isOperator: me.isOperator, actingAs: me.actingAs,
        role: me.role, academy: publicAcademy(academy, me.email)
      });
    }

    /* ---- opening the planner: session and data in one call ----
       Same answers as `session` followed by `data`, but one function call,
       one token and one identity lookup instead of two of each. */
    if (path === 'boot') {
      const sess = { email: me.email, name: me.name, isOperator: me.isOperator, actingAs: me.actingAs };
      if (!me.academyId) return send(200, Object.assign(sess, { role: me.role, academy: null }));
      const academy = await loadAcademy(zcql, me.academyId);
      if (!academy) {
        if (me.actingAs) return send(404, { error: 'Academy not found' });
        return send(200, Object.assign(sess, { role: me.role, academy: null }));
      }
      if (academy.plan === 'SUSPENDED' && !me.actingAs) {
        return send(403, { error: 'suspended', message: 'This academy is suspended.' });
      }
      const data = viewFor(me, await readAll(zcql, me.academyId));
      return send(200, Object.assign(sess, { role: me.actingAs ? 'owner' : me.role,
        academy: publicAcademy(academy, me.email) }, data));
    }

    /* ---- operator endpoints ---- */
    if (path.startsWith('admin/')) {
      if (!me.isOperator) return send(403, { error: 'Not an operator' });

      if (path === 'admin/academies') {
        return send(200, await listAcademies(zcql));
      }

      if (path === 'admin/academy') {
        const a = body.academy || {};
        if (!a.name) return send(400, { error: 'The academy needs a name.' });
        const ds = app.datastore().table('Academies');
        const row = {
          Name: a.name, PlanStatus: a.plan || 'TRIAL',
          MaxClubs: Math.max(1, num(a.maxClubs)), MaxUsers: Math.max(1, num(a.maxUsers)),
          ContactEmail: a.contact || '', Notes: a.notes || ''
        };

        if (a.id) {
          const current = await loadAcademy(zcql, a.id);
          if (!current) return send(404, { error: 'Academy not found' });
          const settings = Object.assign({}, current.settings,
            { language: a.language ? pickLanguage(a.language) : current.language });
          await ds.updateRow(Object.assign({ ROWID: a.id, Settings: JSON.stringify(settings) }, row));
          await audit(app, me, a.id, 'admin:academy', 'academy', a.id,
            `${row.Name} · ${row.PlanStatus} · ${row.MaxClubs} club(s), ${row.MaxUsers} user(s) · ${settings.language}`);
          return send(200, { id: sid(a.id), invited: false });
        }

        const owner = String(a.ownerEmail || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(owner)) {
          return send(400, { error: 'A valid owner email is required — that is who gets the invitation.' });
        }
        /* Slug is kept for continuity with existing rows; nothing routes by it. */
        const slug = String(a.name).toLowerCase().normalize('NFD')
          .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '').slice(0, 90) + '-' + Date.now().toString(36).slice(-4);

        const created = await ds.insertRow(Object.assign({
          Slug: slug, Settings: JSON.stringify({ language: pickLanguage(a.language) }),
          Timezone: 'Europe/Lisbon', OwnerEmail: owner
        }, row));
        const academyId = sid(created && (created.ROWID || created.rowid));

        await app.datastore().table('AcademyUsers').insertRow({
          AcademyId: academyId, Email: owner, Name: a.ownerName || '',
          Role: 'owner', Status: 'invited'
        });
        const result = await invite(app, owner, a.ownerName);
        await audit(app, me, academyId, 'admin:create', 'academy', academyId, `${row.Name} · owner ${owner}`);
        return send(200, { id: academyId, owner, invited: result.invited, reason: result.reason });
      }

      if (path === 'admin/academy/delete') {
        const id = body.id;
        const clubs = await query(zcql,
          `SELECT Clubs.ROWID FROM Clubs WHERE Clubs.AcademyId = ${num(id)}`);
        if (clubs.length) {
          return send(409, { error: `Still has ${clubs.length} club(s). Suspend it instead, or clear its clubs first.` });
        }
        const users = await query(zcql,
          `SELECT AcademyUsers.ROWID FROM AcademyUsers WHERE AcademyUsers.AcademyId = ${num(id)}`);
        if (users.length) await app.datastore().table('AcademyUsers').deleteRows(users.map((u) => sid(u.ROWID)));
        const gone = await loadAcademy(zcql, id);
        await app.datastore().table('Academies').deleteRow(String(id));
        await audit(app, me, id, 'admin:delete', 'academy', id, gone ? gone.name : '');
        return send(200, { ok: true });
      }

      if (path === 'admin/user') {
        const u = body.user || {};
        const email = String(u.email || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
          return send(400, { error: 'That does not look like an email address.' });
        }
        const academy = await loadAcademy(zcql, u.academyId);
        if (!academy) return send(404, { error: 'Academy not found' });

        const ds = app.datastore().table('AcademyUsers');
        if (u.id) {
          await ds.updateRow({ ROWID: u.id, AcademyId: u.academyId, Email: email,
            Name: u.name || '', Role: u.role || 'coordinator', Status: u.status || 'invited' });
          await audit(app, me, u.academyId, 'admin:user', 'user', u.id, `${email} · ${u.role || 'coordinator'} · ${u.status || 'invited'}`);
          return send(200, { id: sid(u.id), invited: false });
        }

        if (await seatsUsed(zcql, u.academyId) >= academy.maxUsers) {
          return send(409, { error: `Seat limit reached — this plan includes ${academy.maxUsers} user(s).` });
        }
        const dupes = await query(zcql,
          `SELECT AcademyUsers.ROWID FROM AcademyUsers
           WHERE AcademyUsers.AcademyId = ${num(u.academyId)} AND AcademyUsers.Email = ${q(email)}`);
        if (dupes.length) return send(409, { error: 'That email is already on this academy.' });

        const created = await ds.insertRow({ AcademyId: u.academyId, Email: email,
          Name: u.name || '', Role: u.role || 'coordinator', Status: 'invited' });
        const result = await invite(app, email, u.name);
        await audit(app, me, u.academyId, 'admin:add-user', 'user', created && created.ROWID, `${email} · ${u.role || 'coordinator'}`);
        return send(200, { id: sid(created && created.ROWID), invited: result.invited, reason: result.reason });
      }

      /* Catalyst has no "resend invitation". Someone who never accepted gets a
         fresh one (their unused login is removed and registered again, which
         sends a new email); someone who did gets a set-a-new-password email.
         Both return them to the app. */
      if (path === 'admin/user/resend') {
        const rows = await query(zcql,
          `SELECT AcademyUsers.ROWID, AcademyUsers.Email, AcademyUsers.Name, AcademyUsers.Status
           FROM AcademyUsers WHERE AcademyUsers.ROWID = ${num(body.id)}`);
        if (!rows.length) return send(404, { error: 'User not found' });
        const row = rows[0];
        const email = String(row.Email || '').toLowerCase();
        const um = app.userManagement();
        const all = await um.getAllUsers().catch(() => []);
        const existing = (all || []).find((u) => String(u.email_id || '').toLowerCase() === email);
        let sent;
        if (existing && existing.is_confirmed) {
          await um.resetPassword(email, { platform_type: 'web', zaid: ZAID, redirect_url: APP_URL });
          sent = 'reset';
        } else {
          if (existing) await um.deleteUser(String(existing.user_id));
          await invite(app, email, row.Name);
          sent = 'invite';
        }
        await audit(app, me, null, 'admin:resend', 'user', body.id, `${email} · ${sent === 'reset' ? 'password link' : 'new invitation'}`);
        return send(200, { ok: true, sent, email });
      }

      if (path === 'admin/user/delete') {
        const who = await query(zcql, `SELECT AcademyUsers.Email, AcademyUsers.AcademyId FROM AcademyUsers WHERE AcademyUsers.ROWID = ${num(body.id)}`);
        await app.datastore().table('AcademyUsers').deleteRow(String(body.id));
        await audit(app, me, who.length ? who[0].AcademyId : null, 'admin:remove-user', 'user', body.id, who.length ? who[0].Email : '');
        return send(200, { ok: true });
      }

      /* Read what testers have sent, newest first. */
      if (path === 'admin/feedback') {
        const rows = await query(zcql,
          `SELECT Feedback.ROWID, Feedback.AcademyId, Feedback.Email, Feedback.Screen,
                  Feedback.Message, Feedback.Context, Feedback.Status, Feedback.CREATEDTIME FROM Feedback`);
        return send(200, {
          feedback: rows.map((r) => ({
            id: sid(r.ROWID), academyId: sid(r.AcademyId), email: r.Email,
            screen: r.Screen || '', message: r.Message || '', context: r.Context || '',
            status: r.Status || 'new', at: r.CREATEDTIME
          })).sort((a, b) => String(b.at).localeCompare(String(a.at)))
        });
      }

      if (path === 'admin/feedback/status') {
        const status = ['new', 'read', 'done'].includes(body.status) ? body.status : 'read';
        await app.datastore().table('Feedback').updateRow({ ROWID: String(body.id), Status: status });
        return send(200, { ok: true, status });
      }

      /* Newest first; one academy, or everything when none is named. */
      if (path === 'admin/audit') {
        const where = body.academyId ? ` WHERE AuditLog.AcademyId = ${num(body.academyId)}` : '';
        const rows = await query(zcql,
          `SELECT AuditLog.ROWID, AuditLog.AcademyId, AuditLog.Email, AuditLog.Role, AuditLog.Action,
                  AuditLog.Target, AuditLog.TargetId, AuditLog.Summary, AuditLog.CREATEDTIME FROM AuditLog${where}`);
        return send(200, {
          entries: rows.map((r) => ({
            id: sid(r.ROWID), academyId: sid(r.AcademyId), email: r.Email, role: r.Role,
            action: r.Action, target: r.Target || '', targetId: r.TargetId || '',
            summary: r.Summary || '', at: r.CREATEDTIME
          })).sort((x, y) => String(y.at).localeCompare(String(x.at)) || Number(y.id) - Number(x.id)).slice(0, 300)
        });
      }

      return send(404, { error: `Unknown admin path: ${path}` });
    }

    /* Feedback is deliberately outside the academy gate below: someone whose
       account is not attached to an academy yet is exactly the person most
       likely to have something to tell us. */
    if (path === 'feedback') {
      const message = String(body.message || '').trim();
      if (!message) return send(400, { error: 'Nothing to send.' });
      await app.datastore().table('Feedback').insertRow({
        AcademyId: me.academyId || null,
        Email: me.email,
        Screen: String(body.screen || '').slice(0, 40),
        Message: message.slice(0, 9000),
        Context: String(body.context || '').slice(0, 9000),
        Status: 'new'
      });
      return send(200, { ok: true });
    }

    /* ---- academy endpoints ---- */
    if (!me.academyId) {
      return send(403, {
        error: 'no-academy',
        message: 'This account is not attached to any academy yet.'
      });
    }
    const academy = await loadAcademy(zcql, me.academyId);
    if (!academy) return send(404, { error: 'Academy not found' });
    /* an operator may still open a suspended academy to look into it */
    if (academy.plan === 'SUSPENDED' && !me.actingAs) {
      return send(403, { error: 'suspended', message: 'This academy is suspended.' });
    }

    /* The planner's 30-second check: just the academy's revision, which the
       academy lookup above has already read — no extra query. */
    if (path === 'version') {
      return send(200, { revision: academy.revision || '' });
    }

    if (path === 'data') {
      const data = viewFor(me, await readAll(zcql, me.academyId));
      return send(200, Object.assign({ academy: publicAcademy(academy, me.email), role: me.actingAs ? 'owner' : me.role }, data));
    }

    /* The first-login tour. Finishing or skipping it records the caller's email
       on their academy, so it does not come back on the next device. */
    if (path === 'tutorial') {
      /* an operator visiting an academy is not one of its users */
      if (me.actingAs) return send(200, { ok: true, tutorialDone: true });
      const done = new Set(academy.tutorialDone);
      if (body.done === false) done.delete(me.email); else done.add(me.email);
      const settings = Object.assign({}, academy.settings, { tutorialDone: Array.from(done) });
      await app.datastore().table('Academies').updateRow({
        ROWID: me.academyId, Settings: JSON.stringify(settings)
      });
      return send(200, { ok: true, tutorialDone: done.has(me.email) });
    }

    if (path === 'save') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const rec = Object.assign({}, body.record || {});
      const creating = !rec.id || !/^\d+$/.test(String(rec.id));
      let consentChange = null;
      if (body.collection === 'players') {
        if (rec.minor && (!String(rec.guardianName || '').trim() || !String(rec.guardianContact || '').trim())) {
          return send(400, { error: 'guardian-required',
            message: 'A player under 18 needs a guardian name and contact.' });
        }
        const prev = creating ? [] : await query(zcql,
          `SELECT Players.ConsentAt, Players.ConsentBy, Players.ConsentMethod FROM Players
           WHERE Players.ROWID = ${num(rec.id)} AND Players.AcademyId = ${num(me.academyId)}`);
        const had = prev.length && prev[0].ConsentAt ? prev[0] : null;
        const method = CONSENT_METHODS.includes(rec.consentMethod) ? rec.consentMethod : 'other';
        if (rec.consentGiven) {
          rec._consent = (had && had.ConsentMethod === method)
            ? { at: had.ConsentAt, by: had.ConsentBy || '', method }
            : { at: new Date().toISOString().slice(0, 19).replace('T', ' '), by: me.email, method };
          if (!had || had.ConsentMethod !== method) consentChange = `consent recorded · ${method}`;
        } else {
          rec._consent = { at: '', by: '', method: '' };
          if (had) consentChange = 'consent withdrawn';
        }
      }
      if (body.collection === 'coaches' && rec.email) {
        const email = String(rec.email).trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
          return send(400, { error: 'bad-email', message: 'That does not look like an email address.' });
        }
        const clash = await query(zcql,
          `SELECT Coaches.ROWID FROM Coaches WHERE Coaches.AcademyId = ${num(me.academyId)} AND Coaches.Email = ${q(email)}`);
        if (clash.some((c) => creating || sid(c.ROWID) !== sid(rec.id))) {
          return send(409, { error: 'email-taken', message: 'Another coach in this academy already uses that email.' });
        }
      }
      const id = await saveRecord(app, zcql, me.academyId, academy, body.collection, rec);
      await audit(app, me, me.academyId, creating ? 'create' : 'update', body.collection, id, describe(body.collection, rec));
      if (consentChange) await audit(app, me, me.academyId, 'consent', 'players', id, `${rec.name || ''} · ${consentChange}`);
      return send(200, { id });
    }

    if (path === 'delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const was = TABLES[body.collection] ? await describeStored(zcql, body.collection, body.id) : '';
      await deleteRecord(app, zcql, me.academyId, body.collection, body.id);
      await audit(app, me, me.academyId, 'delete', body.collection, body.id, was);
      return send(200, { ok: true });
    }

    if (path === 'academy') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      /* Only rule keys come from the client; the reserved ones are carried over
         from what is stored, whatever the request says. */
      const incoming = body.rules && typeof body.rules === 'object' ? body.rules : academy.rules;
      const settings = splitSettings(incoming || {}).rules;
      RESERVED.forEach((k) => { if (academy.settings[k] !== undefined) settings[k] = academy.settings[k]; });
      await app.datastore().table('Academies').updateRow({
        ROWID: me.academyId,
        Name: body.name || academy.name,
        Settings: JSON.stringify(settings)
      });
      const changed = Object.keys(settings).filter((k) => JSON.stringify(settings[k]) !== JSON.stringify(academy.settings[k]));
      await audit(app, me, me.academyId, 'settings', 'academy', me.academyId,
        (body.name && body.name !== academy.name ? `renamed to "${body.name}"` : '') +
        (changed.length ? (body.name && body.name !== academy.name ? '; ' : '') + 'rules: ' + changed.join(', ') : ''));
      return send(200, { ok: true });
    }

    return send(404, { error: `Unknown path: ${path}` });
  } catch (error) {
    console.error('api error on path', path, '-', error && error.message, error && error.stack);
    const status = error && error.code === 'LIMIT' ? 409 : 500;
    send(status, { error: (error && error.message) || 'Unexpected error' });
  }
}

/* The Advanced I/O template that ships the Catalyst SDK scaffolds an EXPRESS
   app, and Express answers unknown paths itself — "Cannot GET /execute" —
   before any handler runs. Mounting on a catch-all fixes that, and it stays
   correct whichever template the function was created from: an Express app is
   itself a (req, res) function, so a raw-http runtime can call it directly.
   If express is not present, the bare handler is exported instead. */
let exported = handler;
try {
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.all('*', handler);
  exported = app;
} catch (e) {
  /* raw-http template — no express in the bundle, use the handler as-is */
}

module.exports = exported;
