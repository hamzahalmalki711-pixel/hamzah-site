// Vercel entry for the whole API. Runs the same handlers as the Cloudflare build (cf/api/*.js)
// on Vercel: Upstash Redis stands in for KV + the orders table, Vercel Blob holds files.
// Env: KV_REST_API_URL + KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL/_TOKEN), BLOB_READ_WRITE_TOKEN, ADMIN_PASSWORD.
import { put as blobPut } from '@vercel/blob';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import webpush from 'web-push';
import * as site from '../cf/api/site.js';
import * as orders from '../cf/api/orders.js';
import * as receipt from '../cf/api/receipt.js';
import * as files from '../cf/api/files.js';
import * as download from '../cf/api/download.js';
import * as reviews from '../cf/api/reviews.js';
import * as fin from '../cf/api/fin.js';
import { makeObj, ITEM as OBJ_ITEM } from '../cf/api/_obj.js';

const ROUTES = { site, orders, receipt, files, download, reviews, fin };
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

// IP of the visitor as Vercel reports it (Vercel sets these, so a visitor can't fake them)
const ipOf = r => (r.headers.get('x-real-ip') || r.headers.get('x-vercel-forwarded-for') || (r.headers.get('x-forwarded-for') || '').split(',')[0] || 'x').trim();
const sha256 = s => createHash("sha256").update(String(s)).digest("hex");

