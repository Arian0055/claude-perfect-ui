// claude-perfect-ui · Projects & sessions: top-bar button + modal (Preact).
// Lists recent projects (from ~/.claude/projects) and their sessions; start a new
// session, resume an old one, or jump to the iTerm2 tab that already runs it.
import { html, useStore, useState, useEffect, useRef, useLayoutEffect, t, Icon } from './lib.js';

const I = {
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="M7 5v14l11-7Z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  term: '<path d="m5 8 4 4-4 4M12 16h7"/><rect x="2" y="3" width="20" height="18" rx="3"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  pin: '<path d="M12 17v5M9 3h6l-1 7 4 3v2H6v-2l4-3z"/>',
  pen: '<path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  box: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  show: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
};
const SM = () => window.SessMeta;
// text with every match of q wrapped in <mark>
function hl(text, q){
  const out = [], low = (text || '').toLowerCase(), ql = (q || '').toLowerCase();
  if (!ql) return text;
  let i = 0, j;
  while ((j = low.indexOf(ql, i)) >= 0){ out.push(text.slice(i, j), html`<mark>${text.slice(j, j + ql.length)}</mark>`); i = j + ql.length; }
  out.push(text.slice(i)); return out;
}
// prompt text with each "/command" isolated as an LTR chip (core.js slashParts), plus the search marks
const sl = (text, q) => (window.slashParts ? slashParts(text || '') : [{ t: text || '' }])
  .map(p => p.cmd ? html`<bdi class="slash-cmd" dir="ltr">${hl(p.t, q)}</bdi>` : hl(p.t, q));
const tsAgo = ts => { const n = Date.parse(ts); return isNaN(n) ? '' : ago(n / 1000); };

let token = null;
async function getToken(){
  if (!token){ try { token = (await (await fetch('/token', { cache: 'no-store' })).json()).token; } catch (e) {} }
  return token;
}
const getJSON = async u => { try { return (await (await fetch(u, { cache: 'no-store' })).json()).items || []; } catch (e) { return null; } };

// "5 min ago" in the UI language
function ago(sec){
  const d = sec - Date.now() / 1000, a = Math.abs(d);
  const [v, u] = a < 60 ? [0, 'second'] : a < 3600 ? [d / 60, 'minute'] : a < 86400 ? [d / 3600, 'hour'] : a < 2592000 ? [d / 86400, 'day'] : [d / 2592000, 'month'];
  try { return new Intl.RelativeTimeFormat(lang + '-u-nu-latn', { numeric: 'auto', style: 'short' }).format(Math.round(v), u); } catch (e) { return ''; }
}
const STATE = {
  working: ['Working', 'st-work'], needs: ['Needs you', 'st-need'], open: ['Open in terminal', 'st-open'],
};
const KEYS = [['↑↓', 'to pick'], ['Enter', 'to open'], ['⌘Enter', 'new session'], ['PgUp/PgDn', 'switch project'], ['Esc', 'to close']];
const nSessions = n => n + (n === 1 ? ' session' : ' sessions');
// translate; numbers stay 0-9 in every language (user preference)
const tn = s => t(s);
const shortPath = p =>(p || '').replace(/^\/Users\/[^/]+/, '~');
const projOf = sid => { const r = sessions.find(s => s.sid === sid); return r && r.cwd; };
const LAUNCH_ERR = { 'unknown project': 'This project folder no longer exists.', 'bad token': 'The viewer server restarted. Reload the page (⌘R).' };

let kOwner = false;
export function ProjectsButton(){
  useStore(['current', 'sessions', 'lang', 'projOpen']);
  const cwd = projOf(current);
  useEffect(() => {
    // the button is mounted twice (header + sidebar head): only one ⌘K listener, or two toggles cancel out
    if (kOwner) return; kOwner = true;
    const k = e => { if ((e.metaKey || e.ctrlKey) && !e.altKey && e.code === 'KeyK'){ e.preventDefault(); e.stopPropagation(); projOpen = !projOpen; } };
    document.addEventListener('keydown', k, true); return () => { kOwner = false; document.removeEventListener('keydown', k, true); };
  }, []);
  return html`<button class="tgl pj-btn tip-l" aria-haspopup="dialog" aria-expanded=${String(projOpen)}
      data-tip=${t('Projects & sessions — new, resume, switch (⌘K)')} onClick=${e => { e.stopPropagation(); projOpen = true; }}>
    <${Icon} d=${I.folder}/><span class="lbl pj-name">${cwd ? cwd.split('/').pop() : t('Projects')}</span><${Icon} d=${I.down} size=${12}/>
  </button>`;
}

