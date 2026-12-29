// test/rules.test.js — no-reuse, saving pick by pick, ties, and which round is on.

import { test, describe } from 'node:test';
import assert from 'node:assert';
import { DEFAULT_CONFIG } from '../src/core/config.js';
import { validateLineup, blockingErrors, pickedElsewhere } from '../src/core/rules.js';
import { currentWeek, roundOver, teamState } from '../src/core/rounds.js';
import { computeStandings } from '../src/core/standings.js';

const players = Object.fromEntries([
  ['allen', 'QB', 'BUF'], ['love', 'QB', 'GB'], ['cook', 'RB', 'BUF'], ['jacobs', 'RB', 'GB'], ['gibbs', 'RB', 'DET'],
].map(([id, position, team]) => [id, { id, name: id, position, team }]));
const lineup = (week, slots) => ({ entryId: 'a', week, slots });
const check = (config, l, all = []) => validateLineup(config, l, all, players).errors.filter((e) => e.code !== 'EMPTY');

describe('no reuse', () => {
  test('a player saved for a LATER round cannot be used in an earlier one', () => {
    const errors = check(DEFAULT_CONFIG, lineup('WC', { QB: 'allen' }), [lineup('DIV', { QB: 'allen' })]);
    assert.deepStrictEqual(errors.map((e) => e.code), ['REUSE']);
    assert.match(errors[0].message, /Divisional/);
  });
  test('earlier rounds still count, and other entries and the same round do not', () => {
    const wc = lineup('WC', { QB: 'allen' });
    assert.strictEqual(check(DEFAULT_CONFIG, lineup('DIV', { QB: 'allen' }), [wc]).length, 1);
    assert.strictEqual(check(DEFAULT_CONFIG, wc, [wc]).length, 0);
    assert.strictEqual(check(DEFAULT_CONFIG, wc, [{ ...lineup('DIV', { QB: 'allen' }), entryId: 'b' }]).length, 0);
  });
  test('the rule can be switched off', () => {
    assert.strictEqual(pickedElsewhere({ ...DEFAULT_CONFIG, playerReuseAllowed: true }, 'a', 'WC', [lineup('DIV', { QB: 'allen' })]).size, 0);
  });
});

describe('saving one pick at a time', () => {
  const config = { ...DEFAULT_CONFIG, weeks: DEFAULT_CONFIG.weeks.map((w) => ({ ...w, teams: ['BUF', 'DET'] })) };
  const blocked = (slots, saved) => blockingErrors(validateLineup(config, lineup('DIV', slots), [], players), slots, saved).map((e) => e.code);
  test('a second dead pick does not stop you replacing the first', () => {
    const saved = { QB: 'love', RB1: 'jacobs' }; // Green Bay is out
    assert.deepStrictEqual(blocked({ QB: 'allen', RB1: 'jacobs' }, saved), []);
  });
  test('a new pick from a team that is out is refused', () => {
    assert.deepStrictEqual(blocked({ QB: 'love' }, {}), ['NOT_PLAYING']);
  });
  test('the same player twice is refused whichever slot changed', () => {
    assert.deepStrictEqual(blocked({ RB1: 'gibbs', RB2: 'gibbs' }, { RB2: 'gibbs' }), ['DUPLICATE']);
    assert.deepStrictEqual(blocked({ RB1: 'gibbs', RB2: 'gibbs' }, { RB1: 'gibbs' }), ['DUPLICATE']);
  });
});

test('retired roster slots neither score nor block picks in later rounds', () => {
  const old = lineup('WC', { QB: 'allen', retired: 'cook' });
  const result = computeStandings(DEFAULT_CONFIG, [{ id: 'a' }], [old], { WC: { allen: 12, cook: 8 } });
  assert.strictEqual(result.rows[0].total, 12);
  assert.deepStrictEqual(check(DEFAULT_CONFIG, lineup('DIV', { RB1: 'cook' }), [old]), []);
});

test('a tied round high names everyone', () => {
  const entries = [{ id: '1', name: 'Ann' }, { id: '2', name: 'Bob' }, { id: '3', name: 'Cy' }];
  const lineups = ['1', '2'].map((entryId) => ({ entryId, week: 'WC', slots: { QB: 'allen' } }));
  const { weeklyWinners } = computeStandings(DEFAULT_CONFIG, entries, lineups, { WC: { allen: 20 } });
  assert.deepStrictEqual(weeklyWinners.WC, { points: 20, entries: [{ entryId: '1', name: 'Ann' }, { entryId: '2', name: 'Bob' }] });
  assert.strictEqual(weeklyWinners.DIV, null);
});

describe('which round is on', () => {
  const at = (iso) => new Date(iso).getTime();
  const deadlines = ['2027-01-16T21:30Z', '2027-01-23T21:30Z', '2027-01-31T20:00Z', '2027-02-14T23:30Z'];
  const make = (games = []) => ({ ...DEFAULT_CONFIG, weeks: DEFAULT_CONFIG.weeks.map((w, i) => ({ ...w, deadline: deadlines[i], games: games[i] || [] })) });
  const game = (status, home = 'BUF', away = 'KC') => ({ home, away, status, date: '2027-01-23' });
  const on = (config, iso) => currentWeek(config, at(iso)).id;

  test('from the deadline alone', () => {
    const c = make();
    assert.strictEqual(on(c, '2027-01-10T00:00Z'), 'WC');
    assert.strictEqual(on(c, '2027-01-19T03:00Z'), 'WC', 'Monday night');
    assert.strictEqual(on(c, '2027-01-20T00:00Z'), 'DIV');
    assert.strictEqual(on(c, '2027-01-24T22:00Z'), 'DIV', 'during the Divisional games, not the next round');
    assert.strictEqual(on(c, '2027-02-15T01:00Z'), 'SB', 'during the Super Bowl, not Wild Card');
    assert.strictEqual(on(c, '2027-06-01T00:00Z'), 'SB');
  });
  test('from the games when they are known', () => {
    const playing = make([, [game('complete'), game('in_game', 'SF', 'DET')]]);
    assert.strictEqual(on(playing, '2027-01-25T02:00Z'), 'DIV');
    assert.strictEqual(on(make([, [game('complete')]]), '2027-01-25T02:00Z'), 'CONF', 'as soon as the last game ends');
    assert.strictEqual(on(playing, '2027-01-30T00:00Z'), 'CONF', 'a game that never finishes does not hold it');
  });
  test('with no deadlines it opens on the first round', () => {
    assert.strictEqual(currentWeek(DEFAULT_CONFIG).id, 'WC');
    assert.strictEqual(roundOver(DEFAULT_CONFIG.weeks[0]), false);
  });
  test('each player is final, live or later', () => {
    const div = make([, [game('complete'), game('in_game', 'SF', 'DET'), game('pre_game', 'CAR', 'JAX')]]).weeks[1];
    const t = at('2027-01-24T22:00Z');
    assert.deepStrictEqual(['BUF', 'DET', 'JAX', 'NYJ'].map((x) => teamState(div, x, t)), ['final', 'live', 'later', 'final']);
  });
});
