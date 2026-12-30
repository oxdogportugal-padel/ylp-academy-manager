/* In-memory stand-in for zcatalyst-sdk-node, reproducing the behaviours that
   matter: ZCQL wraps rows under the table name, ids come back as strings, and
   registerUser sends an invite. */
const DB = {
  Academies: [], Clubs: [], Coaches: [], ClubCoaches: [], Players: [], Classes: [],
  ClassEnrollments: [], Requests: [], RequestWindows: [], AcademyUsers: [], PlatformAdmins: [], Feedback: [], AuditLog: [],
  Closures: [], Attendance: [], Makeups: [], Charges: [], PlayerNotes: [], CourtAllocations: [], CoachHours: [], Substitutions: [], ClassHistory: [], Trials: [], Pauses: [], SeatHistory: [], PartPayments: [], CoachRates: [], CoachPayments: [], Packs: [], InvoiceApps: [], Invoices: [], InvoiceLocks: [], AutoRuns: []
};
/* columns the live tables keep unique */
const UNIQUE = { Invoices: 'PayKey', InvoiceLocks: 'LockKey', AutoRuns: 'RunKey' };
let SEQ = 5361000000900000;
const USERS = [];
const RESETS = [];
const INVITES = [];
let CURRENT = null;                       // the signed-in user for this request

const ID_COLS = /(^ROWID$|Id$)/;
function wire(row) {
  const o = {};
  Object.keys(row).forEach((k) => {
    const v = row[k];
    o[k] = (v !== null && v !== undefined && ID_COLS.test(k)) ? String(v) : v;
  });
  return o;
}

function parse(sql) {
  const m = sql.replace(/\s+/g, ' ').trim()
    .match(/^SELECT (.+?) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY \w+\.(\w+)( DESC)?)? LIMIT (\d+), (\d+)$/i);
  if (!m) throw new Error('fake sdk cannot parse: ' + sql);
  return { cols: m[1].split(',').map((c) => c.trim().split('.').pop()),
           table: m[2], where: m[3] || null, order: m[4] || null, desc: !!m[5], offset: +m[6], limit: +m[7] };
}
function matches(row, where) {
  if (!where) return true;
  return where.split(/ AND /i).every((cond) => {
    const list = cond.trim().match(/^(?:\w+\.)?(\w+) (NOT )?IN \(([\d, ]+)\)$/i);
    if (list) return list[3].split(',').some((v) => v.trim() === String(row[list[1]])) !== !!list[2];
    const p = cond.trim().match(/^(?:\w+\.)?(\w+)\s*(>=|<=|=)\s*(.+)$/);
    if (!p) throw new Error('fake sdk cannot parse condition: ' + cond);
    const val = p[3].trim().replace(/^'|'$/g, '').replace(/''/g, "'");
    /* CREATEDTIME compares as a date and time (checked on the live project) */
    if (p[1] === 'CREATEDTIME') return p[2] === '<=' ? String(row[p[1]]) <= val : p[2] === '>=' ? String(row[p[1]]) >= val : String(row[p[1]]) === val;
    /* like ZCQL on an int column: >= and <= compare numbers */
    if (p[2] === '>=') return row[p[1]] !== null && row[p[1]] !== undefined && Number(row[p[1]]) >= Number(val);
    if (p[2] === '<=') return row[p[1]] !== null && row[p[1]] !== undefined && Number(row[p[1]]) <= Number(val);
    return String(row[p[1]]) === String(val);
  });
}

function table(name) {
  if (!DB[name]) throw new Error('fake sdk: unknown table ' + name);
  return {
    insertRow: async (row) => {
      const u = UNIQUE[name]; if (u && DB[name].some((x) => x[u] === row[u])) throw new Error('fake sdk: duplicate ' + u);
      const r = { ...row, ROWID: String(++SEQ), CREATEDTIME: new Date(Date.now() + SEQ % 1000).toISOString().replace('T', ' ').slice(0, 19) }; DB[name].push(r); return wire(r); },
    insertRows: async (rows) => {
      if (!Array.isArray(rows)) throw new Error('insertRows wants an array');
      const out = [];
      for (const row of rows) { const r = { ...row, ROWID: String(++SEQ), CREATEDTIME: new Date().toISOString().replace('T', ' ').slice(0, 19) }; DB[name].push(r); out.push(wire(r)); }
      return out;
    },
    updateRow: async (row) => {
      const hit = DB[name].find((r) => String(r.ROWID) === String(row.ROWID));
      if (!hit) throw new Error('no such row ' + row.ROWID);
      Object.assign(hit, row); return wire(hit);
    },
    deleteRow: async (id) => { DB[name] = DB[name].filter((r) => String(r.ROWID) !== String(id)); },
    deleteRows: async (ids) => {
      const set = ids.map(String);
      DB[name] = DB[name].filter((r) => !set.includes(String(r.ROWID)));
    }
  };
}

const adminApp = {
  zcql: () => ({
    executeZCQLQuery: async (sql) => {
      const qy = parse(sql);
      /* the real store promises no order between pages unless asked for one */
      if (qy.offset && !qy.order) throw new Error('fake sdk: paging without ORDER BY: ' + sql);
      const rows = DB[qy.table].filter((r) => matches(r, qy.where));
      if (qy.order) rows.sort((a, b) => String(a[qy.order]).localeCompare(String(b[qy.order]), 'en', { numeric: true }) * (qy.desc ? -1 : 1));
      return rows
        .slice(qy.offset, qy.offset + qy.limit)
        .map((r) => { const picked = {}; qy.cols.forEach((c) => { picked[c] = r[c]; });
                      return { [qy.table]: wire(picked) }; });
    }
  }),
  datastore: () => ({ table }),
  userManagement: () => ({
    getAllUsers: async () => USERS.slice(),
    registerUser: async (cfg, user) => {
      if (!cfg || cfg.zaid !== '30047977891') throw new Error('wrong or missing ZAID');
      if (!cfg.platform_type) throw new Error('platform_type is required');
      USERS.push({ email_id: user.email_id, user_id: String(++SEQ), is_confirmed: false });
      INVITES.push({ email: user.email_id, first: user.first_name, last: user.last_name, redirect: cfg.redirect_url });
      return { email_id: user.email_id };
    },
    deleteUser: async (id) => {
      const i = USERS.findIndex((u) => String(u.user_id) === String(id));
      if (i < 0) throw new Error('no such user ' + id);
      USERS.splice(i, 1); return true;
    },
    resetPassword: async (email, cfg) => {
      if (!cfg || !cfg.platform_type) throw new Error('platform_type is required');
      RESETS.push({ email, redirect: cfg.redirect_url }); return 'sent';
    }
  })
};
const userApp = { userManagement: () => ({ getCurrentUser: async () => CURRENT }) };

module.exports = {
  initialize: (_req, opts) => (opts && opts.scope === 'admin' ? adminApp : userApp),
  __test: { DB, USERS, INVITES, RESETS, setUser: (u) => { CURRENT = u; },
            reset: () => { Object.keys(DB).forEach((k) => { DB[k].length = 0; });
                           USERS.length = 0; INVITES.length = 0; RESETS.length = 0; CURRENT = null; } }
};