// mounted at page level (index.js): the header has its own layer and a transform,
// so a modal inside it would sit under the prompt box
export function ProjectsLayer(){
  useStore(['projOpen']);
  return projOpen ? html`<${ProjectsModal} startCwd=${projOf(current)}/>` : null;
}

function ProjectsModal({ startCwd }){
  useStore(['lang', 'sessions', 'sessMetaV']);
  const [hits, setHits] = useState(null);               // message search: null = idle / too short, 'load' = loading
  const [hitMore, setHitMore] = useState(null);         // { next } when the server stopped early
  const [preview, setPreview] = useState(null);         // { hit, items } read-only view of a message
  const [showArch, setShowArch] = useState(false);
  const [renaming, setRenaming] = useState('');
  const [projects, setProjects] = useState(null);       // null = loading
  const [slug, setSlug] = useState(null);
  const [list, setList] = useState(null);               // sessions of the picked project
  const [q, setQ] = useState('');
  const [liveOnly, setLiveOnly] = useState(false);
  const [sel, setSel] = useState(0);
  const [pane, setPane] = useState('sessions');          // phone: which column shows
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');
  const inp = useRef(null), listEl = useRef(null), cache = useRef({});
  const close = () => { projOpen = false; };

  const loadProjects = () => getJSON('/projects').then(p => {
    setProjects(p || []);
    if (p && p.length) setSlug(s => s || (p.find(x => x.cwd === startCwd) || p[0]).slug);
  });
  useEffect(() => { loadProjects(); inp.current && inp.current.focus(); const iv = setInterval(loadProjects, 4000); return () => clearInterval(iv); }, []);
  const loadSessions = s => getJSON('/project-sessions?slug=' + encodeURIComponent(s)).then(l => { cache.current[s] = l || []; setList(x => s === slugRef.current ? (l || []) : x); });
  const slugRef = useRef(null);
  useEffect(() => {
    if (!slug) return; slugRef.current = slug; setSel(0);
    setList(cache.current[slug] || null); loadSessions(slug);
    const iv = setInterval(() => loadSessions(slug), 4000); return () => clearInterval(iv);
  }, [slug]);

  const proj = projects && projects.find(p => p.slug === slug);
  const ql = q.trim().toLowerCase();
  const shownProjects = (projects || []).filter(p => (!liveOnly || p.live) && (!ql || p.name.toLowerCase().includes(ql) || p.cwd.toLowerCase().includes(ql)
    || (cache.current[p.slug] || []).some(s => (s.title + ' ' + s.first).toLowerCase().includes(ql))));
  const sm = SM(), nick = s => (sm && sm.name(s.sid)) || '';
  const isArch = s => !!(sm && sm.archived(s.sid));
  const nArch = (list || []).filter(isArch).length;
  const shown = (list || []).filter(s => (showArch ? isArch(s) : !isArch(s)) && (!liveOnly || s.state !== 'idle')
    && (!ql || (proj && proj.name.toLowerCase().includes(ql)) || (nick(s) + ' ' + s.title + ' ' + s.first + ' ' + s.last).toLowerCase().includes(ql)));
  const hitList = Array.isArray(hits) ? hits : [];
  useLayoutEffect(() => { const el = listEl.current && listEl.current.querySelector('.pj-s.on, .pj-hit.on'); el && el.scrollIntoView({ block: 'nearest' }); }, [sel]);

  // search inside messages (all projects), 250 ms after typing stops
  const qRef = useRef('');
  useEffect(() => {
    const qq = q.trim(); qRef.current = qq; setPreview(null);
    if (qq.length < 2){ setHits(null); setHitMore(null); return; }
    setHits('load');
    const tm = setTimeout(async () => {
      try {
        const j = await (await fetch('/search?q=' + encodeURIComponent(qq), { cache: 'no-store' })).json();
        if (qRef.current !== qq) return;
        setHits(j.items || []); setHitMore(j.more ? { next: j.next } : null);
      } catch (e) { if (qRef.current === qq){ setHits([]); setHitMore(null); } }
    }, 250);
    return () => clearTimeout(tm);
  }, [q]);
  async function moreHits(){
    const qq = qRef.current; if (!hitMore) return;
    try {
      const j = await (await fetch('/search?q=' + encodeURIComponent(qq) + '&from=' + hitMore.next, { cache: 'no-store' })).json();
      if (qRef.current !== qq) return;
      setHits(h => (Array.isArray(h) ? h : []).concat(j.items || [])); setHitMore(j.more ? { next: j.next } : null);
    } catch (e) {}
  }
  // open a hit: in the viewer -> jump to it; otherwise a read-only preview with Resume
  async function openHit(h){
    if (sessions.some(x => x.sid === h.sid)){
      close(); switchTo(h.sid);
      const ok = window.jumpToTs ? await jumpToTs(h.sid, h.ts) : false;
      if (!ok && window.TabActions) TabActions.toast('Message is in this session');
      return;
    }
    setPreview({ hit: h, items: null });
    const items = await getJSON('/search-context?slug=' + encodeURIComponent(h.slug) + '&sid=' + h.sid + '&uuid=' + encodeURIComponent(h.uuid));
    setPreview(p => p && p.hit === h ? { hit: h, items: items || [] } : p);
  }

  async function launch(s, cwdFor){
    if ((!proj && !cwdFor) || busy) return;
    if (!s){ const cwd = cwdFor || proj.cwd; close(); if (window.TabActions) setTimeout(() => TabActions.newIn(cwd), 0); return; }   // new: background, no terminal
    setBusy(s ? s.sid : 'new'); setMsg(null);
    try {
      const r = await fetch('/launch', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Viewer-Token': (await getToken()) || '' },
        body: JSON.stringify({ cwd: cwdFor || proj.cwd, sid: s.sid, bg: true }) });   // bg: no terminal; the viewer shows it
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok){
        setMsg({ ok: true, text: j.how === 'open' ? 'Already open — showing it here.' : 'Resumed in the background.' });
        if (j.how !== 'open' && window.playSound) window.playSound('sent');
        // show the resumed session here as soon as the watcher lists it
        if (s && s.sid){ let n = 0; const go = () => { if (sessions.some(x => x.sid === s.sid)) switchTo(s.sid); else if (++n < 30) setTimeout(go, 500); }; go(); }
        setTimeout(close, 900);
      } else { if (j.error === 'bad token') token = null; setMsg({ text: LAUNCH_ERR[j.error] || ('Could not open: ' + (j.error || r.status)) }); }
    } catch (e) { setMsg({ text: 'Could not reach the viewer server.' }); }
    setBusy('');
  }
  const view = s => { switchTo(s.sid); close(); };
  const inViewer = s => sessions.some(x => x.sid === s.sid);

  function onKey(e){
    e.stopPropagation();
    if (/^(INPUT)$/.test(e.target.tagName) && e.target.classList.contains('pj-rn')) return;   // inline rename field
    if (e.key === 'Escape'){ e.preventDefault(); if (preview) setPreview(null); else close(); return; }
    const total = shown.length + hitList.length;            // sessions first, then message hits
    if (e.key === 'ArrowDown'){ e.preventDefault(); setSel(i => Math.min(i + 1, total - 1)); }
    else if (e.key === 'ArrowUp'){ e.preventDefault(); setSel(i => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && !e.isComposing){ e.preventDefault(); if (e.metaKey || e.ctrlKey) launch(null); else if (shown[sel]) launch(shown[sel]); else if (hitList[sel - shown.length]) openHit(hitList[sel - shown.length]); }
    else if ((e.key === 'PageDown' || e.key === 'PageUp') && projects){
      e.preventDefault(); const i = shownProjects.findIndex(p => p.slug === slug), n = shownProjects[i + (e.key === 'PageDown' ? 1 : -1)]; if (n) setSlug(n.slug);
    }
  }

  const dir = lang === 'en' ? 'ltr' : 'rtl';
  return html`<div class="pj-back" onMouseDown=${e => { if (e.target === e.currentTarget) close(); }}>
    <div class=${'pj-modal pane-' + pane} role="dialog" aria-modal="true" aria-label=${t('Projects & sessions')} dir=${dir} onKeyDown=${onKey}>
      <div class="pj-head">
        <span class="pj-sicon"><${Icon} d=${I.search} size=${16}/></span>
        <input ref=${inp} class="pj-q" dir=${q ? 'auto' : dir} value=${q} placeholder=${t('Search projects and sessions…')} aria-label=${t('Search projects and sessions…')}
          onInput=${e => { setQ(e.target.value); setSel(0); }}/>
        <button class=${'pj-chip' + (liveOnly ? ' on' : '')} aria-pressed=${String(liveOnly)} onClick=${() => { setLiveOnly(v => !v); setSel(0); }}>
          <i class="pj-dot live"></i>${t('Running now')}</button>
        <button class="pj-x" aria-label=${t('Close')} onClick=${close}><${Icon} d=${I.x} size=${16}/></button>
      </div>
      <div class="pj-body" dir="ltr">
        <nav class="pj-projects" aria-label=${t('Projects')} dir="ltr">
          <div class="pj-h"><span dir=${dir}>${t('Recent projects')}</span></div>
          ${projects === null ? [1, 2, 3, 4, 5].map(() => html`<div class="pj-p sk-row"><span class="sk sk-line" style="width:70%"></span><span class="sk sk-line" style="width:45%"></span></div>`)
            : !shownProjects.length ? html`<div class="pj-empty" dir=${dir}>${t('No projects found')}</div>`
            : shownProjects.map(p => html`<button class=${'pj-p' + (p.slug === slug ? ' on' : '')} aria-current=${p.slug === slug ? 'true' : null}
                onClick=${() => { setSlug(p.slug); setPane('sessions'); }} title=${p.cwd}>
              <span class="pj-pn">${p.name}</span>
              <span class="pj-pa" dir=${dir}>${ago(p.mtime)}</span>
              <span class="pj-pt">${shortPath(p.cwd)}</span>
              <span class="pj-pm">
                <span class="pj-pc" dir=${dir}>${tn(nSessions(p.count))}</span>
                ${p.live ? html`<span class="pj-live" dir=${dir}><i class="pj-dot live"></i>${tn(p.live + ' running')}</span>` : null}
              </span>
            </button>`)}
        </nav>
        <section class="pj-sessions" dir=${dir}>
          ${proj && html`<div class="pj-top">
            <button class="pj-backbtn" aria-label=${t('Projects')} onClick=${() => setPane('projects')}><${Icon} d=${I.back} size=${16}/></button>
            <div class="pj-title">
              <b><bdi dir="ltr">${proj.name}</bdi></b>
              <small class="pj-meta">
                <bdi class="pj-path" dir="ltr">${shortPath(proj.cwd)}</bdi>
                <span class="pj-sep">·</span><span>${tn(nSessions(proj.count))}</span>
                ${proj.live ? html`<span class="pj-sep">·</span><span class="pj-live"><i class="pj-dot live"></i>${tn(proj.live + ' running')}</span>` : null}
              </small>
            </div>
            ${(nArch || showArch) ? html`<button class=${'pj-chip pj-arch' + (showArch ? ' on' : '')} aria-pressed=${String(showArch)}
                onClick=${() => { setShowArch(v => !v); setSel(0); }}><${Icon} d=${I.box} size=${14}/>${t('Archived')} <bdi>(${nArch})</bdi></button>` : null}
            <button class="pj-new" disabled=${!!busy || !proj.exists} onClick=${() => launch(null)} data-tip=${t('Start Claude in this folder (⌘Enter)')}>
              <${Icon} d=${I.plus} size=${15} sw=${2.4}/>${t('New session')}</button>
          </div>`}
          ${msg && html`<div class=${'pj-msg' + (msg.ok ? ' ok' : '')} role="status">${t(msg.text)}</div>`}
          <div class="pj-list" ref=${listEl} role="listbox" aria-label=${t('Sessions')}>
            ${list === null ? [1, 2, 3, 4].map(() => html`<div class="pj-s sk-row"><span class="sk sk-line" style="width:55%"></span><span class="sk sk-line" style="width:85%"></span></div>`)
              : !shown.length ? (hits !== null ? null : html`<div class="pj-empty">${t(ql || liveOnly || showArch ? 'No matching sessions' : 'No sessions yet. Start one!')}</div>`)
              : shown.map((s, i) => { const st = STATE[s.state], live = s.state !== 'idle';
                return html`<div class=${'pj-s' + (i === sel ? ' on' : '') + (s.sid === current ? ' cur' : '')} role="option" aria-selected=${String(i === sel)}
                    onMouseEnter=${() => setSel(i)} onDblClick=${() => launch(s)}>
                  <i class=${'pj-sd ' + (st ? st[1] : 'st-idle')} title=${st ? t(st[0]) : null}></i>
                  <div class="pj-s1">
                    ${sm && sm.pinned(s.sid) ? html`<span class="pj-pin" title=${t('Pinned')}><${Icon} d=${I.pin} size=${12}/></span>` : null}
                    ${renaming === s.sid
                      ? html`<input class="pj-rn" dir="auto" maxLength="80" aria-label=${t('Rename tab')} value=${nick(s) || s.title || s.first || ''}
                          ref=${el => el && !el._f && (el._f = 1, el.focus(), el.select())}
                          onKeyDown=${e => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing){ sm.set('names', s.sid, e.target.value.trim() === (s.title || s.first) ? '' : e.target.value); setRenaming(''); } else if (e.key === 'Escape'){ e.preventDefault(); setRenaming(''); } }}
                          onBlur=${e => { if (renaming === s.sid){ sm.set('names', s.sid, e.target.value.trim() === (s.title || s.first) ? '' : e.target.value); setRenaming(''); } }}/>`
                      : html`<span class="pj-st-t" dir="auto" title=${nick(s) ? (s.title || s.first) : null}>${nick(s) || (s.title ? s.title : s.first ? sl(s.first) : t('Untitled session'))}</span>`}
                    ${sm && sm.hidden(s.sid) && !isArch(s) ? html`<span class="pj-st st-hid">${t('Hidden')}</span>` : null}
                    ${isArch(s) ? html`<span class="pj-st st-hid">${t('Archived')}</span>` : null}
                    ${s.sid === current ? html`<span class="pj-st st-cur">${t('Viewing')}</span>` : null}
                    ${st ? html`<span class=${'pj-st ' + st[1]}>${t(st[0])}</span>` : null}
                    <span class="pj-sa">${ago(s.mtime)}</span>
                  </div>
                  ${nick(s) && s.title ? html`<div class="pj-s2 pj-orig" dir="auto">${s.title}</div>`
                    : (s.title && s.first) ? html`<div class="pj-s2" dir="auto">${sl(s.last && s.last !== s.first ? s.last : s.first)}</div>` : null}
                  <div class="pj-acts">
                    ${inViewer(s) ? html`<button class="pj-a" onClick=${() => view(s)}><${Icon} d=${I.eye} size=${14}/>${t('View')}</button>` : null}
                    <button class=${'pj-a pri'} disabled=${!!busy} onClick=${() => launch(s)}>
                      <${Icon} d=${live ? I.term : I.play} size=${14}/>${busy === s.sid ? t('Opening…') : t(live ? 'Go to terminal' : 'Resume')}</button>
                    ${sm ? html`<span class="pj-acts2">
                      <button class="pj-a ico" title=${t('Rename…')} aria-label=${t('Rename…')} onClick=${() => setRenaming(s.sid)}><${Icon} d=${I.pen} size=${14}/></button>
                      <button class=${'pj-a ico' + (sm.pinned(s.sid) ? ' on' : '')} title=${t(sm.pinned(s.sid) ? 'Unpin' : 'Pin')} aria-label=${t(sm.pinned(s.sid) ? 'Unpin' : 'Pin')}
                        aria-pressed=${String(sm.pinned(s.sid))} onClick=${() => sm.toggle('pins', s.sid)}><${Icon} d=${I.pin} size=${14}/></button>
                      ${sm.hidden(s.sid) && !isArch(s) ? html`<button class="pj-a" onClick=${() => sm.set('hidden', s.sid, null)}><${Icon} d=${I.show} size=${14}/>${t('Unhide')}</button>` : null}
                      <button class="pj-a ico" title=${t(isArch(s) ? 'Unarchive' : 'Archive')} aria-label=${t(isArch(s) ? 'Unarchive' : 'Archive')}
                        onClick=${() => window.TabActions ? TabActions.archive(s.sid, !isArch(s)) : sm.toggle('archived', s.sid)}><${Icon} d=${I.box} size=${14}/></button>
                      ${!live && window.TabActions ? html`<button class="pj-a ico danger" title=${t('Delete…')} aria-label=${t('Delete…')}
                        onClick=${() => TabActions.askDelete({ sid: s.sid, title: nick(s) || s.title || s.first, cwd: proj && proj.cwd, mtime: s.mtime }, ok => ok && loadSessions(slug))}><${Icon} d=${I.trash} size=${14}/></button>` : null}
                    </span>` : null}
                  </div>
                </div>`; })}
            ${list && proj && shown.length > 0 && shown.length <= 3 && !ql && !liveOnly ? html`<div class="pj-hint">
                <span class="pj-hint-i"><${Icon} d=${I.plus} size=${18}/></span>
                <div><b>${t('Need a fresh start?')}</b><span>${t('Start a new Claude session in this folder.')}</span></div>
                <button class="pj-a" disabled=${!!busy || !proj.exists} onClick=${() => launch(null)}>${t('New session')}<kbd>⌘↵</kbd></button>
              </div>` : null}
            ${hits !== null ? html`<div class="pj-hits" aria-label=${t('Messages')}>
              <div class="pj-h pj-hh"><span>${t('Messages')}</span>${Array.isArray(hits) ? html`<bdi class="pj-hn">${hits.length}${hitMore ? '+' : ''}</bdi>` : null}<span class="pj-hs">${t('All projects')}</span></div>
              ${hits === 'load' ? [1, 2, 3].map(() => html`<div class="pj-hit sk-row"><span class="sk sk-line" style="width:40%"></span><span class="sk sk-line" style="width:90%"></span></div>`)
                : !hits.length ? html`<div class="pj-empty">${t('No messages found')}</div>`
                : hits.map((h, k) => { const i = shown.length + k, me = h.role === 'you';
                  return html`<div class=${'pj-hit' + (i === sel ? ' on' : '')} role="option" aria-selected=${String(i === sel)} tabindex="-1"
                      onMouseEnter=${() => setSel(i)} onClick=${() => openHit(h)}>
                    <div class="pj-h1">
                      <span class=${'pj-who ' + (me ? 'you' : 'cl')}>${t(me ? 'You' : 'Claude')}</span>
                      <bdi class="pj-hp" dir="ltr">${h.project}</bdi><span class="pj-sep">·</span>
                      <span class="pj-ht" dir="auto">${(sm && sm.name(h.sid)) || h.title || t('Untitled session')}</span>
                      ${sessions.some(x => x.sid === h.sid) ? html`<span class="pj-st st-cur">${t('In viewer')}</span>` : null}
                      <span class="pj-sa">${tsAgo(h.ts)}</span>
                    </div>
                    <div class="pj-snip" dir="auto">${sl(h.snippet, qRef.current)}</div>
                  </div>`; })}
              ${hitMore && Array.isArray(hits) ? html`<button class="pj-a pj-moreh" onClick=${moreHits}>${t('Search older sessions')}</button>` : null}
            </div>` : null}
          </div>
          ${preview && html`<div class="pj-prev" role="dialog" aria-label=${t('Message preview')}>
            <div class="pj-prev-h">
              <button class="pj-backbtn" style="display:grid" aria-label=${t('Back')} onClick=${() => setPreview(null)}><${Icon} d=${I.back} size=${16}/></button>
              <div class="pj-title"><b dir="auto">${preview.hit.title || t('Untitled session')}</b><small class="pj-meta"><bdi dir="ltr">${preview.hit.project}</bdi><span class="pj-sep">·</span>${tsAgo(preview.hit.ts)}</small></div>
              <button class="pj-a pri" disabled=${!!busy} onClick=${() => launch({ sid: preview.hit.sid }, preview.hit.cwd)}><${Icon} d=${I.play} size=${14}/>${busy === preview.hit.sid ? t('Opening…') : t('Resume')}</button>
            </div>
            <div class="pj-prev-b">
              ${preview.items === null ? [1, 2, 3].map(() => html`<div class="sk-row"><span class="sk sk-line" style="width:30%"></span><span class="sk sk-line" style="width:90%"></span></div>`)
                : preview.items.map(m => html`<div class=${'pj-pm-m ' + (m.role === 'you' ? 'you' : 'cl') + (m.hit ? ' hit' : '')} ref=${el => el && m.hit && !el._s && (el._s = 1, setTimeout(() => el.scrollIntoView({ block: 'center' }), 30))}>
                    <div class="pj-h1"><span class=${'pj-who ' + (m.role === 'you' ? 'you' : 'cl')}>${t(m.role === 'you' ? 'You' : 'Claude')}</span><span class="pj-sa">${tsAgo(m.ts)}</span></div>
                    <div class="pj-pm-t" dir="auto">${m.hit ? hl(m.text, qRef.current) : m.text}</div>
                  </div>`)}
            </div>
          </div>`}
          <div class="pj-foot">${KEYS.map(([k, w]) => html`<span><kbd>${k}</kbd>${t(w)}</span>`)}</div>
        </section>
      </div>
    </div>
  </div>`;
}
