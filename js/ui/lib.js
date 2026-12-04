// claude-perfect-ui · Preact helpers (ES module, no build; versions pinned in index.html import map)
// Old plain-script globals (Store, tr, esc, fmtTok, cache, scroller, …) are reachable from modules.
import { h, render } from 'preact';
import { useState, useEffect, useRef, useLayoutEffect } from 'preact/hooks';
import htm from 'htm';

export const html = htm.bind(h);
export { render, useState, useEffect, useRef, useLayoutEffect };

// re-render a component when any of these store keys change
export function useStore(keys){
  const [, bump] = useState(0);
  useEffect(() => Store.sub(changed => { if (keys.some(k => changed.has(k))) bump(n => n + 1); }), []);
}

// translated text; components that use it should include 'lang' in useStore keys
export const t = s => tr(s);

// mount a component into an element; data-ui keeps the old i18n DOM walker away
export function mount(el, vnode){
  if (!el) return;
  el.setAttribute('data-ui', '');
  el.textContent = '';
  render(vnode, el);
}

export const Icon = ({ d, size = 15, sw = 2 }) => html`
  <svg width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width=${sw}
       stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: d }}></svg>`;
