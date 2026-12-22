/* Some embedded viewers block HTML form submission (sandbox without allow-forms): the submit event never fires.
   Run every form ourselves: a submit button click or Enter in a field dispatches the submit event directly. */
(function () {
  function fire(f) {
    if (f.reportValidity && !f.reportValidity()) return;
    f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button, input[type=submit]');
    if (!b || !b.form) return;
    var t = (b.getAttribute('type') || 'submit').toLowerCase();
    if (t !== 'submit' || b.disabled) return;
    e.preventDefault(); fire(b.form);
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey) return;
    var t = e.target;
    if (!t || t.tagName !== 'INPUT' || !t.form || /^(button|checkbox|radio|file|submit)$/.test(t.type)) return;
    e.preventDefault(); fire(t.form);
  }, true);
})();
/* Some viewers (sandboxed previews, private modes) block browser storage and throw on any access.
   Swap in an in-memory store there so the site and the admin panel still work. */
(function () {
  ['localStorage', 'sessionStorage'].forEach(function (k) {
    try { window[k].setItem('__t', '1'); window[k].removeItem('__t'); return; } catch (e) {}
    var m = new Map(), s = {
      getItem: function (x) { return m.has(x) ? m.get(x) : null; }, setItem: function (x, v) { m.set(x, String(v)); },
      removeItem: function (x) { m.delete(x); }, clear: function () { m.clear(); }, key: function (i) { return Array.from(m.keys())[i] || null; },
      get length() { return m.size; }
    };
    try { Object.defineProperty(window, k, { value: s, configurable: true }); } catch (e) {}
  });
})();
/* Shared helpers for the public site and the admin panel. */
(function () {
  const LS_SITE = 'hz.site', LS_ORDERS = 'hz.orders';
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };
  const clone = o => JSON.parse(JSON.stringify(o));
  const FONTS = ['Alexandria', 'IBM Plex Sans Arabic', 'Readex Pro', 'Tajawal', 'Cairo', 'Almarai', 'Noto Kufi Arabic', 'El Messiri', 'Rubik', 'Noto Naskh Arabic'];

  async function api(path, opt) {
    const r = await fetch('/api/' + path, Object.assign({ headers: { 'content-type': 'application/json' } }, opt || {}));
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('json')) throw new Error('no-api');
    const j = await r.json();
    if (!r.ok) { const e = new Error(j.error || 'error'); e.status = r.status; throw e; }
    return j;
  }

  /* fill missing keys from defaults so old saves keep working */
  function merge(def, v) {
    if (Array.isArray(def)) return Array.isArray(v) ? v : def;
    if (def && typeof def === 'object') {
      const o = {}; const src = v && typeof v === 'object' ? v : {};
      for (const k of new Set([...Object.keys(def), ...Object.keys(src)])) o[k] = k in def ? merge(def[k], src[k]) : src[k];
      return o;
    }
    return v === undefined ? def : v;
  }
  function fixSections(d) {
    const ids = d.sections.map(s => s.id);
    window.HZ_DEFAULT.sections.forEach(s => { if (!ids.includes(s.id)) d.sections.push(clone(s)); });
    return d;
  }

  /* where the visitor came from: ?src= / utm_source / ref, kept 30 days (last touch) */
  const SRC_KEY = 'hz.src';
  (function () {
    try {
      const q = new URLSearchParams(location.search);
      let v = q.get('src') || q.get('utm_source') || q.get('ref') || '';
      const c = q.get('utm_campaign') || q.get('c') || '';
      v = String(v).toLowerCase().replace(/[^a-z0-9_\-\u0600-\u06FF]/g, '').slice(0, 30);
      if (!v && document.referrer) {
        const h = (new URL(document.referrer)).hostname;
        if (h && h !== location.hostname) v = /tiktok/.test(h) ? 'tiktok' : /haraj/.test(h) ? 'haraj' : /snapchat/.test(h) ? 'snap' : /(^|\.)(x|twitter|t)\.co/.test(h) ? 'x' : /instagram/.test(h) ? 'instagram' : /google/.test(h) ? 'google' : /whatsapp|wa\.me/.test(h) ? 'whatsapp' : '';
      }
      if (v) localStorage.setItem(SRC_KEY, JSON.stringify({ s: v, c: String(c).replace(/[^\w\-\u0600-\u06FF]/g, '').slice(0, 30), at: Date.now() }));
    } catch (e) {}
  })();
  function source() {
    try { const j = JSON.parse(localStorage.getItem(SRC_KEY) || 'null'); if (j && Date.now() - j.at < 30 * 864e5) return j.s + (j.c ? '/' + j.c : ''); } catch (e) {}
    return 'direct';
  }
  const PX = {};
  const HZ = {
    source,
    mode: 'local', FONTS, clone,
    esc: s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    safeUrl: u => /^https:\/\//.test(String(u || '')) ? String(u) : '',
    safeImg: u => /^(https:\/\/|data:image\/(png|jpe?g|webp|gif);base64,|assets\/[\w\-\/]+\.(webp|png|jpe?g)$)/.test(String(u || '')) ? String(u) : '',
    nf: new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 2 }),
    money(n, d) { return HZ.nf.format(n) + ' ' + ((d && d.settings && d.settings.currency) || 'ر.س'); },

    async load(key) {
      try { const j = await api('site', key ? { headers: { 'x-admin-key': key } } : undefined); HZ.mode = 'server'; return fixSections(merge(window.HZ_DEFAULT, j.site || {})); }
      catch (e) { HZ.mode = 'local'; return fixSections(merge(window.HZ_DEFAULT, ls.get(LS_SITE, {}))); }
    },
    async save(site, key) {
      if (HZ.mode === 'server') return api('site', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-admin-key': key }, body: JSON.stringify({ site }) });
      if (!ls.set(LS_SITE, site)) throw new Error('الحجم كبير، صغّر الصور');
      return { ok: true };
    },
    async login(key) {
      if (HZ.mode === 'server') { await api('login', { method: 'POST', body: JSON.stringify({ key }) }); return true; }
      return key === (ls.get('hz.localkey', 'admin123'));
    },

    /* orders */
    async createOrder(o) {
      o = Object.assign({}, o, { src: source() });
      if (HZ.mode === 'server') return (await api('orders', { method: 'POST', body: JSON.stringify(o) })).order;
      if (window.HZ_STATIC) throw new Error('static');
      const list = ls.get(LS_ORDERS, []);
      const total = +o.total || 0;
      const at = new Date().toISOString(), tok = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
      const order = Object.assign({}, o, { no: 'H-' + String(Date.now()).slice(-6), status: total > 0 ? 'pay' : 'new', at, note: '', total, due: total, tok, log: [{ s: 'new', at }].concat(total > 0 ? [{ s: 'pay', at }] : []) });
      list.unshift(order); ls.set(LS_ORDERS, list); return Object.assign(HZ._view(order), { tok });
    },
    _view(o) {
      const v = { no: o.no, status: o.status, note: o.note || '', at: o.at, due: o.due || 0, receipt: !!o.receipt, items: o.items || [], log: o.log || [{ s: o.status, at: o.at }] };
      if (['paid', 'review', 'work', 'done'].includes(o.status)) {
        const site = Object.assign({}, window.HZ_DEFAULT, ls.get(LS_SITE, {}));
        v.downloads = [];
        (o.items || []).forEach(l => { const it = (site.items || []).find(x => x.id === l.id); if (!it) return;
          (it.files || []).forEach(f => v.downloads.push({ item: it.name, name: f.name, fid: f.fid }));
          (it.links || []).forEach(k => v.downloads.push({ item: it.name, name: k.t, url: k.u })); });
      }
      return v;
    },
    async track(no, phone) {
      if (HZ.mode === 'server') return (await api('orders?no=' + encodeURIComponent(no) + '&phone=' + encodeURIComponent(phone))).order;
      const o = HZ._find(ls.get(LS_ORDERS, []), no, phone);
      if (!o) throw new Error('not-found'); return HZ._view(o);
    },
    _find(list, no, key) {
      key = String(key || '');
      return list.find(x => x.no === no && ((key.length >= 12 && x.tok === key) || (/^\d{4}$/.test(key) && String(x.phone).replace(/\D/g, '').endsWith(key))));
    },
    _log(o, s) { o.log = o.log || []; if (!o.log.length || o.log[o.log.length - 1].s !== s) o.log.push({ s, at: new Date().toISOString() });
    },
    async uploadReceipt(no, phone, file) {
      if (file.size > 10e6) throw new Error('حجم الإيصال لازم يكون أقل من ١٠ ميجا');
      if (HZ.mode === 'server') {
        const r = await fetch('/api/receipt?no=' + encodeURIComponent(no) + '&phone=' + encodeURIComponent(phone), { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'فشل رفع الإيصال'); return j;
      }
      const list = ls.get(LS_ORDERS, []); const o = list.find(x => x.no === no); if (!o) throw new Error('not-found');
      o.receipt = { fid: 'local:' + no, type: file.type, at: new Date().toISOString() }; o.status = 'verify'; HZ._log(o, 'verify');
      try { localStorage.setItem('hz.file.local:' + no, await HZ.fileToData(file)); } catch (e) {}
      ls.set(LS_ORDERS, list); return { ok: true, status: 'verify' };
    },
    /* accounting (private) */
    async finLoad(key) {
      if (HZ.mode === 'server') return (await api('fin', { headers: { 'x-admin-key': key } })).fin;
      return ls.get('hz.fin', null);
    },
    async finSave(key, fin) {
      if (HZ.mode === 'server') return api('fin', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-admin-key': key }, body: JSON.stringify({ fin }) });
      if (!ls.set('hz.fin', fin)) throw new Error('المساحة ممتلئة');
      return { ok: true };
    },
    /* WhatsApp Cloud API + marketing webhook (server only) */
    async waStatus(key) { if (HZ.mode !== 'server') return { configured: false, local: true }; return api('wa', { headers: { 'x-admin-key': key } }); },
    async waSend(key, payload) { return api('wa', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': key }, body: JSON.stringify(payload) }); },
    async hook(key, method, url) {
      if (HZ.mode !== 'server') throw new Error('يتفعل بعد إطلاق الموقع');
      return api('hook', { method: method || 'GET', headers: { 'content-type': 'application/json', 'x-admin-key': key }, body: method === 'PUT' ? JSON.stringify({ url }) : undefined });
    },
    async advisor(key, payload) { return api('advisor', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': key }, body: JSON.stringify(payload) }); },
    /* WhatsApp inbox */
    async waChats(key, since) { return api('wa/chats' + (since ? '?since=' + since : ''), { headers: { 'x-admin-key': key } }); },
    async waMsgs(key, phone, q) { return api('wa/messages?phone=' + encodeURIComponent(phone) + (q && q.after ? '&after=' + q.after : '') + (q && q.before ? '&before=' + q.before : ''), { headers: { 'x-admin-key': key } }); },
    async waPost(key, body) { return api('wa/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': key }, body: JSON.stringify(body) }); },
    async waPatch(key, body) { return api('wa/chats', { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-admin-key': key }, body: JSON.stringify(body) }); },
    async waFile(key, phone, file, caption) {
      return api('wa/media?phone=' + encodeURIComponent(phone), { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name), 'x-caption': encodeURIComponent(caption || ''), 'x-admin-key': key }, body: file });
    },
    async waMedia(key, id) {
      const r = await fetch('/api/wa/media?id=' + encodeURIComponent(id), { headers: { 'x-admin-key': key } });
      if (!r.ok) throw new Error('الملف غير متاح'); return URL.createObjectURL(await r.blob());
    },
    async listOrders(key) {
      if (HZ.mode === 'server') return (await api('orders', { headers: { 'x-admin-key': key } })).orders;
      return ls.get(LS_ORDERS, []);
    },
    async updateOrder(key, no, patch) {
      if (HZ.mode === 'server') return api('orders', { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-admin-key': key }, body: JSON.stringify(Object.assign({ no }, patch)) });
      const list = ls.get(LS_ORDERS, []); const o = list.find(x => x.no === no);
      if (o) { if (patch.due != null) o.due = +patch.due; if (patch.status && patch.status !== o.status) { o.status = patch.status; HZ._log(o, patch.status); } if (patch.note != null) o.note = patch.note; }
      ls.set(LS_ORDERS, patch._delete ? list.filter(x => x.no !== no) : list); return { ok: true, order: o };
    },
    async submitReview(r) {
      if (HZ.mode === 'server') return api('reviews', { method: 'POST', body: JSON.stringify(r) });
      if (window.HZ_STATIC) throw new Error('التقييم يتفعل قريبًا. أرسل رأيك على واتساب 0535759400');
      const o = HZ._find(ls.get(LS_ORDERS, []), r.no, r.phone);
      if (!o) throw new Error('not-found');
      const list = ls.get('hz.reviews', []);
      if (list.some(x => x.no === r.no)) throw new Error('قيّمت هذا الطلب من قبل، شكرًا لك');
      list.unshift({ id: 'r' + Date.now(), no: r.no, name: r.name || o.name, stars: +r.stars || 5, text: r.text, at: new Date().toISOString(), service: (o.items || []).map(l => l.name).join('، ') });
      ls.set('hz.reviews', list); return { ok: true };
    },
    async listReviews(key) {
      if (HZ.mode === 'server') return (await api('reviews', { headers: { 'x-admin-key': key } })).reviews;
      return ls.get('hz.reviews', []);
    },
    async delReview(key, id) {
      if (HZ.mode === 'server') return api('reviews?id=' + encodeURIComponent(id), { method: 'DELETE', headers: { 'x-admin-key': key } });
      ls.set('hz.reviews', ls.get('hz.reviews', []).filter(x => x.id !== id)); return { ok: true };
    },
    /* orders remembered on this device, so tracking needs no typing */
    myOrders() { return ls.get('hz.my', []); },
    rememberOrder(no, key) { const l = ls.get('hz.my', []).filter(x => x.no !== no); l.unshift({ no, key }); ls.set('hz.my', l.slice(0, 20)); },
    forgetOrder(no) { ls.set('hz.my', ls.get('hz.my', []).filter(x => x.no !== no)); },
    trackLink(no, key) { return location.origin + location.pathname + '#track-' + no + '-' + key; },
    STATUS: { new: 'طلب جديد', pay: 'بانتظار التحويل', verify: 'بانتظار التحقق من الحوالة', paid: 'تم الاعتماد', review: 'قيد المراجعة', work: 'قيد التنفيذ', done: 'مكتمل', cancel: 'ملغي' },
    PAID: ['paid', 'review', 'work', 'done'],

    /* files */
    fileToData: f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); }),
    async uploadFile(key, file) {
      if (HZ.mode === 'server') {
        const r = await fetch('/api/files', { method: 'PUT', headers: { 'x-admin-key': key, 'x-file-name': encodeURIComponent(file.name), 'content-type': file.type || 'application/octet-stream' }, body: file });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'فشل الرفع'); return j;
      }
      if (file.size > 3e6) throw new Error('في وضع المعاينة الحد ٣ ميجا. بعد الرفع على الاستضافة يصير ٩٥ ميجا.');
      const id = 'local:' + Date.now().toString(36);
      localStorage.setItem('hz.file.' + id, await HZ.fileToData(file));
      return { fid: id, name: file.name, size: file.size, where: 'local' };
    },
    async fileURL(key, fid, name) {           // admin: view a stored file
      if (String(fid).startsWith('local:')) return localStorage.getItem('hz.file.' + fid) || '';
      const r = await fetch('/api/files?fid=' + encodeURIComponent(fid) + '&name=' + encodeURIComponent(name || 'file'), { headers: { 'x-admin-key': key } });
      if (!r.ok) throw new Error('الملف غير متاح'); return URL.createObjectURL(await r.blob());
    },
    downloadURL(no, phone, fid) {             // customer: download after approval
      if (String(fid).startsWith('local:')) return localStorage.getItem('hz.file.' + fid) || '#';
      return '/api/download?no=' + encodeURIComponent(no) + '&phone=' + encodeURIComponent(phone) + '&fid=' + encodeURIComponent(fid);
    },
    async drive(key, method) {
      const r = await fetch('/api/drive/' + (method === 'start' ? 'start' : 'status'), { method: method === 'start' ? 'POST' : method === 'off' ? 'DELETE' : 'GET', headers: { 'x-admin-key': key } });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'خطأ'); return j;
    },

    source,
    /* ad pixels: injected only when an ID is set in the admin */
    pixels(d) {
      const m = (d && d.settings && d.settings.mkt) || {}, id = k => String(m[k] || '').trim().replace(/[^\w\-]/g, '');
      const add = src => { const sc = document.createElement('script'); sc.async = true; sc.src = src; document.head.appendChild(sc); };
      const w = window;
      if (id('tiktok') && !PX.tt) { PX.tt = 1;
        const t = w.ttq = w.ttq || []; t.methods = ['page', 'track', 'identify']; t.methods.forEach(k => { t[k] = function () { t.push([k].concat([].slice.call(arguments))); }; });
        add('https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=' + id('tiktok') + '&lib=ttq'); t.page(); }
      if (id('snap') && !PX.sn) { PX.sn = 1;
        const a = w.snaptr = function () { a.handleRequest ? a.handleRequest.apply(a, arguments) : a.queue.push(arguments); }; a.queue = [];
        add('https://sc-static.net/scevent.min.js'); w.snaptr('init', id('snap')); w.snaptr('track', 'PAGE_VIEW'); }
      if (id('meta') && !PX.fb) { PX.fb = 1;
        const f = w.fbq = function () { f.callMethod ? f.callMethod.apply(f, arguments) : f.queue.push(arguments); }; if (!w._fbq) w._fbq = f; f.push = f; f.loaded = true; f.version = '2.0'; f.queue = [];
        add('https://connect.facebook.net/en_US/fbevents.js'); w.fbq('init', id('meta')); w.fbq('track', 'PageView'); }
      if (id('ga') && !PX.ga) { PX.ga = 1;
        w.dataLayer = w.dataLayer || []; w.gtag = function () { w.dataLayer.push(arguments); };
        add('https://www.googletagmanager.com/gtag/js?id=' + id('ga')); w.gtag('js', new Date()); w.gtag('config', id('ga')); }
    },
    /* one event name in, each pixel's own name out */
    px(ev, v) {
      const w = window, val = v && v.value ? { value: +v.value, currency: 'SAR' } : {};
      const map = { view: ['ViewContent', 'VIEW_CONTENT', 'ViewContent', 'view_item'], cart: ['AddToCart', 'ADD_CART', 'AddToCart', 'add_to_cart'],
        order: ['PlaceAnOrder', 'PURCHASE', 'Lead', 'generate_lead'], contact: ['Contact', 'SIGN_UP', 'Contact', 'contact'] }[ev];
      if (!map) return;
      try { if (w.ttq && PX.tt) w.ttq.track(map[0], val); } catch (e) {}
      try { if (w.snaptr && PX.sn) w.snaptr('track', map[1], v && v.value ? { price: +v.value, currency: 'SAR' } : {}); } catch (e) {}
      try { if (w.fbq && PX.fb) w.fbq('track', map[2], val); } catch (e) {}
      try { if (w.gtag && PX.ga) w.gtag('event', map[3], val); } catch (e) {}
    },
    applyDesign(d) {
      const s = document.documentElement.style, g = d.design;
      s.setProperty('--p', g.primary); s.setProperty('--p2', g.primary2); s.setProperty('--a', g.accent);
      s.setProperty('--paper', g.paper); s.setProperty('--ink', g.ink); s.setProperty('--r', (+g.radius || 0) + 'px');
      s.setProperty('--fd', '"' + g.display + '"'); s.setProperty('--fb', '"' + g.body + '"');
      const fam = [...new Set([g.display, g.body])].filter(f => FONTS.includes(f)).map(f => 'family=' + f.replace(/ /g, '+') + ':wght@400;500;600;700').join('&');
      let l = document.getElementById('hzfonts');
      if (!l) { l = document.createElement('link'); l.id = 'hzfonts'; l.rel = 'stylesheet'; document.head.append(l); }
      const href = 'https://fonts.googleapis.com/css2?' + fam + '&display=swap';
      if (l.href !== href) l.href = href;
    },
    LOGO: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAACgCAYAAACLz2ctAAAdHUlEQVR42u19aZSV5Zntfp73+05VUYABBBW1TUciUAU4YBIzlvZNco0x6ST2qeQqg9AKKiIYNMMdcupkpdOd5ZCghHTRDtCQvmlObl9ztXPTSW5i9XJF0wkxoFWShKAogyKIDEVVnfO9z74/vlNloWIYTkEN7/7hYgF+nGHXfp/p3Q8QEBAQEBAQEBAQEBAQEBAQEBAQ0I8h4SMICAgY0uoXVDDgBCKXUzAl3fTmeXE4xwNODMqkg4AAcMG3r32XN7mQht89vejBfwfS3w8EDKgw8ShAk0DyBgB1S6+pExffANFLBRwL1b1M/H08rf2etsZCCQIeLRWj8CkHvKniNWYVIh4A65tnnSsltxDkx7UqM4FmQOKhsTvdG+clu4d9H8BzMEi3SgYCBhwb8aT7qC34+uZZ57LkrkaXZSXWqYDAOkseQgEB31kCiVMjjzMBPIemnAD5QMCAYwrF2K1e0/8ue0qxtvbj1oVbomHRe5AQVvIGISDiAAEIQkQgrIG6zLH+w4GAIbnoTi5k8rLr6pSlj3SJflBUrlSRjHUkHqBARA9JGZQU5wTmt8L7HYGAAUeneLlcT3Jx/jdnvy3J8N3CZB7EfVxirWbJA6BB4N40V6VQVGAJWkecfnALAKApT+QDAQMOo3bZwlottLYS+bwhn+dZd91ac0pmz7xEMUMo50BkLAiwlBgoAoG+xRPVEk/AXijtGSXHWlMJBBwS1RRKfaEpbkUByBeKaJ4e1x2s/5i4V26G6gdcFNXQe9AIgARE/wSZCBEhmQhl167tXRaO4IDDHreCJkFjvggAdcvm/JWa3siMvddFUY0lHlYsGSDSkwMf6YOJhBG2bcmv6uxJZI4SGr6fQZxg5HKa/ipv9UtnnTtl2Zw7QC7XyP2FEDVWLBmMhIiWyXekz4YoYGCnQbYBAHI5CQoYUM5suxOMPKfcPfNiieP/ZGBWq+LpKCawzmJZ8eTYBEhIQEWALiS6+3hebiDgYMtuBQTyfEfzvFOGlTquIvRGcXqxgsdPvNcd7BDZU3K2KxBwqCteU07QlCcEfNe9M8d0ML7EurrmI8p8QlXAkiekfNRW5N8UihNIIuv/MPns5wEA+TzDMMJQUzv2/BfdCYYQCyG4WJ0Oozf2ZLWVZb1JHKslpbtaF6y8rdzCY1DAodWzJQSY+rc3jkJt+yVUdyXBrMvEY1nyoDdLk0ypvMhQhN4DZhsB4Fh6wCELHmBql8vlNB2PSsk3YenlVVPvvvYiq+3Mm7rvaSa6ScWNtWLJSLLPvluCoiI07hVErcf7uEDAAdI2y7flBSIEwPqlcz9a5U5rZox/hmKhiIy0rsTT/NGXVI6BgRCFKF5V6osAkK1vk5CEDOajthzgT10+d6LRrhXjNRLHZ8MIeENayztMz7YvXpVCkMi2zqqR+wGg0FpgIOBgQg4K5ADJW10um8HYYXVC+bCZfUZd9F5ouV+bCmQfK97h2nu2+YzSC52/B4A8AgEHeq8WAKRJBE0kRAzIo27Z7NPFZC6BuRq7c2EEk3JJpeKZ7VEUAI0Qwa6Wceg43qcFAvaLZm2PgBnyginNsyeh5D5L2scgmOZUa9JanjCdUBE5aUGBQsx7LyLPorHgj6cEEwjYL4rIEORhaYx39SgmVR9nFxe4KncJoWDJQE+WWSon+fWmjRRFO0p44XhLMIGAJ7t7kQ6EcsLShVVV2NdIk7lweI+Iq7FiiYAYBCclxjv8FJbCPDstkt2VeGIg4EkjXp7Tm+cN6+gsXaHuwPWA+5DELp1ENutWPNc/PRH4bEz3YiBgP0dDLhcdwI7MO+r3dBVa69hNvAvvnTu+S+1zXUmxQZ28SyJ3BhIDiyVLL/r00xappNkPKVuTzr37jnUMPxDwBOHA+B3y0oFarsuuMDSCdXf99Wip9pcWvc0Qwye0KhNZKQGT7hF40X6v4GYU4XN73Vl7gzVHPyyniAjTlpkcMigw5TtzGoXyBfOcpk5jmoGkCfqx4r2xBSIQdoG86embVz4Asrs7ExQQ/cnAR6Sc1d44ilK8GJ6NTOwqrY5GiSWgN0Ig0t8V7w0dOAKCEq07A26S4/GFCQSsSJ8W0t0JkHKvdtryG8Yl1nGF9x0fE5FLo5p4nO9MYF2H3L0YcBkUxIG0/VD3UqWeGgh47GELs9msbh4/StdhRQkAGpbdNHynFS8037VA1X1aY5dh4pEcLHkBFANJ8d74tg1OHUv+BXZha/p7+RADnrCTlTl9ZMUO945Re2xna520AIZ82TVqWXa4YsRfgpwFQT0FpwvgQHbfr5VBUELyWhU7Fos/re1q/+QTSwodx9sFCQp4FMhLnsjl/LrtZwD5vAeAactvGJckxSsE9knCPqCZaCw8AZ9esC2PRg2WFEsAwiA7zz4bxScqJF+BgEdTQC4rHnI5nfK2ze/xVvyqxvJh1RhMPFhMLB0YlcF5shgh4NZCBXrAgYBHOokMSF5gQJ7T7pgxzg+L/krw/CfA6CJVGUdvNO85IOp4x1uFFgKQPYc4agUC9vHRC9jF37727E7iIxS5CsaPaHUUs+RB85aORYkM6miapDgVJrYL4Ia0BBOy4BPimTd1+dWjDho+L8QtmolUigmtM/EAdXAr3qH371IC+hecYxuOcwgV4U7IkZFvwuprRnpf9XkhZomqWGfiy1ch3aCN897iExGgs/2Vg+2VfGwg4OHm3gDEXVWjFPyoRm40zAiFgwy90hXZLYPYmylibyDgCUKpvXaPEb9g4otQ1bSuV5mjZ4D5fRAQ0HN/W75QrFQCEgj4Vp4DhGxadO8+JnafCX4hTkwip6IiIAygDR1CUkhChC/3PiECAfve+ALPfP4fWxH72SzabPP+/xB8RSJVjSOVKFKkhGQvMg42Qpo4pywmByjuB6+N4Ycs+IRRsW3+6ucBrDn/O7N+XirpRCTJZBGZQsX5AtRr5EZCIPAsx0vsJuLJv8dRkSEEAMABb6XnKv30QMAjMqNIOyHrb8xvA7ANwM+Qg04ede25cPwovf+AABMAOZfACBGJRCCp5S2sJ4ofiJlz+SISgf2JVR0MO19PckuuoSnnWvAo8NWWBAQacg3RgfETaztKfixKpTrE7lyA7xbgfSI4S6NIAQETA+mt29xnwGTTpGkmVl9KHq/1xcv/Y9F391WqDRcU8BjiwonNO+TS7Zf6PFsEOUhLviUBWvYC2AtgEwC8d/mMca8W3VTn8E5fSuqgmAaTiRpHpwMAvIGpncbAEAEFIDjgq2s7Kv2KgwJWjJpMJ4S7BxZ6YdK9M8c4H70XDp8WwfshGA9gBCDdvi7Sr8ewMs5ZyS9/+uYHFyCX07JXTVDA/nU4S0/EBPbKFPN5bly4ejeAR0D867RlM9/pqRcB8lmAfymqUo4R+2X0KyrOSn6/Gf/XG0v1gYD9eAFW6haQy+X0UTzqWtBiENgGrP49gN9PXjb3cQG3gLxeIDWpkWl/U0KWXUBknzq/C304Xh5wIsf512YVjQU/adWCMW5/+wPq3Cfpuydr+hUBTaJImSTrq4qlj637/Hd3VOImXChEn8RvtG5tNn7XS9Vvq1ubzWyc/e3dIB42810C1X5XxKZQVEHKVmzcuKvHHT/0ggcu2lrrEsvU7KsHfLkis1ESvggnPW3/fqfZwp3rVqwr9WzXRChED1zk87YOsHW59Ic/ErnEYnda6mjf745gQeKBcnkJTRAAhqCAgyAWzMNyuZwa+UFXFVWDNPS3DERFfeI9EzyHsnUr+qDEGHByBuzwL6O3jSf5dhat/yWE7HlJRRHsRx/WuANONFJLCzEkl0OlzhKP/tcnLjvEiezXuDyGFQg4SPDV1JiSTi53mThCmpBIf1z0KsJ9gNsTCDjIJg0nfX3mGIVMhjdAKP3yIlI697xfJTlQVm4GAg6CpTMAoCOixRLpREv6YwEavZfQ/aL0YsfLrHABGqEMc7Jm6/I2dfnVo2h4v6g60vt+2Y9iuRls2N6WLxQb6xtdOVQICjiQD9+6XDZDqb7CyHcy8QCo/fbVpkYj7QBQaK1jiAEx0LcfARhb9WdIbIaqnkXv2U+npAmBmJlXj5fRx6OGASdQVRwy4wlc3K+n89m9BEwSc7IvEHBQTMHkyl+tfUCcjk5tevspC4UUFYDcbVIKCjjQkV2bVeTzNuXO2ZOgeoOKarrvrT/7QSto+BUpm3rWMfQBQhZ8AqKpAgpWl8sOZ0a/JMCZliTsY2Mjw2uD/nIc8rQnc5CdQQEHMgpZhYAcNew94nANSIX27dyfqKhEKqLHeMSLiJEQyrYNt6052Je3m4MC9nXsly3YaXfMqHWRmyWRRiwm1ofqRwKkt8dAboLgUlX357SjHvcXekuEsrXbpqRS1zCDAp5IrE3Vb+ywzEcgzKa7fvuIfAaKqohxp3f84ojSwZshskZU5agvIkGggk4Cr/aaAwxH8MDKPLIOjQV/3p3zToXh8+q0BtZHiQdBiVXM/A6SX9j484O/emJJoYNdyWrzydMSOQBHOm9IwAEE9oJ8BgBwaU4DAQccAcsxTlXxo1rlPmiJ77ujV0CQEOKh1kWrVqNQ8NOb58VtS9ZsMpMfIRIBj7CPK6CogCK7I29bAGDar/9YFQg4QHD5DxdWIdcQobFgk5fNqheRJZYY+zDLNo2c0tuPldEd6Z46yLp5Z3gQIhF/al2lgyLiIEegghQCCnhuPe/Mtx8EIOOf35UEAg4QbHtu97Bz8PYIAJXyKRdHF8F79MnEC0E4VUv8QYhbuuGW+559bX9bnhDQDU8eE/AhifRI79wJU3OvDYXGfBHZrI54cUQg4EDBUy+9c++W/KrOKffMniTAVWUPGPYJ+RQE2QFyWdXLLz0KUsq2GemxnGuINsxa0w7RFZb4fUDa3njrqiWVNBNaKwBM//AoraurYyDggLlslLdL7rq1xlSXiLoLaEkf3XYjJY6U5n+tp1TftS7/yMFDOrmETD2vbgRI2T/MfgngN5px8paOrt0ucpTEoNvRc4OgKRBwwJRdAOyreqXBqc4g2D1XXHHHAs1EaiV7Gs4txUsH2rt3yfROJibFu/ahqUm2zFnVKYq/sZLfXfai4WFJ7RyMtrkmyTwDAOu2r/DSB4OoCIXoygsSRGzSvTPHqMf1Ekk1S+yLzJcgQKMX4KEqF/0UI6Pim/3FQmOh566JtJcet+roRxK5a1KP6zev7YkKJOGOjsye/eUaICuwFDMoYJ+jKb1BoXS3Io4+3WdlF4ISO7XE/wvhV6ybv2LfuvnputjD/h+5nG64fU17DKyi969I6vjPt2jF7cQ4FE+Ee1AgYMWWGYL198w5Xx2uFpG+sVwjKGnWuwOKb7UuWPlC9x0TvLUbAwGgKO2PA/KTsuPVmw6NkYSBm9oaC8XyEC0DAfv9Gg2w7tuzT4PyToH+Ofti2sVIiVTM7CVvsqR158onylmvHemIadvNhQMg/s1KfnePu/+hNUChGQSyDQDQlpUTYb4acLzTw2uzTumuFtG/YLpQQypfchECLAJYuXHhA9/DV2FH5VRVNhaKPB+D4j+ggteVhwgRobGIpLwRsw/LL4GAlUAupxCwflvthyHICaB9cPSmxZHIqSV+TXUc/y1ECDvKbUWSxoK/XbzyDyQfordi+ftn9xyNqECAXaDt6at7wIGAlSRfPm91d/31BMnIMlEZSZr1kfrBiv43Km7Vuvkr9h7veJQS/w5wgzh9zahGyhpJtKtyVy8LkUDA/mrCO+2OGbUS8280jia8tju4wg6lsVOCO+Hky0+9fPZjx0W+fN5AytMLV/2OJv9k3pfS7kj5eSKA4GXN8MW+HMMPBDxOTLhnYQb5vPnq+Hqtdo3WlfiKk48gKKTZAfG2unXBAz8+woTjTxsjCehYLAjxWLr7jigvGTPStrPWXsUJ3AARcJRH76ZF93ZN+fbsT0HwFZQ8++BzJAQisXNM/IqDVVVf6zkkj7evXCbxU4u+u5XAP9Fbe9pBEROnCtH2DQ93dZ4oB/FAwCM8bnu6Hfm8TV52XT1Nv+ZiN4pmld3z0b3wUCSxkv+uVsff3Dx/xd6yiz4r9p5IKXVlHoJiXTS8WqESJcXiehDfR6HgeyLCPoYLDPtTinHoD2zdgnGxHHDfiKrij1gxSSDiKn4nN46UiV9fYnTDMzfd93w6Xd1oFX5Puvu/3d1+2pUXbrWSL5H2OEt6Z9uiB3/yJu8bfbs2IOBPnLo5zSMP5GFTl82+3iB3iUhtWSUqq36RCL3tUOh/nTRu/+pCax0rEvsd9qBPVa4h1xCla8dOjPIhDCMcOdrq2wSN8OfdM3sSKbe6TDzCiqXKllyItNOR+OdJu2P0CH6v9zBBH47yS7axUQuoM6BFTvSqiBADHoGpUCFbsPp75pyfUbkPTidbseKtNkIAJn4XFN8YWeq4v2XOqs4TokYi3FzXUfXu0a8Mx0nagxhwGExvnhfXIRtBQAFmuJrM++HpK5t0kBCBka8auKI6ynz3iSWFDhAyvXleBOb6/Dtal3+k45e33LO/9zArEGLAk5fxSs+2c0y8b+7wqMtuB/RWgQ1L/06Fjt404zWtipzvKv1PSvu88sCA9H4N/W6DUlDAPoyJ5LWNl3Vrc7Hr5JWgzFenw9P+awXjPgEkds53FddYp3657eW6g8hBe5VbOJjJFwj4lla6oLz8wqUC5gQYy1KlzSRp4lSslKytzlTd/MztD2ypQ1uEpsFNuHAEH5GTaQ51Y59/H2hfdVF8WWqpUdFyi9eqyCXF5OHO+MDMzfMLe7E2dVIYah93UMDXky8Pqx+x5Uwn+LKLo8voE6vwHt9yzJf8EB5f2jy/sA856FAkXyDg60+DJvCC++eMRQYzCTTAkxW91UYQIspi6fESbUnbogfb6pbdVIt8ugCQpAQCDqV5vkMNxHnBA3NOLbbb19VpDpRaVnKLOeElUiHt18Wu4vzf37JqIwhtu3n5gV62fAwExJAwDnKXj/5l3Htz5fTmecNKnXK1iF4FIFO+NVYh8tG0Onb0XK9FzB8+fPjGhlwuKi9CCCvkh2Ss19RT9eMla2+t2bfzlZtIucU592cws4r9cApMxKnRnhLgK08veOChoVDfCwQ8svfOiffNHREfTGab6ldUdSxIAyt1MogXhTPy15Yk855ZtPrJhp83RC2XtSQIGNIxoJYvbEeZg7yRkfu6io6FVYx8BOmlyjnz9lisuK7xlXesByAtl7UkuVxOD4lBAwGHnPLZtOUzxk0ZveUWKharuBFghY7d8kCpVsXOdxUfgbp5v73xwfVt9W09gwXprx8NBByqR/C0O2bUsjq+1sD/rpGezoSVKTSndt6pe4HxJ5nO4k1PLlmzCdmsQ2Fo1vmGtAIeUlcr72qb3vxfTvVV0WwqF4vq6fSsUKGZBoFJpGrm1zIjn3tyyZpNdWuzmUC+oaqAh06VcHrzvLizWLwJgi+o6nj6yimfRCqEwLxfjqoD/6Pt+sIr3Z2VQLOhGgMK2F1kPv87s87sLCWLIbJYXTSeViHlIwgnYua3m0++hS5Nybc26wL5hjoBczlFHjbxG3NH+JLeKMK8qrydSUWuUhKEl9iJmW2mYXHby+csaVty/56G1KQ8HLshCQGmLp870RL/BXGaBWQEyOPPdtOeriBSMEk2w2Nx66KVD5dt2gRNJIZgWy0QsPs95XKSra+XP7z4f6cUYXNEdY6ojqxIh4NMEw1PL5CVTKz51D3nPPky2rStqVDqq5VW4QgeSKlHPm8b9/zw/KLYPwjkehEZCW+VOHZNnFMzvCrGv68ZUfPF1sUrf9UCGOoBBNEbwgpY7uye/63ZpyTABYhxvWYyV7OYoFL1PQBq4B4Yv9i+G6trcdDq6+ELId4b4grYfY9CwCTC5RLJtwD9LIuJveVagiOt76mIRE5J+5l4N3vs1Lc/uCW/qrOtDb7QWmDoqw9lBSz79E28b+6IqAMfF3ChOH1f2lk7XltIUCInNH8Ahv8N9Xc+veAfN7zeVQAAGnK5qKUp70MMOHQI2HN/7V33zhzTbrpYY7dEVGqYHGeyQRKq6YSo2VaQd9ad1r6s0Fjw3YQP1BmCBGzINUSX4lLLN+V71l/Vf3PmZETR10VwGYBT0rWkx+ha0N3LVVEQRaP9wGD50jtO2bTpinu7euYIX6N/wJBSwFxO0QRA8gYB6u+dOxPg7Rq5qTAD7TimmMu1PXEK+qSNxAoK/7nt5lUvIgyQBgKmX39OIXmbsHTO2Aw4V5zcrnE0hsWSASLH1FpLbe1NnDqaFUH+P3Vy91M3PfjT3jFmoAqGsD8gIajPOkxZblO+9bnTXBzdraqLRKUW3RuJjol8oKgTrXJqxWQDgG9GkX19w02r1oOQHHLaEsg3yBXwT9nO9lKg85vnfsp73gaP96WLVuwY4700ThQVmHGnCJ6ISvzabxet/HVqWdbrcwmx3mAnIKVX31TKe17Y2yiobtns0+Etq3H0JVedGe/bu1g+co8+u4VAnAqNHrQnqLKiIzrwg83zC3uP6AciYPDGgNm1WYcCUKh7zRV02tK5Fybq8y4TfYKJgWYmonr0VT1S1ClpIPmsEN83k5Vtix5s66W0DInGUE5CeqnPpHtnjnGIFopiHlTPQGLpLoGjNgiiCUQROViSPAvI9xzwQ3SUntxw+5r2kOEGAqK3E+iEpQuramzve5hxXwbkclEFvbfyUS1HFecRKpEDyKKRvxTIN8bsPPvfWvL55E2O/wAMxV5wej0xLSovnXVutTtwNzPR9yWKLoeR9Ena1ThS8pGWWp851TgCk+RXiXFmdRR/5ukFD/xrSz6fIJfT8iaOwIAhq4C9Yq4JS68ZmZGqz6ryBji5SCip6h2ND3N3ghGpQATmk6eFaI7hfvTkzfdver3SBgxVAqZxngAwgDLtnjmXGfhJql6lkTsrNYIkj6i80j0mRUIipwRA738H6P0Rkh9Gl1T/ft3FK0o9l8BDTW9IE1CQS42AXuvh6n+G6CIBzoEcRV2vrHZQERFAIgffVWolcIcofta6YOULPTEeJNTy+jGiEzkyhTx43p3zTs1UJ58EOR/CC0U1phlhfOvVB0RZGQFxTpGq3QEjN4vnI0xYaLt11W97u5xCJCjekFVAQtCUE5Q3DE1vnjesq7N0JYQz6eQyVVfLxAA5rOqxW+5AEVERiRXmCUvsGRH8FCq/iIXP/PbGB9cDwPTmK4ft2j7GtuRXdYavdqgSkJBsY1YLvdwAJi+7rt6Zv5aK69S5t9EM5eP2jauuCHa7hKfTKQJ6AwT7Ad0Es8dV7OFh40a3PNH4zY7ergfIw0InY6gS8FCPAU5vnjeso6N0kUS4BiJZdTKGninx+LrJlZR0hJSXxjtJ97eQXR7YLoafQ+TRg8nBHz+7+HsvvcHlNCQXg5yAhy5wed1UcrdapX92RvOVw8YkoyfA3G1wcpVGbhgTn5ZVoCnxUvdRApJW40RUVJEuHUcRtGcScmWkugsmf7Si/K7ttvtfSX2nyn4vaQ0vKF1QwBRTV1x3Fov+MwQvE5GpgJwLEDSWBOgk6ES0CoSKUxHnAAWYeNBsL4hWAA9D8Lgk7o9PLbpvKw4zgh++tkBANOQaoj3Dz66KRw47vavY+SGj+6woP6QuqgHToQGIqkQKcWkjgzRY0YNmzypkPYXPEvglS34bavB82/zVz7+piXivEfyAIU7AhlxDtGv0OecI3TREuALkB8W583RYLEgzVND7lICGXQCfpepOB+6gyDajPK8iv+lMtv1u06Ifdb352H0gXCDgYTBh6eVVUXzqO6NELwDcx0x4pqp2ktynKnsIbDfzW8Skw6nfFnfWbFx324pdOFx9sL5N0FrHkEwEAh451mbdlL3uVOuqHSGdB7qqE9t3ZUfd/vzhCSTI5QSpTS2QbgEPs3cBFa4D5nKKtjZBFkABQF0dw3Ea0JcElDfvXgQEBAQEBAQEBAQEBAQEBAQEBAQEBASk+P9jjIAeTUzPNQAAAABJRU5ErkJggg==",
    logoSVG() {
      return '<span class="logo-tile"><img src="' + HZ.LOGO + '" alt=""></span>';
    },
    /* shrink an uploaded image to a data URL */
    imgToData(file, max) {
      return new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => { const im = new Image(); im.onload = () => {
          const k = Math.min(1, (max || 900) / Math.max(im.width, im.height)); const c = document.createElement('canvas');
          c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
          res(c.toDataURL('image/webp', .82));
        }; im.onerror = rej; im.src = fr.result; };
        fr.onerror = rej; fr.readAsDataURL(file);
      });
    }
  };
  window.HZ = HZ;
})();
