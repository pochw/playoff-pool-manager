// test/sleeper.test.js — which players an import can see.
import { test } from 'node:test';
import assert from 'node:assert';
import { getPlayers } from '../server/sleeper.js';

test('fullbacks count as running backs, and a two-way player as a receiver', async (t) => {
  const player = (position, ...fantasy_positions) => ({ active: true, team: 'SF', position, fantasy_positions });
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    1: player('QB', 'QB'), 2: player('FB', 'RB'), 3: player('DB', 'DB', 'WR'), 4: player('K', 'K'), 5: player('LB'), 6: { ...player('WR', 'WR'), active: false } }));
  assert.deepStrictEqual(Object.entries(await getPlayers()).map(([id, p]) => [id, p.position]), [['1', 'QB'], ['2', 'RB'], ['3', 'WR']]);
});
