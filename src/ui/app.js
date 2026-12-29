// App shell: builds the repository, wires a simple hash router, and renders
// the selected screen. The UI depends only on the Repository interface and
// the pure core modules — never on how data is stored.

import { ApiRepository } from '../data/apiRepository.js';
import { el, clear } from './dom.js';
import { toast } from './toast.js';

import { renderStandings } from './screens/standings.js';
import { renderSubmissions } from './screens/submissions.js';
import { renderEntries } from './screens/entries.js';
import { renderLineups } from './screens/lineups.js';
import { renderPlayers } from './screens/players.js';
import { renderScores } from './screens/scores.js';
import { renderSettings } from './screens/settings.js';

const ROUTES = [
  { id: 'standings', label: 'Standings', render: renderStandings },
  { id: 'submissions', label: 'Submissions', render: renderSubmissions },
  { id: 'lineups', label: 'Lineups', render: renderLineups },
  { id: 'scores', label: 'Scores', render: renderScores },
  { id: 'players', label: 'Players', render: renderPlayers },
  { id: 'entries', label: 'Entries', render: renderEntries },
  { id: 'settings', label: 'Settings', render: renderSettings },
];

const ICON = '/icon.svg';

const ctx = {
  repo: null,
  navigate: (routeId) => { location.hash = `#/${routeId}`; },
  rerender: () => route(),
};

function currentRouteId() {
  const id = (location.hash || '').replace(/^#\/?/, '');
  return ROUTES.some((r) => r.id === id) ? id : ROUTES[0].id;
}

async function route() {
  const routeId = currentRouteId();
  const app = document.getElementById('app');
  clear(app);
  app.appendChild(renderNav(routeId));
  if (ctx.readOnly) {
    app.appendChild(el('div', { class: 'banner warn readonly-banner',
      text: 'Read-only preview. You can look around, but changes are disabled.' }));
  }

  const main = el('main', { class: 'screen' });
  app.appendChild(main);

  const def = ROUTES.find((r) => r.id === routeId);
  try {
    await def.render(main, ctx);
  } catch (err) {
    if (err && (err.code === 401 || err.code === 403)) return renderLogin();
    clear(main);
    main.appendChild(el('div', { class: 'error', text: `Error: ${err.message}` }));
    main.appendChild(el('button', { class: 'btn', type: 'button', text: 'Try again', onClick: route }));
    console.error(err);
  }
}

function renderNav(activeId) {
  return el('nav', { class: 'nav' }, el('div', { class: 'nav-in' }, [
    el('div', { class: 'brand' }, [el('img', { src: ICON, alt: '' }), el('span', { text: document.title })]),
    el('div', { class: 'tabs' },
      ROUTES.map((r) => el('a', {
        class: 'tab' + (r.id === activeId ? ' active' : ''),
        href: `#/${r.id}`, text: r.label,
        'aria-current': r.id === activeId ? 'page' : null,
      }))
    ),
    el('a', { class: 'tab logout', href: '#', text: 'Log out',
      onClick: async (e) => { e.preventDefault(); await fetch('/api/auth/logout', { method: 'POST' }); renderLogin(); } }),
  ]));
}

// Admin login card.
function renderLogin() {
  const app = document.getElementById('app');
  clear(app);
  const pw = el('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const err = el('div', { class: 'error', role: 'alert' });
  const form = el('form', { class: 'login-card' }, [
    el('img', { src: ICON, alt: '' }),
    el('h1', { text: document.title }), // "<pool name> admin", set by the server
    el('label', {}, ['Admin password', pw]),
    el('button', { class: 'btn primary', type: 'submit', text: 'Log in' }),
    err,
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await fetch('/api/auth/admin', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pw.value }),
    }).catch(() => new Response('{"error":"No connection to the pool."}', { status: 503 }));
    if (res.ok) { boot(); }
    else {
      const { error } = await res.json().catch(() => ({}));
      clear(err);
      err.appendChild(document.createTextNode(error || 'Could not log in'));
    }
  });
  app.appendChild(el('div', { class: 'login-wrap' }, form));
}

async function boot() {
  ctx.repo = new ApiRepository();
  let me = { role: null };
  try { me = await fetch('/api/me').then((r) => r.json()); } catch {}
  if (me.role !== 'admin' && me.role !== 'viewer') return renderLogin();
  ctx.role = me.role;
  ctx.readOnly = me.role === 'viewer';
  if (ctx.readOnly) applyReadOnly(ctx.repo);
  route();
}

// For the viewer (read-only) role: block all writes client-side with a toast,
// returning benign values so screens don't crash. The server also rejects
// writes for viewers, so this is just for UX.
function applyReadOnly(repo) {
  const benign = {
    saveConfig: (c) => c, saveEntry: (e) => e, upsertPlayer: (p) => p, saveLineup: (l) => l,
    setEntryCode: () => ({ ok: true }),
    importSleeperPlayers: () => ({ imported: 0, teams: [] }),
    syncSleeperScores: () => ({ results: [], season: '' }),
    deleteEntry: () => {}, deletePlayer: () => {}, setPlayerScore: () => ({}), importAll: () => ({}),
  };
  let last = 0;
  for (const [name, fn] of Object.entries(benign)) {
    repo[name] = async (...args) => {
      const now = Date.now();
      if (now - last > 1500) { toast('Read-only preview: changes are disabled'); last = now; }
      return fn(...args);
    };
  }
}

// Screens save as you type or tap, and most don't catch errors. Without this a
// failed save looks saved. Redrawing puts back what the pool really has.
window.addEventListener('unhandledrejection', ({ reason }) => {
  const message = reason?.message || 'Something went wrong.';
  toast(reason?.unsaved ? `Not saved. ${message}` : message, { duration: 12000 });
  if (reason?.unsaved) route();
});

window.addEventListener('hashchange', () => { if (ctx.repo) route(); });
window.addEventListener('DOMContentLoaded', boot);
