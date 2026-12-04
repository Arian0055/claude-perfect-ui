// claude-perfect-ui · top bar controls: Projects button, token stats, Settings button + panel (Preact)
import { html, useStore, useState, useEffect, useRef, t, Icon } from './lib.js';
import { ProjectsButton } from './projects.js';
import { PathChip } from './pathchip.js';

const GEAR = '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>';

function Meta(){
  useStore(['sessions', 'current', 'lang']);
  const cur = sessions.find(s => s.sid === current);
  // no session picked yet (still loading): placeholder pills the same size as the real ones
  if (!cur) return html`<div id="meta" aria-busy="true"><span class="sk sk-pill"></span><span class="sk sk-pill"></span><span class="sk sk-pill"></span></div>`;
  const Pill = ({ cls, tip, k, v, hot }) => html`<span class=${cls} data-tip=${t(tip)}><span class="k">${t(k)} </span><span class=${'v' + (hot ? ' hot' : '')}>${fmtTok(v)}</span></span>`;
  return html`<div id="meta">
    <${Pill} cls="tip-l" tip="Tokens Claude wrote since your last prompt (the current or last answer)." k="Last reply" v=${cur.last} hot/>
    <${Pill} tip="All tokens Claude wrote in this session." k="Total out" v=${cur.tok}/>
    <${Pill} cls="tip-r" tip="How much of the context window the last turn used (what Claude reads each turn)." k="Context" v=${cur.ctx}/>
  </div>`;
}

// ---- settings panel ----
const Row = ({ title, hint, children }) => html`
  <div class="srow"><span class="st"><b>${t(title)}</b><small>${t(hint)}</small></span>${children}</div>`;

function Switch({ k, title, hint }){
  return html`<${Row} title=${title} hint=${hint}>
    <button class="switch" role="switch" aria-checked=${String(!!Store.get(k))} aria-label=${t(title)} onClick=${() => Store.set(k, !Store.get(k))}></button>
  </${Row}>`;
}

function Seg({ k, opts, label }){
  return html`<div class="seg2" role="group" aria-label=${t(label)}>
    ${opts.map(([v, l, attrs]) => html`<button aria-pressed=${String(Store.get(k) === v)} lang=${attrs} onClick=${() => Store.set(k, v)}>${attrs ? l : t(l)}</button>`)}
  </div>`;
}

const SWITCHES_MSG = [
  ['showTools', 'Tool calls', 'Bash, Edit, Read… rows. Key: T'],
  ['groupTools', 'Group long tool runs', '4+ calls in a row fold into one row'],
  ['showTok', 'Token counts', 'Per reply, top bar, tabs and agents'],
  ['showTime', 'Times', 'Clock time on each message'],
  ['showSys', 'System notes', 'Skill loaded, context summary, system lines'],
  ['collapseCode', 'Fold code blocks', 'Code starts closed; click to open'],
  ['expandReports', 'Open agent reports', 'Show agent reports expanded'],
  ['autoFa', 'Translate replies to Farsi', 'Offline translator on this Mac, nothing is sent out. Key: F'],
];
const SWITCHES_BEH = [
  ['groupTabs', 'Group tabs by project', 'Tabs of the same folder sit together. Right-click a tab or group for colors'],
  ['autoScroll', 'Stick to latest', 'Keep the newest message in view'],
  ['autoHide', 'Hide top bar on scroll', 'Bar hides while you scroll down'],
];
const KEYS = [['J', 'Next prompt of yours'], ['K', 'Previous prompt of yours'], ['T', 'Show / hide tool calls'], ['F', 'Replies in Farsi on / off'],
  ['G', 'Jump to latest message'], ...(window.TABS_TOP_ENABLED !== false ? [['B', 'Tabs: top / sidebar']] : []),['+ −', 'Text size'], ['?', 'Open settings'], ['Esc', 'Close panel / preview']];
