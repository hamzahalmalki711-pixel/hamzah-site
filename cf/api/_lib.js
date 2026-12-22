// Shared helpers for the API.
// Needs: KV namespace bound as HZ, secret ADMIN_PASSWORD.
// Optional: GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET to keep files in Google Drive (otherwise files live in KV).
export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
export const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

export function safeEqual(a, b) {
  a = String(a || ''); b = String(b || '');
  let r = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return r === 0;
}
export async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const ok = safeEqual(request.headers.get('x-admin-key'), env.ADMIN_PASSWORD);
  if (!ok) await new Promise(r => setTimeout(r, 400));
  return ok;
}
export const noKV = env => !env.HZ ? json({ error: 'KV namespace HZ is not bound' }, 500) : null;

/* ---------- data ---------- */
export async function getSite(env) { const v = await env.HZ.get('site'); return v ? JSON.parse(v) : null; }
/* Orders live in D1 (bound as DB): one row per order, strongly consistent, so two requests never overwrite
   each other. Without DB they fall back to one KV list (fine for testing, not for a busy store). */
let dbReady = false;
async function db(env) {
  if (!dbReady) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS orders (no TEXT PRIMARY KEY, at TEXT NOT NULL, data TEXT NOT NULL)').run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS orders_at ON orders(at)').run();
    const old = await env.HZ.get('orders');                       // one-time move of orders saved before D1 was bound
    if (old) {
      const list = JSON.parse(old);
      for (const o of list) await env.DB.prepare('INSERT OR IGNORE INTO orders (no, at, data) VALUES (?, ?, ?)').bind(o.no, o.at, JSON.stringify(o)).run();
      await env.HZ.put('orders:migrated', old); await env.HZ.delete('orders');
    }
    dbReady = true;
  }
  return env.DB;
}
const kvList = async env => { const v = await env.HZ.get('orders'); return v ? JSON.parse(v) : []; };
export async function allOrders(env) {
  if (env.ORD) return env.ORD.all();
  if (!env.DB) return kvList(env);
  const r = await (await db(env)).prepare('SELECT data FROM orders ORDER BY at DESC LIMIT 3000').all();
  return (r.results || []).map(x => JSON.parse(x.data));
}
export async function getOrder(env, no) {
  no = String(no || '').toUpperCase().slice(0, 20);
  if (env.ORD) return env.ORD.get(no);
  if (!env.DB) return (await kvList(env)).find(x => x.no === no) || null;
  const r = await (await db(env)).prepare('SELECT data FROM orders WHERE no = ?').bind(no).first();
  return r ? JSON.parse(r.data) : null;
}
export async function saveOrder(env, o) {
  if (env.ORD) return env.ORD.save(o);
  if (!env.DB) { const l = await kvList(env); const i = l.findIndex(x => x.no === o.no); if (i < 0) l.unshift(o); else l[i] = o; return env.HZ.put('orders', JSON.stringify(l.slice(0, 3000))); }
  return (await db(env)).prepare('INSERT INTO orders (no, at, data) VALUES (?, ?, ?) ON CONFLICT(no) DO UPDATE SET data = excluded.data').bind(o.no, o.at, JSON.stringify(o)).run();
}
export async function deleteOrder(env, no) {
  if (env.ORD) return env.ORD.del(no);
  if (!env.DB) return env.HZ.put('orders', JSON.stringify((await kvList(env)).filter(x => x.no !== no)));
  return (await db(env)).prepare('DELETE FROM orders WHERE no = ?').bind(no).run();
}
// customer access: the order number plus its private token or the last 4 phone digits
export async function customerOrder(env, no, key) { const o = await getOrder(env, no); return o && findOrder([o], no, key); }
// key = the order's private tracking token, or the last 4 digits of the customer's phone
export function findOrder(list, no, key) {
  no = String(no || '').toUpperCase(); key = clip(key, 64);
  return list.find(x => x.no === no && (
    (key.length >= 12 && x.tok && x.tok === key) ||
    (/^\d{4}$/.test(key) && String(x.phone).replace(/\D/g, '').endsWith(key))));
}
export const newToken = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
export function logStatus(o, s) { o.log = o.log || []; if (!o.log.length || o.log[o.log.length - 1].s !== s) o.log.push({ s, at: new Date().toISOString() }); }
export const PAID = ['paid', 'review', 'work', 'done'];
// Send an order event to the connected marketing tool (if any). Never throws.
export async function fireHook(env, event, o) {
  try {
    const url = await env.HZ.get('hook'); if (!url) return null;
    return await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event, at: new Date().toISOString(),
      order: { no: o.no, name: o.name, phone: o.phone, company: o.company || '', status: o.status, items: (o.items || []).map(l => ({ name: l.name, qty: l.qty, price: l.price })),
        total: o.total, due: o.due, source: o.src || 'direct', marketing_optin: !!o.optin, created_at: o.at } }) });
  } catch (x) { return null; }
}

