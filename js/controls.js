// claude-rtl-viewer · scroll lock + bottom dock
// Plain script (no build). Files share globals and load in order from index.html.
// ---------- controls ----------
function lockSvg(on){ return on ? '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>' : '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>'; }
var newCnt=0;
function paintLock(){
  const b=document.getElementById('btnLock'); document.getElementById('lockIcon').innerHTML=lockSvg(autoScroll);
  b.setAttribute('aria-pressed', autoScroll?'true':'false');
  b.dataset.tip = autoScroll ? 'Auto-scroll is on — click to pause' : 'Auto-scroll paused — click to follow the newest message';
  b.setAttribute('aria-label', b.dataset.tip); paintDock();
  const sw=document.querySelector('#setPop .switch[data-k="autoScroll"]'); if (sw) sw.setAttribute('aria-checked', autoScroll?'true':'false');
}
function paintDock(){
  const d=document.getElementById('dock'); if(!d||!scroller) return;
  const bottom=atBottom(); if (bottom) newCnt=0;
  d.classList.toggle('hide', bottom && autoScroll);
  const n=document.getElementById('newCnt'); n.textContent = newCnt>0 ? (newCnt>99?'99+':newCnt)+' new' : ''; n.classList.toggle('show', newCnt>0);
}
