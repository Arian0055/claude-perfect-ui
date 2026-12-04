// claude-rtl-viewer · state, markdown helpers, text direction, event parser
// Plain script (no build). Files share globals and load in order from index.html.
// ================= claude-rtl-viewer · event-based, multi-agent =================
let CFG = { auto_navigate:true, auto_scroll:true, refresh_ms:1000, page_size:12, collapse_code:true, group_tools:4 };

// ---- state ----
let current = null;        // selected main session id
let view = null;           // file key being shown: sid  or  sid.agent-<aid>
let lastActive = null;
var userTs = 0;
var autoNav = true, autoScroll = true, showTools = true, wide = false;   // var: toggled via window[k]
let fontSize = 17;
let sessions = [];         // index rows
let agents = {};           // sid -> [agent rows]
let scroller, turnsEl, olderWrap, olderBtn;
const cache = {};          // key -> { raw, blocks, shown }
const openState = new Map();   // "<key>:<id>" -> open?/code mode (survives re-render)
const PAGE = () => pageSize || CFG.page_size || 10;
const JUMP_GUARD_SEC = 8;

if (window.marked) marked.setOptions({ langPrefix:'language-' });

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function fmtTok(n){ n=Math.round(+n||0); if(n>=1e6) return (n/1e6).toFixed(1).replace(/\.0$/,'')+'M'; if(n>=1e3) return (n/1e3).toFixed(1).replace(/\.0$/,'')+'k'; return String(n); }
function fmtDur(ms){ ms=+ms||0; const s=Math.round(ms/1000); if(s<60) return s+'s'; const m=Math.floor(s/60); if(m<60) return m+'m '+(s%60)+'s'; return Math.floor(m/60)+'h '+(m%60)+'m'; }
function fmtTime(iso){ if(!iso) return ''; const d=new Date(iso); return isNaN(d)?'':d.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'}); }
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
const HARNESS_TAG = /<\/?(?:antml:)?(command-(message|name|args)|command|sub-command|local-command-(caveat|stdout|stderr)|bash-(input|stdout|stderr)|task-notification|system-reminder|user-prompt-submit-hook|invoke|parameter|function_calls|pasted_content)\b/i;
const NO_OUTPUT = /^\(.*no\s+output.*\)$/i;
function cleanTags(md){
  if (!HARNESS_TAG.test(md)) return md;
  md = md.replace(/<command-message>[\s\S]*?<\/command-message>/gi,'')
         .replace(/<command>[\s\S]*?<\/command>/gi,'')
         .replace(/<sub-command>[\s\S]*?<\/sub-command>/gi,'')
         .replace(/<command-name>\s*([\s\S]*?)\s*<\/command-name>/gi,(_,n)=>'`'+n.trim()+'` ')
         .replace(/<command-args>\s*([\s\S]*?)\s*<\/command-args>/gi,(_,a)=>a.trim())
         .replace(/<local-command-caveat>[\s\S]*?<\/local-command-caveat>/gi,'')
         .replace(/<bash-input>\s*([\s\S]*?)\s*<\/bash-input>/gi,(_,c)=>'\n```bash\n$ '+c.trim()+'\n```\n')
         .replace(/<(?:bash|local-command)-stdout>\s*([\s\S]*?)\s*<\/(?:bash|local-command)-stdout>/gi,(_,o)=>{ o=o.trim(); return (!o||NO_OUTPUT.test(o))?'':'\n```\n'+o+'\n```\n'; })
         .replace(/<(?:bash|local-command)-stderr>\s*([\s\S]*?)\s*<\/(?:bash|local-command)-stderr>/gi,(_,e)=>{ e=e.trim(); return e?'\n**stderr:**\n```\n'+e+'\n```\n':''; })
         .replace(/<pasted_content[^>]*>\s*([\s\S]*?)\s*<\/pasted_content>/gi,(_,p)=>'\n> '+p.trim().replace(/\n/g,'\n> ')+'\n')
         .replace(/<(user-prompt-submit-hook|system-reminder)>[\s\S]*?<\/\1>/gi,'');
  if (/<\/?(?:antml:)?(?:invoke|parameter|function_calls)\b/i.test(md)){
    md = md.replace(/\\"/g,'"');
    md = md.replace(/<(?:antml:)?invoke\b[^>]*>([\s\S]*?)<\/(?:antml:)?invoke>/gi,(_,inner)=>{
      const cmd=(inner.match(/<(?:antml:)?parameter\s+name="?(?:command|script|content)"?[^>]*>([\s\S]*?)<\/(?:antml:)?parameter>/i)||[])[1];
      return cmd ? '\n```bash\n'+cmd.trim()+'\n```\n' : '';
    });
    md = md.replace(/<\/?(?:antml:)?(?:invoke|parameter|function_calls)\b[^>\n]*>?/gi,'').replace(/^\s*"""\s*$/gm,'');
  }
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
  let s=''; const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement.closest('code,pre')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
  let n; while((n=w.nextNode())) s+=n.nodeValue; return s;
}
function langDir(s){
  const fa=(s.match(FA_CH)||[]).length, en=(s.match(EN_CH)||[]).length;
  if (!fa && !en) return null;
  return fa/(fa+en) >= 0.25 ? 'rtl' : 'ltr';    // a few English words inside Persian stay RTL
}
function applyDirs(root){
  const whole = langDir(textNoCode(root)) || 'rtl';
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
    head.innerHTML='<span class="lang"><span class="mode-ind"></span><span>'+esc(lang)+' · '+nlines+' lines</span></span><button class="copy">'+COPY_SVG+'</button>';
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
  applyDirs(div); linkPlainPaths(div); wrapRuns(div,PAREN_GROUP); wrapRuns(div,LTR_RUN);
  linkFilePaths(div);
  div.querySelectorAll('img').forEach(img=>{ img.loading='lazy'; img.onclick=()=>openModal(img.src); });
  enhanceCodeBlocks(div, keyBase, defMode);
  return div;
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
  if (k==='agent' || /^Another Claude session sent a message/.test(b) || /^<agent-message/.test(b)) return 'agentmsg';
  if (k==='task' || /^<task-notification>/.test(b)) return 'task';
  if (k==='compact' || /^This session is being continued from a previous conversation/.test(b)) return 'compact';
  if (/^Base directory for this skill:/.test(b)) return 'skill';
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
      resp=null; blocks.push({ type:t, ev:e, id:e.i });
    } else {
      if (!resp){ resp={ type:'resp', items:[], id:e.i }; blocks.push(resp); }
      resp.items.push(e);
    }
  }
  return blocks;
}
