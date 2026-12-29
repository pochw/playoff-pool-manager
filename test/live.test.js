// test/live.test.js — the automatic Sleeper updates and what participants may see.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { createApi } from '../server/api.js';
import { Live } from '../server/live.js';
import { FileStore } from '../server/store/fileStore.js';

const HOUR = 3600 * 1000;
const game = (week, away, home, status, date) => ({ week, away, home, status, date });

// Wild Card done, two of four Divisional games played, one on, one to come.
function fakeSleeper() {
  const calls = { players: 0, schedule: 0, stats: 0 };
  const wc = [['NE', 'JAX'], ['DEN', 'KC'], ['BAL', 'HOU'], ['CHI', 'CAR'], ['DAL', 'DET'], ['SEA', 'GB']]
    .map(([a, h]) => game(1, a, h, 'complete', '2027-01-17'));
  return {
    calls,
    games: [...wc, game(2, 'HOU', 'BUF', 'complete', '2027-01-23'), game(2, 'GB', 'SF', 'complete', '2027-01-23'),
      game(2, 'DET', 'CAR', 'in_game', '2027-01-24'), game(2, 'KC', 'JAX', 'pre_game', '2027-01-24')],
    points: { s1: { pts_ppr: 24.6 }, s2: { pts_ppr: 11.2 } },
    async getPlayers() { calls.players++; return { s1: { player_id: 's1', injury_status: null }, s2: { player_id: 's2', injury_status: 'Out' } }; },
    async getSeasonAverages() { return { s1: 24.4 }; },
    async getSchedule() { calls.schedule++; return this.games; },
    async getPostStats(season, week) {
      calls.stats++;
      const totals = week === 1
        ? Object.fromEntries(wc.flatMap((g) => [[`TEAM_${g.away}`, { td: 1 }], [`TEAM_${g.home}`, { td: 4 }]]))
        : { TEAM_HOU: { td: 2 }, TEAM_BUF: { td: 3 }, TEAM_GB: { fgm: 5 }, TEAM_SF: { td: 3 }, TEAM_DET: { td: 1 }, TEAM_CAR: { fgm: 1 } };
      return { ...totals, ...(week === 2 ? this.points : {}) };
    },
  };
}

async function pool() {
  const store = new FileStore(null);
  const config = await store.getConfig();
  config.playoffTeams = ['BUF', 'JAX', 'KC', 'HOU', 'BAL', 'DEN', 'NE', 'SF', 'CAR', 'DET', 'GB', 'DAL', 'CHI', 'SEA'];
  await store.saveConfig(config);
  await store.upsertPlayer({ id: 'josh-allen', name: 'Josh Allen', position: 'QB', team: 'BUF', sleeperId: 's1' });
  await store.upsertPlayer({ id: 'jared-goff', name: 'Jared Goff', position: 'QB', team: 'DET', sleeperId: 's2' });
  await store.upsertPlayer({ id: 'jordan-love', name: 'Jordan Love', position: 'QB', team: 'GB', sleeperId: 's3' });
  return store;
}

