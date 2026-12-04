// claude-rtl-viewer · icons, tool rows, blocks, render window, tabs/agents/meta
// Plain script (no build). Files share globals and load in order from index.html.
// ---------- icons + tool families ----------
const P = {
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
  if (openState.has(k) ? openState.get(k) : defOpen){ d.open=true; fill(); }
  d.addEventListener('toggle',()=>{ openState.set(k,d.open); if(d.open) fill(); });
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
function renderResp(blk, isTailBlock){
  const div=document.createElement('div'); div.className='blk resp';
  div.innerHTML=headHtml('Claude','', 'spark', blk.items[0].ts, respStats(blk.items));
  const items=blk.items; const G=CFG.group_tools||4;
  for (let i=0;i<items.length;){
    const e=items[i];
    if (e.role==='assistant'){
      const w=document.createElement('div'); w.className='item txt'; w.appendChild(renderMd(e.body, view+':'+e.i)); div.appendChild(w); i++; continue;
    }
    let j=i; while(j<items.length && items[j].role!=='assistant') j++;
    const run=items.slice(i,j);
    // answers to questions always visible; long runs fold into one group row
    if (run.length>=G){ const g=toolGroup(run, isTailBlock && j===items.length); g.classList.add('item'); div.appendChild(g); }
    else run.forEach(r=>{ const n=toolRow(r); n.classList.add('item'); div.appendChild(n); });
    i=j;
  }
  return div;
}
function renderPrompt(blk){
  const e=blk.ev, isAgentView=view!==current;
  const div=document.createElement('div'); div.className='blk prompt';
  div.innerHTML=headHtml(isAgentView?'Task from lead':'You','', isAgentView?'bot':'user', e.ts, e.a.kind==='queued'?'<span class="stat" title="You sent this while Claude was still working">sent mid-turn</span>':'');
  const pm=renderMd(e.body, view+':'+e.i, undefined, true); div.appendChild(pm);   // keep my line breaks
  if (blk.imgs){ const th=document.createElement('div'); th.className='thumbs'; th.dir=pm.getAttribute('dir')||'rtl'; blk.imgs.forEach(im=>{ const m=renderMd(im.body, view+':'+im.i); m.dir=th.dir; th.appendChild(m); }); div.appendChild(th); }
  const long = e.body.length>1400 || e.body.split('\n').length>22;
  if (long){
    const k=view+':'+e.i+':more'; const open=!!openState.get(k);
    div.classList.toggle('clamp', !open);
    const b=document.createElement('button'); b.className='more'; b.textContent=open?'Show less':'Show more';
    b.onclick=()=>{ const o=!openState.get(k); openState.set(k,o); div.classList.toggle('clamp',!o); b.textContent=o?'Show less':'Show more'; };
    div.appendChild(b);
  }
  return div;
}
// subagent hand-back / peer message -> clean report text
function parseAgentMsg(body){
  let b=body.replace(/^\s*Another Claude session sent a message:\s*/,'');
  const m=b.match(/<agent-message\b([^>]*)>([\s\S]*?)(?:<\/agent-message>|$)/);
  let from='', inner=b;
  if (m){ from=(m[1].match(/from="([^"]*)"/)||[])[1]||''; inner=m[2]; }
  const hand=/^\s*\[Subagent hand-back\]/.test(inner);
  inner=inner.replace(/^\s*\[Subagent hand-back\][\s\S]*?The report follows:[^\n]*\n/,'');
  inner=inner.split('\n').map(l=>l.replace(/^  /,'')).join('\n').trim();
  return { from, hand, text:inner };
}
function firstLine(md){ return (md.split('\n').find(l=>l.trim() && !/^```/.test(l))||'').replace(/[*_`#>]/g,'').trim().slice(0,170); }
function renderChip(blk){
  const e=blk.ev, b=e.body;
  if (blk.type==='status'){ const d=document.createElement('div'); d.className='status'; d.textContent=b.trim().replace(/^\[|\]$/g,''); return d; }
  if (blk.type==='image'){
    if (/!\[/.test(b)){ const d=document.createElement('div'); d.className='blk thumbs'; d.appendChild(renderMd(b, view+':'+e.i)); return d; }
    const path=(b.match(/source:\s*([^\]]+)/i)||[])[1]||''; const name=path.trim().split('/').pop()||'image';
    const d=plainRow('chip', badge('ask','search','Image')+'<span class="ttl">'+(path?'<a class="imglink" href="#" data-file="'+esc(path.trim())+'">'+esc(name)+'</a>':esc(name))+'</span>');
    return d;
  }
  if (blk.type==='agentmsg'){
    const p=parseAgentMsg(b); const row=agentById(p.from||e.a.from);
    const who=(row&&row.desc)||e.a.name||'agent';
    const sum=badge('agent','bot',p.hand?'Agent report':'Agent message')+'<span class="x" style="color:var(--text-2)">'+esc(who)+'</span>'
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
function renderWindow(key, keepScroll, newCount){
  const c=cache[key]; if (!c) return;
  const prevBottom = autoScroll && atBottom(), prevTop = scroller.scrollTop;
  turnsEl.innerHTML='';
  document.body.classList.toggle('is-agentview', key!==current);
  const start=Math.max(0, c.blocks.length - c.shown), firstNew=c.blocks.length-(newCount||0);
  if (!c.blocks.length) turnsEl.innerHTML='<div class="empty">No messages yet.</div>';
  for (let i=start;i<c.blocks.length;i++){
    const n=renderBlock(c.blocks[i], i===c.blocks.length-1);
    if (i>=firstNew) n.classList.add('is-new');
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
    +'<div class="vt"><b class="nm">'+esc(r.desc||aid)+'</b><span class="mt">'+[r.running?'running':(r.fin?'finished':'idle'), r.type, r.model, fmtTok(r.tok)+' tok', (r.tools||0)+' tools'].filter(Boolean).map(esc).join(' · ')+'</span></div>'
    +'<button class="btn" id="backMain">← Main</button></div>';
  document.getElementById('backMain').onclick=()=>setView(current);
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
  else { turnsEl.innerHTML=skelTurns(); olderWrap.classList.remove('show'); renderViewbar(); }
  buildTabs(); renderAgents(); paintWorking(); loadCurrent();
}
function switchTo(sid){ current=sid; setView(sid); }

// ---------- tabs, agents strip, meta ----------
// set innerHTML only when it changed, so hover/tooltips survive the 1s polling
function setHTML(el,h){ if (el._h!==h){ el._h=h; el.innerHTML=h; return true; } return false; }
function buildTabs(){
  const bar=document.getElementById('tabs');
  const now=Date.now()/1000;
  const sig=JSON.stringify([current, sessions.map(s=>[s.sid,s.label,s.title,s.nag,s.nrun,s.tok,now-s.mtime<15,s.busy])]);
  if (bar._sig!==sig){ bar._sig=sig; bar.innerHTML='';
  sessions.forEach(s=>{
    const el=document.createElement('button'); el.className='tab'+(s.sid===current?' on':'');
    el.innerHTML='<span class="dot'+(s.busy?' busy':(now-s.mtime<15?' live':''))+'"></span><span class="lbl">'+esc(s.label)+'</span>'
      +(s.title?'<span class="ttl">'+esc(s.title)+'</span>':'')
      +(s.nag?'<span class="abadge">'+(s.nrun?'<span class="dot run"></span>':'')+s.nag+' agent'+(s.nag>1?'s':'')+'</span>':'')
      +(s.tok?'<span class="tok">'+fmtTok(s.tok)+'</span>':'');
    el.title=(s.title?s.title+'\n':'')+s.sid+' · '+(s.tok||0).toLocaleString()+' output tokens';
    el.onclick=()=>{ switchTo(s.sid); };
    bar.appendChild(el);
  }); }
  const cur=sessions.find(s=>s.sid===current); const m=document.getElementById('meta');
  if (!cur){ setHTML(m, sessions.length+' live sessions'); return; }
  setHTML(m, '<span class="tip-l" data-tip="Tokens Claude wrote since your last prompt (the current or last answer)."><span class="k">Last reply </span><span class="v hot">'+fmtTok(cur.last)+'</span></span>'
    +'<span data-tip="All tokens Claude wrote in this session."><span class="k">Total out </span><span class="v">'+fmtTok(cur.tok)+'</span></span>'
    +'<span class="tip-r" data-tip="How much of the context window the last turn used (what Claude reads each turn)."><span class="k">Context </span><span class="v">'+fmtTok(cur.ctx)+'</span></span>');
}
function renderAgents(){
  const el=document.getElementById('agents'), rows=agentRows();
  el.classList.toggle('show', rows.length>0); if (!rows.length){ setHTML(el,''); return; }
  const cur=sessions.find(s=>s.sid===current)||{};
  let h='<button class="achip main'+(view===current?' on':'')+'" data-key="'+esc(current)+'"><span class="dot'+(Date.now()/1000-cur.mtime<15?' live':'')+'"></span><span class="d">Main</span></button>';
  rows.slice().reverse().forEach(r=>{
    const k=current+'.agent-'+r.aid;
    h+='<button class="achip'+(view===k?' on':'')+'" data-key="'+esc(k)+'" title="'+esc(r.type+' · '+r.model)+'"><span class="dot '+(r.running?'run':(r.fin?'fin':''))+'"></span>'
      +'<span class="d">'+esc(r.desc)+'</span><span class="n">'+fmtTok(r.tok)+'</span></button>';
  });
  if (setHTML(el,h)) el.querySelectorAll('.achip').forEach(b=>b.onclick=()=>setView(b.dataset.key));
}

// ---------- skeletons (grey shimmer placeholders while something loads) ----------
const skLine = w => '<div class="sk sk-line" style="width:'+w+'%"></div>';
function skelTurns(){
  const resp = ws => '<div class="sk-resp"><div class="sk sk-head"></div>'+ws.map(skLine).join('')+'</div>';
  return '<div class="sk-wrap" aria-busy="true" aria-label="Loading">'
    + '<div class="sk-prompt"><div class="sk sk-head"></div>'+skLine(70)+skLine(45)+'</div>'
    + resp([96,88,92,60]) + '<div class="sk-prompt"><div class="sk sk-head"></div>'+skLine(55)+'</div>' + resp([90,94,72])
    + '</div>';
}
function skelCode(n){ let h='<div class="sk-code" aria-busy="true">'; for(let i=0;i<n;i++) h+=skLine(25+((i*37)%65)); return h+'</div>'; }

// ---------- "Claude is working" row under the last message ----------
const PHASE = { thinking:'Thinking…', writing:'Writing…' };
function fmtElapsed(s){ s=Math.max(0,Math.floor(s)); return s<60 ? s+'s' : Math.floor(s/60)+'m '+(s%60)+'s'; }
function paintWorking(){
  const el=document.getElementById('working'); if(!el) return;
  const s=sessions.find(x=>x.sid===current);
  const on = !!(s && s.busy && view===current && cache[view] && cache[view].raw!==null);
  if (el.hidden===on) el.hidden=!on;
  if (!on) return;
  const ph=s.phase||'thinking', tool=ph.startsWith('tool:') ? ph.slice(5) : '';
  const label = tool ? tr('Running')+' '+tool+'…' : tr(PHASE[ph]||'Thinking…');
  const secs = s.since ? fmtElapsed(Date.now()/1000 - s.since) : '';
  const html='<span class="wk-orb" aria-hidden="true"><i></i><i></i><i></i></span><span class="wk-lbl">'+esc(label)+'</span>'
    +(secs?'<span class="wk-time">'+secs+'</span>':'')
    +(tool?'':'<div class="wk-sk">'+skLine(82)+skLine(64)+'</div>');
  if (el._h!==html){ el._h=html; el.innerHTML=html; }
}
setInterval(paintWorking, 1000);
