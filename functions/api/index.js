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

const crypto = require('crypto');
const catalyst = require('zcatalyst-sdk-node');
/* dated sessions: attendance, cancellations, make-ups — pure, tested alone */
const S = require('./sessions.js');
const F = require('./fees.js');
/* the academy's own invoicing app, reached over MCP */
const I = require('./invoicing.js');
const MCP = require('./mcp.js');

/* The ZAID differs per environment — registerUser silently fails against the
   wrong one, which is the usual post-promotion surprise. Production sets the
   function's environment variables ZAID and APP_URL (Catalyst keeps them per
   environment); without them the function uses the Development values below. */
const ENV_ZAID = process.env.ZAID, ENV_APP_URL = process.env.APP_URL;
const ZAID = ENV_ZAID || '30047977891';

/* Where an invited person lands after setting their password. Without it
   Catalyst sends them to the project's own domain, where nothing is deployed
   (the app lives on Slate), and they see Catalyst's "this page doesn't exist"
   placeholder. `redirect_url` is part of ICatalystSignupConfig in the SDK's own
   types (zcatalyst-sdk-node 3.4.0, lib/utils/pojo/common.d.ts). Like the ZAID,
   this changes in Production. */
const APP_URL = ENV_APP_URL || 'https://padel-planner-slate-cfmfcikl.onslate.eu/';

/* How Bandeja introduces itself to an invoicing app that reads a published
   description instead of registering clients (MCP's Client ID Metadata). */
const CLIENT_DOC = process.env.MCP_CLIENT_DOC || '';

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

/* ZCQL SELECT is capped at 300 rows, so page explicitly — in a fixed order,
   or a row could be read twice and another not at all between two pages. */
