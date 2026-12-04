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
  const item = (txt, fn, cls) => { const b = el('button', 'tm-i' + (cls ? ' ' + cls : ''), tr(txt)); b.setAttribute('role', 'menuitem'); b.onclick = () => { closeMenu(); fn(); }; return b; };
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
      if (TA) m.appendChild(item('Rename…', () => { if (!TA.rename(sid)) TA.toast('Tab is not visible'); }));
      m.appendChild(item(SM.pinned(sid) ? 'Unpin' : 'Pin', () => SM.toggle('pins', sid)));
      if (TA) m.appendChild(item('Close tab', () => TA.close(sid)));
      if (TA) m.appendChild(item('Archive', () => TA.archive(sid, true)));
      if (EX){
        m.appendChild(el('div', 'tm-sep'));
        m.appendChild(item('Export as Markdown', () => EX.run(sid, 'md')));
        m.appendChild(item('Export as HTML', () => EX.run(sid, 'html')));
      }
      const row = (typeof sessions !== 'undefined' ? sessions : []).find(s => s.sid === sid);
      if (TA && TA.askDelete && row && !row.open){
        m.appendChild(el('div', 'tm-sep'));
        m.appendChild(item('Delete…', () => TA.askDelete({ sid, title: row.title || row.label, cwd: row.cwd, mtime: row.mtime }), 'tm-danger'));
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
      m.appendChild(item(g.folded ? 'Expand group' : 'Collapse group', () => setInfo(cwd, { folded:!g.folded })));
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
