// Sleeper API client (public, no auth). What we use:
//   - players/nfl          every player (cached ~24h; Sleeper asks not to
//                          fetch this large payload more than once a day)
//   - stats/nfl/regular/…  season totals, for points per game in the picker
//   - stats/nfl/post/…     postseason per-player stats incl. pts_ppr
//   - schedule/nfl/post/…  playoff games: teams, date and status, no kickoff time
//
// Only players is in Sleeper's formal docs. The others are widely used and
// stable, but callers must cope with any of them failing.

import { POSITIONS } from '../src/core/config.js';

const BASE = 'https://api.sleeper.app';
const PLAYERS_TTL_MS = 24 * 60 * 60 * 1000;
const STATS_TTL_MS = 30 * 1000; // shorter than the one-minute check in live.js

let playersCache = { at: 0, data: null };
const statsCache = new Map(); // key `${season}/${week}` -> { at, data }

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Sleeper ${res.status} for ${url}`);
  return res.json();
}

// Fullbacks, and a defender who also plays receiver, count as what fantasy leagues call them.
export const poolPosition = (p) => [p.position, ...(p.fantasy_positions || [])].find((x) => POSITIONS.includes(x));

// Rostered QB/RB/WR/TE: { [player_id]: { player_id, full_name, position, team, injury_status, ... } }
// The rest of the payload (~15 MB) is dropped rather than held in memory.
export async function getPlayers() {
  if (playersCache.data && Date.now() - playersCache.at < PLAYERS_TTL_MS) {
    return playersCache.data;
  }
  const all = await getJson(`${BASE}/v1/players/nfl`);
  const data = {};
  for (const [id, p] of Object.entries(all)) {
    if (!p || !p.active || !p.team) continue;
    const position = poolPosition(p);
    if (!position) continue;
    const { player_id, full_name, first_name, last_name, team, active, injury_status, depth_chart_order } = p;
    data[id] = { player_id, full_name, first_name, last_name, position, team, active, injury_status, depth_chart_order };
  }
  playersCache = { at: Date.now(), data };
  return data;
}

// PPR points per game this regular season: { [player_id]: number }
export async function getSeasonAverages(season) {
  const stats = await getJson(`${BASE}/v1/stats/nfl/regular/${season}`);
  const out = {};
  for (const [id, s] of Object.entries(stats)) {
    if (s && s.gp > 0 && typeof s.pts_ppr === 'number') out[id] = Math.round((s.pts_ppr / s.gp) * 10) / 10;
  }
  return out;
}

// Postseason stats for a week: { [player_id or team]: { pts_ppr, pts_allow, ... } }
export async function getPostStats(season, week) {
  const key = `${season}/${week}`;
  const hit = statsCache.get(key);
  if (hit && Date.now() - hit.at < STATS_TTL_MS) return hit.data;
  const data = await getJson(`${BASE}/v1/stats/nfl/post/${season}/${week}`);
  statsCache.set(key, { at: Date.now(), data });
  return data;
}

// Playoff games whose teams are known: [{ week: 1-4, home, away, date, status }]
// with status 'pre_game', 'in_game' or 'complete'. Sleeper fills undecided games
// with "TBD" and keeps cancelled placeholders, so both are dropped.
export async function getSchedule(season) {
  const games = await getJson(`${BASE}/schedule/nfl/post/${season}`);
  const team = (t) => /^[A-Z]{2,3}$/.test(t) && t !== 'TBD';
  return games
    .filter((g) => g.status !== 'canceled' && team(g.home) && team(g.away))
    .map(({ week, home, away, date, status }) => ({ week, home, away, date,
      status: status === 'complete' ? 'complete' : status === 'pre_game' || status === 'postponed' ? 'pre_game' : 'in_game' }));
}
