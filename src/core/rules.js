// Pure rules engine: roster validity, the no-reuse constraint, and locking.
// No side effects, no I/O — same code runs in the browser and on a server.

import { rosterPicks } from './models.js';
import { getWeek } from './config.js';

// Where an entry already has each player: playerId -> weekId, over every OTHER
// round. Later rounds count too: lineups can be saved ahead, so checking only
// earlier rounds would let one player score twice. This is the no-reuse rule.
export function pickedElsewhere(config, entryId, week, allLineups) {
  const picked = new Map();
  if (config.playerReuseAllowed) return picked;
  for (const lineup of allLineups) {
    if (lineup.entryId !== entryId || lineup.week === week) continue;
    for (const playerId of Object.values(rosterPicks(config, lineup.slots))) {
      if (playerId) picked.set(playerId, lineup.week);
    }
  }
  return picked;
}

// Validate one lineup against the roster config and the no-reuse rule.
// `playersById` is a Map/obj of playerId -> player (for position checks).
// Returns { valid, errors: [{slot, code, message}] }.
export function validateLineup(config, lineup, allLineups, playersById) {
  const errors = [];
  const getPlayer = (id) =>
    playersById instanceof Map ? playersById.get(id) : playersById[id];

  const elsewhere = pickedElsewhere(config, lineup.entryId, lineup.week, allLineups);

  const seenThisWeek = new Set();
  const playing = teamsPlaying(config, lineup.week);

  for (const slot of config.rosterSlots) {
    const playerId = lineup.slots[slot.id];

    if (!playerId) {
      errors.push({ slot: slot.id, code: 'EMPTY', message: `${slot.label} is empty` });
      continue;
    }

    const player = getPlayer(playerId);
    if (!player) {
      errors.push({ slot: slot.id, code: 'UNKNOWN', message: `Unknown player in ${slot.label}` });
      continue;
    }

    if (!slot.positions.includes(player.position)) {
      errors.push({
        slot: slot.id,
        code: 'POSITION',
        message: `${player.name} (${player.position}) can't fill ${slot.label}`,
      });
    }

    if (playing && !playing.has(String(player.team || '').toUpperCase())) {
      errors.push({
        slot: slot.id,
        code: 'NOT_PLAYING',
        message: `${player.name} (${player.team || 'no team'}) isn't playing this round`,
      });
    }

    if (seenThisWeek.has(playerId)) {
      errors.push({
        slot: slot.id,
        code: 'DUPLICATE',
        message: `${player.name} is in this lineup twice`,
      });
    }
    seenThisWeek.add(playerId);

    if (elsewhere.has(playerId)) {
      const other = getWeek(config, elsewhere.get(playerId));
      errors.push({
        slot: slot.id,
        code: 'REUSE',
        message: `${player.name} is already in the ${other ? other.name : 'other round'} lineup`,
      });
    }
  }

  return { valid: errors.length === 0, errors };
}

// Teams that can play in this week, or null when that isn't known (null =
// every player is allowed). The server fills `week.teams` in from the playoff
// schedule (server/live.js) unless the admin set it by hand in Settings.
export function teamsPlaying(config, weekId) {
  const week = getWeek(config, weekId);
  const list = week && Array.isArray(week.teams) ? week.teams : [];
  return list.length ? new Set(list.map((t) => String(t).toUpperCase())) : null;
}

// Errors that stop a lineup from being saved. Empty slots don't: a
// participant may save what they know now and fill the rest before the
// deadline (an empty slot just scores 0).
//
// Picks save one at a time, so a slot that isn't changing doesn't block either.
// Otherwise two early picks whose teams both lost could never be replaced:
// fixing one would be refused because of the other.
export function blockingErrors(result, slots, savedSlots = {}) {
  return result.errors.filter((e) => e.code !== 'EMPTY'
    && (e.code === 'DUPLICATE' || slots[e.slot] !== savedSlots[e.slot]));
}

// A lineup is locked either explicitly (lineup.locked) or once the deadline
// has passed. `now` and `deadline` are Date/ISO-comparable values.
export function isLineupLocked(lineup, deadline, now = new Date()) {
  if (lineup && lineup.locked) return true;
  if (!deadline) return false;
  return new Date(now).getTime() >= new Date(deadline).getTime();
}
