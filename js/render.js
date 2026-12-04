// claude-perfect-ui · icons, tool rows, blocks, render window, tabs/agents/meta
// Plain script (no build). Files share globals and load in order from index.html.
// ---------- icons + tool families ----------
const P = {
  copy:'<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  reply:'<path d="M9 17 4 12l5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  term:'<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>', pen:'<path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  fplus:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M12 18v-6M9 15h6"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>', bot:'<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M12 8V4M8 14h.01M16 14h.01"/>',
  msg:'<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>', spark:'<path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/>',
  help:'<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>', list:'<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  globe:'<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20"/>', plug:'<path d="M12 22v-5M9 8V2M15 8V2M18 8v5a6 6 0 0 1-12 0V8z"/>',
  alert:'<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>', bell:'<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  book:'<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/>', layers:'<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
  check:'<path d="M20 6 9 17l-5-5"/>', user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
};
const svg = n => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+(P[n]||P.plug)+'</svg>';
const badge = (c, icon, label) => '<span class="badge" style="--c:var(--'+c+')">'+svg(icon)+esc(label)+'</span>';
function toolInfo(name){
  if (/^mcp__/.test(name)){
    const parts=name.split('__'); let s=(parts[1]||'mcp').replace(/^plugin_/,'').replace(/^claude_ai_/,'').split(/[_-]/)[0];
    const tool=parts.slice(2).join('__').replace(/^browser_/,'');
    const web=/^(chrome|playwright|firecrawl)$/i.test(s);
    return { c:web?'web':'mcp', icon:web?'globe':'plug', label:s, sub:tool, mono:false };
  }
  const T = {
    Bash:['tool','term','Bash'], Edit:['edit','pen','Edit'], Update:['edit','pen','Edit'], Write:['write','fplus','Write'],
    Read:['read','search','Read',1], Glob:['read','search','Glob',1], Grep:['read','search','Grep',1],
    Agent:['agent','bot','Agent'], Task:['agent','bot','Agent'], SendMessage:['agent','msg','Message'], Workflow:['agent','layers','Workflow'],
    Skill:['skill','book','Skill'], AskUserQuestion:['ask','help','Question'],
    TodoWrite:['task','list','Todos'], TaskCreate:['task','list','Task'], TaskUpdate:['task','list','Task'], TaskStop:['task','list','Stop'],
    WebFetch:['web','globe','Fetch'], WebSearch:['web','globe','Search'], ToolSearch:['read','search','ToolSearch'],
  }[name];
  if (T) return { c:T[0], icon:T[1], label:T[2], mono:!!T[3] || ['Edit','Update','Write'].includes(name) };
  return { c:'read', icon:'plug', label:name, mono:false };
}
const agentRows = () => agents[current] || [];
const agentByTid = tid => agentRows().find(r=>r.tid && r.tid===tid);
const agentById  = id  => agentRows().find(r=>r.aid===id);
function openBtn(row){
  if (!row) return '';
  return '<span class="dot '+(row.running?'run':(row.fin?'fin':''))+'"></span><span class="x tk">'+fmtTok(row.tok)+' tok</span>'
       + '<button class="open-btn" data-agent="'+esc(row.aid)+'">Open ↗</button>';
}

// collapsible row; body is rendered lazily on first open
function makeDetails(id, cls, summaryHtml, bodyFn, defOpen){
  const k=view+':'+id;
  const d=document.createElement('details'); d.className='row '+cls;
  const s=document.createElement('summary'); s.innerHTML='<span class="chev">▶</span>'+summaryHtml; d.appendChild(s);
  let filled=false; const fill=()=>{ if(filled) return; filled=true; const b=document.createElement('div'); b.className='rbody'; bodyFn(b); d.appendChild(b); };
  // opening by default also fires 'toggle' (async) — don't save that as the user's choice,
  // or turning the default off later would leave it open
  let auto=false;
  if (openState.has(k) ? openState.get(k) : defOpen){ auto=true; d.open=true; fill(); }
  d.addEventListener('toggle',()=>{ if(auto){ auto=false; return; } openState.set(k,d.open); if(d.open) fill(); });
  return d;
}
function plainRow(cls, summaryHtml){
  const d=document.createElement('div'); d.className='row '+cls;
  d.innerHTML='<div class="sum"><span class="chev">▶</span>'+summaryHtml+'</div>'; return d;
}