/* ---------- Upstash Redis over REST ---------- */
const R_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const R_TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
async function redis(...cmd) {
  const r = await fetch(R_URL, { method: 'POST', headers: { authorization: 'Bearer ' + R_TOK, 'content-type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('storage: ' + (j.error || r.status));
  return j.result;
}
const P = 'hz:';
// Until the admin saves the site once, the server uses the catalogue shipped in assets/data.js (prices included).
let DEF = null;
function defaults() {
  if (DEF) return DEF;
  try { const w = {}; vm.runInNewContext(readFileSync(new URL('../assets/data.js', import.meta.url), 'utf8'), { window: w }); DEF = JSON.stringify(w.HZ_DEFAULT || null); } catch (e) { DEF = 'null'; }
  return DEF;
}
// يضيف منتج منصة الاعتراض للمتجر المحفوظ مرة واحدة فقط. بعدها التعديل والحذف من لوحة الإدارة عادي ولا يرجع.
let seeded = false;
async function seedObj(v) {
  if (seeded || v == null) return v;
  try {
    const d = JSON.parse(defaults()), it = d && d.items.find(x => x.id === OBJ_ITEM); if (!it) return v;
    if (!(await redis('SET', P + 'obj:seeded', '1', 'NX'))) { seeded = true; return v; }
    seeded = true; const s = JSON.parse(v);
    if ( !Array.isArray(s.items) || s.items.some(x => x.id === OBJ_ITEM)) return v;
    await redis('SET', P + 'site:before-obj', v);
    const i = s.items.findIndex(x => x.type === 'digital'); s.items.splice(i < 0 ? s.items.length : i, 0, it);
    if (Array.isArray(s.categories) && !s.categories.includes(it.cat)) s.categories.push(it.cat);
    const n = JSON.stringify(s); await redis('SET', P + 'site', n); return n;
  } catch (e) { console.error('seed', e); return v; }
}
// يقفل ضريبة المبيعات في إعدادات المتجر مرة واحدة بطلب صاحب المتجر. بعدها التحكم من لوحة الإدارة عادي.
let vatDone = false;
async function vatOff(v) {
  if (vatDone || v == null) return v;
  try {
    if (!(await redis('SET', P + 'vat-off:1', '1', 'NX'))) { vatDone = true; return v; }
    vatDone = true; const s = JSON.parse(v);
    if (!s.settings || !s.settings.vat) return v;
    s.settings.vat = false;
    const n = JSON.stringify(s); await redis('SET', P + 'site', n); return n;
  } catch (e) { console.error('vat', e); return v; }
}
// يحدّث أسئلة صفحة المنصة مرة واحدة، وفقط إذا كانت بالنص القديم (ما عدّلها صاحب المتجر).
let qaDone = false;
async function qaNew(v) {
  if (qaDone || v == null) return v;
  try {
    const d = JSON.parse(defaults()), it = d && d.items.find(x => x.id === OBJ_ITEM); if (!it) return v;
    if (!(await redis('SET', P + 'obj:qa2', '1', 'NX'))) { qaDone = true; return v; }
    qaDone = true; const s = JSON.parse(v), o = (s.items || []).find(x => x.id === OBJ_ITEM);
    if (!o || !Array.isArray(o.qa) || !o.qa[0] || o.qa[0].q !== 'هل قبول الاعتراض مضمون؟') return v;
    o.qa = it.qa; o.fine = it.fine;
    const n = JSON.stringify(s); await redis('SET', P + 'site', n); return n;
  } catch (e) { console.error('qa', e); return v; }
}
const HZ = {
  get: async k => { let v = await redis('GET', P + k); if (k === 'site') v = await qaNew(await vatOff(await seedObj(v))); return v == null && k === 'site' ? (defaults() === 'null' ? null : defaults()) : v; },
  put: (k, v, o) => {
    if (v instanceof ArrayBuffer || ArrayBuffer.isView(v))     // small files (receipts, products) when Blob is not connected
      return redis('SET', P + k, JSON.stringify({ b64: Buffer.from(v instanceof ArrayBuffer ? v : v.buffer).toString('base64'), meta: (o && o.metadata) || {} }));
    return (o && o.expirationTtl) ? redis('SET', P + k, String(v), 'EX', String(o.expirationTtl)) : redis('SET', P + k, String(v));
  },
  async getWithMetadata(k) {
    const v = await redis('GET', P + k); if (!v) return null;
    const j = JSON.parse(v); const buf = Buffer.from(j.b64, 'base64');
    return { value: new Blob([buf]).stream(), metadata: j.meta };
  },
  delete: k => redis('DEL', P + k),
};
const ORD = {
  async all() { const v = await redis('HVALS', P + 'orders'); return (v || []).map(x => JSON.parse(x)).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 3000); },
  async get(no) { const v = await redis('HGET', P + 'orders', no); return v ? JSON.parse(v) : null; },
  save: o => redis('HSET', P + 'orders', o.no, JSON.stringify(o)),
  del: no => redis('HDEL', P + 'orders', no),
};
// Files: stored in Vercel Blob under a random, unlisted address that only the server knows.
const FILES = {
  async put(key, bytes, opts) {
    const type = (opts && opts.httpMetadata && opts.httpMetadata.contentType) || 'application/octet-stream';
    const b = await blobPut(key, Buffer.from(bytes), { access: 'public', addRandomSuffix: true, contentType: type });
    await redis('SET', P + 'blob:' + key, JSON.stringify({ url: b.url, type }));
  },
  async get(key) {
    const m = await redis('GET', P + 'blob:' + key); if (!m) return null;
    const { url, type } = JSON.parse(m);
    const r = await fetch(url); if (!r.ok) return null;
    return { body: r.body, httpMetadata: { contentType: type } };
  },
};

/* ---------- admin sessions: the app stays signed in without keeping the password on the device ---------- */
const SESS_TTL = 60 * 60 * 24 * 30;   // 30 days
const newId = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
const safeEq = (a, b) => { a = String(a || ''); b = String(b || ''); let r = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return r === 0; };
// Admin sessions: only a random token from /api/session opens the admin data. The token is kept in storage
// as a SHA-256 hash, so a leaked database copy can't be used to sign in. The raw password works only at /api/session.
async function sessOk(k) {
  if (!/^[a-f0-9]{48}$/.test(k) || !process.env.ADMIN_PASSWORD) return false;
  if (await redis('GET', P + 'sh:' + sha256(k))) return true;
  if (await redis('GET', P + 'sess:' + k)) {               // older plain-text session: move it to the hashed form
    await redis('SET', P + 'sh:' + sha256(k), '1', 'EX', String(SESS_TTL)); await redis('DEL', P + 'sess:' + k); return true;
  }
  return false;
}
const adminOk = request => sessOk(request.headers.get('x-admin-key') || '');
// a valid session token is swapped for the password before the shared handlers check it; anything else is removed
async function withAdmin(request) {
  const k = request.headers.get('x-admin-key');
  if (k == null) return request;
  const h = new Headers(request.headers);
  if (await sessOk(k)) h.set('x-admin-key', process.env.ADMIN_PASSWORD); else h.delete('x-admin-key');
  return new Request(request, { headers: h });
}

/* ---------- push notifications (keys made once and kept in storage) ---------- */
async function vapid() {
  let v = await redis('GET', P + 'vapid');
  if (!v) { v = JSON.stringify(webpush.generateVAPIDKeys()); await redis('SET', P + 'vapid', v); }
  return JSON.parse(v);
}
async function notifyAdmins(payload) {
  try {
    const subs = await redis('HGETALL', P + 'push');
    if (!subs || !subs.length) return;
    const keys = await vapid();
    webpush.setVapidDetails('mailto:admin@hamzah-site.vercel.app', keys.publicKey, keys.privateKey);
    const body = JSON.stringify(payload);
    const jobs = [];
    for (let i = 0; i < subs.length; i += 2) {
      const id = subs[i], sub = JSON.parse(subs[i + 1]);
      jobs.push(webpush.sendNotification(sub, body, { TTL: 86400, urgency: 'high' }).catch(e => {
        if (e && (e.statusCode === 404 || e.statusCode === 410)) return redis('HDEL', P + 'push', id);   // phone unsubscribed
      }));
    }
    await Promise.race([Promise.all(jobs), new Promise(r => setTimeout(r, 6000))]);
  } catch (e) { console.error('push', e); }
}
const money = n => (Math.round((+n || 0) * 100) / 100).toLocaleString('en-US') + ' ر.س';

async function sessionRoute(request) {
  if (request.method === 'POST') {          // sign in -> token
    if (await loginGuard(request)) return json({ error: 'محاولات كثيرة، جرّب بعد ١٥ دقيقة' }, 429);
    let key = ''; try { key = (await request.json()).key; } catch {}
    if (!process.env.ADMIN_PASSWORD) return json({ error: 'ADMIN_PASSWORD is not set' }, 500);
    if (!safeEq(key, process.env.ADMIN_PASSWORD)) { await new Promise(r => setTimeout(r, 600)); return json({ error: 'wrong password' }, 401); }
    const t = newId(); await redis('SET', P + 'sh:' + sha256(t), '1', 'EX', String(SESS_TTL));
    await redis('DEL', P + 'rl:' + ipOf(request));
    return json({ token: t, days: 30 });
  }
  if (request.method === 'DELETE') {        // sign out on this device
    const k = request.headers.get('x-admin-key') || '';
    if (/^[a-f0-9]{48}$/.test(k)) { await redis('DEL', P + 'sh:' + sha256(k)); await redis('DEL', P + 'sess:' + k); }
    return json({ ok: true });
  }
  if (request.method === 'GET') return (await adminOk(request)) ? json({ ok: true }) : json({ error: 'unauthorized' }, 401);
  return json({ error: 'method not allowed' }, 405);
}
async function pushRoute(request) {
  if (!(await adminOk(request))) return json({ error: 'unauthorized' }, 401);
  if (request.method === 'GET') return json({ publicKey: (await vapid()).publicKey });
  let b = {}; try { b = await request.json(); } catch {}
  if (request.method === 'POST') {
    const sub = b.sub;
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys) return json({ error: 'bad subscription' }, 400);
    const id = sub.endpoint.slice(-60);
    await redis('HSET', P + 'push', id, JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh || ''), auth: String(sub.keys.auth || '') } }));
    if (b.test) await notifyAdmins({ title: 'تم تفعيل الإشعارات ✅', body: 'بتوصلك هنا الطلبات الجديدة والإيصالات.', url: '/admin#orders', tag: 'test' });
    return json({ ok: true });
  }
  if (request.method === 'DELETE') { if (b.endpoint) await redis('HDEL', P + 'push', String(b.endpoint).slice(-60)); return json({ ok: true }); }
  return json({ error: 'method not allowed' }, 405);
}

