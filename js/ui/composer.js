// claude-perfect-ui · prompt box (Preact). Text, / commands + skills, images, ↑ history,
// model + effort switch. server.py types everything into the session's iTerm2 terminal.
import { html, useStore, useState, useEffect, useRef, useLayoutEffect, t, Icon } from './lib.js';

const I = {
  compact: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  clip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 1v4M15 1v4M9 19v4M15 19v4M1 9h4M1 15h4M19 9h4M19 15h4"/>',
  brain: '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/>',
  slash: '<path d="M16 3 8 21"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
};

// ---------- server calls ----------
let token = null;
async function getToken(){
  if (!token){ try { token = (await (await fetch('/token', { cache: 'no-store' })).json()).token; } catch (e) {} }
  return token;
}
// sid -> { cmds, hist, st: 'loading' | 'ok' | 'err', at, histOk, p }. A failed fetch is never cached as "no commands":
// it is retried with backoff, and the menu refetches when it opens while the list is empty, failed or stale.
const memo = {};
const CMDS_STALE = 5 * 60e3;
const getItems = async u => {
  const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json(); if (!j || !Array.isArray(j.items)) throw new Error('bad reply'); return j.items;
};
const retry = async (fn, waits = [400, 1200, 3000]) => {
  for (let i = 0; ; i++){ try { return await fn(); } catch (e) { if (i >= waits.length) throw e; await new Promise(r => setTimeout(r, waits[i])); } }
};
function loadFor(sid, force){
  const m = memo[sid] || (memo[sid] = { cmds: [], hist: [], st: 'loading', at: 0, histOk: false, p: null });
  if (m.p) return m.p;
  if (!force && m.st === 'ok' && m.cmds.length && Date.now() - m.at < CMDS_STALE) return Promise.resolve(m);
  if (!m.cmds.length) m.st = 'loading';          // stale but non-empty list stays usable while it refreshes
  m.p = (async () => {
    const [c, h] = await Promise.allSettled([retry(() => getItems('/commands?sid=' + sid)),
      m.histOk ? Promise.resolve(null) : retry(() => getItems('/history?sid=' + sid))]);
    if (c.status === 'fulfilled'){ m.cmds = c.value; m.st = 'ok'; m.at = Date.now();
      const D = window.SLASH_DESC || (window.SLASH_DESC = {}); c.value.forEach(x => { if (x.name && x.desc) D[x.name] = x; });   // chip tooltips (core.js)
    } else if (!m.cmds.length) m.st = 'err';
    if (h.status === 'fulfilled' && h.value){ m.hist = [...m.hist, ...h.value.filter(x => !m.hist.includes(x))]; m.histOk = true; }
    m.p = null; return m;
  })();
  return m.p;
}

// ---------- drafts ----------
const DRAFT = sid => 'faview-draft:' + sid;
const draftGet = sid => { try { return localStorage.getItem(DRAFT(sid)) || ''; } catch (e) { return ''; } };
const draftSet = (sid, v) => { try { v ? localStorage.setItem(DRAFT(sid), v) : localStorage.removeItem(DRAFT(sid)); } catch (e) {} };

const SEND_ERR = {
  no_terminal: 'Could not find this session’s project folder.',
  open_elsewhere: 'This session is open in another terminal app. Send from there, or close it to send from here.',
  bg_busy: 'Still answering your last message in the background. Wait for it to finish.',
  no_claude: 'Could not find the claude command on this computer.',
  'bad token': 'The viewer server restarted. Reload the page (⌘R).',
};
const HINT = 'Enter to send · Shift+Enter new line · / commands · ↑ history';
const KIND = { builtin: 'Built-in', skill: 'Skill', plugin: 'Plugin', project: 'Project', command: 'Command' };

// ---------- slash menu ----------
function filterCmds(cmds, q){
  q = q.toLowerCase();
  if (!q) return cmds;               // bare "/": every command, so all skills are reachable by scrolling
  // 0 = name (or the skill part of plugin:skill) starts with q · 1 = a word inside the name starts with q
  // 2 = q anywhere in the name · 3 = q in the description
  const score = c => { const n = (c.name || '').toLowerCase(), tail = n.split(':').pop();
    return n.startsWith(q) || tail.startsWith(q) ? 0 : n.split(/[-_:.\s]/).some(w => w.startsWith(q)) ? 1 : n.includes(q) ? 2
      : (c.desc || '').toLowerCase().includes(q) ? 3 : 9; };
  return cmds.map(c => [score(c), c]).filter(([s]) => s < 9)
    .sort((a, b) => a[0] - b[0] || (b[1].uses || 0) - (a[1].uses || 0) || a[1].name.length - b[1].name.length).slice(0, 60).map(x => x[1]);
}

