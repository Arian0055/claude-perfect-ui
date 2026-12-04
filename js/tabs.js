// claude-perfect-ui · tab colors + tab groups by project (plain script, loads after render.js)
// Tabs of the same project folder sit together under one colored label (click = fold).
// Right-click a tab: its own color. Right-click a group label: rename, recolor, fold.
// Saved in localStorage 'faview-tabs': { colors:{sid:c}, groups:{cwd:{name,color,folded}} }
const TabMeta = (() => {
  const KEY = 'faview-tabs';
  const COLORS = { grey:'#8b949e', blue:'#58a6ff', red:'#ff7b72', yellow:'#e3b341', green:'#3fb950', pink:'#f778ba', purple:'#bc8cff', cyan:'#39c5cf', orange:'#f0883e' };
  const AUTO = ['blue', 'purple', 'green', 'orange', 'cyan', 'pink', 'yellow', 'red'];
  let st = { colors:{}, groups:{} };
  try { const j = JSON.parse(localStorage.getItem(KEY) || '{}'); st.colors = j.colors || {}; st.groups = (j.groups && !j.member) ? j.groups : {}; } catch (e) {}
  const store = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };
  const save = () => { store(); if (typeof buildTabs === 'function') buildTabs(); };
  // same project -> same color every time (until you pick one)
  const autoColor = cwd => { let h = 0; for (const c of cwd) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AUTO[h % AUTO.length]; };
  const info = cwd => st.groups[cwd] || { name:'', color:autoColor(cwd), folded:false };
  const setInfo = (cwd, patch) => { st.groups[cwd] = Object.assign(info(cwd), patch); save(); };
  const groupName = cwd => info(cwd).name || cwd.split('/').filter(Boolean).pop() || cwd;

  // tab bar items in order: a project with 2+ tabs becomes a group, placed where its newest tab would be
  // all = every session (list may be filtered: pinned / closed tabs are not in it, but keep their colors)
  function layout(list, all){
    const live = new Set((all || list).map(s => s.sid));
    for (const sid of Object.keys(st.colors)) if (!live.has(sid)) delete st.colors[sid];
    if (typeof groupTabs !== 'undefined' && !groupTabs) return list.map(s => ({ tab:s }));
    const by = {};
    for (const s of list) if (s.cwd) (by[s.cwd] = by[s.cwd] || []).push(s);
    const out = [], seen = new Set();
    for (const s of list){
      const tabs = s.cwd && by[s.cwd];
      if (!tabs || tabs.length < 2){ out.push({ tab:s }); continue; }
      if (seen.has(s.cwd)) continue;
      seen.add(s.cwd);
      out.push({ group:s.cwd, info:info(s.cwd), name:groupName(s.cwd), tabs });
    }
    return out;
  }

  // ---------- context menu ----------
  let menu = null;
  function closeMenu(){ if (menu){ menu.remove(); menu = null; document.querySelectorAll('.tchev[aria-expanded="true"]').forEach(c => c.setAttribute('aria-expanded', 'false')); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', onEsc, true); } }
  let lastClosed = { sid:null, t:0 };    // clicking the active tab while its menu is open just closes it
  const outside = e => { if (menu && !menu.contains(e.target)){ lastClosed = { sid:menu._for, t:Date.now() }; closeMenu(); } };
  const onEsc = e => { if (e.key === 'Escape'){ e.stopPropagation(); closeMenu(); } };
  function openMenu(x, y, build){
    closeMenu();
    menu = document.createElement('div'); menu.className = 'tmenu'; menu.setAttribute('role', 'menu'); menu.setAttribute('data-ui', '');
    menu.dir = (typeof lang !== 'undefined' && lang !== 'en') ? 'rtl' : 'ltr';
    build(menu); document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
    setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', onEsc, true); }, 0);
    const f = menu.querySelector('input, button'); f && f.focus();
  }
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  // menu icons (Lucide-style strokes, 24px viewBox)
  const ICONS = {
    compact:'<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
    fold:'<path d="m7 15 5-5 5 5"/>', unfold:'<path d="m7 10 5 5 5-5"/>',
    rename:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    pin:'<path d="M12 17v5"/><path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V17h14v-1.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    terminal:'<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
    reload:'<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    clone:'<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/>',
    close:'<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    archive:'<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
    md:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/>',
    html:'<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
    export:'<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M20 15v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4"/>',
    trash:'<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  };
  const item = (txt, fn, cls, icon) => {
    const b = el('button', 'tm-i' + (cls ? ' ' + cls : '')); b.setAttribute('role', 'menuitem');
    if (icon && ICONS[icon]) b.innerHTML = '<svg class="tm-ic" viewBox="0 0 24 24" aria-hidden="true">' + ICONS[icon] + '</svg>';
    const loc = tr(txt);
    if (loc !== txt && typeof lang !== 'undefined' && lang !== 'en'){   // non-English UI: small English name under the label
      const w = el('span', 'tm-lb'); w.appendChild(el('span', null, loc));
      const en = el('span', 'tm-en', txt); en.dir = 'ltr'; w.appendChild(en); b.appendChild(w);
    } else b.appendChild(el('span', null, loc));
    b.onclick = () => { closeMenu(); fn(); }; return b;
  };
  // an item that opens a side panel (hover, click, or → / ← keys)
  function submenu(txt, icon, kids){
    const w = el('div', 'tm-subw');
    const b = item(txt, () => {}, 'tm-has-sub', icon);
    b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
    const chev = el('span', 'tm-chev'); chev.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>'; b.appendChild(chev);
    const sub = el('div', 'tm-sub'); sub.setAttribute('role', 'menu'); kids.forEach(k => sub.appendChild(k));
    let t = 0;
    const show = () => {
      clearTimeout(t); w.classList.add('open'); b.setAttribute('aria-expanded', 'true');
      // open toward the side with room (flip near the screen edge)
      w.classList.remove('flip'); const r = sub.getBoundingClientRect();
      if (r.right > innerWidth - 4 || r.left < 4) w.classList.add('flip');
      const r2 = sub.getBoundingClientRect(); if (r2.bottom > innerHeight - 8) sub.style.top = (parseFloat(getComputedStyle(sub).top) - (r2.bottom - innerHeight + 8)) + 'px';
    };
    const hide = () => { t = setTimeout(() => { w.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); sub.style.top = ''; }, 120); };
    b.onclick = e => { e.stopPropagation(); w.classList.contains('open') ? hide() : (show(), sub.querySelector('.tm-i') && sub.querySelector('.tm-i').focus()); };
    w.onmouseenter = show; w.onmouseleave = hide;
    b.onkeydown = e => { const fwd = (menu && menu.dir === 'rtl') ? 'ArrowLeft' : 'ArrowRight'; if (e.key === fwd || e.key === 'Enter'){ e.preventDefault(); show(); sub.querySelector('.tm-i').focus(); } };
    sub.onkeydown = e => { const back = (menu && menu.dir === 'rtl') ? 'ArrowRight' : 'ArrowLeft'; if (e.key === back){ e.preventDefault(); clearTimeout(t); w.classList.remove('open'); b.focus(); } };
    w.appendChild(b); w.appendChild(sub); return w;
  }
  function swatches(cur, pick, allowNone){
    const row = el('div', 'tm-sw'); row.setAttribute('role', 'group'); row.setAttribute('aria-label', tr('Color'));
    if (allowNone){ const b = el('button', 'sw none' + (!cur ? ' on' : '')); b.title = tr('No color'); b.setAttribute('aria-label', tr('No color')); b.onclick = () => { closeMenu(); pick(null); }; row.appendChild(b); }
    for (const [name, hex] of Object.entries(COLORS)){
      const b = el('button', 'sw' + (cur === name ? ' on' : '')); b.style.setProperty('--c', hex); b.title = tr(name[0].toUpperCase() + name.slice(1));
      b.setAttribute('aria-label', b.title); b.onclick = () => { closeMenu(); pick(name); }; row.appendChild(b);
    }
    return row;
  }
  function nameField(val, onDone){
    const i = el('input', 'tm-in'); i.value = val || ''; i.placeholder = tr('Group name'); i.dir = 'auto'; i.maxLength = 40;
    i.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter'){ closeMenu(); onDone(i.value.trim()); } if (e.key === 'Escape') closeMenu(); };
    return i;
  }

  function tabMenu(sid, x, y){
    openMenu(x, y, m => {
      m._for = sid;
      // no per-session color: the group color already marks the project
      // session actions (js/sessmeta.js, js/export.js): viewer-only, Claude's files are never edited
      const SM = window.SessMeta, TA = window.TabActions, EX = window.Exporter;
      if (!SM) return;
      if (TA) m.appendChild(item('Rename…', () => { if (!TA.rename(sid)) TA.toast('Tab is not visible'); }, null, 'rename'));
      m.appendChild(item(SM.pinned(sid) ? 'Unpin' : 'Pin', () => SM.toggle('pins', sid), null, 'pin'));
      if (TA && TA.launch){
        const r0 = (typeof sessions !== 'undefined' ? sessions : []).find(s => s.sid === sid);
        if (r0 && !r0.open) m.appendChild(item('Open in terminal', () => TA.launch(sid), null, 'terminal'));
        if (TA.reload) m.appendChild(item('Reload session', () => TA.reload(sid), null, 'reload'));
        m.appendChild(item('Clone session', () => TA.clone(sid), null, 'clone'));
        if (TA.compact) m.appendChild(item('Compact conversation', () => TA.compact(sid), null, 'compact'));
      }
      if (TA) m.appendChild(item('Close tab', () => TA.close(sid), null, 'close'));
      if (TA) m.appendChild(item('Archive', () => TA.archive(sid, true), null, 'archive'));
      if (EX){
        m.appendChild(el('div', 'tm-sep'));
        m.appendChild(submenu('Export', 'export', [
          item('Markdown (.md)', () => EX.run(sid, 'md'), null, 'md'),
          item('HTML (.html)', () => EX.run(sid, 'html'), null, 'html'),
        ]));
      }
      const row = (typeof sessions !== 'undefined' ? sessions : []).find(s => s.sid === sid);
      if (TA && TA.askDelete && row && !row.open){
        m.appendChild(el('div', 'tm-sep'));
        m.appendChild(item('Delete…', () => TA.askDelete({ sid, title: row.title || row.label, cwd: row.cwd, mtime: row.mtime }), 'tm-danger', 'trash'));
      }
    });
  }
  function groupMenu(cwd, x, y){
    const g = info(cwd);
    openMenu(x, y, m => {
      m.appendChild(el('div', 'tm-h tm-path', cwd.replace(/^\/Users\/[^/]+/, '~')));
      const inp = nameField(g.name, v => setInfo(cwd, { name:v }));
      inp.placeholder = groupName(cwd);
      m.appendChild(inp);
      m.appendChild(swatches(g.color, c => setInfo(cwd, { color:c }), false));
      m.appendChild(el('div', 'tm-sep'));
      m.appendChild(item(g.folded ? 'Expand group' : 'Collapse group', () => setInfo(cwd, { folded:!g.folded }), null, g.folded ? 'unfold' : 'fold'));
      // typing a name and clicking away keeps it
      inp.addEventListener('blur', () => { if (inp.value.trim() !== g.name){ st.groups[cwd] = Object.assign(info(cwd), { name:inp.value.trim() }); store(); setTimeout(buildTabs, 0); } });
      setTimeout(() => m.querySelector('.tm-i') && m.querySelector('.tm-i').focus(), 0);
    });
  }

  // visible way in to the color menus: a small color dot at the end of a tab / group label
  // (shown on hover, focus, or the active tab) + Shift+F10 / ContextMenu key on the focused item.
  // A <span role=button> because it sits inside the tab's own <button>.
  function colorKit(host, color, open){
    const d = el('span', 'cdot' + (color ? '' : ' none'));
    d.setAttribute('role', 'button'); d.tabIndex = -1; d.setAttribute('aria-label', tr('Change color')); d.title = tr('Change color');
    if (color) d.style.setProperty('--cd', color);
    const at = () => { const r = d.getBoundingClientRect(); open(r.left, r.bottom + 4); };
    d.addEventListener('pointerdown', e => e.stopPropagation());
    d.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); at(); });
    host.appendChild(d);
    host.addEventListener('keydown', e => {
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')){ e.preventDefault(); e.stopPropagation(); const r = host.getBoundingClientRect(); open(r.left, r.bottom + 4); }
    });
  }

  return {
    COLORS, layout, tabMenu, groupMenu, colorKit, closeMenu,
    menuFor: () => menu && menu._for,     // sid whose tab menu is open (or undefined)
    justClosed: sid => lastClosed.sid === sid && Date.now() - lastClosed.t < 400,
    color: () => null,                    // per-session colors removed (groups have colors)
    groupColor: cwd => COLORS[info(cwd).color],
    toggle: cwd => setInfo(cwd, { folded:!info(cwd).folded }),
    sig: () => JSON.stringify(st),
  };
})();
