// In-browser stand-in for the participant API, used by the /demo link.
// Answers the same routes the participant app calls, with the same shapes and
// the same rules (core/ validation + deadline lock), but against made-up data
// kept in this browser's localStorage. Nothing here ever reaches the server,
// so people can play with the real screens without touching the real pool.

import { DEFAULT_CONFIG, getWeek } from '../../core/config.js';
import { createPlayer, createLineup, slugify } from '../../core/models.js';
import { validateLineup, isLineupLocked, blockingErrors } from '../../core/rules.js';
import { computeStandings } from '../../core/standings.js';
import { DEMO_PLAYERS, DEMO_GAMES, DEMO_BYES, DEMO_MY_WILD_CARD } from './demoData.js';

const STORAGE_KEY = 'playoff-pool.demo.v3';
export const DEMO_ENTRY_ID = 'DEMO';
export const DEMO_CODE = 'demo';

const DAY = 24 * 3600 * 1000;

const PLAYERS = DEMO_PLAYERS.map(([name, position, team, avg, injury]) => ({
  ...createPlayer({ name, position, team }), avg, injury: injury || null }));
const WC_LOSERS = DEMO_GAMES.WC.map(([away]) => away);
const ALIVE = [...DEMO_BYES, ...DEMO_GAMES.WC.map(([, home]) => home)];

const OTHER_ENTRIES = [
  'Gridiron Greg', 'Fourth & Long', 'Sunday Sideline', 'Hail Mary Mary', 'First Down Fran',
  'Pick Six Pat', 'Red Zone Rita', 'Two-Point Tony',
];

// Small deterministic PRNG so every fresh demo looks the same.
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

// Someone else's Wild Card lineup: a random pick from the better players.
function pickLineup(config, rand) {
  const playing = new Set(DEMO_GAMES.WC.flat());
  const slots = {};
  for (const slot of config.rosterSlots) {
    const options = PLAYERS.filter((p) => slot.positions.includes(p.position) && playing.has(p.team)
      && (!p.injury || p.injury === 'Questionable') && p.avg > 6 && !Object.values(slots).includes(p.id));
    slots[slot.id] = options[Math.floor(rand() * options.length)].id;
  }
  return slots;
}

// Wild Card is already played (locked, scored); the later weeks are open.
function freshSnapshot() {
  const at = (days) => new Date(Date.now() + days * DAY).toISOString();
  const config = structuredClone(DEFAULT_CONFIG);
  config.poolName = document.title; // "<pool name> demo", set by the server
  const deadlines = { WC: at(-3), DIV: at(3), CONF: at(10), SB: at(24) };
  config.out = WC_LOSERS;
  config.weeks = config.weeks.map((w) => ({
    ...w,
    deadline: deadlines[w.id],
    teams: w.id === 'WC' ? DEMO_GAMES.WC.flat() : ALIVE,
    games: (DEMO_GAMES[w.id] || []).map(([away, home], i) => ({ away, home,
      status: w.id === 'WC' ? 'complete' : 'pre_game',
      date: new Date(Date.parse(deadlines[w.id]) + (i > 1 ? DAY : 0)).toLocaleDateString('en-CA') })),
  }));

  const rand = rng(2026);
  const scores = { WC: {} };
  for (const p of PLAYERS) scores.WC[p.id] = Math.round(p.avg * (0.5 + rand() * 0.95) * 10) / 10;

  const entries = [{ id: DEMO_ENTRY_ID, name: 'You (demo)' }]
    .concat(OTHER_ENTRIES.map((name, i) => ({ id: String(201 + i), name })))
    .map((e) => ({ ...e, createdAt: at(-30) }));
  const lineups = entries.map((e) => ({
    ...createLineup({ entryId: e.id, week: 'WC', slots: e.id === DEMO_ENTRY_ID
      ? Object.fromEntries(config.rosterSlots.map((s, i) => [s.id, slugify(DEMO_MY_WILD_CARD[i])]))
      : pickLineup(config, rand) }),
    submittedAt: at(-4),
  }));

  return { madeAt: Date.now(), config, entries, players: PLAYERS, lineups, scores, loggedIn: false };
}

