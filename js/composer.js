// claude-rtl-viewer · prompt box: type here, it is typed into the live Claude Code session (iTerm2)
// Plain script (no build). Uses globals: current, autoScroll, paintLock, scroller, flash, tr.
let viewerToken = null;
async function getToken(){
  if (viewerToken) return viewerToken;
  try { const r = await fetch('/token', {cache:'no-store'}); viewerToken = (await r.json()).token; } catch(e){}
  return viewerToken;
}
const DRAFT_KEY = sid => 'faview-draft:' + sid;
function draftGet(sid){ try{ return localStorage.getItem(DRAFT_KEY(sid)) || ''; }catch(e){ return ''; } }
function draftSet(sid, v){ try{ v ? localStorage.setItem(DRAFT_KEY(sid), v) : localStorage.removeItem(DRAFT_KEY(sid)); }catch(e){} }

const SEND_ERR = {
  no_terminal: 'This session is not open in a terminal any more.',
  not_iterm: 'Sending works only for sessions running in iTerm2.',
  'bad token': 'The viewer server restarted. Reload the page (⌘R).',
};

function initComposer(){
  const box = document.getElementById('composer'), ta = document.getElementById('cmpText'),
        btn = document.getElementById('cmpSend'), st = document.getElementById('cmpStatus');
  let sid = null, busy = false;

  const fit = () => { if (box.hidden) return; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, window.innerHeight * 0.4) + 'px'; };
  const paint = () => { btn.disabled = busy || !ta.value.trim() || !sid; box.classList.toggle('busy', busy); };
  let stT = 0;
  const HINT = 'Enter to send · Shift+Enter new line';
  const status = (msg, kind) => {
    clearTimeout(stT); st.textContent = tr(msg); st.className = 'cmp-st' + (kind ? ' ' + kind : '');
    if (kind === 'ok') stT = setTimeout(() => { st.classList.add('fade'); stT = setTimeout(() => status(HINT), 400); }, 2500);
  };

  // follow the session being viewed (drafts are kept per session)
  setInterval(() => {
    if (sid === current) return;
    if (sid) draftSet(sid, ta.value);
    sid = current; box.hidden = !sid;                    // show first: a hidden textarea measures 0 high
    ta.value = sid ? draftGet(sid) : ''; fit(); paint();
    status(HINT);
    document.documentElement.style.setProperty('--cmp-h', box.hidden ? '0px' : box.offsetHeight + 'px');
  }, 300);
  new ResizeObserver(() => document.documentElement.style.setProperty('--cmp-h', box.hidden ? '0px' : box.offsetHeight + 'px')).observe(box);

  ta.addEventListener('input', () => { fit(); paint(); if (sid) draftSet(sid, ta.value); });
  ta.addEventListener('keydown', e => {
    e.stopPropagation();                                   // keep J/K/T shortcuts away from typing
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); send(); }
    if (e.key === 'Escape') ta.blur();
  });

  async function send(){
    const text = ta.value.trim(); if (!text || !sid || busy) return;
    busy = true; paint(); status('Sending…');
    try {
      const token = await getToken();
      const r = await fetch('/prompt', { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Viewer-Token': token || '' },
        body: JSON.stringify({ sid, text }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok){
        ta.value = ''; draftSet(sid, ''); fit(); status('Sent ✓', 'ok');
        autoScroll = true; paintLock(); scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
      } else {
        if (j.error === 'bad token') viewerToken = null;
        status(SEND_ERR[j.error] || ('Could not send: ' + (j.error || r.status)), 'err');
      }
    } catch(e){ status('Could not reach the viewer server.', 'err'); }
    busy = false; paint();
  }
  btn.onclick = send;
  box.querySelector('.cmp-box').addEventListener('mousedown', e => { if (e.target === e.currentTarget){ e.preventDefault(); ta.focus(); } });
  getToken();
}
