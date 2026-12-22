import { json, clip, isAdmin, noKV, getSite, allOrders, getOrder, saveOrder, deleteOrder, customerOrder, PAID, newToken, logStatus, fireHook } from './_lib.js';

const STATUSES = ['new', 'pay', 'verify', 'paid', 'review', 'work', 'done', 'cancel'];

// What the customer may see about their order: status, amount due, and (once paid) their downloads.
function publicView(o, site) {
  const v = { no: o.no, status: o.status, note: o.note || '', at: o.at, due: o.due || 0, receipt: !!o.receipt, log: o.log || [{ s: o.status, at: o.at }],
    items: (o.items || []).map(l => ({ id: l.id, name: l.name, qty: l.qty })) };
  if (PAID.includes(o.status)) {
    v.downloads = [];
    for (const l of o.items || []) {
      const it = site && (site.items || []).find(x => x.id === l.id);
      if (!it) continue;
      (it.files || []).forEach(f => v.downloads.push({ item: it.name, name: f.name, fid: f.fid }));
      (it.links || []).forEach(k => v.downloads.push({ item: it.name, name: k.t, url: k.u }));
    }
  }
  return v;
}

export async function onRequestGet({ request, env }) {
  const e = noKV(env); if (e) return e;
  const u = new URL(request.url), no = u.searchParams.get('no');
  if (no) {
    const o = await customerOrder(env, no, u.searchParams.get('phone'));
    if (!o) { await new Promise(r => setTimeout(r, 300)); return json({ error: 'not found' }, 404); }
    return json({ order: publicView(o, await getSite(env)) });
  }
  if (!(await isAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  return json({ orders: await allOrders(env) });
}

export async function onRequestPost({ request, env, waitUntil }) {
  const e = noKV(env); if (e) return e;
  let b; try { b = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const phone = clip(b.phone, 20).replace(/[^\d+]/g, '');
  if (!clip(b.name, 80).trim() || phone.replace(/\D/g, '').length < 9) return json({ error: 'الاسم والجوال مطلوبة' }, 400);
  const site = await getSite(env);
  const priceOf = l => {            // trust the saved catalogue, not the browser
    const it = site && (site.items || []).find(x => x.id === l.id);
    const p = it ? it.price : null;
    return p == null || p === '' ? null : Math.max(0, +p || 0);
  };
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 50).map(l => ({
    id: clip(l.id, 40), name: clip((site && (site.items || []).find(x => x.id === l.id) || {}).name || l.name, 160), qty: Math.max(1, Math.min(99, parseInt(l.qty) || 1)), price: priceOf(l)
  }));
  if (!items.length) return json({ error: 'الطلب فاضي' }, 400);
  const sub = items.reduce((s, l) => s + (l.price || 0) * l.qty, 0);
  const vat = !!(site && site.settings && site.settings.vat === true);   // VAT only when switched on in the admin
  const total = Math.round(sub * (vat ? 115 : 100)) / 100;
  let no; do { no = 'H-' + String(10000000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90000000)); /* 8 digits: room for tens of millions */ } while (await getOrder(env, no));
  const order = {
    no, status: total > 0 ? 'pay' : 'new', note: '', at: new Date().toISOString(),
    name: clip(b.name, 80).trim(), phone, company: clip(b.company, 120), msg: clip(b.msg, 1500), items, total, due: total,
    optin: b.optin === true,
    src: clip(b.src, 60).toLowerCase().replace(/[^a-z0-9_\-\/\u0600-\u06FF]/g, '') || 'direct'
  };
  order.tok = newToken(); logStatus(order, 'new'); if (order.status !== 'new') logStatus(order, order.status);
  await saveOrder(env, order);
  if (waitUntil) waitUntil(fireHook(env, 'order.created', order));
  return json({ order: Object.assign(publicView(order, site), { tok: order.tok }) }, 201);
}

export async function onRequestPatch({ request, env, waitUntil }) {
  const e = noKV(env); if (e) return e;
  if (!(await isAdmin(request, env))) return json({ error: 'unauthorized' }, 401);
  let b; try { b = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const o = await getOrder(env, b.no); if (!o) return json({ error: 'not found' }, 404);
  if (b._delete) { await deleteOrder(env, o.no); return json({ ok: true, order: null }); }
  {
    if (b.due != null && !isNaN(+b.due)) o.due = Math.max(0, +b.due);
    if (STATUSES.includes(b.status) && b.status !== o.status) { o.status = b.status; logStatus(o, b.status); }
    if (b.status === 'paid' && !o.paidAt) { o.paidAt = new Date().toISOString(); if (waitUntil) waitUntil(fireHook(env, 'order.paid', o)); }
    if (b.note != null) o.note = clip(b.note, 500);
  }
  await saveOrder(env, o);
  return json({ ok: true, order: o });
}
