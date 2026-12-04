// claude-perfect-ui · session tabs as a left sidebar (Settings → Tabs position, key B)
// Plain script, loads after settings.js. buildTabs() (render.js) still builds the items;
// in sidebar mode it calls Sidebar.row / Sidebar.head to reshape each tab / group label,
// and this file moves #tabs between the header and the <aside id="side">.
// Desktop: resizable (200–420px), collapsible to a 52px icon rail. Phone: slide-over drawer.
// Saved in localStorage 'faview-side': { w, collapsed }
const Sidebar = (() => {
  const KEY = 'faview-side', MIN = 200, MAX = 420, DEF = 260, RAIL = 52;
  const st = { w:DEF, collapsed:false };
  try { const j = JSON.parse(localStorage.getItem(KEY) || '{}'); if (+j.w) st.w = Math.max(MIN, Math.min(MAX, +j.w)); st.collapsed = !!j.collapsed; } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };

  const R = document.documentElement, B = document.body;
  const side = document.getElementById('side'), list = side.querySelector('.sd-list'), tgl = side.querySelector('.sd-tgl');
  const grip = side.querySelector('.sd-grip'), cnt = side.querySelector('.sd-n');
  const scrim = document.querySelector('.sd-scrim'), burger = document.getElementById('sdBurger');
  const hdr = document.querySelector('header.top'), tabs = document.getElementById('tabs');
  const phone = matchMedia('(max-width:760px)');
  // before settings load (first paint), read the saved choice directly so the page never jumps
  let mode = (() => { try { return (JSON.parse(localStorage.getItem('faview') || '{}') || {}).tabsPos; } catch (e) { return ''; } })() !== 'top' || !TABS_TOP_ENABLED; // sidebar is the default
  let uiLang = (() => { try { return (JSON.parse(localStorage.getItem('faview') || '{}') || {}).lang; } catch (e) { return ''; } })() || 'en';

  const SK_TOP = tabs.innerHTML;   // the header's tab-shaped placeholders (from index.html)
  const SK_SIDE = '<span class="tab sk-tab sk-in sk-srow on"><span class="sk sk-o"></span><span class="sk-col"><span class="sk sk-b" style="--bw:82%"></span><span class="sk sk-m"></span></span></span>'
    + [64, 90, 72, 56, 80].map(w => '<span class="tab sk-tab sk-in sk-srow"><span class="sk sk-o"></span><span class="sk-col"><span class="sk sk-b" style="--bw:' + w + '%"></span><span class="sk sk-m"></span></span></span>').join('');

  const width = () => (!mode || phone.matches) ? 0 : (st.collapsed ? RAIL : st.w);
  function paint(){
    const rail = mode && st.collapsed && !phone.matches;
    B.classList.toggle('tabs-side', mode);
    B.classList.toggle('side-rail', rail);
    if (!mode || !phone.matches) B.classList.remove('sd-open');
    side.hidden = !mode;
    scrim.hidden = !(mode && phone.matches);
    side.dir = 'ltr'; // session list is always LTR (user's choice): same edge for every row, Persian titles still read right via <bdi>
    R.style.setProperty('--side-w', width() + 'px');
    R.style.setProperty('--side-full', st.w + 'px');
    const tl = phone.matches ? 'Close sessions list' : (rail ? 'Expand sidebar' : 'Collapse sidebar');
    tgl.setAttribute('aria-label', tl); tgl.title = tl;
    tgl.setAttribute('aria-expanded', String(!rail));
    burger.setAttribute('aria-expanded', String(B.classList.contains('sd-open')));
  }
  // move #tabs into the sidebar or back into the header, keep its placeholders the right shape
  function place(){
    const want = mode ? list : hdr;
    if (tabs.parentNode !== want){
      const h0 = hdr.offsetHeight, sc = typeof scroller !== 'undefined' && scroller;
      if (mode) list.appendChild(tabs); else hdr.insertBefore(tabs, hdr.querySelector('.ctrl'));
      // the header got shorter / taller: keep the messages where they were on screen
      const h1 = hdr.offsetHeight;
      R.style.setProperty('--hdr', h1 + 'px');
      if (sc && sc.scrollTop > 0) sc.scrollTop -= (h0 - h1);
    }
    if (tabs.querySelector('.sk-tab')) tabs.innerHTML = mode ? SK_SIDE : SK_TOP;
    else if (booted && typeof buildTabs === 'function'){ tabs._sig = null; buildTabs(); }
  }
  function apply(next){ mode = next; paint(); place(); }

  // ---- reshape one tab (called from buildTabs, after the top-bar markup was made) ----
  // reads the label / title the normal builder wrote, so custom names etc. show here too
  const KNOWN = '.dot,.lbl,.unr,.ttl,.abadge,.tok';
  const BOT = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13v1M15 13v1"/></svg>';
  function row(el, s, inGroup, isUnr){
    const L = (el.querySelector('.lbl') || {}).textContent || '', T = (el.querySelector('.ttl') || {}).textContent || '';
    const main = inGroup ? L : (T || L), sub = !inGroup && T ? L : '';
    const dot = el.querySelector('.dot');
    const extra = [...el.children].filter(c => !c.matches(KNOWN)).map(c => c.outerHTML).join('');
    // most useful first; the project name and token count shrink when space runs out
    // order: time · agents · tokens (· project, dropped first when narrow). Unread = bold title, no second dot.
    const ag = s.nag && tr(s.nag + ' agent' + (s.nag > 1 ? 's' : ''));
    const meta = [
      s.mtime && '<bdi class="sr-ago">' + esc(fmtAgo(s.mtime)) + '</bdi>',
      s.nag && '<span class="sr-ag' + (s.nrun ? ' run' : '') + '" title="' + esc(ag) + '" aria-label="' + esc(ag) + '">' + BOT + '<bdi>' + s.nag + '</bdi></span>',
      s.tok && showTok && '<span class="tok">' + fmtTok(s.tok) + '</span>',
      sub && '<bdi dir="auto" class="sr-p">' + esc(sub) + '</bdi>',
    ].filter(Boolean).join('');
    // rows are always LTR (one edge for all); <bdi dir=auto> keeps a Persian title's own word order
    el.innerHTML = (dot ? dot.outerHTML : '<span class="dot"></span>')
      + '<span class="sr-main" dir="ltr"><bdi class="lbl" dir="auto">' + esc(main) + '</bdi><span class="sr-meta">' + meta + '</span></span>' + extra
      + (isUnr ? '<span class="sr-sr">' + esc(tr('New reply')) + '</span>' : '');
  }
  const CHEV = '<svg class="tg-chev" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  function head(chip, it, busy, un){
    const n = chip.querySelector('.tg-n'), name = n ? n.textContent : it.name, f = it.info.folded;
    // calm section header: chevron · color swatch · name · muted count (busy spinner only while folded)
    chip.classList.toggle('g-unread', !!(f && un));
    chip.innerHTML = CHEV + '<span class="tg-sw"></span><span class="tg-n" dir="auto">' + esc(name) + '</span>'
      + '<span class="tg-c">' + it.tabs.length + '</span>' + (f && busy ? '<span class="dot busy"></span>' : '');
  }
  // extra state the sidebar rows show (time-ago text, token switch) so buildTabs redraws when it changes
  const sig = () => mode ? '|side|' + showTok + '|' + sessions.map(s => fmtAgo(s.mtime)).join(',') : '';

  // ---- controls ----
  const open = v => { B.classList.toggle('sd-open', v); paint(); if (v){ const f = tabs.querySelector('.tab.on') || tabs.querySelector('.tab,.tabgrp'); f && f.focus({ preventScroll:true }); } };
  burger.onclick = e => { e.stopPropagation(); open(!B.classList.contains('sd-open')); };
  scrim.onclick = () => open(false);
  tgl.onclick = () => { if (phone.matches){ open(false); return; } st.collapsed = !st.collapsed; save(); paint(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && B.classList.contains('sd-open')){ e.stopPropagation(); open(false); burger.focus(); } }, true);
  // phone: picking a session closes the drawer
  list.addEventListener('click', e => { if (phone.matches && e.target.closest('.tab')) setTimeout(() => open(false), 0); });
  phone.addEventListener('change', paint);

  // drag the edge to resize; double-click resets
  grip.addEventListener('pointerdown', e => {
    if (st.collapsed || phone.matches || e.button !== 0) return;
    e.preventDefault(); grip.setPointerCapture(e.pointerId); B.classList.add('sd-drag');
    const mv = ev => { st.w = Math.round(Math.max(MIN, Math.min(MAX, ev.clientX))); paint(); };
    const up = () => { grip.removeEventListener('pointermove', mv); B.classList.remove('sd-drag'); save(); };
    grip.addEventListener('pointermove', mv);
    grip.addEventListener('pointerup', up, { once:true }); grip.addEventListener('pointercancel', up, { once:true });
  });
  grip.ondblclick = () => { st.w = DEF; save(); paint(); };

  // keyboard: ↑ / ↓ (Home / End) move between sessions and group labels; Enter opens (native button)
  const items = () => [...tabs.querySelectorAll('.tab:not(.sk-tab), .tabgrp')];
  side.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || e.metaKey || e.ctrlKey || e.altKey) return;
    const all = items(); if (!all.length) return;
    const i = all.indexOf(document.activeElement);
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : i < 0 ? 0 : Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    e.preventDefault(); all[j].focus(); all[j].scrollIntoView({ block:'nearest' });
  });
  // buildTabs replaces the buttons on each change: put keyboard focus back on the same item
  let focKey = null;
  const keyOf = el => el && (el.dataset.sid ? '[data-sid="' + el.dataset.sid + '"]' : el.dataset.g ? '.tabgrp[data-g="' + CSS.escape(el.dataset.g) + '"]' : null);
  list.addEventListener('focusin', e => { focKey = keyOf(e.target.closest('.tab,.tabgrp')); });
  list.addEventListener('focusout', e => { if (e.relatedTarget && !list.contains(e.relatedTarget)) focKey = null; });
  document.addEventListener('pointerdown', e => { if (!list.contains(e.target)) focKey = null; }, true);
  let lastOn = null;
  new MutationObserver(() => {
    if (cnt) cnt.textContent = sessions.length ? sessions.length : '';
    // the active tab eases in only when it really changed (both layouts; redraws every second must not replay it)
    if (mode) tabs.querySelectorAll('.tab:not(.sk-tab)').forEach(t => {
      const loose = [...t.children].filter(c => !c.matches('.dot,.sr-main,.sr-sr,.sr-acts,.tpin'));
      if (!loose.length) return;
      let box = t.querySelector(':scope > .sr-acts'); if (!box){ box = document.createElement('span'); box.className = 'sr-acts'; t.appendChild(box); }
      loose.forEach(c => box.appendChild(c));
    });
    const on = tabs.querySelector('.tab.on[data-sid]');
    if (on && on.dataset.sid !== lastOn){ if (lastOn) on.classList.add('on-new'); lastOn = on.dataset.sid; }
    if (!mode || !focKey || list.contains(document.activeElement)) return;
    const el = tabs.querySelector(focKey.startsWith('[data-sid') ? '.tab' + focKey : focKey);
    if (el) el.focus({ preventScroll:true });
  }).observe(tabs, { childList:true });

  // follow the setting + UI language
  Store.sub(keys => {
    if (keys.has('lang')){ uiLang = lang; paint(); }
    if (keys.has('tabsPos') && (tabsPos === 'side') !== mode) apply(tabsPos === 'side');
  });
  let booted = false; apply(mode); booted = true;
  requestAnimationFrame(() => requestAnimationFrame(() => B.classList.add('sd-ready')));   // animate only real changes, not the first paint
  // ---- old (closed) sessions: keep the newest few, fold the rest behind one button ----
  const KEEP_OLD = 3;
  let showOld = false;
  function after(bar){
    const mt = sid => ((sessions.find(s => s.sid === sid) || {}).mtime) || 0;
    const old = [...bar.querySelectorAll('.tab.closed:not(.on)')].filter(t => t.dataset.sid)
      .sort((a, b) => mt(b.dataset.sid) - mt(a.dataset.sid)).slice(KEEP_OLD);
    old.forEach(t => t.classList.add('sd-old'));
    bar.querySelectorAll('.tgwrap').forEach(w => { const ts = [...w.querySelectorAll('.tab')];
      w.classList.toggle('sd-oldgrp', ts.length > 0 && ts.every(t => t.classList.contains('sd-old'))); });
    bar.classList.toggle('sd-show-old', showOld);
    if (old.length) moreBtn(bar, old.length);
    addBtn(bar);
  }
  // "+ New session": choose a folder, then type the first message (also shown when the list is empty)
  function addBtn(bar){
    if (!window.TabActions || !TabActions.addSession) return;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'sd-add';
    b.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg><span>' + esc(tr('New session')) + '</span>';
    b.title = tr('Choose a folder and start a new session');
    b.onclick = () => TabActions.addSession(b);
    bar.appendChild(b);
  }
  function moreBtn(bar, n){
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'sd-more'; b.setAttribute('aria-expanded', String(showOld));
    b.innerHTML = CHEV + '<span class="sd-more-t">' + esc(showOld ? tr('Show fewer') : tr('Older sessions')) + '</span><span class="tg-c">' + n + '</span>';
    b.title = showOld ? tr('Show fewer') : tr('Older sessions');
    b.onclick = () => { showOld = !showOld; bar._sig = null; buildTabs(); };
    bar.appendChild(b);
  }
  return { row, head, sig, open, after, get on(){ return mode; } };
})();
