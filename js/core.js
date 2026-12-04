// claude-perfect-ui · state, markdown helpers, text direction, event parser
// Plain script (no build). Files share globals and load in order from index.html.
// ================= claude-perfect-ui · event-based, multi-agent =================
let CFG = { auto_scroll:true, refresh_ms:1000, page_size:12, collapse_code:true, group_tools:4 };

// ---- state ----
// current, view, sessions and all settings live in js/store.js (window properties)
var userTs = 0;
let agents = {};           // sid -> [agent rows]
let scroller, turnsEl, olderWrap, olderBtn;
const cache = {};          // key -> { raw, blocks, shown }
const openState = new Map();   // "<key>:<id>" -> open?/code mode (survives re-render)
const PAGE = () => pageSize || CFG.page_size || 10;

if (window.marked) marked.setOptions({ langPrefix:'language-' });

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function fmtTok(n){ n=Math.round(+n||0); if(n>=1e6) return (n/1e6).toFixed(1).replace(/\.0$/,'')+'M'; if(n>=1e3) return (n/1e3).toFixed(1).replace(/\.0$/,'')+'k'; return String(n); }
function fmtDur(ms){ ms=+ms||0; const [S,M,H]=typeof durUnits==='function'?durUnits():['s','m','h'];
  const s=Math.round(ms/1000), m=Math.floor(s/60);
  const out = s<60 ? s+S : m<60 ? m+M+' '+(s%60)+S : Math.floor(m/60)+H+' '+(m%60)+M;
  return S==='s' ? out : '⁧'+out+'⁩'; }   // fa/ar words: RTL isolate, so "3 دقیقه 4 ثانیه" keeps its order in LTR boxes
// fa/ar: 24-hour clock (no AM/PM), digits stay 0-9
function fmtTime(iso){ if(!iso) return ''; const d=new Date(iso); if (isNaN(d)) return '';
  return d.toLocaleTimeString('en-US', typeof lang!=='undefined' && lang!=='en' ? {hour:'2-digit',minute:'2-digit',hourCycle:'h23'} : {hour:'2-digit',minute:'2-digit'}); }
function atBottom(){ return (scroller.scrollTop + scroller.clientHeight) >= (scroller.scrollHeight - 80); }

// ---------- markdown helpers ----------
function highlightCode(codeEl){
  if (!window.hljs) return 'text';
  const m = (codeEl.className||'').match(/language-([\w-]+)/);
  try {
    if (m && hljs.getLanguage(m[1])){ codeEl.innerHTML = hljs.highlight(codeEl.textContent,{language:m[1]}).value; codeEl.classList.add('hljs'); return m[1]; }
    if (codeEl.textContent.length > 20000) return m ? m[1] : 'text';
    const r = hljs.highlightAuto(codeEl.textContent); codeEl.innerHTML = r.value; codeEl.classList.add('hljs'); return r.language || 'text';
  } catch(e){ return m ? m[1] : 'text'; }
}
function escapeRawHtml(md){
  const parts = md.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
  return parts.map((p,i)=> i%2 ? p : p.replace(/</g,'&lt;').replace(/>/g,'&gt;')).join('');
}
// harness XML wrappers -> clean markdown (slash commands, !bash, leaked tool calls)
const HARNESS_TAG = /<\/?(?:antml:)?([a-z]+[-_][a-z0-9_-]+|command|invoke|parameter)\b/i;
// IDE / hook context the harness adds for Claude only: hide it like system-reminder
const HIDDEN_TAGS = 'user-prompt-submit-hook|system-reminder|ide_opened_file|ide_selection|ide_diagnostics|tools-used-before-summary|local-command-caveat';
// any other <some-tag>…</some-tag> (Claude Code adds new ones over time): small labeled block instead of raw text
const KNOWN_TAG_LABEL = { 'new-diagnostics':'Diagnostics', 'bash-notification':'Shell notice', 'user-memory-input':'Memory', 'mcp-resource':'MCP resource',
  'teammate-message':'Teammate message', 'agent-message':'Agent message', 'cross-session-message':'Session message', 'channel':'Channel message' };
