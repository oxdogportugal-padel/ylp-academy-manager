/* An invoicing app's MCP server, in memory: sign-in, session, and the tools
   Bandeja uses, answering in the shapes InvoiceXpress's live server gives.
   Stands in for the network: hand `fetch` and `lookup` to mcp.js's `net`. */
'use strict';
const crypto = require('crypto');

module.exports = function make() {
  const HOST = 'https://mcp.invoicexpress.com', AUTH = 'https://api-v3.app.invoicexpress.com';
  const W = { docs: [], emails: [], calls: [], registered: [], codes: {}, access: {}, refresh: {}, sse: false, down: false, seq: 0,
    /* a test may set: refuse[tool]=text, hang[tool]=true (does the work, never answers), rounding, tools */
    refuse: {}, lose: {}, account: { organization_name: 'Clube Exemplo, Lda', fiscal_id: '513171630', state: 'active', at_communication_type: 'auto' },
    taxes: [{ id: 1, name: 'IVA23', value: 23 }, { id: 2, name: 'IVA6', value: 6 }, { id: 3, name: 'Isento', value: 0 }], off: 0, ips: ['34.1.2.3'], cimd: false, dcr: true };
  const props = (...k) => ({ type: 'object', properties: Object.fromEntries(k.map((x) => [x, {}])) });
  W.tools = [
    ['create_invoice', 'type', 'date', 'client', 'items', 'reference', 'owner_invoice_id', 'tax_exemption_reason', 'observations'], ['change_invoice_state', 'type', 'document_id', 'state'],
    ['list_invoices', 'reference', 'type', 'per_page'], ['get_invoice_pdf', 'document_id', 'type'], ['email_invoice', 'type', 'document_id', 'client'],
    ['list_taxes'], ['list_sequences'], ['get_account'], ['list_tax_exemption_reasons', 'country']].map(([name, ...k]) => ({ name, inputSchema: props(...k) }));

  const json = (status, o, headers) => new Response(o === null ? null : JSON.stringify(o), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, headers) });
  const LIST = { invoices: 'Invoice', invoice_receipts: 'InvoiceReceipt', credit_notes: 'CreditNote' };
  const act = {
    list_taxes: () => ({ taxes: W.taxes }),
    get_account: () => ({ account: W.account }),
    list_sequences: () => ({ sequences: [{ id: 9, serie_name: 'BDJ2026', is_default: true, register_status: 'registered' }] }),
    list_tax_exemption_reasons: () => [{ code: 'M00', reason: 'Sem Isenção.' }, { code: 'M07', reason: 'Isento artigo 9º do CIVA.' }, { code: 'M10', reason: 'IVA – regime de isenção.' }],
    list_invoices: (a) => ({ invoices: W.docs.filter((d) => (!a.reference || d.reference.startsWith(a.reference)) && (a.type || ['invoice_receipts']).includes(d.type)).map((d) => ({ id: d.id, sequence_number: d.number, reference: d.reference, type: LIST[d.type], status: d.status, total: d.total })), totals: { count: W.docs.length } }),
    create_invoice: (a) => {
      const tax = W.taxes.find((t) => t.name === a.items[0].tax.name), id = 7000 + ++W.seq;
      const total = Math.round(a.items[0].unit_price * a.items[0].quantity * (1 + tax.value / 100) * 100) / 100 + W.off;
      W.docs.push({ id, type: a.type, reference: a.reference, status: 'draft', number: 'draft', total, sent: a });
      return { [a.type.replace(/s$/, '')]: { id, status: 'draft', type: LIST[a.type], sequence_number: 'draft', total } };
    },
    change_invoice_state: (a) => {
      const d = W.docs.find((x) => String(x.id) === a.document_id && x.type === a.type); if (!d) throw new Error('Document not found');
      if (a.state === 'finalized') { d.status = d.type === 'invoice_receipts' ? 'settled' : 'final'; d.number = `BDJ2026/${W.docs.filter((x) => x.type === d.type && x.status !== 'draft' && x.status !== 'deleted').length}`; } else d.status = a.state;
      return { id: d.id, state: d.status };
    },
    email_invoice: (a) => { W.emails.push({ id: a.document_id, to: a.client.email }); return 'ok'; },
    get_invoice_pdf: (a) => ({ output: { pdfUrl: `https://files.invoicexpress.com/${a.document_id}.pdf` } })
  };
  W.lookup = async () => W.ips.map((address) => ({ address }));
  W.fetch = async (url, o) => {
    o = o || {}; const u = new URL(url), at = u.origin + u.pathname;
    if (W.down) throw new TypeError('fetch failed');
    if (at === `${HOST}/.well-known/oauth-protected-resource`) return json(200, { resource: HOST, authorization_servers: [AUTH], scopes_supported: ['mcp:read', 'mcp:drafts', 'mcp:fiscal'] });
    if (at === `${AUTH}/.well-known/oauth-authorization-server`) return json(200, Object.assign({ issuer: AUTH, authorization_endpoint: `${AUTH}/oauth/authorize`, token_endpoint: `${AUTH}/oauth/token`, code_challenge_methods_supported: ['S256'], client_id_metadata_document_supported: W.cimd }, W.dcr ? { registration_endpoint: `${AUTH}/oauth/register` } : {}));
    if (at === `${AUTH}/oauth/register`) { const b = JSON.parse(o.body); W.registered.push(b); return json(201, { client_id: 'cl-1', token_endpoint_auth_method: 'none' }); }
    if (at === `${AUTH}/oauth/token`) {
      const b = new URLSearchParams(o.body), give = () => { const a = 'at-' + ++W.seq, r = 'rt-' + W.seq; W.access[a] = 1; W.refresh[r] = 1; return json(200, { access_token: a, refresh_token: r, expires_in: 3600, token_type: 'Bearer' }); };
      if (b.get('resource') !== HOST) return json(400, { error: 'invalid_target' });
      if (b.get('grant_type') === 'refresh_token') { if (!W.refresh[b.get('refresh_token')]) return json(400, { error: 'invalid_grant' }); delete W.refresh[b.get('refresh_token')]; return give(); }
      const c = W.codes[b.get('code')]; delete W.codes[b.get('code')];
      if (!c || c.redirect !== b.get('redirect_uri') || crypto.createHash('sha256').update(b.get('code_verifier')).digest('base64url') !== c.challenge) return json(400, { error: 'invalid_grant' });
      return give();
    }
    if (at !== `${HOST}/mcp`) return json(404, { error: 'not found' });
    const auth = (o.headers.Authorization || '').replace('Bearer ', '');
    if (!W.access[auth]) return json(401, { error: 'unauthorized' }, { 'WWW-Authenticate': `Bearer resource_metadata="${HOST}/.well-known/oauth-protected-resource", error="missing_token"` });
    const m = JSON.parse(o.body);
    if (m.method !== 'initialize' && o.headers['MCP-Session-Id'] !== 's1') return json(400, { error: 'no session' });
    if (m.id === undefined) return json(202, null);
    let result;
    if (m.method === 'initialize') result = { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake' } };
    else if (m.method === 'tools/list') result = { tools: W.tools };
    else {
      const { name, arguments: a } = m.params; W.calls.push(name);
      try {
        if (W.refuse[name]) throw new Error(W.refuse[name]);
        const out = act[name](a);
        if (W.lose[name]) { W.lose[name]--; throw Object.assign(new TypeError('socket closed'), { lost: true }); }
        result = { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }] };
      } catch (e) { if (e.lost) throw e; result = { isError: true, content: [{ type: 'text', text: e.message }] }; }
    }
    const answer = { jsonrpc: '2.0', id: m.id, result };
    if (!W.sse) return json(200, answer, { 'Mcp-Session-Id': 's1' });
    return new Response(`id: 1\ndata:\n\nevent: message\ndata: {"jsonrpc":"2.0","method":"notifications/message","params":{}}\n\nevent: message\r\ndata: ${JSON.stringify(answer)}\r\n\r\n`, { status: 200, headers: { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 's1' } });
  };
  /* the person signing in at the app: what the browser would come back with */
  W.approve = (go) => {
    const q = new URL(go).searchParams, code = 'code-' + ++W.seq;
    W.codes[code] = { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') };
    return { code, state: q.get('state'), iss: AUTH };
  };
  return W;
};
