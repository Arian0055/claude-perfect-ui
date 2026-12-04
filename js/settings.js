// claude-rtl-viewer · settings panel, keyboard shortcuts, top bar auto-hide
// Plain script (no build). Files share globals and load in order from index.html.
// ---- settings (all saved in localStorage) ----
var showTok=true, showTime=true, showSys=true, groupTools=true, autoHide=true, collapseCode=true, expandReports=false, lineH='normal', pageSize=10;
const DEFAULTS={ autoNav:true, autoScroll:true, showTools:true, wide:false, fontSize:17, showTok:true, showTime:true, showSys:true,
  groupTools:true, autoHide:true, collapseCode:true, expandReports:false, lineH:'normal', pageSize:10, lang:'fa' };
const SWITCHES={
  swMsg:[
    ['showTools','Tool calls','Bash, Edit, Read… rows. Key: T'],
    ['groupTools','Group long tool runs','4+ calls in a row fold into one row'],
    ['showTok','Token counts','Per reply, top bar, tabs and agents'],
    ['showTime','Times','Clock time on each message'],
    ['showSys','System notes','Skill loaded, context summary, system lines'],
    ['collapseCode','Fold code blocks','Code starts closed; click to open',1],
    ['expandReports','Open agent reports','Show agent reports expanded',1],
  ],
  swBeh:[
    ['autoNav','Follow active session','Jump to whichever session replied last'],
    ['autoScroll','Stick to latest','Keep the newest message in view'],
    ['autoHide','Hide top bar on scroll','Bar hides while you scroll down'],
  ],
};
const RERENDER=new Set(['groupTools','collapseCode','expandReports','pageSize']);
function saveSettings(){ const o={}; Object.keys(DEFAULTS).forEach(k=>o[k]=window[k]); try{ localStorage.setItem('faview', JSON.stringify(o)); }catch(e){} }
function loadSettings(){ try{ const s=JSON.parse(localStorage.getItem('faview')||'null'); if(!s) return;
  Object.keys(DEFAULTS).forEach(k=>{ if (s[k]!==undefined && typeof s[k]===typeof DEFAULTS[k]) window[k]=s[k]; }); }catch(e){} }
