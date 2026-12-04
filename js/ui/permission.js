// claude-perfect-ui · answer Claude Code's terminal dialogs from the viewer (Preact)
// GET /permission?sid= reads the iTerm2 screen and returns the open dialog:
//   kind: permission (tool approval) · plan (ExitPlanMode) · ask (AskUserQuestion) · blocked (other dialog)
// For ask / plan it also returns toolCall = the pending tool_use input from the transcript (questions,
// options, previews, plan markdown); the screen only tells which step / row is active.
// Answers go through POST /answer (token, whitelisted keys, server re-checks the dialog is unchanged).
import { html, useStore, useState, useEffect, useRef, t, Icon } from './lib.js';

Store.define('perm', {});            // sid -> open dialog (pending ones only)

// ---------- polling: one request at a time; busy sessions only ----------
const FAST = 1500, SLOW = 3000, NO_TERM = 20000;
const next = new Map();
let inflight = false, forced = null;
const WAITY = p => (p || '').startsWith('tool:');
const candidates = () => (Store.get('sessions') || []).filter(s => s.busy);

function setPerm(sid, d){
  const cur = Store.get('perm'), had = cur[sid];
  if (!d && !had) return;
  if (d && had && had.sig === d.sig) return;
  const nx = { ...cur };
  if (d) nx[sid] = d; else delete nx[sid];
  Store.set('perm', nx);
  if (d && !had) announce(sid, d);
}
// new dialog: sound + notification (ask / plan are already announced by sound.js on the phase change)
function announce(sid, d){
  const viaPhase = (Store.get('sessions') || []).some(s => s.sid === sid && /^tool:(AskUserQuestion|ExitPlanMode)$/.test(s.phase));
  if (d.kind === 'permission'){ if (window.Sound) Sound.play('ask'); if (window.Notify) Notify.event(sid, 'perm', d.tool || ''); }
  else if (!viaPhase && window.Notify) Notify.event(sid, d.kind === 'blocked' ? 'wait' : 'ask');
}
async function poll(){
  if (inflight) return;
  const now = Date.now(), list = candidates(), live = new Set(list.map(s => s.sid));
  for (const sid of Object.keys(Store.get('perm'))) if (!live.has(sid)) setPerm(sid, null);
  for (const sid of next.keys()) if (!live.has(sid)) next.delete(sid);
  list.sort((a, b) => (b.sid === current) - (a.sid === current));
  let pick = null;
  for (const s of list){
    let n = next.get(s.sid);
    if (!n || n.phase !== s.phase){ n = { at: 0, phase: s.phase, since: now }; next.set(s.sid, n); }
    if (forced === s.sid || n.at <= now){ pick = s; break; }
  }
  if (!pick) return;
  forced = null; inflight = true;
  const n = next.get(pick.sid);
  try {
    const d = await (await fetch('/permission?sid=' + encodeURIComponent(pick.sid), { cache: 'no-store' })).json();
    setPerm(pick.sid, candidates().some(s => s.sid === pick.sid) && d.pending ? d : null);
    n.at = Date.now() + (!d.terminal ? NO_TERM : (d.pending || (WAITY(pick.phase) && Date.now() - n.since < 20000)) ? FAST : SLOW);
  } catch (e){ n.at = Date.now() + SLOW; }
  finally { inflight = false; }
}
setInterval(poll, 400);
const repoll = sid => { forced = sid; const n = next.get(sid); if (n) n.at = 0; setTimeout(poll, 60); };

// ---------- red dot on tabs that wait for you ----------
function markTabs(){
  const p = Store.get('perm');
  document.querySelectorAll('#tabs .tab[data-sid]').forEach(el => el.classList.toggle('perm', !!p[el.dataset.sid]));
}
if (typeof window.buildTabs === 'function'){
  const orig = window.buildTabs;
  window.buildTabs = function(){ const r = orig.apply(this, arguments); markTabs(); return r; };
}
Store.sub(keys => { if (keys.has('perm')) markTabs(); });

