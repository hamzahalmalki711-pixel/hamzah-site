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
  if (!realType(new Uint8Array(bytes.slice(0, 16)), type)) return json({ error: 'الملف ما يطابق نوعه. ارفع صورة أو PDF' }, 415);
  const ext = type === 'application/pdf' ? 'pdf' : type.split('/')[1].replace('jpeg', 'jpg');
  let f; try { f = await storeFile(env, 'receipts', o.no + '.' + ext, type, bytes); } catch (err) { console.error('receipt', err); return json({ error: 'تعذر رفع الإيصال، جرّب مرة ثانية' }, 500); }
  const t = await getOrder(env, o.no); if (!t) return json({ error: 'not found' }, 404);   // re-read after the upload
  t.receipt = { fid: f.fid, type, at: new Date().toISOString() };
  t.status = 'verify'; logStatus(t, 'verify');
  await saveOrder(env, t);
  return json({ ok: true, status: t.status });
}

// The file's first bytes must match the type it claims (stops a script or page dressed up as an image)
function realType(b, type) {
  const at = (o, ...x) => x.every((v, i) => b[o + i] === v);
  if (type === 'application/pdf') return at(0, 0x25, 0x50, 0x44, 0x46);                        // %PDF
  if (type === 'image/png') return at(0, 0x89, 0x50, 0x4e, 0x47);
  if (type === 'image/jpeg' || type === 'image/jpg') return at(0, 0xff, 0xd8, 0xff);
  if (type === 'image/webp') return at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50);
  if (type === 'image/heic' || type === 'image/heif') return at(4, 0x66, 0x74, 0x79, 0x70);    // ftyp
  return false;
}
