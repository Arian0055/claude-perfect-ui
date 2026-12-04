// claude-perfect-ui · mounts the Preact parts of the page (the message list stays plain JS)
import { html, mount } from './lib.js';
import { TopBar } from './topbar.js';
import { Dock, Working } from './bottom.js';
import { Composer } from './composer.js';
import { PermissionBanner } from './permission.js';
import { ProjectsLayer, ProjectsButton } from './projects.js';
import { Welcome } from './welcome.js';

mount(document.querySelector('header.top .ctrl'), html`<${TopBar}/>`);
// same Projects button again in the sidebar head; CSS shows one of the two (sidebar open → sidebar one)
mount(document.querySelector('#side .sd-pj'), html`<${ProjectsButton}/>`);
mount(document.getElementById('working'), html`<${Working}/>`);
mount(document.getElementById('dockRoot'), html`<${Dock}/>`);
mount(document.getElementById('composerRoot'), html`<${Composer}/>`);
{ const cr = document.getElementById('composerRoot'), pr = document.createElement('div'); pr.id = 'permRoot';
  if (cr) cr.before(pr); else document.body.appendChild(pr);
  mount(pr, html`<${PermissionBanner}/>`); }
mount(document.body.appendChild(document.createElement('div')), html`<${ProjectsLayer}/>`);
if (window.FIRST_RUN) mount(document.body.appendChild(document.createElement('div')), html`<${Welcome}/>`);
