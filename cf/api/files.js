import { json, isAdmin, noKV, storeFile, readFile, fileResponse } from './_lib.js';

// Admin uploads a product file: PUT /api/files  (headers: x-file-name, content-type; body = the file)
export async function onRequestPut({ request, env }) {
  const e = noKV(env); if (e) return e;
  if (!(await isAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  const name = decodeURIComponent(request.headers.get('x-file-name') || 'file').slice(0, 180);
  const type = (request.headers.get('content-type') || 'application/octet-stream').split(';')[0];
  const bytes = await request.arrayBuffer();
  if (!bytes.byteLength) return json({ error: 'الملف فاضي' }, 400);
  if (bytes.byteLength > 4.3e6) return json({ error: 'الحد الأقصى ٤ ميجا للملف. للملفات الأكبر حط رابط تحميل.' }, 413);
  try { const f = await storeFile(env, 'products', name, type, bytes); return json({ fid: f.fid, where: f.where, name, size: bytes.byteLength }); }
  catch (err) { return json({ error: String(err.message || err) }, 500); }
}

// Admin views any stored file (receipts, products): GET /api/files?fid=...&name=...
export async function onRequestGet({ request, env }) {
  const e = noKV(env); if (e) return e;
  if (!(await isAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  const u = new URL(request.url);
  const f = await readFile(env, u.searchParams.get('fid'));
  if (!f) return json({ error: 'not found' }, 404);
  return fileResponse(f, u.searchParams.get('name') || 'file', true);
}
