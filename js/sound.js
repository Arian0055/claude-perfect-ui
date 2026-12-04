// claude-perfect-ui · optional sound effects (Web Audio, no files)
// Plain script. Listens to the `sessions` rows (polled by data.js) and plays a short soft tone when:
//   done — a session goes busy -> idle (Claude finished its turn)
//   ask  — a session starts waiting on you (AskUserQuestion / ExitPlanMode tool)
//   sent — not detected here; window.playSound('sent') is there for the prompt box to call.
// Never plays for state seen on first load, max one sound per 1.5 s, fails silently if blocked.
window.Sound = (() => {
  const VOL = { low: 0.05, med: 0.1, high: 0.18 };
  const WAIT_TOOLS = new Set(['tool:AskUserQuestion', 'tool:ExitPlanMode']);
  const GAP_MS = 1500;
  // notes: [freq Hz, start s, length s]
  const TONES = {
    done: { wave: 'sine', notes: [[659.25, 0, 0.16], [880, 0.09, 0.2]] },              // soft rising chime E5 -> A5
    ask:  { wave: 'triangle', notes: [[987.77, 0, 0.1], [987.77, 0.13, 0.1], [1318.5, 0.26, 0.14]] }, // ding-ding-up: needs you
    sent: { wave: 'sine', notes: [[520, 0, 0.07, 780]] },                               // tiny upward blip
  };
  let ctx = null, lastAt = 0;
  const prev = new Map();          // sid -> { busy, phase }; empty until the first poll = baseline

  function audio(){
    if (!ctx){ const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; try { ctx = new AC(); } catch(e){ return null; } }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  // browsers allow audio only after a user gesture: unlock on the first click / key
  function unlock(){ audio(); ['pointerdown', 'keydown'].forEach(ev => document.removeEventListener(ev, unlock, true)); }
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, true));

  // play a tone now (test buttons call this directly; it ignores the on/off settings)
  function tone(name){
    const t = TONES[name], ac = audio(); if (!t || !ac || ac.state !== 'running') return false;
    const peak = VOL[Store.get('soundVol')] || VOL.med, t0 = ac.currentTime + 0.01;
    for (const [f, at, len, f2] of t.notes){
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = t.wave; o.frequency.setValueAtTime(f, t0 + at);
      if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + at + len);
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.exponentialRampToValueAtTime(peak, t0 + at + 0.012);          // fast soft attack, no click
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      o.connect(g).connect(ac.destination); o.start(t0 + at); o.stop(t0 + at + len + 0.02);
    }
    return true;
  }
  // play an event if the settings allow it (debounced)
  function play(name){
    if (!Store.get('sound')) return false;
    if (name === 'done' && !Store.get('soundDone')) return false;
    if (name === 'ask' && !Store.get('soundAsk')) return false;
    const now = Date.now(); if (now - lastAt < GAP_MS) return false;
    lastAt = now; return tone(name);
  }
  // "away" = you are not looking at this session (window hidden / not focused, or another tab)
  const away = sid => document.visibilityState !== 'visible' || !document.hasFocus() || sid !== Store.get('current');

  // listeners get every per-session event ({ sid, type:'done'|'ask', row }), whatever the sound settings
  const hooks = new Set();
  function check(rows){
    const first = !prev.size; let ev = null;
    const seen = new Set(), evs = [];
    for (const s of rows){
      seen.add(s.sid);
      const p = prev.get(s.sid); prev.set(s.sid, { busy: s.busy, phase: s.phase });
      if (first || !p) continue;                               // first load / new session: baseline only
      const e = (s.busy && WAIT_TOOLS.has(s.phase) && p.phase !== s.phase) ? 'ask' : (p.busy && !s.busy ? 'done' : null);
      if (!e) continue;
      evs.push({ sid: s.sid, type: e, row: s });
      if (Store.get('soundWhen') === 'away' && !away(s.sid)) continue;
      if (e === 'ask') ev = 'ask';
      else if (ev !== 'ask') ev = 'done';
    }
    for (const k of prev.keys()) if (!seen.has(k)) prev.delete(k);
    if (ev) Sound.play(ev);
    for (const e of evs) hooks.forEach(f => { try { f(e); } catch(err){ console.error(err); } });
  }
  Store.sub(keys => { if (keys.has('sessions') && Store.get('sessions').length) check(Store.get('sessions')); });
  return { play, tone, check, on: f => (hooks.add(f), () => hooks.delete(f)) };
})();
window.playSound = name => Sound.play(name);
