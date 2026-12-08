// The scorebook's worker: published report links, and notifications when a game's stats are released.
// One file, so it can be pasted straight into the Cloudflare dashboard (Workers → Edit code).
//
// Needs: a KV namespace bound as SCOREBOOK, and a secret PUBLISH_KEY (any long password; the same one goes in the
// app's Settings → Sharing → Publish key). Nothing else: the notification keys (VAPID) are made on first use and
// kept in the KV namespace.
//
//   PUT  /r/<id>       (Authorization: Bearer <PUBLISH_KEY>) body = standalone report HTML
//   GET  /r/<id>       serves the report. Ids are 22 random characters made on the tablet; nothing is listed.
//   GET  /push/key     the public key the app subscribes with
//   POST /push/sub     body = a PushSubscription: this browser gets notifications
//   POST /push/unsub   body = { endpoint }: forgotten
//   POST /push/send    (Authorization: Bearer <PUBLISH_KEY>) body = { title, body, url, tag }: to every subscription;
//                      ones the push service says are gone are deleted.
// Push: RFC 8030 delivery, RFC 8291 aes128gcm encryption, RFC 8292 VAPID, all with WebCrypto.

const ID = /^[a-z0-9]{16,40}$/;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SUBS = 500;
const SUBJECT = 'https://dalton-scorebook.pages.dev';

function cors() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}
function json(obj, status) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json', ...cors() } });
}
function keyOk(request, env) {
  return !!env.PUBLISH_KEY && (request.headers.get('Authorization') || '') === 'Bearer ' + env.PUBLISH_KEY;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors() });
    if (!env.SCOREBOOK) return json({ error: 'The worker has no KV namespace bound as SCOREBOOK.' }, 500);
    if (url.pathname === '/') return new Response('Scorebook worker is running.', { headers: cors() });
    if (url.pathname.startsWith('/push/')) return push(request, env, url);

    const m = url.pathname.match(/^\/r\/([^/]+)$/);
    if (!m || !ID.test(m[1])) return new Response('Not found', { status: 404 });
    const key = 'reports/' + m[1];
    if (request.method === 'GET') {
      const html = await env.SCOREBOOK.get(key);
      if (html === null) return new Response('This report link is not valid.', { status: 404 });
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'public, max-age=60', 'Referrer-Policy': 'no-referrer' } });
    }
    if (request.method === 'PUT') {
      if (!keyOk(request, env)) return new Response('Wrong publish key', { status: 401, headers: cors() });
      const body = await request.text();
      if (body.length > MAX_BYTES) return new Response('Report too large', { status: 413, headers: cors() });
      await env.SCOREBOOK.put(key, body);
      return json({ url: url.origin + url.pathname });
    }
    return new Response('Method not allowed', { status: 405 });
  },
};

// The notification key pair: made once, kept in KV ('vapid' = { pub, d }).
async function vapidKeys(env) {
  const have = await env.SCOREBOOK.get('vapid', 'json');
  if (have && have.pub && have.d) return have;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  const d = (await crypto.subtle.exportKey('jwk', kp.privateKey)).d;
  const keys = { pub, d };
  await env.SCOREBOOK.put('vapid', JSON.stringify(keys));
  return keys;
}

async function push(request, env, url) {
  const path = url.pathname;
  if (path === '/push/key' && request.method === 'GET') return json({ key: (await vapidKeys(env)).pub });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  let data;
  try { data = await request.json(); } catch (e) { return json({ error: 'Bad JSON' }, 400); }

  if (path === '/push/sub') {
    const sub = data && data.endpoint && data.keys && data.keys.p256dh && data.keys.auth ? { endpoint: String(data.endpoint), keys: { p256dh: String(data.keys.p256dh), auth: String(data.keys.auth) } } : null;
    if (!sub || !/^https:\/\//.test(sub.endpoint) || sub.endpoint.length > 1000) return json({ error: 'Not a push subscription' }, 400);
    const listed = await env.SCOREBOOK.list({ prefix: 'push/', limit: MAX_SUBS + 1 });
    if (listed.keys.length > MAX_SUBS) return json({ error: 'Too many subscriptions' }, 429);
    await env.SCOREBOOK.put('push/' + (await subId(sub.endpoint)), JSON.stringify({ ...sub, at: Date.now() }));
    return json({ ok: true });
  }
  if (path === '/push/unsub') {
    if (!data || !data.endpoint) return json({ error: 'No endpoint' }, 400);
    await env.SCOREBOOK.delete('push/' + (await subId(String(data.endpoint))));
    return json({ ok: true });
  }
  if (path === '/push/send') {
    if (!keyOk(request, env)) return json({ error: 'Wrong publish key' }, 401);
    const keys = await vapidKeys(env);
    const payload = JSON.stringify({ title: String(data.title || 'Scorebook').slice(0, 120), body: String(data.body || '').slice(0, 300),
      url: String(data.url || '').slice(0, 500), tag: String(data.tag || '').slice(0, 64) });
    const listed = await env.SCOREBOOK.list({ prefix: 'push/', limit: MAX_SUBS });
    let sent = 0, gone = 0, failed = 0;
    await Promise.all(listed.keys.map(async (k) => {
      try {
        const sub = await env.SCOREBOOK.get(k.name, 'json');
        if (!sub) return;
        const status = await sendPush(sub, payload, keys);
        if (status === 404 || status === 410) { gone++; await env.SCOREBOOK.delete(k.name); }
        else if (status >= 200 && status < 300) sent++;
        else failed++;
      } catch (e) { failed++; }
    }));
    return json({ sent, gone, failed });
  }
  return json({ error: 'Not found' }, 404);
}

// ---------- Web Push ----------
const enc = new TextEncoder();

export function b64u(bytes) {
  let s = '';
  bytes = new Uint8Array(bytes);
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(str).length + 3) % 4));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function concat(...parts) {
  const n = parts.reduce((a, p) => a + p.length, 0), out = new Uint8Array(n);
  let o = 0;
  parts.forEach((p) => { out.set(p, o); o += p.length; });
  return out;
}
async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

// The VAPID Authorization header for a push service (aud = its origin).
export async function vapidHeader(endpoint, publicKey, privateKey, subject) {
  const pub = unb64u(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body));
  return 'vapid t=' + head + '.' + body + '.' + b64u(sig) + ', k=' + publicKey;
}

// The encrypted body for one subscription ({ keys: { p256dh, auth } }); one record, RFC 8291.
export async function encryptPayload(sub, payload, saltIn, serverKeysIn) {
  const uaPublic = unb64u(sub.keys.p256dh), authSecret = unb64u(sub.keys.auth);
  const salt = saltIn || crypto.getRandomValues(new Uint8Array(16));
  const server = serverKeysIn || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', server.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, server.privateKey, 256));
  const prk = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, prk, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, prk, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plain = concat(enc.encode(payload), new Uint8Array([2]));   // 0x02: the last (only) record
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  const rs = new Uint8Array([0, 0, 16, 0]);   // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

// Sends one notification. Returns the push service's status (201/202 = accepted; 404/410 = subscription gone).
export async function sendPush(sub, payload, keys) {
  const body = await encryptPayload(sub, payload);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(sub.endpoint, keys.pub, keys.d, SUBJECT),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '172800',
      Urgency: 'normal',
    },
    body,
  });
  return res.status;
}

// A short, stable id for a subscription (its endpoint), used as the storage key.
export async function subId(endpoint) {
  return b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(endpoint)))).slice(0, 32);
}