// ---------- sending ----------
let token = null;
async function getToken(){
  if (!token){ try { token = (await (await fetch('/token', { cache: 'no-store' })).json()).token; } catch (e) {} }
  return token;
}
async function post(url, body){
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Viewer-Token': (await getToken()) || '' }, body: JSON.stringify(body) });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (j.error === 'bad token') token = null;
    return { ok: r.ok && !!j.ok, error: j.error || (r.ok ? '' : 'HTTP ' + r.status) };
  } catch (e){ return { ok: false, error: 'network' }; }
}
const ERR = {
  no_prompt: 'The dialog is already closed in the terminal.', prompt_changed: 'The dialog changed in the terminal. Check it again.',
  no_terminal: 'This session is not open in a terminal.', not_iterm: 'This session is not open in iTerm2.',
  'bad token': 'The viewer server restarted. Reload the page (⌘R).',
};

// ---------- text helpers ----------
const RTL_CH = /[֐-ࣿיִ-﷿ﹰ-﻿]/g, LTR_CH = /[A-Za-z]/g;
const dirOf = s => ((s || '').match(RTL_CH) || []).length > ((s || '').match(LTR_CH) || []).length ? 'rtl' : 'ltr';
const midEll = (s, max = 46) => s.length <= max ? s : s.slice(0, Math.ceil(max * .45)) + '…' + s.slice(-Math.floor(max * .5));
// long paths inside a label: shortened in the middle, full path in the tooltip
function Label({ text }){
  const parts = String(text || '').split(/(\s+)/);
  return parts.map(p => /\/\S{30,}|\S{60,}/.test(p) ? html`<bdi dir="ltr" class="pm-path" title=${p}>${midEll(p)}</bdi>` : p);
}
const isDeny = o => o && o.kind === 'deny';

// ---------- icons ----------
const SHIELD = '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>';
const QMARK = '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>';
const PLAN = '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>';
const TERM = '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>';
const COPY = '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>';
const CHECK = '<path d="M20 6 9 17l-5-5"/>';
const HEAD = { permission: ['Permission needed', SHIELD], plan: ['Plan ready for review', PLAN], ask: ['Claude is asking you', QMARK],
  blocked: ['Claude is waiting for you in the terminal', TERM] };