async function query(zcql, sql) {
  const table = /\sFROM\s+(\w+)/.exec(sql)[1];
  const out = [];
  const page = 300;
  for (let offset = 0; ; offset += page) {
    const rows = unwrap(await zcql.executeZCQLQuery(`${sql} ORDER BY ${table}.ROWID LIMIT ${offset}, ${page}`));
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
async function resolveCaller(req, asAcademy, inAcademy) {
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
  const live = memberships.filter((m) => (m.Status || 'invited') !== 'removed')
    .filter((m, i, all) => all.findIndex((x) => sid(x.AcademyId) === sid(m.AcademyId)) === i);

  /* Someone in two academies says which one is open (`inAcademy`). It only ever
     picks among the memberships just read for their own email. */
  const wanted = /^\d+$/.test(String(inAcademy || '')) ? sid(inAcademy) : null;
  const mine = (wanted && live.find((m) => sid(m.AcademyId) === wanted)) || live[0] || null;

  const actingAs = isOperator && /^\d+$/.test(String(asAcademy || ''));
  return {
    email,
    name: [me.first_name, me.last_name].filter(Boolean).join(' '),
    isOperator,
    actingAs,
    academyId: actingAs ? sid(asAcademy) : (mine ? sid(mine.AcademyId) : null),
    role: actingAs ? 'owner' : (mine ? (mine.Role || 'coordinator') : null),
    memberships: live.map((m) => ({ academyId: sid(m.AcademyId), role: m.Role || 'coordinator' })),
    /* the page has an academy open that is no longer theirs */
    lostAcademy: !actingAs && !!wanted && !(mine && sid(mine.AcademyId) === wanted),
    app: adminApp,
    zcql,
    stats
  };
}

async function loadAcademy(zcql, academyId) {
  const rows = await query(zcql,
    `SELECT Academies.ROWID, Academies.Name, Academies.Settings, Academies.PlanStatus,
            Academies.MaxClubs, Academies.MaxUsers, Academies.OwnerEmail, Academies.Revision,
            Academies.Timezone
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
    revision: a.Revision || '',
    timezone: a.Timezone || 'Europe/Lisbon'
  };
}

/* ─────────── reading one academy ─────────── */

/* What the browser gets: the rules and the language, plus whether THIS caller
   has finished the tour. The raw settings and the list of who else has are not
   the caller's business; nor, for coaches and viewers, are the prices, how the
   academy is paid, or the owner's email. */
const OWNER_RULES = ['feeByWeekly', 'feeCurrency', 'feeDueDay', 'pauseFee', 'feeAuto', 'packNoShow', 'msgPayHow'];
function publicAcademy(academy, me) {
  if (!academy) return null;
  const out = Object.assign({}, academy);
  delete out.settings;
  delete out.tutorialDone;
  out.tutorialDone = academy.tutorialDone.includes(String(me.email || '').toLowerCase());
  if (!canWrite(me)) {
    delete out.ownerEmail;
    out.rules = Object.assign({}, academy.rules);
    OWNER_RULES.forEach((k) => { delete out.rules[k]; });
  }
  return out;
}

/* Dated history is read for a window, not forever: the last nine weeks of
   attendance and closures, and the make-ups that could still matter. */
const HISTORY_DAYS = 63;
/* how long after the session a substitute still sees it, to mark who came */
const SUB_DAYS = 7;
const TRIAL_COLS = ['ROWID', 'PlayerId', 'ClassId', 'SessionDate', 'Outcome'].map((c) => 'Trials.' + c).join(', ');
const PAUSE_COLS = ['ROWID', 'PlayerId', 'FromDate', 'ToDate'].map((c) => 'Pauses.' + c).join(', ');
const CHARGE_COLS = ['ROWID', 'PlayerId', 'PlayerName', 'Period', 'Kind', 'Description', 'Amount', 'Status',
  'DueOn', 'PaidOn', 'Method', 'Note'].map((c) => 'Charges.' + c).join(', ');
const PART_COLS = ['ROWID', 'ChargeId', 'Period', 'Amount', 'Method', 'PaidOn'].map((c) => 'PartPayments.' + c).join(', ');
const partsWhere = (zcql, academyId, cond) => query(zcql, `SELECT ${PART_COLS} FROM PartPayments
  WHERE PartPayments.AcademyId = ${num(academyId)} AND ${cond}`);
const PACK_COLS = ['ROWID', 'PlayerId', 'Size', 'FromDate', 'ToDate', 'ChargeId', 'EndedOn'].map((c) => 'Packs.' + c).join(', ');
/* An academy's packs (or one player's), with what is left of the open ones. */
async function readPacks(zcql, academyId, rules, today, playerId) {
  const packs = (await query(zcql, `SELECT ${PACK_COLS} FROM Packs WHERE Packs.AcademyId = ${num(academyId)}${playerId ? ` AND Packs.PlayerId = ${num(playerId)}` : ''}`))
    .map((k) => ({ id: sid(k.ROWID), playerId: sid(k.PlayerId), size: num(k.Size), from: num(k.FromDate), to: num(k.ToDate),
                   chargeId: num(k.ChargeId) ? sid(k.ChargeId) : null, ended: num(k.EndedOn) }));
  const open = packs.filter((k) => !k.ended), ids = [...new Set(open.map((k) => num(k.playerId)))], marks = [];
  for (let i = 0; i < ids.length; i += 100) {
    marks.push(...await query(zcql, `SELECT Attendance.ROWID, Attendance.PlayerId, Attendance.SessionDate, Attendance.Status FROM Attendance
      WHERE Attendance.AcademyId = ${num(academyId)} AND Attendance.SessionDate >= ${Math.min(...open.map((k) => k.from))} AND Attendance.PlayerId IN (${ids.slice(i, i + 100).join(', ')})`));
  }
  return F.packUse(packs, marks.map((m) => ({ playerId: sid(m.PlayerId), date: num(m.SessionDate), status: m.Status })), rules, today);
}
const mapPack = (k) => Object.assign({}, k, { from: S.ymd(k.from), to: k.to >= S.OPEN_END ? '' : S.ymd(k.to), ended: k.ended ? S.ymd(k.ended) : '', fullOn: k.fullOn ? S.ymd(k.fullOn) : '' });
async function readAll(zcql, academyId, academy) {
  const where = `AcademyId = ${num(academyId)}`;
  const today = S.todayIn(academy && academy.timezone);
  const since = S.addDays(today, -HISTORY_DAYS);
  const creditSince = S.addDays(since, -S.makeupRules(academy && academy.rules).makeupValidDays);
  /* a year of fees, and whatever is still unpaid from before that */
  const feeSince = F.addMonths(F.periodOf(today), -12);
  const [clubs, coaches, clubCoaches, players, classes, enrols, reqs, wins, closures, marks, credits, recentCharges, oldDue, courtHours, coachHours, subs, trials, pauses, recentParts, packs, invoicing, auto] = await Promise.all([
    query(zcql, `SELECT Clubs.ROWID, Clubs.Name, Clubs.Courts, Clubs.Status FROM Clubs WHERE Clubs.${where}`),
    query(zcql, `SELECT Coaches.ROWID, Coaches.Name, Coaches.CertLevel, Coaches.Email, Coaches.Status FROM Coaches WHERE Coaches.${where}`),
    query(zcql, `SELECT ClubCoaches.ROWID, ClubCoaches.ClubId, ClubCoaches.CoachId FROM ClubCoaches WHERE ClubCoaches.${where}`),
    query(zcql, `SELECT Players.ROWID, Players.Name, Players.Level, Players.Contact, Players.Notes, Players.Status,
                        Players.Minor, Players.GuardianName, Players.GuardianContact,
                        Players.ConsentAt, Players.ConsentBy, Players.ConsentMethod, Players.MonthlyFee,
                        Players.TaxId, Players.InvoiceName
                 FROM Players WHERE Players.${where}`),
    query(zcql, `SELECT Classes.ROWID, Classes.ClubId, Classes.CoachId, Classes.FieldNumber, Classes.DayOfWeek,
                        Classes.StartTime, Classes.DurationMinutes, Classes.Level, Classes.Capacity, Classes.Status
                 FROM Classes WHERE Classes.${where}`),
    query(zcql, `SELECT ClassEnrollments.ROWID, ClassEnrollments.ClassId, ClassEnrollments.PlayerId, ClassEnrollments.Status
                 FROM ClassEnrollments WHERE ClassEnrollments.${where}`),
    query(zcql, `SELECT Requests.ROWID, Requests.PlayerName, Requests.PlayerId, Requests.Level, Requests.ClubId,
                        Requests.SessionsPerWeek, Requests.PlacedCount, Requests.Status
                 FROM Requests WHERE Requests.${where}`),
    query(zcql, `SELECT RequestWindows.ROWID, RequestWindows.RequestId, RequestWindows.DayOfWeek,
                        RequestWindows.FromTime, RequestWindows.ToTime
                 FROM RequestWindows WHERE RequestWindows.${where}`),
    query(zcql, `SELECT Closures.ROWID, Closures.ClubId, Closures.ClassId, Closures.FromDate, Closures.ToDate,
                        Closures.Reason, Closures.OwesMakeup
                 FROM Closures WHERE Closures.${where} AND Closures.ToDate >= ${since}`),
    query(zcql, `SELECT Attendance.ROWID, Attendance.ClassId, Attendance.SessionDate, Attendance.PlayerId, Attendance.Status
                 FROM Attendance WHERE Attendance.${where} AND Attendance.SessionDate >= ${since}`),
    query(zcql, `SELECT Makeups.ROWID, Makeups.PlayerId, Makeups.FromClassId, Makeups.FromDate, Makeups.Reason,
                        Makeups.ClosureId, Makeups.Status, Makeups.ToClassId, Makeups.ToDate, Makeups.ExpiresOn
                 FROM Makeups WHERE Makeups.${where} AND Makeups.FromDate >= ${creditSince}`),
    query(zcql, `SELECT ${CHARGE_COLS} FROM Charges WHERE Charges.${where} AND Charges.Period >= ${feeSince}`),
    query(zcql, `SELECT ${CHARGE_COLS} FROM Charges WHERE Charges.${where} AND Charges.Status = 'due' AND Charges.Period <= ${F.addMonths(feeSince, -1)}`),
    query(zcql, `SELECT CourtAllocations.ROWID, CourtAllocations.ClubId, CourtAllocations.DayOfWeek, CourtAllocations.FromTime,
                        CourtAllocations.ToTime, CourtAllocations.Courts
                 FROM CourtAllocations WHERE CourtAllocations.${where}`),
    query(zcql, `SELECT CoachHours.ROWID, CoachHours.CoachId, CoachHours.DayOfWeek, CoachHours.FromTime, CoachHours.ToTime
                 FROM CoachHours WHERE CoachHours.${where}`),
    query(zcql, `SELECT Substitutions.ROWID, Substitutions.ClassId, Substitutions.SessionDate, Substitutions.CoachId
                 FROM Substitutions WHERE Substitutions.${where} AND Substitutions.SessionDate >= ${since}`),
    /* a year, to say how many went on to join */
    query(zcql, `SELECT ${TRIAL_COLS} FROM Trials WHERE Trials.${where} AND Trials.SessionDate >= ${S.addDays(today, -365)}`),
    /* as far back as a month's fees can still be made */
    query(zcql, `SELECT ${PAUSE_COLS} FROM Pauses WHERE Pauses.${where} AND Pauses.ToDate >= ${S.addDays(today, -400)}`),
    partsWhere(zcql, academyId, `PartPayments.Period >= ${feeSince}`),
    readPacks(zcql, academyId, academy && academy.rules, today),
    readInvoicing(zcql, academyId, feeSince),
    autoRow(zcql, academyId, `a${num(academyId)}`)
  ]);
  const hoursOf = (rows, fk, id) => rows.filter((h) => sid(h[fk]) === id).map(mapHours)
    .sort((a, b) => a.day - b.day || (a.from < b.from ? -1 : 1));
  const charges = recentCharges.concat(oldDue);
  const parts = !oldDue.length ? recentParts : recentParts.concat(await partsWhere(zcql, academyId,
    `PartPayments.Period >= ${Math.min(...oldDue.map((c) => num(c.Period)))} AND PartPayments.Period <= ${F.addMonths(feeSince, -1)}`));

  const alive = (r) => !r.Status || r.Status === 'active';

  const venuesByCoach = {};
  clubCoaches.forEach((x) => {
    const k = sid(x.CoachId);
    (venuesByCoach[k] = venuesByCoach[k] || []).push(sid(x.ClubId));
  });

  const rosterByClass = {};
  enrols.filter(alive).forEach((e) => {
    const k = sid(e.ClassId);
    const list = rosterByClass[k] = rosterByClass[k] || [], pid = sid(e.PlayerId);
    if (!list.includes(pid)) list.push(pid);
  });

  const winsByReq = {};
  wins.forEach((w) => {
    const k = sid(w.RequestId);
    (winsByReq[k] = winsByReq[k] || []).push({
      day: num(w.DayOfWeek), from: String(w.FromTime).slice(0, 5), to: String(w.ToTime).slice(0, 5)
    });
  });

  return {
    venues: clubs.filter(alive).map((c) => ({ id: sid(c.ROWID), name: c.Name, courts: num(c.Courts),
      hours: hoursOf(courtHours, 'ClubId', sid(c.ROWID)) })),
    coaches: coaches.filter(alive).map((c) => ({
      id: sid(c.ROWID), name: c.Name, certLevel: num(c.CertLevel), venueIds: venuesByCoach[sid(c.ROWID)] || [],
      email: c.Email || '', hours: hoursOf(coachHours, 'CoachId', sid(c.ROWID))
    })),
    players: players.filter(alive).map((p) => ({
      id: sid(p.ROWID), name: p.Name, level: num(p.Level), contact: p.Contact || '', notes: p.Notes || '',
      minor: num(p.Minor) === 1,
      guardianName: p.GuardianName || '', guardianContact: p.GuardianContact || '',
      consent: p.ConsentAt ? { at: p.ConsentAt, by: p.ConsentBy || '', method: p.ConsentMethod || '' } : null,
      monthlyFee: p.MonthlyFee === null || p.MonthlyFee === undefined || p.MonthlyFee === '' ? null : num(p.MonthlyFee),
      taxId: p.TaxId || '', invoiceName: p.InvoiceName || ''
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
        id: sid(r.ROWID), name: r.PlayerName, playerId: r.PlayerId ? sid(r.PlayerId) : null,
        level: num(r.Level), venueId: sid(r.ClubId),
        sessions: num(r.SessionsPerWeek),
        placed: Array.from({ length: placed }, () => 'placed'),
        windows: winsByReq[sid(r.ROWID)] || []
      };
    }),
    today: S.ymd(today),
    /* one that named a class since deleted stays for the coach hours report only */
    closures: closures.filter((c) => !c.ClassId || classes.some((k) => sid(k.ROWID) === sid(c.ClassId))).map(mapClosure),
    attendance: marks.map((a) => ({
      id: sid(a.ROWID), classId: sid(a.ClassId), date: S.ymd(a.SessionDate),
      playerId: sid(a.PlayerId), status: a.Status
    })),
    makeups: credits.map(mapMakeup),
    trials: trials.map(mapTrial),
    pauses: pauses.map(mapPause),
    substitutes: S.liveSubs(subs.map(mapSub),
      classes.filter(alive).map((k) => ({ id: sid(k.ROWID), day: num(k.DayOfWeek), coachId: sid(k.CoachId) })),
      coaches.filter(alive).map((c) => sid(c.ROWID))).map((x) => Object.assign(x, { date: S.ymd(x.date) })),
    charges: charges.map((c) => mapCharge(c, parts)), packs: packs.map(mapPack),
    invoicing: invoicing.app, invoices: invoicing.list,
    autoAt: auto ? num(auto.At) : 0      // when the background job last came by
  };
}
const mapPart = (x) => ({ id: sid(x.ROWID), amount: F.money(x.Amount), method: x.Method || '', paidOn: S.ymd(x.PaidOn) });
function mapCharge(c, parts) {
  return { id: sid(c.ROWID), playerId: sid(c.PlayerId), playerName: c.PlayerName || '', period: F.pstr(c.Period),
           kind: c.Kind === 'other' ? 'other' : 'monthly', description: c.Description || '', amount: F.money(c.Amount),
           status: F.STATUSES.includes(c.Status) ? c.Status : 'due', dueOn: S.ymd(c.DueOn), paidOn: S.ymd(c.PaidOn),
           method: c.Method || '', note: c.Note || '',
           parts: (parts || []).filter((x) => sid(x.ChargeId) === sid(c.ROWID)).map(mapPart).sort((a, b) => (a.paidOn < b.paidOn ? -1 : 1)) };
}
const mapSub = (x) => ({ id: sid(x.ROWID), classId: sid(x.ClassId), date: num(x.SessionDate), coachId: sid(x.CoachId) });
/* A charge as stored now, with its part payments; refuses another academy's. */
async function chargeNow(zcql, academyId, id) {
  const [rows, parts] = await Promise.all([
    query(zcql, `SELECT ${CHARGE_COLS} FROM Charges WHERE Charges.ROWID = ${num(id)} AND Charges.AcademyId = ${num(academyId)}`),
    partsWhere(zcql, academyId, `PartPayments.ChargeId = ${num(id)}`)
  ]);
  if (!rows.length) throw refuse(404, 'gone', 'Not found in this academy');
  return mapCharge(rows[0], parts);
}
function mapClosure(c) {
  return { id: sid(c.ROWID), venueId: c.ClubId ? sid(c.ClubId) : null, classId: c.ClassId ? sid(c.ClassId) : null,
           from: S.ymd(c.FromDate), to: S.ymd(c.ToDate), reason: c.Reason || '', makeup: num(c.OwesMakeup) === 1 };
}
/* outcome: '' still open · 'joined' has had a weekly seat since · 'no' */
function mapTrial(x) {
  return { id: sid(x.ROWID), playerId: x.PlayerId ? sid(x.PlayerId) : null, classId: sid(x.ClassId),
           date: S.ymd(x.SessionDate), outcome: x.Outcome || '' };
}
/* `to` is the last day away; '' while there is no end */
function mapPause(p) {
  return { id: sid(p.ROWID), playerId: sid(p.PlayerId), from: S.ymd(p.FromDate), to: num(p.ToDate) >= S.OPEN_END ? '' : S.ymd(p.ToDate) };
}
/* pauses that touch these days, with integer dates */
async function pausesIn(zcql, academyId, from, to) {
  return (await query(zcql, `SELECT ${PAUSE_COLS} FROM Pauses
    WHERE Pauses.AcademyId = ${num(academyId)} AND Pauses.FromDate <= ${num(to)} AND Pauses.ToDate >= ${num(from)}`))
    .map((p) => ({ id: sid(p.ROWID), playerId: sid(p.PlayerId), from: num(p.FromDate), to: num(p.ToDate) }));
}
function mapMakeup(m) {
  return { id: sid(m.ROWID), playerId: sid(m.PlayerId), fromClassId: m.FromClassId ? sid(m.FromClassId) : null,
           fromDate: S.ymd(m.FromDate), reason: m.Reason, closureId: m.ClosureId ? sid(m.ClosureId) : null,
           status: m.Status === 'booked' ? 'booked' : 'open',
           toClassId: m.ToClassId ? sid(m.ToClassId) : null, toDate: S.ymd(m.ToDate), expires: S.ymd(m.ExpiresOn) };
}

const mapHours = (h) => Object.assign({ day: num(h.DayOfWeek), from: String(h.FromTime).slice(0, 5), to: String(h.ToTime).slice(0, 5) },
  h.Courts === undefined ? {} : { courts: num(h.Courts) });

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
               ConsentAt: c.at, ConsentBy: c.by, ConsentMethod: c.method,
               MonthlyFee: o.monthlyFee === null || o.monthlyFee === undefined || o.monthlyFee === '' || !(Number(o.monthlyFee) >= 0)
                 ? null : F.money(o.monthlyFee),
               TaxId: I.cleanTaxId(o.taxId) || '', InvoiceName: String(o.invoiceName || '').trim().slice(0, 200) };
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
      return { AcademyId: academyId, PlayerName: o.name, PlayerId: o.playerId || null, Level: num(o.level), ClubId: o.venueId,
               SessionsPerWeek: num(o.sessions), PlacedCount: placed,
               Status: placed >= num(o.sessions) ? 'placed' : 'waiting' };
    }
    default:
      throw new Error(`Unknown collection: ${collection}`);
  }
}

/* A refusal with a reason: the handler answers `status` and `code`, which the
   planner turns into a sentence in the person's language. */
function refuse(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

/* What the Data Store cannot check for us: every record needs its essentials,
   and may only point at rows of this academy that still exist. */
const REFS = { venueId: ['Clubs', 'club'], coachId: ['Coaches', 'coach'], playerId: ['Players', 'player'] };
async function assertRefs(zcql, academyId, refs) {
  await Promise.all(refs.map(async ([kind, id]) => {
    const [table, word] = REFS[kind];
    const rows = !/^\d+$/.test(String(id || '')) ? [] : await query(zcql,
      `SELECT ${table}.ROWID, ${table}.Status FROM ${table}
       WHERE ${table}.ROWID = ${sid(id)} AND ${table}.AcademyId = ${num(academyId)}`);
    if (!rows.length || (rows[0].Status && rows[0].Status !== 'active')) {
      throw refuse(400, 'bad-reference', `That ${word} is not in this academy.`);
    }
  }));
}
const isNumber = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
function assertComplete(collection, o) {
  const bad = (why) => { throw refuse(400, 'bad-record', why); };
  if (collection !== 'classes' && !String(o.name || '').trim()) bad('A name is required.');
  if (['players', 'classes', 'requests'].includes(collection) && !isNumber(o.level)) bad('The level must be a number.');
  if (collection === 'players' && I.cleanTaxId(o.taxId) === null) throw refuse(400, 'bad-taxid', 'Check the tax number.');
  if (collection === 'classes') {
    if (!isNumber(o.day) || ![0, 1, 2, 3, 4, 5, 6].includes(Number(o.day))) bad('Pick a day of the week.');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(o.start || ''))) bad('Check the start time.');
    if (!(Number(o.duration) > 0)) bad('Check the length.');
  }
}

/* A row is only ever touched after proving it belongs to the caller's academy.
   Without this, a guessed ROWID would be enough to edit another tenant. */
async function assertOwned(zcql, table, rowId, academyId) {
  const rows = await query(zcql,
    `SELECT ${table}.ROWID FROM ${table} WHERE ${table}.ROWID = ${num(rowId)} AND ${table}.AcademyId = ${num(academyId)}`);
  if (!rows.length) throw refuse(404, 'gone', 'Not found in this academy');
}

/* A class as stored now, whole, for merging a save into it. */
async function storedClass(zcql, academyId, id) {
  const [rows, roster] = await Promise.all([
    query(zcql, `SELECT Classes.ROWID, Classes.ClubId, Classes.CoachId, Classes.FieldNumber, Classes.DayOfWeek,
                        Classes.StartTime, Classes.DurationMinutes, Classes.Level, Classes.Capacity
                 FROM Classes WHERE Classes.ROWID = ${num(id)} AND Classes.AcademyId = ${num(academyId)}`),
    enrollments(zcql, academyId, id)
  ]);
  if (!rows.length) throw refuse(404, 'gone', 'Not found in this academy');
  const k = rows[0], opt = (v) => (v === null || v === undefined || v === '' ? null : num(v));
  return { venueId: sid(k.ClubId), coachId: sid(k.CoachId), field: opt(k.FieldNumber), day: num(k.DayOfWeek),
           start: String(k.StartTime).slice(0, 5), duration: num(k.DurationMinutes), level: num(k.Level),
           capacity: opt(k.Capacity), playerIds: roster.map((e) => e.playerId) };
}

/* `base` is the class as the person saving it had it on screen: see
   S.mergeClass. Returns what was actually stored, and whether somebody else
   had changed the class in the meantime. */
async function saveRecord(app, zcql, academyId, academy, collection, record, base) {
  const table = TABLES[collection];
  if (!table) throw new Error(`Unknown collection: ${collection}`);
  const ds = app.datastore().table(table);
  const isNew = !record.id || !/^\d+$/.test(String(record.id));

  if (isNew && collection === 'venues') {
    const existing = await query(zcql,
      `SELECT Clubs.ROWID FROM Clubs WHERE Clubs.AcademyId = ${num(academyId)} AND Clubs.Status = 'active'`);
    if (existing.length >= academy.maxClubs) {
      throw refuse(409, 'LIMIT', `This academy's plan includes ${academy.maxClubs} club(s).`);
    }
  }

  let added = [], removed = [], others = false, stored = null;
  if (collection === 'classes') {
    stored = isNew ? { playerIds: [] } : await storedClass(zcql, academyId, record.id);
    const m = S.mergeClass(stored, record, isNew ? null : base);
    record = Object.assign({}, record, m.record);
    added = m.added; removed = m.removed; others = m.others;
    assertComplete(collection, record);
    /* only a save that adds someone can be refused for lack of seats: an
       overfull class must still be possible to edit and to empty */
    if (added.length && record.playerIds.length > capacityOf(record, academy)) {
      throw refuse(409, 'class-full', 'Class is full.');
    }
    const refs = added.map((p) => ['playerId', p]);
    ['venueId', 'coachId'].forEach((f) => { if (sid(record[f]) !== stored[f]) refs.push([f, record[f]]); });
    await assertRefs(zcql, academyId, refs);
    if (!isNew && CLASS_FACTS.some((f) => fact(record[f]) !== fact(stored[f]))) await keepVersion(app, zcql, academyId, academy, record.id, stored);
  } else {
    assertComplete(collection, record);
    if (!isNew) await assertOwned(zcql, table, record.id, academyId);
    if (HOURS[collection] && record.hours !== undefined) {
      const hours = S.checkHours(record.hours, collection === 'venues' ? num(record.courts) : undefined);
      if (!hours) throw refuse(400, 'bad-hours', 'Check the hours.');
      record = Object.assign({}, record, { hours });
    }
    if (collection === 'coaches') await assertRefs(zcql, academyId, Array.from(new Set((record.venueIds || []).map(sid))).map((v) => ['venueId', v]));
    if (collection === 'requests') {
      await assertRefs(zcql, academyId, [['venueId', record.venueId]]);
      /* who the request is about; a player deleted since is simply unlinked */
      const known = record.playerId && await assertRefs(zcql, academyId, [['playerId', record.playerId]]).then(() => true, (e) => {
        if (e.code === 'bad-reference') return false;
        throw e;
      });
      record = Object.assign({}, record, { playerId: known ? sid(record.playerId) : null });
    }
  }

  const row = toRow(collection, record, academyId);
  let id;
  if (isNew) {
    const created = await ds.insertRow(row);
    id = sid(created && (created.ROWID || created.rowid));
  } else {
    await ds.updateRow(Object.assign({ ROWID: record.id }, row));
    id = sid(record.id);
  }

  if (collection === 'classes') {
    await syncEnrollments(app, zcql, academyId, academy, id, stored, added, removed, capacityOf(record, academy));
    if (added.length) await trialsJoined(app, zcql, academyId, added, S.todayIn(academy.timezone)).catch((e) => console.error('trial outcome failed:', e && e.message));
  }
  if (collection === 'coaches') await syncClubCoaches(app, zcql, academyId, id, record.venueIds || []);
  if (HOURS[collection] && record.hours !== undefined) await syncHours(app, zcql, academyId, HOURS[collection], id, record.hours);
  if (collection === 'requests') await syncWindows(app, zcql, academyId, id, record.windows || []);
  return { id, record, others };
}

/* A class says only how it is now. Before its coach, club, day, time, length or
   seats change, or it goes, how it was until then is written to ClassHistory, so a
   month already given is not rewritten. It goes in before the change: if the
   change then fails, the two say the same thing. Returns the first date the
   change counts for. */
const CLASS_FACTS = ['coachId', 'venueId', 'day', 'start', 'duration', 'capacity'];
const fact = (v) => (v === null || v === undefined ? '' : String(v));
async function keepVersion(app, zcql, academyId, academy, id, k) {
  const from = S.changeFrom(k, S.todayIn(academy.timezone), S.minutesIn(academy.timezone)), to = S.addDays(from, -1);
  const [past, row, coach] = await Promise.all([
    query(zcql, `SELECT ClassHistory.ROWID, ClassHistory.ToDate FROM ClassHistory
                 WHERE ClassHistory.ClassId = ${num(id)} AND ClassHistory.AcademyId = ${num(academyId)}`),
    query(zcql, `SELECT Classes.ROWID, Classes.CREATEDTIME FROM Classes WHERE Classes.ROWID = ${num(id)} AND Classes.AcademyId = ${num(academyId)}`),
    query(zcql, `SELECT Coaches.ROWID, Coaches.Name FROM Coaches WHERE Coaches.ROWID = ${num(k.coachId)} AND Coaches.AcademyId = ${num(academyId)}`)
  ]);
  const since = versionFrom(k, past.map((x) => num(x.ToDate)), row[0] && row[0].CREATEDTIME);
  if (since <= to) {
    await app.datastore().table('ClassHistory').insertRow({ AcademyId: academyId, ClassId: String(id), ClubId: k.venueId, CoachId: k.coachId,
      CoachName: coach.length ? coach[0].Name : '', DayOfWeek: k.day, StartTime: k.start, DurationMinutes: k.duration, Capacity: capacityOf(k, academy),
      FromDate: since, ToDate: to });
  }
  return from;
}
/* since when a class is as it is: the day after its last change, or its creation */
function versionFrom(k, changes, created) {
  if (changes.length) return S.addDays(Math.max(...changes), 1);
  const at = String(created || ''), day = S.dint(at.slice(0, 10));
  return day ? S.firstDate(k, day, num(at.slice(11, 13)) * 60 + num(at.slice(14, 16))) : 0;
}

/* Someone who tried a class and now has a weekly seat has joined. */
async function trialsJoined(app, zcql, academyId, playerIds, today) {
  const rows = await query(zcql, `SELECT ${TRIAL_COLS} FROM Trials
    WHERE Trials.AcademyId = ${num(academyId)} AND Trials.SessionDate >= ${S.addDays(today, -365)}`);
  for (const x of rows.filter((t) => t.PlayerId && playerIds.includes(sid(t.PlayerId)) && t.Outcome !== 'joined')) {
    await app.datastore().table('Trials').updateRow({ ROWID: sid(x.ROWID), Outcome: 'joined' });
  }
}

/* The live seats of one class, in an order every request agrees on. */
/* Likewise a weekly seat: the row goes when the player leaves the class, so how
   long they had it is written to SeatHistory first. `seats` are rows of
   enrollments(). Read by the monthly summary. */
async function keepSeats(app, zcql, academyId, academy, classId, k, seats) {
  if (!seats.length) return;
  await seatsSince(app, zcql, academyId, S.todayIn(academy.timezone));
  const to = S.addDays(S.changeFrom(k, S.todayIn(academy.timezone), S.minutesIn(academy.timezone)), -1);
  await insertMany(app, 'SeatHistory', seats.map((x) => ({ AcademyId: academyId, PlayerId: x.playerId, ClassId: String(classId),
    FromDate: versionFrom(k, [], x.created), ToDate: to })).filter((x) => x.FromDate <= x.ToDate));
}
/* The first day seats were kept for an academy: before it nobody can say who
   left. One row with no player and no end says so, made the first time it is
   asked for. */
async function seatsSince(app, zcql, academyId, today) {
  const rows = await query(zcql, `SELECT SeatHistory.ROWID, SeatHistory.FromDate FROM SeatHistory
    WHERE SeatHistory.AcademyId = ${num(academyId)} AND SeatHistory.ToDate >= ${S.OPEN_END}`);
  if (rows.length) return Math.min(...rows.map((x) => num(x.FromDate)));
  await app.datastore().table('SeatHistory').insertRow({ AcademyId: academyId, PlayerId: 0, ClassId: 0, FromDate: today, ToDate: S.OPEN_END });
  return today;
}
async function enrollments(zcql, academyId, classId) {
  const rows = await query(zcql,
    `SELECT ClassEnrollments.ROWID, ClassEnrollments.PlayerId, ClassEnrollments.Status, ClassEnrollments.CREATEDTIME
     FROM ClassEnrollments WHERE ClassEnrollments.ClassId = ${num(classId)}
       AND ClassEnrollments.AcademyId = ${num(academyId)}`);
  return rows.filter((r) => !r.Status || r.Status === 'active')
    .map((r) => ({ id: sid(r.ROWID), playerId: sid(r.PlayerId), created: r.CREATEDTIME }))
    .sort((a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1));
}
/* Deleting rows another request may be deleting at the same moment. */
async function dropRows(app, table, ids) {
  for (const id of ids) {
    await app.datastore().table(table).deleteRow(id)
      .catch((e) => console.error('row already gone from', table, '-', e && e.message));
  }
}

/* The Data Store cannot promise "one live seat per player, never more seats
   than the class has", so it is checked again after writing. Two requests at
   the same moment both see the result: a doubled seat is reduced to one,
   and whoever took the class past its size gives their seat back. */
async function syncEnrollments(app, zcql, academyId, academy, classId, stored, added, removed, capacity) {
  const ds = app.datastore().table('ClassEnrollments');
  const before = await enrollments(zcql, academyId, classId);
  /* only who this save took out: anyone else a colleague may have just added */
  const have = before.map((r) => r.playerId);
  const gone = before.filter((r) => removed.includes(r.playerId));
  await keepSeats(app, zcql, academyId, academy, classId, stored, gone);
  await dropRows(app, 'ClassEnrollments', gone.map((r) => r.id));
  const add = added.filter((p) => !have.includes(p));
  if (!add.length) return;
  await ds.insertRows(add.map((pid) => ({ AcademyId: academyId, ClassId: classId, PlayerId: pid, Status: 'active' })));

  const after = await enrollments(zcql, academyId, classId);
  const first = after.filter((r, i) => after.findIndex((x) => x.playerId === r.playerId) === i);
  await dropRows(app, 'ClassEnrollments', after.filter((r) => !first.includes(r)).map((r) => r.id));
  if (first.length > capacity) {
    await dropRows(app, 'ClassEnrollments', after.filter((r) => add.includes(r.playerId)).map((r) => r.id));
    await bumpRevision(app, academyId);
    throw refuse(409, 'class-full', 'Class is full.');
  }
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

/* When the academy has a club's courts, and when a coach works. No rows means
   all week. The new lines go in before the old ones go out, so a failure half
   way never reads as "all week". */
const HOURS = { venues: ['CourtAllocations', 'ClubId'], coaches: ['CoachHours', 'CoachId'] };
async function syncHours(app, zcql, academyId, [table, fk], id, hours) {
  const rows = await query(zcql,
    `SELECT ${table}.ROWID, ${table}.DayOfWeek, ${table}.FromTime, ${table}.ToTime${table === 'CourtAllocations' ? `, ${table}.Courts` : ''}
     FROM ${table} WHERE ${table}.${fk} = ${num(id)} AND ${table}.AcademyId = ${num(academyId)}`);
  const key = (h) => [h.day, h.from, h.to, h.courts || ''].join();
  if (rows.map(mapHours).map(key).sort().join('|') === hours.map(key).sort().join('|')) return;
  const ds = app.datastore().table(table), old = rows.map((r) => sid(r.ROWID));
  if (hours.length) {
    await ds.insertRows(hours.map((h) => Object.assign({ AcademyId: academyId, [fk]: id, DayOfWeek: h.day, FromTime: h.from, ToTime: h.to },
      h.courts ? { Courts: h.courts } : {})));
  }
  if (old.length) await ds.deleteRows(old).catch(() => dropRows(app, table, old));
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

/* The academy cancelled the session a make-up was booked into: it is owed
   again, with time to use it. */
async function oweAgain(app, m, today, rules) {
  await app.datastore().table('Makeups').updateRow({ ROWID: sid(m.ROWID), Status: 'open', ToClassId: null, ToDate: null,
    ExpiresOn: S.renewExpiry(m.ExpiresOn, m.ToDate, today, rules) });
}

async function deleteRecord(app, zcql, academyId, academy, collection, id) {
  const table = TABLES[collection];
  if (!table) throw new Error(`Unknown collection: ${collection}`);
  await assertOwned(zcql, table, id, academyId);

  /* what was already given stays on record for the coach hours report, until
     cleanOld: only substitutes and cancellations still to come are dropped */
  const was = collection === 'classes' ? await storedClass(zcql, academyId, id) : null;
  const from = was ? await keepVersion(app, zcql, academyId, academy, id, was) : S.todayIn(academy.timezone);
  if (was) await keepSeats(app, zcql, academyId, academy, id, was, await enrollments(zcql, academyId, id));
  const children = { classes: [['ClassEnrollments', 'ClassId'], ['Substitutions', 'ClassId', 'SessionDate']],
                     venues: [HOURS.venues],
                     coaches: [['ClubCoaches', 'CoachId'], ['Substitutions', 'CoachId', 'SessionDate'], HOURS.coaches],
                     requests: [['RequestWindows', 'RequestId']] }[collection] || [];
  for (const [childTable, fk, dated] of children) {
    const rows = await query(zcql,
      `SELECT ${childTable}.ROWID FROM ${childTable}
       WHERE ${childTable}.${fk} = ${num(id)} AND ${childTable}.AcademyId = ${num(academyId)}${dated ? ` AND ${childTable}.${dated} >= ${from}` : ''}`);
    if (rows.length) await app.datastore().table(childTable).deleteRows(rows.map((r) => sid(r.ROWID)));
  }
  if (collection === 'players') {
    /* the monthly summary still counts that somebody left, under a number
       that says nothing about who */
    const seats = await query(zcql, `SELECT ClassEnrollments.ROWID, ClassEnrollments.ClassId FROM ClassEnrollments
      WHERE ClassEnrollments.PlayerId = ${num(id)} AND ClassEnrollments.AcademyId = ${num(academyId)}`);
    for (const classId of new Set(seats.map((x) => sid(x.ClassId)))) {
      const k = await storedClass(zcql, academyId, classId).catch(() => null);
      if (k) await keepSeats(app, zcql, academyId, academy, classId, k, (await enrollments(zcql, academyId, classId)).filter((x) => x.playerId === sid(id)));
    }
    const nobody = -Math.floor(1 + Math.random() * 9e15);
    for (const x of await query(zcql, `SELECT SeatHistory.ROWID FROM SeatHistory
      WHERE SeatHistory.PlayerId = ${num(id)} AND SeatHistory.AcademyId = ${num(academyId)}`)) {
      await app.datastore().table('SeatHistory').updateRow({ ROWID: sid(x.ROWID), PlayerId: nobody });
    }
    /* a removed player leaves nothing behind: seats, marks and make-ups */
    for (const [t, col] of [['ClassEnrollments', 'PlayerId'], ['Attendance', 'PlayerId'], ['Makeups', 'PlayerId'], ['PlayerNotes', 'PlayerId'], ['Pauses', 'PlayerId'], ['Packs', 'PlayerId']]) {
      const rows = await query(zcql,
        `SELECT ${t}.ROWID FROM ${t} WHERE ${t}.${col} = ${num(id)} AND ${t}.AcademyId = ${num(academyId)}`);
      if (rows.length) await app.datastore().table(t).deleteRows(rows.map((r) => sid(r.ROWID)));
    }
  }
  if (collection === 'players') {
    /* a trial still to come goes; one that happened stays as a number only */
    const today = S.todayIn(academy.timezone);
    const tried = await query(zcql, `SELECT ${TRIAL_COLS} FROM Trials WHERE Trials.PlayerId = ${num(id)} AND Trials.AcademyId = ${num(academyId)}`);
    await dropRows(app, 'Trials', tried.filter((x) => num(x.SessionDate) >= today).map((x) => sid(x.ROWID)));
    for (const x of tried.filter((t) => num(t.SessionDate) < today)) {
      await app.datastore().table('Trials').updateRow({ ROWID: sid(x.ROWID), PlayerId: null, Outcome: x.Outcome === 'joined' ? 'joined' : 'no' });
    }
  }
  if (collection === 'classes') {
    /* make-ups still to happen in a class that no longer exists are owed again
       (one already used stays used), and closures of only this class still
       to come have nothing left to close */
    const today = S.todayIn(academy.timezone);
    const booked = await query(zcql,
      `SELECT Makeups.ROWID, Makeups.ToDate, Makeups.ExpiresOn FROM Makeups
       WHERE Makeups.ToClassId = ${num(id)} AND Makeups.AcademyId = ${num(academyId)}`);
    for (const m of booked.filter((x) => num(x.ToDate) >= today)) await oweAgain(app, m, today, academy.rules);
    const closed = await query(zcql,
      `SELECT Closures.ROWID FROM Closures WHERE Closures.ClassId = ${num(id)} AND Closures.AcademyId = ${num(academyId)} AND Closures.ToDate >= ${from}`);
    if (closed.length) await app.datastore().table('Closures').deleteRows(closed.map((r) => sid(r.ROWID)));
  }
  await app.datastore().table(table).deleteRow(String(id));
}

/* ─────────── deleting for good ─────────── */

/* Deletes every row of a table that matches, a page at a time, until none is
   left or time runs out. Returns {count, done}. */
const DELETE_BATCH = 100;
async function deleteWhere(app, zcql, table, where, until) {
  let count = 0, last = null;
  for (;;) {
    if (Date.now() > until) return { count, done: false };
    const rows = unwrap(await zcql.executeZCQLQuery(`SELECT ${table}.ROWID FROM ${table} WHERE ${where} LIMIT 0, 300`));
    if (!rows.length) return { count, done: true };
    const ids = rows.map((r) => sid(r.ROWID));
    if (ids[0] === last) throw new Error(`Rows of ${table} could not be deleted`);
    last = ids[0];
    for (let i = 0; i < ids.length; i += DELETE_BATCH) {
      const some = ids.slice(i, i + DELETE_BATCH);
      /* a batch fails whole if one row has just gone; then one at a time */
      await app.datastore().table(table).deleteRows(some).catch(() => dropRows(app, table, some));
      count += some.length;
    }
  }
}

/* Everything that belongs to an academy. A new table with an AcademyId goes
   here too, or deleting an academy leaves its rows behind. Its people go
   first, so nobody keeps writing into it; the academy itself goes last, so a
   deletion that ran out of time can simply be asked for again. */
const ACADEMY_TABLES = ['AcademyUsers', 'PlayerNotes', 'Attendance', 'Makeups', 'Closures', 'Charges', 'PartPayments', 'CoachRates', 'CoachPayments', 'Packs', 'Invoices', 'InvoiceLocks', 'InvoiceApps', 'AutoRuns',
  'ClassEnrollments', 'RequestWindows', 'Requests', 'Classes', 'ClubCoaches', 'CourtAllocations', 'CoachHours', 'Substitutions', 'ClassHistory', 'SeatHistory', 'Trials', 'Pauses',
  'Players', 'Coaches', 'Clubs', 'Feedback', 'AuditLog'];

/* The planner's check starts the seat history of an academy, once per running
   copy of the function. */
const SEATS_KEPT = {};
async function startSeats(app, zcql, academy) {
  if (SEATS_KEPT[academy.id]) return;
  SEATS_KEPT[academy.id] = true;
  await seatsSince(app, zcql, academy.id, S.todayIn(academy.timezone)).catch((e) => { delete SEATS_KEPT[academy.id]; throw e; });
}

/* Old history goes after the academy's keepMonths, once a day: the background
   job does it, or the planner's 30-second check if that comes first, a few
   seconds at a time (AutoRuns says which day was the last). Players, levels, notes and payments are
   not history in this sense and stay until someone deletes them. */
const CLEANED = {};
async function cleanOld(app, zcql, academy, budgetMs) {
  const today = S.todayIn(academy.timezone);
  if (CLEANED[academy.id] === today) return;
  CLEANED[academy.id] = today;
  const cut = S.keepCutoff(academy.rules, today);
  if (!cut) return;
  const state = await stateRow(app, zcql, academy.id);
  if (num(state.Day) === today) return;
  const until = Date.now() + budgetMs, mine = (t) => `${t}.AcademyId = ${num(academy.id)}`;
  const found = [];
  /* what is left of a pack is counted from the marks: they stay while it runs */
  const held = [...new Set((await query(zcql, `SELECT ${PACK_COLS} FROM Packs WHERE ${mine('Packs')} AND Packs.EndedOn = 0 AND Packs.FromDate <= ${cut} AND Packs.ToDate >= ${today}`)).map((k) => num(k.PlayerId)))];
  for (const [table, what, where] of [
    ['Attendance', 'attendance mark(s)', `Attendance.SessionDate <= ${cut}${held.length ? ` AND Attendance.PlayerId NOT IN (${held.slice(0, 200).join(', ')})` : ''}`],
    ['Makeups', 'make-up(s)', `Makeups.FromDate <= ${cut} AND Makeups.ExpiresOn <= ${cut}`],
    ['Substitutions', 'substitute(s)', `Substitutions.SessionDate <= ${cut}`],
    ['Trials', 'trial class(es)', `Trials.SessionDate <= ${cut}`],
    ['Pauses', 'pause(s)', `Pauses.ToDate <= ${cut}`],
    ['SeatHistory', 'past seat(s)', `SeatHistory.ToDate <= ${cut}`],
    ['ClassHistory', 'earlier version(s) of classes', `ClassHistory.ToDate <= ${cut}`],
    ['Closures', 'closed day(s)', `Closures.ToDate <= ${cut}`],
    ['AuditLog', 'log line(s)', `AuditLog.CREATEDTIME <= '${S.ymd(cut)} 23:59:59'`]]) {
    const r = await deleteWhere(app, zcql, table, `${mine(table)} AND ${where}`, until);
    if (r.count) found.push(`${r.count} ${what}`);
    if (!r.done) { delete CLEANED[academy.id]; break; }     // the next check carries on
  }
  if (CLEANED[academy.id]) await app.datastore().table('AutoRuns').updateRow({ ROWID: sid(state.ROWID), Day: today });
  if (found.length) {
    await audit(app, AUTO, academy.id, 'cleanup', 'history', null,
      `up to ${S.ymd(cut)} · ${found.join(', ')}`);
  }
}

/* ─────────── operator surface ─────────── */

/* Opening the planner: the caller's academy and, for someone in more than one,
   the list to switch between. One that is suspended or gone is left out, and
   never the one opened while another is available. */
async function openAcademy(zcql, me) {
  if (me.actingAs || me.memberships.length < 2) {
    return { academy: me.academyId ? await loadAcademy(zcql, me.academyId) : null, academies: [] };
  }
  const all = await Promise.all(me.memberships.map((m) => loadAcademy(zcql, m.academyId)));
  const open = all.filter((a) => a && a.plan !== 'SUSPENDED');
  const academy = open.find((a) => sid(a.id) === me.academyId) || open[0] || all.find(Boolean) || null;
  if (academy) {
    me.academyId = sid(academy.id);
    me.role = me.memberships.find((m) => m.academyId === me.academyId).role;
  }
  return { academy, academies: open.length > 1 ? open.map((a) => ({ id: sid(a.id), name: a.name })) : [] };
}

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
  return Object.assign({}, p, { contact: '', notes: '', guardianName: '', guardianContact: '', monthlyFee: null, taxId: '', invoiceName: '',
    consent: p.consent ? { at: p.consent.at, by: '', method: '' } : null });
}
function viewFor(me, data) {
  if (me.actingAs || WRITER_ROLES.includes(me.role)) return Object.assign({ coachId: null }, data);
  if (me.role !== 'coach') return Object.assign({}, data, { coachId: null,
    players: data.players.map(stripContacts), coaches: data.coaches.map((c) => Object.assign({}, c, { email: '', hours: [] })), charges: [], packs: [], invoicing: null, invoices: [], autoAt: 0 });
  const mine = data.coaches.find((c) => c.email && c.email === me.email);
  if (!mine) {
    return { venues: [], coaches: [], players: [], classes: [], requests: [], coachId: null, coachUnlinked: true,
             today: data.today, closures: [], attendance: [], makeups: [], trials: [], pauses: [], substitutes: [], charges: [], packs: [], invoicing: null, invoices: [] };
  }
  /* their own classes, and the ones they stand in for: those come marked
     `cover`, for the dates in `substitutes` only, until SUB_DAYS after */
  const own = data.classes.filter((k) => k.coachId === mine.id), ownIds = new Set(own.map((k) => k.id));
  const seenFrom = S.ymd(S.addDays(S.dint(data.today), -SUB_DAYS));
  const covers = (data.substitutes || []).filter((x) => x.coachId === mine.id && x.date >= seenFrom);
  const classes = own.concat(data.classes.filter((k) => !ownIds.has(k.id) && covers.some((x) => x.classId === k.id))
    .map((k) => Object.assign({}, k, { cover: true })));
  const classIds = new Set(classes.map((k) => k.id));
  const sees = (classId, date) => ownIds.has(classId) || covers.some((x) => x.classId === classId && x.date === date);
  const substitutes = (data.substitutes || []).filter((x) => ownIds.has(x.classId) || covers.includes(x));
  /* the names, and only the names, of the other coaches in those sessions */
  const others = new Set(substitutes.map((x) => x.coachId).concat(classes.map((k) => k.coachId)));
  others.delete(mine.id);
  const playerIds = new Set(); classes.forEach((k) => (k.playerIds || []).forEach((id) => playerIds.add(id)));
  /* only the make-ups that land in this coach's sessions; those players are at
     their court that day, so the coach sees who they are */
  const makeups = (data.makeups || []).filter((m) => m.status === 'booked' && sees(m.toClassId, m.toDate));
  makeups.forEach((m) => playerIds.add(m.playerId));
  /* someone trying a class out: their coach sees them for that session, and
     for as long after it as a substitute would */
  const trials = (data.trials || []).filter((x) => x.playerId && x.date >= seenFrom && sees(x.classId, x.date));
  trials.forEach((x) => playerIds.add(x.playerId));
  /* who is away from their own classes, or from a session they stand in for */
  const pauses = (data.pauses || []).filter((x) => own.some((k) => (k.playerIds || []).includes(x.playerId)) ||
    covers.some((c) => x.from <= c.date && (!x.to || x.to >= c.date) &&
      classes.some((k) => k.id === c.classId && (k.playerIds || []).includes(x.playerId))));
  const venueIds = new Set(classes.map((k) => k.venueId).concat(mine.venueIds || []));
  return {
    coachId: mine.id,
    venues: data.venues.filter((v) => venueIds.has(v.id)),
    coaches: [mine].concat(data.coaches.filter((c) => others.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, certLevel: c.certLevel, venueIds: [], email: '', hours: [] }))),
    players: data.players.filter((x) => playerIds.has(x.id)).map((x) => Object.assign({}, x, { monthlyFee: null, taxId: '', invoiceName: '',
      /* met for one day only: who they are and how to reach them, no notes */
      notes: own.some((k) => (k.playerIds || []).includes(x.id)) ? x.notes : '',
      consent: x.consent ? { at: x.consent.at, by: '', method: x.consent.method } : null })),
    classes,
    requests: [],
    today: data.today,
    closures: (data.closures || []).filter((c) => !c.classId || classIds.has(c.classId)),
    attendance: (data.attendance || []).filter((a) => sees(a.classId, a.date)),
    makeups,
    trials,
    pauses,
    substitutes,
    charges: [], packs: [], invoicing: null, invoices: []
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
  const hours = (r.hours || []).map((h) => `${DAY_NAMES[h.day]} ${h.from}–${h.to}${h.courts ? ` ×${h.courts}` : ''}`).join(', ');
  if (collection === 'venues') return `${r.name || ''} · ${num(r.courts)} court(s)` + (hours && ` · ${hours}`);
  if (collection === 'coaches') return `${r.name || ''} · L${num(r.certLevel)}` + (hours && ` · ${hours}`);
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

/* ─────────── dated sessions ───────────
   Attendance, cancelled sessions (closures) and make-up classes. The rules —
   which absences earn a make-up and for how long — are academy settings, read
   through sessions.js; nothing about them is hard-coded here. */

/* One class of this academy, with its roster, or null. */
async function loadClass(zcql, academyId, classId) {
  if (!/^\d+$/.test(String(classId || ''))) return null;
  const [rows, roster] = await Promise.all([
    query(zcql, `SELECT Classes.ROWID, Classes.ClubId, Classes.CoachId, Classes.DayOfWeek, Classes.StartTime,
                        Classes.DurationMinutes, Classes.Level, Classes.Capacity, Classes.Status
                 FROM Classes WHERE Classes.ROWID = ${num(classId)} AND Classes.AcademyId = ${num(academyId)}`),
    query(zcql, `SELECT ClassEnrollments.PlayerId, ClassEnrollments.Status FROM ClassEnrollments
                 WHERE ClassEnrollments.ClassId = ${num(classId)} AND ClassEnrollments.AcademyId = ${num(academyId)}`)
  ]);
  if (!rows.length || (rows[0].Status && rows[0].Status !== 'active')) return null;
  const k = rows[0];
  return { id: sid(k.ROWID), venueId: sid(k.ClubId), coachId: sid(k.CoachId), day: num(k.DayOfWeek),
           start: String(k.StartTime).slice(0, 5), level: num(k.Level),
           capacity: k.Capacity === null || k.Capacity === undefined || k.Capacity === '' ? null : num(k.Capacity),
           playerIds: Array.from(new Set(roster.filter((e) => !e.Status || e.Status === 'active').map((e) => sid(e.PlayerId)))) };
}
async function allClasses(zcql, academyId) {
  const [rows, roster] = await Promise.all([
    query(zcql, `SELECT Classes.ROWID, Classes.ClubId, Classes.DayOfWeek, Classes.Status FROM Classes
                 WHERE Classes.AcademyId = ${num(academyId)}`),
    query(zcql, `SELECT ClassEnrollments.ClassId, ClassEnrollments.PlayerId, ClassEnrollments.Status FROM ClassEnrollments
                 WHERE ClassEnrollments.AcademyId = ${num(academyId)}`)
  ]);
  const by = {};
  roster.filter((e) => !e.Status || e.Status === 'active')
    .forEach((e) => { (by[sid(e.ClassId)] = by[sid(e.ClassId)] || []).push(sid(e.PlayerId)); });
  return rows.filter((k) => !k.Status || k.Status === 'active')
    .map((k) => ({ id: sid(k.ROWID), venueId: sid(k.ClubId), day: num(k.DayOfWeek), playerIds: by[sid(k.ROWID)] || [] }));
}
/* Every session of a stretch of days, given and cancelled, from the classes as
   they were at the time, with the marks taken in them. */
/* What coaches are paid: rates per hour, and what was paid for a month. */
async function coachPay(zcql, academyId, period) {
  const own = (t) => `${t}.AcademyId = ${num(academyId)}`;
  const [rates, paid] = await Promise.all([
    query(zcql, `SELECT CoachRates.ROWID, CoachRates.CoachId, CoachRates.FromPeriod, CoachRates.Rate FROM CoachRates WHERE ${own('CoachRates')}`),
    query(zcql, `SELECT CoachPayments.ROWID, CoachPayments.CoachId, CoachPayments.CoachName, CoachPayments.Amount, CoachPayments.Method, CoachPayments.PaidOn
                 FROM CoachPayments WHERE ${own('CoachPayments')} AND CoachPayments.Period = ${num(period)}`)
  ]);
  return { rates: rates.map((x) => ({ id: sid(x.ROWID), coachId: sid(x.CoachId), from: num(x.FromPeriod), rate: num(x.Rate) })),
           paid: paid.map((x) => Object.assign(mapPart(x), { coachId: sid(x.CoachId), coach: x.CoachName || '' })) };
}
/* The name of a coach of this academy, one since deleted included. */
async function coachNamed(zcql, academyId, id) {
  const now = await query(zcql, `SELECT Coaches.ROWID, Coaches.Name FROM Coaches WHERE Coaches.ROWID = ${num(id)} AND Coaches.AcademyId = ${num(academyId)}`);
  if (now.length) return now[0].Name;
  const was = await query(zcql, `SELECT ClassHistory.ROWID, ClassHistory.CoachName FROM ClassHistory WHERE ClassHistory.CoachId = ${num(id)} AND ClassHistory.AcademyId = ${num(academyId)}`);
  if (!was.length) throw refuse(404, 'gone', 'Coach not found');
  return was[0].CoachName || '';
}
async function givenBetween(zcql, academyId, academy, from, to) {
  const today = S.todayIn(academy.timezone), own = (t) => `${t}.AcademyId = ${num(academyId)}`;
  const [coaches, classes, history, closures, subs, marks] = await Promise.all([
    query(zcql, `SELECT Coaches.ROWID, Coaches.Name FROM Coaches WHERE ${own('Coaches')}`),
    query(zcql, `SELECT Classes.ROWID, Classes.ClubId, Classes.CoachId, Classes.DayOfWeek, Classes.StartTime, Classes.DurationMinutes,
                        Classes.Capacity, Classes.Status, Classes.CREATEDTIME FROM Classes WHERE ${own('Classes')}`),
    query(zcql, `SELECT ClassHistory.ROWID, ClassHistory.ClassId, ClassHistory.ClubId, ClassHistory.CoachId, ClassHistory.CoachName,
                        ClassHistory.DayOfWeek, ClassHistory.StartTime, ClassHistory.DurationMinutes, ClassHistory.Capacity,
                        ClassHistory.FromDate, ClassHistory.ToDate
                 FROM ClassHistory WHERE ${own('ClassHistory')} AND ClassHistory.ToDate >= ${from}`),
    closuresOn(zcql, academyId, from),
    query(zcql, `SELECT Substitutions.ROWID, Substitutions.ClassId, Substitutions.SessionDate, Substitutions.CoachId, Substitutions.CoachName
                 FROM Substitutions WHERE ${own('Substitutions')} AND Substitutions.SessionDate >= ${from} AND Substitutions.SessionDate <= ${to}`),
    query(zcql, `SELECT Attendance.ROWID, Attendance.ClassId, Attendance.SessionDate, Attendance.PlayerId, Attendance.Status FROM Attendance
                 WHERE ${own('Attendance')} AND Attendance.SessionDate >= ${from} AND Attendance.SessionDate <= ${to}`)
  ]);
  const facts = (k) => ({ venueId: sid(k.ClubId), coachId: sid(k.CoachId), coachName: k.CoachName || '', day: num(k.DayOfWeek),
    start: String(k.StartTime).slice(0, 5), duration: num(k.DurationMinutes), capacity: capacityOf({ capacity: num(k.Capacity) || null }, academy) });
  const past = history.map((k) => Object.assign(facts(k), { classId: sid(k.ClassId), from: num(k.FromDate), to: num(k.ToDate) }));
  const now = classes.filter((k) => !k.Status || k.Status === 'active').map((k) => {
    const f = facts(k), id = sid(k.ROWID);
    return Object.assign(f, { classId: id, to: 0, from: versionFrom(f, past.filter((v) => v.classId === id).map((v) => v.to), k.CREATEDTIME) });
  });
  const coachNames = {}; coaches.forEach((c) => { coachNames[sid(c.ROWID)] = c.Name; });
  const all = (shut) => S.givenSessions({ versions: past.concat(now), closures: shut, from, to, today, now: S.minutesIn(academy.timezone),
    subs: subs.map((x) => Object.assign(mapSub(x), { coachName: x.CoachName || '' })) });
  const given = all(closures), key = (x) => `${x.classId}|${x.date}`, kept = new Set(given.map(key));
  return { today, coachNames, classes: now, given, cancelled: all([]).filter((x) => !kept.has(key(x))),
    marks: marks.map((a) => ({ classId: sid(a.ClassId), date: num(a.SessionDate), playerId: sid(a.PlayerId), status: a.Status })) };
}
async function closuresOn(zcql, academyId, n) {
  const rows = await query(zcql,
    `SELECT Closures.ROWID, Closures.ClubId, Closures.ClassId, Closures.FromDate, Closures.ToDate FROM Closures
     WHERE Closures.AcademyId = ${num(academyId)} AND Closures.ToDate >= ${num(n)}`);
  return rows.map((c) => ({ id: sid(c.ROWID), venueId: c.ClubId ? sid(c.ClubId) : null,
    classId: c.ClassId ? sid(c.ClassId) : null, from: num(c.FromDate), to: num(c.ToDate) }));
}
/* Marks, guests (booked make-ups and trials) and who is on a pause, for one
   session (integer dates). */
async function sessionRows(zcql, academyId, classId, n) {
  const [att, guests, trials, pauses] = await Promise.all([
    query(zcql, `SELECT Attendance.ROWID, Attendance.PlayerId, Attendance.Status FROM Attendance
                 WHERE Attendance.AcademyId = ${num(academyId)} AND Attendance.ClassId = ${num(classId)}
                   AND Attendance.SessionDate = ${num(n)}`),
    query(zcql, `SELECT Makeups.ROWID, Makeups.PlayerId, Makeups.Status FROM Makeups
                 WHERE Makeups.AcademyId = ${num(academyId)} AND Makeups.ToClassId = ${num(classId)}
                   AND Makeups.ToDate = ${num(n)}`),
    query(zcql, `SELECT ${TRIAL_COLS} FROM Trials
                 WHERE Trials.AcademyId = ${num(academyId)} AND Trials.ClassId = ${num(classId)} AND Trials.SessionDate = ${num(n)}`),
    pausesIn(zcql, academyId, n, n)
  ]);
  return {
    paused: S.pausedIds(pauses, n),
    attendance: att.map((a) => ({ id: sid(a.ROWID), classId: sid(classId), date: n, playerId: sid(a.PlayerId), status: a.Status })),
    guests: guests.filter((m) => m.Status === 'booked')
      .map((m) => ({ id: sid(m.ROWID), playerId: sid(m.PlayerId), status: 'booked', toClassId: sid(classId), toDate: n }))
      .concat(trials.filter((x) => x.PlayerId)
        .map((x) => ({ id: sid(x.ROWID), playerId: sid(x.PlayerId), status: 'booked', toClassId: sid(classId), toDate: n, trial: true })))
  };
}
const subsOn = (zcql, academyId, classId, n) => query(zcql,
  `SELECT Substitutions.ROWID, Substitutions.ClassId, Substitutions.SessionDate, Substitutions.CoachId FROM Substitutions
   WHERE Substitutions.AcademyId = ${num(academyId)} AND Substitutions.ClassId = ${num(classId)} AND Substitutions.SessionDate = ${num(n)}`);
/* A coach may take attendance in their own classes and in a session they stand
   in for (until SUB_DAYS after it), and only there. */
async function coachOwns(zcql, me, cls, n, today) {
  if (me.role !== 'coach' || !cls) return false;
  const rows = await query(zcql,
    `SELECT Coaches.ROWID FROM Coaches WHERE Coaches.AcademyId = ${num(me.academyId)} AND Coaches.Email = ${q(me.email)}`);
  if (rows.some((c) => sid(c.ROWID) === cls.coachId)) return true;
  if (!rows.length || n < S.addDays(today, -SUB_DAYS)) return false;
  const sub = (await subsOn(zcql, me.academyId, cls.id, n))[0];   // the first row is the one that counts
  return !!sub && rows.some((c) => sid(c.ROWID) === sid(sub.CoachId));
}
const capacityOf = (cls, academy) => cls.capacity || num(academy.rules && academy.rules.classCapacity) || 4;
const sessionLabel = (cls, n) => `${DAY_NAMES[cls.day] || '?'} ${S.ymd(n)} ${cls.start || ''}`.trim();
/* ── player history and notes ── */
async function addNote(app, me, playerId, kind, body, classId, date, today) {
  return app.datastore().table('PlayerNotes').insertRow({
    AcademyId: me.academyId, PlayerId: String(playerId), Kind: kind, Body: String(body || '').slice(0, 2000),
    ClassId: classId || null, SessionDate: date || null, NotedOn: today,
    AuthorEmail: me.email || '', AuthorName: String(me.name || me.email || '').slice(0, 255) });
}
/* The classes a coach (by sign-in email) teaches, or null for anyone else. */
async function coachClassIds(zcql, me) {
  if (me.role !== 'coach') return null;
  const [mine, classes] = await Promise.all([
    query(zcql, `SELECT Coaches.ROWID FROM Coaches WHERE Coaches.AcademyId = ${num(me.academyId)} AND Coaches.Email = ${q(me.email)}`),
    query(zcql, `SELECT Classes.ROWID, Classes.CoachId, Classes.Status FROM Classes WHERE Classes.AcademyId = ${num(me.academyId)}`)
  ]);
  const ids = new Set(mine.map((c) => sid(c.ROWID)));
  return new Set(classes.filter((k) => ids.has(sid(k.CoachId)) && (!k.Status || k.Status === 'active')).map((k) => sid(k.ROWID)));
}
/* May this caller look at (or, for a coach, write a note about) this player?
   Writers: any player. A coach: players in their own classes. A viewer: read. */
async function playerAccess(zcql, me, playerId) {
  const rows = await query(zcql, `SELECT Players.ROWID FROM Players
    WHERE Players.ROWID = ${num(playerId)} AND Players.AcademyId = ${num(me.academyId)}`);
  if (!rows.length) return { found: false };
  if (canWrite(me)) return { found: true, level: 'full' };
  const own = await coachClassIds(zcql, me);
  if (!own) return { found: true, level: 'viewer' };
  const roster = await query(zcql, `SELECT ClassEnrollments.ClassId, ClassEnrollments.Status FROM ClassEnrollments
    WHERE ClassEnrollments.AcademyId = ${num(me.academyId)} AND ClassEnrollments.PlayerId = ${num(playerId)}`);
  const teaches = roster.some((e) => (!e.Status || e.Status === 'active') && own.has(sid(e.ClassId)));
  return { found: true, level: teaches ? 'coach' : 'none', own };
}
function mapNote(n, me) {
  return { id: sid(n.ROWID), kind: n.Kind === 'level' ? 'level' : 'note', body: n.Body || '',
           classId: n.ClassId ? sid(n.ClassId) : null, date: S.ymd(n.SessionDate), notedOn: S.ymd(n.NotedOn),
           author: n.AuthorName || n.AuthorEmail || '', mine: !!(me.email && n.AuthorEmail === me.email) };
}
async function insertMany(app, table, rows) {
  const ids = [];
  for (let i = 0; i < rows.length; i += 100) {
    const made = await app.datastore().table(table).insertRows(rows.slice(i, i + 100));
    (Array.isArray(made) ? made : []).forEach((r) => ids.push(sid(r && (r.ROWID || r.rowid))));
  }
  return ids;
}

/* ─────────── invoicing ───────────
   Documents are made by the academy's own invoicing app (invoicing.js says
   how, mcp.js talks to it). One row of Invoices per payment, or per payment
   undone (a credit note):
     queued → working → issued → credited,   or failed / cancelled.
   `PayKey` is unique in the table and travels on the document as its
   reference, so a try that died half-way finds its document instead of making
   a second one. Only one request at a time works through an academy's queue:
   InvoiceLocks has a unique key, and the row is the lock. */
const INV_COLS = ['ROWID', 'ChargeId', 'PartId', 'PlayerId', 'PayKey', 'Kind', 'ForId', 'Period', 'Amount', 'Tax', 'Item', 'Detail', 'Buyer',
  'Status', 'DocId', 'Number', 'Account', 'Emailed', 'IssuedOn', 'Problem'].map((c) => 'Invoices.' + c).join(', ');
const invoicesWhere = (zcql, academyId, cond) => query(zcql, `SELECT ${INV_COLS} FROM Invoices WHERE Invoices.AcademyId = ${num(academyId)} AND ${cond}`);
const parseObj = (t) => { try { return JSON.parse(t) || {}; } catch (e) { return {}; } };
const LIVE = ['queued', 'working', 'failed', 'issued'];
const mapInvoice = (x) => ({ id: sid(x.ROWID), chargeId: sid(x.ChargeId), partId: num(x.PartId) ? sid(x.PartId) : null, credit: x.Kind === 'credit',
  forId: num(x.ForId) ? sid(x.ForId) : null, amount: F.money(x.Amount), status: x.Status, number: x.Number || '', emailed: num(x.Emailed) === 1, issuedOn: S.ymd(x.IssuedOn), problem: x.Problem || '' });
/* What the planner is told about the connection. Its sign-in never leaves the
   function: the column is not even read here. */
async function appRow(zcql, academyId, secrets) {
  return (await query(zcql, `SELECT InvoiceApps.ROWID, InvoiceApps.Url, InvoiceApps.App, InvoiceApps.Status, InvoiceApps.Info, InvoiceApps.Options${secrets ? ', InvoiceApps.Secrets' : ''}
    FROM InvoiceApps WHERE InvoiceApps.AcademyId = ${num(academyId)}`))[0] || null;
}
function mapApp(x) {
  if (!x || !I.APPS[x.App]) return null;
  const info = parseObj(x.Info), o = parseObj(x.Options);
  return { name: I.APPS[x.App].name, status: x.Status === 'ready' ? 'ready' : 'signed-out', account: info.account || '', taxId: info.taxId || '',
           series: info.series || '', warnings: info.warnings || [], options: o.tax ? o : null };
}
async function readInvoicing(zcql, academyId, since) {
  const [row, list] = await Promise.all([appRow(zcql, academyId), invoicesWhere(zcql, academyId, `Invoices.Period >= ${num(since)}`)]);
  return { app: mapApp(row), list: list.filter((x) => x.Status !== 'cancelled').map(mapInvoice) };
}
const isOwner = (me) => !!(me.actingAs || me.role === 'owner');
const OWNER_ONLY = { error: 'owner-only', message: 'Only the owner can connect or change the invoicing app.' };

const LOCK_MS = 90000;
/* Runs `work` as the only one in this academy; refuses when someone else is. */
async function withInvoiceLock(app, zcql, academyId, work) {
  const locks = app.datastore().table('InvoiceLocks'), row = { AcademyId: academyId, LockKey: `a${num(academyId)}`, At: Date.now() };
  let mine;
  for (let tries = 0; !mine; tries++) {
    try { mine = await locks.insertRow(row); } catch (e) {
      const held = (await query(zcql, `SELECT InvoiceLocks.ROWID, InvoiceLocks.At FROM InvoiceLocks WHERE InvoiceLocks.AcademyId = ${num(academyId)}`))[0];
      if (!held || tries > 1) throw held ? refuse(409, 'invoice-busy', 'An invoice is being issued. Try again in a moment.') : e;
      if (num(held.At) > Date.now() - LOCK_MS) throw refuse(409, 'invoice-busy', 'An invoice is being issued. Try again in a moment.');
      await dropRows(app, 'InvoiceLocks', [sid(held.ROWID)]).catch(() => {});   // left by a request that died
    }
  }
  try { return await work(); }
  finally { await dropRows(app, 'InvoiceLocks', [sid(mine.ROWID || mine.rowid)]).catch((e) => console.error('invoice lock stayed:', e && e.message)); }
}

/* An open conversation with the academy's app. Renewed sign-ins are stored. */
async function openInvoiceApp(app, row) {
  const box = parseObj(row.Secrets), table = app.datastore().table('InvoiceApps');
  const keep = (now) => { box.now = now; return table.updateRow({ ROWID: sid(row.ROWID), Secrets: secretText(box) }); };
  return MCP.open(row.Url, box.now || {}, keep);
}
function secretText(box) {
  const t = JSON.stringify(box);
  if (t.length > 10000) throw refuse(502, 'app-odd', 'The app answered in a way Bandeja does not understand.');
  return t;
}
/* what went wrong on the way to the app, as a refusal the planner can say */
function appRefusal(e) {
  const code = { 'bad-url': 'app-address', unreachable: 'app-unreachable', 'no-signin': 'app-no-signin', 'no-register': 'app-no-register', 'signed-out': 'app-signed-out', refused: 'app-refused' }[e && e.mcp] || (e && e.mcp ? 'app-odd' : null);
  if (!code) return e;
  console.error('invoicing app:', code, '-', e.message);
  return refuse(code === 'app-address' ? 400 : 409, code, e.mcp === 'refused' ? e.message : 'The invoicing app did not answer as expected.');
}
async function readSetup(conv, key) {
  const A = I.APPS[key];
  return A.readSetup(await Promise.all(A.setup.map((tool) => conv.call({ tool }))));
}

/* Queues a document for each payment: {charge, partId, amount}. `hand` = asked
   for by a person, whatever the automatic setting says. */
async function queueInvoices(app, zcql, academy, payments, hand) {
  const row = await appRow(zcql, academy.id), a = mapApp(row), o = a && a.options;
  if (!o || (!hand && !o.auto)) return 0;
  let made = 0;
  for (const p of payments) {
    const line = I.lineFor(p.charge, o, academy.language);
    if (!line) { if (hand) throw refuse(409, 'no-vat', 'Choose the VAT of other charges first.'); continue; }
    const part = num(p.partId), had = (await invoicesWhere(zcql, academy.id, `Invoices.ChargeId = ${num(p.charge.id)}`)).filter((x) => x.Kind === 'invoice' && num(x.PartId) === part);
    if (had.some((x) => LIVE.includes(x.Status))) continue;
    const key = part ? `p${part}-${had.length + 1}` : `c${num(p.charge.id)}-${had.length + 1}`;
    try {
      await app.datastore().table('Invoices').insertRow({ AcademyId: academy.id, ChargeId: p.charge.id, PartId: part, PlayerId: p.charge.playerId, PayKey: key, Kind: 'invoice', ForId: 0,
        Period: F.pint(p.charge.period), Amount: F.money(p.amount), Tax: JSON.stringify(line.tax), Item: line.item, Detail: line.detail, Buyer: '', Status: 'queued',
        DocId: '', Number: '', Account: a.taxId, Emailed: 0, IssuedOn: 0, Problem: '' });
      made++;
    } catch (e) {     // the key is taken: another request queued the same payment
      if (!(await invoicesWhere(zcql, academy.id, `Invoices.ChargeId = ${num(p.charge.id)}`)).some((x) => x.PayKey === key)) throw e;
    }
  }
  return made;
}

/* Before a payment is undone or a charge deleted: what was not issued yet is
   called off; what was issued needs a credit note, and only when asked for. */
async function undoInvoices(app, zcql, academy, chargeId, partId, credit) {
  const same = (x) => x.Kind === 'invoice' && LIVE.includes(x.Status) && (partId === null || num(x.PartId) === num(partId));
  const read = async () => (await invoicesWhere(zcql, academy.id, `Invoices.ChargeId = ${num(chargeId)}`)).filter(same);
  if (!(await read()).length) return 0;
  return withInvoiceLock(app, zcql, academy.id, async () => {
    const rows = await read(), table = app.datastore().table('Invoices');
    if (rows.some((x) => x.Status === 'working')) throw refuse(409, 'invoice-busy', 'An invoice is being issued. Try again in a moment.');
    const out = rows.filter((x) => x.Status === 'issued');
    if (out.length && !credit) throw refuse(409, 'invoiced', 'An invoice was issued for this payment.');
    if (out.length) {
      const a = mapApp(await appRow(zcql, academy.id));
      if (!a || a.status !== 'ready') throw refuse(409, 'app-signed-out', 'Connect the invoicing app again first.');
    }
    for (const x of rows) {
      if (x.Status !== 'issued') { await table.updateRow({ ROWID: sid(x.ROWID), Status: 'cancelled' }); continue; }
      const key = `k${num(x.ROWID)}`;
      if ((await invoicesWhere(zcql, academy.id, `Invoices.ForId = ${num(x.ROWID)}`)).length) continue;
      await table.insertRow({ AcademyId: academy.id, ChargeId: sid(x.ChargeId), PartId: num(x.PartId), PlayerId: sid(x.PlayerId), PayKey: key, Kind: 'credit', ForId: sid(x.ROWID), Period: num(x.Period),
        Amount: F.money(x.Amount), Tax: x.Tax, Item: x.Item, Detail: x.Detail || '', Buyer: x.Buyer || '', Status: 'queued', DocId: '', Number: '', Account: x.Account || '', Emailed: 0, IssuedOn: 0, Problem: '' });
      await table.updateRow({ ROWID: sid(x.ROWID), Status: 'credited' });
    }
    return out.length;
  });
}

/* Works through the queue. Nothing here can lose a payment: whatever goes
   wrong stays on its row, to be tried again or shown. */
async function runInvoices(app, zcql, me, academy) {
  const waiting = () => invoicesWhere(zcql, academy.id, `Invoices.Status = 'queued'`).then(async (q1) => q1.concat(await invoicesWhere(zcql, academy.id, `Invoices.Status = 'working'`)));
  if (!(await waiting()).length) return { issued: 0, failed: 0, left: 0 };
  return withInvoiceLock(app, zcql, academy.id, async () => {
    const start = Date.now(), row = await appRow(zcql, academy.id, true), a = mapApp(row), done = { issued: 0, failed: 0, left: 0, why: '' };
    const rows = (await waiting()).sort((x, y) => num(x.ROWID) - num(y.ROWID));
    if (!a || a.status !== 'ready' || !a.options) return Object.assign(done, { left: rows.length, why: 'app-signed-out' });
    let conv;
    const table = app.datastore().table('Invoices');
    for (const x of rows) {
      if (Date.now() - start > 9000) break;      // the function has 30 s; one document may need most of the rest
      try {
        conv = conv || await openInvoiceApp(app, row);
        await issueOne(table, zcql, academy, I.APPS[row.App], conv, a, x);
        done.issued++;
      } catch (e) {
        if (!e.mcp && !e.failed) throw e;
        if (e.mcp === 'signed-out') await app.datastore().table('InvoiceApps').updateRow({ ROWID: sid(row.ROWID), Status: 'signed-out' });
        const stop = e.mcp === 'signed-out' || e.mcp === 'unreachable' || e.mcp === 'bad-url';
        console.error('invoice', sid(x.ROWID), e.mcp || e.failed, e.message);
        await table.updateRow(Object.assign({ ROWID: sid(x.ROWID), Problem: String(e.mcp === 'refused' ? e.message : e.failed || e.mcp).slice(0, 255) }, stop ? {} : { Status: 'failed' }));
        if (stop) { done.why = e.mcp === 'signed-out' ? 'app-signed-out' : 'app-unreachable'; break; }
        done.failed++;
      }
    }
    done.left = (await waiting()).length;
    if (done.issued || done.failed || done.why === 'app-signed-out') await audit(app, me, academy.id, 'invoice', 'invoices', null, `${done.issued} issued · ${done.failed} not issued`);
    return done;
  });
}
async function issueOne(table, zcql, academy, A, conv, a, x) {
  const id = sid(x.ROWID), kind = x.Kind === 'credit' ? 'credit' : 'invoice', ref = I.refOf(x.PayKey), today = S.todayIn(academy.timezone);
  const failed = (code) => Object.assign(new Error(code), { failed: code });
  if (x.Account && a.taxId && x.Account !== a.taxId) throw failed('other-account');
  const find = async () => A.readFind(await conv.call(A.find(kind, ref)), ref);
  let doc = await find(), buyer = parseObj(x.Buyer);
  /* a draft from a try that was refused may carry an old choice: start again */
  if (doc && doc.draft && x.Status === 'queued') { await conv.call(A.discard(kind, doc.id)); doc = null; }
  if (!doc) {
    if (!buyer.name) {
      const p = (await query(zcql, `SELECT Players.ROWID, Players.Name, Players.Contact, Players.Minor, Players.GuardianName, Players.GuardianContact, Players.TaxId, Players.InvoiceName
        FROM Players WHERE Players.ROWID = ${num(x.PlayerId)} AND Players.AcademyId = ${num(academy.id)}`))[0];
      if (!p) throw failed('no-buyer');
      buyer = I.buyerOf({ id: sid(p.ROWID), name: p.Name, contact: p.Contact, minor: num(p.Minor) === 1, guardianName: p.GuardianName, guardianContact: p.GuardianContact, taxId: p.TaxId, invoiceName: p.InvoiceName });
    }
    let ownerDoc = null;
    if (kind === 'credit') {
      ownerDoc = ((await invoicesWhere(zcql, academy.id, `Invoices.ROWID = ${num(x.ForId)}`))[0] || {}).DocId;
      if (!ownerDoc) throw failed('no-original');
    }
    const tax = parseObj(x.Tax);
    await table.updateRow({ ROWID: id, Status: 'working', Buyer: JSON.stringify(buyer), Problem: '' });
    doc = A.readCreate(await conv.call(A.create({ kind, ref, date: today, buyer, tax, item: x.Item, detail: x.Detail || '', net: I.net(x.Amount, tax.value), ownerDoc })));
    if (!doc || doc.total === null) doc = (await find()) || doc;
    if (!doc) throw failed('not-found');
  }
  if (doc.total === null || !I.sameMoney(Math.abs(doc.total), x.Amount)) {
    if (doc.draft) await conv.call(A.discard(kind, doc.id)).catch(() => {});
    throw failed('wrong-total');
  }
  if (doc.draft) {
    await conv.call(A.finalize(kind, doc.id));
    doc = (await find()) || doc;
    if (doc.draft) throw failed('still-draft');
  }
  await table.updateRow({ ROWID: id, Status: 'issued', DocId: doc.id, Number: doc.number || '', IssuedOn: today, Problem: '' });
  if (a.options.email && buyer.email) {
    /* the document exists: an email that fails is said, never tried in a loop */
    await conv.call(A.email(kind, doc.id, buyer.email)).then(() => table.updateRow({ ROWID: id, Emailed: 1 }), () => table.updateRow({ ROWID: id, Problem: 'email' }));
  }
}

/* ─────────── fees and background work ─────────── */

/* Creates one month's fees: whoever has none yet and has a price. Safe to
   repeat, and safe when two requests do it at once. */
async function makeMonth(app, zcql, me, academy, period) {
  const [data, have] = await Promise.all([
    readAll(zcql, academy.id, academy),
    query(zcql, `SELECT Charges.ROWID, Charges.PlayerId, Charges.Kind FROM Charges
                 WHERE Charges.AcademyId = ${num(academy.id)} AND Charges.Period = ${period}`)
  ]);
  const plan = F.planMonth({
    players: data.players, classes: data.classes, pauses: data.pauses, period, packs: data.packs.map((k) => Object.assign({}, k, { from: S.dint(k.from), ended: S.dint(k.ended) })), rules: academy.rules,
    existing: have.map((c) => ({ playerId: sid(c.PlayerId), period, monthly: c.Kind !== 'other' }))
  });
  const ids = await insertMany(app, 'Charges', plan.create.map((c) => ({
    AcademyId: academy.id, PlayerId: c.playerId, PlayerName: String(c.playerName || '').slice(0, 255),
    Period: period, Kind: 'monthly', Description: c.text,
    Amount: c.amount, Status: 'due', DueOn: c.dueOn })));
  /* someone else may have created the same month at the same moment: keep
     one fee per player, the same one whichever request looks */
  let made = plan.create;
  if (plan.create.length) {
    const rows = (await query(zcql, `SELECT Charges.ROWID, Charges.PlayerId, Charges.Kind, Charges.Status FROM Charges
                                     WHERE Charges.AcademyId = ${num(academy.id)} AND Charges.Period = ${period}`))
      .map((c) => ({ id: sid(c.ROWID), playerId: sid(c.PlayerId), monthly: c.Kind !== 'other', status: c.Status }));
    const extra = F.extraMonthly(rows);
    if (extra.length) {
      await dropRows(app, 'Charges', extra);
      const mine = new Set(ids), kept = new Set(rows.filter((c) => mine.has(c.id) && !extra.includes(c.id)).map((c) => c.playerId));
      made = plan.create.filter((c) => kept.has(c.playerId));
    }
  }
  const total = F.money(made.reduce((a, c) => a + c.amount, 0));
  await audit(app, me, academy.id, 'fees', 'charges', null,
    `${F.pstr(period)} · ${made.length} fee(s), ${total} ${F.feeRules(academy.rules).feeCurrency}` +
    (plan.unpriced.length ? ` · ${plan.unpriced.length} without a price` : ''));
  return { created: made.length, total, already: plan.already + plan.create.length - made.length, unpriced: plan.unpriced, free: plan.free, paused: plan.paused, packs: plan.packs };
}

/* What runs with nobody signed in: functions/background, a Catalyst job, calls
   `background` every few minutes. AutoRuns remembers what was done, one row
   per RunKey (unique in the table):
     a<academy>            kind state: At = last visit, Day = last clean-up
     a<academy>-<YYYYMM>   kind fees: that month's fees; Done = finished */
const AUTO = { email: 'Bandeja', role: 'automatic' };
const FEE_DAYS = 5;                 // a month's fees are made on day 1, or up to this day if nothing ran before
const STALE_MS = 20 * 60000;        // a run that began this long ago and never finished has died
const autoRow = async (zcql, academyId, key) => (await query(zcql, `SELECT AutoRuns.ROWID, AutoRuns.Day, AutoRuns.At, AutoRuns.Done FROM AutoRuns
  WHERE AutoRuns.AcademyId = ${num(academyId)} AND AutoRuns.RunKey = ${q(key)}`))[0] || null;
/* The row for a key, made if missing. `made` is true only for the one request
   that created it. */
async function claimRun(app, zcql, academyId, key, kind) {
  const had = await autoRow(zcql, academyId, key);
  if (had) return { row: had, made: false };
  const row = { AcademyId: academyId, RunKey: key, Kind: kind, Day: 0, At: kind === 'fees' ? Date.now() : 0, Done: 0 };
  try { return { row: await app.datastore().table('AutoRuns').insertRow(row), made: true }; } catch (e) {
    const theirs = await autoRow(zcql, academyId, key);
    if (!theirs) throw e;
    return { row: theirs, made: false };
  }
}
const stateRow = async (app, zcql, academyId) => (await claimRun(app, zcql, academyId, `a${num(academyId)}`, 'state')).row;

/* The month's fees, once, for an academy that asked for it (feeAuto). A month
   somebody already created by hand is left alone, and one done is never done
   again: a fee deleted on purpose must not come back. */
async function autoFees(app, zcql, academy) {
  const today = S.todayIn(academy.timezone), period = F.periodOf(today);
  if (!F.feeRules(academy.rules).auto || today % 100 > FEE_DAYS) return 0;
  const { row, made } = await claimRun(app, zcql, academy.id, `a${num(academy.id)}-${period}`, 'fees');
  if (num(row.Done) || (!made && num(row.At) > Date.now() - STALE_MS)) return 0;
  const table = app.datastore().table('AutoRuns'), id = sid(row.ROWID || row.rowid);
  let n = 0;
  if (made) {
    const have = await query(zcql, `SELECT Charges.ROWID, Charges.Kind FROM Charges WHERE Charges.AcademyId = ${num(academy.id)} AND Charges.Period = ${period}`);
    if (have.some((c) => c.Kind !== 'other')) { await table.updateRow({ ROWID: id, Day: today, Done: 1 }); return 0; }
  } else await table.updateRow({ ROWID: id, At: Date.now() });      // the first try died half-way: finish it
  n = (await makeMonth(app, zcql, AUTO, academy, period)).created;
  await table.updateRow({ ROWID: id, Day: today, Done: 1 });
  return n;
}

/* Everything waiting for the academy's invoicing app, a batch at a time: the
   lock is let go in between, so somebody using the planner is never kept out. */
async function autoInvoices(app, zcql, academy, until) {
  const sum = { issued: 0, failed: 0 };
  while (Date.now() < until) {
    let r;
    try { r = await runInvoices(app, zcql, AUTO, academy); } catch (e) {
      if (e && e.code === 'invoice-busy') break;          // an open planner is at it
      throw e;
    }
    sum.issued += r.issued; sum.failed += r.failed;
    if (!r.left || r.why || !(r.issued + r.failed)) break;
  }
  return sum;
}

/* One round over every academy, the one waiting longest first. This is the
   only code that goes from academy to academy: each is worked on by functions
   scoped to it, and trouble in one never stops the others. */
async function background(app, budgetMs) {
  const start = Date.now(), until = start + budgetMs, zcql = app.zcql();
  const out = { academies: 0, fees: 0, issued: 0, failed: 0, errors: 0, left: 0 };
  const [ids, states] = await Promise.all([
    query(zcql, 'SELECT Academies.ROWID FROM Academies'),
    query(zcql, `SELECT AutoRuns.ROWID, AutoRuns.AcademyId, AutoRuns.At FROM AutoRuns WHERE AutoRuns.Kind = 'state'`)
  ]);
  const seen = {}; states.forEach((x) => { seen[sid(x.AcademyId)] = num(x.At); });
  const order = ids.map((a) => sid(a.ROWID)).sort((a, b) => (seen[a] || 0) - (seen[b] || 0));
  for (const id of order) {
    if (Date.now() >= until) { out.left++; continue; }
    const step = async (what, work) => {
      try { return await work(); } catch (e) { out.errors++; console.error('background', what, 'failed in academy', id, '-', e && e.message); return null; }
    };
    const academy = await step('opening', () => loadAcademy(zcql, id));
    if (!academy) continue;
    out.academies++;
    if (academy.plan !== 'SUSPENDED') {
      await step('seat history', () => startSeats(app, zcql, academy));
      out.fees += (await step('fees', () => autoFees(app, zcql, academy))) || 0;
      const inv = await step('invoices', () => autoInvoices(app, zcql, academy, until));
      if (inv) { out.issued += inv.issued; out.failed += inv.failed; }
    }
    /* data does not outlive its purpose in a suspended academy either */
    await step('clean-up', () => cleanOld(app, zcql, academy, Math.max(0, Math.min(60000, until - Date.now()))));
    await step('noting the visit', async () => app.datastore().table('AutoRuns').updateRow({ ROWID: sid((await stateRow(app, zcql, id)).ROWID), At: Date.now() }));
  }
  console.info(JSON.stringify(Object.assign({ background: true, ms: Date.now() - start }, out)));
  return out;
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

    me = await resolveCaller(req, body.asAcademy || url.searchParams.get('as'),
      body.inAcademy || url.searchParams.get('in'));
    T.identity = Date.now() - T.start;
    if (!me) return send(401, { error: 'Not signed in' });

    const { zcql, app } = me;

    /* ---- who am I, and what can I see ---- */
    if (path === 'session') {
      const { academy, academies } = await openAcademy(zcql, me);
      if (me.actingAs && !academy) return send(404, { error: 'Academy not found' });
      return send(200, {
        email: me.email, name: me.name, isOperator: me.isOperator, actingAs: me.actingAs,
        role: me.role, academy: publicAcademy(academy, me), academies
      });
    }

    /* ---- opening the planner: session and data in one call ----
       Same answers as `session` followed by `data`, but one function call,
       one token and one identity lookup instead of two of each. */
    if (path === 'boot') {
      const sess = { email: me.email, name: me.name, isOperator: me.isOperator, actingAs: me.actingAs };
      if (!me.academyId) return send(200, Object.assign(sess, { role: me.role, academy: null }));
      const { academy, academies } = await openAcademy(zcql, me);
      if (!academy) {
        if (me.actingAs) return send(404, { error: 'Academy not found' });
        return send(200, Object.assign(sess, { role: me.role, academy: null }));
      }
      if (academy.plan === 'SUSPENDED' && !me.actingAs) {
        return send(403, { error: 'suspended', message: 'This academy is suspended.' });
      }
      const data = viewFor(me, await readAll(zcql, me.academyId, academy));
      return send(200, Object.assign(sess, { role: me.actingAs ? 'owner' : me.role,
        academy: publicAcademy(academy, me), academies }, data));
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
        const gone = await loadAcademy(zcql, id);
        if (!gone) return send(404, { error: 'Academy not found' });
        /* it takes every player, guardian and payment with it, so the name has
           to be typed */
        if (String(body.confirm || '').trim() !== String(gone.name).trim()) {
          return send(400, { error: 'confirm', message: 'Type the academy’s name to delete it.' });
        }
        const until = Date.now() + 15000;
        for (const t of ACADEMY_TABLES) {
          const r = await deleteWhere(app, zcql, t, `${t}.AcademyId = ${num(id)}`, until);
          if (!r.done) return send(200, { ok: false, more: true });
        }
        await app.datastore().table('Academies').deleteRow(String(id));
        await audit(app, me, id, 'admin:delete', 'academy', id, gone.name);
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
        /* only the newest 300 are shown, so only those are read */
        const rows = unwrap(await zcql.executeZCQLQuery(
          `SELECT AuditLog.ROWID, AuditLog.AcademyId, AuditLog.Email, AuditLog.Role, AuditLog.Action,
                  AuditLog.Target, AuditLog.TargetId, AuditLog.Summary, AuditLog.CREATEDTIME FROM AuditLog${where}
           ORDER BY AuditLog.CREATEDTIME DESC LIMIT 0, 300`));
        return send(200, {
          entries: rows.map((r) => ({
            id: sid(r.ROWID), academyId: sid(r.AcademyId), email: r.Email, role: r.Role,
            action: r.Action, target: r.Target || '', targetId: r.TargetId || '',
            summary: r.Summary || '', at: r.CREATEDTIME
          })).sort((x, y) => String(y.at).localeCompare(String(x.at)) || Number(y.id) - Number(x.id))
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
    if (me.lostAcademy) {     // never let the change land in their other academy instead
      return send(403, { error: 'lost-academy', message: 'You no longer have access to this academy. Reload the page.' });
    }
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

    /* a payment is never lost over its invoice: one that could not be queued
       can still be asked for by hand */
    const queueSafely = (payments) => queueInvoices(app, zcql, academy, payments).catch((e) => console.error('invoice not queued:', e && e.message));

    /* The planner's 30-second check: just the academy's revision, which the
       academy lookup above has already read — no extra query. */
    if (path === 'version') {
      await startSeats(app, zcql, academy).catch((e) => console.error('seat history not started:', e && e.message));
      await cleanOld(app, zcql, academy, 5000).catch((e) => console.error('clean-up failed:', e && e.message));
      return send(200, { revision: academy.revision || '' });
    }

    if (path === 'data') {
      const data = viewFor(me, await readAll(zcql, me.academyId, academy));
      return send(200, Object.assign({ academy: publicAcademy(academy, me), role: me.actingAs ? 'owner' : me.role }, data));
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
      let consentChange = null, prevPlayer = null;
      if (body.collection === 'players') {
        if (rec.minor && (!String(rec.guardianName || '').trim() || !String(rec.guardianContact || '').trim())) {
          return send(400, { error: 'guardian-required',
            message: 'A player under 18 needs a guardian name and contact.' });
        }
        prevPlayer = creating ? [] : await query(zcql,
          `SELECT Players.ConsentAt, Players.ConsentBy, Players.ConsentMethod, Players.Level FROM Players
           WHERE Players.ROWID = ${num(rec.id)} AND Players.AcademyId = ${num(me.academyId)}`);
        const prev = prevPlayer;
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
      const base = body.base && typeof body.base === 'object' ? body.base : null;
      const saved = await saveRecord(app, zcql, me.academyId, academy, body.collection, rec, base);
      const id = saved.id;
      await audit(app, me, me.academyId, creating ? 'create' : 'update', body.collection, id, describe(body.collection, saved.record));
      if (consentChange) await audit(app, me, me.academyId, 'consent', 'players', id, `${rec.name || ''} · ${consentChange}`);
      /* levels are opinions that change: keep every change, not just the last */
      if (body.collection === 'players') {
        const before = prevPlayer && prevPlayer.length ? num(prevPlayer[0].Level) : null;
        if (creating || before !== num(rec.level)) {
          await addNote(app, me, id, 'level', creating ? `${num(rec.level)}` : `${before} → ${num(rec.level)}`,
            null, null, S.todayIn(academy.timezone)).catch((e) => console.error('level history failed:', e && e.message));
        }
      }
      /* `others`: a colleague changed this class too, so the planner reloads */
      return send(200, saved.others ? { id, others: true } : { id });
    }

    if (path === 'delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const was = TABLES[body.collection] ? await describeStored(zcql, body.collection, body.id) : '';
      await deleteRecord(app, zcql, me.academyId, academy, body.collection, body.id);
      await audit(app, me, me.academyId, 'delete', body.collection, body.id, was);
      return send(200, { ok: true });
    }

    /* ---- dated sessions ---- */

    /* Attendance for one session. Coordinators and owners anywhere; a coach in
       their own classes. Marking a player of the class away (by the academy's
       rule) owes them a make-up; correcting the mark takes back one they have
       not booked yet. */
    if (path === 'attendance') {
      const n = S.dint(body.date);
      const cls = await loadClass(zcql, me.academyId, body.classId);
      if (!cls) return send(404, { error: 'Class not found' });
      if (!n || S.weekday(n) !== cls.day) {
        return send(400, { error: 'wrong-day', message: 'That date is not a day this class runs.' });
      }
      if (!canWrite(me) && !(await coachOwns(zcql, me, cls, n, S.todayIn(academy.timezone)))) return send(403, READ_ONLY);
      const today = S.todayIn(academy.timezone);
      const [closures, sess, credits] = await Promise.all([
        closuresOn(zcql, me.academyId, n),
        sessionRows(zcql, me.academyId, cls.id, n),
        query(zcql, `SELECT Makeups.ROWID, Makeups.PlayerId, Makeups.ClosureId, Makeups.Status FROM Makeups
                     WHERE Makeups.AcademyId = ${num(me.academyId)} AND Makeups.FromClassId = ${num(cls.id)}
                       AND Makeups.FromDate = ${n}`)
      ]);
      if (S.closureFor(closures, cls, n)) {
        return send(409, { error: 'closed', message: 'This session is cancelled.' });
      }
      const plan = S.planAttendance({
        roster: cls.playerIds, guests: sess.guests.map((g) => g.playerId), existing: sess.attendance,
        credits: credits.map((m) => ({ id: sid(m.ROWID), playerId: sid(m.PlayerId),
          closureId: m.ClosureId ? sid(m.ClosureId) : null, status: m.Status })),
        marks: body.marks || {}, date: n, today, rules: academy.rules, paused: sess.paused
      });
      const att = app.datastore().table('Attendance');
      if (plan.insert.length) {
        await att.insertRows(plan.insert.map((x) => ({ AcademyId: me.academyId, ClassId: cls.id, SessionDate: n,
          PlayerId: x.playerId, Status: x.status, MarkedBy: me.email })));
      }
      for (const u of plan.update) await att.updateRow({ ROWID: u.id, Status: u.status, MarkedBy: me.email });
      if (plan.remove.length) await att.deleteRows(plan.remove);
      if (plan.creditAdd.length) {
        await app.datastore().table('Makeups').insertRows(plan.creditAdd.map((c) => ({
          AcademyId: me.academyId, PlayerId: c.playerId, FromClassId: cls.id, FromDate: n,
          Reason: c.reason, Status: 'open', ExpiresOn: c.expires })));
      }
      if (plan.creditRemove.length) await app.datastore().table('Makeups').deleteRows(plan.creditRemove);
      const counts = {};
      Object.keys(body.marks || {}).forEach((k) => { const v = body.marks[k] || 'cleared'; counts[v] = (counts[v] || 0) + 1; });
      await audit(app, me, me.academyId, 'attendance', 'classes', cls.id,
        `${sessionLabel(cls, n)} · ` + Object.keys(counts).map((k) => `${counts[k]} ${k}`).join(', ') +
        (plan.creditAdd.length ? ` · ${plan.creditAdd.length} make-up(s) owed` : ''));
      return send(200, { ok: true, refused: plan.refused, makeupsOwed: plan.creditAdd.length,
                         makeupsTakenBack: plan.creditRemove.length });
    }

    /* Cancel one session, or close a club or the whole academy for a range of
       days (holidays). Make-ups booked into those sessions are owed again; if
       the closure says so, everyone in the affected sessions is owed one. */
    if (path === 'closure') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const c = body.closure || {};
      const from = S.dint(c.from), to = S.dint(c.to || c.from);
      if (!from || !to || to < from) return send(400, { error: 'bad-dates', message: 'Check the dates.' });
      if (S.addDays(from, 366) < to) return send(400, { error: 'too-long', message: 'A closure can cover at most a year.' });
      let classes;
      let classId = null, venueId = null;
      if (c.classId) {
        const cls = await loadClass(zcql, me.academyId, c.classId);
        if (!cls) return send(404, { error: 'Class not found' });
        classId = cls.id; classes = [cls];
      } else {
        if (c.venueId) { await assertOwned(zcql, 'Clubs', c.venueId, me.academyId); venueId = sid(c.venueId); }
        classes = (await allClasses(zcql, me.academyId)).filter((k) => !venueId || k.venueId === venueId);
      }
      const owes = !!c.makeup;
      const created = await app.datastore().table('Closures').insertRow({
        AcademyId: me.academyId, ClubId: venueId, ClassId: classId, FromDate: from, ToDate: to,
        Reason: String(c.reason || '').slice(0, 255), OwesMakeup: owes ? 1 : 0 });
      const closureId = sid(created && (created.ROWID || created.rowid));

      const touched = new Set(classes.map((k) => k.id));
      const existing = await query(zcql,
        `SELECT Makeups.ROWID, Makeups.PlayerId, Makeups.FromClassId, Makeups.FromDate, Makeups.Status,
                Makeups.ToClassId, Makeups.ToDate, Makeups.ExpiresOn FROM Makeups
         WHERE Makeups.AcademyId = ${num(me.academyId)} AND Makeups.FromDate >= ${S.addDays(from, -366)}`);
      /* make-ups that were going to happen in a session that is now closed */
      const bumped = existing.filter((m) => m.Status === 'booked' && touched.has(sid(m.ToClassId)) &&
        num(m.ToDate) >= from && num(m.ToDate) <= to);
      for (const m of bumped) await oweAgain(app, m, S.todayIn(academy.timezone), academy.rules);
      /* a trial booked into one shows in the planner as needing a new session */
      const tried = (await query(zcql, `SELECT ${TRIAL_COLS} FROM Trials
        WHERE Trials.AcademyId = ${num(me.academyId)} AND Trials.SessionDate >= ${Math.max(from, S.todayIn(academy.timezone))} AND Trials.SessionDate <= ${to}`))
        .filter((x) => x.PlayerId && !x.Outcome && touched.has(sid(x.ClassId)));
      let owed = [];
      if (owes) {
        owed = S.planClosureCredits({
          classes, from, to, today: S.todayIn(academy.timezone), rules: academy.rules,
          pauses: await pausesIn(zcql, me.academyId, from, to),
          have: existing.map((m) => ({ playerId: sid(m.PlayerId), fromClassId: sid(m.FromClassId), fromDate: num(m.FromDate) }))
        });
        await insertMany(app, 'Makeups', owed.map((o) => ({
          AcademyId: me.academyId, PlayerId: o.playerId, FromClassId: o.fromClassId, FromDate: o.fromDate,
          Reason: 'cancelled', ClosureId: closureId, Status: 'open', ExpiresOn: o.expires })));
      }
      const scope = classId ? `class ${sessionLabel(classes[0], from)}` : venueId ? `club ${venueId}` : 'whole academy';
      await audit(app, me, me.academyId, 'closure', 'closures', closureId,
        `${S.ymd(from)}${to !== from ? ' → ' + S.ymd(to) : ''} · ${scope}` + (c.reason ? ` · ${String(c.reason).slice(0, 80)}` : '') +
        (owed.length ? ` · ${owed.length} make-up(s) owed` : '') + (bumped.length ? ` · ${bumped.length} make-up(s) to rebook` : '') +
        (tried.length ? ` · ${tried.length} trial(s) to rebook` : ''));
      return send(200, { id: closureId, makeupsOwed: owed.length, makeupsToRebook: bumped.length, trialsToRebook: tried.length });
    }

    /* Another coach for one session; no coach (or the usual one) gives it back.
       Two people choosing at once: the first row stays, the other is told. */
    if (path === 'substitute') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const n = S.dint(body.date), today = S.todayIn(academy.timezone);
      const cls = await loadClass(zcql, me.academyId, body.classId);
      if (!cls) return send(404, { error: 'gone', message: 'Class not found' });
      if (!n || S.weekday(n) !== cls.day) return send(400, { error: 'wrong-day', message: 'That date is not a day this class runs.' });
      if (n < S.addDays(today, -HISTORY_DAYS) || n > S.addDays(today, 366)) return send(400, { error: 'bad-dates', message: 'Check the dates.' });
      const want = body.coachId && sid(body.coachId) !== cls.coachId ? sid(body.coachId) : null;
      if (want) {
        await assertRefs(zcql, me.academyId, [['coachId', want]]);
        if (S.closureFor(await closuresOn(zcql, me.academyId, n), cls, n)) {
          return send(409, { error: 'closed', message: 'This session is cancelled.' });
        }
      }
      const rows = await subsOn(zcql, me.academyId, cls.id, n), table = app.datastore().table('Substitutions');
      const who = want ? await describeStored(zcql, 'coaches', want) : '';
      let lost = false;
      if (!want) await dropRows(app, 'Substitutions', rows.map((x) => sid(x.ROWID)));
      else if (rows.length) {
        await table.updateRow({ ROWID: sid(rows[0].ROWID), CoachId: want, CoachName: who });
        await dropRows(app, 'Substitutions', rows.slice(1).map((x) => sid(x.ROWID)));
      } else {
        const mine = await table.insertRow({ AcademyId: me.academyId, ClassId: cls.id, SessionDate: n, CoachId: want, CoachName: who });
        const now = await subsOn(zcql, me.academyId, cls.id, n), first = now[0], id = sid(mine && (mine.ROWID || mine.rowid));
        if (first && sid(first.ROWID) !== id) {
          await dropRows(app, 'Substitutions', [id]);
          lost = sid(first.CoachId) !== want;
        } else await dropRows(app, 'Substitutions', now.slice(1).map((x) => sid(x.ROWID)));
      }
      if (lost) return send(409, { error: 'taken', message: 'Someone else has just chosen a substitute.' });
      await audit(app, me, me.academyId, 'substitute', 'classes', cls.id, `${sessionLabel(cls, n)} · ${want ? who : 'usual coach again'}`);
      return send(200, { ok: true });
    }

    /* Reopening: the make-ups the closure gave and nobody booked go with it. */
    if (path === 'closure/delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      await assertOwned(zcql, 'Closures', body.id, me.academyId);
      const gave = await query(zcql,
        `SELECT Makeups.ROWID, Makeups.Status FROM Makeups
         WHERE Makeups.AcademyId = ${num(me.academyId)} AND Makeups.ClosureId = ${num(body.id)}`);
      const unused = gave.filter((m) => m.Status !== 'booked').map((m) => sid(m.ROWID));
      if (unused.length) await app.datastore().table('Makeups').deleteRows(unused);
      await app.datastore().table('Closures').deleteRow(String(body.id));
      await audit(app, me, me.academyId, 'reopen', 'closures', body.id,
        unused.length ? `${unused.length} unused make-up(s) withdrawn` : '');
      return send(200, { ok: true, withdrawn: unused.length });
    }

    /* Book an owed make-up into a session with a free seat. */
    if (path === 'makeup/book') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const rows = await query(zcql,
        `SELECT Makeups.ROWID, Makeups.PlayerId, Makeups.Status, Makeups.ExpiresOn FROM Makeups
         WHERE Makeups.ROWID = ${num(body.id)} AND Makeups.AcademyId = ${num(me.academyId)}`);
      if (!rows.length) return send(404, { error: 'Make-up not found' });
      const m = rows[0], pid = sid(m.PlayerId);
      if (m.Status === 'booked') return send(409, { error: 'already-booked', message: 'This make-up is already booked.' });
      const n = S.dint(body.date);
      const cls = await loadClass(zcql, me.academyId, body.classId);
      if (!cls) return send(404, { error: 'Class not found' });
      if (!n || S.weekday(n) !== cls.day) return send(400, { error: 'wrong-day', message: 'That date is not a day this class runs.' });
      if (n < S.todayIn(academy.timezone)) return send(400, { error: 'past', message: 'That session has already happened.' });
      if (num(m.ExpiresOn) && n > num(m.ExpiresOn)) {
        return send(400, { error: 'expired', message: 'This make-up has to be used by ' + S.ymd(m.ExpiresOn) + '.' });
      }
      if (cls.playerIds.includes(pid)) return send(409, { error: 'in-class', message: 'The player is already in this class.' });
      const [closures, sess] = await Promise.all([closuresOn(zcql, me.academyId, n), sessionRows(zcql, me.academyId, cls.id, n)]);
      if (S.closureFor(closures, cls, n)) return send(409, { error: 'closed', message: 'This session is cancelled.' });
      if (sess.guests.some((g) => g.playerId === pid)) return send(409, { error: 'in-class', message: 'The player is already booked into this session.' });
      if (S.seatsLeft(cls, n, capacityOf(cls, academy), sess.attendance, sess.guests, sess.paused) <= 0) {
        return send(409, { error: 'full', message: 'No seat left in that session.' });
      }
      await app.datastore().table('Makeups').updateRow({ ROWID: sid(m.ROWID), Status: 'booked', ToClassId: cls.id, ToDate: n });
      /* two people may have taken the last seat at the same moment: look again
         and, if the session is now over its size, give this one back */
      const [clsNow, sessNow] = await Promise.all([loadClass(zcql, me.academyId, cls.id), sessionRows(zcql, me.academyId, cls.id, n)]);
      if (!clsNow || S.seatsLeft(clsNow, n, capacityOf(clsNow, academy), sessNow.attendance, sessNow.guests, sessNow.paused) < 0) {
        await app.datastore().table('Makeups').updateRow({ ROWID: sid(m.ROWID), Status: 'open', ToClassId: null, ToDate: null });
        await bumpRevision(app, me.academyId);
        return send(409, { error: 'full', message: 'No seat left in that session.' });
      }
      await audit(app, me, me.academyId, 'makeup', 'makeups', m.ROWID, `booked into ${sessionLabel(cls, n)}`);
      return send(200, { ok: true });
    }

    /* Take a booking back: the make-up is owed again. */
    if (path === 'makeup/unbook') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const rows = await query(zcql,
        `SELECT Makeups.ROWID, Makeups.PlayerId, Makeups.ToClassId, Makeups.ToDate FROM Makeups
         WHERE Makeups.ROWID = ${num(body.id)} AND Makeups.AcademyId = ${num(me.academyId)}`);
      if (!rows.length) return send(404, { error: 'Make-up not found' });
      const m = rows[0];
      if (m.ToClassId && m.ToDate) {
        const marks = await query(zcql,
          `SELECT Attendance.ROWID FROM Attendance WHERE Attendance.AcademyId = ${num(me.academyId)}
             AND Attendance.ClassId = ${num(m.ToClassId)} AND Attendance.SessionDate = ${num(m.ToDate)}
             AND Attendance.PlayerId = ${num(m.PlayerId)}`);
        if (marks.length) await app.datastore().table('Attendance').deleteRows(marks.map((r) => sid(r.ROWID)));
      }
      await app.datastore().table('Makeups').updateRow({ ROWID: sid(m.ROWID), Status: 'open', ToClassId: null, ToDate: null });
      await audit(app, me, me.academyId, 'makeup', 'makeups', m.ROWID, 'booking taken back');
      return send(200, { ok: true });
    }

    /* The academy decides a make-up is not owed after all. */
    if (path === 'makeup/delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      await assertOwned(zcql, 'Makeups', body.id, me.academyId);
      await app.datastore().table('Makeups').deleteRow(String(body.id));
      await audit(app, me, me.academyId, 'makeup', 'makeups', body.id, 'waived');
      return send(200, { ok: true });
    }

    /* ── pauses: a player away for a while ──
       A new one, or (with `id`) other dates for one already there. They keep
       their weekly seat; make-ups booked for days they are now away are owed
       again. No reason is asked for or kept: it is usually about health. */
    if (path === 'pause') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const today = S.todayIn(academy.timezone), table = app.datastore().table('Pauses');
      let old = null, pid = sid(body.playerId || '');
      if (body.id) {
        old = (await query(zcql, `SELECT ${PAUSE_COLS} FROM Pauses WHERE Pauses.ROWID = ${num(body.id)} AND Pauses.AcademyId = ${num(me.academyId)}`))[0];
        if (!old) return send(404, { error: 'gone', message: 'Pause not found' });
        pid = sid(old.PlayerId);
      }
      if (!pid) return send(400, { error: 'bad-reference', message: 'Choose a player.' });
      await assertRefs(zcql, me.academyId, [['playerId', pid]]);
      const w = S.pauseDates(body.from, body.to, today);
      if (!w) return send(400, { error: 'bad-dates', message: 'Check the dates.' });
      const clash = async (id) => (await pausesIn(zcql, me.academyId, w.from, w.to)).filter((x) => x.playerId === pid && x.id !== id);
      const OVERLAP = { error: 'overlap', message: 'This player already has a pause on some of those days.' };
      if ((await clash(old && sid(old.ROWID))).length) return send(409, OVERLAP);
      let id;
      if (old) { id = sid(old.ROWID); await table.updateRow({ ROWID: id, FromDate: w.from, ToDate: w.to }); }
      else {
        const made = await table.insertRow({ AcademyId: me.academyId, PlayerId: pid, FromDate: w.from, ToDate: w.to });
        id = sid(made && (made.ROWID || made.rowid));
      }
      /* saved twice at the same moment: the lower id stays, whoever looks */
      const lower = (a, b) => a.length - b.length || (a < b ? -1 : 1);
      if ((await clash(id)).some((x) => old || lower(x.id, id) < 0)) {
        if (old) await table.updateRow({ ROWID: id, FromDate: num(old.FromDate), ToDate: num(old.ToDate) });
        else await dropRows(app, 'Pauses', [id]);
        await bumpRevision(app, me.academyId);
        return send(409, OVERLAP);
      }
      const booked = (await query(zcql, `SELECT Makeups.ROWID, Makeups.Status, Makeups.ToDate, Makeups.ExpiresOn FROM Makeups
        WHERE Makeups.AcademyId = ${num(me.academyId)} AND Makeups.PlayerId = ${num(pid)}`))
        .filter((m) => m.Status === 'booked' && num(m.ToDate) >= Math.max(w.from, today) && num(m.ToDate) <= w.to);
      for (const m of booked) await oweAgain(app, m, today, academy.rules);
      await audit(app, me, me.academyId, 'pause', 'players', pid,
        `${S.ymd(w.from)} → ${w.to >= S.OPEN_END ? 'no end yet' : S.ymd(w.to)}` + (booked.length ? ` · ${booked.length} make-up(s) to rebook` : ''));
      return send(200, { id, makeupsToRebook: booked.length });
    }

    if (path === 'pause/delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const x = (await query(zcql, `SELECT ${PAUSE_COLS} FROM Pauses WHERE Pauses.ROWID = ${num(body.id)} AND Pauses.AcademyId = ${num(me.academyId)}`))[0];
      if (!x) return send(404, { error: 'gone', message: 'Pause not found' });
      await app.datastore().table('Pauses').deleteRow(String(body.id));
      await audit(app, me, me.academyId, 'pause', 'players', sid(x.PlayerId), 'removed');
      return send(200, { ok: true });
    }

    /* ── trial classes: someone tries one session before joining ──
       Book one, or (with `id`) give one that fell through another session. It
       takes a seat that day like a make-up does. */
    if (path === 'trial/book') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const table = app.datastore().table('Trials');
      let old = null, pid = sid(body.playerId || '');
      if (body.id) {
        old = (await query(zcql, `SELECT ${TRIAL_COLS} FROM Trials WHERE Trials.ROWID = ${num(body.id)} AND Trials.AcademyId = ${num(me.academyId)}`))[0];
        if (!old || !old.PlayerId) return send(404, { error: 'gone', message: 'Trial not found' });
        pid = sid(old.PlayerId);
      }
      await assertRefs(zcql, me.academyId, [['playerId', pid]]);
      const n = S.dint(body.date), today = S.todayIn(academy.timezone);
      const cls = await loadClass(zcql, me.academyId, body.classId);
      if (!cls) return send(404, { error: 'gone', message: 'Class not found' });
      if (!n || S.weekday(n) !== cls.day) return send(400, { error: 'wrong-day', message: 'That date is not a day this class runs.' });
      if (n < today) return send(400, { error: 'past', message: 'That session has already happened.' });
      const [closures, sess, seats] = await Promise.all([
        closuresOn(zcql, me.academyId, n), sessionRows(zcql, me.academyId, cls.id, n),
        query(zcql, `SELECT ClassEnrollments.ROWID, ClassEnrollments.Status FROM ClassEnrollments
                     WHERE ClassEnrollments.AcademyId = ${num(me.academyId)} AND ClassEnrollments.PlayerId = ${num(pid)}`)
      ]);
      if (seats.some((e) => !e.Status || e.Status === 'active')) {
        return send(409, { error: 'has-class', message: 'This player already has a weekly class.' });
      }
      if (S.closureFor(closures, cls, n)) return send(409, { error: 'closed', message: 'This session is cancelled.' });
      if (sess.guests.some((g) => g.playerId === pid)) return send(409, { error: 'in-class', message: 'The player is already booked into this session.' });
      if (S.seatsLeft(cls, n, capacityOf(cls, academy), sess.attendance, sess.guests, sess.paused) <= 0) {
        return send(409, { error: 'full', message: 'No seat left in that session.' });
      }
      let id;
      if (old) { id = sid(old.ROWID); await table.updateRow({ ROWID: id, ClassId: cls.id, SessionDate: n, Outcome: '' }); }
      else {
        const made = await table.insertRow({ AcademyId: me.academyId, PlayerId: pid, ClassId: cls.id, SessionDate: n, Outcome: '' });
        id = sid(made && (made.ROWID || made.rowid));
      }
      /* the last seat, or the same person, taken twice at the same moment */
      const [clsNow, sessNow] = await Promise.all([loadClass(zcql, me.academyId, cls.id), sessionRows(zcql, me.academyId, cls.id, n)]);
      const twice = sessNow.guests.some((g) => g.playerId === pid && g.id !== id);
      if (!clsNow || twice || S.seatsLeft(clsNow, n, capacityOf(clsNow, academy), sessNow.attendance, sessNow.guests, sessNow.paused) < 0) {
        if (old) await table.updateRow({ ROWID: id, ClassId: sid(old.ClassId), SessionDate: num(old.SessionDate), Outcome: old.Outcome || '' });
        else await dropRows(app, 'Trials', [id]);
        await bumpRevision(app, me.academyId);
        return send(409, twice ? { error: 'in-class', message: 'The player is already booked into this session.' }
                               : { error: 'full', message: 'No seat left in that session.' });
      }
      await audit(app, me, me.academyId, 'trial', 'trials', id, `booked into ${sessionLabel(cls, n)}`);
      return send(200, { id });
    }

    /* They came and will not join ('no'), or that was a mistake (''). Joining
       is never set here: a weekly seat does that. */
    if (path === 'trial/outcome') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      if (body.outcome !== 'no' && body.outcome !== '') return send(400, { error: 'bad-record', message: 'Check the answer.' });
      await assertOwned(zcql, 'Trials', body.id, me.academyId);
      await app.datastore().table('Trials').updateRow({ ROWID: String(body.id), Outcome: body.outcome });
      await audit(app, me, me.academyId, 'trial', 'trials', body.id, body.outcome === 'no' ? 'not joining' : 'open again');
      return send(200, { ok: true });
    }

    if (path === 'trial/delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const x = (await query(zcql, `SELECT ${TRIAL_COLS} FROM Trials WHERE Trials.ROWID = ${num(body.id)} AND Trials.AcademyId = ${num(me.academyId)}`))[0];
      if (!x) return send(404, { error: 'gone', message: 'Trial not found' });
      if (x.PlayerId) {
        const [cls, marks] = await Promise.all([loadClass(zcql, me.academyId, sid(x.ClassId)), query(zcql,
          `SELECT Attendance.ROWID FROM Attendance WHERE Attendance.AcademyId = ${num(me.academyId)} AND Attendance.ClassId = ${num(x.ClassId)}
             AND Attendance.SessionDate = ${num(x.SessionDate)} AND Attendance.PlayerId = ${num(x.PlayerId)}`)]);
        /* a mark belongs to the class once they have a seat in it */
        if (!cls || !cls.playerIds.includes(sid(x.PlayerId))) await dropRows(app, 'Attendance', marks.map((a) => sid(a.ROWID)));
      }
      await app.datastore().table('Trials').deleteRow(String(body.id));
      await audit(app, me, me.academyId, 'trial', 'trials', body.id, 'removed');
      return send(200, { ok: true });
    }

    /* ── one player's history: a year of attendance, make-ups, levels, notes
       and (owners and coordinators only) payments. Read on demand when a
       player card opens, so the planner's opening load stays the same. */
    if (path === 'player/history') {
      const acc = await playerAccess(zcql, me, body.id);
      if (!acc.found) return send(404, { error: 'Player not found' });
      if (acc.level === 'none') return send(403, { error: 'not-your-player', message: 'This player is not in your classes.' });
      const pid = num(body.id), where = `AcademyId = ${num(me.academyId)} AND`;
      const since = S.addDays(S.todayIn(academy.timezone), -365);
      const [marks, credits, notes, charges] = await Promise.all([
        query(zcql, `SELECT Attendance.ROWID, Attendance.ClassId, Attendance.SessionDate, Attendance.Status FROM Attendance
                     WHERE Attendance.${where} Attendance.PlayerId = ${pid} AND Attendance.SessionDate >= ${since}`),
        acc.level === 'full' ? query(zcql, `SELECT Makeups.ROWID, Makeups.PlayerId, Makeups.FromClassId, Makeups.FromDate,
                     Makeups.Reason, Makeups.ClosureId, Makeups.Status, Makeups.ToClassId, Makeups.ToDate, Makeups.ExpiresOn
                     FROM Makeups WHERE Makeups.${where} Makeups.PlayerId = ${pid} AND Makeups.FromDate >= ${since}`) : [],
        query(zcql, `SELECT PlayerNotes.ROWID, PlayerNotes.Kind, PlayerNotes.Body, PlayerNotes.ClassId, PlayerNotes.SessionDate,
                     PlayerNotes.NotedOn, PlayerNotes.AuthorEmail, PlayerNotes.AuthorName, PlayerNotes.CREATEDTIME
                     FROM PlayerNotes WHERE PlayerNotes.${where} PlayerNotes.PlayerId = ${pid}`),
        acc.level === 'full' ? query(zcql, `SELECT Charges.ROWID, Charges.PlayerId, Charges.PlayerName, Charges.Period, Charges.Kind,
                     Charges.Description, Charges.Amount, Charges.Status, Charges.DueOn, Charges.PaidOn, Charges.Method, Charges.Note
                     FROM Charges WHERE Charges.${where} Charges.PlayerId = ${pid}`) : []
      ]);
      const parts = !charges.length ? [] : await partsWhere(zcql, me.academyId, `PartPayments.Period >= ${Math.min(...charges.map((c) => num(c.Period)))}`);
      const own = acc.own;   // a coach sees marks from their own classes only
      return send(200, {
        attendance: marks.filter((a) => !own || own.has(sid(a.ClassId)))
          .map((a) => ({ id: sid(a.ROWID), classId: sid(a.ClassId), date: S.ymd(a.SessionDate), status: a.Status }))
          .sort((a, b) => (a.date < b.date ? 1 : -1)),
        makeups: credits.map(mapMakeup),
        /* coach notes are for staff who teach or run the academy, not viewers */
        notes: notes.filter((n) => acc.level !== 'viewer' || n.Kind === 'level')
          .sort((a, b) => (String(a.CREATEDTIME) < String(b.CREATEDTIME) ? 1 : -1)).map((n) => mapNote(n, me)),
        charges: charges.map((c) => mapCharge(c, parts)).sort((a, b) => (a.period < b.period ? 1 : -1))
      });
    }

    /* A note about a player: owners and coordinators, or a coach about a
       player in their classes. The text never goes into the audit log. */
    if (path === 'note') {
      const text = String(body.body || '').trim();
      if (!text) return send(400, { error: 'empty', message: 'Write something first.' });
      const acc = await playerAccess(zcql, me, body.playerId);
      if (!acc.found) return send(404, { error: 'Player not found' });
      if (acc.level !== 'full' && acc.level !== 'coach') return send(403, READ_ONLY);
      let classId = null, n = null;
      if (body.classId) {
        const cls = await loadClass(zcql, me.academyId, body.classId);
        if (cls && (acc.level === 'full' || acc.own.has(cls.id))) { classId = cls.id; n = S.dint(body.date) || null; }
      }
      const row = await addNote(app, me, body.playerId, 'note', text, classId, n, S.todayIn(academy.timezone));
      const id = sid(row && (row.ROWID || row.rowid));
      await audit(app, me, me.academyId, 'note', 'players', body.playerId, 'note added');
      return send(200, { id });
    }

    if (path === 'note/delete') {
      const rows = await query(zcql, `SELECT PlayerNotes.ROWID, PlayerNotes.Kind, PlayerNotes.AuthorEmail, PlayerNotes.PlayerId
        FROM PlayerNotes WHERE PlayerNotes.ROWID = ${num(body.id)} AND PlayerNotes.AcademyId = ${num(me.academyId)}`);
      if (!rows.length) return send(404, { error: 'Note not found' });
      if (rows[0].Kind !== 'note') return send(400, { error: 'history', message: 'Level history is kept.' });
      if (!canWrite(me) && rows[0].AuthorEmail !== me.email) return send(403, READ_ONLY);
      await app.datastore().table('PlayerNotes').deleteRow(String(body.id));
      await audit(app, me, me.academyId, 'note', 'players', sid(rows[0].PlayerId), 'note deleted');
      return send(200, { ok: true });
    }

    /* What each coach gave in a month, session by session. Read on demand;
       it is what coaches are paid by, so owners and coordinators only. */
    if (path === 'coach/hours') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const period = F.pint(body.period);
      if (!period) return send(400, { error: 'bad-period', message: 'Check the month.' });
      const from = period * 100 + 1, to = S.addDays(F.addMonths(period, 1) * 100 + 1, -1);
      const [g, pay] = await Promise.all([givenBetween(zcql, me.academyId, academy, from, to), coachPay(zcql, me.academyId, period)]);
      const marked = new Set(g.marks.map((a) => `${a.classId}|${a.date}`)), names = g.coachNames;
      const cut = S.keepCutoff(academy.rules, g.today);
      return send(200, {
        period: F.pstr(period), incomplete: !!cut && from <= cut,
        rates: [...new Set(pay.rates.map((x) => x.coachId))].map((id) => ({ coachId: id, rate: F.rateIn(pay.rates, id, period) })).filter((x) => x.rate !== null),
        paid: pay.paid.map((x) => Object.assign(x, { coach: names[x.coachId] || x.coach })).sort((a, b) => (a.paidOn < b.paidOn ? -1 : 1)),
        sessions: g.given
          .map((x) => ({ classId: x.classId, venueId: x.venueId, date: S.ymd(x.date), start: x.start, duration: x.duration, done: x.done,
            coachId: x.coachId, coach: names[x.coachId] || x.coachName, insteadOf: x.insteadOf ? names[x.insteadOf] || x.insteadOfName || '—' : '',
            marked: marked.has(`${x.classId}|${x.date}`) }))
      });
    }

    /* A coach's rate per hour, from a month on (or since always). Later
       changes are replaced; the months before keep the rate they had. */
    if (path === 'coach/rate') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const rate = F.money(body.rate), from = body.from ? F.pint(body.from) : 0, table = app.datastore().table('CoachRates');
      if (!(rate >= 0) || rate > 10000 || body.rate === null || body.rate === '') return send(400, { error: 'bad-amount', message: 'Check the amount.' });
      if (body.from && !from) return send(400, { error: 'bad-period', message: 'Check the month.' });
      await coachNamed(zcql, me.academyId, body.coachId);
      const id = sid(body.coachId), later = async () => (await coachPay(zcql, me.academyId, 0)).rates.filter((x) => x.coachId === id && x.from >= from).map((x) => x.id);
      const old = await later();
      await table.insertRow({ AcademyId: me.academyId, CoachId: id, FromPeriod: from, Rate: rate });
      await dropRows(app, 'CoachRates', old);
      /* set twice at the same moment: one stays, the same whoever looks */
      const lower = (a, b) => a.length - b.length || (a < b ? -1 : 1);
      await dropRows(app, 'CoachRates', (await later()).sort(lower).slice(1));
      await audit(app, me, me.academyId, 'coach-pay', 'coaches', id, `${rate} an hour${from ? ` from ${F.pstr(from)}` : ''}`);
      return send(200, { ok: true });
    }

    /* Money paid to a coach for a month. `seen` is what the screen showed as
       already paid: when somebody else has just paid, nothing is written. */
    if (path === 'coach/pay') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const period = F.pint(body.period), amount = F.money(body.amount);
      const ch = F.statusChange('paid', body.method, S.dint(body.paidOn), S.todayIn(academy.timezone));
      if (!period) return send(400, { error: 'bad-period', message: 'Check the month.' });
      if (!(amount > 0) || amount > 100000) return send(400, { error: 'bad-amount', message: 'Check the amount.' });
      if (!ch) return send(400, { error: 'bad-payment', message: 'Check the payment method and date.' });
      const name = await coachNamed(zcql, me.academyId, body.coachId), id = sid(body.coachId), seen = F.money(body.seen || 0);
      const paid = async () => F.paidParts((await coachPay(zcql, me.academyId, period)).paid.filter((x) => x.coachId === id));
      const TAKEN = { error: 'coach-paid', message: 'Someone else has just recorded a payment to this coach.' };
      if (await paid() !== seen) return send(409, TAKEN);
      const row = await app.datastore().table('CoachPayments').insertRow({ AcademyId: me.academyId, CoachId: id, CoachName: String(name || '').slice(0, 255),
        Period: period, Amount: amount, Method: ch.Method, PaidOn: ch.PaidOn });
      if (await paid() !== F.money(seen + amount)) {
        await dropRows(app, 'CoachPayments', [sid(row && (row.ROWID || row.rowid))]);
        return send(409, TAKEN);
      }
      await audit(app, me, me.academyId, 'coach-pay', 'coaches', id, `paid ${amount} for ${F.pstr(period)} · ${ch.Method} · ${S.ymd(ch.PaidOn)}`);
      return send(200, { ok: true });
    }
    if (path === 'coach/pay/delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      await assertOwned(zcql, 'CoachPayments', body.id, me.academyId);
      await dropRows(app, 'CoachPayments', [String(body.id)]);
      await audit(app, me, me.academyId, 'coach-pay', 'coaches', null, 'payment removed');
      return send(200, { ok: true });
    }

    /* One month in numbers, next to the month before it: what was given, who
       came, seats, players, money. Owners and coordinators only. */
    if (path === 'month/summary') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const period = F.pint(body.period), today = S.todayIn(academy.timezone);
      if (!period || period > F.periodOf(today)) return send(400, { error: 'bad-period', message: 'Check the month.' });
      const prev = F.addMonths(period, -1), lastOf = (p) => S.addDays(F.addMonths(p, 1) * 100 + 1, -1);
      const from = prev * 100 + 1, to = lastOf(period), own = (t) => `${t}.AcademyId = ${num(me.academyId)}`;
      const [g, since, enrols, past, charges, paid, trials, players, partsIn] = await Promise.all([
        givenBetween(zcql, me.academyId, academy, from, to),
        seatsSince(app, zcql, me.academyId, today),
        query(zcql, `SELECT ClassEnrollments.ROWID, ClassEnrollments.ClassId, ClassEnrollments.PlayerId, ClassEnrollments.Status,
                            ClassEnrollments.CREATEDTIME FROM ClassEnrollments WHERE ${own('ClassEnrollments')}`),
        query(zcql, `SELECT SeatHistory.ROWID, SeatHistory.PlayerId, SeatHistory.ClassId, SeatHistory.FromDate, SeatHistory.ToDate
                     FROM SeatHistory WHERE ${own('SeatHistory')} AND SeatHistory.ToDate >= ${S.addDays(from, -1)}`),
        query(zcql, `SELECT ${CHARGE_COLS} FROM Charges WHERE ${own('Charges')} AND Charges.Period >= ${prev} AND Charges.Period <= ${period}`),
        query(zcql, `SELECT ${CHARGE_COLS} FROM Charges WHERE ${own('Charges')} AND Charges.PaidOn >= ${from} AND Charges.PaidOn <= ${to}`),
        query(zcql, `SELECT ${TRIAL_COLS} FROM Trials WHERE ${own('Trials')} AND Trials.SessionDate >= ${from} AND Trials.SessionDate <= ${to}`),
        query(zcql, `SELECT Players.ROWID, Players.Name FROM Players WHERE ${own('Players')}`),
        partsWhere(zcql, me.academyId, `PartPayments.PaidOn >= ${from} AND PartPayments.PaidOn <= ${to}`)
      ]);
      const facts = {}; g.classes.forEach((k) => { facts[k.classId] = k; });
      const seats = past.filter((x) => num(x.PlayerId)).map((x) => ({ playerId: sid(x.PlayerId), classId: sid(x.ClassId), from: num(x.FromDate), to: num(x.ToDate) }))
        .concat(enrols.filter((e) => (!e.Status || e.Status === 'active') && facts[sid(e.ClassId)]).map((e) => ({ playerId: sid(e.PlayerId), classId: sid(e.ClassId),
          from: versionFrom(facts[sid(e.ClassId)], [], e.CREATEDTIME), to: S.OPEN_END })));
      const money = {}; charges.concat(paid).forEach((c) => { money[sid(c.ROWID)] = { period: num(c.Period), status: c.Status, amount: num(c.Amount), paidOn: num(c.PaidOn), parts: [] }; });
      /* part payments: every one of these charges, and any made in these
         months for a charge of another */
      const pays = Object.values(money), partsOf = !pays.length ? [] : await partsWhere(zcql, me.academyId, `PartPayments.Period >= ${Math.min(...pays.map((c) => c.period))}`);
      const seenParts = new Set();
      partsOf.concat(partsIn).forEach((x) => {
        const id = sid(x.ChargeId), part = sid(x.ROWID);
        if (seenParts.has(part)) return; seenParts.add(part);
        (money[id] = money[id] || { period: num(x.Period), status: '', amount: 0, paidOn: 0, parts: [] }).parts.push({ amount: num(x.Amount), paidOn: num(x.PaidOn) });
      });
      const names = {}; players.forEach((x) => { names[sid(x.ROWID)] = x.Name; });
      const cut = S.keepCutoff(academy.rules, today);
      const month = (p) => {
        const m = S.monthSummary({ from: p * 100 + 1, to: lastOf(p), today, given: g.given, cancelled: g.cancelled, marks: g.marks, seats, since,
          charges: Object.values(money), period: p, trials: trials.map((x) => ({ playerId: x.PlayerId ? sid(x.PlayerId) : null, classId: sid(x.ClassId), date: num(x.SessionDate), outcome: x.Outcome || '' })) });
        /* a player since deleted is a number with no name */
        const who = (ids) => ids.map((id) => ({ id: names[id] ? id : '', name: names[id] || '' })).sort((a, b) => a.name.localeCompare(b.name));
        if (m.players) m.players = Object.assign(m.players, { joined: who(m.players.joined), left: who(m.players.left) });
        return Object.assign(m, { incomplete: !!cut && p * 100 + 1 <= cut });
      };
      return send(200, { period: F.pstr(period), before: F.pstr(prev), since: S.ymd(since), current: period === F.periodOf(today),
                         month: month(period), previous: month(prev) });
    }

    /* ── fees ──
       Money is owner/coordinator business: coaches and viewers neither see
       nor touch it (viewFor sends them no charges). */
    if (path === 'fees/generate') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const period = F.pint(body.period);
      if (!period) return send(400, { error: 'bad-period', message: 'Check the month.' });
      return send(200, await makeMonth(app, zcql, me, academy, period));
    }

    /* A one-off charge (tournament, racket, private lesson), or editing the
       amount, description or due day of any charge. */
    if (path === 'charge') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const c = body.charge || {};
      const amount = Number(c.amount);
      if (!(amount > 0) || amount > 100000) return send(400, { error: 'bad-amount', message: 'Check the amount.' });
      const dueOn = S.dint(c.dueOn);
      if (!dueOn) return send(400, { error: 'bad-dates', message: 'Check the dates.' });
      const description = String(c.description || '').trim().slice(0, 255);
      if (c.id) {
        const now = await chargeNow(zcql, me.academyId, c.id), got = F.paidParts(now.parts);
        if (F.money(amount) < got) return send(400, { error: 'below-paid', message: 'More than that is already paid.' });
        /* brought down to what was already paid: nothing is left to pay */
        if (now.status === 'paid' && F.money(amount) !== now.amount && (await invoicesWhere(zcql, me.academyId, `Invoices.ChargeId = ${num(c.id)}`)).some((x) => LIVE.includes(x.Status))) {
          return send(409, { error: 'invoiced-keep', message: 'An invoice was issued for this charge. Undo the payment first.' });
        }
        const last = now.parts[now.parts.length - 1], settled = now.status === 'due' && got > 0 && F.money(amount) === got;
        await app.datastore().table('Charges').updateRow(Object.assign({ ROWID: String(c.id), Amount: F.money(amount), Description: description, DueOn: dueOn },
          settled ? { Status: 'paid', Method: last.method, PaidOn: S.dint(last.paidOn) } : {}));
        await audit(app, me, me.academyId, 'charge', 'charges', c.id, `edited · ${F.money(amount)} · due ${S.ymd(dueOn)}`);
        return send(200, { id: sid(c.id) });
      }
      if (!description) return send(400, { error: 'bad-description', message: 'Say what the charge is for.' });
      const pl = await query(zcql, `SELECT Players.ROWID, Players.Name FROM Players
                                    WHERE Players.ROWID = ${num(c.playerId)} AND Players.AcademyId = ${num(me.academyId)}`);
      if (!pl.length) return send(404, { error: 'Player not found' });
      const row = await app.datastore().table('Charges').insertRow({
        AcademyId: me.academyId, PlayerId: sid(pl[0].ROWID), PlayerName: String(pl[0].Name || '').slice(0, 255),
        Period: F.periodOf(dueOn), Kind: 'other', Description: description, Amount: F.money(amount), Status: 'due', DueOn: dueOn });
      const id = sid(row && (row.ROWID || row.rowid));
      await audit(app, me, me.academyId, 'charge', 'charges', id, `${description} · ${F.money(amount)}`);
      return send(200, { id });
    }

    /* Paid (how and when), back to due, or waived. */
    if (path === 'charge/status') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const was = await chargeNow(zcql, me.academyId, body.id);
      const ch = F.statusChange(body.status, body.method, S.dint(body.paidOn), S.todayIn(academy.timezone));
      if (!ch) return send(400, { error: 'bad-payment', message: 'Check the payment method and date.' });
      const credits = was.status === 'paid' && ch.Status !== 'paid' ? await undoInvoices(app, zcql, academy, body.id, 0, body.credit === true) : 0;
      await app.datastore().table('Charges').updateRow(Object.assign({ ROWID: String(body.id) }, ch));
      await audit(app, me, me.academyId, 'payment', 'charges', body.id,
        ch.Status === 'paid' ? `paid · ${ch.Method} · ${S.ymd(ch.PaidOn)}` : ch.Status + (credits ? ' · with a credit note' : ''));
      if (ch.Status === 'paid' && was.status !== 'paid') await queueSafely([{ charge: was, partId: 0, amount: F.money(was.amount - F.paidParts(was.parts)) }]);
      return send(200, { ok: true });
    }

    /* Money received: one payment, over one charge or several, in full or in
       part. What settles a charge marks it paid; anything less is kept as a
       part payment, and the charge stays due for the rest. */
    if (path === 'payment') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const ch = F.statusChange('paid', body.method, S.dint(body.paidOn), S.todayIn(academy.timezone));
      if (!ch) return send(400, { error: 'bad-payment', message: 'Check the payment method and date.' });
      const items = Array.isArray(body.items) ? body.items.slice(0, 31) : [], owedBy = {}, before = {};
      (await Promise.all(items.map((x) => chargeNow(zcql, me.academyId, x && x.chargeId)))).forEach((c) => {
        before[c.id] = c; owedBy[c.id] = F.owed(c, c.parts);
      });
      const plan = F.planPayment(items, owedBy);
      if (plan === 'charge-changed') throw refuse(409, plan, 'Someone else has just changed this charge.');
      if (typeof plan === 'string') return send(400, { error: plan, message: 'Check the amount.' });
      let done = 0, lost = 0; const taken = [];
      for (const x of plan) {
        const table = app.datastore().table(x.settles ? 'Charges' : 'PartPayments');
        const row = x.settles ? await table.updateRow(Object.assign({ ROWID: x.chargeId }, ch))
          : await table.insertRow({ AcademyId: me.academyId, ChargeId: x.chargeId, Period: F.pint(before[x.chargeId].period),
              Amount: x.amount, Method: ch.Method, PaidOn: ch.PaidOn });
        /* two people may be taking money for the same charge at once: nothing
           is kept that comes to more than was owed */
        const now = await chargeNow(zcql, me.academyId, x.chargeId), got = F.paidParts(now.parts);
        if (x.settles ? got !== F.paidParts(before[x.chargeId].parts) : now.status !== 'due' || got > now.amount) {
          if (x.settles) await table.updateRow({ ROWID: x.chargeId, Status: 'due', Method: null, PaidOn: null });
          else await dropRows(app, 'PartPayments', [sid(row && (row.ROWID || row.rowid))]);
          lost++; continue;
        }
        if (!x.settles && got === now.amount) await app.datastore().table('Charges').updateRow(Object.assign({ ROWID: x.chargeId }, ch));
        done = F.money(done + x.amount);
        taken.push({ charge: before[x.chargeId], partId: x.settles ? 0 : sid(row && (row.ROWID || row.rowid)), amount: x.amount });
      }
      if (done) await audit(app, me, me.academyId, 'payment', 'charges', plan[0].chargeId,
        `received ${done} · ${ch.Method} · ${S.ymd(ch.PaidOn)} · ${plan.length} charge(s)${plan.some((x) => !x.settles) ? ' · part' : ''}`);
      if (taken.length) await queueSafely(taken);
      if (lost) throw refuse(409, 'charge-changed', 'Someone else has just changed this charge.');
      return send(200, { received: done });
    }

    /* A part payment entered by mistake. The payment that settled a charge is
       taken back first, by putting the charge back to due. */
    if (path === 'payment/delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const [part] = await partsWhere(zcql, me.academyId, `PartPayments.ROWID = ${num(body.id)}`);
      if (!part) return send(404, { error: 'gone', message: 'Not found' });
      if ((await chargeNow(zcql, me.academyId, part.ChargeId)).status === 'paid') return send(409, { error: 'settled', message: 'The charge is paid.' });
      const credits = await undoInvoices(app, zcql, academy, part.ChargeId, sid(part.ROWID), body.credit === true);
      await dropRows(app, 'PartPayments', [sid(part.ROWID)]);
      await audit(app, me, me.academyId, 'payment', 'charges', part.ChargeId, `part payment removed · ${F.money(part.Amount)}${credits ? ' · with a credit note' : ''}`);
      return send(200, { ok: true });
    }

    /* ── class packs ── A number of classes sold together, counted down from
       attendance. Its price is an ordinary charge, paid like any other. */
    if (path === 'pack') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const today = S.todayIn(academy.timezone), size = num(body.size), price = F.money(body.price), from = S.dint(body.from) || today;
      const to = body.to ? S.dint(body.to) : S.OPEN_END;
      if (!(size >= 1 && size <= 200) || Math.round(size) !== size) return send(400, { error: 'bad-size', message: 'Check the number of classes.' });
      if (!(price >= 0) || price > 100000) return send(400, { error: 'bad-amount', message: 'Check the amount.' });
      if (!to || to < from) return send(400, { error: 'bad-dates', message: 'Check the dates.' });
      const pl = (await query(zcql, `SELECT Players.ROWID, Players.Name FROM Players WHERE Players.ROWID = ${num(body.playerId)} AND Players.AcademyId = ${num(me.academyId)}`))[0];
      if (!pl) return send(404, { error: 'gone', message: 'Player not found' });
      const pid = sid(pl.ROWID), mine = () => readPacks(zcql, me.academyId, academy.rules, today, pid), before = await mine();
      const TAKEN = { error: 'pack-sold', message: 'Someone else has just sold this player a pack.' };
      if (before.length !== num(body.seen)) return send(409, TAKEN);
      const idOf = (row) => sid(row && (row.ROWID || row.rowid));
      const chargeId = !price ? 0 : idOf(await app.datastore().table('Charges').insertRow({ AcademyId: me.academyId, PlayerId: pid, PlayerName: String(pl.Name || '').slice(0, 255),
        Period: F.periodOf(today), Kind: 'other', Description: `pack/${size}`, Amount: price, Status: 'due', DueOn: today }));
      const id = idOf(await app.datastore().table('Packs').insertRow({ AcademyId: me.academyId, PlayerId: pid, Size: size, FromDate: from, ToDate: to, ChargeId: chargeId, EndedOn: 0 }));
      if ((await mine()).length !== before.length + 1) {
        await dropRows(app, 'Packs', [id]); if (chargeId) await dropRows(app, 'Charges', [chargeId]);
        return send(409, TAKEN);
      }
      /* one used up or out of date is over: the new one takes its place */
      for (const k of before.filter((x) => x.state === 'used' || x.state === 'expired')) {
        await app.datastore().table('Packs').updateRow({ ROWID: k.id, EndedOn: k.fullOn || k.to });
      }
      await audit(app, me, me.academyId, 'pack', 'packs', id, `${size} classes · ${price}`);
      return send(200, { id });
    }
    /* Back to monthly fees, or stopped for good. */
    if (path === 'pack/end') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      await assertOwned(zcql, 'Packs', body.id, me.academyId);
      await app.datastore().table('Packs').updateRow({ ROWID: String(body.id), EndedOn: S.todayIn(academy.timezone) });
      await audit(app, me, me.academyId, 'pack', 'packs', body.id, 'ended');
      return send(200, { ok: true });
    }
    /* Sold by mistake: goes with its charge, unless money came in for it. */
    if (path === 'pack/delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const k = (await query(zcql, `SELECT ${PACK_COLS} FROM Packs WHERE Packs.ROWID = ${num(body.id)} AND Packs.AcademyId = ${num(me.academyId)}`))[0];
      if (!k) return send(404, { error: 'gone', message: 'Not found' });
      const charge = num(k.ChargeId) ? await chargeNow(zcql, me.academyId, k.ChargeId).catch((e) => { if (e.status === 404) return null; throw e; }) : null;
      if (charge && (charge.status === 'paid' || charge.parts.length)) return send(409, { error: 'pack-paid', message: 'This pack has payments. Undo them first.' });
      await dropRows(app, 'Packs', [sid(k.ROWID)]);
      if (charge) await dropRows(app, 'Charges', [charge.id]);
      await audit(app, me, me.academyId, 'pack', 'packs', body.id, 'removed');
      return send(200, { ok: true });
    }

    /* ── the invoicing app ── Bandeja issues nothing itself: the academy signs
       in to its own app, and says once how its classes are taxed. */
    if (path === 'invoicing/connect') {
      if (!isOwner(me)) return send(403, OWNER_ONLY);
      const url = I.cleanUrl(body.url), row = await appRow(zcql, me.academyId, true);
      if (!url) return send(400, { error: 'app-address', message: 'Check the address.' });
      const state = `bdj.${num(me.academyId)}.${crypto.randomBytes(18).toString('base64url')}`;
      const start = await MCP.begin(url, { redirect: APP_URL, clientDoc: CLIENT_DOC, state }).catch((e) => { throw appRefusal(e); });
      const box = row ? parseObj(row.Secrets) : {}, table = app.datastore().table('InvoiceApps');
      box.next = Object.assign({ url, at: Date.now() }, start.keep);
      if (row) await table.updateRow({ ROWID: sid(row.ROWID), Secrets: secretText(box) });
      else await table.insertRow({ AcademyId: me.academyId, Url: url, App: '', Status: 'connecting', Info: '{}', Options: '{}', Secrets: secretText(box), ConnectedBy: me.email });
      return send(200, { go: start.go });
    }
    if (path === 'invoicing/finish') {
      if (!isOwner(me)) return send(403, OWNER_ONLY);
      const row = await appRow(zcql, me.academyId, true), box = row ? parseObj(row.Secrets) : {}, k = box.next;
      if (!k || !body.state || k.state !== String(body.state) || k.at < Date.now() - 1800000 || (body.iss && k.issuer && body.iss !== k.issuer)) {
        return send(409, { error: 'app-late', message: 'That sign-in is no longer valid. Start again.' });
      }
      const table = app.datastore().table('InvoiceApps');
      try {
        /* the code works once: whatever happens next, this attempt is over */
        const now = await MCP.finish(k, String(body.code || ''));
        const conv = await MCP.open(k.url, now, async (s) => { Object.assign(now, s); });
        const key = I.recognise(await conv.tools());
        if (!key) throw refuse(409, 'app-unknown', 'Bandeja does not know how to issue invoices with this app yet.');
        const setup = await readSetup(conv, key), was = parseObj(row.Info);
        /* the same company as before keeps the choices already made */
        const same = row.App === key && was.taxId && was.taxId === setup.taxId;
        await table.updateRow({ ROWID: sid(row.ROWID), Url: k.url, App: key, Status: 'ready', Secrets: secretText({ now }), ConnectedBy: me.email,
          Info: JSON.stringify({ account: setup.account, taxId: setup.taxId, series: setup.series, warnings: setup.warnings }), Options: same ? row.Options : '{}' });
        await audit(app, me, me.academyId, 'invoicing', 'academy', me.academyId, `${I.APPS[key].name} connected`);
        return send(200, { app: I.APPS[key].name, setup: !(same && parseObj(row.Options).tax) });
      } catch (e) {
        delete box.next;
        if (row.App) await table.updateRow({ ROWID: sid(row.ROWID), Secrets: secretText(box) });
        else await dropRows(app, 'InvoiceApps', [sid(row.ROWID)]);
        throw appRefusal(e);
      }
    }
    /* What the app offers now (its VAT rates, its series), for the choices. */
    if (path === 'invoicing/setup' || path === 'invoicing/options') {
      if (!isOwner(me)) return send(403, OWNER_ONLY);
      const row = await appRow(zcql, me.academyId, true), table = app.datastore().table('InvoiceApps');
      if (!mapApp(row)) return send(409, { error: 'app-signed-out', message: 'Connect the invoicing app first.' });
      const setup = await openInvoiceApp(app, row).then((c) => readSetup(c, row.App)).catch(async (e) => {
        if (e.mcp === 'signed-out' && row.Status !== 'signed-out') { await table.updateRow({ ROWID: sid(row.ROWID), Status: 'signed-out' }); await bumpRevision(app, me.academyId); }
        throw appRefusal(e);
      });
      const info = JSON.stringify({ account: setup.account, taxId: setup.taxId, series: setup.series, warnings: setup.warnings });
      if (path === 'invoicing/setup') {
        if (info !== row.Info || row.Status !== 'ready') { await table.updateRow({ ROWID: sid(row.ROWID), Info: info, Status: 'ready' }); await bumpRevision(app, me.academyId); }
        return send(200, Object.assign({ options: mapApp(row).options }, setup));
      }
      if (F.feeRules(academy.rules).feeCurrency !== 'EUR' && I.APPS[row.App].country === 'PT') return send(409, { error: 'app-currency', message: 'This app issues in euros.' });
      const options = I.cleanOptions(body.options, setup);
      if (!options) return send(400, { error: 'bad-vat', message: 'Choose the VAT, and the reason when there is none.' });
      await table.updateRow({ ROWID: sid(row.ROWID), Info: info, Status: 'ready', Options: JSON.stringify(options) });
      await audit(app, me, me.academyId, 'invoicing', 'academy', me.academyId, `VAT ${options.tax.name}${options.tax.exemption ? ' ' + options.tax.exemption : ''} · ${options.auto ? 'automatic' : 'by hand'}`);
      return send(200, { ok: true });
    }
    if (path === 'invoicing/disconnect') {
      if (!isOwner(me)) return send(403, OWNER_ONLY);
      const row = await appRow(zcql, me.academyId);
      if (row) await withInvoiceLock(app, zcql, me.academyId, async () => {
        for (const x of await invoicesWhere(zcql, me.academyId, `Invoices.Status = 'queued'`)) {
          if (x.Kind === 'invoice') await app.datastore().table('Invoices').updateRow({ ROWID: sid(x.ROWID), Status: 'cancelled' });
        }
        await dropRows(app, 'InvoiceApps', [sid(row.ROWID)]);
      });
      await audit(app, me, me.academyId, 'invoicing', 'academy', me.academyId, 'disconnected');
      return send(200, { ok: true });
    }

    /* ── invoices ── */
    if (path === 'invoice/issue') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const c = await chargeNow(zcql, me.academyId, body.chargeId), part = body.partId ? c.parts.find((x) => x.id === String(body.partId)) : null;
      if (body.partId ? !part : c.status !== 'paid') return send(409, { error: 'charge-changed', message: 'There is no such payment.' });
      const a = mapApp(await appRow(zcql, me.academyId));
      if (!a || !a.options) return send(409, { error: a ? 'bad-vat' : 'app-missing', message: 'Connect the invoicing app first.' });
      await queueInvoices(app, zcql, academy, [{ charge: c, partId: part ? part.id : 0, amount: part ? part.amount : F.money(c.amount - F.paidParts(c.parts)) }], true);
      await bumpRevision(app, me.academyId);
      return send(200, { ok: true });
    }
    if (path === 'invoice/run') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      return send(200, await runInvoices(app, zcql, me, academy));
    }
    /* One the app refused, tried again with today's choices and buyer. */
    if (path === 'invoice/retry') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      await withInvoiceLock(app, zcql, me.academyId, async () => {
        const x = (await invoicesWhere(zcql, me.academyId, `Invoices.ROWID = ${num(body.id)}`))[0];
        if (!x || x.Status !== 'failed') throw refuse(409, 'charge-changed', 'Someone else has just changed this.');
        const o = (mapApp(await appRow(zcql, me.academyId)) || {}).options;
        const line = x.Kind === 'invoice' && o ? I.lineFor(await chargeNow(zcql, me.academyId, x.ChargeId), o, academy.language) : null;
        await app.datastore().table('Invoices').updateRow(Object.assign({ ROWID: sid(x.ROWID), Status: 'queued', Problem: '' },
          line ? { Tax: JSON.stringify(line.tax), Item: line.item, Detail: line.detail, Buyer: '' } : {}));
      });
      await bumpRevision(app, me.academyId);
      return send(200, { ok: true });
    }
    /* The app's own link to the document, asked for when someone opens it. */
    if (path === 'invoice/pdf') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const x = (await invoicesWhere(zcql, me.academyId, `Invoices.ROWID = ${num(body.id)}`))[0], row = await appRow(zcql, me.academyId, true);
      if (!x || !x.DocId) return send(404, { error: 'gone', message: 'Not found' });
      const a = mapApp(row);
      if (!a || a.status !== 'ready' || (x.Account && a.taxId !== x.Account)) return send(409, { error: 'app-signed-out', message: 'Connect the invoicing app again first.' });
      const said = await openInvoiceApp(app, row).then((c) => c.call(I.APPS[row.App].pdf(x.Kind === 'credit' ? 'credit' : 'invoice', x.DocId))).catch((e) => { throw appRefusal(e); });
      const url = /https:\/\/[^\s"'<>\\]+/.exec(typeof said === 'string' ? said : JSON.stringify(said || ''));
      return url ? send(200, { url: url[0] }) : send(409, { error: 'app-odd', message: 'The app gave no document.' });
    }

    if (path === 'charge/delete') {
      if (!canWrite(me)) return send(403, READ_ONLY);
      const gone = await chargeNow(zcql, me.academyId, body.id);
      await undoInvoices(app, zcql, academy, body.id, null, false).catch((e) => { throw e.code === 'invoiced' ? refuse(409, 'invoiced-keep', 'An invoice was issued for this charge. Undo the payment first.') : e; });
      await dropRows(app, 'PartPayments', gone.parts.map((x) => x.id));
      await app.datastore().table('Charges').deleteRow(String(body.id));
      await audit(app, me, me.academyId, 'charge', 'charges', body.id, 'deleted');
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
    const status = (error && error.status) || 500;
    if (error && error.status && error.code !== 'LIMIT') return send(status, { error: error.code, message: error.message });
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

/* for functions/background, which has no web address: never a path of the API */
exported.background = background;

module.exports = exported;
