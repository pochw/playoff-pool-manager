// test/check-scores.test.js — tests for the independent standings referee.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { check } from '../practice/check-scores.js';

function makeFixture() {
  const season = {
    schedule: [
      { week: 1, home: 'TBD', away: 'BUF', date: '2026-01-10', status: 'canceled' },
      { week: 1, home: 'BUF', away: 'GB', date: '2026-01-10', status: 'complete' },
      { week: 1, home: 'PHI', away: 'SF', date: '2026-01-11', status: 'complete' },
      { week: 2, home: 'BUF', away: 'KC', date: '2026-01-18', status: 'complete' },
      { week: 2, home: 'NFC Wild Card (win)', away: 'SF', date: '2026-01-18', status: 'pre_game' },
      { week: 3, home: 'KC', away: 'PHI', date: '2026-01-25', status: 'complete' },
      { week: 4, home: 'KC', away: 'BUF', date: '2026-02-08', status: 'complete' },
    ],
    players: {},
    stats: {
      1: {
        s_qb1: { pts_ppr: 20.12 },
        s_rb1: { pts_ppr: 10.08 },
        s_wr1: { pts_ppr: 15.1 },
        s_te1: { pts_ppr: 15.1 },
        s_qb2: { pts_ppr: -1.5 },
      },
      2: {
        s_qb3: { pts_ppr: 12.5 },
        s_rb2: { pts_ppr: 12.5 },
        s_wr2: { pts_ppr: 8 },
      },
      3: {
        s_rb3: { pts_ppr: -2 },
      },
      4: {},
    },
  };

  const pool = {
    config: {},
    entries: [
      { id: 'e1', name: 'Ann' },
      { id: 'e2', name: 'Bob' },
      { id: 'e3', name: 'Cy' },
    ],
    players: [
      { id: 'qb1', name: 'Evan Kelwick', position: 'QB', team: 'BUF', sleeperId: 's_qb1' },
      { id: 'qb2', name: 'Reed Hartwell', position: 'QB', team: 'GB', sleeperId: 's_qb2' },
      { id: 'qb3', name: 'Theo Norwood', position: 'QB', team: 'KC', sleeperId: 's_qb3' },
      { id: 'rb1', name: 'Micah Branton', position: 'RB', team: 'BUF', sleeperId: 's_rb1' },
      { id: 'rb2', name: 'Marco Delmar', position: 'RB', team: 'KC', sleeperId: 's_rb2' },
      { id: 'rb3', name: 'Bryce Fenner', position: 'RB', team: 'PHI', sleeperId: 's_rb3' },
      { id: 'wr1', name: 'Darius Fenner', position: 'WR', team: 'PHI', sleeperId: 's_wr1' },
      { id: 'wr2', name: 'Nolan Ridgemont', position: 'WR', team: 'BUF', sleeperId: 's_wr2' },
      { id: 'te1', name: 'Grant Vossley', position: 'TE', team: 'SF', sleeperId: 's_te1' },
      { id: 'fb1', name: 'Jules Penwick', position: 'FB', team: 'SF', sleeperId: 's_fb1' },
    ],
    lineups: [
      // WC: Ann = 20.12 + 10.08 = 30.2, Bob = 15.1 + 15.1 = 30.2, Cy = 0 (no lineup)
      { entryId: 'e1', week: 'WC', slots: { QB: 'qb1', RB1: 'rb1', RB2: '' } },
      { entryId: 'e2', week: 'WC', slots: { WR1: 'wr1', FLEX: 'te1' } },
      // DIV: Ann = 12.5, Bob = 12.5, Cy = 8
      { entryId: 'e1', week: 'DIV', slots: { QB: 'qb3' } },
      { entryId: 'e2', week: 'DIV', slots: { RB1: 'rb2' } },
      { entryId: 'e3', week: 'DIV', slots: { WR1: 'wr2' } },
      // CONF: Ann = -2 (no winner since highest is 0)
      { entryId: 'e1', week: 'CONF', slots: { RB1: 'rb3' } },
    ],
    scores: {},
    manualScores: {},
  };

  // Totals: Ann = 30.2 + 12.5 - 2 = 40.7 (rank 2), Bob = 30.2 + 12.5 = 42.7 (rank 1), Cy = 8 (rank 3)
  const standings = {
    rows: [
      { entryId: 'e2', name: 'Bob', total: 42.7, byWeek: { WC: 30.2, DIV: 12.5, CONF: 0, SB: 0 }, rank: 1 },
      { entryId: 'e1', name: 'Ann', total: 40.7, byWeek: { WC: 30.2, DIV: 12.5, CONF: -2, SB: 0 }, rank: 2 },
      { entryId: 'e3', name: 'Cy', total: 8, byWeek: { WC: 0, DIV: 8, CONF: 0, SB: 0 }, rank: 3 },
    ],
    weeklyWinners: {
      WC: { points: 30.2, entries: [{ entryId: 'e1', name: 'Ann' }, { entryId: 'e2', name: 'Bob' }] },
      DIV: { points: 12.5, entries: [{ entryId: 'e1', name: 'Ann' }, { entryId: 'e2', name: 'Bob' }] },
      CONF: null,
      SB: null,
    },
  };

  return { pool, season, standings };
}