function tagLabel(t){ return KNOWN_TAG_LABEL[t] || t.replace(/[-_]+/g,' ').replace(/^./,c=>c.toUpperCase()); }
function genericTags(md){
  // only outside code fences / inline code, only tags with a - or _ in the name (never real HTML),
  // and only when the tag opens a line (harness style), so Claude's inline mentions stay as written
  return md.split(/(```[\s\S]*?```|`[^`\n]*`)/g).map((p,i)=> i%2 ? p :
    p.replace(/(^|\n)[ \t]*<([a-z]+[-_][a-z0-9_-]+)\b([^>\n]*)>([\s\S]*?)<\/\2\s*>/gi,(_,lead,t,attrs,body)=>lead+(()=>{
      body=body.replace(/^\s*\n|\s+$/g,'');
      const from=(attrs.match(/\b(?:from-name|from|source|name|path)="([^"]*)"/)||[])[1];
      const head='**'+tagLabel(t.toLowerCase())+'**'+(from?' · `'+from+'`':'');
      if (!body.trim()) return '\n> '+head+'\n';
      const code=/[{};<>]|^\s{2,}\S/m.test(body) && !/^[^\n]{0,200}$/.test(body.trim());
      return '\n> '+head+'\n>\n'+(code ? '> ```\n> '+body.replace(/\n/g,'\n> ')+'\n> ```' : '> '+body.trim().replace(/\n/g,'\n> '))+'\n';
    })()).replace(/^[ \t]*<\/?[a-z]+[-_][a-z0-9_-]+\b[^>\n]*>[ \t]*$/gim,'')   // a stray open/close tag alone on its line
  ).join('');
}
const NO_OUTPUT = /^\(.*no\s+output.*\)$/i;
// pasted text: <pasted_content id="x"> ... </pasted_content id="x"> (the closing tag carries the id too;
// an unclosed block runs to the end)
const PASTE_RE = /<pasted_content\b[^>]*>([\s\S]*?)(?:<\/pasted_content\b[^>]*>|$)/gi;
// trim the paste and drop the shared indent the terminal adds to lines 2+
function pasteText(p){
  const ls=p.replace(/^\s*\n/,'').replace(/\s+$/,'').split('\n');
  const ind=Math.min(...ls.slice(1).filter(l=>l.trim()).map(l=>l.match(/^[ \t]*/)[0].length), Infinity);
  return ls.map((l,i)=> i===0 ? l.trim() : (isFinite(ind) ? l.slice(Math.min(ind, l.match(/^[ \t]*/)[0].length)) : l)).join('\n');
}
// split a prompt into [{paste:false,text}, {paste:true,text}, ...] (own words vs pasted blocks)
function splitPastes(md){
  const out=[]; let last=0, m; PASTE_RE.lastIndex=0;
  while((m=PASTE_RE.exec(md))!==null){
    if (m[0]===''){ PASTE_RE.lastIndex++; continue; }
    if (md.slice(last, m.index).trim()) out.push({paste:false, text:md.slice(last, m.index)});
    last=PASTE_RE.lastIndex;
    const t=pasteText(m[1]); if (t.trim()) out.push({paste:true, text:t});
  }
  if (md.slice(last).trim()) out.push({paste:false, text:md.slice(last)});
  return out;
}
function cleanTags(md){
  if (!HARNESS_TAG.test(md)) return md;
  md = md.replace(/<command-message>[\s\S]*?<\/command-message>/gi,'')
         .replace(/<command>[\s\S]*?<\/command>/gi,'')
         .replace(/<sub-command>[\s\S]*?<\/sub-command>/gi,'')
         .replace(/<command-name>\s*([\s\S]*?)\s*<\/command-name>[ \t]*\n?[ \t]*(?=<command-args>)/gi,'<command-name>$1</command-name>')   // chip + args on one line
         .replace(/<command-name>\s*([\s\S]*?)\s*<\/command-name>/gi,(_,n)=>{ n=n.trim(); return (/^\/?[A-Za-z][\w:.-]*$/.test(n) ? (n[0]==='/'?n:'/'+n) : '`'+n+'`')+' '; })   // plain "/name" -> chipped by chipSlash
         .replace(/<command-args>\s*([\s\S]*?)\s*<\/command-args>/gi,(_,a)=>a.trim())
         .replace(/<local-command-caveat>[\s\S]*?<\/local-command-caveat>/gi,'')
         .replace(/<bash-input>\s*([\s\S]*?)\s*<\/bash-input>/gi,(_,c)=>'\n```bash\n$ '+c.trim()+'\n```\n')
         .replace(/<(?:bash|local-command)-stdout>\s*([\s\S]*?)\s*<\/(?:bash|local-command)-stdout>/gi,(_,o)=>{ o=o.trim(); return (!o||NO_OUTPUT.test(o))?'':'\n```\n'+o+'\n```\n'; })
         .replace(/<(?:bash|local-command)-stderr>\s*([\s\S]*?)\s*<\/(?:bash|local-command)-stderr>/gi,(_,e)=>{ e=e.trim(); return e?'\n**stderr:**\n```\n'+e+'\n```\n':''; })
         .replace(PASTE_RE,(_,p)=>'\n> '+pasteText(p).replace(/\n/g,'\n> ')+'\n')
         .replace(/<\/?pasted_content\b[^>]*>/gi,'')
         .replace(new RegExp('<('+HIDDEN_TAGS+')\\b[^>]*>[\\s\\S]*?<\\/\\1>','gi'),'');
  if (/<\/?(?:antml:)?(?:invoke|parameter|function_calls)\b/i.test(md)){
    md = md.replace(/\\"/g,'"');
    md = md.replace(/<(?:antml:)?invoke\b[^>]*>([\s\S]*?)<\/(?:antml:)?invoke>/gi,(_,inner)=>{
      const cmd=(inner.match(/<(?:antml:)?parameter\s+name="?(?:command|script|content)"?[^>]*>([\s\S]*?)<\/(?:antml:)?parameter>/i)||[])[1];
      return cmd ? '\n```bash\n'+cmd.trim()+'\n```\n' : '';
    });
    md = md.replace(/<\/?(?:antml:)?(?:invoke|parameter|function_calls)\b[^>\n]*>?/gi,'').replace(/^\s*"""\s*$/gm,'');
  }
  md = genericTags(md);
  return md.replace(/\n{3,}/g,'\n\n').trim();
}
function convertImageMarkers(md){
  if (md.indexOf('[Image') === -1) return md;
  return md.replace(/\[Image:\s*source:\s*([^\]]+?\.(?:png|jpe?g|gif|webp|bmp|svg))\s*\]/gi,(_,p)=>{
      const path=p.trim(); return '[🖼 '+path.split('/').pop()+'](file://'+encodeURI(path)+')'; })
    .replace(/\[Image\s*#\d+\]/gi,'');
}
function mdToHtml(md, breaks){ const s = escapeRawHtml(cleanTags(convertImageMarkers(md||''))); return window.marked ? marked.parse(s, breaks?{breaks:true}:undefined) : esc(s); }

// ---------- direction: English blocks LTR, Persian blocks RTL ----------
const FA_CH = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g;
const EN_CH = /[A-Za-z]/g;
function textNoCode(el){
  let s=''; const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement.closest('code,pre,.slash-cmd')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
  let n; while((n=w.nextNode())) s+=n.nodeValue; return s;
}
function langDir(s){
  const fa=(s.match(FA_CH)||[]).length, en=(s.match(EN_CH)||[]).length;
  if (!fa && !en) return null;
  return fa/(fa+en) >= 0.25 ? 'rtl' : 'ltr';    // a few English words inside Persian stay RTL
}
function applyDirs(root){
  const whole = langDir(textNoCode(root)) || (root.querySelector('.slash-cmd') ? 'ltr' : 'rtl');   // a bare "/cmd" reads LTR
  root.setAttribute('dir', whole);
  root.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,blockquote,td,th,ul,ol,table').forEach(el=>{
    el.setAttribute('dir', langDir(textNoCode(el)) || whole);
  });
}
// in RTL text, isolate latin/number runs so neutral chars between them don't flip
const LTR_RUN = /[([{"']*[A-Za-z0-9٠-٩۰-۹](?:[A-Za-z0-9٠-٩۰-۹ .,:;=+\-*/%#@!?()[\]{}"'~،٫٬]*[A-Za-z0-9٠-٩۰-۹])?[)\]}"'.,;:!?]*/g;
const PAREN_GROUP = /[([{][^()[\]{}]*[)\]}]/g;
function wrapRuns(root, re){
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode(n){
    const p=n.parentElement; if (!p || p.closest('pre,code,script,style,bdi,[dir=ltr]')) return NodeFilter.FILTER_REJECT;
    re.lastIndex=0; return re.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; }});
  const targets=[]; let n; while((n=walker.nextNode())) targets.push(n);
  targets.forEach(node=>{
    const frag=document.createDocumentFragment(); const s=node.nodeValue; let last=0, m; re.lastIndex=0;
    while((m=re.exec(s))!==null){
      if(!m[0]){ re.lastIndex++; continue; }
      if(m.index>last) frag.appendChild(document.createTextNode(s.slice(last,m.index)));
      const b=document.createElement('bdi'); b.textContent=m[0]; frag.appendChild(b); last=m.index+m[0].length;
    }
    if(last<s.length) frag.appendChild(document.createTextNode(s.slice(last)));
    node.parentNode.replaceChild(frag,node);
  });
}
// ---------- slash commands: "/name" as one LTR chip (in RTL text the neutral "/" would land on the wrong side) ----------
const SLASH_RE = /\/[A-Za-z][\w:.-]*/g;
const SLASH_PRE = /[\s([{"'«“‹]/;              // starts the text, or follows a space / opening punctuation
const SLASH_BAD_NEXT = /[\/\\@=#%&*+~^$|<>`]/;  // "/usr/bin", "/a@b"... are paths or code, not commands
// split a string into [{t, cmd}] parts; before/after = the chars around it (for DOM text nodes)
function slashParts(s, before, after){
  const out=[]; let last=0, m; s=s||''; SLASH_RE.lastIndex=0;
  while((m=SLASH_RE.exec(s))){
    const tok=m[0].replace(/[.:-]+$/,''), end=m.index+m[0].length;
    const pc=m.index ? s[m.index-1] : (before||''), nc=end<s.length ? s[end] : (after||'');
    if ((pc && !SLASH_PRE.test(pc)) || (nc && SLASH_BAD_NEXT.test(nc)) || /\.[A-Za-z0-9]{1,6}$/.test(tok)) continue;   // "/index.html" = a file
    if (m.index>last) out.push({t:s.slice(last,m.index)});
    out.push({t:tok, cmd:true}); last=m.index+tok.length;
  }
  if (last<s.length) out.push({t:s.slice(last)});
  return out;
}
const EDGE_BLOCK=/^(P|LI|TD|TH|H[1-6]|BLOCKQUOTE|DIV|PRE|UL|OL|TABLE|DETAILS|SUMMARY)$/;
function edgeCh(node, dir){   // the visible char just before (dir<0) / after a text node, inside its block
  for (let x=node; x && !(x.nodeType===1 && EDGE_BLOCK.test(x.tagName)); x=x.parentNode)
    for (let s=dir<0?x.previousSibling:x.nextSibling; s; s=dir<0?s.previousSibling:s.nextSibling){
      if (s.nodeName==='BR') return '\n'; const t=s.textContent; if (t) return dir<0 ? t[t.length-1] : t[0]; }
  return '';
}
function chipSlash(root){
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode(n){ const p=n.parentElement;
    if(!p||p.closest('a,code,pre,bdi,script,style')) return NodeFilter.FILTER_REJECT; return n.nodeValue.includes('/')?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT; }});
  const ts=[]; let n; while((n=w.nextNode())) ts.push(n);
  ts.forEach(node=>{
    const parts=slashParts(node.nodeValue, edgeCh(node,-1), edgeCh(node,1)); if (!parts.some(p=>p.cmd)) return;
    const f=document.createDocumentFragment();
    parts.forEach(p=>{ if (!p.cmd){ f.appendChild(document.createTextNode(p.t)); return; }
      const b=document.createElement('bdi'); b.className='slash-cmd'; b.dir='ltr'; b.textContent=p.t; f.appendChild(b); });
    node.parentNode.replaceChild(f,node);
  });
}
// tooltip: the command's description, from the /commands list the prompt box loads (window.SLASH_DESC)
document.addEventListener('mouseover', e=>{
  const c=e.target.closest && e.target.closest('.slash-cmd'); if (!c || c.title) return;
  const d=(window.SLASH_DESC||{})[c.textContent.slice(1)]; if (!d || !d.desc) return;
  c.title = d.kind==='builtin' && typeof tr==='function' ? tr(d.desc) : d.desc;
});
// a file path in inline code (abs, ~/… or relative to the session folder) -> opens in the file modal
const FILE_PATH = /^(~\/|\/|\.{0,2}\/?)?[\w@.+\-\/\[\]]*[\w\-\]]\.[A-Za-z][A-Za-z0-9]{0,7}(:\d+(:\d+)?)?$/;
function sessionCwd(){ return (sessions.find(s=>s.sid===current)||{}).cwd || ''; }
function resolvePath(p){
  p=p.trim(); if (/^(\/|~\/)/.test(p)) return p;
  const cwd=sessionCwd(); if (!cwd) return '';
  return cwd.replace(/\/+$/,'')+'/'+p.replace(/^\.\//,'');
}
function looksLikeFile(t){ return FILE_PATH.test(t) && !/^\d/.test(t) && !/^[\w-]+\.(com|ir|net|org|io|ai|dev|app)$/i.test(t) && (t.includes('/') || /\.[a-z]{1,5}(:\d+)?$/i.test(t)); }
// bare absolute paths in normal text (not in code) -> clickable too
const PLAIN_PATH=/(?:~|\/(?:Users|tmp|var|etc|opt|private))\/[^\s<>"'`،؛()]+\.[A-Za-z][A-Za-z0-9]{0,7}(?::\d+)?/g;
function linkPlainPaths(root){
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode(n){ const p=n.parentElement;
    if(!p||p.closest('a,code,pre,bdi')) return NodeFilter.FILTER_REJECT; PLAIN_PATH.lastIndex=0; return PLAIN_PATH.test(n.nodeValue)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT; }});
  const ts=[]; let n; while((n=w.nextNode())) ts.push(n);
  ts.forEach(node=>{ const s=node.nodeValue, f=document.createDocumentFragment(); let last=0,m; PLAIN_PATH.lastIndex=0;
    while((m=PLAIN_PATH.exec(s))){ const t=m[0].replace(/[.,;:!?]+$/,''); if(m.index>last) f.appendChild(document.createTextNode(s.slice(last,m.index)));
      const a=document.createElement('a'); a.href='#'; a.className='filelink plain'; a.dataset.file=t; a.dir='ltr'; a.textContent=t; f.appendChild(a); last=m.index+t.length; PLAIN_PATH.lastIndex=last; }
    if(last<s.length) f.appendChild(document.createTextNode(s.slice(last))); node.parentNode.replaceChild(f,node); });
}
function linkFilePaths(root){
  root.querySelectorAll(':not(pre) > code').forEach(code=>{
    const txt=(code.textContent||'').trim(); if(!looksLikeFile(txt) || code.closest('a')) return;
    const full=resolvePath(txt); if (!full) return;
    const a=document.createElement('a'); a.href='#'; a.className='filelink'; a.dataset.file=full;
    a.appendChild(code.cloneNode(true)); code.replaceWith(a);
  });
}
const COPY_SVG='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy';
// code card: header (lang · lines · copy), click header cycles collapsed / window / full
function enhanceCodeBlocks(root, keyBase, defMode){
  root.querySelectorAll('pre > code').forEach((code,i)=>{
    const pre=code.parentElement; if (pre.closest('.codewrap')) return;
    const lang=highlightCode(code);
    const nlines=(code.textContent.replace(/\n$/,'').match(/\n/g)||[]).length+1;
    const wrap=document.createElement('div'); wrap.className='codewrap';
    const head=document.createElement('div'); head.className='codehead';
    head.innerHTML='<span class="lang"><span class="mode-ind"></span><span>'+esc(lang)+'</span><span>·</span><bdi>'+nlines+' lines</bdi></span><button class="copy">'+COPY_SVG+'</button>';
    const btn=head.querySelector('.copy'), chev=head.querySelector('.mode-ind');
    btn.onclick=(e)=>{ e.stopPropagation(); navigator.clipboard.writeText(code.textContent).then(()=>{
      btn.classList.add('done'); btn.textContent='✓ Copied'; setTimeout(()=>{ btn.classList.remove('done'); btn.innerHTML=COPY_SVG; },1500); }); };
    pre.replaceWith(wrap); wrap.appendChild(head); wrap.appendChild(pre);
    const MODES=['collapsed','window','full'], k=keyBase+':code'+i;
    let mode = openState.has(k) ? openState.get(k) : (defMode ?? (CFG.collapse_code && nlines>3 ? 0 : 1));
    const apply=()=>{ wrap.classList.remove('collapsed','mode-window','mode-full'); wrap.classList.add(MODES[mode]==='collapsed'?'collapsed':'mode-'+MODES[mode]);
      chev.textContent = mode===0?'▸':(mode===1?'▾':'▿'); head.title = ['Expand','Show all lines','Collapse'][mode]; };
    head.onclick=()=>{ mode=(mode+1)%3; openState.set(k,mode); apply(); };
    apply();
  });
}
// full markdown pipeline into a .md element
function renderMd(md, keyBase, defMode, breaks){
  const div=document.createElement('div'); div.className='md';
  div.innerHTML=mdToHtml(md, breaks);
  chipSlash(div); applyDirs(div); linkPlainPaths(div); wrapRuns(div,PAREN_GROUP); wrapRuns(div,LTR_RUN);
  linkFilePaths(div);
  div.querySelectorAll('img').forEach(img=>{ img.loading='lazy'; img.onclick=()=>openModal(img.src); prepImg(img); });
  enhanceCodeBlocks(div, keyBase, defMode);
  return div;
}
// images keep their box while loading: the natural size is remembered after the first load
// (media files don't change), so later renders reserve the exact space and nothing jumps.
const IMG_SZ = (()=>{ try{ return new Map(JSON.parse(localStorage.getItem('faview-imgsz')||'[]')); }catch(e){ return new Map(); } })();
function saveImgSz(){ clearTimeout(saveImgSz.t); saveImgSz.t=setTimeout(()=>{ try{ localStorage.setItem('faview-imgsz', JSON.stringify([...IMG_SZ].slice(-400))); }catch(e){} }, 500); }
function sizeImg(img, w, h){ img.classList.add('sized'); img.style.setProperty('--r', (w/h).toFixed(4)); img.style.setProperty('--nw', w+'px'); }
function prepImg(img){
  const src=img.getAttribute('src')||'', known=IMG_SZ.get(src), t0=performance.now();
  if (known) sizeImg(img, known[0], known[1]);
  img.classList.add('img-wait');
  img.addEventListener('load', ()=>{
    img.classList.remove('img-wait');
    const w=img.naturalWidth, h=img.naturalHeight;
    if (w && h){ if (!known || known[0]!==w || known[1]!==h){ IMG_SZ.delete(src); IMG_SZ.set(src,[w,h]); saveImgSz(); } sizeImg(img, w, h); }
    if (performance.now()-t0>120) img.classList.add('img-in');   // fade only if the wait was visible
  }, {once:true});
  img.addEventListener('error', ()=>{
    const b=document.createElement('span'); b.className='img-broken'; b.title=src;
    b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="m3 3 18 18M9 9h.01"/></svg>'
      +'<span>Image not available</span><span>·</span><bdi>'+esc((()=>{ const n=src.split('/').pop()||'image'; try{ return decodeURIComponent(n); }catch(e){ return n; } })())+'</bdi>';
    img.replaceWith(b);
  }, {once:true});
}

