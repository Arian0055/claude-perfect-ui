// claude-perfect-ui · shared state store (loads first)
// One place for settings + app state. Every key is also a window property, so old
// code keeps writing `autoScroll = false` and every listener (Preact UI, body
// classes, saving) hears about it. Plain script, no build.
const Store = (() => {
  const v = {}, subs = new Set();
  let queued = null;
  const flush = () => { const keys = queued; queued = null; subs.forEach(f => { try { f(keys); } catch(e){ console.error(e); } }); };
  return {
    get: k => v[k],
    set(k, val){
      if (Object.is(v[k], val)) return;
      v[k] = val;
      if (!queued){ queued = new Set(); queueMicrotask(flush); }   // batch: one notify per tick
      queued.add(k);
    },
    define(k, init){
      v[k] = init;
      Object.defineProperty(window, k, { configurable:true, get:() => v[k], set:x => Store.set(k, x) });
    },
    sub(f){ subs.add(f); return () => subs.delete(f); },
  };
})();

// settings: saved in localStorage 'faview'
const DEFAULTS = { autoScroll:true, showTools:true, wide:true, fontSize:17, showTok:true, showTime:true, showSys:true,
  groupTools:true, autoHide:true, collapseCode:true, expandReports:false, lineH:'normal', groupTabs:true, pageSize:10, lang:'en',
  sound:false, soundVol:'med', soundDone:true, soundAsk:true, soundWhen:'always', notify:false, notifyAway:true, tabsPos:'side', theme:'system',
  autoFa:false };   // autoFa: js/translate.js
Object.entries(DEFAULTS).forEach(([k, d]) => Store.define(k, d));
// TEMP: tabs position locked to sidebar (setting hidden, key B off). Set true to bring "Top" back.
window.TABS_TOP_ENABLED = false;

// app state (not saved)
Store.define('current', null);    // selected main session id
Store.define('view', null);       // file key being shown: sid or sid.agent-<aid>
Store.define('sessions', []);     // index rows
Store.define('newCnt', 0);        // messages that arrived while scrolled up
Store.define('atEnd', true);      // scrolled to the bottom?
Store.define('setOpen', false);   // settings panel open?
Store.define('projOpen', false);  // projects modal open?
