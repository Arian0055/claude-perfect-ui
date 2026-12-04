// claude-perfect-ui · project path chip + "Open folder" menu (Preact).
// Chip sits right after the Projects button: ~/short/path, LTR, middle ellipsis (last folder stays visible).
// Click → menu: Copy path · file manager (Finder / File Explorer / xdg-open) · terminal (iTerm2, Terminal, Windows Terminal, Linux terminal) · VS Code / Cursor / Zed (if installed) · Show session file.
// Opening goes through POST /open on the viewer server (token-protected, known project folders only).
import { html, render, useStore, useEffect, useRef, t, Icon } from './lib.js';

const I = {
  ext: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
  open: '<path d="M3 8V6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v1"/><path d="M3 8h17.5a1 1 0 0 1 1 1.2l-1.6 8A2 2 0 0 1 18 19H5a2 2 0 0 1-2-2Z"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  finder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M12 11v5M9.5 13.5 12 16l2.5-2.5"/>',
  term: '<path d="m5 8 4 4-4 4M12 16h7"/><rect x="2" y="3" width="20" height="18" rx="3"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
};
const ERR = {
  'unknown project': 'This folder is not a known project.', 'folder missing': 'This folder no longer exists.',
  'session file missing': 'Session file not found.', 'app not installed': 'This app is not installed.',
  'bad token': 'The viewer server restarted. Reload the page (⌘R).',
};

// one menu for macOS, Windows and Linux: the server says which file manager / terminal this OS has
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const OPEN_KEY = IS_MAC ? '⌘⇧O' : 'Ctrl+Shift+O';
const FILES = { finder: 'Open in Finder', explorer: 'Open in File Explorer', files: 'Open in file manager' };
const TERMS = { iterm: 'Open in iTerm2', terminal: 'Open in Terminal', wt: 'Open in Windows Terminal', cmd: 'Open in Command Prompt' };
const shortPath = p => (p || '').replace(/^\/Users\/[^/]+(?=\/|$)/, '~');
const curRow = () => sessions.find(s => s.sid === current);
const say = m => { if (typeof flash === 'function') flash(t(m)); };

