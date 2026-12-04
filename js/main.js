// claude-rtl-viewer · boot
// Plain script (no build). Files share globals and load in order from index.html.
(async function(){
  scroller=document.getElementById('scroller'); turnsEl=document.getElementById('turns');
  olderWrap=document.getElementById('olderWrap'); olderBtn=document.getElementById('btnOlder');
  const c=await fetchText('config.json');
  if (c){ try{ const j=JSON.parse(c); CFG={...CFG,...j}; autoNav=!!CFG.auto_navigate; autoScroll=!!CFG.auto_scroll; }catch(e){} }
  loadSettings(); initControls(); initModal(); initComposer();
  await tick();
  setInterval(tick, CFG.refresh_ms||1000);
})();
