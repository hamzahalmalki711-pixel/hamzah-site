import { json, safeEqual } from './_lib.js';

export async function onRequestPost({ request, env }) {
  if (!env.ADMIN_PASSWORD) return json({ error: 'ADMIN_PASSWORD is not set' }, 500);
  let key = ''; try { key = (await request.json()).key; } catch {}
  if (safeEqual(key, env.ADMIN_PASSWORD)) return json({ ok: true });
  await new Promise(r => setTimeout(r, 600));
  return json({ error: 'wrong password' }, 401);
}