// Simple brute-force guard for the admin password: 8 wrong tries per IP in 15 minutes.
async function loginGuard(request) {
  const k = P + 'rl:' + ipOf(request);
  const n = await redis('INCR', k); if (n === 1) await redis('EXPIRE', k, '900');
  const g = await redis('INCR', P + 'rl:all'); if (g === 1) await redis('EXPIRE', P + 'rl:all', '3600');   // all IPs together: 60 tries an hour
  return n > 8 || g > 60;
}
// Generic per-IP limit for public endpoints
async function limited(key, max, ttl) {
  const k = P + 'rl:' + key, n = await redis('INCR', k); if (n === 1) await redis('EXPIRE', k, String(ttl));
  return n > max;
}


/* ---------- AI advisor (Claude). Needs ANTHROPIC_API_KEY; without it the panel falls back to the built-in tips ---------- */
async function advisorRoute(request) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!(await adminOk(request))) return json({ error: 'unauthorized' }, 401);
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return json({ error: 'ai not configured' }, 503);
  let b = {}; try { b = await request.json(); } catch {}
  const system = String(b.system || '').slice(0, 60000);
  const msgs = (Array.isArray(b.messages) ? b.messages : []).slice(-16)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map(m => ({ role: m.role, content: m.content.slice(0, 8000) }));
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return json({ error: 'bad request' }, 400);
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 55000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', signal: ctl.signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 1500, system, messages: msgs }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: 'الذكاء الاصطناعي رد بخطأ (' + r.status + ')' + (j.error && j.error.message ? ': ' + String(j.error.message).slice(0, 160) : '') }, 502);
    const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
    return json({ text });
  } catch (e) { return json({ error: 'تأخر الرد، جرّب مرة ثانية' }, 504); }
  finally { clearTimeout(t); }
}