function SlashMenu({ items, sel, st, slow, onPick, onHover, onRetry }){
  const list = useRef(null);
  useLayoutEffect(() => { const el = list.current && list.current.children[sel]; el && el.scrollIntoView({ block: 'nearest' }); }, [sel]);
  if (!items.length){
    // loading: skeleton rows for up to ~2s, then plain text (never a wall of blank boxes)
    if (st === 'loading') return html`<div class="cmp-pop" aria-busy="true">${slow
      ? html`<div class="cmp-empty" dir="auto">${t('Loading commands…')}</div>`
      : [150, 110, 180].map(w => html`<div class="cmp-opt sk-opt" aria-hidden="true"><span class="sk" style=${'width:' + w + 'px'}></span><span class="sk sk-k"></span><span></span><span class="sk sk-d"></span></div>`)}</div>`;
    if (st === 'err') return html`<div class="cmp-pop"><div class="cmp-empty cmp-err" dir="auto">${t("Couldn't load commands.")}
      <button class="cmp-retry" onMouseDown=${e => { e.preventDefault(); onRetry(); }}>${t('Retry')}</button></div></div>`;
    return html`<div class="cmp-pop"><div class="cmp-empty" dir="auto">${t('No matching command')}</div></div>`;
  }
  return html`<div class="cmp-pop" role="listbox" ref=${list}>
    ${items.map((c, i) => html`<div class=${'cmp-opt' + (i === sel ? ' on' : '')} role="option" aria-selected=${String(i === sel)}
        onMouseDown=${e => { e.preventDefault(); onPick(c); }} onMouseEnter=${() => onHover(i)}>
      <span class="co-name">/${c.name}</span>
      <span class=${'co-kind k-' + c.kind}>${t(KIND[c.kind] || c.kind)}</span>
      ${c.uses ? html`<span class="co-uses" title=${t('Times you used it')}>${c.uses}×</span>` : null}
      <span class="co-desc" dir="auto">${c.kind === 'builtin' ? t(c.desc) : c.desc}</span>
    </div>`)}
  </div>`;
}

// ---------- model + effort (typed as /model X or /effort X; Claude Code also saves them as your default) ----------
const EFFORTS = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']];
const shortModel = m => { const x = (m || '').match(/(opus|sonnet|haiku|fable|mythos)[-_ ]?(\d+(?:-\d{1,2}(?!\d))?)?/i); return x ? x[1][0].toUpperCase() + x[1].slice(1) + (x[2] ? ' ' + x[2].replace(/-/g, '.') : '') : (m || '—'); };
const baseModel = m => { const x = (m || '').match(/^claude-(fable|opus|sonnet|haiku)-(\d)(-\d{1,2}(?!\d))?/); return x ? x[0] : ''; };

// model list from the server (built-in lineup + models seen in your transcripts / settings.json); fetched once
const FALLBACK_MODELS = { default: '', items: [['fable', '5.2'], ['opus', '5.5'], ['sonnet', '5.5'], ['haiku', '5.5']].map(([f, v]) =>
  ({ id: 'claude-' + f + '-' + v.replace('.', '-'), family: f, version: v, label: f[0].toUpperCase() + f.slice(1) + ' ' + v, alias: f, oneM: f === 'opus' || f === 'sonnet' })) };
let models = null, modelsP = null;
const loadModels = () => modelsP || (modelsP = fetch('/models', { cache: 'no-store' }).then(r => r.json())
  .then(d => (models = d && d.items && d.items.length ? d : FALLBACK_MODELS)).catch(() => { modelsP = null; return FALLBACK_MODELS; }));

