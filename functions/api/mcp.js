'use strict';
/**
 * A small MCP client: Streamable HTTP and OAuth 2.1, written from the
 * specification (modelcontextprotocol.io, revision 2025-11-25). No package:
 * the function ships as a zip, and this is all Bandeja needs of the protocol.
 *
 * Every address comes from outside (typed by an owner, or named by the server
 * it leads to), so each one is checked before it is called: https, a public
 * name that leads to a public address, no redirects, short answers.
 */
const crypto = require('crypto');
const dns = require('dns').promises;
const I = require('./invoicing.js');

const VERSION = '2025-11-25', TIMEOUT = 9000, MAX = 2e6;
const fail = (code, message, extra) => Object.assign(new Error(message || code), { mcp: code }, extra);

/* tests replace these two */
const net = { fetch: (...a) => fetch(...a), lookup: (h) => dns.lookup(h, { all: true }) };

async function safeUrl(v) {
  const url = I.cleanUrl(v);
  if (!url) throw fail('bad-url', 'Not a public https address');
  let ips; try { ips = await net.lookup(new URL(url).hostname); } catch (e) { throw fail('unreachable', 'Address not found'); }
  if (!ips.length || ips.some((x) => I.privateIp(x.address))) throw fail('bad-url', 'Not a public address');
  return url;
}
async function http(v, opts) {
  const url = await safeUrl(v);
  try { return await net.fetch(url, Object.assign({ redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) }, opts)); }
  catch (e) { throw fail('unreachable', e && e.message); }
}
async function bodyText(res) {
  if (!res.body) return '';
  const reader = res.body.getReader(), dec = new TextDecoder(); let out = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return out + dec.decode();
      out += dec.decode(value, { stream: true });
      if (out.length > MAX) { reader.cancel().catch(() => {}); throw fail('bad-answer', 'Answer too long'); }
    }
  } catch (e) { throw e.mcp ? e : fail('unreachable', e && e.message); }
}
async function json(url, opts) {
  const res = await http(url, opts), text = await bodyText(res);
  let data = null; try { data = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: res.status, ok: res.ok, data };
}

/* ─────────── signing in ─────────── */

/* Where to sign in for a server: its own description, then its authorization
   server's, in the order the specification gives. */
async function discover(serverUrl) {
  const u = new URL(serverUrl), path = u.pathname.replace(/\/$/, '');
  const probe = await http(serverUrl, { method: 'POST', headers: HEADERS(), body: JSON.stringify(hello()) });
  const asked = probe.headers.get('www-authenticate') || '';
  const named = /resource_metadata="?([^",\s]+)/i.exec(asked), scoped = /scope="([^"]+)"/i.exec(asked);
  if (probe.body) probe.body.cancel().catch(() => {});
  let about = null;
  for (const at of [named && named[1], `${u.origin}/.well-known/oauth-protected-resource${path}`, `${u.origin}/.well-known/oauth-protected-resource`].filter(Boolean)) {
    const r = await json(at, { headers: { Accept: 'application/json' } });
    if (r.ok && r.data && Array.isArray(r.data.authorization_servers) && r.data.authorization_servers[0]) { about = r.data; break; }
  }
  if (!about) throw fail('no-signin', 'The server does not say how to sign in');
  const issuer = new URL(about.authorization_servers[0]), ip = issuer.pathname.replace(/\/$/, '');
  let as = null;
  for (const at of ip ? [`${issuer.origin}/.well-known/oauth-authorization-server${ip}`, `${issuer.origin}/.well-known/openid-configuration${ip}`, `${issuer.origin}${ip}/.well-known/openid-configuration`]
    : [`${issuer.origin}/.well-known/oauth-authorization-server`, `${issuer.origin}/.well-known/openid-configuration`]) {
    const r = await json(at, { headers: { Accept: 'application/json' } });
    if (r.ok && r.data && r.data.authorization_endpoint && r.data.token_endpoint) { as = r.data; break; }
  }
  if (!as) throw fail('no-signin', 'The sign-in server does not describe itself');
  if (String(as.issuer || '').replace(/\/$/, '') !== issuer.href.replace(/\/$/, '')) throw fail('no-signin', 'The sign-in server gives another name');
  if (!(as.code_challenge_methods_supported || []).includes('S256')) throw fail('no-signin', 'The sign-in server does not support PKCE');
  const scopes = scoped ? scoped[1].split(' ') : (about.scopes_supported || []).slice();
  if ((as.scopes_supported || []).includes('offline_access') && !scopes.includes('offline_access')) scopes.push('offline_access');
  return { as, scope: scopes.join(' '), resource: about.resource || serverUrl };
}

/* Starts a sign-in. Returns where to send the person, and what to keep
   (secret) until they come back. */
