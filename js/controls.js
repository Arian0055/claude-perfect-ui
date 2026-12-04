// claude-perfect-ui · scroll lock + bottom dock
// Plain script (no build). Files share globals and load in order from index.html.
// ---------- controls ----------
// The lock + Latest dock is drawn by js/ui/dock.js. These stay for old callers.
function paintLock(){ atEnd = atBottom(); }
function paintDock(){ if (scroller){ const b=atBottom(); atEnd=b; if (b) newCnt=0; } }
function lockSvg(on){ return on ? '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>' : '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>'; }