// shared menu keys: ↑/↓/Home/End move focus, Enter/Space pick (native button), Esc/Tab close and give focus back
function useMenu(ref, onClose, ready){
  useEffect(() => { const off = () => onClose(); setTimeout(() => document.addEventListener('click', off), 0); return () => document.removeEventListener('click', off); }, []);
  useEffect(() => { const el = ref.current; if (!el || !ready) return;
    const f = el.querySelector('[role^=menuitem].on') || el.querySelector('[role^=menuitem]'); f && f.focus({ preventScroll: false }); }, [ready]);
  return e => {
    e.stopPropagation();                                    // keep J/K/T page shortcuts away
    const its = [...ref.current.querySelectorAll('[role^=menuitem]')], i = its.indexOf(document.activeElement);
    const go = j => { e.preventDefault(); its.length && its[(j + its.length) % its.length].focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'Escape' || e.key === 'Tab'){ e.preventDefault(); onClose(true); }
  };
}

function PickMenu({ title, note, opts, cur, onPick, onClose }){
  const ref = useRef(null), onKey = useMenu(ref, onClose, true);
  return html`<div class="cmp-menu" role="menu" ref=${ref} onClick=${e => e.stopPropagation()} onKeyDown=${onKey}>
    <div class="cm-title">${t(title)}</div>
    ${opts.map(([v, l]) => html`<button role="menuitem" class=${cur === v ? 'on' : ''} onClick=${() => onPick(v)}>${t(l)}</button>`)}
    <div class="cm-note">${t(note)}</div>
  </div>`;
}

const CHECK = '<path d="M20 6 9 17l-5-5"/>';
function ModelMenu({ cur, onPick, onClose }){
  const [d, setD] = useState(models);
  const [more, setMore] = useState(false);
  useEffect(() => { if (!models) loadModels().then(setD); }, []);
  const ref = useRef(null), onKey = useMenu(ref, onClose, !!d);
  const curId = baseModel(cur), def = (d && d.default) || '';
  const items = d ? d.items : [], older = items.filter(m => m.older), fold = older.length > 2;
  const row = (m, oneM) => {
    const id = m.id + (oneM ? '[1m]' : ''), on = !oneM && m.id === curId;
    const isDef = m.isDefault && /\[1m\]$/.test(def) === !!oneM;
    return html`<button role="menuitemradio" aria-checked=${String(on)} class=${'cm-model' + (on ? ' on' : '')} onClick=${() => onPick(id)}
        title=${'/model ' + id}>
      <span class="cm-ck">${on ? html`<${Icon} d=${CHECK} size=${14} sw=${2.6}/>` : null}</span>
      <span class="cm-lbl" dir="ltr">${m.label}${oneM ? html`<span class="cm-tag">1M</span>` : null}</span>
      ${isDef ? html`<span class="cm-tag def">${t('Default')}</span>` : null}
      <span class="cm-id" dir="ltr">${id}</span>
    </button>`;
  };
  const group = (list, oneM) => {
    const out = []; let fam = '';
    for (const m of list){
      if (m.family !== fam){ fam = m.family; out.push(html`<div class="cm-fam" dir="ltr">${fam[0].toUpperCase() + fam.slice(1)}</div>`); }
      out.push(row(m)); if (oneM && m.oneM && !m.older) out.push(row(m, true));   // 1M variant only for the newest of a family
    }
    return out;
  };
  return html`<div class="cmp-menu cm-models" role="menu" aria-label=${t('Model')} ref=${ref} onClick=${e => e.stopPropagation()} onKeyDown=${onKey}>
    <div class="cm-title" dir="auto">${t('Model')}</div>
    ${!d ? html`<div class="cm-loading" dir="auto">${t('Loading…')}</div>` : html`<div class="cm-list">
      ${group(items.filter(m => !fold || !m.older), true)}
      ${fold && html`<button role="menuitem" class="cm-more" aria-expanded=${String(more)} onClick=${() => setMore(!more)}>
        <${Icon} d=${I.down} size=${12}/><span>${t('Older versions')} (${older.length})</span></button>`}
      ${fold && more && group(older)}
    </div>`}
    <div class="cm-note" dir="auto">${t('Also becomes your default for new sessions.')}</div>
  </div>`;
}

// ---------- images ----------
const readImage = f => new Promise((ok, bad) => {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) return bad(new Error('type'));
  if (f.size > 10e6) return bad(new Error('size'));
  const r = new FileReader(); r.onload = () => ok({ name: f.name || 'image', data: r.result }); r.onerror = bad; r.readAsDataURL(f);
});