/* ---------- daily morning push: follow-ups due today (Vercel Cron, 08:00 Riyadh) ---------- */
async function cronRoute(request) {
  const sec = process.env.CRON_SECRET;
  if (sec) { if (request.headers.get('authorization') !== 'Bearer ' + sec) return json({ error: 'unauthorized' }, 401); }
  else if (!/vercel-cron/i.test(request.headers.get('user-agent') || '')) return json({ error: 'unauthorized' }, 401);
  if (!(await redis('SET', P + 'cron:fu', '1', 'NX', 'EX', '3600'))) return json({ ok: true, skipped: true });
  const day = new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
  let fin = null; try { fin = JSON.parse((await redis('GET', P + 'fin')) || 'null'); } catch {}
  const crm = (fin && fin.crm) || {}, A = crm.fuA || {};
  const due = (crm.fu || []).filter(x => !x.done && (x.snooze || x.due) && (x.snooze || x.due) <= day);
  const late = due.filter(x => (x.snooze || x.due) < day).length;
  let waiting = 0; try { waiting = ((await redis('HVALS', P + 'orders')) || []).map(v => { try { return JSON.parse(v); } catch { return {}; } }).filter(o => o.status === 'pay' && !(A['ord:' + o.no] || {}).done).length; } catch {}
  let leads = 0; try { leads = ((await redis('HVALS', P + 'leads')) || []).map(v => { try { return JSON.parse(v); } catch { return {}; } }).filter(l => Date.now() - l.at < 7 * 864e5 && !(A['lead:' + l.k] || {}).done).length; } catch {}
  waiting += leads;
  const n = due.length;
  if (!n && !waiting) return json({ ok: true, sent: false });
  const names = due.slice(0, 3).map(x => x.name || x.phone).join('، ');
  await notifyAdmins({ title: n ? 'متابعات اليوم: ' + n : 'عملاء بانتظار التحويل', url: '/admin#fu', tag: 'fu-day',
    body: (n ? (late ? late + ' متأخرة · ' : '') + names + (n > 3 ? ' وغيرهم' : '') : '') + (waiting ? (n ? '\n' : '') + waiting + ' طلب بانتظار التحويل' : '') + '\nالرسائل جاهزة، افتح واضغط إرسال.' });
  return json({ ok: true, sent: true, due: n, waiting });
}