// ---------- the card ----------
export function PermissionBanner(){
  useStore(['perm', 'current', 'lang', 'sessions', 'setOpen', 'projOpen']);
  const d = Store.get('perm')[current];
  const [hl, setHl] = useState(0);                     // highlighted row (index into rows)
  const [st, setSt] = useState(null);                  // { msg, cls }
  const [sending, setSending] = useState(false);
  const [inputFor, setInputFor] = useState(null);      // row index whose text field is open
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [want, setWant] = useState({});                // multi-select: option n -> checked
  const [copied, setCopied] = useState(false);
  const root = useRef(null), waitT = useRef(0), sentSig = useRef('');
  const sig = d && d.sig;
  useEffect(() => { setSt(null); setInputFor(null); setText(''); setWant({}); setNote('');
    const i = d ? Math.max(0, (d.options || []).findIndex(o => o.sel)) : 0; setHl(i); }, [sig, current]);
  useEffect(() => () => clearTimeout(waitT.current), []);

  // rows: screen options, enriched with the transcript's question data (descriptions, previews)
  const call = d && d.toolCall && d.toolCall.input;
  const qs = (d && d.kind === 'ask' && call && Array.isArray(call.questions)) ? call.questions : [];
  const qi = d ? qs.findIndex(q => (q.question || '').trim() === (d.question || '').trim()) : -1;
  const q = qi >= 0 ? qs[qi] : null;
  const rows = d ? (d.options || []).map(o => {
    const jo = q && Array.isArray(q.options) ? q.options.find(x => x && x.label === o.label) : null;
    return { ...o, desc: (jo && jo.description) || o.desc, preview: jo && jo.preview };
  }) : [];
  const isMulti = !!(d && d.kind === 'ask' && d.multi);
  const deny = rows.find(isDeny);
  const sess = d ? sessions.find(x => x.sid === current) : null;

  const finish = (r, label) => {
    setSending(false);
    if (!r.ok){ setSt({ msg: t(ERR[r.error] || 'Could not send: ' + r.error), cls: 'err' }); return; }
    setSt({ msg: t('Sent') + (label ? ': ' + label : '') + ' ✓', cls: 'ok' });
    sentSig.current = d.sig;
    clearTimeout(waitT.current);
    waitT.current = setTimeout(() => {
      const now = Store.get('perm')[current];
      if (now && now.sig === sentSig.current) setSt({ msg: t('Still waiting — try again or go to terminal'), cls: 'warn' });
    }, 2500);
    repoll(current); setTimeout(() => repoll(current), 1200);
  };
  const send = async (body, label) => {
    if (!d || sending) return;
    setSending(true); setSt({ msg: t('Sending…'), cls: '' });
    finish(await post('/answer', { sid: current, sig: d.sig, ...body }), label);
  };
  const goTerminal = async () => {
    setSt({ msg: t('Opening the terminal…'), cls: '' });
    const r = await post('/launch', { cwd: (sess && sess.cwd) || '', sid: current });
    setSt(r.ok ? { msg: t('Terminal is in front ✓'), cls: 'ok' } : { msg: t(ERR[r.error] || 'Could not open the terminal: ' + r.error), cls: 'err' });
  };

  const choose = i => {
    const o = rows[i]; if (!o) return;
    setHl(i);
    if (o.kind === 'input'){ setInputFor(i); setTimeout(() => { const f = root.current && root.current.querySelector('.pm-in'); f && f.focus(); }, 30); return; }
    if (isMulti && o.checked !== undefined){ setWant(w => ({ ...w, [o.n]: !(o.n in w ? w[o.n] : o.checked) })); return; }
    if (d.kind === 'ask' && !d.review && o.kind !== 'chat'){ send({ op: 'choose', index: o.n, note: note.trim() }, o.label); return; }
    send({ keys: [String(o.n)] }, o.label);
  };
  const nextMulti = () => {
    const keys = rows.filter(o => o.checked !== undefined && o.n in want && want[o.n] !== o.checked).map(o => String(o.n));
    send({ keys: [...keys, 'Tab'] }, t('Next'));
  };
  const cancel = () => deny ? send({ keys: [String(deny.n)] }, deny.label) : send({ keys: ['Escape'] }, t('Cancel'));
  const step = delta => send({ keys: [delta > 0 ? 'Right' : 'Left'] }, '');

  // keyboard: ↑/↓ Home/End move, Enter answers, 1–9 direct, Esc = No / cancel, Space toggles (multi)
  useEffect(() => {
    if (!d || d.kind === 'blocked' || !rows.length) return;
    const onKey = e => {
      if (Store.get('setOpen') || Store.get('projOpen') || e.metaKey || e.ctrlKey) return;
      const tg = e.target, inCard = root.current && root.current.contains(tg);
      const field = tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName));
      if (inCard && field) return;                              // our own text fields handle their keys
      const typing = field && (tg.value || tg.textContent || '').trim() !== '';
      if (typing){                                              // composer has text: only Alt+↑/↓ jumps into the card
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')){ e.preventDefault(); const b = root.current && root.current.querySelector('[role=listbox]'); b && b.focus(); }
        return;
      }
      if (e.altKey && !/^Arrow/.test(e.key)) return;
      const n = rows.length, k = e.key;
      let used = true;
      if (k === 'ArrowDown') setHl(h => (h + 1) % n);
      else if (k === 'ArrowUp') setHl(h => (h - 1 + n) % n);
      else if (k === 'Home') setHl(0);
      else if (k === 'End') setHl(n - 1);
      else if (k === 'Enter') isMulti ? nextMulti() : choose(hl);
      else if (k === ' ' && isMulti) choose(hl);
      else if (k === 'Escape') cancel();
      else {
        const dg = k >= '1' && k <= '9' ? k : (/^Digit[1-9]$/.test(e.code) ? e.code.slice(5) : null);
        const i = dg ? rows.findIndex(o => String(o.n) === dg) : -1;
        if (i >= 0) choose(i); else used = false;
      }
      if (used){ e.preventDefault(); e.stopPropagation(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [sig, current, hl, sending, want, note, rows.length]);

  if (!d) return null;
  const [head, icon] = HEAD[d.kind] || HEAD.blocked;
  const uiDir = lang === 'en' ? 'ltr' : 'rtl';
  const body = [d.question, ...rows.map(o => o.label)].join(' ');
  const bDir = d.kind === 'permission' ? dirOf(d.question || 'x') : dirOf(body);
  const active = rows[hl];

  // permission detail: Bash = description line + command; others (Edit/Write…) = file + diff as code
  let descLine = '', code = d.detail || '';
  if (d.kind === 'permission' && /^Bash/i.test(d.tool || '')){
    const ls = code.split('\n'); if (ls.length > 1){ descLine = ls[0].trim(); code = ls.slice(1).join('\n'); }
  }
  const copy = () => { try { navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch (e) {} };
  const stepsFromJson = qs.length > 1 ? qs.map((x, i) => ({ label: x.header || ('Q' + (i + 1)), done: !!(d.steps && d.steps[i] && d.steps[i].done) })) : (d.steps || []);
  const curStep = d.review ? stepsFromJson.length : (qi >= 0 ? qi : (d.steps || []).findIndex(s => !s.done));
  const plan = d.kind === 'plan' ? ((call && call.plan) || d.plan || '') : '';
  const canNote = d.kind === 'ask' && d.notes && d.hasSubmit && !isMulti && !d.review;
  const termLines = (d.detail || '').split('\n').filter(l => l.trim() && !/^[\s─╌▔━│┌└├┐┘✂]+$/.test(l) && !/[┌└├┐┘│]/.test(l));

  return html`<div class=${'perm-card kind-' + d.kind} ref=${root} role="region" aria-label=${t(head)}>
    <div class="pm-head" dir=${uiDir}>
      <span class="pm-ico"><${Icon} d=${icon} size=${15}/></span><b>${t(head)}</b>
      ${d.tool && html`<span class="pm-chip" dir="ltr">${d.tool}</span>`}
      ${sess && html`<bdi class="pm-sess" title=${sess.cwd || ''}>${sess.title || sess.label}</bdi>`}
    </div>
    ${d.kind === 'ask' && stepsFromJson.length > 1 && html`<div class="pm-steps" dir=${bDir} role="tablist">
      ${stepsFromJson.map((s, i) => html`<button role="tab" aria-selected=${String(i === curStep)} class=${'pm-step' + (i === curStep ? ' cur' : '') + (s.done ? ' done' : '')}
        disabled=${sending || i === curStep} onClick=${() => step(i - curStep)} title=${t('Go to this question')}>${s.done && html`<${Icon} d=${CHECK} size=${11} sw=${3}/>`}<bdi>${s.label}</bdi></button>`)}
      ${d.hasSubmit !== false && html`<button role="tab" aria-selected=${String(!!d.review)} class=${'pm-step sub' + (d.review ? ' cur' : '')}
        disabled=${sending || d.review} onClick=${() => step(1)}>${t('Submit')}</button>`}
    </div>`}
    <div class="pm-body" dir=${bDir}>
      ${d.question && html`<div class="pm-q"><bdi>${d.question}</bdi></div>`}
      ${descLine && html`<div class="pm-desc"><bdi>${descLine}</bdi></div>`}
      ${d.kind === 'permission' && code && html`<div class="pm-code" dir="ltr"><pre>${code}</pre>
        <button class="pm-copy" title=${t('Copy')} aria-label=${t('Copy')} onClick=${copy}><${Icon} d=${copied ? CHECK : COPY} size=${13}/></button></div>`}
      ${d.kind === 'ask' && d.review && d.detail && html`<ul class="pm-review">${d.detail.split('\n').reduce((acc, l) => {
          if (l.startsWith('●')) acc.push({ q: l.slice(1).trim(), a: [] }); else if (acc.length) acc[acc.length - 1].a.push(l.replace(/^→\s*/, ''));
          return acc; }, []).map(x => html`<li><bdi class="rq">${x.q}</bdi><bdi class="ra">${x.a.join(' · ')}</bdi></li>`)}</ul>`}
      ${plan && html`<div class="pm-plan md" dir="auto" dangerouslySetInnerHTML=${{ __html: typeof mdToHtml === 'function' ? mdToHtml(plan) : esc(plan) }}></div>`}
      ${d.kind === 'blocked' && html`<details class="pm-term"><summary>${t('Terminal view')}</summary><pre dir="ltr">${termLines.join('\n')}</pre></details>`}
      ${rows.length > 0 && html`<div class=${'pm-pick' + (rows.some(o => o.preview) ? ' has-pv' : '')}>
        <div class="pm-opts" role="listbox" tabindex="0" aria-label=${t('Answer')} aria-activedescendant=${'pmo-' + hl} aria-multiselectable=${isMulti ? 'true' : undefined}>
          ${rows.map((o, i) => {
            const on = isMulti && o.checked !== undefined ? (o.n in want ? want[o.n] : o.checked) : null;
            return html`<div id=${'pmo-' + i} role="option" aria-selected=${String(i === hl)} aria-checked=${on === null ? undefined : String(on)}
              class=${'pm-opt k-' + o.kind + (i === hl ? ' hl' : '') + (sending ? ' busy' : '')} onMouseEnter=${() => setHl(i)} onClick=${() => !sending && choose(i)}>
              <span class="pm-n">${o.n}</span>${on !== null && html`<span class=${'pm-cb' + (on ? ' on' : '')} aria-hidden="true"></span>`}
              <span class="pm-lbl" dir="auto"><span><${Label} text=${o.label}/></span>${o.desc && html`<small dir="auto">${o.desc}</small>`}</span></div>`;
          })}
        </div>
        ${active && active.preview && html`<pre class="pm-pv" dir="ltr" aria-label=${t('Preview')}>${active.preview}</pre>`}
      </div>`}
      ${canNote && html`<input class="pm-note" dir="auto" value=${note} maxlength="2000" placeholder=${t('Add a note to your answer (optional)')}
        onInput=${e => setNote(e.currentTarget.value)} onKeyDown=${e => { if (e.key === 'Enter'){ e.preventDefault(); choose(hl); } }}/>`}
      ${inputFor !== null && html`<form class="pm-form" onSubmit=${e => { e.preventDefault(); if (text.trim()) send({ keys: [String(rows[inputFor].n)], text }, text.trim()); }}>
        <input class="pm-in" dir="auto" value=${text} maxlength="4000" placeholder=${t('Type your answer…')} onInput=${e => setText(e.currentTarget.value)}
          onKeyDown=${e => { if (e.key === 'Escape'){ e.stopPropagation(); setInputFor(null); } }}/>
        <button class="pm-btn pri" type="submit" disabled=${sending || !text.trim()}>${t('Send')}</button></form>`}
    </div>
    <div class="pm-foot" dir=${uiDir}>
      ${isMulti && html`<button class="pm-btn pri" disabled=${sending} onClick=${nextMulti}>${t('Next')}</button>`}
      ${!deny && d.kind !== 'blocked' && html`<button class="pm-btn" disabled=${sending} onClick=${cancel}>${t('Cancel')}</button>`}
      <button class="pm-btn" onClick=${goTerminal}><${Icon} d=${TERM} size=${13}/>${t('Go to terminal')}</button>
      ${st ? html`<span class=${'pm-st ' + st.cls} role="status">${st.msg}</span>`
        : d.kind !== 'blocked' && html`<span class="pm-hint">${t(isMulti ? '↑↓ choose · Space toggle · Enter next · Esc cancel' : deny ? '↑↓ choose · Enter answer · 1–9 · Esc No' : '↑↓ choose · Enter answer · 1–9 · Esc cancel')}</span>`}
    </div>
  </div>`;
}
