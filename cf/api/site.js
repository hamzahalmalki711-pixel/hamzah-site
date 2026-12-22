import { json, isAdmin, noKV } from './_lib.js';

// Public visitors get the site without the paid delivery links; the admin (with the key) gets everything.
// Public copy is cached at Cloudflare's edge for 60s, so millions of visits don't each read the store.
const CK = req => new Request(new URL('/api/site?public=1', req.url).toString());
export async function onRequestGet({ request, env, waitUntil }) {
  const e = noKV(env); if (e) return e;
  const admin = request.headers.get('x-admin-key');
  if (!admin && typeof caches !== 'undefined') { const hit = await caches.default.match(CK(request)); if (hit) return hit; }
  const v = await env.HZ.get('site');
  const site = v ? JSON.parse(v) : null;
  if (!site || (request.headers.get('x-admin-key') && await isAdmin(request, env))) return json({ site });
  site.items = (site.items || []).map(it => Object.assign({}, it, {
    links: (it.links || []).map(k => ({ t: k.t })),          // titles only, never the URL
    files: (it.files || []).map(f => ({ name: f.name, size: f.size }))
  }));
  const res = new Response(JSON.stringify({ site }), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=20, s-maxage=60' } });
  if (typeof caches !== 'undefined') { const put = caches.default.put(CK(request), res.clone()); if (waitUntil) waitUntil(put); else await put; }
  return res;
}

export async function onRequestPut({ request, env }) {
  const e = noKV(env); if (e) return e;
  if (!(await isAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  const text = await request.text();
  if (text.length > 20e6) return json({ error: 'too large' }, 413);
  let body; try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
  if (!body.site || !Array.isArray(body.site.items)) return json({ error: 'invalid site' }, 400);
  await env.HZ.put('site', JSON.stringify(body.site));
  if (typeof caches !== 'undefined') await caches.default.delete(CK(request));   // show the change right away here
  await env.HZ.put('site:backup:' + new Date().toISOString().slice(0, 10), JSON.stringify(body.site), { expirationTtl: 60 * 60 * 24 * 30 });
  return json({ ok: true });
}