test('a valid pool with ties, FLEX, empty slots, missing lineup, and <=0 round returns no problems', () => {
  const fixture = makeFixture();
  assert.deepEqual(check(fixture), []);
});

describe('standings mistakes', () => {
  test('catches a wrong round score and wrong total with entry, round, player and both numbers', () => {
    const f = makeFixture();
    f.standings.rows[1].byWeek.WC = 29.2;
    f.standings.rows[1].total = 39.7;
    const problems = check(f);
    assert.ok(problems.some((p) => /Ann/.test(p) && /WC/.test(p) && /Evan Kelwick/.test(p) && /29\.2/.test(p) && /30\.2/.test(p)));
    assert.ok(problems.some((p) => /Ann/.test(p) && /total/i.test(p) && /39\.7/.test(p) && /40\.7/.test(p)));
  });

  test('catches swapped ranks', () => {
    const f = makeFixture();
    f.standings.rows[0].rank = 2;
    f.standings.rows[1].rank = 1;
    const problems = check(f);
    assert.ok(problems.some((p) => /Bob/.test(p) && /rank/i.test(p) && /2/.test(p) && /1/.test(p)));
    assert.ok(problems.some((p) => /Ann/.test(p) && /rank/i.test(p) && /1/.test(p) && /2/.test(p)));
  });

  test('catches a missed tie in ranks and failure to skip next rank (1, 1, 3)', () => {
    const f = makeFixture();
    // Remove Ann's CONF lineup so Ann and Bob tie at 42.7
    f.pool.lineups = f.pool.lineups.filter((l) => l.week !== 'CONF');
    f.standings.rows[1].byWeek.CONF = 0;
    f.standings.rows[1].total = 42.7;

    // Missed tie: ranks 1, 2, 3 instead of 1, 1, 3
    f.standings.rows[0].rank = 1;
    f.standings.rows[1].rank = 2;
    f.standings.rows[2].rank = 3;
    let problems = check(f);
    assert.ok(problems.some((p) => /Ann/.test(p) && /rank/i.test(p) && /2/.test(p) && /1/.test(p)));

    // Did not skip rank after tie: ranks 1, 1, 2 instead of 1, 1, 3
    f.standings.rows[1].rank = 1;
    f.standings.rows[2].rank = 2;
    problems = check(f);
    assert.ok(problems.some((p) => /Cy/.test(p) && /rank/i.test(p) && /2/.test(p) && /3/.test(p)));

    // Correct tie ranks: 1, 1, 3
    f.standings.rows[2].rank = 3;
    assert.deepEqual(check(f), []);
  });

  test('catches a missed tie in weekly winners, wrong points, and winner when high <= 0', () => {
    const f = makeFixture();
    // Drop Bob from WC tied winners, wrong DIV winner points, award CONF winner when high <= 0
    f.standings.weeklyWinners.WC.entries = [{ entryId: 'e1', name: 'Ann' }];
    f.standings.weeklyWinners.DIV.points = 10;
    f.standings.weeklyWinners.CONF = { points: 0, entries: [{ entryId: 'e2', name: 'Bob' }] };

    let problems = check(f);
    assert.ok(problems.some((p) => /WC/.test(p) && /winner/i.test(p) && /Bob/.test(p)));
    assert.ok(problems.some((p) => /DIV/.test(p) && /10/.test(p) && /12\.5/.test(p)));
    assert.ok(problems.some((p) => /CONF/.test(p) && /no winner/i.test(p)));

    // Missing winner when highest score > 0
    f.standings.weeklyWinners.WC = null;
    problems = check(f);
    assert.ok(problems.some((p) => /WC/.test(p) && /no winner/i.test(p) && /30\.2/.test(p)));
  });

  test('catches an ignored admin manual score, including manual override to 0', () => {
    const f = makeFixture();
    // Admin changes Evan Kelwick in WC from 20.12 to 25.12 (standings still uses 20.12)
    f.pool.manualScores = { WC: ['qb1'] };
    f.pool.scores = { WC: { qb1: 25.12 } };
    let problems = check(f);
    assert.ok(problems.some((p) => /Ann/.test(p) && /WC/.test(p) && /Evan Kelwick/.test(p) && /30\.2/.test(p) && /35\.2/.test(p)));

    // Admin overrides Evan Kelwick in WC to 0 (must replace 20.12, not fall back to Sleeper)
    f.pool.scores = { WC: { qb1: 0 } };
    problems = check(f);
    assert.ok(problems.some((p) => /Ann/.test(p) && /WC/.test(p) && /Evan Kelwick/.test(p) && /30\.2/.test(p) && /10\.08/.test(p)));
  });
});

