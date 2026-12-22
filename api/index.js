// Vercel entry for the whole API. Runs the same handlers as the Cloudflare build (cf/api/*.js)
// on Vercel: Upstash Redis stands in for KV + the orders table, Vercel Blob holds files.
// Env: KV_REST_API_URL + KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL/_TOKEN), BLOB_READ_WRITE_TOKEN, ADMIN_PASSWORD.
import { put as blobPut } from '@vercel/blob';
import * as site from '../cf/api/site.js';
import * as login from '../cf/api/login.js';
import * as orders from '../cf/api/orders.js';
import * as receipt from '../cf/api/receipt.js';
import * as files from '../cf/api/files.js';
import * as download from '../cf/api/download.js';
import * as reviews from '../cf/api/reviews.js';
import * as fin from '../cf/api/fin.js';

const ROUTES = { site, login, orders, receipt, files, download, reviews, fin };
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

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
const HZ = {
  get: k => redis('GET', P + k),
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

// Simple brute-force guard for the admin password: 8 wrong tries per IP in 15 minutes.
async function loginGuard(request) {
  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'x';
  const k = P + 'rl:' + ip;
  const n = await redis('INCR', k); if (n === 1) await redis('EXPIRE', k, '900');
  return n > 8;
}

async function handle(request) {
  if (!R_URL || !R_TOK) return json({ error: 'storage not connected' }, 503);
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const name = parts[0] || '';
  if (name === 'wa') return json({ configured: false });
  const mod = ROUTES[name];
  if (!mod || parts.length > 1) return json({ error: 'غير متاح' }, 404);
  const m = request.method.charAt(0) + request.method.slice(1).toLowerCase();
  const fn = mod['onRequest' + m];
  if (!fn) return json({ error: 'method not allowed' }, 405);
  if (name === 'login' && await loginGuard(request)) return json({ error: 'محاولات كثيرة، جرّب بعد ١٥ دقيقة' }, 429);
  const env = { HZ, ORD, FILES: process.env.BLOB_READ_WRITE_TOKEN ? FILES : undefined, ADMIN_PASSWORD: process.env.ADMIN_PASSWORD };
  try {
    const res = await fn({ request, env, waitUntil: p => { Promise.resolve(p).catch(() => {}); } });
    if (name === 'login' && res.status === 200) { const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'x'; await redis('DEL', P + 'rl:' + ip); }
    return res;
  } catch (e) {
    console.error(e);
    return json({ error: 'خطأ في الخادم، حاول مرة ثانية' }, 500);
  }
}

export const GET = handle, POST = handle, PUT = handle, PATCH = handle, DELETE = handle;
