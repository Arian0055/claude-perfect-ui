// claude-perfect-ui · desktop notifications (plain script, loads after sound.js)
// Fires when a session finishes a turn, asks you something, or waits for a permission answer.
//   Mac app (Claude Perfect UI): native bridge window.webkit.messageHandlers.notify -> UNUserNotificationCenter.
//   Browser: Notification API (permission asked only when you switch it on in Settings).
// Click -> window comes forward and switches to that tab.
window.Notify = (() => {
  const bridge = () => window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.notify;
  const last = new Map();                     // sid|type -> time, so one event never notifies twice in a row
  const GAP_MS = 4000;

  const supported = () => !!bridge() || 'Notification' in window;
  const permission = () => bridge() ? 'granted' : ('Notification' in window ? Notification.permission : 'unsupported');

  // ask the OS / browser for permission (call from a click)
  async function request(){
    if (bridge()){ try { bridge().postMessage({ type: 'request' }); } catch(e){} return 'granted'; }
    if (!('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'default'){ try { return await Notification.requestPermission(); } catch(e){ return 'denied'; } }
    return Notification.permission;
  }

  function show(sid, title, body){
    if (bridge()){ try { bridge().postMessage({ type: 'show', title, body, sid }); return true; } catch(e){ return false; } }
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    try {
      const n = new Notification(title, { body, tag: 'cv-' + sid, silent: false });
      n.onclick = () => { try { window.focus(); } catch(e){} if (sid && typeof switchTo === 'function') switchTo(sid); n.close(); };
      return true;
    } catch(e){ return false; }
  }

  const MSG = { done: 'Reply finished', ask: 'Needs your answer', perm: 'Waiting for permission', wait: 'Waiting for you in the terminal' };
  // type: done | ask | perm | wait; extra: tool name for perm
  function event(sid, type, extra){
    if (!Store.get('notify')) return false;
    if (Store.get('notifyAway') && document.visibilityState === 'visible' && document.hasFocus()) return false;
    const k = sid + '|' + type, now = Date.now();
    if (now - (last.get(k) || 0) < GAP_MS) return false;
    last.set(k, now);
    const s = (Store.get('sessions') || []).find(x => x.sid === sid) || {};
    const title = s.label || (s.cwd || '').split('/').filter(Boolean).pop() || 'Claude';
    const what = tr(MSG[type] || type) + (type === 'perm' && extra ? ': ' + extra : '');
    return show(sid, title, (s.title ? s.title + ' — ' : '') + what);
  }

  if (window.Sound && Sound.on) Sound.on(e => event(e.sid, e.type));
  return { supported, permission, request, event, show };
})();
