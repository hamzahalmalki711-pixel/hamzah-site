// نسخة الموقع: توفّر للمنصة نفس الواجهات (حفظ، ذكاء، تنزيل) من خادم الموقع، وتعرض شاشة الدخول وتثبّت التطبيق.
{
  const api = async (p, o = {}) => {
    const r = await fetch('/api/obj/' + p, { method: o.m || 'GET', credentials: 'same-origin', headers: o.b ? { 'content-type': 'application/json' } : {}, body: o.b ? JSON.stringify(o.b) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { if (j.code === 'signed_out' && p !== 'me') location.reload(); if (j.code === 'locked') sheet(); throw Object.assign(new Error(j.error || 'خطأ'), { code: j.code || 'failed', msg: j.error }); }
    return j;
  };
  let signedIn, me = null; const signed = new Promise(r => signedIn = r);
  const subs = []; let C = {};
  const fire = () => subs.forEach(f => f({ docs: Object.keys(C).map(id => ({ id, data: () => C[id] })) }));
  const db = {
    doc: p => { const id = p.split('/')[1]; return {
      set: async d => { await api('cases', { m: 'PUT', b: { id, data: d } }); C[id] = JSON.parse(JSON.stringify(d)); fire(); },
      delete: async () => { await api('cases', { m: 'DELETE', b: { id } }); delete C[id]; fire(); } }; },
    collection: () => ({ onSnapshot(f, bad) { subs.push(f); api('cases').then(j => { C = Object.fromEntries(j.cases.map(c => [c.id, c.data])); fire(); }).catch(e => bad && bad(e)); } })
  };
  const b64 = b => new Promise((r, x) => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.onerror = x; f.readAsDataURL(b); });
  const sample = async (inp, o = {}) => {
    const messages = typeof inp === 'string' ? [{ role: 'user', content: inp }] : inp;
    const j = await api('ai', { m: 'POST', b: { messages, images: o.images ? await Promise.all(o.images.map(b64)) : [] } });
    if (o.onText) o.onText({ text: j.text, delta: j.text }); return j;
  };
  sample.json = async (i, o) => { const t = (await sample(i, o)).text, a = t.indexOf('{'), z = t.lastIndexOf('}'); return JSON.parse(t.slice(a, z + 1)); };
  const downloads = { async save({ filename, data }) {
    if (!me || !me.active) { sheet(); throw Object.assign(new Error('locked'), { code: 'locked' }); }
    const f = new File([data], filename, { type: data.type });
    if (/iP(hone|ad|od)/.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [f] })) return navigator.share({ files: [f] });
    const u = URL.createObjectURL(data), a = document.createElement('a'); a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 6e4);
  } };
  window.claude = { use: async n => { if (!['db', 'sample', 'downloads'].includes(n)) return null; await signed; if (n === 'sample' && !(await ai)) return null; return { db, sample, downloads }[n]; } };
  const ai = fetch('/api/obj/status').then(r => r.json()).then(j => !!j.ai, () => false); let hasAi = false; ai.then(v => { hasAi = v; });

  const css = `#buy{border:0;border-radius:var(--r);background:var(--bg);color:var(--ink);padding:22px;width:min(94vw,460px);max-height:90vh;overflow:auto}#buy[open]{display:grid;gap:14px}#buy::backdrop{background:#0b1814b3}#buy form{display:grid;gap:12px;border-top:1px solid var(--line);padding-top:14px}#gate{position:fixed;inset:0;z-index:50;overflow:auto;background:var(--p);color:#fff;display:grid;align-items:center}#gate .wrap{display:grid;gap:26px;padding-block:32px;width:100%;align-items:center}#gate h2{font-size:clamp(32px,7vw,52px);line-height:1.3}#gate .lead{color:#d3dfd9;font-size:17.5px;max-width:44ch;margin-top:10px}#gate .hey{color:var(--a);font-weight:600}#gate form{background:var(--bg);color:var(--ink);border-radius:var(--r);padding:22px;display:grid;gap:14px}#gate .segm{display:flex;margin:0}#gate .segm button{flex:1}#gate .er{color:var(--hot);font-weight:600}#gate .lk{border:0;background:none;min-height:44px;justify-self:start;padding:0;text-decoration:underline;text-underline-offset:4px}#gate .code{font:700 22px/1.6 ui-monospace,Menlo,monospace;direction:ltr;text-align:center;background:var(--soft);border-radius:11px;padding:12px;user-select:all;overflow-wrap:anywhere}@media(min-width:860px){#gate .wrap{grid-template-columns:1fr 440px;gap:60px}}`;
  let S = null, mode = 'login';
  const fld = (id, l, x) => `<label><span>${l}</span><input id="${id}" ${x}></label>`;
  const FORMS = {
    login: () => fld('gp', 'رقم الجوال', 'inputmode="tel" autocomplete="username" placeholder="05xxxxxxxx" required') + fld('gw', 'كلمة المرور', 'type="password" autocomplete="current-password" required') + '<button class="go">دخول</button><button type="button" class="lk" data-m="reset">نسيت كلمة المرور</button>',
    register: () => fld('gn', 'اسمك', 'autocomplete="name" maxlength="60" required') + fld('gp', 'رقم الجوال', 'inputmode="tel" autocomplete="username" placeholder="05xxxxxxxx" required') + fld('gw', 'كلمة مرور، 8 خانات أو أكثر', 'type="password" autocomplete="new-password" minlength="8" required') + '<label class="chk"><input type="checkbox" id="go"><span>أوافق على حفظ بيانات قضاياي في حسابي، وعلى إرسال ما أكتبه أو أصوّره لمزود ذكاء اصطناعي خارج المملكة لتحليله. وأعرف أن المذكرة يراجعها محامٍ مرخص قبل الرفع.</span></label><button class="go">إنشاء الحساب</button>',
    reset: () => fld('gp', 'رقم الجوال', 'inputmode="tel" autocomplete="username" required') + fld('gc', 'رمز الاسترجاع', 'autocomplete="off" dir="ltr" required') + fld('gw', 'كلمة المرور الجديدة', 'type="password" autocomplete="new-password" minlength="8" required') + '<button class="go">غيّرها وادخل</button><p class="mut">ضاع الرمز؟ كلمنا واتساب 0535759400.</p>'
  };
  // شاشة التفعيل: شراء، أو إدخال رقم الطلب
  function sheet() {
    if (document.getElementById('buy')) return;
    const d = document.createElement('dialog'); d.id = 'buy'; let last = ''; try { last = (JSON.parse(localStorage.getItem('hz.my')) || [])[0]?.no || ''; } catch (e) {}
    d.innerHTML = `<div class="row" style="justify-content:space-between"><h3>فعّل منصتك</h3><button type="button" id="bx">إغلاق</button></div><p>التجربة المجانية تعطيك المهلة والمسار لمخالفة وحدة. وبعد التفعيل: ${hasAi ? 'الذكاء، و' : ''}المذكرة، وملف PDF، وحفظ القضايا ومتابعتها.</p><a class="btn go" href="/s/d07">اطلبها من المتجر</a><form><h3>طلبتها؟ فعّلها برقم الطلب</h3>${fld('bn', 'رقم الطلب', 'dir="ltr" placeholder="H-12345678" autocomplete="off" value="' + last.replace(/[^\w-]/g, '') + '"')}${fld('bp', 'الجوال المستخدم في الطلب', 'inputmode="tel" value="' + me.phone + '"')}<button>فعّل الحساب</button><p class="hot" role="alert"></p></form>`;
    document.body.append(d); d.showModal(); const end = () => d.close(); d.onclose = () => d.remove(); d.querySelector('#bx').onclick = end;
    d.querySelector('form').onsubmit = async e => { e.preventDefault(); try { const j = await api('activate', { m: 'POST', b: { no: d.querySelector('#bn').value, phone: d.querySelector('#bp').value } }); me = j.user; box(); for (const i of ['ag', 'date', 'num', 'demo']) S.$(i).disabled = S.$(i).hidden = false; d.innerHTML = '<h3>تفعّلت منصتك</h3><p>مبروك، كل الأدوات صارت مفتوحة.</p><button class="go" type="button">ابدأ</button>'; d.querySelector('button').onclick = end; } catch (x) { d.querySelector('[role=alert]').textContent = x.msg || 'تعذر الاتصال، جرّب مرة ثانية.'; } };
  }
  // اللي طلب من نفس الجهاز يتفعّل تلقائيًا بعد اعتماد حوالته
  async function auto() { let l = []; try { l = JSON.parse(localStorage.getItem('hz.my')) || []; } catch (e) {} for (const o of l.slice(0, 4)) { if (me.active) return; if (String(o.key).length < 12) continue; try { me = (await api('activate', { m: 'POST', b: { no: o.no, tok: o.key } })).user; box(); } catch (e) {} } }
  const enter = u => { me = u; S.setWho(u.name); S.$('mesub').textContent = u.phone; document.getElementById('gate')?.remove(); box(); signedIn(); const f = !u.active; S.$('demo').hidden = f; if (!f) { S.ticket(); return; }
    S.step(1); S.ticket(); auto().then(() => { if (me.active) { S.$('demo').hidden = false; S.ticket(); } else if (me.trial) lock(); }); };
  // تجربة وحدة: تبدأ لما يطلب نتيجة مخالفته، وتبقى مفتوحة لين يطلع من صفحتها، وبعدها تنقفل
  let run = false;
  async function begin(r) {
    if (me && me.active) return true; if (!me) return false; if (me.trial && !run) { lock(); return false; } if (run) return true;
    try { me = (await api('trial', { m: 'POST', b: { r } })).user; run = true; for (const i of ['ag', 'date', 'num']) S.$(i).disabled = true; box(); return true; }
    catch (e) { if (e.code === 'trial_used') { me.trial = { r: '' }; lock(); } else S.$('ps').textContent = 'تعذر الاتصال. جرّب مرة ثانية.'; return false; }
  }
  addEventListener('click', e => { if (me && !me.active && me.trial && e.target.closest('nav button,.segm button,[data-ag],[data-go],[data-v]:not([data-v=me]),#start,#hcam,#clear,#pick')) { e.preventDefault(); e.stopPropagation(); lock(); } }, true);
  function lock() {
    document.getElementById('buy')?.close(); if (document.getElementById('gate')) return;
    const g = document.createElement('div'); g.id = 'gate'; g.setAttribute('role', 'dialog'); g.setAttribute('aria-modal', 'true'); g.setAttribute('aria-label', 'انتهت التجربة'); document.body.append(g);
    let last = ''; try { last = (JSON.parse(localStorage.getItem('hz.my')) || [])[0]?.no || ''; } catch (e) {}
    g.innerHTML = `<div class="wrap"><div><p class="hey">انتهت تجربتك المجانية</p><h2>كمّل، حقك يستاهل</h2>${me.trial && me.trial.r ? '<p class="lead"><b>نتيجة تجربتك:</b> ' + S.E(me.trial.r) + '</p>' : ''}<p class="lead">فعّل المنصة وتفتح لك المذكرة وملف PDF وحفظ القضايا ومتابعتها، لكل مخالفاتك.</p></div><form novalidate><a class="btn go" href="/s/d07">اشترِ المنصة من المتجر</a><h3>اشتريتها؟ فعّلها برقم الطلب</h3>${fld('ln', 'رقم الطلب', 'dir="ltr" placeholder="H-12345678" autocomplete="off" value="' + last.replace(/[^\w-]/g, '') + '"')}${fld('lp', 'الجوال المستخدم في الطلب', 'inputmode="tel" value="' + me.phone + '"')}<button>فعّل الحساب</button><p class="er" role="alert"></p><button type="button" class="lk" id="lo">تسجيل خروج</button></form></div>`;
    g.querySelector('#lo').onclick = async () => { await api('logout', { m: 'POST', b: {} }).catch(() => {}); location.href = '/objection'; };
    g.querySelector('form').onsubmit = async e => { e.preventDefault(); try { await api('activate', { m: 'POST', b: { no: g.querySelector('#ln').value, phone: g.querySelector('#lp').value } }); location.reload(); } catch (x) { g.querySelector('.er').textContent = x.msg || 'تعذر الاتصال، جرّب مرة ثانية.'; } };
  }
  function gate() {
    let g = document.getElementById('gate'); if (!g) { g = document.createElement('div'); g.id = 'gate'; g.setAttribute('role', 'dialog'); g.setAttribute('aria-modal', 'true'); g.setAttribute('aria-label', 'تسجيل الدخول'); document.body.append(g); }
    g.innerHTML = `<div class="wrap"><div><p class="hey">حياك الله في منصة اعتراض المخالفات</p><h2>ما ضاع حق وراه مطالب</h2><p class="lead">مخالفتك لها مهلة ومسار ومواد. ادخل، واحنا نرتبها معك لين تطلع نتيجتها.</p><p class="lead">لك تجربة مجانية وحدة: مخالفة تعرف مهلتها ومسارها.</p></div><form novalidate>${mode === 'reset' ? '<h3>استرجاع الحساب</h3>' : `<div class="segm"><button type="button" data-m="login" aria-pressed="${mode === 'login'}">دخول</button><button type="button" data-m="register" aria-pressed="${mode === 'register'}">حساب جديد</button></div>`}${FORMS[mode]()}<p class="er" role="alert"></p>${mode === 'reset' ? '<button type="button" class="lk" data-m="login">رجوع للدخول</button>' : ''}</form></div>`;
    g.onclick = e => { const m = e.target.closest('[data-m]'); if (m) { mode = m.dataset.m; gate(); } };
    g.querySelector('form').onsubmit = async e => {
      e.preventDefault(); const v = i => (document.getElementById(i) || {}).value || '', er = g.querySelector('.er'), b = g.querySelector('form .go'); er.textContent = ''; b.disabled = true;
      try { const j = await api(mode, { m: 'POST', b: { name: v('gn'), phone: v('gp'), pass: v('gw'), code: v('gc'), ok: !!document.getElementById('go')?.checked } });
        if (j.recovery) code(g, j); else enter(j.user);
      } catch (x) { er.textContent = x.msg || 'تعذر الاتصال، جرّب مرة ثانية.'; b.disabled = false; }
    };
  }
  function code(g, j) {
    g.querySelector('form').innerHTML = `<h3>احفظ رمز الاسترجاع</h3><p>هذا الرمز يرجّع حسابك لو نسيت كلمة المرور. ما يظهر مرة ثانية.</p><div class="code">${j.recovery}</div><button type="button" id="gcp">نسخ الرمز</button><button type="button" class="go" id="gok">حفظته، ادخل</button>`;
    document.getElementById('gcp').onclick = e => navigator.clipboard.writeText(j.recovery).then(() => { e.target.textContent = 'تم النسخ'; }, () => {});
    document.getElementById('gok').onclick = () => enter(j.user);
  }
  function box() {
    S.$('mebox').innerHTML = '<div class="box"><p><b>' + (me.active ? 'منصتك مفعّلة' : (me.trial ? 'استخدمت تجربتك المجانية' : 'باقي لك تجربة مجانية وحدة')) + '</b></p><div class="row">' + (me.active ? '' : '<button type="button" class="go" id="up">فعّل المنصة</button>') + '<button type="button" id="out">تسجيل خروج</button><button type="button" id="del">حذف حسابي</button></div><form id="df" hidden style="display:grid;gap:12px"><label><span>الحذف نهائي ويشمل كل قضاياك. تبقى بصمة مشفرة من رقمك حتى ما تتكرر التجربة المجانية. اكتب كلمة المرور للتأكيد</span><input type="password" id="dp" autocomplete="current-password"></label><button>احذف الحساب نهائيًا</button><p class="hot" id="de2" role="alert"></p></form></div>';
    const clear = () => { try { localStorage.removeItem('obj-draft'); localStorage.removeItem('obj-chat'); } catch (e) {} location.href = '/objection'; };
    if (S.$('up')) S.$('up').onclick = sheet;
    S.$('out').onclick = async () => { await api('logout', { m: 'POST', b: {} }).catch(() => {}); clear(); };
    S.$('del').onclick = () => { S.$('df').hidden = false; S.$('dp').focus(); };
    S.$('df').onsubmit = async e => { e.preventDefault(); try { await api('me', { m: 'DELETE', b: { pass: S.$('dp').value } }); clear(); } catch (x) { S.$('de2').textContent = x.msg || 'ما اكتمل الحذف.'; } };
  }
  let prompt_ = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt_ = e; if (S) ready(); });
  addEventListener('appinstalled', () => { if (S) { S.$('inst').hidden = true; S.$('ins').textContent = 'تثبتت المنصة على جهازك.'; } });
  const ready = () => { S.$('inst').hidden = false; S.$('ins').textContent = 'جهازك جاهز للتثبيت.'; S.$('inst').onclick = async () => { prompt_.prompt(); await prompt_.userChoice; S.$('inst').hidden = true; }; };
  window.HOST = { begin, hide: () => !(me && (me.active || run)), locked() { if (me && me.active) return false; sheet(); return true; }, mount(s) {
    S = s; document.head.insertAdjacentHTML('beforeend', '<style>' + css + '</style>');
    if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) S.$('ins').textContent = 'المنصة مثبتة على هذا الجهاز.'; else if (prompt_) ready();
    api('me').then(j => enter(j.user)).catch(gate);
  } };
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/objection-sw.js', { scope: '/objection' }).catch(() => {}));
}
