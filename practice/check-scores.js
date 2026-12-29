// practice/check-scores.js — independent referee for playoff pool standings.
// Must not import anything from src/ or server/.
//
// CLI:
//   node practice/check-scores.js <pool.json> <standings.json> [season.json] [rounds]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROUNDS = ['WC', 'DIV', 'CONF', 'SB'];
const ROUND_WEEK = { WC: '1', DIV: '2', CONF: '3', SB: '4' };
const WEEK_ROUND = { 1: 'WC', 2: 'DIV', 3: 'CONF', 4: 'SB' };
const SLOTS = ['QB', 'RB1', 'RB2', 'WR1', 'WR2', 'TE', 'FLEX'];
const ALLOWED_POSITIONS = {
  QB: new Set(['QB']),
  RB1: new Set(['RB']),
  RB2: new Set(['RB']),
  WR1: new Set(['WR']),
  WR2: new Set(['WR']),
  TE: new Set(['TE']),
  FLEX: new Set(['RB', 'WR', 'TE']),
};
const TEAM_CODE = /^[A-Z]{2,3}$/;

function round2(n) {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
}

function labelEntry(entry) {
  if (!entry) return 'unknown entry';
  return entry.name ? `${entry.name} (${entry.id})` : String(entry.id);
}

function labelPlayer(player, fallbackId) {
  if (player?.name) return `${player.name} (${player.id})`;
  return String(fallbackId);
}

function formatEntries(entries) {
  if (!entries.length) return 'none';
  return entries.map((e) => (e.name ? `${e.name} (${e.entryId ?? e.id})` : String(e.entryId ?? e.id))).join(', ');
}

function isPlaceholderGame(game) {
  if (!game || typeof game !== 'object') return true;
  if (String(game.status || '').toLowerCase() === 'canceled') return true;
  if (typeof game.home !== 'string' || !TEAM_CODE.test(game.home) || game.home === 'TBD') return true;
  if (typeof game.away !== 'string' || !TEAM_CODE.test(game.away) || game.away === 'TBD') return true;
  return false;
}

function getPlayingTeams(season) {
  const teams = { WC: new Set(), DIV: new Set(), CONF: new Set(), SB: new Set() };
  for (const game of season?.schedule || []) {
    if (isPlaceholderGame(game)) continue;
    const round = WEEK_ROUND[Number(game.week)];
    if (!round) continue;
    teams[round].add(game.home);
    teams[round].add(game.away);
  }
  return teams;
}

function getManualSets(manualScores) {
  const sets = {};
  for (const round of ROUNDS) {
    const raw = manualScores?.[round];
    if (Array.isArray(raw)) {
      sets[round] = new Set(raw);
    } else if (raw instanceof Set) {
      sets[round] = new Set(raw);
    } else if (raw && typeof raw === 'object') {
      sets[round] = new Set(Object.keys(raw).filter((id) => Boolean(raw[id])));
    } else {
      sets[round] = new Set();
    }
  }
  return sets;
}

function getPlayerScore(playerId, player, round, pool, season, manualSets) {
  if (!player) return { points: 0, manual: false };
  if (manualSets[round].has(playerId)) {
    const val = pool?.scores?.[round]?.[playerId];
    return { points: typeof val === 'number' && Number.isFinite(val) ? val : 0, manual: true };
  }
  const sid = player.sleeperId;
  if (sid == null || sid === '') return { points: 0, manual: false };
  const pts = season?.stats?.[ROUND_WEEK[round]]?.[String(sid)]?.pts_ppr;
  return { points: typeof pts === 'number' && Number.isFinite(pts) ? pts : 0, manual: false };
}

function normalizePlayers(pool, season) {
  const raw = Array.isArray(pool?.players)
    ? pool.players
    : pool?.players && typeof pool.players === 'object'
      ? Object.values(pool.players)
      : [];
  const byId = new Map();
  for (const p of raw) {
    if (!p || p.id == null) continue;
    const sp = p.sleeperId != null && p.sleeperId !== '' ? season?.players?.[String(p.sleeperId)] : null;
    byId.set(p.id, {
      id: p.id,
      name: p.name || sp?.full_name || String(p.id),
      position: p.position || sp?.position || '',
      team: p.team || sp?.team || '',
      sleeperId: p.sleeperId,
    });
  }
  return byId;
}

