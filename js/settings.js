// claude-perfect-ui · settings panel, keyboard shortcuts, top bar auto-hide
// Plain script (no build). Files share globals and load in order from index.html.
// ---- settings: values live in js/store.js; this file saves them and applies side effects ----
// 'lang': tool rows, times and durations are built as HTML, so redraw them in the new language
const RERENDER=new Set(['groupTools','collapseCode','expandReports','pageSize','lang']);
const RETABS=new Set(['groupTabs','lang']);
function saveSettings(){ const o={}; Object.keys(DEFAULTS).forEach(k=>o[k]=Store.get(k)); try{ localStorage.setItem('faview', JSON.stringify(o)); }catch(e){} }
function loadSettings(){ try{ const s=JSON.parse(localStorage.getItem('faview')||'null'); if(!s) return;
  if (!localStorage.getItem('faview-wide2')){ delete s.wide; localStorage.setItem('faview-wide2','1'); }   // once: wide became the default
  Object.keys(DEFAULTS).forEach(k=>{ if (k==='tabsPos' && !TABS_TOP_ENABLED) return; if (s[k]!==undefined && typeof s[k]===typeof DEFAULTS[k]) Store.set(k,s[k]); }); }catch(e){} }
function setOpt(k,v){ Store.set(k,v); }
function resetSettings(){ Object.entries(DEFAULTS).forEach(([k,v])=>Store.set(k,v)); flash(tr('Settings reset')); }
// apply settings to the page: body classes, CSS vars, renderer config
function applySettings(){
  const B=document.body.classList;
  B.toggle('notools',!showTools); B.toggle('wide',wide); B.toggle('notok',!showTok); B.toggle('notime',!showTime); B.toggle('nosys',!showSys);
  const R=document.documentElement.style;
  R.setProperty('--md-font', fontSize+'px');
  R.setProperty('--lh-rtl', {tight:1.7, normal:1.9, airy:2.15}[lineH]||1.9);
  R.setProperty('--lh-ltr', {tight:1.5, normal:1.68, airy:1.9}[lineH]||1.68);
  CFG.group_tools = groupTools ? 4 : 1e9; CFG.page_size = pageSize; CFG.collapse_code = collapseCode;
}
Store.sub(keys=>{
  const settingKeys=[...keys].filter(k=>k in DEFAULTS); if (!settingKeys.length) return;
  applySettings(); saveSettings();
  if (keys.has('lang')) applyLang();
  if (keys.has('theme') && window.Theme) Theme.apply(theme, true);   // index.html <head> script
  if ([...keys].some(k=>RETABS.has(k)) && typeof buildTabs==='function') buildTabs();
  if (keys.has('lang') && typeof renderAgents==='function') renderAgents();
  if (keys.has('autoScroll') && autoScroll && scroller) scroller.scrollTo({top:scroller.scrollHeight,behavior:'smooth'});
  if (keys.has('pageSize') && cache[view]) cache[view].shown=Math.max(cache[view].shown, Math.min(cache[view].blocks.length,pageSize));
  if (settingKeys.some(k=>RERENDER.has(k)) && cache[view]) renderWindow(view,'keep');
});
function toggleSettings(force){ setOpen = force===undefined ? !setOpen : !!force; if (setOpen) document.querySelector('header.top').classList.remove('hide'); }
function setFont(n){ fontSize=Math.max(13,Math.min(26,n)); }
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
      if (d>6 && !hdr.matches(':hover,:focus-within') && !setOpen) hdr.classList.add('hide'); }
  },{passive:true});
  hdr.addEventListener('focusin',()=>hdr.classList.remove('hide'));
  // mouse resting at the very top edge for a moment (not just passing) shows the bar
  let edgeT=0; document.addEventListener('mousemove',e=>{ clearTimeout(edgeT); if (e.clientY<6 && hdr.classList.contains('hide')) edgeT=setTimeout(()=>hdr.classList.remove('hide'),350); },{passive:true});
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
      KeyG:()=>goLatest(),
      KeyB:()=>{ if (!TABS_TOP_ENABLED) return; tabsPos = tabsPos==='side' ? 'top' : 'side'; flash(tr(tabsPos==='side'?'Tabs in sidebar':'Tabs on top')); },
      Equal:()=>setFont(fontSize+1), NumpadAdd:()=>setFont(fontSize+1), Minus:()=>setFont(fontSize-1), NumpadSubtract:()=>setFont(fontSize-1),
      Slash:()=>{ if (e.shiftKey) toggleSettings(); },
    }[c];
    if (act){ e.preventDefault(); act(); }
  });
  applySettings(); applyLang(); paintDock();
}
function goLatest(){ userTs=0; autoScroll=true; newCnt=0; scroller.scrollTo({top:scroller.scrollHeight,behavior:'smooth'}); }
