// claude-perfect-ui · bottom UI: lock + Latest dock, "Claude is working" row, prompt box (Preact)
import { html, useStore, useState, useEffect, useRef, useLayoutEffect, t, Icon } from './lib.js';

const LOCK_ON = '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>';
const LOCK_OFF = '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>';
const ARROW_DOWN = '<path d="M12 5v14M19 12l-7 7-7-7"/>';
const ARROW_UP = '<path d="M12 19V5M5 12l7-7 7 7"/>';

// ---------- dock: auto-scroll lock + jump to latest ----------
export function Dock(){
  useStore(['autoScroll', 'atEnd', 'newCnt', 'lang']);
  const tip = autoScroll ? 'Auto-scroll is on — click to pause' : 'Auto-scroll paused — click to follow the newest message';
  return html`<div class=${'dock' + (atEnd && autoScroll ? ' hide' : '')} role="toolbar" aria-label=${t('Scroll controls')}>
    <button class="dk-lock tip-up" aria-pressed=${String(autoScroll)} data-tip=${t(tip)} aria-label=${t(tip)}
      onClick=${() => { autoScroll = !autoScroll; }}><${Icon} d=${autoScroll ? LOCK_ON : LOCK_OFF} size=${17} sw=${2.2}/></button>
    <button class="dk-fly tip-up" data-tip=${t('Jump to the newest message (G)')} onClick=${goLatest}>
      <${Icon} d=${ARROW_DOWN} size=${16} sw=${2.4}/><span>${t('Latest')}</span>
      ${newCnt > 0 && html`<span class="dk-new show" aria-live="polite">${t((newCnt > 99 ? '99+' : newCnt) + ' new')}</span>`}
    </button>
  </div>`;
}

// ---------- "Claude is working" row under the last message ----------
const PHASE = { thinking: 'Thinking…', writing: 'Writing…', compacting: 'Compacting conversation…' };
const elapsed = s => fmtDur(Math.max(0, Math.floor(s)) * 1000);   // units follow the UI language
export function Working(){
  useStore(['sessions', 'current', 'view', 'lang']);
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(i); }, []);
  // main conversation: the session's own state; a subagent: that agent's row (running = still writing its file)
  const aid = view && view.startsWith(current + '.agent-') ? view.slice(current.length + 7) : '';
  const a = aid && (agents[current] || []).find(r => r.aid === aid);
  const s = aid ? (a && a.running ? { busy: true, phase: a.phase, since: a.since } : null) : sessions.find(x => x.sid === current);
  if (!(s && s.busy && (aid || view === current) && cache[view] && cache[view].raw !== null)) return null;
  const ph = s.phase || 'thinking', tool = ph.startsWith('tool:') ? ph.slice(5) : '';
  return html`<div class="working" dir=${lang === 'en' ? 'ltr' : 'rtl'} aria-live="polite">
    <span class="wk-orb" aria-hidden="true"><i></i><i></i><i></i></span>
    <span class="wk-lbl">${tool ? t('Running') + ' ' + tool + '…' : t(PHASE[ph] || 'Thinking…')}</span>
    ${s.since ? html`<span class="wk-time">${elapsed(Date.now() / 1000 - s.since)}</span>` : null}
    ${!tool && html`<div class="wk-sk"><div class="sk sk-line" style="width:82%"></div><div class="sk sk-line" style="width:64%"></div></div>`}
  </div>`;
}
// prompt box lives in ./composer.js
