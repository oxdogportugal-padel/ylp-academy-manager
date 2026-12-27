'use strict';
/**
 * Invoicing rules. Pure: no SDK, no HTTP, no database.
 *
 * Bandeja issues nothing itself. An academy connects its own invoicing app
 * through that app's MCP server, and every document is made there, by software
 * the tax authority certified. What differs between apps (which tool makes an
 * invoice, what it wants, how it answers) is one entry of APPS. An app whose
 * tools match no entry is refused: a tax document is never made by guessing
 * what a tool does.
 */

const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const sid = (v) => (v === null || v === undefined || v === '' ? null : String(v));

/* ── the address of an MCP server ── https, a public name, nothing else. The
   function checks where the name leads before every call (mcp.js). */
function cleanUrl(v) {
  let u; try { u = new URL(String(v || '').trim()); } catch (e) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
  if (!publicName(u.hostname)) return null;
  u.hash = '';
  return u.href.length > 255 ? null : u.href;
}
function publicName(h) {
  const n = String(h || '').toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9.-]+$/.test(n) || !/\.[a-z][a-z0-9-]+$/.test(n)) return false;
  return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|arpa)$/.test(n);
}
/* An address a public name must not lead to: this machine, a private network,
   a cloud's metadata service. */
function privateIp(ip) {
  const s = String(ip || '').toLowerCase();
  const m = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (m) {
    const a = +m[1], b = +m[2];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && +m[3] === 0))) || (a === 198 && (b === 18 || b === 19));
  }
  /* only global unicast (2000::/3) is public; ::ffff:hex forms are not needed */
  return !/^[23][0-9a-f]{0,3}:/.test(s);
}

/* ── reading an answer ── a tool answers with text, usually JSON. */
function payload(result) {
  if (!result) return null;
  if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
  const text = textOf(result);
  try { return JSON.parse(text); } catch (e) { return text; }
}
const textOf = (r) => ((r && r.content) || []).filter((c) => c && c.type === 'text').map((c) => c.text).join('\n');
/* The first object in an answer that has all these keys. */
function findWith(o, keys, depth) {
  if (!o || typeof o !== 'object' || (depth || 0) > 5) return null;
  if (!Array.isArray(o) && keys.every((k) => o[k] !== undefined && o[k] !== null)) return o;
  for (const v of Object.values(o)) { const hit = findWith(v, keys, (depth || 0) + 1); if (hit) return hit; }
  return null;
}

/* ── the apps ──
   needs:    tools it must have, and the arguments each must take.
   others:   entries give {tool, args} to call and a way to read the answer.
   Shapes below were read from the app's live server. */
const dmy = (n) => { const s = String(n); return `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}`; };
const IX_DRAFT = ['draft'], IX_DEAD = ['canceled', 'deleted'];
const APPS = {
  invoicexpress: {
    name: 'InvoiceXpress', url: 'https://mcp.invoicexpress.com/mcp', country: 'PT',
    needs: {
      create_invoice: ['type', 'date', 'client', 'items', 'reference', 'owner_invoice_id', 'tax_exemption_reason'],
      change_invoice_state: ['type', 'document_id', 'state'],
      list_invoices: ['reference', 'type'],
      get_invoice_pdf: ['document_id', 'type'],
      email_invoice: ['type', 'document_id', 'client'],
      list_taxes: [], list_sequences: [], get_account: [], list_tax_exemption_reasons: []
    },
    docType: { invoice: 'invoice_receipts', credit: 'credit_notes' },
    find: (kind, ref) => ({ tool: 'list_invoices', args: { reference: ref, type: [APPS.invoicexpress.docType[kind]], per_page: 100 } }),
    readFind: (a, ref) => (((a && a.invoices) || []).filter((d) => d && d.reference === ref).map(ixDoc).filter((d) => !d.dead)[0] || null),
    create: (d) => ({ tool: 'create_invoice', args: Object.assign({
      type: APPS.invoicexpress.docType[d.kind], date: dmy(d.date), reference: d.ref,
      client: Object.assign({ name: d.buyer.name, code: d.buyer.code }, d.buyer.email ? { email: d.buyer.email } : {}, d.buyer.taxId ? { fiscal_id: d.buyer.taxId } : {}),
      items: [{ name: d.item, description: d.detail, quantity: 1, unit_price: d.net, tax: { name: d.tax.name } }]
    }, d.tax.exemption ? { tax_exemption_reason: d.tax.exemption } : {}, d.ownerDoc ? { owner_invoice_id: Number(d.ownerDoc) } : {}) }),
    readCreate: (a) => { const d = findWith(a, ['id', 'status']); return d ? ixDoc(d) : null; },
    finalize: (kind, id) => ({ tool: 'change_invoice_state', args: { type: APPS.invoicexpress.docType[kind], document_id: String(id), state: 'finalized' } }),
    discard: (kind, id) => ({ tool: 'change_invoice_state', args: { type: APPS.invoicexpress.docType[kind], document_id: String(id), state: 'deleted' } }),
    email: (kind, id, to) => ({ tool: 'email_invoice', args: { type: APPS.invoicexpress.docType[kind], document_id: String(id), client: { email: to } } }),
    pdf: (kind, id) => ({ tool: 'get_invoice_pdf', args: { type: APPS.invoicexpress.docType[kind], document_id: String(id) } }),
    setup: ['list_taxes', 'get_account', 'list_sequences', 'list_tax_exemption_reasons'],
    readSetup: ([taxes, account, seqs, why]) => {
      const a = (account && account.account) || {}, first = ((seqs && seqs.sequences) || []).find((x) => x.is_default) || {};
      return {
        taxes: ((taxes && taxes.taxes) || []).map((t) => ({ name: String(t.name), value: Number(t.value) })),
        reasons: (Array.isArray(why) ? why : []).filter((r) => r.code !== 'M00').map((r) => ({ code: r.code, text: r.reason })),
        account: a.organization_name || '', taxId: sid(a.fiscal_id) || '',
        series: first.serie_name || '',
        /* what would keep it from running by itself */
        warnings: [a.state && a.state !== 'active' ? 'account-off' : '', a.at_communication_type === 'auto' ? '' : 'manual-report',
                   first.register_status === 'registered' ? '' : 'series-unregistered'].filter(Boolean)
      };
    }
  }
};
function ixDoc(d) {
  const status = String(d.status || '');
  return { id: sid(d.id), number: sid(d.sequence_number), total: d.total === undefined || d.total === null ? null : money(d.total),
           draft: IX_DRAFT.includes(status), dead: IX_DEAD.includes(status) };
}

