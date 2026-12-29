// Participant app: log in with EntryID + code, fill in your card pick by pick,
// and see the standings and everyone's locked lineups. The server re-checks
// every pick and is authoritative.

import { el, clear } from '../dom.js';
import { toast } from '../toast.js';
import { fmtDate } from '../board.js';
import { cardView, cantPlay, fitNames, lastName, roundName, roundTotal, points } from '../card.js';
import { openPicker } from './picker.js';
import { getWeek } from '../../core/config.js';
import { isLineupLocked } from '../../core/rules.js';
import { currentWeek, roundOver } from '../../core/rounds.js';
import { demoApi, resetDemo, DEMO_ENTRY_ID, DEMO_CODE } from './demoApi.js';

const app = () => document.getElementById('app');
const state = { me: null, config: null, players: {}, myLineups: [], cards: null, standings: null,
  tab: 'card', focus: null, viewing: null, justPicked: null, loadedAt: 0 };

// On a wide screen the card and the standings sit side by side.
const wide = window.matchMedia('(min-width: 900px)');
const REFRESH_MS = 30 * 1000;

// /demo serves this same app with fake, browser-only data (see demoApi.js).
const DEMO = window.__POOL_DEMO__ === true;
const api = DEMO ? demoApi : httpApi;

async function httpApi(method, url, body) {
  const res = await fetch(url, {
    method, credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch(() => { throw new Error('No connection. Check your signal and try again.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Error ${res.status}`); e.status = res.status; e.data = data; throw e; }
  return data;
}

// ---------- Login ----------
async function renderLogin() {
  const config = await api('GET', '/api/config').catch(() => null); // public route
  clear(app());
  // No auto-capitalize/correct: phones would turn "john" into "John".
  const noFix = { autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', spellcheck: 'false' };
  const id = el('input', { class: 'input', ...noFix });
  const code = el('input', { class: 'input', type: 'password', ...noFix });
  const err = el('div', { class: 'error', role: 'alert' });
  if (DEMO) { id.value = DEMO_ENTRY_ID; code.value = DEMO_CODE; }
  const form = el('form', { class: 'login-card' }, [
    el('img', { src: '/icon.svg', alt: '' }),
    el('h1', { text: (config && config.poolName) || 'Playoff Pool' }),
    el('p', { class: 'muted', text: DEMO
      ? 'The demo login is already filled in.'
      : 'Log in to pick your players for each playoff round.' }),
    el('label', {}, ['EntryID', id]),
    el('label', {}, ['Login code', code]),
    el('button', { class: 'btn primary', type: 'submit', text: 'Log in' }),
    err,
    ...(DEMO ? [] : [
      el('p', { class: 'muted', text: 'Lost your code? The commissioner can look it up.' }),
      el('a', { class: 'admin-link', href: '/admin', text: 'Admin login' }),
    ]),
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clear(err);
    try {
      await api('POST', '/api/auth/participant', { entryId: id.value.trim(), code: code.value });
      boot();
    } catch (ex) { err.textContent = ex.message; }
  });
  const banner = demoBanner();
  if (banner) app().appendChild(banner);
  app().appendChild(el('div', { class: 'login-wrap' }, form));
}

function demoBanner() {
  if (!DEMO) return null;
  return el('div', { class: 'demo-note' }, el('div', {}, [
    el('span', { text: 'Demo with made-up games. Nothing reaches the real pool.' }),
    el('a', { href: '#', text: 'Start over',
      onClick: (e) => { e.preventDefault(); resetDemo(); location.reload(); } }),
  ]));
}

// ---------- Data ----------
let saves = 0; // picks saved since the page opened

async function loadData() {
  const savesBefore = saves;
  const [config, myLineups, cards, standings] = await Promise.all(
    ['/api/config', '/api/lineups/mine', '/api/cards', '/api/standings'].map((url) => api('GET', url)));
  Object.assign(state, { config, cards, standings, loadedAt: Date.now() });
  // A pick saved while this was loading is newer than what was loaded. Saving
  // sends the whole lineup, so an old copy here would erase it on the next pick.
  if (saves === savesBefore) state.myLineups = myLineups;
}

const isLocked = (week) => isLineupLocked({}, week.deadline);
const myLocked = (week) => isLineupLocked(state.myLineups.find((l) => l.week === week.id), week.deadline);
const slotsOf = (lineups) => Object.fromEntries(lineups.map((l) => [l.week, l.slots]));
const mySlots = () => slotsOf(state.myLineups);
const slotsFor = (entryId) => (entryId === state.me.entryId ? mySlots()
  : slotsOf(state.cards.lineups.filter((l) => l.entryId === entryId)));

// Picks save one at a time. Sends the whole lineup, as the API expects.
async function savePick(week, slot, playerId, original) {
  const revision = original?.revision;
  const slots = { ...original?.slots, [slot.id]: playerId || undefined };
  try {
    const saved = await api('PUT', `/api/lineups/mine/${encodeURIComponent(week.id)}`, { slots, revision });
    saves++;
    state.myLineups = [...state.myLineups.filter((l) => l.week !== week.id), saved];
  } catch (ex) {
    if (ex.status === 409) state.loadedAt = 0;
    if (ex.status === 423) state.loadedAt = 0; // it locked while this page was open: refresh soon
    if (ex.status === 401) throw new Error('You’ve been logged out. Reload the page to log in again.');
    throw new Error(ex.data?.errors?.map((e) => e.message).join('. ') || ex.message);
  }
}

function pick(week, slot) {
  // Pin the version the picker displayed, even if a refresh arrives while open.
  const original = state.myLineups.find((l) => l.week === week.id);
  const before = original?.slots[slot.id] || null;
  openPicker({ config: state.config, players: state.players, myLineups: state.myLineups,
    entryId: state.me.entryId, week, slot,
    onSave: async (playerId) => {
      await savePick(week, slot, playerId, original);
      state.focus = week.id;
      state.justPicked = playerId ? `${week.id}-${slot.id}` : null;
      render();
      const name = playerId && lastName(state.players[playerId]?.name || playerId);
      toast(name ? `${name} saved for ${roundName(week)}` : `Pick removed from ${roundName(week)}`, {
        alone: true,
        actionLabel: 'Undo',
        onAction: async () => {
          // Other slots may have changed while this Undo was on screen.
          const current = state.myLineups.find((l) => l.week === week.id);
          if (!current || (current.slots[slot.id] || null) !== (playerId || null)) {
            return toast('That pick has changed since. Nothing was undone.');
          }
          try { await savePick(week, slot, before, current); render(); }
          catch (ex) { toast(ex.message); }
        },
      });
    } });
}

// ---------- Screens ----------
function render() {
  const { config } = state;
  const keepScroll = window.scrollY;
  const focused = document.activeElement?.id;
  if (!getWeek(config, state.focus)) state.focus = currentWeek(config).id;
  if (wide.matches && state.tab === 'standings') state.tab = 'card';

  clear(app());
  const tab = (id, label) => el('button', { class: 'tab' + (state.tab === id ? ' active' : ''), id: `tab-${id}`, type: 'button',
    'aria-current': state.tab === id ? 'page' : null, text: label,
    onClick: () => { state.tab = id; state.viewing = null; render(); window.scrollTo(0, 0); } });
  app().appendChild(el('nav', { class: 'nav' }, el('div', { class: 'nav-in' }, [
    el('div', { class: 'brand' }, [el('img', { src: '/icon.svg', alt: '' }), el('span', { text: config.poolName || 'Playoff Pool' })]),
    el('div', { class: 'tabs' }, [
      tab('card', wide.matches ? 'Card and standings' : 'My card'),
      wide.matches ? null : tab('standings', 'Standings'),
      tab('rules', 'Rules'),
    ]),
    el('button', { class: 'tab logout', type: 'button', text: 'Log out',
      onClick: async () => { await api('POST', '/api/auth/logout'); location.reload(); } }),
  ])));
  const banner = demoBanner();
  if (banner) app().appendChild(banner);

  app().appendChild(el('main', { class: 'screen' }, state.tab === 'rules' ? rules() : el('div', { class: 'panes' }, [
    state.tab === 'card' ? el('section', { class: 'pane', 'aria-label': 'My card' }, myCard()) : null,
    state.tab === 'standings' || wide.matches
      ? el('section', { class: 'pane', 'aria-label': 'Standings' }, state.viewing ? theirCard() : standings()) : null,
  ])));

  state.justPicked = null;
  fitNames();
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  window.scrollTo(0, keepScroll);
}

function headline(title, text, total, live, level = 'h1') {
  return el('div', { class: 'say' }, [
    el('div', {}, [el(level, { text: title }), text ? el('p', { class: 'muted', text }) : null]),
    total === null ? null : el('div', { class: 'sum' + (live ? ' live' : '') }, ['Total', el('b', { text: points(total) })]),
  ]);
}

function card(id, entryId, own) {
  return cardView({ id, config: state.config, players: state.players, scores: state.cards.scores, focus: state.focus,
    lineups: slotsFor(entryId), lockedIn: own ? myLocked : isLocked, justPicked: own ? state.justPicked : null,
    onFocus: (weekId) => { state.focus = weekId; render(); },
    onPick: own ? pick : null });
}

const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const numberWord = (n) => NUMBERS[n] || String(n);
const nth = (n) => n + ((n % 100 > 10 && n % 100 < 14 ? null : ['th', 'st', 'nd', 'rd'][n % 10]) || 'th');
const leftIn = (week, entryId) => roundTotal(week, slotsFor(entryId)[week.id], state.cards.scores, state.players).left;

function myCard() {
  const { config, standings: { rows }, me } = state;
  const week = currentWeek(config);
  const mine = rows.find((r) => r.entryId === me.entryId);
  const total = mine ? mine.total : 0;
  const locked = myLocked(week);
  const live = locked && !roundOver(week);
  const size = config.rosterSlots.length;
  const picks = config.rosterSlots.filter((s) => mySlots()[week.id]?.[s.id]).length - deadIn(week).length;
  let title;
  let text;
  if (!locked) {
    title = picks === size ? `${roundName(week)} is set` : `${numberWord(size - picks)} ${size - picks === 1 ? 'pick' : 'picks'} to go`;
    text = week.deadline
      ? `${roundName(week)} locks ${fmtDate(week.deadline)}, all ${numberWord(size).toLowerCase()} at once.`
      : `${roundName(week)} has no lock time yet. You can change picks until it locks.`;
  } else {
    const rank = mine ? mine.rank : rows.length;
    title = live ? `You’re ${nth(rank)}` : `You finished ${nth(rank)}`;
    const left = leftIn(week, me.entryId);
    const gap = gapText(rows, mine);
    text = !live ? `${gap}.` : left ? `${gap}, with ${left} of your ${size} players still to finish.` : `${gap}. Your players are done for this round.`;
  }
  const dead = deadPicks();
  return [
    headline(title, text, config.weeks.some(isLocked) ? total : null, live && leftIn(week, me.entryId) > 0),
    card('mine', me.entryId, true),
    dead ? el('p', { class: 'note alert', text: dead }) : null,
    el('p', { class: 'note', text: live ? 'White is final. Yellow is still in play.'
      : config.weeks.some((w) => !myLocked(w) && w.id !== week.id) ? 'Tap a box to pick. You can fill in later rounds early and change them until they lock.' : '' }),
  ];
}

function gapText(rows, mine) {
  const others = rows.filter((r) => r !== mine);
  if (!mine || !others.length) return 'No one else is in the pool yet';
  const best = others[0]; // rows are sorted
  const gap = mine.total - best.total;
  if (Math.abs(gap) < 0.005) return `Tied with ${best.name}`;
  return `${points(Math.abs(gap))} ${gap > 0 ? 'ahead of' : 'behind'} ${best.name}`;
}

// Picks in an open round that can't play, usually because the team lost since.
const deadIn = (week) => Object.values(mySlots()[week.id] || {})
  .map((pid) => ({ player: state.players[pid], why: cantPlay(state.config, week, state.players[pid]?.team) }))
  .filter((x) => x.player && x.why);

function deadPicks() {
  const lists = state.config.weeks.filter((w) => !myLocked(w) && deadIn(w).length)
    .map((w) => `Can’t play in the ${roundName(w)} round: ${deadIn(w).map(({ player, why }) => `${lastName(player.name)} (${why})`).join(', ')}.`);
  return lists.length ? `${lists.join(' ')} Tap a crossed-out name to pick again.` : '';
}

function theirCard() {
  const row = state.standings.rows.find((r) => r.entryId === state.viewing);
  const allLocked = state.config.weeks.every(isLocked);
  return [
    el('button', { class: 'btn', id: 'back', type: 'button', text: 'Back to standings',
      onClick: () => { const id = `row-${state.viewing}`; state.viewing = null; render(); document.getElementById(id)?.focus(); } }),
    headline(row.name, `${nth(row.rank)} place.${allLocked ? '' : ' Later picks stay hidden until each round locks.'}`,
      row.total, state.config.weeks.some((w) => isLocked(w) && leftIn(w, row.entryId)), 'h2'),
    card('theirs', row.entryId, false),
  ];
}

function standings() {
  const { config, me, standings: { rows, weeklyWinners } } = state;
  const played = config.weeks.filter(isLocked);
  const week = played[played.length - 1];
  const title = el('div', { class: 'say' }, el(state.tab === 'standings' ? 'h1' : 'h2', { text: 'Standings' }));
  const label = (r) => (r.entryId === me.entryId && !DEMO ? `${r.name} (you)` : r.name);
  if (!week) {
    const first = config.weeks[0];
    return [title,
      el('p', { class: 'muted', text: `Points and everyone’s cards show here once ${roundName(first)} locks${first.deadline ? `, ${fmtDate(first.deadline)}` : ''}.` }),
      el('ul', { class: 'names' }, rows.map((r) => el('li', { text: label(r) })))];
  }
  const winners = played.filter((w) => weeklyWinners[w.id]);
  return [
    title,
    el('div', { class: 'rows-head', 'aria-hidden': 'true' }, ['', 'Tap a name for the card', week.id, 'Total'].map((text) => el('span', { text }))),
    el('ol', { class: 'rows' }, rows.map((r) => {
      const left = leftIn(week, r.entryId);
      const box = (cls, n) => el('span', { class: `box ${cls}${left ? ' live' : ''}` }, el('span', { class: 'pts', text: points(n) }));
      return el('li', {}, el('button', { type: 'button', id: `row-${r.entryId}`, class: r.entryId === me.entryId ? 'me' : '',
        onClick: () => {
          if (r.entryId === me.entryId) state.tab = 'card'; else state.viewing = r.entryId;
          render();
          if (!wide.matches) window.scrollTo(0, 0);
          document.getElementById('back')?.focus({ preventScroll: true });
        } }, [
        el('span', { class: 'rk', text: String(r.rank) }),
        el('span', { class: 'who' }, [label(r), left ? el('small', { text: `${left} still to finish` }) : null]),
        box('', r.byWeek[week.id]), box('tot', r.total),
      ]));
    })),
    winners.length ? el('h3', { text: 'Round winners' }) : null,
    winners.length ? el('ul', { class: 'facts' }, winners.map((w) => {
      const { points: high, entries } = weeklyWinners[w.id];
      return el('li', {}, [el('b', { text: roundName(w) }),
        el('span', { text: `${entries.map((e) => e.name).join(' and ')}, ${points(high)}${roundOver(w) ? '' : ' so far'}` })]);
    })) : null,
  ];
}

function rules() {
  const { config } = state;
  const counts = {};
  for (const s of config.rosterSlots) (counts[s.label] ||= { n: 0, positions: s.positions }).n++;
  const roster = Object.entries(counts).map(([label, { n, positions }]) => `${n} ${label}${positions.length > 1 ? ` (${positions.join(', ')})` : ''}`).join(', ');
  const facts = [
    ['Lineup', `Each round you pick ${roster}.`],
    config.playerReuseAllowed ? null : ['Once only', 'You can use a player in one round only. When you pick, the list shows who you’ve already used and where.'],
    ['Saving', 'A pick saves when you tap it. You can change it until the round locks.'],
    ['Lock', `All ${numberWord(config.rosterSlots.length).toLowerCase()} picks lock at the round’s deadline, even for players whose games are later. Then everyone can see everyone’s card.`],
    ['Points', 'Full PPR scoring from Sleeper, updated about every minute during games. The league can correct stats for a few days after. An empty box scores zero.'],
    ['Winning', 'Most points over all the rounds. Each round’s high score is listed under Standings. Ties share the place.'],
  ];
  return el('section', { class: 'pane rules' }, [headline('Rules', null, null),
    el('ul', { class: 'facts' }, facts.filter(Boolean).map(([k, v]) => el('li', {}, [el('b', { text: k }), el('span', { text: v })])))]);
}

// ---------- boot ----------
async function boot() {
  let me;
  try { me = await api('GET', '/api/me'); } catch { me = { role: null }; }
  if (me.role !== 'participant') { state.me = null; return renderLogin(); }
  state.me = me;
  try {
    const [players] = await Promise.all([api('GET', '/api/players'), loadData()]);
    state.players = Object.fromEntries(players.map((p) => [p.id, p]));
  } catch (ex) {
    clear(app());
    app().appendChild(el('main', { class: 'screen' }, [
      el('h1', { text: 'The pool didn’t load' }), el('p', { class: 'error', text: ex.message }),
      el('button', { class: 'btn primary', type: 'button', text: 'Try again', onClick: boot })]));
    return;
  }
  render();
}

// Keep scores and locks current while the page is open, and right away when
// someone comes back to it. Never redraw under an open player list.
async function refresh() {
  if (!state.me || !state.config || document.hidden || document.querySelector('dialog[open]')) return;
  if (Date.now() - state.loadedAt < REFRESH_MS) return;
  try { await loadData(); } catch (ex) { if (ex.status === 401) boot(); return; }
  if (!document.querySelector('dialog[open]')) render();
}

window.addEventListener('DOMContentLoaded', boot);
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, REFRESH_MS / 4);
wide.addEventListener('change', () => { if (state.config && state.me) render(); });
window.addEventListener('resize', () => fitNames());
document.fonts?.ready.then(() => fitNames());
