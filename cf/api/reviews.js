import { json, clip, isAdmin, noKV, customerOrder, PAID } from './_lib.js';

// Reviews come only from real customers: the order number + last 4 phone digits must match a paid order.
async function all(env) { const v = await env.HZ.get('reviews'); return v ? JSON.parse(v) : []; }
const put = (env, list) => env.HZ.put('reviews', JSON.stringify(list.slice(0, 500)));

export async function onRequestPost({ request, env }) {
  const e = noKV(env); if (e) return e;
  let b; try { b = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const o = await customerOrder(env, b.no, b.phone);
  if (!o) return json({ error: 'not found' }, 404);
  if (!PAID.includes(o.status)) return json({ error: 'التقييم يتاح بعد اعتماد الطلب' }, 403);
  const text = clip(b.text, 600).trim(), stars = Math.max(1, Math.min(5, parseInt(b.stars) || 5));
  if (text.length < 4) return json({ error: 'اكتب تقييمك' }, 400);
  const list = await all(env);
  if (list.some(r => r.no === o.no)) return json({ error: 'قيّمت هذا الطلب من قبل، شكرًا لك' }, 409);
  list.unshift({ id: crypto.randomUUID(), no: o.no, name: clip(b.name || o.name, 40).trim(), stars, text, at: new Date().toISOString(),
    service: (o.items || []).map(l => l.name).join('، ').slice(0, 120) });
  await put(env, list);
  return json({ ok: true }, 201);
}
export async function onRequestGet({ request, env }) {
  const e = noKV(env); if (e) return e;
  if (!(await isAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  return json({ reviews: await all(env) });
}
export async function onRequestDelete({ request, env }) {
  const e = noKV(env); if (e) return e;
  if (!(await isAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  const id = new URL(request.url).searchParams.get('id');
  await put(env, (await all(env)).filter(r => r.id !== id));
  return json({ ok: true });
}