/* ---------- Google Drive (OAuth, scope drive.file) ---------- */
let tokCache = null;
export const driveConfigured = env => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
export async function driveToken(env) {
  if (!driveConfigured(env)) return null;
  const rt = await env.HZ.get('drive:rt'); if (!rt) return null;
  if (tokCache && tokCache.rt === rt && tokCache.exp > Date.now() + 60000) return tokCache.t;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: rt, grant_type: 'refresh_token' })
  });
  if (!r.ok) return null;
  const j = await r.json();
  tokCache = { rt, t: j.access_token, exp: Date.now() + (j.expires_in || 3000) * 1000 };
  return j.access_token;
}
const FOLDER_NAMES = { root: 'موقع حمزة للخدمات الإلكترونية', products: 'ملفات المنتجات', receipts: 'إيصالات التحويل' };
async function mkFolder(tok, name, parent) {
  const r = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: parent ? [parent] : undefined })
  });
  if (!r.ok) throw new Error('drive folder ' + r.status);
  return (await r.json()).id;
}
async function driveFolder(env, tok, kind, fresh) {
  let f = fresh ? {} : JSON.parse((await env.HZ.get('drive:folders')) || '{}');
  if (!f.root) f.root = await mkFolder(tok, FOLDER_NAMES.root);
  if (!f[kind]) { f[kind] = await mkFolder(tok, FOLDER_NAMES[kind], f.root); await env.HZ.put('drive:folders', JSON.stringify(f)); }
  return f[kind];
}
async function driveUpload(env, tok, kind, name, type, bytes, retry) {
  const parent = await driveFolder(env, tok, kind, retry);
  const init = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': type },
    body: JSON.stringify({ name, parents: [parent] })
  });
  if (init.status === 404 && !retry) return driveUpload(env, tok, kind, name, type, bytes, true);
  if (!init.ok) throw new Error('drive init ' + init.status);
  const up = await fetch(init.headers.get('location'), { method: 'PUT', headers: { 'content-type': type }, body: bytes });
  if (!up.ok) throw new Error('drive upload ' + up.status);
  return (await up.json()).id;
}

