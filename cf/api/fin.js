import { json, isAdmin, noKV } from './_lib.js';

// Accounting data: invoices, vouchers, budgets, campaigns. Admin only — never part of the public site JSON.
export async function onRequestGet({ request, env }) {
  const e = noKV(env); if (e) return e;
  if (!(await isAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  const v = await env.HZ.get('fin');
  return json({ fin: v ? JSON.parse(v) : null });
}

export async function onRequestPut({ request, env }) {
  const e = noKV(env); if (e) return e;
  if (!(await isAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  const text = await request.text();
  if (text.length > 8e6) return json({ error: 'too large' }, 413);
  let b; try { b = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
  const f = b && b.fin;
  if (!f || !Array.isArray(f.invoices) || !Array.isArray(f.vouchers)) return json({ error: 'invalid' }, 400);
  await env.HZ.put('fin', JSON.stringify(f));
  await env.HZ.put('fin:backup:' + new Date().toISOString().slice(0, 10), JSON.stringify(f), { expirationTtl: 60 * 60 * 24 * 90 });
  return json({ ok: true });
}
