// claude-perfect-ui · offline English → Farsi translation of Claude's replies
// Plain script (no build). Talks to the local translator service (translator/, 127.0.0.1:8789):
// nothing leaves the machine. Loads after render.js; needs no change in the other files
// except the 'autoFa' setting (store.js) and its switch (ui/topbar.js).
//
//   • "فا" button on every English reply: shows / hides its Farsi translation
//   • Settings → "Translate replies to Farsi" (key F): translate every reply automatically
//   • only replies near the screen are translated; requests are batched, deduplicated and cached
const FaTr = (() => {
  const API = (localStorage.getItem('faview-tr-url') || 'http://127.0.0.1:8789').replace(/\/$/, '');
  const TIMEOUT_MS = 60000, BATCH_MS = 40, BATCH_MAX = 12, CACHE_MAX = 600;

  const done = new Map();      // source md -> Farsi md (memory LRU; the service also caches on disk)
  const pending = new Map();   // source md -> Promise (dedupe in-flight requests)
  const choice = new Map();    // source md -> true/false: the user's own pick for that reply
  let queue = [], timer = 0, down = 0;   // down: time the service last failed

  // ---------- network: batched, deduplicated, with timeout ----------
  function request(src){
    if (done.has(src)) return Promise.resolve(done.get(src));
    if (pending.has(src)) return pending.get(src);
    const p = new Promise((resolve, reject) => { queue.push({ src, resolve, reject }); });
    pending.set(src, p);
    clearTimeout(timer); timer = setTimeout(flush, BATCH_MS);
    return p;
  }
  function flush(){
    while (queue.length){
      const part = queue.splice(0, BATCH_MAX), ctl = new AbortController(), t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
      fetch(API + '/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: part.map(j => j.src) }), signal: ctl.signal })
        .then(r => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))
        .then(d => part.forEach((j, i) => { remember(j.src, d.texts[i]); pending.delete(j.src); j.resolve(d.texts[i]); }))
        .catch(e => { down = Date.now(); part.forEach(j => { pending.delete(j.src); j.reject(e); }); })
        .finally(() => clearTimeout(t));
    }
  }
  function remember(src, fa){
    done.delete(src); done.set(src, fa);
    if (done.size > CACHE_MAX) done.delete(done.keys().next().value);
  }

  // ---------- what counts as an English reply ----------
  function isEnglish(md){
    const prose = md.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ').replace(/https?:\/\/\S+/g, ' ');
    const fa = (prose.match(/[؀-ۿ]/g) || []).length, en = (prose.match(/[A-Za-z]/g) || []).length;
    return en >= 12 && fa / (fa + en) < 0.3;
  }

  // ---------- one reply ----------
  const FA_TIP = 'Show in Farsi (offline translator)', EN_TIP = 'Show the original English';
  function enhance(item){
    if (item._fa) return;
    const md = item.querySelector(':scope > .md');
    if (!md || !md._src || !isEnglish(md._src)) return;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'fa-btn'; btn.setAttribute('aria-pressed', 'false');
    btn.onclick = () => { const on = !isOn(item); choice.set(item._fa.src, on); apply(item, on); };
    item._fa = { src: md._src, md, btn, out: null, busy: false };
    item.prepend(btn); item.classList.add('has-fa'); paintBtn(item);
    seen.observe(item);
    if (choice.get(md._src) || (autoFa && choice.get(md._src) !== false && done.has(md._src))) apply(item, true);   // instant from cache
  }
  const isOn = item => !!(item._fa.out && !item._fa.out.hidden);
  function paintBtn(item){
    const f = item._fa, on = isOn(item);
    f.btn.textContent = f.busy ? '…' : on ? 'EN' : 'فا';
    f.btn.setAttribute('aria-pressed', String(on)); f.btn.setAttribute('aria-busy', String(f.busy));
    const tip = tr(on ? EN_TIP : FA_TIP); f.btn.title = tip; f.btn.setAttribute('aria-label', tip);
    item.classList.toggle('fa-on', on);
  }
  function apply(item, on){
    const f = item._fa;
    if (!on){ if (f.out) f.out.hidden = true; f.md.hidden = false; paintBtn(item); return; }
    if (f.out){ f.out.hidden = false; f.md.hidden = true; paintBtn(item); return; }
    if (f.busy) return;
    f.busy = true; paintBtn(item);
    const sk = skeleton(f.md); f.md.hidden = true; f.md.after(sk);
    request(f.src).then(fa => {
      const out = renderMd(fa, view + ':fa:' + hash(f.src));
      out.classList.add('fa-md'); out.setAttribute('lang', 'fa');
      sk.replaceWith(out); f.out = out;
    }).catch(() => {
      sk.remove(); f.md.hidden = false; choice.delete(f.src);
      flash(tr('Farsi translator is not running — run translator/install.sh'));
    }).finally(() => { f.busy = false; paintBtn(item); });
  }
  function skeleton(md){   // same height feel as the text it replaces, no jump
    const n = Math.max(2, Math.min(8, Math.round(md.offsetHeight / 28) || 3));
    const sk = document.createElement('div'); sk.className = 'fa-sk'; sk.dir = 'rtl'; sk.setAttribute('aria-busy', 'true');
    sk.innerHTML = Array.from({ length: n }, (_, i) => '<div class="sk sk-line" style="width:' + (i === n - 1 ? 55 : 88 + (i % 3) * 4) + '%"></div>').join('');
    return sk;
  }
  function hash(s){ let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

  // auto mode: translate replies only as they come near the screen
  const seen = new IntersectionObserver(entries => entries.forEach(e => {
    const item = e.target;
    if (!e.isIntersecting || !item._fa || !autoFa || choice.get(item._fa.src) === false) return;
    if (Date.now() - down < 15000) return;   // service down: don't hammer it while scrolling
    if (!isOn(item)) apply(item, true);
  }), { rootMargin: '600px 0px' });

  function scan(root){ (root || document).querySelectorAll('.resp .item.txt').forEach(enhance); }

  // ---------- wiring ----------
  // remember each rendered markdown's source, so a reply can be translated from its markdown
  const baseRenderMd = renderMd;
  renderMd = function(md){ const el = baseRenderMd.apply(this, arguments); el._src = md; return el; };   // eslint-disable-line no-global-assign

  function init(){
    const turns = document.getElementById('turns');
    if (turns) new MutationObserver(muts => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n.matches && n.matches('.resp .item.txt') ? n.parentNode : n); })
      .observe(turns, { childList: true, subtree: true });
    scan();
    Store.sub(keys => {
      if (keys.has('autoFa')){
        choice.clear();
        document.querySelectorAll('.resp .item.txt').forEach(item => { if (!item._fa) return;
          if (autoFa){ const r = item.getBoundingClientRect(); if (r.bottom > -600 && r.top < innerHeight + 600) apply(item, true); }
          else apply(item, false); });
        flash(tr(autoFa ? 'Replies in Farsi' : 'Replies in English'));
      }
      if (keys.has('lang')) document.querySelectorAll('.resp .item.txt').forEach(i => i._fa && paintBtn(i));
    });
    // key F (physical key, works on any keyboard layout), same rules as the other shortcuts
    document.addEventListener('keydown', e => {
      if (e.code !== 'KeyF' || e.metaKey || e.ctrlKey || e.altKey || e.target.isContentEditable || /input|textarea|select/i.test(e.target.tagName)) return;
      if (document.getElementById('lmodal')?.classList.contains('show')) return;
      e.preventDefault(); autoFa = !autoFa;
    });
  }

  // UI strings: English -> [Persian, Arabic]
  Object.assign(L10N, {
    'Translate replies to Farsi': ['ترجمه پاسخ‌ها به فارسی', 'ترجمة الردود إلى الفارسية'],
    'Offline translator on this Mac, nothing is sent out. Key: F': ['مترجم آفلاین روی همین سیستم؛ چیزی ارسال نمی‌شود. کلید: F', 'مترجم بدون اتصال على هذا الجهاز، لا يُرسل شيء. المفتاح: F'],
    [FA_TIP]: ['نمایش به فارسی (مترجم آفلاین)', 'عرض بالفارسية (مترجم بدون اتصال)'],
    [EN_TIP]: ['نمایش متن اصلی انگلیسی', 'عرض النص الإنجليزي الأصلي'],
    'Replies in Farsi on / off': ['پاسخ‌ها به فارسی: روشن / خاموش', 'الردود بالفارسية: تشغيل / إيقاف'],
    'Replies in Farsi': ['پاسخ‌ها به فارسی', 'الردود بالفارسية'],
    'Replies in English': ['پاسخ‌ها به انگلیسی', 'الردود بالإنجليزية'],
    'Farsi translator is not running — run translator/install.sh': ['مترجم فارسی اجرا نیست — translator/install.sh را اجرا کنید', 'المترجم الفارسي لا يعمل — شغّل translator/install.sh'],
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  return { request, scan };
})();
