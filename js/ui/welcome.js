// claude-perfect-ui · first-run setup: pick language (+ theme, tabs position). Shown once.
// Every pick applies live (it just sets the store key), so the user sees the result before "Start".
import { html, useStore, useEffect, useState, t } from './lib.js';

const LANGS = [
  ['en', 'English', 'Left to right', 'Aa'],
  ['fa', 'فارسی', 'راست به چپ', 'فا'],
  ['ar', 'العربية', 'من اليمين إلى اليسار', 'عر'],
];

function Pick({ k, opts }){
  useStore([k, 'lang']);
  return html`<div class="wl-seg" role="radiogroup">
    ${opts.map(([v, label]) => html`<button role="radio" aria-checked=${window[k] === v} class=${window[k] === v ? 'on' : ''}
      onClick=${() => { window[k] = v; }}>${t(label)}</button>`)}
  </div>`;
}

export function Welcome(){
  useStore(['lang']);
  const [open, setOpen] = useState(true);
  const done = () => {
    try { localStorage.setItem('faview-welcomed', '1'); } catch (e) {}
    if (typeof saveSettings === 'function') saveSettings();
    setOpen(false);
  };
  useEffect(() => {
    const k = e => {
      if (!open) return;
      if (e.key === 'Enter' || e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); done(); }
    };
    document.addEventListener('keydown', k, true);
    return () => document.removeEventListener('keydown', k, true);
  }, [open]);
  if (!open) return null;
  const dir = lang === 'en' ? 'ltr' : 'rtl';
  return html`<div class="wl-back" data-ui>
    <div class="wl" role="dialog" aria-modal="true" aria-labelledby="wl-h" dir=${dir}>
      <div class="wl-top">
        <div class="wl-logo" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h10M4 18h13"/></svg></div>
        <h2 id="wl-h">${t('Welcome to Claude Perfect UI')}</h2>
        <p>${t('Pick your language. You can change everything later in Settings.')}</p>
      </div>
      <div class="wl-langs" role="radiogroup" aria-label=${t('Language')}>
        ${LANGS.map(([v, name, sub, glyph]) => html`<button role="radio" aria-checked=${lang === v}
            class=${'wl-lang' + (lang === v ? ' on' : '')} onClick=${() => { window.lang = v; }}>
          <span class="wl-g" dir=${v === 'en' ? 'ltr' : 'rtl'}>${glyph}</span>
          <span class="wl-n" dir=${v === 'en' ? 'ltr' : 'rtl'}>${name}</span>
          <span class="wl-s" dir=${v === 'en' ? 'ltr' : 'rtl'}>${sub}</span>
        </button>`)}
      </div>
      <div class="wl-row"><span>${t('Theme')}</span><${Pick} k="theme" opts=${[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]}/></div>
      <div class="wl-row"><span>${t('Tabs position')}</span><${Pick} k="tabsPos" opts=${[['top', 'Top'], ['side', 'Sidebar']]}/></div>
      <button class="wl-go" onClick=${done}>${t('Start')}</button>
    </div>
  </div>`;
}