export function Composer(){
  useStore(['current', 'sessions', 'lang', 'showTok']);
  const [text, setText] = useState('');
  const [imgs, setImgs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [queue, setQueue] = useState([]);       // prompts waiting for a background turn to end (server-side queue)
  const [msg, setMsg] = useState({ text: HINT, kind: '' });
  const [data, setData] = useState({ cmds: [], hist: [], st: 'loading' });
  const [slow, setSlow] = useState(false);       // commands still loading after 2s: swap skeleton rows for text
  const [sel, setSel] = useState(0);
  const [menu, setMenu] = useState('');          // '', 'model', 'effort'
  const [drag, setDrag] = useState(false);
  const [noSlash, setNoSlash] = useState(false); // Esc hides the menu until text changes
  const ta = useRef(null), box = useRef(null), file = useRef(null), sidRef = useRef(null), msgT = useRef(0), histI = useRef(-1), escAt = useRef(0), cleared = useRef('');

  useEffect(() => {
    if (sidRef.current) draftSet(sidRef.current, ta.current ? ta.current.value : '');
    sidRef.current = current; cleared.current = ''; setText(current ? draftGet(current) : ''); setImgs([]); setMsg({ text: HINT, kind: '' }); histI.current = -1;
    if (current) loadCmds(current);
  }, [current]);
  // fetch (or refetch) the command list; the copy makes Preact re-render when the shared memo entry changes
  function loadCmds(sid, force){
    const p = loadFor(sid, force); setData({ ...memo[sid] });
    p.then(d => { if (sidRef.current === sid) setData({ ...d }); });
  }
  useEffect(() => {
    if (data.st !== 'loading'){ setSlow(false); return; }
    const id = setTimeout(() => setSlow(true), 2000); return () => clearTimeout(id);
  }, [data.st, current]);
  // waiting prompts: poll while any are queued (the server sends them one by one)
  const loadQueue = async sid => { try { const j = await (await fetch('/queue?sid=' + encodeURIComponent(sid))).json(); if (sid === current) setQueue(j.items || []); } catch (e) {} };
  useEffect(() => { setQueue([]); if (current) loadQueue(current); }, [current]);
  useEffect(() => {
    if (!queue.length || !current) return;
    const id = setInterval(() => loadQueue(current), 2000); return () => clearInterval(id);
  }, [queue.length, current]);
  async function unqueue(i, now){
    try {
      const r = await fetch('/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Viewer-Token': (await getToken()) || '' }, body: JSON.stringify(now ? { sid: current, sendnow: i } : { sid: current, unqueue: i }) });
      if (now) status('Stopping the current answer and sending this now…', 'warn');
      const j = await r.json(); setQueue(j.items || []);
    } catch (e) {}
  }
  // grow with the text so every line is visible; scroll only past 70% of the window
  useLayoutEffect(() => {
    const el = ta.current; if (!el) return;
    const fit = () => { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight + 2, innerHeight * 0.7) + 'px'; };
    fit(); addEventListener('resize', fit);
    let w = el.clientWidth; const ro = new ResizeObserver(() => { if (el.clientWidth !== w){ w = el.clientWidth; fit(); } }); ro.observe(el);   // width change = new line breaks
    return () => { removeEventListener('resize', fit); ro.disconnect(); };
  }, [text, current]);
  useLayoutEffect(() => {
    const el = box.current, set = () => document.documentElement.style.setProperty('--cmp-h', el ? el.offsetHeight + 'px' : '0px');
    set(); if (!el) return;
    const ro = new ResizeObserver(set); ro.observe(el); return () => ro.disconnect();
  }, [!!current]);

  const status = (m, kind) => {
    clearTimeout(msgT.current); setMsg({ text: m, kind });
    if (kind === 'ok' || kind === 'warn') msgT.current = setTimeout(() => setMsg({ text: HINT, kind: '' }), kind === 'ok' ? 2800 : 4500);
  };
  const [caret, setCaret] = useState(0);
  const syncCaret = e => setCaret(e.target.selectionStart);
  const edit = v => { setText(v); setNoSlash(false); setSel(0); histI.current = -1; if (current) draftSet(current, v); };

  // slash menu: open while the text is "/word" with no space yet
  // slash menu: the word under the caret starts with "/" (at the start, or after a space / new line)
  const before = text.slice(0, caret), after = text.slice(caret);
  const tok = !noSlash && !/^\S/.test(after) ? before.match(/(^|\s)\/([^\s\/]*)$/) : null;
  const sm = tok ? [tok[0], tok[2]] : null;
  const items = sm ? filterCmds(data.cmds, sm[1]) : [];
  // menu opened: refetch if the list failed, is empty, or is old (e.g. the server restarted and the first fetch was lost)
  useEffect(() => {
    if (sm && current && (data.st === 'err' || !data.cmds.length || Date.now() - (data.at || 0) > CMDS_STALE)) loadCmds(current);
  }, [!!sm, current]);
  const pick = c => {
    const start = caret - sm[1].length - 1, ins = '/' + c.name + ' ';
    const v = text.slice(0, start) + ins + text.slice(caret).replace(/^ /, '');
    edit(v); const pos = start + ins.length; setCaret(pos);
    requestAnimationFrame(() => { const el = ta.current; if (el){ el.focus(); el.setSelectionRange(pos, pos); } });
  };

  // "/" button: insert "/" at the caret (keep the draft) and move the caret after it, so the menu opens
  const openSlash = () => {
    const el = ta.current, at = el ? el.selectionStart : text.length;
    const pre = text.slice(0, at), ins = (pre && !/\s$/.test(pre) ? ' ' : '') + '/';
    const pos = at + ins.length; edit(pre + ins + text.slice(at)); setCaret(pos);
    requestAnimationFrame(() => { if (el){ el.focus(); el.setSelectionRange(pos, pos); } });
  };

  async function addFiles(list){
    const files = [...(list || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length) return false;
    const room = 8 - imgs.length; if (room <= 0){ status('Up to 8 images per message.', 'warn'); return true; }
    const got = [];
    for (const f of files.slice(0, room)){
      try { got.push(await readImage(f)); }
      catch (e) { status(e.message === 'size' ? 'Image too large (max 10 MB).' : 'Only PNG, JPG, GIF or WebP images.', 'warn'); }
    }
    if (got.length) setImgs(v => [...v, ...got]);
    return true;
  }

  async function send(raw){
    const sid = current, body = (raw ?? text).trim();
    if ((!body && !imgs.length) || !sid || busy) return;
    setBusy(true); status(imgs.length ? 'Sending image…' : 'Sending…', '');
    try {
      const r = await fetch('/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Viewer-Token': (await getToken()) || '' },
        body: JSON.stringify({ sid, text: body, images: raw === undefined ? imgs.map(i => ({ data: i.data })) : [] }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok){
        if (raw === undefined){ setText(''); setImgs([]); draftSet(sid, ''); }
        if (body && memo[sid]) memo[sid].hist = [body, ...memo[sid].hist.filter(h => h !== body)];
        if (j.queued) loadQueue(sid);
        status(j.queued ? 'Queued — it is sent when Claude finishes the current answer' : j.background ? 'Sent ✓ — running in the background' : 'Sent ✓', 'ok'); window.playSound && window.playSound('sent'); goLatest(); setBusy(false); return true;
      } else { if (j.error === 'bad token') token = null; status(SEND_ERR[j.error] || 'Could not send: ' + (j.error || r.status), 'err'); }
    } catch (e) { status('Could not reach the viewer server.', 'err'); }
    setBusy(false);
  }

  function onKey(e){
    e.stopPropagation();                                      // keep J/K/T shortcuts away from typing
    if (sm && items.length){
      if (e.key === 'ArrowDown'){ e.preventDefault(); setSel(s => (s + 1) % items.length); return; }
      if (e.key === 'ArrowUp'){ e.preventDefault(); setSel(s => (s - 1 + items.length) % items.length); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)){ e.preventDefault(); pick(items[Math.min(sel, items.length - 1)]); return; }
    }
    if (e.key === 'Escape'){
      if (sm){ setNoSlash(true); return; }
      if (!text && !imgs.length){ e.target.blur(); return; }
      // Esc twice (within 1.5 s) clears the prompt, like Claude Code
      if (Date.now() - (escAt.current || 0) < 1500){ escAt.current = 0; cleared.current = text; edit(''); setImgs([]); status('Prompt cleared — press ↑ to get it back', 'ok'); }
      else { escAt.current = Date.now(); status('Press Esc again to clear', 'ok'); }
      return;
    }
    // ↑ / ↓ walk your earlier prompts when the caret is on the first / last line
    const el = e.target;
    const hist = cleared.current && cleared.current !== data.hist[0] ? [cleared.current, ...data.hist] : data.hist;   // ↑ first brings back what Esc Esc cleared
    if (e.key === 'ArrowUp' && hist.length && !el.value.slice(0, el.selectionStart).includes('\n') && (histI.current >= 0 || !el.value)){
      e.preventDefault(); histI.current = Math.min(histI.current + 1, hist.length - 1); setText(hist[histI.current]); return;
    }
    if (e.key === 'ArrowDown' && histI.current >= 0 && !el.value.slice(el.selectionEnd).includes('\n')){
      e.preventDefault(); histI.current -= 1; setText(histI.current >= 0 ? hist[histI.current] : ''); return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); send(); }
  }

  if (!current) return null;
  const row = sessions.find(s => s.sid === current) || {};
  const cmd = async (c, v, note) => { setMenu(''); if (await send('/' + c + ' ' + v)) status(note, 'warn'); };
  const closeMenu = back => { setMenu(''); if (back === true) requestAnimationFrame(() => ta.current && ta.current.focus()); };
  return html`<div class=${'composer' + (busy ? ' busy' : '') + (drag ? ' drag' : '')} ref=${box}
      onDragOver=${e => { if ([...e.dataTransfer.types].includes('Files')){ e.preventDefault(); setDrag(true); } }}
      onDragLeave=${e => { if (!box.current.contains(e.relatedTarget)) setDrag(false); }}
      onDrop=${e => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}>
    <div class="cmp-inner">
      ${sm && html`<${SlashMenu} items=${items} sel=${Math.min(sel, Math.max(0, items.length - 1))} st=${data.st} slow=${slow}
        onPick=${pick} onHover=${setSel} onRetry=${() => loadCmds(current, true)}/>`}
      ${queue.length > 0 && html`<div class="cmp-queue" role="list" aria-label=${t('Queued messages')}>
        <div class="cq-h">${t('Queued')} · ${queue.length}<span>${t('sent one by one when Claude finishes')}</span></div>
        ${queue.map((q, i) => html`<div class="cq-i" role="listitem">
          <span class="cq-n">${i + 1}</span><bdi class="cq-t" dir="auto">${q.text || (q.images ? t('Image') : '')}</bdi>
          ${q.images > 0 && html`<span class="cq-img"><${Icon} d=${I.clip} size=${12}/>${q.images}</span>`}
          <button class="cq-now" data-tip=${t('Stop the current answer and send this now')} onClick=${() => unqueue(i, true)}><${Icon} d=${I.send || '<path d="M12 19V5M5 12l7-7 7 7"/>'} size=${12} sw=${2.4}/><span>${t('Send now')}</span></button>
          <button class="cq-x" aria-label=${t('Remove from queue')} data-tip=${t('Remove from queue')} onClick=${() => unqueue(i)}><${Icon} d=${I.x} size=${12} sw=${2.6}/></button>
        </div>`)}
      </div>`}
      <div class="cmp-box" onMouseDown=${e => { if (e.target === e.currentTarget){ e.preventDefault(); ta.current.focus(); } }}>
        ${imgs.length > 0 && html`<div class="cmp-imgs">${imgs.map((im, i) => html`
          <div class="cmp-thumb"><img src=${im.data} alt=${im.name}/>
            <button aria-label=${t('Remove image')} onClick=${() => setImgs(v => v.filter((_, j) => j !== i))}><${Icon} d=${I.x} size=${12} sw=${2.6}/></button></div>`)}</div>`}
        <textarea ref=${ta} dir=${text ? 'auto' : (lang === 'en' ? 'ltr' : 'rtl')} rows="1" value=${text} placeholder=${t('Message Claude…')} aria-label=${t('Message Claude')}
          aria-autocomplete="list" aria-expanded=${String(!!sm)}
          onInput=${e => { edit(e.target.value); syncCaret(e); }} onKeyDown=${onKey}
          onKeyUp=${e => { if (!['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) syncCaret(e); }} onClick=${syncCaret} onSelect=${syncCaret}
          onPaste=${e => { const fs = e.clipboardData && e.clipboardData.files; if (fs && fs.length && [...fs].some(f => f.type.startsWith('image/'))){ e.preventDefault(); addFiles(fs); } }}></textarea>
        <div class="cmp-bar">
          <button class="cmp-tool" aria-label=${t('Attach image')} data-tip=${t('Attach image (or paste / drop)')} onClick=${() => file.current.click()}><${Icon} d=${I.clip} size=${16}/></button>
          <input ref=${file} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange=${e => { addFiles(e.target.files); e.target.value = ''; }}/>
          <button class="cmp-tool" aria-label=${t('Commands and skills')} data-tip=${t('Commands and skills (/)')} onClick=${openSlash}><${Icon} d=${I.slash} size=${16}/></button>
          <button class=${'cmp-tool' + ((row.ctx || 0) > 150000 ? ' cmp-hot' : '')} aria-label=${t('Compact conversation')} disabled=${busy || !current}
            data-tip=${t('Compact conversation (/compact): summarize it to free context') + (row.ctx ? ' · ' + fmtTok(row.ctx) : '')}
            onClick=${async () => { if (await send('/compact')) status('Compacting… the summary appears when it is done', 'warn'); }}><${Icon} d=${I.compact} size=${16}/></button>
          <div class="cmp-menuwrap">
            <button class="cmp-chip" aria-haspopup="menu" aria-expanded=${String(menu === 'model')} onClick=${e => { e.stopPropagation(); setMenu(menu === 'model' ? '' : 'model'); }}>
              <${Icon} d=${I.chip} size=${14}/><span>${shortModel(row.model)}</span><${Icon} d=${I.down} size=${12}/></button>
            ${menu === 'model' && html`<${ModelMenu} cur=${row.model}
              onPick=${v => { closeMenu(true); cmd('model', v, 'Model changed. It is also your default for new sessions now.'); }} onClose=${closeMenu}/>`}
          </div>
          <div class="cmp-menuwrap">
            <button class="cmp-chip" aria-haspopup="menu" aria-expanded=${String(menu === 'effort')} onClick=${e => { e.stopPropagation(); setMenu(menu === 'effort' ? '' : 'effort'); }}>
              <${Icon} d=${I.brain} size=${14}/><span>${t('Thinking')}</span><${Icon} d=${I.down} size=${12}/></button>
            ${menu === 'effort' && html`<${PickMenu} title="Thinking effort" note="Also becomes your default for new sessions." opts=${EFFORTS}
              onPick=${v => { closeMenu(true); cmd('effort', v, 'Effort changed. It is also your default for new sessions now.'); }} onClose=${closeMenu}/>`}
          </div>
          <span class="cmp-sp"></span>
          <button class="cmp-send" disabled=${busy || (!text.trim() && !imgs.length)} aria-label=${t('Send')} data-tip=${t('Send (Enter)')} onClick=${() => send()}>
            <${Icon} d=${I.up} size=${16} sw=${2.4}/></button>
        </div>
      </div>
      <div class="cmp-foot" dir=${lang === 'en' ? 'ltr' : 'rtl'}>
        <div class=${'cmp-st' + (msg.kind ? ' ' + msg.kind : '')} aria-live="polite">${t(msg.text)}</div>
        ${showTok && html`<div class="cmp-stats">
          <span class="cs hot" data-tip=${t('Tokens Claude wrote since your last prompt (the current or last answer).')}><span class="k">${t('Last reply')}</span><bdi>${fmtTok(row.last || 0)}</bdi></span>
          <span class="cs" data-tip=${t('All tokens Claude wrote in this session.')}><span class="k">${t('Total out')}</span><bdi>${fmtTok(row.tok || 0)}</bdi></span>
          <span class="cs tip-r" data-tip=${t('How much of the context window the last turn used (what Claude reads each turn).')}><span class="k">${t('Context')}</span><bdi>${fmtTok(row.ctx || 0)}</bdi></span>
        </div>`}
      </div>
    </div>
    ${drag && html`<div class="cmp-drop">${t('Drop images to attach')}</div>`}
  </div>`;
}