/* ---------- unfinished orders (leads): the checkout sends name + phone + cart once a valid phone is typed ---------- */
const lkey = p => { const d = String(p || '').replace(/\D/g, '').replace(/^00/, '').replace(/^966/, '').replace(/^0/, ''); return /^5\d{8}$/.test(d) ? '0' + d : ''; };
async function leadRoute(request) {
  if (request.method === 'POST') {
    const rk = P + 'rl:lead:' + ipOf(request); const n = await redis('INCR', rk); if (n === 1) await redis('EXPIRE', rk, '3600');
    if (n > 20) return json({ error: 'too many' }, 429);
    let b = {}; try { b = await request.json(); } catch {}
    const k = lkey(b.phone); if (!k) return json({ error: 'bad phone' }, 400);
    const items = (Array.isArray(b.items) ? b.items : []).slice(0, 20).map(x => ({ id: String(x && x.id || '').replace(/[^\w-]/g, '').slice(0, 40), qty: Math.max(1, Math.min(50, parseInt(x && x.qty) || 1)) })).filter(x => x.id);
    if (!items.length) return json({ error: 'empty' }, 400);
    const old = await redis('HGET', P + 'leads', k); let first = Date.now(); try { if (old) first = JSON.parse(old).first || first; } catch {}
    await redis('HSET', P + 'leads', k, JSON.stringify({ k, name: String(b.name || '').slice(0, 60), phone: k, items, src: String(b.src || '').replace(/[^\w\-/\u0600-\u06FF]/g, '').slice(0, 40), at: Date.now(), first }));
    return json({ ok: true });
  }
  if (!(await adminOk(request))) return json({ error: 'unauthorized' }, 401);
  if (request.method === 'GET') {
    const v = (await redis('HVALS', P + 'leads')) || []; const now = Date.now(), L = [];
    for (const x of v) { try { const j = JSON.parse(x); if (now - j.at < 30 * 864e5) L.push(j); else await redis('HDEL', P + 'leads', j.k); } catch {} }
    let won = 0; try { won = +(await redis('GET', P + 'leads:won')) || 0; } catch {}
    return json({ leads: L.sort((a, b) => b.at - a.at), won });
  }
  if (request.method === 'DELETE') { const k = lkey(new URL(request.url).searchParams.get('k')); if (k) await redis('HDEL', P + 'leads', k); return json({ ok: true }); }
  return json({ error: 'method not allowed' }, 405);
}