function toolRow(e){
  if (e.role==='result' && e.a.img){
    const d=plainRow('res', badge('web','globe','Screenshot')+'<span class="ttl"></span>');
    const th=document.createElement('div'); th.className='thumbs rthumbs'; th.appendChild(renderMd(e.body, view+':'+e.i)); d.appendChild(th); return d;
  }
  if (e.role==='result'){
    const first=(e.body.replace(/```/g,'').trim().split('\n').find(l=>l.trim())||'').slice(0,160);
    if (e.a.ans){
      const sum=badge('ask','check','Answer')+'<span class="ttl" dir="auto">'+esc(e.body.replace(/^\*\*Answer\*\*\s*/,'').replace(/\*\*/g,'').replace(/\n- /g,' · ').replace(/^- /,''))+'</span>';
      return plainRow('res', sum);
    }
    return makeDetails(e.i,'res', badge('err','alert','Error')+'<span class="ttl mono">'+esc(first)+'</span>', b=>b.appendChild(renderMd(e.body, view+':'+e.i, 1)), false);
  }
  const name=e.a.name||'tool', ti=toolInfo(name);
  let title=e.a.title||'';
  if (ti.sub) title = ti.sub + (title ? '  ' + title : '');
  const mono = ti.mono || (name==='Bash' && !/\s/.test(title.trim()) ) ;
  let x='';
  if (e.a.add || e.a.del) x='<span class="x"><span class="a">+'+(e.a.add||0)+'</span> <span class="d">−'+(e.a.del||0)+'</span></span>';
  else if (e.a.lines) x='<span class="x">'+e.a.lines+' lines</span>';
  if (e.a.bg) x+='<span class="x">bg</span>';
  if (name==='Agent' || name==='Task'){ if (e.a.sub) x+='<span class="x">'+esc(e.a.sub)+'</span>'; x+=openBtn(agentByTid(e.a.tid)); }
  const pth = /^(Read|Edit|Update|Write)$/.test(name) && /^(\/|~\/)/.test(title) ? title : '';
  const ttl = pth ? '<a href="#" class="flink" data-file="'+esc(pth)+'">'+esc(title)+'</a>' : esc(title);
  const sum=badge(ti.c, ti.icon, ti.label)+'<span class="ttl'+(mono?' mono':'')+'" dir="auto">'+ttl+'</span>'+x;
  if (!e.body.trim()) return plainRow('tool', sum);
  return makeDetails(e.i,'tool', sum, b=>b.appendChild(renderMd(e.body, view+':'+e.i, 1)), false);
}
function toolGroup(run, isTail){
  const counts={}; run.forEach(e=>{ const ti=e.role==='result'?{c:'err',label:e.a.ans?'Answer':'Error'}:toolInfo(e.a.name||''); const k=ti.label; (counts[k]=counts[k]||{n:0,c:ti.c}).n++; });
  const mini='<span class="mini">'+Object.entries(counts).sort((a,b)=>b[1].n-a[1].n).map(([k,v])=>'<i style="--c:var(--'+v.c+')">'+esc(k)+(v.n>1?' ×'+v.n:'')+'</i>').join('')+'</span>';
  const sum=badge('tool','layers','Tools')+'<span class="cnt">'+run.length+' calls</span>'+mini;
  const d=makeDetails('g'+run[0].i,'tgroup', sum, b=>run.forEach(e=>b.appendChild(toolRow(e))), isTail);
  return d;
}

// ---------- blocks ----------
function headHtml(who, cls, icon, ts, stats){
  return '<div class="head"><span class="who '+cls+'" style="'+(cls?'':'')+'">'+'<span style="width:14px;height:14px;display:inline-flex">'+svg(icon)+'</span>'+esc(who)+'</span>'
    + (ts?'<span class="time">'+fmtTime(ts)+'</span>':'') + (stats||'') + '</div>';
}
function respStats(items){
  const per={}; let tools=0;
  items.forEach(e=>{ if(e.a.id) per[e.a.id]=Math.max(per[e.a.id]||0, +e.a.out||0); if(e.role==='tool') tools++; });
  const tok=Object.values(per).reduce((a,b)=>a+b,0);
  const t0=Date.parse(items[0].ts), t1=Date.parse(items[items.length-1].ts);
  let h='';
  if (tok) h+='<span class="stat tokc" title="Output tokens Claude wrote in this reply">↑ '+fmtTok(tok)+' tok</span>';
  if (tools) h+='<span class="stat">'+tools+' tools</span>';
  if (t1-t0>5000) h+='<span class="stat">'+fmtDur(t1-t0)+'</span>';
  return h;
}
// ---------- message actions: Copy / Reply ----------
// Both use the text you selected inside the message, or the whole message when nothing is selected.
function selIn(el){
  const s=window.getSelection && getSelection();
  if (!s || s.isCollapsed || !s.rangeCount || !el.contains(s.getRangeAt(0).commonAncestorContainer)) return '';
  return s.toString().trim();
}
function copyText(t){
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t).then(()=>true, ()=>false);
  const ta=document.createElement('textarea'); ta.value=t; ta.style.cssText='position:fixed;opacity:0;top:0';
  document.body.appendChild(ta); ta.select(); let ok=false; try { ok=document.execCommand('copy'); } catch (e) {} ta.remove();
  return Promise.resolve(ok);
}
function quoteText(t){
  t=String(t||'').trim(); if (t.length>600) t=t.slice(0,600).trimEnd()+' …';
  return t.split('\n').map(l=>'> '+l).join('\n')+'\n\n';
}
function msgActs(div, getText){
  const head=div.querySelector('.head'); if (!head) return;
  const box=document.createElement('span'); box.className='macts';
  const mk=(ic, label, fn)=>{
    const b=document.createElement('button'); b.type='button'; b.className='mact'; b.title=tr(label); b.setAttribute('aria-label', tr(label));
    b.innerHTML=svg(ic);
    b.onmousedown=e=>e.preventDefault();          // keep the selection while clicking
    b.onclick=e=>{ e.stopPropagation(); fn(b); }; return b;
  };
  box.append(
    mk('copy', 'Copy', b=>{ copyText(selIn(div)||getText()).then(ok=>{ if (!ok) return; b.innerHTML=svg('check'); b.classList.add('done');
      setTimeout(()=>{ b.innerHTML=svg('copy'); b.classList.remove('done'); }, 1200); }); }),
    mk('reply', 'Reply', ()=>{ document.dispatchEvent(new CustomEvent('cmp-insert', { detail:{ text:quoteText(selIn(div)||getText()) } })); })
  );
  head.appendChild(box);
}
function renderResp(blk, isTailBlock){
  const div=document.createElement('div'); div.className='blk resp';
  div.innerHTML=headHtml('Claude','', 'spark', blk.items[0].ts, respStats(blk.items));
  const items=blk.items; const G=CFG.group_tools||4;
  for (let i=0;i<items.length;){
    const e=items[i];
    if (e.role==='assistant'){
      if (/^\s*API Error\b/.test(e.body)){ const c=apiErrorCard(e.body, view+':'+e.i); c.classList.add('item'); div.appendChild(c); i++; continue; }
      const w=document.createElement('div'); w.className='item txt'; w.appendChild(renderMd(e.body, view+':'+e.i)); div.appendChild(w); i++; continue;
    }
    let j=i; while(j<items.length && items[j].role!=='assistant') j++;
    const run=items.slice(i,j);
    // answers to questions always visible; long runs fold into one group row
    if (run.length>=G){ const g=toolGroup(run, isTailBlock && j===items.length); g.classList.add('item'); div.appendChild(g); }
    else run.forEach(r=>{ const n=toolRow(r); n.classList.add('item'); div.appendChild(n); });
    i=j;
  }
  msgActs(div, ()=>items.filter(e=>e.role==='assistant').map(e=>e.body).join('\n\n'));
  return div;
}
function renderPrompt(blk){
  const e=blk.ev, isAgentView=view!==current;
  const div=document.createElement('div'); div.className='blk prompt';
  div.innerHTML=headHtml(isAgentView?'Task from lead':'You','', isAgentView?'bot':'user', e.ts, e.a.kind==='queued'?'<span class="stat" title="You sent this while Claude was still working">sent mid-turn</span>':'');
  // my own words as .md, each pasted block as a quiet "Pasted text" box (in order)
  const parts=/<pasted_content\b/i.test(e.body) ? splitPastes(e.body) : [{paste:false, text:e.body}];
  let pm=null, own='';
  parts.forEach((p,j)=>{
    if (!p.paste){ const m=renderMd(p.text, view+':'+e.i+':'+j, undefined, true); div.appendChild(m); pm=pm||m; own+=p.text; return; }   // keep my line breaks
    div.appendChild(pasteBox(p.text, view+':'+e.i+':p'+j));
  });
  if (!pm && !parts.length){ pm=renderMd(e.body, view+':'+e.i, undefined, true); div.appendChild(pm); own=e.body; }
  if (blk.imgs){ const th=document.createElement('div'); th.className='thumbs'; th.dir=(pm&&pm.getAttribute('dir'))||'rtl'; blk.imgs.forEach(im=>{ const m=renderMd(im.body, view+':'+im.i); m.dir=th.dir; th.appendChild(m); }); div.appendChild(th); }
  const long = own.length>1400 || own.split('\n').length>22;
  if (long){
    const k=view+':'+e.i+':more'; const open=!!openState.get(k);
    div.classList.toggle('clamp', !open);
    const b=document.createElement('button'); b.className='more'; b.textContent=open?'Show less':'Show more';
    b.onclick=()=>{ const o=!openState.get(k); openState.set(k,o); div.classList.toggle('clamp',!o); b.textContent=o?'Show less':'Show more'; };
    div.appendChild(b);
  }
  msgActs(div, ()=>own||e.body);
  return div;
}
// "API Error: …" from Claude Code -> short card: what happened + what to do; raw text folded
const API_ERR = [
  [/\b403\b|blocked before it reached|unsupported region|supported-countries/i, 'globe', 'Blocked: your network is not allowed', 'Anthropic blocked this request because of where it came from. Turn on your VPN or proxy, then send again.'],
  [/\b401\b|authenticat|oauth|log ?in|invalid api key|token (has )?expired/i, 'key', 'Not signed in', 'Run /login in a terminal, then send again.'],
  [/\b429\b|rate.?limit|usage limit|quota/i, 'clock', 'Limit reached', 'You hit a rate or usage limit. Wait a bit, then send again.'],
  [/\b529\b|overloaded|\b50[0-4]\b|internal server error|service unavailable/i, 'cloud', 'Anthropic is busy', 'The service had a problem. Try again in a minute.'],
  [/econn|enotfound|etimedout|timed? ?out|fetch failed|network|socket|connection/i, 'wifi', 'Can\u2019t reach Anthropic', 'Check your internet and VPN, then send again.'],
];
const ERR_ICON = {
  globe:'<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>',
  key:'<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 8.8-8.8M15.5 7.5l3 3M18 5l2 2"/>',
  clock:'<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  cloud:'<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9z"/>',
  wifi:'<path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M19 13a10 10 0 0 0-2.3-1.6M2 8.8a15 15 0 0 1 4.2-2.7M22 8.8A15 15 0 0 0 10.7 5"/><circle cx="12" cy="20" r=".5"/>',
  alert:'<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
};
function apiErrorCard(body, k){
  const hit=API_ERR.find(r=>r[0].test(body)) || [null,'alert','Claude could not answer','The request to Anthropic failed. Try again.'];
  const code=(body.match(/HTTP (\d{3})|\b(\d{3})\b/)||[]).slice(1).find(Boolean);
  const box=document.createElement('div'); box.className='apierr'; box.setAttribute('role','alert');
  box.dir=(typeof lang!=='undefined' && (lang==='fa'||lang==='ar')) ? 'rtl' : 'ltr';   // card text is UI text: follow the UI language
  box.innerHTML='<div class="apierr-head"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+ERR_ICON[hit[1]]+'</svg>'
    +'<span class="apierr-title">'+esc(hit[2])+'</span>'+(code?'<span class="apierr-code"><bdi>HTTP '+code+'</bdi></span>':'')+'</div>'
    +'<div class="apierr-hint">'+esc(hit[3])+'</div>';
  const det=document.createElement('details'); det.className='apierr-det'; det.open=!!openState.get(k);
  det.ontoggle=()=>openState.set(k, det.open);
  const sum=document.createElement('summary'); sum.textContent='Details'; det.appendChild(sum);
  const raw=renderMd(body.replace(/^\s*API Error:\s*/,'').replace(/ · /g,'\n- '), k); raw.dir='ltr'; det.appendChild(raw);
  box.appendChild(det);
  return box;
}
// one pasted block inside a prompt card; long pastes (>12 lines) fold to a preview
function pasteBox(txt, k){
  const n=txt.split('\n').length, box=document.createElement('div'); box.className='paste';
  box.innerHTML='<div class="paste-head"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg><span>Pasted text</span><span class="paste-n"><bdi>'+n+' lines</bdi></span></div>';
  box.appendChild(renderMd(txt, k, undefined, true)).classList.add('paste-body');
  if (n>12){
    const open=!!openState.get(k); box.classList.toggle('clamp', !open);
    const b=document.createElement('button'); b.className='more'; b.textContent=open?'Show less':'Show more';
    b.onclick=()=>{ const o=!openState.get(k); openState.set(k,o); box.classList.toggle('clamp',!o); b.textContent=o?'Show less':'Show more'; };
    box.appendChild(b);
  }
  return box;
}
// subagent hand-back / peer message -> clean report text
function parseAgentMsg(body){
  let b=body.replace(/^\s*Another Claude session sent a message:\s*/,'');
  const m=b.match(/<(agent-message|cross-session-message|teammate-message|channel)\b([^>]*)>([\s\S]*?)(?:<\/\1>|$)/);
  let from='', inner=b, name='', peer=false;
  if (m){ from=(m[2].match(/\bfrom="([^"]*)"/)||[])[1]||''; name=(m[2].match(/\bfrom-name="([^"]*)"/)||[])[1]||''; peer=m[1]!=='agent-message'; inner=m[3]; if (!from) from=(m[2].match(/\b(?:teammate_id|source|server)="([^"]*)"/)||[])[1]||''; }
  const hand=/^\s*\[Subagent hand-back\]/.test(inner);
  inner=inner.replace(/^\s*\[Subagent hand-back\][\s\S]*?The report follows:[^\n]*\n/,'');
  inner=inner.split('\n').map(l=>l.replace(/^  /,'')).join('\n').trim();
  return { from, hand, text:inner, name, peer };
}
function firstLine(md){ return (md.split('\n').find(l=>l.trim() && !/^```/.test(l))||'').replace(/[*_`#>]/g,'').trim().slice(0,170); }
function renderChip(blk){
  const e=blk.ev, b=e.body;
  if (blk.type==='status'){ const d=document.createElement('div'); d.className='status'; d.textContent=b.trim().replace(/^\[|\]$/g,''); return d; }
  if (blk.type==='image'){
    if (/!\[/.test(b)){ const d=document.createElement('div'); d.className='blk thumbs'; d.appendChild(renderMd(b, view+':'+e.i)); return d; }
    const path=(b.match(/source:\s*([^\]]+)/i)||[])[1]||''; const name=path.trim().split('/').pop()||'image';
    if (!path){ const d=document.createElement('div'); d.hidden=true; return d; }   // bare [Image #N]: no file to open
    const d=plainRow('chip', badge('ask','search','Image')+'<span class="ttl">'+(path?'<a class="imglink" href="#" data-file="'+esc(path.trim())+'">'+esc(name)+'</a>':esc(name))+'</span>');
    return d;
  }
  if (blk.type==='agentmsg'){
    const p=parseAgentMsg(b); const row=agentById(p.from||e.a.from);
    const who=(row&&row.desc)||p.name||e.a.name||'agent';
    const sum=badge('agent','bot',p.hand?'Agent report':(p.peer?'Session message':'Agent message'))+'<span class="x" style="color:var(--text-2)">'+esc(who)+'</span>'
      +'<span class="ttl" dir="auto">'+esc(firstLine(p.text))+'</span>'+(row?openBtn(row):'');
    return makeDetails(e.i,'chip agentmsg', sum, x=>x.appendChild(renderMd(p.text, view+':'+e.i)), expandReports);
  }
  if (blk.type==='task'){
    const g=t=>(b.match(new RegExp('<'+t+'>\\s*([\\s\\S]*?)\\s*</'+t+'>'))||[])[1]||'';
    const summary=g('summary')||'Background task', status=g('status'), result=g('result');
    const tok=g('subagent_tokens')||g('total_tokens'), tools=g('tool_uses'), dur=g('duration_ms');
    let x=''; if(status) x+='<span class="x" style="color:'+(status==='completed'?'var(--ok)':(status==='failed'?'var(--err)':'var(--task)'))+'">'+esc(status)+'</span>';
    if(tok) x+='<span class="x tk">'+fmtTok(tok)+' tok</span>'; if(tools) x+='<span class="x">'+tools+' tools</span>'; if(dur) x+='<span class="x">'+fmtDur(dur)+'</span>';
    const sum=badge('task','bell','Task')+'<span class="ttl" dir="auto">'+esc(summary)+'</span>'+x;
    const useful = result && !/delivered to you as a message|has not reported yet/i.test(result);
    const ev=g('event');
    if (!useful && !ev) return Object.assign(plainRow('chip task', sum), {});
    return makeDetails(e.i,'chip task', sum, x=>x.appendChild(renderMd((useful?result:'')+(ev?'\n```\n'+ev+'\n```':''), view+':'+e.i, 1)), false);
  }
  if (blk.type==='skill'){
    const dir=(b.match(/^\s*Base directory for this skill:\s*(\S+)/)||[])[1]||'';
    const name=dir.replace(/\/+$/,'').split('/').filter(s=>!/^\d+\.\d+/.test(s) && s!=='.claude' && s!=='skills').pop()||'skill';
    return makeDetails(e.i,'chip sys', badge('skill','book','Skill loaded')+'<span class="ttl">'+esc(name)+'</span><span class="x tk">'+fmtTok(b.length/4)+' tok doc</span>',
      x=>x.appendChild(renderMd(b.replace(/^\s*Base directory for this skill:[^\n]*\n/,''), view+':'+e.i)), false);
  }
  if (blk.type==='compact'){
    return makeDetails(e.i,'chip sys', badge('read','layers','Summary')+'<span class="ttl">Context compacted — summary of the earlier conversation</span>',
      x=>x.appendChild(renderMd(b, view+':'+e.i)), false);
  }
  return makeDetails(e.i,'chip sys', badge('read','alert','System')+'<span class="ttl" dir="auto">'+esc(firstLine(cleanTags(b)))+'</span>',
    x=>x.appendChild(renderMd(b, view+':'+e.i)), false);
}
function renderBlock(blk, isTail){
  if (blk.type==='prompt') return renderPrompt(blk);
  if (blk.type==='resp') return renderResp(blk, isTail);
  return renderChip(blk);
}

// ---------- render window ----------
// Rebuilding the list throws away a text selection. While you drag or hold a selection inside the
// conversation, live updates wait (max HOLD_MS), then catch up as soon as the selection is gone.
const HOLD_MS=20000;
let selDown=false, held=null;
function selHeld(){
  if (selDown) return true;
  const s=window.getSelection && getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return false;
  const n=s.getRangeAt(0).commonAncestorContainer;
  return !!(n && turnsEl.contains(n));
}
function releaseHeld(){
  if (!held || selHeld()) return;
  const h=held; held=null; renderWindow(h.key, h.keepScroll, h.newCount);
}
document.addEventListener('mousedown', e=>{ if (e.button===0 && turnsEl.contains(e.target) && !e.target.closest('button,a,summary,input,textarea')) selDown=true; }, true);
document.addEventListener('mouseup', ()=>{ selDown=false; setTimeout(releaseHeld, 0); }, true);
document.addEventListener('selectionchange', ()=>{ if (held && !selDown) setTimeout(releaseHeld, 0); });
function renderWindow(key, keepScroll, newCount){
  const c=cache[key]; if (!c) return;
  // only live updates wait; switching sessions or your own actions ('bottom' / 'keep') render now
  if (!keepScroll && key===view && selHeld()){
    if (held && held.key===key && Date.now()-held.t<HOLD_MS){ held.newCount=(held.newCount||0)+(newCount||0); return; }
    if (!held || held.key!==key){ held={ key, keepScroll, newCount:newCount||0, t:Date.now() }; return; }
  }
  held=null;
  const prevBottom = autoScroll && atBottom(), prevTop = scroller.scrollTop;
  if (turnsEl.querySelector('.sk-wrap')) fadeIn(turnsEl);
  turnsEl.innerHTML='';
  document.body.classList.toggle('is-agentview', key!==current);
  const start=Math.max(0, c.blocks.length - c.shown), firstNew=c.blocks.length-(newCount||0);
  if (!c.blocks.length) turnsEl.innerHTML='<div class="empty" dir="auto">'+tr('No messages yet.')+'</div>';
  for (let i=start;i<c.blocks.length;i++){
    const n=renderBlock(c.blocks[i], i===c.blocks.length-1);
    if (i>=firstNew) n.classList.add('is-new');
    n.dataset.bi=i;   // block index: search hits scroll to it (js/export.js jumpToTs)
    turnsEl.appendChild(n);
  }
  olderWrap.classList.toggle('show', start>0);
  olderBtn.textContent='↑ Show '+Math.min(start,PAGE())+' older ('+start+' hidden)';
  renderViewbar();
  userTs=0;
  if (keepScroll==='bottom' || prevBottom){
    scroller.scrollTop=scroller.scrollHeight;
    requestAnimationFrame(()=>{ scroller.scrollTop=scroller.scrollHeight; });
  } else if (keepScroll!=='keep') scroller.scrollTop=prevTop;
}
function renderViewbar(){
  const vb=document.getElementById('viewbar');
  if (view===current){ vb.innerHTML=''; return; }
  const aid=view.split('.agent-')[1]; const r=agentById(aid)||{};
  vb.innerHTML='<div class="viewbar"><span class="dot '+(r.running?'run':(r.fin?'fin':''))+'"></span>'
    +'<div class="vt"><b class="nm">'+esc(r.desc||aid)+'</b><span class="mt">'+[tr(r.running?'running':(r.fin?'finished':'idle')), r.type, r.model, tr(fmtTok(r.tok)+' tok'), tr((r.tools||0)+' tools')].filter(Boolean).map(x=>'<bdi>'+esc(x)+'</bdi>').join(' · ')+'</span></div>'
    +(window.Exporter?'<button class="btn" id="vbExport" aria-haspopup="menu">'+esc(tr('Export…'))+'</button>':'')
    +'<button class="btn" id="backMain">← Main</button></div>';
  document.getElementById('backMain').onclick=()=>setView(current);
  const xb=document.getElementById('vbExport'); if (xb) xb.onclick=e=>{ e.stopPropagation(); const r=xb.getBoundingClientRect(); Exporter.menu(view, r.left, r.bottom+6); };
  // the agent's task (first prompt) pinned under the banner, folded
  const c=cache[view], first=c && c.blocks.find(b=>b.type==='prompt');
  if (first){
    const d=makeDetails('task-prompt','chip vtask', badge('agent','bot','Task prompt')+'<span class="ttl" dir="auto">'+esc(firstLine(first.ev.body))+'</span>',
      x=>x.appendChild(renderMd(first.ev.body, view+':tp')), false);
    vb.firstChild.after(d);
  }
}
function setView(key){
  view=key;
  const c=cache[key];
  if (c){ c.shown=Math.min(c.blocks.length,PAGE()); renderWindow(key,'bottom'); }
  else { document.body.classList.toggle('is-agentview', key!==current); turnsEl.innerHTML=skelTurns(); olderWrap.classList.remove('show'); renderViewbar(); scroller.scrollTop=0; }
  buildTabs(); renderAgents(); loadCurrent();
}
function switchTo(sid){ current=sid; setView(sid); }

// ---------- tabs, agents strip, meta ----------
// set innerHTML only when it changed, so hover/tooltips survive the 1s polling
function setHTML(el,h){ if (el._h!==h){ el._h=h; el.innerHTML=h; return true; } return false; }
function buildTabs(){
  const bar=document.getElementById('tabs');
  const now=Date.now()/1000;
  if (window.Unread) Unread.sync();
  const unr=s=>!!(window.Unread && Unread.isUnread(s));
  const TM=typeof TabMeta!=='undefined'?TabMeta:null;
  const SM=window.SessMeta||null;   // pin / custom name / closed / archived (js/sessmeta.js)
  if (SM) SM.sync(sessions);          // closed tabs with new activity come back
  if (bar.querySelector('.trn-in')) return;   // a tab name is being edited: don't redraw under it
  const sig=JSON.stringify([current, lang, TM?TM.sig():'', SM?SM.sig():'', typeof groupTabs!=='undefined'&&groupTabs, sessions.map(s=>[s.sid,s.label,s.title,s.cwd,s.nag,s.nrun,s.tok,now-s.mtime<15,s.busy,unr(s),s.open])]);
  const SB=typeof Sidebar!=='undefined'&&Sidebar.on?Sidebar:null;   // sidebar layout (js/sidebar.js): same items, row-shaped
  const sigAll=sig+(SB?SB.sig():'');
  if (bar._sig!==sigAll){ bar._sig=sigAll;
  const wasSkel=!!bar.querySelector('.sk-tab'); bar.innerHTML=''; bar.removeAttribute('aria-busy');
  if (wasSkel) fadeIn(bar);
  const mkTab=(s, inGroup)=>{
    const el=document.createElement('button'); el.className='tab'+(s.sid===current?' on':'')+(unr(s)?' unread':'')+(inGroup?' ingroup':'')+(s.open?'':' closed');
    const c=TM&&TM.color(s.sid); if (c){ el.classList.add('colored'); el.style.setProperty('--tc',c); }
    const nick=SM?SM.name(s.sid):'', pin=SM&&SM.pinned(s.sid);
    if (pin) el.classList.add('pinned'); if (SM&&SM.hidden(s.sid)) el.classList.add('hid');
    const main=nick || (inGroup ? (s.title||s.label) : s.label);
    el.innerHTML='<span class="dot'+(s.busy?' busy':(now-s.mtime<15?' live':''))+'"></span>'
      +(pin?'<span class="tpin" aria-label="'+esc(tr('Pinned'))+'"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5M9 3h6l-1 7 4 3v2H6v-2l4-3z"/></svg></span>':'')
      +'<span class="lbl"'+(nick?' dir="auto"':'')+'>'+esc(main)+'</span>'
      +(unr(s)?'<span class="unr" title="'+esc(tr('New reply'))+'" aria-label="'+esc(tr('New reply'))+'"></span>':'')
      +(!inGroup&&!nick&&s.title?'<span class="ttl">'+esc(s.title)+'</span>':'')
      +(s.nag?'<span class="abadge">'+(s.nrun?'<span class="dot run"></span>':'')+'<bdi>'+esc(tr(s.nag+' agent'+(s.nag>1?'s':'')))+'</bdi></span>':'')
      +(s.tok?'<span class="tok">'+fmtTok(s.tok)+'</span>':'');
    el.title=main+(!inGroup&&!nick&&s.title&&s.title!==main?' — '+s.title:'');   // full name when cut with …
    el.dataset.sid=s.sid; if (SB) SB.row(el, s, inGroup, unr(s));
    if (window.TabActions){   // × close (hide; comes back on new activity), middle-click, double-click = rename
      const x=document.createElement('span'); x.className='tclose'; x.setAttribute('role','button'); x.tabIndex=-1;
      x.setAttribute('aria-label', tr('Close tab'));
      x.title=tr(s.open||s.busy ? 'Hides the tab — the terminal keeps running' : 'Close tab');
      x.innerHTML='<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
      x.onclick=e=>{ e.stopPropagation(); e.preventDefault(); TabActions.close(s.sid); };
      x.onmousedown=e=>e.stopPropagation();
      el.appendChild(x);
      el.onauxclick=e=>{ if (e.button===1){ e.preventDefault(); TabActions.close(s.sid); } };
      el.addEventListener('mousedown', e=>{ if (e.button===1) e.preventDefault(); });
      el.ondblclick=e=>{ if (e.target.closest('.lbl')){ e.preventDefault(); TabActions.rename(s.sid); } };
      el.addEventListener('keydown', e=>{ if ((e.key==='Delete'||e.key==='Backspace') && e.target===el){ e.preventDefault(); TabActions.close(s.sid); } else if (e.key==='F2' && e.target===el){ e.preventDefault(); TabActions.rename(s.sid); } });
    }
    // no color dot on session tabs any more (right-click still opens the tab menu)
    el.title=(s.open?'':tr('Closed — reopen it from Projects (⌘K)')+'\n')+(s.title?s.title+'\n':'')+(s.cwd?s.cwd+'\n':'')+s.sid+' · '+(s.tok||0).toLocaleString('en')+' '+tr('output tokens')+'\n'+tr('Right-click: rename, pin, hide, export');
    // left click: inactive tab = switch; active tab = its menu, under the tab (after 250 ms, so a
    // double-click on the name can still rename). Enter / Space on the focused active tab opens it at once.
    let chev=null;
    const openTabMenu=()=>{ const r=el.getBoundingClientRect(), rtl=getComputedStyle(el).direction==='rtl' || document.body.classList.contains('rtlui');
      TM.tabMenu(s.sid, rtl ? r.right : r.left, r.bottom+4);
      const m=document.querySelector('.tmenu'); if (m && rtl) m.style.left=Math.max(8, r.right-m.offsetWidth)+'px';
      if (chev) chev.setAttribute('aria-expanded','true'); };
    if (TM && s.sid===current){
      chev=document.createElement('span'); chev.className='tchev'; chev.setAttribute('role','button'); chev.tabIndex=-1;
      chev.setAttribute('aria-haspopup','menu'); chev.setAttribute('aria-expanded','false'); chev.setAttribute('aria-label', tr('Tab menu'));
      chev.innerHTML='<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
      const lb=el.querySelector('.lbl'); (lb && lb.parentNode===el && lb.nextSibling) ? el.insertBefore(chev, lb.nextSibling) : el.appendChild(chev);   // sidebar rows: .lbl is nested, chevron goes at the end
      el.setAttribute('aria-haspopup','menu');
    }
    el.onclick=e=>{
      if (s.sid!==current || !TM){ switchTo(s.sid); return; }
      clearTimeout(el._mt);
      if (TM.menuFor && TM.menuFor()===s.sid){ TM.closeMenu(); return; }
      if ((TM.justClosed && TM.justClosed(s.sid)) || e.detail>1) return;
      // a plain mouse click on the tab never opens the menu (it felt like a surprise right-click);
      // only the ▾ chevron or the keyboard (Enter/Space, detail 0) do
      if (e.detail===0 || e.target.closest('.tchev')) openTabMenu();
    };
    el.addEventListener('dblclick', ()=>clearTimeout(el._mt));
    el.oncontextmenu=e=>{ if(!TM) return; e.preventDefault(); TM.tabMenu(s.sid, e.clientX, e.clientY); };
    return el;
  };
  // hidden tabs stay out of the bar (the one you are viewing stays); pinned tabs come first, outside groups
  const shownTabs=SM ? sessions.filter(s=>!SM.offBar(s.sid) || s.sid===current) : sessions;
  const pinTabs=SM ? shownTabs.filter(s=>SM.pinned(s.sid)) : [], restTabs=SM ? shownTabs.filter(s=>!SM.pinned(s.sid)) : shownTabs;
  pinTabs.map(s=>({tab:s})).concat(TM ? TM.layout(restTabs, sessions) : restTabs.map(s=>({tab:s}))).forEach(it=>{
    if (it.tab){ bar.appendChild(mkTab(it.tab,false)); return; }
    const wrap=document.createElement('div'); wrap.className='tgwrap'+(it.info.folded?' folded':''); wrap.style.setProperty('--gc',TM.groupColor(it.group));
    const chip=document.createElement('button'); chip.className='tabgrp'; chip.dataset.g=it.group;
    const busy=it.tabs.some(x=>x.busy), un=it.tabs.some(unr), hasCur=it.tabs.some(x=>x.sid===current);
    chip.setAttribute('aria-expanded', String(!it.info.folded));
    chip.innerHTML='<span class="tg-n">'+esc(it.name)+'</span>'+(it.info.folded?'<span class="tg-c">'+it.tabs.length+'</span>':'')
      +(it.info.folded&&busy?'<span class="dot busy"></span>':'')+(it.info.folded&&un?'<span class="unr"></span>':'');
    if (SB) SB.head(chip, it, busy, un);
    if (TM.colorKit) TM.colorKit(chip, TM.groupColor(it.group), (x,y)=>TM.groupMenu(it.group, x, y));
    chip.title=it.group+'\n'+tr('Click: fold / unfold · Right-click: name and color');
    chip.onclick=()=>TM.toggle(it.group);
    chip.oncontextmenu=e=>{ e.preventDefault(); TM.groupMenu(it.group, e.clientX, e.clientY); };
    wrap.appendChild(chip);
    if (window.TabActions && TabActions.newIn){   // + : start a new session in this project
      const add=document.createElement('button'); add.className='tg-new'; add.type='button';
      add.title=tr('New session in this project'); add.setAttribute('aria-label', tr('New session in this project')+': '+it.name);
      add.innerHTML='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
      add.onclick=e=>{ e.stopPropagation(); TabActions.newIn(it.group, add); };
      wrap.appendChild(add);
    }
    it.tabs.forEach(s=>{ if (!it.info.folded || s.sid===current) wrap.appendChild(mkTab(s,true)); });
    bar.appendChild(wrap);
  });
  if (SB && SB.after) SB.after(bar); }
  // stats pills are drawn by js/ui/topbar.js
}
// "N done" list: every agent of the session, with a filter box
function agentsPop(btn, chipsHtml){
  const old=document.querySelector('.apop'); if (old){ old.remove(); if (old._btn===btn) return; }
  const p=document.createElement('div'); p.className='apop'; p._btn=btn; p.setAttribute('role','menu'); p.setAttribute('data-ui','');
  p.innerHTML='<input class="ap-q" dir="auto" placeholder="'+esc(tr('Filter agents…'))+'"><div class="ap-list">'+chipsHtml+'</div>';
  document.body.appendChild(p);
  const r=btn.getBoundingClientRect(), w=p.offsetWidth;
  p.style.top=(r.bottom+6)+'px'; p.style.left=Math.max(8, Math.min(r.left, innerWidth-w-8))+'px';
  const close=()=>{ p.remove(); document.removeEventListener('mousedown',out,true); document.removeEventListener('keydown',key,true); };
  const out=e=>{ if (!p.contains(e.target) && e.target!==btn && !btn.contains(e.target)) close(); };
  const key=e=>{ if (e.key==='Escape'){ e.stopPropagation(); close(); } };
  setTimeout(()=>{ document.addEventListener('mousedown',out,true); document.addEventListener('keydown',key,true); },0);
  p.querySelectorAll('.achip').forEach(b=>b.onclick=()=>{ close(); setView(b.dataset.key); });
  const q=p.querySelector('.ap-q'); q.focus();
  q.oninput=()=>{ const v=q.value.toLowerCase(); p.querySelectorAll('.achip').forEach(b=>b.hidden=!!v && !b.textContent.toLowerCase().includes(v)); };
  q.onkeydown=e=>{ e.stopPropagation(); if (e.key==='Escape') close(); if (e.key==='Enter'){ const f=[...p.querySelectorAll('.achip')].find(b=>!b.hidden); if (f) f.click(); } };
}
// agents strip: fade the edges that have more chips hidden; mouse wheel scrolls sideways
function agentsEdges(el){
  const upd=()=>{ const max=el.scrollWidth-el.clientWidth; el.classList.toggle('fl', el.scrollLeft>2); el.classList.toggle('fr', el.scrollLeft<max-2); };
  if (!el._edges){ el._edges=1; el.addEventListener('scroll',upd,{passive:true}); addEventListener('resize',upd);
    el.addEventListener('wheel',e=>{ if (Math.abs(e.deltaY)>Math.abs(e.deltaX) && el.scrollWidth>el.clientWidth){ e.preventDefault(); el.scrollLeft+=e.deltaY; } },{passive:false}); }
  upd();
}
function renderAgents(){
  const el=document.getElementById('agents'), rows=agentRows();
  const cur=sessions.find(s=>s.sid===current)||{};
  // agents known to exist but their list is not loaded yet: hold the strip's space with placeholders
  if (!agents[current] && cur.nag){ el.classList.add('show'); setHTML(el, skelAgents(cur.nag)); return; }
  const wasSkel=!!el.querySelector('.sk-achip');
  el.classList.toggle('show', rows.length>0); if (!rows.length){ setHTML(el,''); return; }
  if (wasSkel) fadeIn(el);
  const nRun=rows.filter(r=>r.running).length;
  // running first, then newest first
  const order=rows.slice().sort((a,b)=>(b.running-a.running)||(b.mtime-a.mtime));
  const ago=fmtAgo;
  const CHECK='<svg class="ack" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const chip=r=>{
    const k=current+'.agent-'+r.aid, st=r.running?'run':(r.fin?'fin':'idle');
    const tip=r.desc+'\n'+[r.type,r.model].filter(Boolean).join(' · ')+'\n'+tr((r.tools||0)+' tools')+' · '+(r.tok||0).toLocaleString('en')+' '+tr('tok')+' · '+ago(r.mtime);
    return '<button class="achip st-'+st+(view===k?' on':'')+'" data-key="'+esc(k)+'" title="'+esc(tip)+'">'
      +(st==='run'?'<span class="dot busy agent"></span>':st==='fin'?CHECK:'<span class="dot"></span>')
      +'<span class="d">'+esc(r.desc)+'</span><span class="n">'+fmtTok(r.tok)+'</span></button>';
  };
  // compact: Main + running agents + the one you're viewing; the rest live in the "done" list
  const vis=order.filter(r=>r.running || view===current+'.agent-'+r.aid);
  const rest=order.length-vis.length;
  let h='<button class="achip main'+(view===current?' on':'')+'" data-key="'+esc(current)+'"><span class="dot'+(Date.now()/1000-cur.mtime<15?' live':'')+'"></span><span class="d">Main</span></button>';
  vis.forEach(r=>{ h+=chip(r); });
  if (rest) h+='<button class="achip amore" aria-haspopup="menu" title="'+esc(tr('All agents of this session'))+'">'+CHECK+'<span class="d" dir="auto">'+rest+' '+tr(order.length-nRun===rest?'done':'more')+'</span>'
    +'<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>';
  el._allChips=order.map(chip).join('');
  if (setHTML(el,h)){
    el.querySelectorAll('.achip[data-key]').forEach(b=>b.onclick=()=>setView(b.dataset.key));
    const more=el.querySelector('.amore'); if (more) more.onclick=e=>{ e.stopPropagation(); agentsPop(more, el._allChips); };
    agentsEdges(el);
  }
}

// ---------- skeletons (grey shimmer placeholders while something loads) ----------
const skLine = w => '<div class="sk sk-line" style="width:'+w+'%"></div>';
// fade real content in once, right after it replaced a skeleton
function fadeIn(el){ el.classList.remove('sk-done'); void el.offsetWidth; el.classList.add('sk-done'); clearTimeout(el._fd); el._fd=setTimeout(()=>el.classList.remove('sk-done'),300); }
// text direction for placeholder lines: the direction the last real prompt used, else the UI direction
function skDir(){ const p=document.querySelector('#turns .prompt:not(.sk-blk) .md'); return (p && p.getAttribute('dir')) || (typeof lang!=='undefined' && lang==='en' ? 'ltr' : 'rtl'); }
// one prompt card + one Claude reply, built from the real .prompt / .resp boxes so sizes match
function skelPrompt(ws, dir){
  const agentView = view && view!==current;
  return '<div class="blk prompt sk-blk"><div class="head"><span class="sk sk-who"'+(agentView?' style="width:96px"':'')+'></span><span class="sk sk-time"></span></div>'
    + '<div class="md sk-md" dir="'+dir+'">'+ws.map(skLine).join('')+'</div></div>';
}
function skelResp(ws, tools, dir){
  const row = w => '<div class="row tool item"><div class="sum"><span class="chev"></span><span class="sk sk-badge"></span><span class="sk sk-t" style="width:'+w+'%"></span></div></div>';
  return '<div class="blk resp sk-blk"><div class="head"><span class="sk sk-who"></span><span class="sk sk-time"></span></div>'
    + '<div class="item txt"><div class="md sk-md" dir="'+dir+'">'+ws.map(skLine).join('')+'</div></div>'
    + Array.from({length:tools},(_,i)=>row(30+((i*23)%30))).join('') + '</div>';
}
function skelTurns(){
  const d=skDir();
  return '<div class="sk-wrap" aria-busy="true" aria-label="Loading">'
    + skelPrompt([70,45],d) + skelResp([96,88,92,60],2,d) + skelPrompt([55],d) + skelResp([90,94,72],1,d)
    + '</div>';
}
// tab-shaped / agent-chip-shaped placeholders
function skelAgents(n){
  const zw='<span class="d">&#8203;</span>';   // zero-width text keeps the real line height
  let h='<span class="achip main sk-achip"><span class="dot"></span><span class="sk sk-b" style="--w:34px"></span>'+zw+'</span>';
  for (let i=0;i<Math.min(n,4);i++) h+='<span class="achip sk-achip sk-in"><span class="dot"></span><span class="sk sk-b" style="--w:'+(70+((i*41)%60))+'px"></span>'+zw+'</span>';
  return h;
}
// file modal: line-number gutter + code lines, same grid as .lmfile
function skelCode(n){
  let g='', s='';
  for (let i=0;i<n;i++){ g+='<div class="r"><span class="sk"></span></div>'; const w=(i%7===6)?0:12+((i*37)%62);
    s+='<div class="r">'+(w?'<span class="sk" style="width:'+w+'%;margin-left:'+((i%3)*4)+'%"></span>':'')+'</div>'; }
  return '<div class="lmfile sk-file sk-in" aria-busy="true" aria-label="Loading"><div class="gut">'+g+'</div><div class="src">'+s+'</div></div>';
}
// link preview: site row, title, description, note, button (same .lcard box)
function skelLinkCard(){
  return '<div class="lcard sk-lcard sk-in" aria-busy="true" aria-label="Loading"><div class="lcbody">'
    + '<div class="lcsite"><span class="sk sk-fav"></span><span class="sk sk-b"></span></div>'
    + '<div class="r rt"><span class="sk" style="width:72%"></span></div>'
    + '<div class="r rd"><span class="sk" style="width:96%"></span></div><div class="r rd"><span class="sk" style="width:64%"></span></div>'
    + '<div class="r rw"><span class="sk" style="width:48%"></span></div>'
    + '<div class="sk sk-btn"></div></div></div>';
}