let memory = null; // used when localStorage is unavailable (private mode etc.)

function read() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const s = raw && JSON.parse(raw);
    // Start fresh before the demo's own Divisional deadline passes.
    if (s && Date.now() - s.madeAt < 2 * DAY) return s;
  } catch {}
  return memory || (memory = freshSnapshot());
}

function write(s) {
  memory = s;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch {}
}

export function resetDemo() {
  memory = null;
  try { localStorage.removeItem(STORAGE_KEY); } catch {}
}

function fail(status, error, extra = {}) {
  const e = new Error(error);
  e.status = status;
  e.data = { error, ...extra };
  throw e;
}

function me(s) {
  return s.loggedIn ? { role: 'participant', entryId: DEMO_ENTRY_ID, name: 'You (demo)' } : { role: null };
}

// Same signature as participant.js's fetch-based api().
export async function demoApi(method, url, body) {
  const s = read();
  const route = `${method} ${url}`;

  if (route === 'POST /api/auth/participant') {
    if (String(body.entryId).toUpperCase() !== DEMO_ENTRY_ID || body.code !== DEMO_CODE) {
      fail(401, `For the demo, use EntryID ${DEMO_ENTRY_ID} and code ${DEMO_CODE}`);
    }
    s.loggedIn = true; write(s);
    return me(s);
  }
  if (route === 'POST /api/auth/logout') { s.loggedIn = false; write(s); return { ok: true }; }
  if (route === 'GET /api/me') return me(s);
  if (route === 'GET /api/config') return s.config;
  if (route === 'GET /api/standings') {
    return { poolName: s.config.poolName, weeks: s.config.weeks,
      ...computeStandings(s.config, s.entries, s.lineups, s.scores) };
  }

  if (!s.loggedIn) fail(401, 'Not logged in');
  if (route === 'GET /api/players') return s.players;
  if (route === 'GET /api/cards') {
    const locked = s.config.weeks.filter((w) => isLineupLocked({}, w.deadline)).map((w) => w.id);
    return { lineups: s.lineups.filter((l) => locked.includes(l.week)),
      scores: Object.fromEntries(locked.map((id) => [id, s.scores[id] || {}])) };
  }
  if (route === 'GET /api/lineups/mine') return s.lineups.filter((l) => l.entryId === DEMO_ENTRY_ID);

  const put = url.match(/^\/api\/lineups\/mine\/([^/]+)$/);
  if (method === 'PUT' && put) {
    // Mirrors server/api.js submitLineup(): deadline lock, then validation (empty slots allowed).
    const weekId = decodeURIComponent(put[1]);
    const week = getWeek(s.config, weekId);
    if (!week) fail(404, 'Unknown week');
    const i = s.lineups.findIndex((l) => l.entryId === DEMO_ENTRY_ID && l.week === weekId);
    if (isLineupLocked(i >= 0 ? s.lineups[i] : {}, week.deadline)) {
      fail(423, `${week.name} is locked — the deadline has passed.`);
    }
    const lineup = createLineup({ entryId: DEMO_ENTRY_ID, week: weekId, slots: body.slots || {} });
    const playersById = Object.fromEntries(s.players.map((p) => [p.id, p]));
    const result = validateLineup(s.config, lineup, s.lineups, playersById);
    const blocking = blockingErrors(result, lineup.slots, i >= 0 ? s.lineups[i].slots : {});
    if (blocking.length) fail(400, 'Invalid lineup', { errors: blocking });
    lineup.submittedAt = new Date().toISOString();
    if (i >= 0) s.lineups[i] = lineup; else s.lineups.push(lineup);
    write(s);
    return lineup;
  }

  fail(404, 'Not found');
}