describe('automatic updates', () => {
  const sunday = Date.parse('2027-01-24T21:00Z');

  test('scores arrive by themselves, and a hand edit stays until it is cleared', async () => {
    const store = await pool();
    const sleeper = fakeSleeper();
    const live = new Live(store, sleeper, () => sunday);
    await live.tick();
    assert.strictEqual((await store.getScores()).DIV['josh-allen'], 24.6);
    await store.setPlayerScore('DIV', 'josh-allen', 30);
    sleeper.points.s1.pts_ppr = 26;
    sleeper.points.s2.pts_ppr = 15;
    await live.tick();
    assert.deepStrictEqual((await store.getScores()).DIV, { 'josh-allen': 30, 'jared-goff': 15 });
    await store.setPlayerScore('DIV', 'josh-allen', '');
    await live.tick();
    assert.strictEqual((await store.getScores()).DIV['josh-allen'], 26);
  });

  test('teams follow the results', async () => {
    const store = await pool();
    const live = new Live(store, fakeSleeper(), () => sunday);
    await live.tick();
    const c = live.config(await store.getConfig());
    assert.deepStrictEqual([...c.out].sort(), ['BAL', 'CHI', 'DAL', 'DEN', 'GB', 'HOU', 'NE', 'SEA']);
    assert.strictEqual(c.weeks[0].teams.length, 12, 'the two teams with a bye are not in Wild Card');
    assert.deepStrictEqual([...c.weeks[2].teams].sort(), ['BUF', 'CAR', 'DET', 'JAX', 'KC', 'SF'], 'next round: everyone still alive');
    assert.strictEqual((await store.getConfig()).weeks[2].teams, undefined, 'nothing is written to the saved settings');
  });

  test('the team with fewer points has lost, even when its defense allowed fewer', () => {
    const live = new Live({}, {});
    live.markLosers([game(1, 'ATL', 'TB', 'complete'), game(1, 'BUF', 'CIN', 'complete'), game(1, 'NE', 'JAX', 'complete'), game(1, 'GB', 'SF', 'complete')], {
      TEAM_ATL: { gp: 1 }, TEAM_TB: { td: 1, fgm: 3 }, // a shutout
      TEAM_BUF: { td: 5, fgm: 1, def_td: 1 }, BUF: { pts_allow: 34 }, TEAM_CIN: { td: 4, fgm: 2 }, CIN: { pts_allow: 33 },
      TEAM_NE: { td: 2 }, TEAM_GB: { td: 2 }, TEAM_SF: { fgm: 4 } });
    assert.deepStrictEqual([...live.out.keys()].sort(), ['ATL', 'CIN'], 'NE has no opponent stats yet, and GB and SF come out even');
    live.markLosers([game(1, 'ATL', 'TB', 'complete')], { TEAM_ATL: { td: 3 }, TEAM_TB: { td: 1, fgm: 3 } });
    assert.deepStrictEqual([...live.out.keys()].sort(), ['CIN', 'TB'], 'a corrected result replaces the first one');
  });

  test('the next round’s schedule settles who won', () => {
    const live = new Live({}, {});
    live.out = new Map([['SF', 1], ['SEA', 2]]);
    live.games = [game(1, 'GB', 'SF', 'complete'), game(1, 'NE', 'JAX', 'complete'), game(2, 'SF', 'SEA', 'complete'), game(1, 'SEA', 'LAR', 'complete')];
    live.trustSchedule();
    assert.deepStrictEqual([...live.out.keys()].sort(), ['GB', 'LAR', 'SEA'], 'SF won after all, and SEA won once before it lost');
  });

  test('teams the admin picked win', async () => {
    const store = await pool();
    const live = new Live(store, fakeSleeper(), () => sunday);
    await live.tick();
    const config = structuredClone(await store.getConfig());
    config.weeks[2].teams = ['BUF'];
    assert.deepStrictEqual(live.config(config).weeks[2].teams, ['BUF']);
  });

  test('it checks every time near a game, hourly otherwise, and players once a day', async () => {
    const store = await pool();
    const sleeper = fakeSleeper();
    let now = sunday;
    const live = new Live(store, sleeper, () => now);
    await live.tick(); now += HOUR / 12; await live.tick();
    assert.deepStrictEqual([sleeper.calls.schedule, sleeper.calls.players], [2, 1]);
    sleeper.games.forEach((g) => { g.status = 'complete'; });
    now += HOUR / 12; await live.tick(); // sees that the round is over
    now += HOUR / 12; await live.tick(); // so this one waits
    assert.strictEqual(sleeper.calls.schedule, 3);
    now += HOUR; await live.tick();
    assert.strictEqual(sleeper.calls.schedule, 4);
  });

  test('if player info fails, scores still update', async () => {
    const store = await pool();
    const sleeper = fakeSleeper();
    sleeper.getPlayers = async () => { throw new Error('down'); };
    await assert.rejects(new Live(store, sleeper, () => sunday).tick(), /down/);
    assert.strictEqual((await store.getScores()).DIV['josh-allen'], 24.6);
  });
});

