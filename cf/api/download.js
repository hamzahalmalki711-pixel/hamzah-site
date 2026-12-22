import { json, noKV, getSite, customerOrder, readFile, fileResponse, PAID } from './_lib.js';

// Customer downloads a purchased file once the transfer is approved:
// GET /api/download?no=H-123456&phone=1234&fid=...
export async function onRequestGet({ request, env }) {
  const e = noKV(env); if (e) return e;
  const u = new URL(request.url), fid = u.searchParams.get('fid');
  const o = await customerOrder(env, u.searchParams.get('no'), u.searchParams.get('phone'));
  if (!o) return json({ error: 'not found' }, 404);
  if (!PAID.includes(o.status)) return json({ error: 'التحميل يتفعل بعد اعتماد الحوالة' }, 403);
  const site = await getSite(env);
  let file = null;
  for (const l of o.items || []) {
    const it = site && (site.items || []).find(x => x.id === l.id);
    const f = it && (it.files || []).find(x => x.fid === fid);
    if (f) { file = f; break; }
  }
  if (!file) return json({ error: 'not found' }, 404);
  const data = await readFile(env, fid);
  if (!data) return json({ error: 'الملف غير متاح، تواصل معنا' }, 404);
  return fileResponse(data, file.name, false);
}