const obj = makeObj({ redis, P, json, ORD });   // منصة اعتراض المخالفات
async function handle(request) {
  if (!R_URL || !R_TOK) return json({ error: 'storage not connected' }, 503);
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const name = parts[0] || '';
  const M = request.method;
  // CSRF: a browser sends Origin with every cross-site write. Writes from another site are refused.
  if (M !== 'GET' && M !== 'HEAD') {
    const o = request.headers.get('origin');
    if (o) { let h = ''; try { h = new URL(o).host; } catch {} if (h !== (request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host)) return json({ error: 'forbidden' }, 403); }
  }
  // An admin header that isn't a live session token counts as a wrong password try.
  const ak = request.headers.get('x-admin-key');
  if (ak != null && name !== 'session' && !(await sessOk(ak))) { if (await loginGuard(request)) return json({ error: 'محاولات كثيرة، جرّب بعد ١٥ دقيقة' }, 429); }
  const ip = ipOf(request);
  // Customer lookups by order number: slow down guessing
  const look = (name === 'orders' && M === 'GET' && url.searchParams.get('no')) || name === 'receipt' || name === 'download' || (name === 'reviews' && M === 'POST');
  if (look) {
    if (+(await redis('GET', P + 'rl:miss:' + ip) || 0) >= 20) return json({ error: 'محاولات كثيرة، جرّب بعد ساعة' }, 429);
    if (await limited('look:' + ip, 60, 600)) return json({ error: 'طلبات كثيرة، جرّب بعد شوي' }, 429);
  }
  if (name === 'orders' && M === 'POST' && await limited('ord:' + ip, 10, 3600)) return json({ error: 'طلبات كثيرة، جرّب بعد ساعة' }, 429);
  if (name === 'wa') return json({ configured: false, connected: false, chats: [], messages: [], now: Date.now() });
  if (name === 'obj' && parts[1] === 'admin') {          // صفحة الاشتراكات في لوحة الإدارة
    if (!(await sessOk(ak || ''))) return json({ error: 'unauthorized' }, 401);
    try { return await obj.admin(request, parts[2] || ''); } catch (e) { console.error(e); return json({ error: 'خطأ في الخادم، حاول مرة ثانية' }, 500); }
  }
  if (name === 'obj') { try { return await obj(request, parts[1] || ''); } catch (e) { console.error(e); return json({ error: 'خطأ في الخادم، حاول مرة ثانية' }, 500); } }
  if (name === 'session') return sessionRoute(request);
  if (name === 'push') return pushRoute(request);
  if (name === 'advisor') return advisorRoute(request);
  if (name === 'cron') return cronRoute(request);
  if (name === 'lead') return leadRoute(request);
  const mod = ROUTES[name];
  if (!mod || parts.length > 1) return json({ error: 'غير متاح' }, 404);
  const m = request.method.charAt(0) + request.method.slice(1).toLowerCase();
  const fn = mod['onRequest' + m];
  if (!fn) return json({ error: 'method not allowed' }, 405);
  let ordPhone = ''; if (name === 'orders' && request.method === 'POST') { try { ordPhone = (await request.clone().json()).phone || ''; } catch {} }
  request = await withAdmin(request);
  const env = { HZ, ORD, FILES: process.env.BLOB_READ_WRITE_TOKEN ? FILES : undefined, ADMIN_PASSWORD: process.env.ADMIN_PASSWORD };
  try {
    let res = await fn({ request, env, waitUntil: p => { Promise.resolve(p).catch(() => {}); } });
    if (name === 'site' && request.method === 'GET' && !process.env.ANTHROPIC_API_KEY && !request.headers.get('x-admin-key')) {   // مزايا الذكاء تنعرض للعميل فقط إذا المفتاح مضاف
      const j = await res.clone().json(), it = j.site && (j.site.items || []).find(x => x.id === OBJ_ITEM);
      if (it) { for (const k of ['feats', 'qa']) if (Array.isArray(it[k])) it[k] = it[k].filter(x => !x.ai); res = new Response(JSON.stringify(j), { status: res.status, headers: res.headers }); }
    }
    if (name === 'orders' && request.method === 'POST' && res.status === 201) {
      const o = (await res.clone().json()).order || {};
      try { const lk = lkey(ordPhone); if (lk && await redis('HDEL', P + 'leads', lk)) await redis('INCR', P + 'leads:won'); } catch {}
      await notifyAdmins({ title: 'طلب جديد ' + (o.no || ''), body: (o.items || []).map(l => l.name).join('، ').slice(0, 90) + (o.due ? ' · ' + money(o.due) : ''), url: '/admin#orders', tag: 'o-' + o.no });
    }
    if (name === 'receipt' && res.status === 200) {
      const no = new URL(request.url).searchParams.get('no') || '';
      await notifyAdmins({ title: 'إيصال تحويل جديد ' + no.toUpperCase(), body: 'افتحه وراجع الحوالة واعتمد الطلب.', url: '/admin#orders', tag: 'r-' + no });
    }
    if (look && res.status === 404) { const n = await redis('INCR', P + 'rl:miss:' + ip); if (n === 1) await redis('EXPIRE', P + 'rl:miss:' + ip, '3600'); }
    return res;
  } catch (e) {
    console.error(e);
    return json({ error: 'خطأ في الخادم، حاول مرة ثانية' }, 500);
  }
}

export const GET = handle, POST = handle, PUT = handle, PATCH = handle, DELETE = handle;