function setOpt(k,v){
  window[k]=v; if (k==='autoScroll'){ paintLock(); if(v) scroller.scrollTop=scroller.scrollHeight; }
  if (k==='autoNav' && v) lastActive=null;
  paintBtns(); saveSettings();
  if (RERENDER.has(k) && cache[view]){ if (k==='pageSize') cache[view].shown=Math.max(cache[view].shown, Math.min(cache[view].blocks.length,pageSize)); renderWindow(view,'keep'); }
}
function buildSwitches(){
  Object.entries(SWITCHES).forEach(([box,list])=>{
    document.getElementById(box).innerHTML=list.map(([k,l,d])=>
      '<div class="srow"><span class="st"><b>'+esc(l)+'</b><small>'+esc(d)+'</small></span>'
      +'<button class="switch" role="switch" aria-checked="false" aria-label="'+esc(l)+'" data-k="'+k+'"></button></div>').join('');
  });
  document.querySelectorAll('#setPop .switch').forEach(b=>b.onclick=()=>setOpt(b.dataset.k, !window[b.dataset.k]));
}
function paintBtns(){
  const set=(id,v)=>{ const e=document.getElementById(id); if(e) e.setAttribute('aria-pressed', v?'true':'false'); };
  set('btnNav',autoNav); set('wRead',!wide); set('wWide',wide);
  set('lhC',lineH==='tight'); set('lhN',lineH==='normal'); set('lhA',lineH==='airy');
  set('lgFa',lang==='fa'); set('lgAr',lang==='ar'); set('lgEn',lang==='en'); applyLang();
  set('pg10',pageSize===10); set('pg20',pageSize===20); set('pg50',pageSize===50);
  document.querySelectorAll('#setPop .switch').forEach(b=>b.setAttribute('aria-checked', window[b.dataset.k]?'true':'false'));
  const B=document.body.classList;
  B.toggle('notools',!showTools); B.toggle('wide',wide); B.toggle('notok',!showTok); B.toggle('notime',!showTime); B.toggle('nosys',!showSys);
  const R=document.documentElement.style;
  R.setProperty('--md-font', fontSize+'px');
  R.setProperty('--lh-rtl', {tight:1.7, normal:1.9, airy:2.15}[lineH]||1.9);
  R.setProperty('--lh-ltr', {tight:1.5, normal:1.68, airy:1.9}[lineH]||1.68);
  CFG.group_tools = groupTools ? 4 : 1e9; CFG.page_size = pageSize; CFG.collapse_code = collapseCode;
  document.getElementById('fontVal').textContent=fontSize;
  document.getElementById('fontDec').disabled = fontSize<=13; document.getElementById('fontInc').disabled = fontSize>=26;
}
function toggleSettings(force, focusKeys){
  const p=document.getElementById('setPop'), b=document.getElementById('btnSet');
  const on = force===undefined ? !p.classList.contains('show') : force;
  p.classList.toggle('show',on); b.setAttribute('aria-expanded',on); b.classList.toggle('tipoff',on);
  if (on){ document.querySelector('header.top').classList.remove('hide'); if (focusKeys) document.getElementById('spKeys').scrollIntoView({block:'nearest'}); }
}
function setFont(n){ fontSize=Math.max(13,Math.min(26,n)); paintBtns(); saveSettings(); }
function jumpPrompt(dir){
  const ps=[...turnsEl.querySelectorAll('.prompt')]; if(!ps.length) return;
  const base=scroller.getBoundingClientRect().top, cur=scroller.scrollTop;
  const hh=document.querySelector('header.top').offsetHeight;
  const pos=p=>cur + p.getBoundingClientRect().top - base - hh - 14;  // scrollTop that puts p just under the bar
  const t = dir>0 ? ps.find(p=>pos(p)>cur+8) : [...ps].reverse().find(p=>pos(p)<cur-8);
  if (!t){ flash(dir>0?'No newer prompt':'No older prompt — use “Show older”'); return; }
  autoScroll=false; paintLock(); scroller.scrollTo({top:pos(t),behavior:'smooth'});
  t.classList.remove('ping'); void t.offsetWidth; t.classList.add('ping');
}
function flash(msg){
  let el=document.getElementById('toast'); if(!el){ el=document.createElement('div'); el.id='toast'; el.setAttribute('role','status'); document.body.appendChild(el); }
  el.textContent=msg; el.classList.add('show'); clearTimeout(flash.t); flash.t=setTimeout(()=>el.classList.remove('show'),1600);
}
function initControls(){
  const flip=(k,after)=>()=>{ window[k]=!window[k]; after&&after(); paintBtns(); saveSettings(); };
  buildSwitches();
  document.getElementById('btnNav').onclick=()=>setOpt('autoNav',!autoNav);
  document.getElementById('wRead').onclick=()=>setOpt('wide',false);
  document.getElementById('wWide').onclick=()=>setOpt('wide',true);
  [['lhC','tight'],['lhN','normal'],['lhA','airy']].forEach(([id,v])=>document.getElementById(id).onclick=()=>setOpt('lineH',v));
  [10,20,50].forEach(n=>document.getElementById('pg'+n).onclick=()=>setOpt('pageSize',n));
  [['lgFa','fa'],['lgAr','ar'],['lgEn','en']].forEach(([id,v])=>document.getElementById(id).onclick=()=>setOpt('lang',v));
  document.getElementById('btnSet').onclick=(e)=>{ e.stopPropagation(); toggleSettings(); };
  document.getElementById('setClose').onclick=()=>toggleSettings(false);
  document.getElementById('setReset').onclick=()=>{ Object.entries(DEFAULTS).forEach(([k,v])=>window[k]=v); paintLock(); paintBtns(); saveSettings(); if(cache[view]) renderWindow(view,'keep'); flash('Settings reset'); };
  document.addEventListener('click',e=>{ if(!e.target.closest('.setwrap')) toggleSettings(false); });
  document.getElementById('fontVal').onclick=()=>setFont(17);
  document.getElementById('btnLock').onclick=()=>setOpt('autoScroll',!autoScroll);
  document.getElementById('fontInc').onclick=()=>setFont(fontSize+1);
  document.getElementById('fontDec').onclick=()=>setFont(fontSize-1);
  olderBtn.onclick=()=>{ const c=cache[view]; if(!c) return; const h=scroller.scrollHeight, t=scroller.scrollTop;
    c.shown=Math.min(c.blocks.length,c.shown+PAGE()); renderWindow(view,'keep'); scroller.scrollTop=t+(scroller.scrollHeight-h); };
  // header: measure height; hide when scrolling down, show when scrolling up / near top
  const hdr=document.querySelector('header.top');
  const setH=()=>document.documentElement.style.setProperty('--hdr', hdr.offsetHeight+'px');
  new ResizeObserver(setH).observe(hdr); setH();
  let lastY=0; const mark=()=>{ userTs=Date.now(); };
  ['wheel','touchmove','keydown','pointerdown'].forEach(ev=>scroller.addEventListener(ev,mark,{passive:true})); document.addEventListener('keydown',mark);
  let upRun=0;   // px scrolled upward in a row, by the user
  scroller.addEventListener('scroll',()=>{
    const y=scroller.scrollTop, d=y-lastY; lastY=y;
    hdr.classList.toggle('lifted', y>4);
    if (y<40 || !autoHide){ hdr.classList.remove('hide'); upRun=0; return; }
    if (Date.now()-userTs>500) return;            // re-render / auto-follow moved it, not you
    if (d<0){ upRun-=d; if (upRun > (atBottom() ? 120 : 40)) hdr.classList.remove('hide'); }   // ignore bottom bounce
    else if (d>0){ upRun=0;
      if (d>6 && !hdr.matches(':hover,:focus-within') && !document.getElementById('setPop').classList.contains('show')) hdr.classList.add('hide'); }
  },{passive:true});
  hdr.addEventListener('focusin',()=>hdr.classList.remove('hide'));
  // mouse resting at the very top edge for a moment (not just passing) shows the bar
  let edgeT=0; document.addEventListener('mousemove',e=>{ clearTimeout(edgeT); if (e.clientY<6 && hdr.classList.contains('hide')) edgeT=setTimeout(()=>hdr.classList.remove('hide'),350); },{passive:true});
  const fly=document.getElementById('flyEnd');
  fly.onclick=()=>{ autoScroll=true; newCnt=0; paintLock(); scroller.scrollTo({top:scroller.scrollHeight,behavior:'smooth'}); };
  // your scrolling pauses / resumes auto-scroll by itself
  scroller.addEventListener('scroll',()=>{
    if (Date.now()-userTs<500){
      if (atBottom()){ if (!autoScroll){ autoScroll=true; paintLock(); } }
      else if (autoScroll){ autoScroll=false; paintLock(); }
    }
    paintDock();
  },{passive:true}); paintDock();
  // physical key codes, so shortcuts work on Persian / any keyboard layout
  document.addEventListener('keydown',e=>{
    if (e.metaKey||e.ctrlKey||e.altKey||e.target.isContentEditable||/input|textarea|select/i.test(e.target.tagName)) return;
    const modal=document.getElementById('lmodal').classList.contains('show');
    if (e.key==='Escape'||e.code==='Escape'){ if (modal) closeModal(); toggleSettings(false); return; }
    if (modal) return;
    const c=e.code, act={
      KeyJ:()=>jumpPrompt(1), KeyK:()=>jumpPrompt(-1),
      KeyT:()=>{ setOpt('showTools',!showTools); flash(showTools?'Tool calls shown':'Tool calls hidden'); },
      KeyG:()=>document.getElementById('flyEnd').click(),
      Equal:()=>setFont(fontSize+1), NumpadAdd:()=>setFont(fontSize+1), Minus:()=>setFont(fontSize-1), NumpadSubtract:()=>setFont(fontSize-1),
      Slash:()=>{ if (e.shiftKey) toggleSettings(undefined,true); },
    }[c];
    if (act){ e.preventDefault(); act(); }
  });
  // running inside the Claude View mac app? it puts "ClaudeView/<version>" in the user agent
  const av=(navigator.userAgent.match(/ClaudeView\/([\w.\-]+)/)||[])[1];
  const vi=document.getElementById('verInfo'); if (vi) vi.textContent = av ? 'Claude View '+av : '';
  paintLock(); paintBtns();
}