// ---------- parse the .md stream into events ----------
// header line: <<<FAVIEW:role|ts|{json}>>>   (old format: <<<FAVIEW:role|ts>>>)
function parseEvents(md){
  const re=/^<<<FAVIEW:(\w+)\|([^|>\n]*)(?:\|(\{.*\})?)?>>>$/gm;
  const evs=[]; let m, cur=null;
  while((m=re.exec(md))!==null){
    if (cur) cur.body = md.slice(cur._s, m.index);
    let a={}; if (m[3]){ try{ a=JSON.parse(m[3]); }catch(e){} }
    cur={ i:evs.length, role:m[1], ts:m[2], a, _s:re.lastIndex+1, body:'' }; evs.push(cur);
  }
  if (cur) cur.body = md.slice(cur._s);
  if (!evs.length && md.trim()) evs.push({ i:0, role:'assistant', ts:'', a:{}, body:md });
  evs.forEach(e=>{ e.body=(e.body||'').replace(/\s+$/,''); });
  return evs;
}
// what is this "user" line really? (harness injects many things as user lines)
function classifyUser(e){
  const b=e.body.trimStart(), k=e.a.kind;
  if (k==='agent' || /^Another Claude session sent a message/.test(b) || /^<(agent-message|cross-session-message|teammate-message|channel)\b/.test(b)) return 'agentmsg';
  if (k==='task' || /^<task-notification>/.test(b)) return 'task';
  if (k==='compact' || /^This session is being continued from a previous conversation/.test(b)) return 'compact';
  if (/^Base directory for this skill:/.test(b)) return 'skill';
  if (/^<local-command-stdout>\s*Compacted\b/.test(b)) return 'drop';   // "Compacted (ctrl+o …)": the summary chip already says it
  if (/^\[Image:\s*original\b[^\]]*\]$/i.test(b.trim())) return 'drop';   // harness size note after reading an image file
  if (/^\[[^\]\n]{1,80}\]$/.test(b.trim()) && !/^\[Image/i.test(b.trim())) return 'status';
  if (/^\[Image[^\]]*\]$/i.test(b.trim()) || /^(\s*!\[[^\]]*\]\([^)\s]+\)\s*)+$/.test(b)) return 'image';
  if (k==='meta'){ return cleanTags(b).trim() ? 'meta' : 'drop'; }
  return cleanTags(convertImageMarkers(b)).trim() ? 'prompt' : 'drop';
}
// events -> display blocks: prompt | resp (text+tools) | agentmsg | task | skill | compact | meta | status
function buildBlocks(evs){
  const blocks=[]; let resp=null;
  for (const e of evs){
    if (e.role==='user'){
      const t=classifyUser(e); if (t==='drop') continue;
      if (t==='image'){   // attach to the prompt it belongs to (skill/system chips may sit between)
        let k=blocks.length-1; while(k>=0 && /^(skill|meta)$/.test(blocks[k].type)) k--;
        if (k>=0 && blocks[k].type==='prompt'){
          const P=blocks[k];
          if (P.inline===undefined) P.inline=(P.ev.body.match(/!\[[^\]]*\]\(/g)||[]).length;
          if (P.inline>0){ P.inline--; continue; }          // same picture, already inside the prompt
          (P.imgs ||= []).push(e); continue; }
      }
      resp=null; const nb={ type:t, ev:e, id:e.i };
      // the transcript writes the summary BEFORE the "/compact" line: show the command first, then the summary
      const L=blocks[blocks.length-1];
      if (t==='prompt' && L && L.type==='compact' && /<command-name>\s*\/?compact\s*<\/command-name>/.test(e.body)) blocks.splice(blocks.length-1,0,nb);
      else blocks.push(nb);
    } else {
      if (!resp){ resp={ type:'resp', items:[], id:e.i }; blocks.push(resp); }
      resp.items.push(e);
    }
  }
  return blocks;
}
