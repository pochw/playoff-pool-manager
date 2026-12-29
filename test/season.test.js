import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { createApi } from '../server/api.js';
import { Live } from '../server/live.js';
import { FileStore } from '../server/store/fileStore.js';
import { PgStore } from '../server/store/pgStore.js';
import { makeSample } from '../practice/make-sample.js';

const sample = readFileSync(new URL('../practice/season-sample.json', import.meta.url), 'utf8');
const season = JSON.parse(sample);

test('sample is reproducible and player names are unique', () => {
  const generated = makeSample();
  assert.equal(makeSample(), generated);
  assert.equal(generated, sample);
  const names = Object.values(season.players).map(p => p.full_name);
  assert.ok(names.every(Boolean));
  assert.equal(new Set(names.map(n => n.split(' ').slice(1).join(' '))).size, names.length, 'the card shows only last names');
  assert.equal(new Set(names.map(n => n.toLowerCase().replace(/[^a-z0-9]+/g, '-'))).size, names.length);
});

const games = season.schedule.filter(g => g.status === 'complete').sort((a, b) => a.date.localeCompare(b.date));
const teams = g => [g.away, g.home];
const hour = 3600000;

// Sample ids in slot order. Bob misses Divisional and returns for Conference.
const slots = ['QB', 'RB1', 'RB2', 'WR1', 'WR2', 'TE', 'FLEX'];
const picks = {
  ann: [[1001, 1011, 1029, 1014, 1032, 1017, 1030], [1019, 1020, 1038, 1023, 1041, 1026, 1042],
    [1055, 1056, 1002, 1059, 1005, 1062, 1060], [1109, 1110, 1119, 1113, 1122, 1116, 1123]],
  bob: [[1010, 1011, 1012], [], [1001, 1056, 1057], [1118, 1120, 1110]],
  cal: [[1019], [1037], [1109], [1118]],
};

function fakeSleeper() {
  return {
    games: [], down: false, qbPoints: 0,
    async getPlayers() { return season.players; },
    async getSeasonAverages() { return season.averages; },
    async getSchedule() {
      if (this.down) throw new Error('offline');
      return structuredClone(this.games);
    },
    async getPostStats(_, n) {
      const started = this.games.filter(g => g.week === n && g.status !== 'pre_game').flatMap(teams);
      const stats = Object.fromEntries(Object.entries(season.stats[n])
        .filter(([id]) => started.includes(season.players[id]?.team || id.replace('TEAM_', ''))));
      if (n === 1 && stats[1001]) stats[1001] = { pts_ppr: this.qbPoints };
      return stats;
    },
  };
}