// ---- sounds (js/sound.js plays them) ----
const PLAY = '<path d="M8 5v14l11-7z"/>';
const TestBtn = ({ name, label }) => html`<button class="snd-test" aria-label=${t('Test sound') + ': ' + t(label)} title=${t('Test sound')}
  onClick=${() => window.Sound && Sound.tone(name)}><${Icon} d=${PLAY}/></button>`;
function SoundSwitch({ k, title, hint, name }){
  return html`<${Row} title=${title} hint=${hint}>
    <${TestBtn} name=${name} label=${title}/>
    <button class="switch" role="switch" aria-checked=${String(!!Store.get(k))} aria-label=${t(title)} onClick=${() => Store.set(k, !Store.get(k))}></button>
  </${Row}>`;
}
// desktop notifications (js/notify.js): asks the browser / Mac app for permission only when switched on here
function Notifications(){
  const [msg, setMsg] = useState('');
  const N = window.Notify;
  const toggle = async () => {
    if (notify){ notify = false; setMsg(''); return; }
    if (!N || !N.supported()){ setMsg(t('This browser cannot show notifications')); return; }
    const p = await N.request();
    if (p === 'granted'){ notify = true; setMsg(''); N.show(current, 'Claude Perfect UI', t('Notifications are on')); }
    else setMsg(t('Notifications are blocked. Allow them in the browser or System Settings.'));
  };
  return html`
    <${Row} title="Desktop notifications" hint="Reply finished, a question, or a permission request">
      <button class="switch" role="switch" aria-checked=${String(!!notify)} aria-label=${t('Desktop notifications')} onClick=${toggle}></button>
    </${Row}>
    ${msg && html`<div class="hint" role="status">${msg}</div>`}
    ${notify && html`<${Switch} k="notifyAway" title="Only when the window is not focused" hint="No notification while you are looking at the viewer"/>`}`;
}
function Sounds(){
  // turning sounds on is a click, so the browser lets us play a preview right away
  const master = () => { const on = !sound; sound = on; if (on && window.Sound) setTimeout(() => Sound.tone('done'), 30); };
  return html`<section><h4>${t('Sounds & notifications')}</h4>
    <${Notifications}/>
    <${Row} title="Sound effects" hint="A soft tone when a session needs your attention">
      <button class="switch" role="switch" aria-checked=${String(!!sound)} aria-label=${t('Sound effects')} onClick=${master}></button>
    </${Row}>
    ${sound && html`
      <${SoundSwitch} k="soundDone" name="done" title="Reply finished" hint="Claude finished its turn in a session"/>
      <${SoundSwitch} k="soundAsk" name="ask" title="Needs your answer" hint="Claude asks a question or wants plan approval"/>
      <${Row} title="Volume" hint="Sounds are short and soft">
        <${Seg} k="soundVol" label="Volume" opts=${[['low', 'Low'], ['med', 'Medium'], ['high', 'High']]}/>
      </${Row}>
      <${Row} title="When to play" hint="“When away” = window in background or another tab">
        <${Seg} k="soundWhen" label="When to play" opts=${[['always', 'Always'], ['away', 'When away']]}/>
      </${Row}>`}
  </section>`;
}
const APP_VER =(navigator.userAgent.match(/(?:ClaudePerfectUI|ClaudeView)\/([\w.\-]+)/) || [])[1];

