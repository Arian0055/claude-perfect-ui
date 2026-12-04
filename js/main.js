// claude-perfect-ui · boot
// Plain script (no build). Files share globals and load in order from index.html.
(async function(){
  scroller=document.getElementById('scroller'); turnsEl=document.getElementById('turns');
  olderWrap=document.getElementById('olderWrap'); olderBtn=document.getElementById('btnOlder');
  turnsEl.innerHTML=skelTurns();          // placeholder messages until the first session loads
  const c=await fetchText('config.json');
  if (c){ try{ const j=JSON.parse(c); CFG={...CFG,...j}; autoScroll=!!CFG.auto_scroll; }catch(e){} }
  loadSettings(); initControls(); initModal();
  await tick();
  setInterval(tick, CFG.refresh_ms||1000);
})();
