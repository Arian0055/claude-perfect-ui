// claude-perfect-ui · viewer-only session metadata: pin, custom name, close/hide, archive (plain script)
// Saved in localStorage 'faview-sessmeta':
//   { pins:{sid:true}, names:{sid:'custom'}, hidden:{sid:<session mtime when closed>}, archived:{sid:true} }
// hidden = tab closed: it comes back by itself when the session gets new activity (mtime > closedAt).
// archived = out of the tabs AND the default Projects list, until you unarchive it.
// Never touches Claude's .jsonl transcripts. A change re-draws the tabs and bumps the
// 'sessMetaV' store key so the Preact parts (Projects modal) re-render too.
const SessMeta = (() => {
  const KEY = 'faview-sessmeta';
  let st = { pins:{}, names:{}, hidden:{}, archived:{} };
  try { const j = JSON.parse(localStorage.getItem(KEY) || '{}'); for (const k of Object.keys(st)) if (j[k] && typeof j[k] === 'object') st[k] = j[k]; } catch (e) {}
  if (typeof Store !== 'undefined') Store.define('sessMetaV', 0);
  function changed(){
    try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {}
    if (typeof Store !== 'undefined') Store.set('sessMetaV', (Store.get('sessMetaV') || 0) + 1);
    if (typeof buildTabs === 'function') buildTabs();
    try { document.dispatchEvent(new CustomEvent('sessmeta')); } catch (e) {}
  }
  // set('pins', sid, true) / set('names', sid, 'My name') / set('hidden', sid, mtime) — falsy value removes it
  function set(kind, sid, val){
    if (!st[kind] || !sid) return;
    if (val) st[kind][sid] = kind === 'names' ? String(val).trim().slice(0, 80) : (kind === 'hidden' && typeof val === 'number' ? val : true);
    else delete st[kind][sid];
    changed();
  }
  // closed tabs whose session got new activity come back (called from buildTabs with the index rows)
  function sync(list){
    let n = 0;
    for (const s of list || []){ const h = st.hidden[s.sid]; if (typeof h === 'number' && s.mtime > h){ delete st.hidden[s.sid]; n++; } }
    if (n){ try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} if (typeof Store !== 'undefined') Store.set('sessMetaV', (Store.get('sessMetaV') || 0) + 1); }
  }
  return {
    get: sid => ({ pin: !!st.pins[sid], name: st.names[sid] || '', hidden: !!st.hidden[sid], archived: !!st.archived[sid] }),
    set, sync,
    pinned: sid => !!st.pins[sid],
    hidden: sid => !!st.hidden[sid],
    archived: sid => !!st.archived[sid],
    offBar: sid => !!(st.hidden[sid] || st.archived[sid]),
    name: sid => st.names[sid] || '',
    toggle: (kind, sid) => set(kind, sid, !st[kind][sid]),
    archivedCount: () => Object.keys(st.archived).length,
    forget: sid => { for (const k of Object.keys(st)) delete st[k][sid]; changed(); },
    sig: () => JSON.stringify(st),
  };
})();
window.SessMeta = SessMeta;

