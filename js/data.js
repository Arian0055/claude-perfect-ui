// claude-rtl-viewer · polling session files
// Plain script (no build). Files share globals and load in order from index.html.
// ---------- data ----------
async function fetchText(path){
  try { const r=await fetch(path+'?_='+Date.now(),{cache:'no-store'}); return r.ok ? await r.text() : null; } catch(e){ return null; }
}
async function loadIndex(){
  const txt=await fetchText('sessions/index.tsv'); if (txt===null) return;
  sessions=txt.trim().split('\n').filter(Boolean).map(l=>{
    const [sid,label,mtime,tok,last,ctx,nag,nrun,title,cwd,busy,phase,since]=l.split('\t');
    return { sid, label:label||sid.slice(0,8), mtime:+mtime||0, tok:+tok||0, last:+last||0, ctx:+ctx||0, nag:+nag||0, nrun:+nrun||0, title:title||'', cwd:cwd||'', busy:busy==='1', phase:phase||'', since:+since||0 };
  }).sort((a,b)=>b.mtime-a.mtime);
  if (autoNav){
    const act=(await fetchText('sessions/active.txt'))?.trim(); const row=act && sessions.find(s=>s.sid===act);
    if (row){
      const stamp=act+':'+row.mtime, curRow=current && sessions.find(s=>s.sid===current);
      const curFresh=curRow && (Date.now()/1000 - curRow.mtime) < JUMP_GUARD_SEC;
      if (stamp!==lastActive){ lastActive=stamp; if (act!==current && !curFresh) switchTo(act); }
    }
  }
  if (!current && sessions.length) switchTo(sessions[0].sid);
  if (current && !sessions.find(s=>s.sid===current) && sessions.length) switchTo(sessions[0].sid);
  await loadAgents();
  buildTabs(); renderAgents();
}
async function loadAgents(){
  const cur=sessions.find(s=>s.sid===current);
  if (!cur || !cur.nag){ agents[current]=[]; return; }
  const txt=await fetchText('sessions/'+current+'.agents.tsv'); if (txt===null) return;
  const now=Date.now()/1000;
  const changed = loadAgents.last?.[current] !== txt;
  (loadAgents.last ||= {})[current] = txt;
  if (changed) setTimeout(()=>{ if (cache[view]) renderWindow(view); }, 0);   // Open buttons / status dots
  agents[current]=txt.trim().split('\n').filter(Boolean).map(l=>{
    const [aid,desc,type,model,mtime,fin,tok,tools,tid]=l.split('\t');
    return { aid, desc, type, model, mtime:+mtime, fin:fin==='1', tok:+tok||0, tools:+tools||0, tid, running:fin!=='1' && now-(+mtime)<60 };
  });
}
async function loadCurrent(){
  if (!view) return;
  const key=view, md=await fetchText('sessions/'+key+'.md'); if (md===null || key!==view) return;
  let c=cache[key]; if (!c) c=cache[key]={ raw:null, blocks:[], shown:0 };
  if (md===c.raw) return;
  const first=c.raw===null, prev=c.blocks.length;
  c.raw=md; c.blocks=buildBlocks(parseEvents(md));
  if (first){ c.shown=Math.min(c.blocks.length,PAGE()); renderWindow(key,'bottom'); return; }
  const grew=c.blocks.length-prev;
  if (grew>0){ if (!autoScroll && !atBottom()) newCnt+=grew; c.shown=Math.min(c.blocks.length, c.shown+grew); renderWindow(key,null,grew); paintDock(); }
  else { if (c.blocks.length<c.shown) c.shown=Math.min(c.blocks.length,PAGE()); renderWindow(key); }
}
async function tick(){ await loadIndex(); await loadCurrent(); paintWorking(); }
