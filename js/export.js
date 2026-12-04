// claude-perfect-ui · export a session (Markdown / standalone HTML), jump to a message, find bar (plain script)
// Built from the parsed transcript the viewer already has (cache[key].blocks); other tabs are
// fetched from sessions/<key>.md. Claude's own files are never touched.
const Exporter = (() => {
  const T = s => (typeof tr === 'function' ? tr(s) : s);
  async function blocksOf(key){
    if (cache[key] && cache[key].blocks && cache[key].raw !== null) return cache[key].blocks;
    const md = await fetchText('sessions/' + key + '.md');
    return md === null ? null : buildBlocks(parseEvents(md));
  }
  function infoOf(key){
    const sid = key.split('.agent-')[0], aid = key.split('.agent-')[1];
    const s = sessions.find(x => x.sid === sid) || {};
    const nick = window.SessMeta ? SessMeta.name(sid) : '';
    let title = nick || s.title || s.label || sid.slice(0, 8);
    if (aid){ const r = (agents[sid] || []).find(x => x.aid === aid); title = (r && r.desc) || ('agent ' + aid.slice(0, 8)); }
    const project = (s.cwd || '').split('/').filter(Boolean).pop() || s.label || 'session';
    return { sid, aid, title, project, cwd: s.cwd || '' };
  }
  // keep every letter (Persian too, never transliterated); spaces -> '-'; drop characters files can't hold
  const slug = s => String(s || '').normalize('NFC').replace(/[\/\\:*?"<>|#%{}^~\[\]`'’‘“”،؛!?.,;()=+&$@]+/g, ' ')
    .trim().replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'session';
  const day = ts => { const d = ts ? new Date(ts) : new Date(); return isNaN(d) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10); };
  const clock = ts => { const d = new Date(ts); return isNaN(d) ? '' : d.toISOString().slice(0, 16).replace('T', ' '); };

  // blocks -> list of { who, ts, md, tools:[...] } (system notes only when showSys is on)
  function items(blocks){
    const out = [];
    for (const b of blocks){
      if (b.type === 'prompt'){
        const body = /<pasted_content\b/i.test(b.ev.body) ? splitPastes(b.ev.body).map(p => p.paste ? '> ' + p.text.replace(/\n/g, '\n> ') : p.text).join('\n\n') : b.ev.body;
        out.push({ who: 'You', ts: b.ev.ts, md: cleanTags(convertImageMarkers(body)) });
      } else if (b.type === 'resp'){
        const it = { who: 'Claude', ts: b.items[0].ts, parts: [] };
        for (const e of b.items){
          if (e.role === 'assistant') it.parts.push({ md: cleanTags(e.body) });
          else if (e.role === 'tool'){ const ti = toolInfo(e.a.name || 'tool'); it.parts.push({ tool: ti.label + (ti.sub ? ' ' + ti.sub : ''), title: e.a.title || '' }); }
          else if (e.role === 'result' && e.a.ans) it.parts.push({ tool: 'Answer', title: e.body.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 200) });
        }
        out.push(it);
      } else if (b.type === 'agentmsg' || b.type === 'task'){
        out.push({ who: 'note', ts: b.ev.ts, note: (b.type === 'task' ? 'Task: ' : 'Agent: ') + firstLine(b.type === 'agentmsg' ? parseAgentMsg(b.ev.body).text : (b.ev.body.match(/<summary>([\s\S]*?)<\/summary>/) || [, 'background task'])[1]) });
      } else if (typeof showSys === 'undefined' || showSys){
        out.push({ who: 'note', ts: b.ev.ts, note: (b.type === 'skill' ? 'Skill loaded' : b.type === 'compact' ? 'Context compacted' : 'System') + ': ' + firstLine(cleanTags(b.ev.body)) });
      }
    }
    return out;
  }

  function toMarkdown(info, list){
    let s = '# ' + info.title + '\n\n' + [info.project, info.cwd, day(list[0] && list[0].ts), info.sid].filter(Boolean).map(x => '`' + x + '`').join(' · ') + '\n';
    for (const it of list){
      if (it.who === 'note'){ s += '\n> _' + it.note + '_\n'; continue; }
      s += '\n---\n\n## ' + it.who + (it.ts ? ' · ' + clock(it.ts) : '') + '\n\n';
      if (it.md !== undefined){ s += it.md.trim() + '\n'; continue; }
      let tools = [];
      const flush = () => { if (tools.length){ s += tools.map(t => '- 🔧 **' + t.tool + '**' + (t.title ? ' — `' + t.title.replace(/`/g, "'").slice(0, 160) + '`' : '')).join('\n') + '\n\n'; tools = []; } };
      for (const p of it.parts){ if (p.tool){ tools.push(p); continue; } flush(); s += p.md.trim() + '\n\n'; }
      flush();
    }
    return s.replace(/\n{3,}/g, '\n\n');
  }

  const CSS = `:root{color-scheme:light dark;--bg:#fff;--fg:#1f2328;--dim:#59636e;--line:#d1d9e0;--you:#f1f6ff;--code:#f6f8fa;--acc:#0969da}
@media (prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#e6edf3;--dim:#8b949e;--line:#30363d;--you:#121d2f;--code:#161b22;--acc:#58a6ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.75 'Inter Variable',Inter,'Vazirmatn',system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 16px 64px}h1{font-size:24px;line-height:1.4;margin:0 0 4px}.meta{color:var(--dim);font-size:13px;direction:ltr;text-align:left;margin-bottom:24px;overflow-wrap:anywhere}
.blk{border:1px solid var(--line);border-radius:12px;padding:12px 16px;margin:16px 0}.blk.you{background:var(--you)}.head{font-size:12.5px;color:var(--dim);font-weight:600;margin-bottom:4px;direction:ltr;text-align:left}
.tool{font-size:13px;color:var(--dim);margin:4px 0;direction:ltr;text-align:left;overflow-wrap:anywhere}.tool b{color:var(--fg)}.note{font-size:13px;color:var(--dim);font-style:italic;margin:8px 4px}
pre{direction:ltr;text-align:left;background:var(--code);border:1px solid var(--line);border-radius:8px;padding:12px;overflow:auto;font:13px/1.5 'JetBrains Mono',ui-monospace,Menlo,monospace}
code{font-family:'JetBrains Mono',ui-monospace,Menlo,monospace;font-size:.88em;direction:ltr;unicode-bidi:isolate}:not(pre)>code{background:var(--code);padding:1px 5px;border-radius:5px}
blockquote{margin:8px 0;padding:0 12px;border-inline-start:3px solid var(--line);color:var(--dim)}table{border-collapse:collapse}td,th{border:1px solid var(--line);padding:4px 8px}a{color:var(--acc)}img{max-width:100%}
[dir=rtl]{text-align:right}[dir=ltr]{text-align:left}`;
  // markdown -> html with a direction on every block (Persian RTL, English LTR, code always LTR)
  function mdHtml(md){
    const d = document.createElement('div'); d.innerHTML = mdToHtml(md);
    applyDirs(d);
    d.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th').forEach(x => { if (!x.getAttribute('dir')) x.setAttribute('dir', 'auto'); });
    d.querySelectorAll('pre').forEach(p => p.setAttribute('dir', 'ltr'));
    return '<div class="md" dir="' + (d.getAttribute('dir') || 'auto') + '">' + d.innerHTML + '</div>';
  }
  function toHtml(info, list){
    const rtl = typeof lang !== 'undefined' && lang !== 'en';
    let b = '<h1 dir="auto">' + esc(info.title) + '</h1><div class="meta">' + [info.project, info.cwd, day(list[0] && list[0].ts), info.sid].filter(Boolean).map(esc).join(' · ') + '</div>';
    for (const it of list){
      if (it.who === 'note'){ b += '<div class="note" dir="auto">' + esc(it.note) + '</div>'; continue; }
      b += '<section class="blk ' + (it.who === 'You' ? 'you' : 'claude') + '"><div class="head">' + esc(it.who) + (it.ts ? ' · ' + esc(clock(it.ts)) : '') + '</div>';
      if (it.md !== undefined) b += mdHtml(it.md);
      else for (const p of it.parts) b += p.tool ? '<div class="tool">🔧 <b>' + esc(p.tool) + '</b>' + (p.title ? ' — <code>' + esc(p.title.slice(0, 200)) + '</code>' : '') + '</div>' : mdHtml(p.md);
      b += '</section>';
    }
    return '<!DOCTYPE html>\n<html lang="' + (rtl ? lang : 'en') + '" dir="' + (rtl ? 'rtl' : 'ltr') + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<title>' + esc(info.title) + '</title>'
      + '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource-variable/inter@5.1.0/index.css">'
      + '<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/rastikerdar/vazirmatn@v33.003/Vazirmatn-Variable-font-face.css">'
      + '<style>' + CSS + '</style></head><body><main>' + b + '</main></body></html>\n';
  }

  const inApp = /(ClaudePerfectUI|ClaudeView)\//.test(navigator.userAgent);   // Mac app: WKWebView has no download handler
  function save(name, text, type){
    const blob = new Blob([text], { type: type + ';charset=utf-8' }), url = URL.createObjectURL(blob);
    if (inApp){
      if (type === 'text/html') window.open(url, '_blank');           // opens in a new app window (blob: is allowed there)
      else { navigator.clipboard && navigator.clipboard.writeText(text); }
      return inApp;
    }
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return false;
  }
  const note = m => (window.TabActions ? TabActions.toast(m) : (typeof flash === 'function' && flash(T(m))));
  async function run(key, fmt){
    const blocks = await blocksOf(key);
    if (!blocks || !blocks.length){ note('Nothing to export yet'); return; }
    const info = infoOf(key), list = items(blocks);
    const name = slug(info.project) + '-' + slug(info.title) + '-' + day(list[0] && list[0].ts) + '.' + fmt;
    const app = fmt === 'md' ? save(name, toMarkdown(info, list), 'text/markdown') : save(name, toHtml(info, list), 'text/html');
    note(app ? (fmt === 'md' ? 'Markdown copied to the clipboard' : 'Opened in a new window — use ⌘S or Print to save') : 'Exported: ' + name);
  }
  // small menu under a button (agent view bar)
  function menu(key, x, y){
    if (typeof TabMeta === 'undefined') return run(key, 'md');
    const old = document.querySelector('.tmenu'); if (old) old.remove();
    const m = document.createElement('div'); m.className = 'tmenu'; m.setAttribute('role', 'menu'); m.setAttribute('data-ui', '');
    m.dir = (typeof lang !== 'undefined' && lang !== 'en') ? 'rtl' : 'ltr';
    const close = () => { m.remove(); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', k, true); };
    const out = e => { if (!m.contains(e.target)) close(); };
    const k = e => { if (e.key === 'Escape'){ e.stopPropagation(); close(); } };
    [['Export as Markdown', 'md'], ['Export as HTML', 'html']].forEach(([l, f]) => {
      const b = document.createElement('button'); b.className = 'tm-i'; b.setAttribute('role', 'menuitem'); b.textContent = T(l); b.onclick = () => { close(); run(key, f); }; m.appendChild(b); });
    document.body.appendChild(m);
    m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px'; m.style.top = y + 'px';
    setTimeout(() => { document.addEventListener('mousedown', out, true); document.addEventListener('keydown', k, true); }, 0);
    m.querySelector('button').focus();
  }
  return { run, menu, toMarkdown, toHtml, items, slug, inApp };
})();
window.Exporter = Exporter;

// ---------- jump to a message (search hits): by event timestamp ----------
// Waits until the session's blocks are loaded, makes sure the block is inside the render
// window, scrolls to it and flashes it. Returns false if the message is not found.
async function jumpToTs(sid, ts){
  for (let i = 0; i < 40 && !(view === sid && cache[sid] && cache[sid].raw !== null); i++) await new Promise(r => setTimeout(r, 100));
  const c = cache[sid]; if (!c || !ts) return false;
  const want = Date.parse(ts); let best = -1, bestD = Infinity;
  c.blocks.forEach((b, i) => {
    const evs = b.type === 'resp' ? b.items : [b.ev];
    for (const e of evs){ const d = Math.abs(Date.parse(e.ts) - want); if (d < bestD){ bestD = d; best = i; } }
  });
  if (best < 0 || bestD > 120000) return false;
  autoScroll = false; if (typeof paintLock === 'function') paintLock();
  if (c.blocks.length - best > c.shown){ c.shown = c.blocks.length - best; renderWindow(sid, 'keep'); }
  const el = turnsEl.querySelector('[data-bi="' + best + '"]'); if (!el) return false;
  userTs = Date.now();
  el.scrollIntoView({ block: 'center' });
  el.classList.remove('hitflash'); void el.offsetWidth; el.classList.add('hitflash');
  return true;
}

// ---------- ⌘F / Ctrl+F: find inside the open session ----------
const FindBar = (() => {
  let bar = null, hits = [], at = -1;
  const T = s => (typeof tr === 'function' ? tr(s) : s);
  const HL = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
  function clear(){ if (HL){ CSS.highlights.delete('vfind'); CSS.highlights.delete('vfind-cur'); } hits = []; at = -1; }
  function search(q){
    clear(); if (!q || q.length < 1) return count();
    const ql = q.toLowerCase(), root = document.getElementById('turns');
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())){
      const s = n.nodeValue.toLowerCase(); let i = s.indexOf(ql);
      while (i >= 0 && hits.length < 2000){ const r = new Range(); r.setStart(n, i); r.setEnd(n, i + q.length); hits.push(r); i = s.indexOf(ql, i + q.length); }
    }
    if (HL && hits.length) CSS.highlights.set('vfind', new Highlight(...hits));
    if (hits.length) go(hits.length - 1); else count();      // newest match first
  }
  function go(i){
    if (!hits.length) return;
    at = (i + hits.length) % hits.length;
    const r = hits[at], el = r.startContainer.parentElement;
    const det = el && el.closest('details'); if (det && !det.open) det.open = true;
    const box = r.getBoundingClientRect(), sc = scroller.getBoundingClientRect();
    autoScroll = false; userTs = Date.now();
    scroller.scrollTop += box.top - sc.top - sc.height / 2;
    if (HL) CSS.highlights.set('vfind-cur', new Highlight(r));
    count();
  }
  function count(){ if (bar) bar.querySelector('.fb-n').textContent = hits.length ? (at + 1) + '/' + hits.length : (bar.querySelector('input').value ? T('No matches') : ''); }
  function open(){
    if (!bar){
      bar = document.createElement('div'); bar.className = 'findbar'; bar.setAttribute('data-ui', ''); bar.setAttribute('role', 'search');
      bar.innerHTML = '<input dir="auto" type="search"><span class="fb-n" aria-live="polite"></span>'
        + '<button class="fb-b" data-d="-1" aria-label="">↑</button><button class="fb-b" data-d="1" aria-label="">↓</button><button class="fb-b fb-x" aria-label="">✕</button>';
      document.body.appendChild(bar);
      const inp = bar.querySelector('input'); let t = 0;
      inp.oninput = () => { clearTimeout(t); t = setTimeout(() => search(inp.value), 150); };
      inp.onkeydown = e => { e.stopPropagation();
        if (e.key === 'Enter'){ e.preventDefault(); go(at + (e.shiftKey ? 1 : -1)); }
        if (e.key === 'Escape'){ e.preventDefault(); close(); } };
      bar.querySelectorAll('.fb-b[data-d]').forEach(b => b.onclick = () => go(at + +b.dataset.d));
      bar.querySelector('.fb-x').onclick = close;
    }
    const inp = bar.querySelector('input');
    inp.placeholder = T('Find in this session'); inp.setAttribute('aria-label', T('Find in this session'));
    const [up, dn, x] = bar.querySelectorAll('.fb-b'); up.setAttribute('aria-label', T('Previous match')); dn.setAttribute('aria-label', T('Next match')); x.setAttribute('aria-label', T('Close'));
    bar.dir = (typeof lang !== 'undefined' && lang !== 'en') ? 'rtl' : 'ltr';
    bar.classList.add('show'); inp.focus(); inp.select();
    if (inp.value) search(inp.value);
  }
  function close(){ if (bar) bar.classList.remove('show'); clear(); }
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === 'KeyF'){
      if (typeof projOpen !== 'undefined' && projOpen) return;
      e.preventDefault(); open();
    }
  });
  return { open, close, search };
})();