describe('what a participant sees', () => {
  let server, call, store, admin;
  const sleeper = fakeSleeper();
  before(async () => {
    store = await pool();
    const config = await store.getConfig();
    config.weeks[0].deadline = new Date(Date.now() - 9 * 24 * HOUR).toISOString();
    config.weeks[1].deadline = new Date(Date.now() + 24 * HOUR).toISOString();
    await store.saveConfig(config);
    const live = new Live(store, sleeper, () => Date.parse('2027-01-24T21:00Z'));
    await live.tick();
    const handle = createApi(store, { adminPassword: 'x', serverSecret: 's', sleeper, live });
    server = http.createServer((req, res) => handle(req, res, new URL(req.url, 'http://x').pathname));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const session = () => {
      let cookie = '';
      return async (method, url, body) => {
        const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
        cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
        return { status: res.status, body: await res.json() };
      };
    };
    admin = session();
    await admin('POST', '/api/auth/admin', { password: 'x' });
    for (const id of ['ann', 'bob']) await admin('POST', '/api/admin/entries', { id, name: id, code: id });
    await store.saveLineup({ entryId: 'bob', week: 'WC', slots: { QB: 'jared-goff' } });
    await store.saveLineup({ entryId: 'bob', week: 'DIV', slots: { QB: 'josh-allen' } });
    call = session();
  });
  after(() => server.close());

  test('cards need a login, and never include an open round', async () => {
    assert.strictEqual((await call('GET', '/api/cards')).status, 401);
    await call('POST', '/api/auth/participant', { entryId: 'ann', code: 'ann' });
    const { body } = await call('GET', '/api/cards');
    assert.deepStrictEqual(body.lineups, [{ entryId: 'bob', week: 'WC', slots: { QB: 'jared-goff' } }]);
    assert.deepStrictEqual(Object.keys(body.scores), ['WC'], 'Divisional has scores but is not locked');
  });
  test('players carry their average and injury status', async () => {
    const { body } = await call('GET', '/api/players');
    const by = Object.fromEntries(body.map((p) => [p.id, p]));
    assert.deepStrictEqual([by['josh-allen'].avg, by['josh-allen'].injury], [24.4, null]);
    assert.strictEqual(by['jared-goff'].injury, 'Out');
    assert.strictEqual(by['jordan-love'].avg, null);
  });
  test('the import skips retired players Sleeper still lists', async () => {
    const real = sleeper.getPlayers;
    const player = (id, depth) => ({ player_id: id, full_name: id, position: 'QB', team: 'KC', depth_chart_order: depth });
    sleeper.getPlayers = async () => ({ s1: player('s1', null), rookie: player('rookie', 3), retired: player('retired', null) });
    const { body } = await admin('POST', '/api/admin/players/import-sleeper', {});
    sleeper.getPlayers = real;
    assert.strictEqual(body.imported, 2);
    assert.ok(!(await store.listPlayers()).some((p) => p.name === 'retired'));
  });
  test('the server refuses reuse in either direction, and teams that are out', async () => {
    const put = async (week, slots) => call('PUT', `/api/lineups/mine/${week}`, {
      slots, revision: (await store.getLineup('ann', week))?.revision,
    });
    assert.strictEqual((await put('CONF', { QB: 'josh-allen' })).status, 200);
    const again = await put('DIV', { QB: 'josh-allen' });
    assert.strictEqual(again.status, 400);
    assert.match(again.body.errors[0].message, /Conference/);
    assert.strictEqual((await put('CONF', { QB: 'jordan-love' })).status, 400);
    assert.strictEqual((await put('WC', { QB: 'jared-goff' })).status, 423);
  });
});