export function check({ pool, season, standings, rounds } = {}) {
  const problems = [];

  const playedRounds = new Set();
  if (rounds == null) {
    for (const r of ROUNDS) playedRounds.add(r);
  } else {
    const list = typeof rounds === 'string'
      ? rounds.split(',').map((s) => s.trim()).filter(Boolean)
      : [...rounds];
    for (const r of list) {
      if (!ROUNDS.includes(r)) {
        problems.push(`Unknown round "${r}" in rounds list.`);
      } else {
        playedRounds.add(r);
      }
    }
  }

  const entries = Array.isArray(pool?.entries) ? pool.entries : [];
  const entryById = new Map();
  for (const entry of entries) {
    if (entryById.has(entry.id)) {
      problems.push(`Duplicate entry ${labelEntry(entry)} in pool.`);
    } else {
      entryById.set(entry.id, entry);
    }
  }

  const playerById = normalizePlayers(pool, season);
  const playingTeams = getPlayingTeams(season);
  const manualSets = getManualSets(pool?.manualScores);

  const lineupsByEntry = new Map();
  for (const l of pool?.lineups || []) {
    if (!entryById.has(l.entryId)) {
      problems.push(`Lineup for unknown entry "${l.entryId}" in round ${l.week}.`);
      continue;
    }
    const entry = entryById.get(l.entryId);
    if (!ROUNDS.includes(l.week)) {
      problems.push(`Entry ${labelEntry(entry)}: lineup has unknown round "${l.week}".`);
      continue;
    }
    let byRound = lineupsByEntry.get(l.entryId);
    if (!byRound) {
      byRound = new Map();
      lineupsByEntry.set(l.entryId, byRound);
    }
    if (byRound.has(l.week)) {
      problems.push(`Entry ${labelEntry(entry)}, ${l.week}: duplicate lineup.`);
      continue;
    }
    byRound.set(l.week, l);
  }

  // Validate lineups and compute expected round and total scores.
  const expected = [];
  for (const entry of entries) {
    const byRound = lineupsByEntry.get(entry.id) || new Map();
    const usedPlayers = new Map();
    const byWeek = {};
    const pickNotes = {};

    for (const round of ROUNDS) {
      const lineup = byRound.get(round);
      const isPlayed = playedRounds.has(round);
      let weekSum = 0;
      const notes = [];

      if (lineup?.slots && typeof lineup.slots === 'object') {
        for (const slot of SLOTS) {
          const playerId = lineup.slots[slot];
          if (playerId == null || playerId === '') continue;

          const player = typeof playerId === 'string' ? playerById.get(playerId) : undefined;
          const displayId = typeof playerId === 'string' ? playerId : JSON.stringify(playerId);

          if (usedPlayers.has(displayId)) {
            const prev = usedPlayers.get(displayId);
            problems.push(
              `Entry ${labelEntry(entry)}, ${round}, slot ${slot}: reused player ${labelPlayer(player, displayId)} (already used in ${prev.round}, slot ${prev.slot}).`
            );
          } else {
            usedPlayers.set(displayId, { round, slot });
          }

          if (!player) {
            problems.push(`Entry ${labelEntry(entry)}, ${round}, slot ${slot}: unknown player "${displayId}".`);
            continue;
          }

          if (!ALLOWED_POSITIONS[slot].has(player.position)) {
            const allowed = [...ALLOWED_POSITIONS[slot]].join('/');
            problems.push(
              `Entry ${labelEntry(entry)}, ${round}, slot ${slot}: wrong position for player ${labelPlayer(player, displayId)} (is ${player.position || 'none'}, allowed ${allowed}).`
            );
          }

          if (isPlayed && !playingTeams[round].has(player.team)) {
            problems.push(
              `Entry ${labelEntry(entry)}, ${round}, slot ${slot}: player ${labelPlayer(player, displayId)} is on team ${player.team || 'unknown'}, which does not play in ${round}.`
            );
          }

          if (isPlayed) {
            const { points, manual } = getPlayerScore(playerId, player, round, pool, season, manualSets);
            weekSum += points;
            notes.push(`${labelPlayer(player, displayId)} ${points}${manual ? ' [manual]' : ''}`);
          }
        }
      }

      byWeek[round] = isPlayed ? round2(weekSum) : 0;
      pickNotes[round] = notes;
    }

    const total = round2(ROUNDS.reduce((sum, r) => sum + byWeek[r], 0));
    expected.push({ entry, byWeek, total, rank: 0, pickNotes });
  }

  // Assign ranks: ties share a rank, next rank skips (1, 1, 3).
  const ranked = [...expected].sort((a, b) => b.total - a.total);
  for (let i = 0; i < ranked.length; i++) {
    ranked[i].rank = i > 0 && ranked[i].total === ranked[i - 1].total ? ranked[i - 1].rank : i + 1;
  }

  // Compare standings rows.
  const rows = Array.isArray(standings?.rows) ? standings.rows : [];
  const rowByEntryId = new Map();
  for (const row of rows) {
    if (!entryById.has(row.entryId)) {
      problems.push(`Standings has unknown entry ${labelEntry({ id: row.entryId, name: row.name })}.`);
      continue;
    }
    if (rowByEntryId.has(row.entryId)) {
      problems.push(`Standings has duplicate row for entry ${labelEntry(entryById.get(row.entryId))}.`);
      continue;
    }
    rowByEntryId.set(row.entryId, row);
  }

  for (const item of expected) {
    const { entry, byWeek, total, rank, pickNotes } = item;
    const row = rowByEntryId.get(entry.id);
    if (!row) {
      problems.push(`Entry ${labelEntry(entry)}: missing from standings (expected total ${total}, rank ${rank}).`);
      continue;
    }

    for (const round of ROUNDS) {
      const expectedPts = byWeek[round];
      const actualPts = row.byWeek?.[round];
      if (playedRounds.has(round)) {
        if (actualPts !== expectedPts) {
          const detail = pickNotes[round].length ? ` (picks: ${pickNotes[round].join(', ')})` : ' (no picks)';
          problems.push(
            `Entry ${labelEntry(entry)}, ${round}: score is ${actualPts}, expected ${expectedPts}${detail}.`
          );
        }
      } else if (actualPts !== undefined && actualPts !== 0) {
        problems.push(
          `Entry ${labelEntry(entry)}, ${round} (unplayed): score is ${actualPts}, expected 0.`
        );
      }
    }

    if (row.total !== total) {
      problems.push(`Entry ${labelEntry(entry)}: total is ${row.total}, expected ${total}.`);
    }

    if (row.rank !== rank) {
      problems.push(`Entry ${labelEntry(entry)}: rank is ${row.rank}, expected ${rank}.`);
    }
  }

  // Compute and compare weekly winners.
  for (const round of ROUNDS) {
    const isPlayed = playedRounds.has(round);
    let expectedWinner = null;
    if (isPlayed && expected.length > 0) {
      const maxPts = Math.max(...expected.map((e) => e.byWeek[round]));
      if (maxPts > 0) {
        expectedWinner = {
          points: maxPts,
          entries: expected.filter((e) => e.byWeek[round] === maxPts).map((e) => e.entry),
        };
      }
    }

    const actualWinner = standings?.weeklyWinners?.[round];
    if (expectedWinner === null) {
      if (actualWinner != null) {
        const actualEntries = Array.isArray(actualWinner.entries) ? actualWinner.entries : [];
        const reason = isPlayed ? 'highest score is 0 or less' : 'round is unplayed';
        problems.push(
          `Round ${round} winner: standings has ${formatEntries(actualEntries)} with ${actualWinner.points}, expected no winner (${reason}).`
        );
      }
      continue;
    }

    if (actualWinner == null) {
      problems.push(
        `Round ${round} winner: standings has no winner, expected ${formatEntries(expectedWinner.entries)} with ${expectedWinner.points}.`
      );
      continue;
    }

    if (actualWinner.points !== expectedWinner.points) {
      problems.push(
        `Round ${round} winner points: standings has ${actualWinner.points}, expected ${expectedWinner.points} (${formatEntries(expectedWinner.entries)}).`
      );
    }

    const actualEntries = Array.isArray(actualWinner.entries) ? actualWinner.entries : [];
    const actualIds = new Set();
    let hasDuplicate = false;
    for (const e of actualEntries) {
      const id = e?.entryId;
      if (actualIds.has(id)) hasDuplicate = true;
      actualIds.add(id);
    }
    const expectedIds = new Set(expectedWinner.entries.map((e) => e.id));
    const sameWinners = !hasDuplicate
      && actualIds.size === expectedIds.size
      && [...expectedIds].every((id) => actualIds.has(id));

    if (!sameWinners) {
      problems.push(
        `Round ${round} winner: standings has ${formatEntries(actualEntries)}, expected ${formatEntries(expectedWinner.entries)} (at ${expectedWinner.points}).`
      );
    }
  }

  return problems;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  const a = path.resolve(process.argv[1]);
  const b = path.resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isMainModule()) {
  const [, , poolPath, standingsPath, seasonArg, roundsArg] = process.argv;
  if (!poolPath || !standingsPath) {
    console.error('Usage: node practice/check-scores.js <pool.json> <standings.json> [season.json] [rounds]');
    process.exit(1);
  }
  const seasonPath = seasonArg || new URL('./season-sample.json', import.meta.url);
  const pool = JSON.parse(fs.readFileSync(poolPath, 'utf8'));
  const standings = JSON.parse(fs.readFileSync(standingsPath, 'utf8'));
  const season = JSON.parse(fs.readFileSync(seasonPath, 'utf8'));
  const rounds = roundsArg ? roundsArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined;

  const problems = check({ pool, season, standings, rounds });
  if (problems.length > 0) {
    console.log(problems.join('\n'));
    process.exit(1);
  }
  const count = Array.isArray(pool?.entries) ? pool.entries.length : 0;
  console.log(`All ${count} entries are right.`);
  process.exit(0);
}
