// Report publishing endpoint for the scorebook.
//   PUT /r/<id>  (Authorization: Bearer <PUBLISH_KEY>)  body = standalone report HTML
//   GET /r/<id>  serves the report
// Report ids are 22 random characters generated on the tablet, so links are unguessable.
// Nothing is listed or indexed.
//
// Notifications when a game's stats are released (Web Push):
//   GET  /push/key     the VAPID public key the app subscribes with
//   POST /push/sub     body = a PushSubscription (JSON): stored, so this browser gets notifications
//   POST /push/unsub   body = { endpoint }: forgotten
//   POST /push/send    (Authorization: Bearer <PUBLISH_KEY>) body = { title, body, url, tag }: sent to every
//                      stored subscription; ones the push service says are gone are deleted.
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (node tools/vapid-keys.js makes them); var VAPID_SUBJECT.
import { sendPush, subId } from './push.js';

const ID = /^[a-z0-9]{16,40}$/;
const MAX_BYTES = 2 * 1024 * 1024;

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowed = env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN ? origin : env.ALLOWED_ORIGIN || '*';

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(allowed) });
    if (url.pathname.startsWith('/push/')) return push(request, env, url, allowed);

    const m = url.pathname.match(/^\/r\/([^/]+)$/);
    if (!m || !ID.test(m[1])) return new Response('Not found', { status: 404 });
    const key = 'reports/' + m[1] + '.html';

    if (request.method === 'GET') {
      const obj = await env.REPORTS.get(key);
      if (!obj) return new Response('This report link is not valid.', { status: 404 });
      return new Response(obj.body, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Robots-Tag': 'noindex, nofollow',
          'Cache-Control': 'public, max-age=60',
          'Referrer-Policy': 'no-referrer',
        },
      });
    }

    if (request.method === 'PUT') {
      const auth = request.headers.get('Authorization') || '';
      if (!env.PUBLISH_KEY || auth !== 'Bearer ' + env.PUBLISH_KEY) {
        return new Response('Wrong publish key', { status: 401, headers: cors(allowed) });
      }
      const body = await request.text();
      if (body.length > MAX_BYTES) return new Response('Report too large', { status: 413, headers: cors(allowed) });
      await env.REPORTS.put(key, body, { httpMetadata: { contentType: 'text/html; charset=utf-8' } });
      return new Response(JSON.stringify({ url: url.origin + url.pathname }), {
        headers: { 'Content-Type': 'application/json', ...cors(allowed) },
      });
    }

    return new Response('Method not allowed', { status: 405 });
  },
};

const MAX_SUBS = 500;
function json(obj, status, allowed) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json', ...cors(allowed) } });
}
async function push(request, env, url, allowed) {
  const path = url.pathname;
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return json({ error: 'Notifications are not set up on this worker yet.' }, 501, allowed);
  if (path === '/push/key' && request.method === 'GET') return json({ key: env.VAPID_PUBLIC_KEY }, 200, allowed);
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405, allowed);
  let data;
  try { data = await request.json(); } catch (e) { return json({ error: 'Bad JSON' }, 400, allowed); }

  if (path === '/push/sub') {
    const sub = data && data.endpoint && data.keys && data.keys.p256dh && data.keys.auth ? { endpoint: String(data.endpoint), keys: { p256dh: String(data.keys.p256dh), auth: String(data.keys.auth) } } : null;
    if (!sub || !/^https:\/\//.test(sub.endpoint) || sub.endpoint.length > 1000) return json({ error: 'Not a push subscription' }, 400, allowed);
    const listed = await env.REPORTS.list({ prefix: 'push/', limit: MAX_SUBS + 1 });
    if (listed.objects.length > MAX_SUBS) return json({ error: 'Too many subscriptions' }, 429, allowed);
    await env.REPORTS.put('push/' + (await subId(sub.endpoint)) + '.json', JSON.stringify({ ...sub, at: Date.now() }));
    return json({ ok: true }, 200, allowed);
  }
  if (path === '/push/unsub') {
    if (!data || !data.endpoint) return json({ error: 'No endpoint' }, 400, allowed);
    await env.REPORTS.delete('push/' + (await subId(String(data.endpoint))) + '.json');
    return json({ ok: true }, 200, allowed);
  }
  if (path === '/push/send') {
    const auth = request.headers.get('Authorization') || '';
    if (!env.PUBLISH_KEY || auth !== 'Bearer ' + env.PUBLISH_KEY) return json({ error: 'Wrong publish key' }, 401, allowed);
    const payload = JSON.stringify({ title: String(data.title || 'Scorebook').slice(0, 120), body: String(data.body || '').slice(0, 300),
      url: String(data.url || '').slice(0, 500), tag: String(data.tag || '').slice(0, 64) });
    const listed = await env.REPORTS.list({ prefix: 'push/', limit: MAX_SUBS });
    let sent = 0, gone = 0, failed = 0;
    await Promise.all(listed.objects.map(async (o) => {
      try {
        const obj = await env.REPORTS.get(o.key);
        if (!obj) return;
        const status = await sendPush(JSON.parse(await obj.text()), payload, env);
        if (status === 404 || status === 410) { gone++; await env.REPORTS.delete(o.key); }
        else if (status >= 200 && status < 300) sent++;
        else failed++;
      } catch (e) { failed++; }
    }));
    return json({ sent, gone, failed }, 200, allowed);
  }
  return json({ error: 'Not found' }, 404, allowed);
}