async function begin(serverUrl, { redirect, clientDoc, state }) {
  const url = await safeUrl(serverUrl), d = await discover(url);
  if (new URL(d.resource).origin !== new URL(url).origin) throw fail('no-signin', 'The server speaks for another address');
  let client;
  if (d.as.client_id_metadata_document_supported && clientDoc) client = { id: clientDoc, auth: 'none' };
  else if (d.as.registration_endpoint) {
    const r = await json(d.as.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(Object.assign({ client_name: 'Bandeja', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none' }, d.scope ? { scope: d.scope } : {})) });
    if (!r.ok || !r.data || !r.data.client_id) throw fail('no-register', 'The app does not let Bandeja register');
    client = { id: r.data.client_id, secret: r.data.client_secret || '', auth: r.data.token_endpoint_auth_method || (r.data.client_secret ? 'client_secret_basic' : 'none') };
  } else throw fail('no-register', 'The app does not let Bandeja register');
  const verifier = crypto.randomBytes(48).toString('base64url');
  const go = new URL(await safeUrl(d.as.authorization_endpoint));
  Object.entries({ response_type: 'code', client_id: client.id, redirect_uri: redirect, state, resource: d.resource,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })
    .concat(d.scope ? [['scope', d.scope]] : []).forEach(([k, v]) => go.searchParams.set(k, v));
  return { go: go.href, keep: { client, verifier, redirect, state, resource: d.resource, token: d.as.token_endpoint, issuer: d.as.issuer } };
}

async function token(k, params) {
  const body = new URLSearchParams(Object.assign({ client_id: k.client.id, resource: k.resource }, params));
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  if (k.client.secret && k.client.auth === 'client_secret_basic') {
    headers.Authorization = 'Basic ' + Buffer.from(`${encodeURIComponent(k.client.id)}:${encodeURIComponent(k.client.secret)}`).toString('base64');
  } else if (k.client.secret) body.set('client_secret', k.client.secret);
  const r = await json(k.token, { method: 'POST', headers, body: body.toString() });
  if (r.status >= 500) throw fail('unreachable', 'The sign-in server failed');
  if (!r.ok || !r.data || !r.data.access_token) throw fail('signed-out', 'The app did not accept the sign-in');
  return { access: r.data.access_token, refresh: r.data.refresh_token || params.refresh_token || '',
           until: r.data.expires_in ? Date.now() + Number(r.data.expires_in) * 1000 : 0 };
}
async function finish(k, code) {
  const t = await token(k, { grant_type: 'authorization_code', code, redirect_uri: k.redirect, code_verifier: k.verifier });
  return Object.assign({ client: k.client, resource: k.resource, token: k.token }, t);
}

/* ─────────── talking to the server ─────────── */

const HEADERS = (access, more) => Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  access ? { Authorization: `Bearer ${access}` } : {}, more);
const hello = () => ({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: 'Bandeja', version: '1.0.0' } } });

/* The answer to request `id` in a stream of events, without waiting for the
   server to close it. */
async function fromStream(res, id) {
  const reader = res.body.getReader(), dec = new TextDecoder(); let buf = '', size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buf += done ? dec.decode() + '\n\n' : dec.decode(value, { stream: true }); size += value ? value.length : 0;
      if (size > MAX) throw fail('bad-answer', 'Answer too long');
      const parts = buf.replace(/\r\n?/g, '\n').split('\n\n'); buf = parts.pop();
      for (const p of parts) {
        const data = p.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
        let m = null; try { m = data ? JSON.parse(data) : null; } catch (e) { /* not ours */ }
        if (m && m.id === id && (m.result || m.error)) return m;
      }
      if (done) throw fail('unreachable', 'No answer');
    }
  } catch (e) { throw e.mcp ? e : fail('unreachable', e && e.message); }
  finally { reader.cancel().catch(() => {}); }
}

/* An open conversation. `secrets` is what finish() gave; `keep(secrets)` stores
   renewed ones before they are used, since the old ones may stop working. */
async function open(serverUrl, secrets, keep) {
  let s = secrets, session = '', version = '', n = 1;
  const renew = async () => {
    if (!s.refresh) throw fail('signed-out', 'The sign-in has ended');
    s = Object.assign({}, s, await token(s, { grant_type: 'refresh_token', refresh_token: s.refresh }));
    await keep(s);
  };
  if (s.until && s.until < Date.now() + 60000 && s.refresh) await renew();
  const post = async (msg, again) => {
    const res = await http(serverUrl, { method: 'POST', body: JSON.stringify(msg),
      headers: HEADERS(s.access, Object.assign({}, session ? { 'MCP-Session-Id': session } : {}, version ? { 'MCP-Protocol-Version': version } : {})) });
    if (res.status === 401 && !again) { await renew(); return post(msg, true); }
    if (res.status === 401 || res.status === 403) throw fail('signed-out', 'The app refused the sign-in');
    if (res.status >= 500 || res.status === 429 || res.status === 404) throw fail('unreachable', `The app answered ${res.status}`);
    if (!res.ok) throw fail('bad-answer', `The app answered ${res.status}`);
    if (res.headers.get('mcp-session-id')) session = res.headers.get('mcp-session-id');
    if (msg.id === undefined) { if (res.body) res.body.cancel().catch(() => {}); return null; }
    let m;
    if (/text\/event-stream/i.test(res.headers.get('content-type') || '')) m = await fromStream(res, msg.id);
    else { try { m = JSON.parse(await bodyText(res)); } catch (e) { throw e.mcp ? e : fail('bad-answer', 'Not an MCP server'); } }
    if (m.error) throw fail('refused', String(m.error.message || 'Refused').slice(0, 300));
    if (!m.result) throw fail('bad-answer', 'Not an MCP server');
    return m.result;
  };
  const first = await post(hello());
  if (!first.protocolVersion) throw fail('bad-answer', 'Not an MCP server');
  version = first.protocolVersion;
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  return {
    tools: async () => {
      const out = []; let cursor;
      for (let i = 0; i < 20; i++) {
        const r = await post({ jsonrpc: '2.0', id: ++n, method: 'tools/list', params: cursor ? { cursor } : {} });
        out.push(...(r.tools || [])); cursor = r.nextCursor;
        if (!cursor) break;
      }
      return out;
    },
    call: async ({ tool, args }) => {
      const r = await post({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name: tool, arguments: args || {} } });
      if (r.isError) throw fail('refused', I.textOf(r).slice(0, 300) || 'Refused');
      return I.payload(r);
    }
  };
}

module.exports = { begin, finish, open, safeUrl, net };
