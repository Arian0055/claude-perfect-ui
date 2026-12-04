// claude-perfect-ui · unread marker on session tabs
// Plain script. A session is "unread" when it is idle and its last write (mtime) is newer
// than the last time the user saw it. Seen = selected tab + page visible + scrolled to bottom,
// or switching to the tab. Per-session "seen" times live in localStorage.
window.Unread = (()=>{
  const KEY='cv.unread.seen', BASE='cv.unread.base';
  const ls = {
    get(k){ try { return localStorage.getItem(k); } catch(e){ return null; } },
    set(k,v){ try { localStorage.setItem(k,v); } catch(e){} },
  };
  let seen={}; try { seen=JSON.parse(ls.get(KEY)||'{}')||{}; } catch(e){ seen={}; }
  // baseline: everything finished before the first ever load counts as read
  let base=+ls.get(BASE); if (!base){ base=Date.now()/1000; ls.set(BASE,String(base)); }
  const baseTitle=document.title.replace(/^\(\d+\)\s*/,'');
  let lastCur=null, hooked=false, dirty=false;

  const seenAt = sid => Math.max(seen[sid]||0, base);
  function mark(s){ if (s && s.mtime>(seen[s.sid]||0)){ seen[s.sid]=s.mtime; dirty=true; } }
  function save(){
    if (!dirty) return; dirty=false;
    // prune sessions that are gone, so the map does not grow forever
    if (sessions.length){ const keep=new Set(sessions.map(s=>s.sid)); for (const k in seen) if (!keep.has(k)) delete seen[k]; }
    ls.set(KEY, JSON.stringify(seen));
  }
  function hook(){
    if (hooked || typeof scroller==='undefined' || !scroller) return; hooked=true;
    const poke=()=>{ if (sync()) buildTabs(); };
    scroller.addEventListener('scroll', poke, {passive:true});
    document.addEventListener('visibilitychange', poke);
    window.addEventListener('focus', poke);
  }
  // update "seen" for the current tab; returns true if any unread state changed
  let lastSig='';
  function sync(){
    hook();
    const cur=sessions.find(s=>s.sid===current);
    if (current!==lastCur){ lastCur=current; mark(cur); }          // switching to a tab = seen
    else if (cur && document.visibilityState==='visible' && (!scroller || atBottom())) mark(cur);
    save();
    const sig=sessions.filter(isUnread).map(s=>s.sid).join(',');
    const n=sig ? sig.split(',').length : 0;
    const t=(n?'('+n+') ':'')+baseTitle; if (document.title!==t) document.title=t;
    if (sig===lastSig) return false; lastSig=sig; return true;
  }
  function isUnread(s){ return !s.busy && s.mtime>seenAt(s.sid); }
  return { sync, isUnread };
})();
