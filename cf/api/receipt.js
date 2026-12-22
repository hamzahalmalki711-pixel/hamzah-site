import { json, noKV, getOrder, saveOrder, customerOrder, storeFile, logStatus } from './_lib.js';

// Customer uploads the bank-transfer receipt: POST /api/receipt?no=H-123456&phone=1234 (body = the image or PDF)
export async function onRequestPost({ request, env }) {
  const e = noKV(env); if (e) return e;
  const u = new URL(request.url);
  const o = await customerOrder(env, u.searchParams.get('no'), u.searchParams.get('phone'));
  if (!o) { await new Promise(r => setTimeout(r, 300)); return json({ error: 'not found' }, 404); }
  if (!['pay', 'verify'].includes(o.status)) return json({ error: 'الطلب ما يحتاج إيصال الحين' }, 409);
  const type = (request.headers.get('content-type') || '').split(';')[0];
  if (!/^(image\/(png|jpe?g|webp|heic|heif)|application\/pdf)$/.test(type)) return json({ error: 'ارفع صورة أو PDF' }, 415);
  const bytes = await request.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > 4.3e6) return json({ error: 'حجم الإيصال لازم يكون أقل من ٤ ميجا' }, 413);
  const ext = type === 'application/pdf' ? 'pdf' : type.split('/')[1].replace('jpeg', 'jpg');
  let f; try { f = await storeFile(env, 'receipts', o.no + ' - ' + o.name + '.' + ext, type, bytes); } catch (err) { return json({ error: String(err.message || err) }, 500); }
  const t = await getOrder(env, o.no); if (!t) return json({ error: 'not found' }, 404);   // re-read after the upload
  t.receipt = { fid: f.fid, type, at: new Date().toISOString() };
  t.status = 'verify'; logStatus(t, 'verify');
  await saveOrder(env, t);
  return json({ ok: true, status: t.status });
}