async function play(t, store) {
  const sleeper = fakeSleeper();
  let server, live, now;
  async function start() {
    if (server) await new Promise(resolve => server.close(resolve));
    live = new Live(store, sleeper, () => now);
    const handle = createApi(store, { adminPassword: 'x', serverSecret: 's', sleeper, live });
    server = http.createServer((req, res) => handle(req, res, new URL(req.url, 'http://x').pathname));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  }
  await start();
  t.after(() => server.close());

  function session() {
    let cookie = '';
    return async (method, path, body, status = 200) => {
      const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path,
        { method, headers: { cookie }, body: JSON.stringify(body) });
      cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
      const data = await res.json();
      assert.equal(res.status, status, method + ' ' + path + ' ' + JSON.stringify(data));
      return data;
    };
  }
  const admin = session();
  await admin('POST', 'auth/admin', { password: 'x' });
  const config = await admin('GET', 'admin/config');
  config.season = String(season.season);
  config.playoffTeams = [...new Set(games.flatMap(teams))];
  await admin('PUT', 'admin/config', config);
  await admin('POST', 'admin/players/import-sleeper', {});
  const users = {};
  for (const id of Object.keys(picks)) {
    const code = id + '123';
    await admin('POST', 'admin/entries', { id, name: id, code });
    users[id] = session();
    await users[id]('POST', 'auth/participant', { entryId: id, code });
  }
  const { ann, bob } = users;
  const ids = Object.fromEntries((await ann('GET', 'players')).map(p => [p.sleeperId, p.id]));
  for (const path of ['lineups', 'lineups/ann/WC', 'export', 'entries', 'scores', 'players', 'config'])
    await bob('GET', 'admin/' + path, undefined, 403);

  async function pick(user, week, slot, id, status = 200) {
    assert.ok(ids[id], 'imported ' + id);
    const old = (await user('GET', 'lineups/mine')).find(l => l.week === week);
    const slots = { ...old?.slots, [slot]: ids[id] };
    const result = await user('PUT', 'lineups/mine/' + week, { slots, revision: old?.revision }, status);
    if (status === 200) assert.deepEqual(result.slots, slots);
    return result.errors?.[0].code;
  }

  // Bob's entire view should be unchanged when Ann saves, even for advance picks.
  async function view() {
    return Promise.all(['me', 'players', 'config', 'standings', 'cards', 'lineups/mine?entryId=ann']
      .map(path => bob('GET', path)));
  }
  const cents = x => Math.round(x * 100);
  const score = async () => (await bob('GET', 'cards')).scores.WC[ids[1001]];
  for (const [i, week] of config.weeks.entries()) {
    const round = games.filter(g => g.week === i + 1).map(g => ({ ...g, status: 'pre_game' }));
    sleeper.games.push(...round);
    now = Date.parse(round[0].date) - 12 * hour;
    await live.tick();
    if (i === 1) assert.ok((await ann('GET', 'config')).out.includes('CAR'));
    const visible = await view();
    if (i === 0) {
      await pick(ann, 'DIV', 'QB', 1019);
      assert.equal(await pick(ann, 'WC', 'QB', 1019, 400), 'REUSE');
    }
    for (const [id, rounds] of Object.entries(picks)) {
      for (const [j, player] of rounds[i].entries()) {
        if (id === 'ann' && i === 1 && j === 0) continue; // saved ahead
        await pick(users[id], week.id, slots[j], player);
      }
      if (id === 'ann') assert.deepEqual(await view(), visible);
    }
    for (const [id, user] of Object.entries(users)) {
      const cards = await user('GET', 'cards');
      assert.ok(cards.lineups.every(l => config.weeks.slice(0, i).some(w => w.id === l.week)));
      assert.ok((await user('GET', 'lineups/mine?entryId=ann')).every(l => l.entryId === id));
    }
    if (!i) {
      const before = await ann('GET', 'standings');
      await admin('PUT', 'admin/scores', { week: 'WC', playerId: ids[1010], points: 37 });
      const after = await ann('GET', 'standings');
      await t.test('one early score must not identify who picked that player', () => {
        assert.deepEqual(after, before);
      });
    }
    week.deadline = new Date(Date.now() - hour).toISOString();
    await admin('PUT', 'admin/config', config);
    await pick(ann, week.id, 'QB', 1010, 423);

    for (const g of round) {
      now = Math.max(now + hour, Date.parse(g.date) + 12 * hour);
      g.status = 'in_game';
      await live.tick();
      if (g === sleeper.games[0]) {
        assert.equal(await score(), 0);
        assert.equal((await bob('GET', 'cards')).scores.WC[ids[1019]], undefined);
        sleeper.qbPoints = 10;
        now += hour;
        await live.tick();
        assert.equal(await score(), 10);
        await start();
        sleeper.down = true;
        sleeper.qbPoints = 19;
        for (let retry = 0; retry < 2; retry++) {
          now += hour;
          await assert.rejects(live.tick(), /offline/);
          assert.equal(await score(), 10);
        }
        sleeper.down = false;
        await live.tick();
        assert.equal(await score(), 19);
        sleeper.qbPoints = 24;
      }
      g.status = 'complete';
      now += hour;
      await live.tick();
      if (g === sleeper.games[0]) {
        assert.equal(await score(), 24);
        sleeper.qbPoints = season.stats[1][1001].pts_ppr;
        now += hour;
        await live.tick();
        assert.equal(await score(), sleeper.qbPoints);
      }
    }
    if (!i) {
      // The tied score leaves both teams eligible until the schedule settles it.
      const { out } = await ann('GET', 'config');
      assert.ok(!out.includes('CAR') && !out.includes('SEA'));
      // No Divisional schedule yet. Only the results can rule out the first losing team.
      assert.equal(await pick(ann, 'DIV', 'QB', 1001, 400), 'REUSE');
      assert.equal(await pick(ann, 'DIV', 'QB', 1010, 400), 'NOT_PLAYING');
      assert.equal(await score(), season.stats[1][1001].pts_ppr);
      assert.equal((await ann('GET', 'cards')).scores.WC[ids[1010]], 37);
    }
    const { rows } = await ann('GET', 'standings');
    assert.equal(rows.length, Object.keys(picks).length);
    for (const [id, rounds] of Object.entries(picks)) {
      const row = rows.find(r => r.entryId === id);
      let total = 0;
      for (const [j, lineup] of rounds.entries()) {
        const points = j > i ? 0 : lineup.reduce((sum, p) =>
          sum + cents(j === 0 && p === 1010 ? 37 : season.stats[j + 1][p].pts_ppr), 0);
        assert.equal(row.byWeek[config.weeks[j].id], points / 100);
        total += points;
      }
      assert.equal(row.total, total / 100);
      assert.equal(row.rank, 1 + rows.filter(r => r.total > row.total).length);
    }
  }
}

test('whole season (file)', t => play(t, new FileStore(null)));

const url = process.env.TEST_DATABASE_URL;
test('whole season (Postgres)', { skip: !url }, async t => {
  const db = new URL(url);
  // This empties the tables, so only a database made for it will do.
  assert.equal(db.pathname + db.search, '/pool_test');
  const store = new PgStore(url);
  t.after(() => store.pool?.end());
  await store.init();
  const { rows } = await store.pool.query('SELECT current_database() AS name');
  assert.equal(rows[0].name, 'pool_test');
  await store.pool.query('TRUNCATE config, entries, players, lineups, scores');
  await play(t, store);
});