describe('lineup rule violations', () => {
  test('catches a reused player across rounds and in the same round', () => {
    const f = makeFixture();
    // Ann reuses Micah Branton (rb1) in DIV after using him in WC, and reuses wr2 in two WC slots for Cy
    f.pool.lineups[2].slots.RB1 = 'rb1';
    f.pool.lineups.push({ entryId: 'e3', week: 'WC', slots: { WR1: 'wr2', FLEX: 'wr2' } });
    const problems = check(f);
    assert.ok(problems.some((p) => /Ann/.test(p) && /DIV/.test(p) && /Micah Branton/.test(p) && /reused/i.test(p)));
    assert.ok(problems.some((p) => /Cy/.test(p) && /WC/.test(p) && /Nolan Ridgemont/.test(p) && /reused/i.test(p)));
  });

  test('catches wrong position in a slot (including QB in FLEX and FB in RB)', () => {
    const f = makeFixture();
    f.pool.lineups[0].slots.QB = 'rb1';
    f.pool.lineups[0].slots.RB1 = 'fb1';
    f.pool.lineups[1].slots.FLEX = 'qb2';
    const problems = check(f);
    assert.ok(problems.some((p) => /Ann/.test(p) && /WC/.test(p) && /Micah Branton/.test(p) && /position/i.test(p)));
    assert.ok(problems.some((p) => /Ann/.test(p) && /WC/.test(p) && /Jules Penwick/.test(p) && /position/i.test(p)));
    assert.ok(problems.some((p) => /Bob/.test(p) && /WC/.test(p) && /Reed Hartwell/.test(p) && /position/i.test(p)));
  });

  test('catches a team not playing (and ignores canceled/placeholder games)', () => {
    const f = makeFixture();
    // KC has a WC bye; SF only appears in a placeholder DIV game ("NFC Wild Card (win)")
    f.pool.lineups.push({ entryId: 'e3', week: 'WC', slots: { QB: 'qb3' } });
    f.pool.lineups[2].slots.TE = 'te1'; // SF in DIV — placeholder game must be ignored
    const problems = check(f);
    assert.ok(problems.some((p) => /Cy/.test(p) && /WC/.test(p) && /Theo Norwood/.test(p) && /KC/.test(p)));
    assert.ok(problems.some((p) => /Ann/.test(p) && /DIV/.test(p) && /Grant Vossley/.test(p) && /SF/.test(p)));
  });

  test('catches an unknown player', () => {
    const f = makeFixture();
    f.pool.lineups[0].slots.TE = 'ghost-player';
    const problems = check(f);
    assert.ok(problems.some((p) => /Ann/.test(p) && /WC/.test(p) && /ghost-player/.test(p) && /unknown/i.test(p)));
  });
});