let token = null, apps = null;
async function getToken(){
  if (!token){ try { token = (await (await fetch('/token', { cache: 'no-store' })).json()).token; } catch (e) {} }
  return token;
}
async function getApps(){
  if (!apps){ try { apps = await (await fetch('/open-apps', { cache: 'no-store' })).json(); } catch (e) { apps = { finder: true, terminal: true, files: IS_MAC ? 'finder' : 'files' }; } }
  return apps;
}
async function openIn(app, cwd, sid){
  try {
    const r = await fetch('/open', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Viewer-Token': (await getToken()) || '' },
      body: JSON.stringify({ cwd, app, sid: sid || '' }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) return true;
    if (j.error === 'bad token') token = null;
    say(ERR[j.error] || ('Could not open: ' + (j.error || r.status)));
  } catch (e) { say('Could not reach the viewer server.'); }
  return false;
}
async function copyText(s){
  try { await navigator.clipboard.writeText(s); return true; } catch (e) {}
  try {          // WKWebView / older browsers
    const ta = document.createElement('textarea'); ta.value = s; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch (e) { return false; }
}

// ---- the menu: rendered into its own node on <body> (the header has a transform, which would clip a fixed menu) ----
let host = null;
function closeMenu(focusChip){
  if (!host) return;
  render(null, host); host.remove(); host = null;
  document.querySelectorAll('.pchip[aria-expanded="true"]').forEach(b => { b.setAttribute('aria-expanded', 'false'); if (focusChip) b.focus(); });
}
async function openMenu(chip){
  if (host){ closeMenu(); return; }
  const row = curRow(); if (!row || !row.cwd) return;
  host = document.createElement('div'); host.setAttribute('data-ui', ''); document.body.appendChild(host);
  chip.setAttribute('aria-expanded', 'true');
  const hdr = chip.closest('header'); hdr && hdr.classList.remove('hide');
  render(html`<${PathMenu} cwd=${row.cwd} sid=${row.sid} anchor=${chip} apps=${apps}/>`, host);
  if (!apps){ await getApps(); if (host) render(html`<${PathMenu} cwd=${row.cwd} sid=${row.sid} anchor=${chip} apps=${apps}/>`, host); }
}

function PathMenu({ cwd, sid, anchor, apps }){
  const ref = useRef(null);
  const a = apps || {};
  const items = [
    ['copy', 'Copy path', I.copy, async () => { if (await copyText(cwd)) flash('✓ ' + t('Path copied')); else say('Could not copy'); }],
    'sep',
    ['finder', FILES[a.files] || 'Open in Finder', I.finder, () => openIn('finder', cwd), OPEN_KEY],
    a.terminal !== false && ['terminal', TERMS[a.term] || 'Open in Terminal', I.term, () => openIn('terminal', cwd)],
    a.vscode && ['vscode', 'Open in VS Code', I.code, () => openIn('vscode', cwd)],
    a.cursor && ['cursor', 'Open in Cursor', I.code, () => openIn('cursor', cwd)],
    a.zed && ['zed', 'Open in Zed', I.code, () => openIn('zed', cwd)],
    'sep',
    ['reveal', 'Show session file', I.file, () => openIn('reveal-session', cwd, sid)],
  ].filter(Boolean);

  useEffect(() => {
    const m = ref.current, r = anchor.getBoundingClientRect(), w = m.offsetWidth, rtl = lang !== 'en';
    const x = rtl ? r.right - w : r.left;
    m.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
    m.style.top = Math.min(r.bottom + 6, innerHeight - m.offsetHeight - 8) + 'px';
    if (!m.contains(document.activeElement)){ const f = m.querySelector('.tm-i'); f && f.focus(); }
    const out = e => { if (!m.contains(e.target) && !anchor.contains(e.target)) closeMenu(); };
    const off = () => closeMenu();
    // the top bar hides on scroll; a menu left floating without its chip looks broken, so close it
    const hdr = anchor.closest('header'), mo = new MutationObserver(() => { if (hdr.classList.contains('hide')) closeMenu(); });
    if (hdr) mo.observe(hdr, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('mousedown', out, true); addEventListener('resize', off);
    return () => { mo.disconnect(); document.removeEventListener('mousedown', out, true); removeEventListener('resize', off); };
  });

  function onKey(e){
    const btns = [...ref.current.querySelectorAll('.tm-i')], i = btns.indexOf(document.activeElement);
    const go = n => { e.preventDefault(); btns[(n + btns.length) % btns.length].focus(); };
    if (e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); closeMenu(true); }
    else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'Tab') closeMenu();
    e.stopPropagation();          // keep J/K/T… page shortcuts quiet while the menu is open
  }
  const dir = lang === 'en' ? 'ltr' : 'rtl';
  return html`<div class="tmenu pc-menu" role="menu" aria-label=${t('Project folder')} dir=${dir} ref=${ref} onKeyDown=${onKey}>
    <div class="tm-h pc-mh" title=${cwd}><bdi dir="ltr">${cwd}</bdi></div>
    ${items.map(it => it === 'sep' ? html`<div class="tm-sep" role="separator"></div>`
      : html`<button class="tm-i pc-i" role="menuitem" onClick=${() => { closeMenu(true); it[3](); }}>
          <${Icon} d=${it[2]} size=${15}/><span>${t(it[1])}</span>${it[4] ? html`<kbd dir="ltr">${it[4]}</kbd>` : null}</button>`)}
  </div>`;
}

export function PathChip(){
  useStore(['sessions', 'current', 'lang', 'tabsPos']);
  const row = curRow(), cwd = row && row.cwd;
  useEffect(() => {
    // ⌘⇧O = open the current project in Finder (physical key, any layout)
    const k = e => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || e.code !== 'KeyO') return;
      const r = curRow(); if (!r || !r.cwd) return;
      e.preventDefault(); e.stopPropagation(); openIn('finder', r.cwd);
    };
    document.addEventListener('keydown', k, true);
    return () => { document.removeEventListener('keydown', k, true); closeMenu(); };
  }, []);
  useEffect(() => { closeMenu(); }, [current]);          // switching session closes a stale menu
  if (!cwd) return null;
  // top tabs: the Projects button sits next to us → show only the parent folder.
  // sidebar tabs: the button moved to the sidebar → breadcrumb "parent / project" (project name strong)
  const sp = shortPath(cwd).replace(/\/+$/, ''), cut = sp.lastIndexOf('/');
  const parent = cut > 0 ? sp.slice(0, cut) : sp, name = cut > 0 ? sp.slice(cut + 1) : '';
  const segs = parent.split('/');
  const head = segs.length > 2 ? '…/' : '', tail = segs.length > 2 ? segs[segs.length - 1] : parent;
  const crumb = tabsPos === 'side' && name;
  return html`<button class=${'pchip' + (crumb ? ' pc-crumb' : '')} aria-haspopup="menu" aria-expanded="false" title=${cwd}
      aria-label=${t('Project folder') + ': ' + cwd}
      onClick=${e => { e.stopPropagation(); openMenu(e.currentTarget); }}
      onKeyDown=${e => { if (e.key === 'ArrowDown' && !host){ e.preventDefault(); openMenu(e.currentTarget); } }}>
    <bdi class="pc-path" dir="ltr"><span class="pc-head">${head}</span><span class="pc-tail">${tail}</span>${crumb
      ? html`<span class="pc-sep">/</span><span class="pc-name">${name}</span>` : null}</bdi>
    <${Icon} d=${I.ext} size=${11}/>
  </button>`;
}