function Panel(){
  useStore(Object.keys(DEFAULTS));
  return html`<div class="setpop show" role="dialog" aria-label=${t('Settings')} dir=${lang === 'en' ? 'ltr' : 'rtl'} onClick=${e => e.stopPropagation()}>
    <div class="sp-head"><b>${t('Settings')}</b><span class="sp-sub">${t('Saved in this browser')}</span>
      <button class="sp-x" aria-label=${t('Close settings')} onClick=${() => toggleSettings(false)}>✕</button></div>
    <div class="sp-body">
      <section><h4>${t('Language')}</h4>
        <${Row} title="UI language" hint="Menus, labels and tooltips">
          <${Seg} k="lang" label="UI language" opts=${[['fa', 'فارسی', 'fa'], ['ar', 'العربية', 'ar'], ['en', 'English', 'en']]}/>
        </${Row}>
      </section>
      <section><h4>${t('Reading')}</h4>
        <${Row} title="Theme" hint="System follows your computer’s light / dark mode">
          <${Seg} k="theme" label="Theme" opts=${[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]}/>
        </${Row}>
        <${Row} title="Text size" hint="Keys: + and −">
          <div class="stepper" role="group" aria-label=${t('Text size')}>
            <button aria-label=${t('Smaller text')} disabled=${fontSize <= 13} onClick=${() => setFont(fontSize - 1)}><span style="font-size:11px">A</span></button>
            <button aria-label=${t('Reset text size')} title=${t('Click to reset to 17')} onClick=${() => setFont(17)}>${fontSize}</button>
            <button aria-label=${t('Larger text')} disabled=${fontSize >= 26} onClick=${() => setFont(fontSize + 1)}><span style="font-size:16px">A</span></button>
          </div>
        </${Row}>
        <${Row} title="Column width" hint="Narrow is easier to read">
          <${Seg} k="wide" label="Column width" opts=${[[false, 'Narrow'], [true, 'Wide']]}/>
        </${Row}>
        <${Row} title="Line spacing" hint="Space between lines of text">
          <${Seg} k="lineH" label="Line spacing" opts=${[['tight', 'Tight'], ['normal', 'Normal'], ['airy', 'Airy']]}/>
        </${Row}>
      </section>
      <section><h4>${t('Messages')}</h4>${SWITCHES_MSG.map(([k, a, b]) => html`<${Switch} k=${k} title=${a} hint=${b}/>`)}</section>
      <section><h4>${t('Behavior')}</h4>
        ${window.TABS_TOP_ENABLED !== false && html`<${Row} title="Tabs position" hint="Session tabs on top or in a side list. Key: B">
          <${Seg} k="tabsPos" label="Tabs position" opts=${[['top', 'Top'], ['side', 'Sidebar']]}/>
        </${Row}>`}
        ${SWITCHES_BEH.map(([k, a, b]) => html`<${Switch} k=${k} title=${a} hint=${b}/>`)}
        <${Row} title="Messages per page" hint="How many load before “Show older”">
          <${Seg} k="pageSize" label="Messages per page" opts=${[[10, '10'], [20, '20'], [50, '50']]}/>
        </${Row}>
      </section>
      <${Sounds}/>
      <section><h4>${t('Keyboard shortcuts')}</h4>
        <div class="keys">${KEYS.map(([k, d]) => html`<div><span class="kbd">${k}</span> ${t(d)}</div>`)}</div>
        <div class="hint">${t('Works with any keyboard layout (Persian too). Shift-click a link = separate window.')}</div>
      </section>
    </div>
    <div class="sp-foot"><span class="sp-ver">${APP_VER ? 'Claude Perfect UI ' + APP_VER : ''}</span>
      <button class="btn" onClick=${resetSettings}>${t('Reset to defaults')}</button></div>
  </div>`;
}

function SettingsMenu(){
  useStore(['setOpen', 'lang']);
  const ref = useRef(null);
  useEffect(() => {
    const off = e => { if (setOpen && ref.current && !ref.current.contains(e.target)) toggleSettings(false); };
    document.addEventListener('click', off);
    return () => document.removeEventListener('click', off);
  }, []);
  return html`<div class="setwrap" ref=${ref}>
    <button class=${'tgl tip-r' + (setOpen ? ' tipoff' : '')} aria-expanded=${String(setOpen)} aria-haspopup="dialog"
      data-tip=${t('Settings — text, messages, behavior, shortcuts')} onClick=${e => { e.stopPropagation(); toggleSettings(); }}>
      <${Icon} d=${GEAR}/><span class="lbl">${t('Settings')}</span></button>
    ${setOpen && html`<${Panel}/>`}
  </div>`;
}

export function TopBar(){
  return html`<${ProjectsButton}/><${PathChip}/><${Meta}/><${SettingsMenu}/>`;
}