// ---------- tab close (with Undo) + inline rename ----------
const TabActions = (() => {
  const T = s => (typeof tr === 'function' ? tr(s) : s);
  let toastT = 0;
  // small toast with an action button ("Tab closed · Undo"); 5 s
  function toast(msg, actLabel, act){
    let el = document.getElementById('utoast');
    if (!el){ el = document.createElement('div'); el.id = 'utoast'; el.setAttribute('role', 'status'); el.setAttribute('data-ui', ''); document.body.appendChild(el); }
    el.dir = (typeof lang !== 'undefined' && lang !== 'en') ? 'rtl' : 'ltr';
    el.innerHTML = ''; const sp = document.createElement('span'); sp.textContent = T(msg); el.appendChild(sp);
    if (act){ const b = document.createElement('button'); b.textContent = T(actLabel); b.onclick = () => { el.classList.remove('show'); act(); }; el.appendChild(b); }
    el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 5000);
  }
  // hide the tab; the session comes back when it gets new activity
  // viewing this tab? move to the nearest one first
  function leave(sid){
    if (typeof current === 'undefined' || sid !== current) return;
    const ids = [...document.querySelectorAll('#tabs .tab[data-sid]')].map(t => t.dataset.sid);
    const i = ids.indexOf(sid), next = ids[i + 1] || ids[i - 1];
    if (next && typeof switchTo === 'function') switchTo(next);
  }
  function close(sid){
    const row = (typeof sessions !== 'undefined' ? sessions : []).find(s => s.sid === sid);
    leave(sid);
    SessMeta.set('hidden', sid, row ? (row.mtime || 1) : 1);
    toast('Tab closed', 'Undo', () => { SessMeta.set('hidden', sid, null); if (typeof switchTo === 'function') switchTo(sid); });
  }
  function archive(sid, on){
    if (on) leave(sid);
    SessMeta.set('archived', sid, on);
    if (on) toast('Archived', 'Undo', () => SessMeta.set('archived', sid, false));
  }

  // ---------- delete: moves the transcript to the macOS Trash (server POST /delete-session) ----------
  let tok = null;
  async function token(){ if (!tok){ try { tok = (await (await fetch('/token', { cache:'no-store' })).json()).token; } catch (e) {} } return tok; }
  // info: { sid, title, cwd, mtime, slug? }; onDone(ok) after the dialog closes
  function askDelete(info, onDone){
    const old = document.getElementById('delDlg'); if (old) old.remove();
    const rtl = typeof lang !== 'undefined' && lang !== 'en';
    const back = document.createElement('div'); back.id = 'delDlg'; back.className = 'dl-back'; back.setAttribute('data-ui', '');
    const box = document.createElement('div'); box.className = 'dl-box'; box.dir = rtl ? 'rtl' : 'ltr';
    box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'dlT'); box.setAttribute('aria-describedby', 'dlD');
    const when = info.mtime ? new Date(info.mtime * 1000).toLocaleString(rtl ? 'en-GB' : 'en-US', { dateStyle:'medium', timeStyle:'short' }) : '';
    const proj = (info.cwd || '').split('/').filter(Boolean).pop() || info.cwd || '';
    const e = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
    box.innerHTML = '<h3 id="dlT">' + e(T('Delete this session?')) + '</h3>'
      + '<div class="dl-card"><b dir="auto">' + e(info.title || T('Untitled session')) + '</b>'
      + '<span><bdi dir="ltr">' + e(proj) + '</bdi>' + (when ? ' · <bdi dir="ltr">' + e(when) + '</bdi>' : '') + '</span></div>'
      + '<p id="dlD">' + e(T('The transcript is moved to the Trash (Trash › claude-sessions). You can put it back from there.')) + '</p>'
      + '<div class="dl-msg" role="status"></div>'
      + '<div class="dl-btns"><button class="dl-cancel">' + e(T('Cancel')) + '</button><button class="dl-go">' + e(T('Move to Trash')) + '</button></div>';
    back.appendChild(box); document.body.appendChild(back);
    const cancel = box.querySelector('.dl-cancel'), go = box.querySelector('.dl-go'), msg = box.querySelector('.dl-msg');
    const shut = ok => { back.remove(); document.removeEventListener('keydown', key, true); onDone && onDone(ok); };
    const key = ev => { if (ev.key === 'Escape'){ ev.stopPropagation(); ev.preventDefault(); shut(false); }
      if (ev.key === 'Tab'){ ev.preventDefault(); (document.activeElement === cancel ? go : cancel).focus(); } };
    document.addEventListener('keydown', key, true);
    back.addEventListener('mousedown', ev => { if (ev.target === back) shut(false); });
    cancel.onclick = () => shut(false);
    go.onclick = async () => {
      go.disabled = true; msg.textContent = '';
      try {
        const r = await fetch('/delete-session', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Viewer-Token':(await token()) || '' }, body: JSON.stringify({ sid: info.sid }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.ok){
          leave(info.sid); SessMeta.forget(info.sid); shut(true);
          toast('Moved to Trash — you can restore it from the Trash');
          return;
        }
        if (j.error === 'bad token') tok = null;
        msg.textContent = T(j.error === 'open' ? 'This session is still open in a terminal. Close it there first.' : 'Could not delete: ' + (j.error || r.status));
      } catch (err) { msg.textContent = T('Could not reach the viewer server.'); }
      go.disabled = false;
    };
    cancel.focus();
  }
  // double-click a tab title (or "Rename…" in the menu): edit in place, Enter saves, Esc cancels
  function rename(sid){
    const tab = document.querySelector('#tabs .tab[data-sid="' + CSS.escape(sid) + '"]');
    const lbl = tab && tab.querySelector('.lbl'); if (!lbl) return false;
    const inp = document.createElement('input'); inp.className = 'trn-in'; inp.dir = 'auto'; inp.maxLength = 80;
    const orig = lbl.textContent; inp.value = SessMeta.name(sid) || orig; inp.placeholder = T('Tab name'); inp.setAttribute('aria-label', T('Rename tab'));
    let done = false;
    const finish = save => { if (done) return; done = true; const v = inp.value.trim();
      inp.remove(); if (save && v === orig && !SessMeta.name(sid)) save = false;
      if (save) SessMeta.set('names', sid, v); else if (typeof buildTabs === 'function'){ document.getElementById('tabs')._sig = ''; buildTabs(); } };
    inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing){ e.preventDefault(); finish(true); } else if (e.key === 'Escape'){ e.preventDefault(); finish(false); } };
    inp.onkeyup = e => e.preventDefault();      // Space inside the field must not press the tab button
    inp.onclick = inp.ondblclick = inp.onmousedown = e => e.stopPropagation();
    inp.onblur = () => finish(true);
    lbl.replaceWith(inp); inp.focus(); inp.select();
    return true;
  }
  // open (bg) or clone a session in an iTerm tab: POST /launch {cwd, sid, bg, fork}
  const busyLaunch = new Set();
  async function launch(sid, opt){
    opt = opt || {};
    const row = (typeof sessions !== 'undefined' ? sessions : []).find(s => s.sid === sid);
    if (!row || !row.cwd || busyLaunch.has(sid + !!opt.fork)) return false;
    busyLaunch.add(sid + !!opt.fork);
    try {
      const r = await fetch('/launch', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Viewer-Token':(await token()) || '' },
        body: JSON.stringify({ cwd: row.cwd, sid, bg: !!opt.bg, fork: !!opt.fork }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error){ toast(tr('Could not open terminal') + (j.error ? ': ' + j.error : '')); return false; }
      if (j.how === 'cloned') toast(tr('Cloned — the copy opens in a new terminal tab'));
      else if (j.how === 'resumed' && opt.bg) toast(tr('Terminal opened in the background'));
      return true;
    } catch (e){ toast(tr('Could not open terminal')); return false; }
    finally { setTimeout(() => busyLaunch.delete(sid + !!opt.fork), 4000); }
  }
  // background clone: the server copies the transcript under a new id (no terminal);
  // the copy gets a "(copy)" name and opens as soon as the watcher lists it
  async function clone(sid){
    const row = (typeof sessions !== 'undefined' ? sessions : []).find(s => s.sid === sid) || {};
    try {
      const r = await fetch('/clone', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Viewer-Token':(await token()) || '' }, body: JSON.stringify({ sid }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.sid){ toast(tr('Could not clone') + (j.error ? ': ' + j.error : '')); return false; }
      const base = (SessMeta.get(sid).name || '') || row.title || row.label || '';
      if (base) SessMeta.set('names', j.sid, base + ' ' + tr('(copy)'));
      toast(tr('Cloned'));
      let n = 0; const go = () => { if ((sessions || []).some(s => s.sid === j.sid)){ if (typeof switchTo === 'function') switchTo(j.sid); } else if (++n < 30) setTimeout(go, 500); };
      go(); return true;
    } catch (e){ toast(tr('Could not clone')); return false; }
  }
  // run /compact on a session (terminal or background, same path as the prompt box)
  async function compact(sid){
    try {
      const r = await fetch('/prompt', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Viewer-Token':(await token()) || '' }, body: JSON.stringify({ sid, text:'/compact' }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok){ toast(tr('Could not compact') + (j.error ? ': ' + j.error : '')); return false; }
      toast(tr('Compacting… the summary appears when it is done')); return true;
    } catch (e){ toast(tr('Could not compact')); return false; }
  }
  // restart Claude Code in the session's terminal tab (quit + `claude --resume <sid>`):
  // settings, hooks, skills, MCP servers and CLAUDE.md load fresh, history stays
  async function reload(sid){
    try {
      const r = await fetch('/reload', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Viewer-Token':(await token()) || '' }, body: JSON.stringify({ sid }) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 409) { toast(tr('Claude is working — reload when it is done')); return false; }
      if (!r.ok || !j.ok){ toast(tr('Could not reload') + (j.error ? ': ' + j.error : '')); return false; }
      toast(tr(j.how === 'background' ? 'Already up to date — this session runs in the background, so each message starts a fresh Claude with your latest settings' : 'Reloading… the session restarts in its terminal tab'));
      return true;
    } catch (e){ toast(tr('Could not reload')); return false; }
  }
  // new session in a project folder (the + next to a group): a small box asks for the first
  // message, then the server runs it with `claude -p --session-id` — no terminal window at all
  async function startNew(cwd, text){
    try {
      const r = await fetch('/prompt', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Viewer-Token':(await token()) || '' },
        body: JSON.stringify({ new:1, cwd, text }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.sid){ if (j.error === 'bad token') tok = null; toast(tr('Could not start') + (j.error ? ': ' + j.error : '')); return false; }
      toast(tr('New session started in the background'));
      if (window.playSound) window.playSound('sent');
      let n = 0; const go = () => { if ((sessions || []).some(s => s.sid === j.sid)){ if (typeof switchTo === 'function') switchTo(j.sid); } else if (++n < 60) setTimeout(go, 500); };
      go(); return true;
    } catch (e){ toast(tr('Could not start')); return false; }
  }
  function newIn(cwd, anchor){
    document.querySelector('.nsbox')?.remove();
    if (!cwd) return;
    const box = document.createElement('div'); box.className = 'nsbox'; box.setAttribute('role', 'dialog');
    const name = cwd.split('/').filter(Boolean).pop() || cwd;
    box.innerHTML = '<div class="ns-t"></div><textarea dir="auto" rows="3"></textarea><div class="ns-f"><span class="ns-h"></span><button type="button" class="ns-go"></button></div>';
    box.querySelector('.ns-t').textContent = tr('New session in') + ' ' + name;
    box.querySelector('.ns-h').textContent = tr('Runs in the background — no terminal');
    const ta = box.querySelector('textarea'), go = box.querySelector('.ns-go');
    ta.placeholder = tr('First message…'); go.textContent = tr('Start');
    const close = () => { box.remove(); document.removeEventListener('mousedown', out, true); };
    const out = e => { if (!box.contains(e.target)) close(); };
    const send = async () => { const t = ta.value.trim(); if (!t || go.disabled) return; go.disabled = true; go.textContent = tr('Starting…'); if (await startNew(cwd, t)) close(); else { go.disabled = false; go.textContent = tr('Start'); } };
    go.onclick = send;
    ta.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape'){ e.preventDefault(); close(); }
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); send(); }
    });
    document.body.appendChild(box);
    const r = anchor ? anchor.getBoundingClientRect() : { left: innerWidth / 2 - 160, bottom: 120 };
    box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px';
    box.style.top = Math.min(r.bottom + 6, innerHeight - box.offsetHeight - 8) + 'px';
    setTimeout(() => document.addEventListener('mousedown', out, true), 0);
    ta.focus();
  }
  // Add session: choose a folder (macOS folder dialog; elsewhere type the path), then the same
  // first-message box as the + next to a project
  async function addSession(anchor){
    let path = '';
    try {
      const r = await fetch('/pick-folder', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Viewer-Token':(await token()) || '' }, body:'{}' });
      const d = await r.json().catch(() => ({}));
      if (d.cancel) return;
      if (d.path) path = d.path;
      else if (r.status !== 501){ toast(tr('Could not open the folder picker')); return; }
    } catch (e) {}
    if (!path) path = (prompt(tr('Folder for the new session (full path):')) || '').trim();
    if (path) newIn(path.replace(/\/+$/, '') || '/', anchor);
  }
  return { close, rename, toast, archive, askDelete, leave, launch, clone, compact, reload, newIn, addSession };
})();
window.TabActions = TabActions;
