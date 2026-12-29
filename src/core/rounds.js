// Pure helpers for "what is happening now": which round to show, and whether a
// player's game is over, on, or still to come.
//
// `week.games` is [{ home, away, date, status }], added by the server from
// Sleeper's playoff schedule. It is missing when the schedule isn't known, so
// everything here also works from the deadline alone.

import { isLineupLocked } from './rules.js';

const DAY = 24 * 60 * 60 * 1000;

export const isOver = (game) => game.status === 'complete';
// Sleeper says "pre_game" until kickoff. Anything else that isn't over is on.
export const isOn = (game) => !isOver(game) && game.status !== 'pre_game';

export function gameFor(week, team) {
  return (week.games || []).find((g) => g.home === team || g.away === team) || null;
}

// A locked round is over once its games are. Without a schedule, allow the
// longest one (Wild Card, Saturday to Monday night). The five-day limit is for
// a game whose status never updates, so the app can't stay stuck on it.
export function roundOver(week, now = Date.now()) {
  if (!isLineupLocked({}, week.deadline, now)) return false;
  const since = new Date(now).getTime() - new Date(week.deadline).getTime();
  if (since > 5 * DAY) return true;
  const games = week.games || [];
  return games.length ? games.every(isOver) : since > 2.5 * DAY;
}

// The round to open on: the one being played, else the next one still open,
// else the last one.
export function currentWeek(config, now = Date.now()) {
  const locked = (w) => isLineupLocked({}, w.deadline, now);
  return config.weeks.find((w) => locked(w) && !roundOver(w, now))
    || config.weeks.find((w) => !locked(w))
    || config.weeks[config.weeks.length - 1];
}

// 'final' | 'live' | 'later' for a player's team in a locked round.
export function teamState(week, team, now = Date.now()) {
  if (roundOver(week, now)) return 'final';
  const game = gameFor(week, team);
  if (game) return isOver(game) ? 'final' : isOn(game) ? 'live' : 'later';
  // No game listed: the team isn't playing, or the schedule isn't known.
  return (week.games || []).length ? 'final' : 'live';
}