test('partial rounds option: unplayed rounds score 0 and skip team checks', () => {
  const f = makeFixture();
  // Put a team not playing in DIV (GB) into Cy's DIV lineup — should NOT be flagged when only WC is played
  f.pool.lineups[4].slots = { QB: 'qb2' };
  const partialStandings = {
    rows: [
      { entryId: 'e1', name: 'Ann', total: 30.2, byWeek: { WC: 30.2, DIV: 0, CONF: 0, SB: 0 }, rank: 1 },
      { entryId: 'e2', name: 'Bob', total: 30.2, byWeek: { WC: 30.2, DIV: 0, CONF: 0, SB: 0 }, rank: 1 },
      { entryId: 'e3', name: 'Cy', total: 0, byWeek: { WC: 0, DIV: 0, CONF: 0, SB: 0 }, rank: 3 },
    ],
    weeklyWinners: {
      WC: { points: 30.2, entries: [{ entryId: 'e1', name: 'Ann' }, { entryId: 'e2', name: 'Bob' }] },
      DIV: null,
      CONF: null,
      SB: null,
    },
  };
  assert.deepEqual(check({ pool: f.pool, season: f.season, standings: partialStandings, rounds: ['WC'] }), []);

  // Non-zero score in an unplayed round must be caught
  partialStandings.rows[0].byWeek.DIV = 12.5;
  const problems = check({ pool: f.pool, season: f.season, standings: partialStandings, rounds: ['WC'] });
  assert.ok(problems.some((p) => /Ann/.test(p) && /DIV/.test(p) && /12\.5/.test(p) && /0/.test(p)));
});

test('CLI prints "All N entries are right." and exits 0, or prints problems and exits 1', (t) => {
  const dir = fs.mkdtempSync(path.join(import.meta.dirname, '.tmp-check-scores-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const f = makeFixture();
  const poolPath = path.join(dir, 'pool.json');
  const standingsPath = path.join(dir, 'standings.json');
  const seasonPath = path.join(dir, 'season.json');
  fs.writeFileSync(poolPath, JSON.stringify(f.pool));
  fs.writeFileSync(standingsPath, JSON.stringify(f.standings));
  fs.writeFileSync(seasonPath, JSON.stringify(f.season));

  const ok = spawnSync(process.execPath, ['practice/check-scores.js', poolPath, standingsPath, seasonPath], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout.trim(), 'All 3 entries are right.');

  // Break standings and verify exit 1 + problem output
  f.standings.rows[0].rank = 2;
  fs.writeFileSync(standingsPath, JSON.stringify(f.standings));
  const bad = spawnSync(process.execPath, ['practice/check-scores.js', poolPath, standingsPath, seasonPath], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /Bob.*rank.*2.*1/);

  // Test default season-sample.json and comma-separated rounds
  const samplePool = {
    entries: [{ id: 'a', name: 'Ann' }],
    players: [{ id: 'qb', name: 'Evan Kelwick', position: 'QB', team: 'BUF', sleeperId: '1001' }],
    lineups: [{ entryId: 'a', week: 'WC', slots: { QB: 'qb' } }],
    scores: {},
    manualScores: {},
  };
  const sampleStandings = {
    rows: [{ entryId: 'a', name: 'Ann', total: 5.34, byWeek: { WC: 5.34, DIV: 0, CONF: 0, SB: 0 }, rank: 1 }],
    weeklyWinners: { WC: { points: 5.34, entries: [{ entryId: 'a', name: 'Ann' }] }, DIV: null, CONF: null, SB: null },
  };
  fs.writeFileSync(poolPath, JSON.stringify(samplePool));
  fs.writeFileSync(standingsPath, JSON.stringify(sampleStandings));
  const twoArgs = spawnSync(process.execPath, ['practice/check-scores.js', poolPath, standingsPath], { encoding: 'utf8' });
  assert.equal(twoArgs.status, 0);
  assert.equal(twoArgs.stdout.trim(), 'All 1 entries are right.');

  const withRounds = spawnSync(process.execPath, ['practice/check-scores.js', poolPath, standingsPath, '', 'WC'], { encoding: 'utf8' });
  assert.equal(withRounds.status, 0);
  assert.equal(withRounds.stdout.trim(), 'All 1 entries are right.');
});