/* Which app these tools belong to: every tool needed, taking every argument
   needed. null = not one Bandeja knows how to use. */
function recognise(tools) {
  const by = {};
  (tools || []).forEach((t) => { if (t && t.name) by[t.name] = Object.keys((t.inputSchema && t.inputSchema.properties) || {}); });
  return Object.keys(APPS).find((k) => Object.entries(APPS[k].needs).every(([tool, args]) => by[tool] && args.every((a) => by[tool].includes(a)))) || null;
}

/* ── amounts ── What a player pays includes VAT. The app is given the amount
   before VAT, and what it works out must come back to the cent. */
function net(total, rate) { return Math.round(money(total) / (1 + (Number(rate) || 0) / 100) * 1e5) / 1e5; }
const sameMoney = (a, b) => Math.round(Number(a) * 100) === Math.round(Number(b) * 100);

/* ── the choices the academy makes once ── checked against what the app says
   it has; nothing about VAT is ever assumed. Returns null when incomplete. */
function cleanTax(t, setup) {
  if (!t || !t.name) return null;
  const tax = setup.taxes.find((x) => x.name === String(t.name));
  if (!tax) return null;
  if (tax.value > 0) return { name: tax.name, value: tax.value, exemption: '' };
  const why = setup.reasons.find((r) => r.code === String(t.exemption || ''));
  return why ? { name: tax.name, value: 0, exemption: why.code } : null;
}
function cleanOptions(o, setup) {
  const tax = cleanTax(o && o.tax, setup), item = String((o && o.item) || '').trim().slice(0, 100);
  if (!tax || !item) return null;
  /* one-off charges (a racket, a tournament) may carry another VAT: null
     means they are left out, and invoiced by hand */
  const wantsOther = !!(o.otherTax && o.otherTax.name), otherTax = wantsOther ? cleanTax(o.otherTax, setup) : null;
  if (wantsOther && !otherTax) return null;
  return { auto: !!o.auto, email: !!o.email, item, tax, otherTax };
}

/* ── what a document says ── */
const CLASSES = { pt: 'aulas', es: 'clases', fr: 'cours', en: 'classes' };
const packOf = (c) => { const m = c.kind === 'other' && /^pack\/(\d+)$/.exec(c.description || ''); return m ? +m[1] : 0; };
/* {tax, item, detail} of a charge ({kind, description, period "YYYY-MM"}), or
   null for a one-off when those are not invoiced. No player name: the buyer is
   already on the document, and it may be a parent's. */
function lineFor(charge, options, language) {
  const size = packOf(charge), oneOff = charge.kind === 'other' && !size;
  const tax = oneOff ? options.otherTax : options.tax;
  if (!tax) return null;
  if (oneOff) return { tax, item: charge.description.slice(0, 100) || options.item, detail: '' };
  return { tax, item: options.item, detail: size ? `${size} ${CLASSES[language] || CLASSES.en}` : `${charge.period.slice(5)}/${charge.period.slice(0, 4)}` };
}
/* Who the document is made out to: the name given for invoices, else the
   guardian of a minor, else the player. */
function buyerOf(p) {
  const minor = !!p.minor, mail = /[^\s@,;\/]+@[^\s@,;\/]+\.[^\s@,;\/]+/.exec((minor && p.guardianContact) || p.contact || '');
  return { name: String(p.invoiceName || (minor && p.guardianName) || p.name || '').slice(0, 200), code: `BDJ-${p.id}`,
           taxId: p.taxId || '', email: mail ? mail[0] : '' };
}
/* A tax number as typed: '' for none, null when it cannot be right. Nine
   digits are a Portuguese NIF, which carries its own check digit. */
function cleanTaxId(v) {
  const s = String(v || '').toUpperCase().replace(/[\s.\-]/g, '').replace(/^PT(?=\d{9}$)/, '');
  if (!s) return '';
  if (!/^[A-Z0-9]{5,20}$/.test(s)) return null;
  if (!/^\d{9}$/.test(s)) return s;
  const r = 11 - [...s.slice(0, 8)].reduce((a, d, i) => a + d * (9 - i), 0) % 11;
  return +s[8] === (r > 9 ? 0 : r) ? s : null;
}

/* One document per payment. The key is unique in the table, and travels as the
   reference on the document, so a second try finds the first one's. */
const refOf = (key) => `BDJ-${key}`;

module.exports = { APPS, cleanUrl, publicName, privateIp, payload, textOf, recognise, net, sameMoney, money, cleanOptions, lineFor, buyerOf, cleanTaxId, refOf };