/* ---------- storage: Drive when connected, otherwise KV ---------- */
export async function storeFile(env, kind, name, type, bytes) {
  type = type || 'application/octet-stream';
  if (env.FILES) {                                  // Cloudflare R2 (bound as FILES): large volumes, no daily write limit
    const id = crypto.randomUUID();
    await env.FILES.put(kind + '/' + id, bytes, { httpMetadata: { contentType: type }, customMetadata: { name: encodeURIComponent(name) } });
    return { fid: 'r2:' + kind + '/' + id, where: 'r2' };
  }
  const tok = await driveToken(env);
  if (tok) return { fid: 'drive:' + (await driveUpload(env, tok, kind, name, type, bytes)), where: 'drive' };
  if (bytes.byteLength > 24e6) throw new Error('الملف أكبر من ٢٤ ميجا. اربط Google Drive لرفع ملفات أكبر.');
  const id = crypto.randomUUID();
  await env.HZ.put('file:' + id, bytes, { metadata: { name, type } });
  return { fid: 'kv:' + id, where: 'kv' };
}
export async function readFile(env, fid) {
  fid = String(fid || '');
  if (fid.startsWith('r2:')) {
    if (!env.FILES) return null;
    const o = await env.FILES.get(fid.slice(3));
    if (!o) return null;
    return { body: o.body, type: (o.httpMetadata && o.httpMetadata.contentType) || 'application/octet-stream' };
  }
  if (fid.startsWith('kv:')) {
    const r = await env.HZ.getWithMetadata('file:' + fid.slice(3), { type: 'stream' });
    if (!r || !r.value) return null;
    return { body: r.value, type: (r.metadata && r.metadata.type) || 'application/octet-stream' };
  }
  if (fid.startsWith('drive:')) {
    const tok = await driveToken(env); if (!tok) return null;
    const r = await fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fid.slice(6)) + '?alt=media', { headers: { authorization: 'Bearer ' + tok } });
    if (!r.ok) return null;
    return { body: r.body, type: r.headers.get('content-type') || 'application/octet-stream' };
  }
  return null;
}
// Files open in the browser only when they are pictures or PDFs; anything else downloads, and pictures run in a sandbox
export const fileResponse = (f, name, inline) => {
  const img = /^image\/(png|jpe?g|webp|gif|heic|heif)$/.test(f.type), pdf = f.type === 'application/pdf';
  const show = inline && (img || pdf);
  const h = {
    'content-type': show ? f.type : (img || pdf ? f.type : 'application/octet-stream'), 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
    'content-disposition': (show ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(name || 'file')
  };
  if (!pdf) h['content-security-policy'] = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";
  return new Response(f.body, { headers: h });
};

/* ---------- WhatsApp inbox (D1) ---------- */
// Meta Cloud API by default. WA_API_BASE + WA_API_KEY_HEADER let a Meta partner's Cloud API endpoint be used instead.
export const waConf = env => {
  if (!env.WA_TOKEN) return null;
  const base = env.WA_API_BASE || ('https://graph.facebook.com/v21.0/' + env.WA_PHONE_ID);
  const headers = env.WA_API_KEY_HEADER ? { [env.WA_API_KEY_HEADER]: env.WA_TOKEN } : { authorization: 'Bearer ' + env.WA_TOKEN };
  return (env.WA_PHONE_ID || env.WA_API_BASE) ? { base, headers, graph: !env.WA_API_BASE } : null;
};
let waReady = false;
export async function waDb(env) {
  if (!env.DB) return null;
  if (!waReady) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS wa_chats (phone TEXT PRIMARY KEY, name TEXT, last_at INTEGER, last_text TEXT, last_dir TEXT, unread INTEGER DEFAULT 0, last_in_at INTEGER, last_in_id TEXT, updated INTEGER)').run();
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS wa_msgs (id TEXT PRIMARY KEY, phone TEXT NOT NULL, dir TEXT, type TEXT, text TEXT, media TEXT, status TEXT, err TEXT, at INTEGER, src TEXT)').run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS wa_msgs_phone ON wa_msgs(phone, at)').run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS wa_chats_upd ON wa_chats(updated)').run();
    waReady = true;
  }
  return env.DB;
}
// one message object from a Meta webhook / echo -> {type,text,media}
export function waParse(m) {
  const t = m.type || 'text', o = { type: t, text: '', media: null };
  if (t === 'text') o.text = (m.text && m.text.body) || '';
  else if (['image', 'video', 'audio', 'document', 'sticker'].includes(t)) { const x = m[t] || {}; o.media = JSON.stringify({ id: x.id, mime: x.mime_type, name: x.filename || '' }); o.text = x.caption || ''; }
  else if (t === 'location') { const l = m.location || {}; o.text = '📍 ' + (l.name ? l.name + ' ' : '') + l.latitude + ',' + l.longitude; }
  else if (t === 'button') o.text = (m.button && m.button.text) || '';
  else if (t === 'interactive') { const i = m.interactive || {}; o.text = (i.button_reply && i.button_reply.title) || (i.list_reply && i.list_reply.title) || ''; }
  else if (t === 'reaction') o.text = (m.reaction && m.reaction.emoji) || '';
  else if (t === 'contacts') o.text = '👤 ' + (((m.contacts || [])[0] || {}).name || {}).formatted_name;
  else if (t === 'template') o.text = '📋 قالب: ' + ((m.template && m.template.name) || '');
  else o.text = '[' + t + ']';
  return o;
}
export async function waSave(env, msg) {      // msg: {id, phone, dir, type, text, media, status, at, src, name}
  const db = await waDb(env); if (!db) return;
  const preview = msg.type === 'text' || !msg.media ? msg.text : ({ image: '📷 صورة', video: '🎬 فيديو', audio: '🎤 رسالة صوتية', document: '📄 ملف', sticker: '🙂 ملصق' }[msg.type] || '📎') + (msg.text ? ' ' + msg.text : '');
  const ins = await db.prepare('INSERT OR IGNORE INTO wa_msgs (id, phone, dir, type, text, media, status, at, src) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(msg.id, msg.phone, msg.dir, msg.type, String(msg.text || '').slice(0, 4096), msg.media, msg.status || null, msg.at, msg.src || null).run();
  if (ins && ins.meta && ins.meta.changes === 0) return;          // Meta re-sent a message we already have
  if (msg.type === 'reaction') return;
  const inb = msg.dir === 'in';
  await db.prepare(`INSERT INTO wa_chats (phone, name, last_at, last_text, last_dir, unread, last_in_at, last_in_id, updated) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(phone) DO UPDATE SET name = COALESCE(excluded.name, wa_chats.name),
      last_at = MAX(COALESCE(wa_chats.last_at,0), excluded.last_at),
      last_text = CASE WHEN excluded.last_at >= COALESCE(wa_chats.last_at,0) THEN excluded.last_text ELSE wa_chats.last_text END,
      last_dir = CASE WHEN excluded.last_at >= COALESCE(wa_chats.last_at,0) THEN excluded.last_dir ELSE wa_chats.last_dir END,
      unread = wa_chats.unread + excluded.unread,
      last_in_at = MAX(COALESCE(wa_chats.last_in_at,0), COALESCE(excluded.last_in_at,0)),
      last_in_id = CASE WHEN excluded.last_in_id IS NOT NULL AND COALESCE(excluded.last_in_at,0) >= COALESCE(wa_chats.last_in_at,0) THEN excluded.last_in_id ELSE wa_chats.last_in_id END, updated = excluded.updated`)
    .bind(msg.phone, msg.name || null, msg.at, String(preview || '').slice(0, 140), msg.dir, inb ? 1 : 0, inb ? msg.at : null, inb ? msg.id : null, Date.now()).run();
}
export async function waSend(env, body) {     // body = Cloud API message without messaging_product
  const c = waConf(env); if (!c) throw new Error('واتساب API غير مربوط');
  const r = await fetch(c.base + '/messages', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, c.headers), body: JSON.stringify(Object.assign({ messaging_product: 'whatsapp' }, body)) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && (j.error.error_user_msg || j.error.message)) || ('HTTP ' + r.status));
  return j.messages && j.messages[0] && j.messages[0].id;
}
