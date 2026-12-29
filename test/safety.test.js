// test/safety.test.js — requests that once cheated, wiped data or stopped the server.

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createApi } from '../server/api.js';
import { signToken } from '../server/lib/auth.js';
import { FileStore } from '../server/store/fileStore.js';
import { syncWeek } from '../server/live.js';

describe('the API', () => {
  let server, store, admin, ann, session;
  beforeEach(async () => {
    store = new FileStore(null);
    for (const [id, name] of [['allen', 'Allen'], ['burrow', 'Burrow'], ['jackson', 'Jackson']]) {
      await store.upsertPlayer({ id, name, position: 'QB', team: 'BUF', sleeperId: `s-${id}` });
    }
    const handle = createApi(store, { adminPassword: 'x', serverSecret: 's', sleeper: {} });
    server = http.createServer((req, res) => handle(req, res, new URL(req.url, 'http://x').pathname));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    session = () => {
      let cookie = '';
      return async (method, url, body) => {
        const res = await fetch(base + url, { method, headers: { cookie }, body: typeof body === 'string' ? body : JSON.stringify(body) });
        cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
        return { status: res.status, body: await res.json() };
      };
    };
    admin = session();
    await admin('POST', '/api/auth/admin', { password: 'x' });
    await admin('POST', '/api/admin/entries', { id: 'ann', name: 'Ann', code: '1' });
    ann = session();
    await ann('POST', '/api/auth/participant', { entryId: 'ann', code: '1' });
  });
  afterEach(() => server.close());

  test('a login ends when its code changes, is cleared, or its entry goes', async () => {
    const works = async (who) => [(await who('GET', '/api/me')).body.role, (await who('GET', '/api/players')).status,
      (await who('PUT', '/api/lineups/mine/WC', { slots: {} })).status !== 401];
    const out = [null, 401, false];
    const again = (code) => ann('POST', '/api/auth/participant', { entryId: 'ann', code });
    await admin('POST', '/api/admin/entries', { id: 'bob', name: 'Bob', code: '9' });
    const bob = session();
    await bob('POST', '/api/auth/participant', { entryId: 'bob', code: '9' });

    await store.saveEntry({ id: 'ann', name: 'Anna' });
    assert.deepStrictEqual(await works(ann), ['participant', 200, true], 'a new name keeps the login');
    await admin('POST', '/api/admin/entries/ann/code', { code: '2' });
    assert.deepStrictEqual(await works(ann), out);
    assert.strictEqual((await again('2')).status, 200);
    assert.deepStrictEqual(await works(ann), ['participant', 200, true]);
    await admin('POST', '/api/admin/entries/ann/code', { code: '' });
    assert.deepStrictEqual(await works(ann), out);
    await admin('POST', '/api/admin/entries/ann/code', { code: '3' });
    await again('3');
    await admin('DELETE', '/api/admin/entries/ann');
    assert.deepStrictEqual(await works(ann), out);
    await admin('POST', '/api/admin/entries', { id: 'ann', name: 'Someone else', code: '3' });
    assert.deepStrictEqual(await works(ann), out, 'a new entry with the old id is a new login');
    assert.deepStrictEqual(await works(bob), ['participant', 200, true], 'nobody else is logged out');
  });

  test('logging out works while the database is down', async () => {
    const real = store.getEntryAuth;
    store.getEntryAuth = async () => { throw new Error('down'); };
    assert.strictEqual((await ann('POST', '/api/auth/logout')).status, 200);
    store.getEntryAuth = real;
    assert.strictEqual((await ann('GET', '/api/me')).body.role, null);
  });

  test('admin and view-link logins end when the password or link changes', async () => {
    const cookieFrom = (opts, url, body) => new Promise((resolve) => {
      const handle = createApi(store, { serverSecret: 's', sleeper: {}, ...opts });
      const s = http.createServer((req, res) => handle(req, res, req.url)).listen(0, '127.0.0.1', async () => {
        const res = await fetch(`http://127.0.0.1:${s.address().port}${url}`, { method: body ? 'POST' : 'GET', redirect: 'manual', body: body && JSON.stringify(body) });
        s.close();
        resolve(res.headers.get('set-cookie').split(';')[0]);
      });
    });
    const role = async (opts, cookie) => {
      const handle = createApi(store, { serverSecret: 's', sleeper: {}, ...opts });
      const s = http.createServer((req, res) => handle(req, res, req.url));
      await new Promise((r) => s.listen(0, '127.0.0.1', r));
      const res = await fetch(`http://127.0.0.1:${s.address().port}/api/me`, { headers: { cookie } });
      s.close();
      return (await res.json()).role;
    };
    const now = { adminPassword: 'x', viewerToken: 'v' };
    const boss = await cookieFrom(now, '/api/auth/admin', { password: 'x' });
    const viewer = await cookieFrom(now, '/view/v');
    assert.deepStrictEqual([await role(now, boss), await role(now, viewer)], ['admin', 'viewer']);
    assert.strictEqual(await role({ ...now, adminPassword: 'y' }, boss), null);
    assert.strictEqual(await role({ ...now, viewerToken: 'w' }, viewer), null);
    assert.strictEqual(await role({ ...now, viewerToken: '' }, viewer), null, 'the link was switched off');
    // Made before logins carried a key.
    assert.strictEqual(await role(now, 'pool_session=' + signToken({ role: 'admin' }, 's')), null);
  });

  test('made-up slots are dropped, so they cannot score', async () => {
    const { status, body } = await ann('PUT', '/api/lineups/mine/WC', { slots: { QB: 'allen', X1: 'burrow', X2: 'allen' } });
    assert.deepStrictEqual([status, body.slots], [200, { QB: 'allen' }]);
  });

  test('a player id sent as a list does not get round the reuse rule', async () => {
    await ann('PUT', '/api/lineups/mine/WC', { slots: { QB: 'allen' } });
    assert.strictEqual((await ann('PUT', '/api/lineups/mine/DIV', { slots: { QB: ['allen'] } })).status, 400);
  });

  test('editing a player keeps the Sleeper id, so scores still arrive', async () => {
    await admin('POST', '/api/admin/players', { name: 'Allen', position: 'QB', team: 'NYJ' });
    assert.strictEqual(await syncWeek(store, 'WC', { 's-allen': { pts_ppr: 20 } }), 1);
    assert.strictEqual((await store.listPlayers()).find((p) => p.id === 'allen').team, 'NYJ');
  });

  const pick = (week, QB, revision) => ann('PUT', '/api/lineups/mine/' + week, { slots: { QB }, revision });
  const manage = (body) => admin('PUT', '/api/admin/lineups', { entryId: 'ann', week: 'WC', ...body });

  test('stale participant, admin and lock writes cannot replace newer picks', async () => {
    const first = (await pick('WC', 'allen')).body;
    assert.ok(first.revision);
    const next = (await pick('WC', 'burrow', first.revision)).body;
    assert.notStrictEqual(next.revision, first.revision);
    assert.strictEqual((await pick('WC', 'jackson')).status, 409);
    assert.strictEqual((await pick('WC', 'jackson', first.revision)).status, 409);
    assert.strictEqual((await manage(first)).status, 409);
    assert.strictEqual((await manage({ ...first, lockOnly: true, locked: true })).status, 409);
    assert.deepStrictEqual(await store.getLineup('ann', 'WC'), next);
  });

  test('lock and unlock change the revision without submitting admin drafts', async () => {
    const first = (await pick('WC', 'allen')).body;
    const lock = await manage({ lockOnly: true, locked: true, revision: first.revision, slots: { QB: 'burrow' } });
    assert.strictEqual(lock.status, 200);
    assert.deepStrictEqual(lock.body.slots, first.slots);
    assert.strictEqual(lock.body.submittedAt, first.submittedAt);
    assert.notStrictEqual(lock.body.revision, first.revision);
    assert.strictEqual((await pick('WC', 'burrow', lock.body.revision)).status, 423);
    const unlocked = await manage({ lockOnly: true, locked: false, revision: lock.body.revision });
    assert.strictEqual(unlocked.status, 200);
    assert.strictEqual((await pick('WC', 'burrow', lock.body.revision)).status, 409);
    assert.strictEqual((await pick('WC', 'burrow', unlocked.body.revision)).status, 200);
  });

  test('concurrent first picks do not overwrite one another or reuse across rounds', async () => {
    const list = store.listLineups.bind(store);
    store.listLineups = async () => {
      const snapshot = structuredClone(await list());
      await new Promise((resolve) => setTimeout(resolve, 20));
      return snapshot;
    };
    const race = async (...calls) => (await Promise.all(calls)).map((r) => r.status).sort();
    assert.deepStrictEqual(await race(pick('WC', 'allen'), pick('WC', 'burrow')), [200, 409]);
    assert.deepStrictEqual(await race(pick('DIV', 'jackson'), pick('CONF', 'jackson')), [200, 400]);
    assert.strictEqual((await list()).length, 2);
  });

  test('admin and import filter slots, and restore invalidates old edits', async () => {
    const slots = { QB: 'allen', extra: 'burrow' };
    const first = (await manage({ slots })).body;
    assert.deepStrictEqual(first.slots, { QB: 'allen' });
    const snapshot = (await admin('GET', '/api/admin/export')).body;
    snapshot.lineups[0].slots = slots;
    assert.strictEqual((await admin('POST', '/api/admin/import', snapshot)).status, 200);
    assert.strictEqual((await manage(first)).status, 409);
    assert.deepStrictEqual((await store.getLineup('ann', 'WC')).slots, first.slots);
    assert.strictEqual((await pick('DIV', 'burrow')).status, 200);
  });

  test('entry Undo restores original submission times only on admin recreation', async () => {
    const submittedAt = '2026-01-01T12:34:56.000Z';
    const old = { slots: { QB: 'allen' }, submittedAt, restore: true, revision: null };
    const restored = await manage(old);
    assert.strictEqual(restored.status, 200);
    assert.strictEqual(restored.body.submittedAt, submittedAt);
    const blank = await manage({ ...old, week: 'DIV', locked: true, slots: {}, submittedAt: null });
    assert.strictEqual(blank.body.submittedAt, null);
    const edit = await manage({ ...old, revision: restored.body.revision });
    assert.strictEqual(edit.status, 200);
    assert.notStrictEqual(edit.body.submittedAt, submittedAt);
    const own = await ann('PUT', '/api/lineups/mine/CONF', { ...old, slots: {} });
    assert.strictEqual(own.status, 200);
    assert.notStrictEqual(own.body.submittedAt, submittedAt);
  });

  test('a new Sleeper link replaces the previous one', async () => {
    await admin('POST', '/api/admin/players', { name: 'Allen', position: 'QB', sleeperId: 'new' });
    assert.strictEqual(await syncWeek(store, 'WC', { 's-allen': { pts_ppr: 3 }, new: { pts_ppr: 12 } }), 1);
    assert.strictEqual((await store.getScores()).WC.allen, 12);
  });

  test('a new entry cannot take over an existing one', async () => {
    for (const entry of [{ name: 'Ann', code: '2' }, { id: 'ANN', name: 'Other', code: '2' }]) {
      const { status, body } = await admin('POST', '/api/admin/entries', entry);
      assert.strictEqual(status, 409);
      assert.match(body.error, /already belongs to Ann/);
    }
    assert.strictEqual((await store.getEntryAuth('ann')).code, '1');
    assert.strictEqual((await store.listEntries()).length, 1);
  });

  test('an import that is not a whole backup changes nothing', async () => {
    const before = await store.exportAll();
    const bad = ['{"foo":1}', '{}', '{bad', 'null', { ...before, config: {} },
      { ...before, lineups: [{ entryId: 'nobody', week: 'WC', slots: {} }] }];
    for (const body of bad) assert.strictEqual((await admin('POST', '/api/admin/import', body)).status, 400, JSON.stringify(body));
    assert.deepStrictEqual(await store.exportAll(), before);
  });

  test('a real backup imports, and Reset keeps the settings', async () => {
    await store.saveConfig({ ...await store.getConfig(), poolName: 'Ours' });
    const backup = (await admin('GET', '/api/admin/export')).body;
    const reset = await admin('POST', '/api/admin/import', { entries: [], players: [], lineups: [], scores: {} });
    assert.deepStrictEqual([reset.status, reset.body.entries.length, reset.body.config.poolName], [200, 0, 'Ours']);
    assert.strictEqual((await admin('POST', '/api/admin/import', backup)).status, 200);
    assert.strictEqual((await store.listPlayers()).length, 3);
    assert.strictEqual(await store.getEntryAuth('ann'), null); // JSON has no login codes
  });

  test('broken settings are not saved', async () => {
    for (const body of ['{bad', {}, { weeks: [] }]) assert.strictEqual((await admin('PUT', '/api/admin/config', body)).status, 400);
    assert.strictEqual((await store.getConfig()).weeks.length, 4);
  });
});

test('a bad address gets an error and the server keeps running', async () => {
  const port = await new Promise((done) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => done(p)); });
  });
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(port), SLEEPER_AUTO: '0', DATABASE_URL: '', POOL_DATA_FILE: 'data/no-such-file.json' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  try {
    await new Promise((ready, fail) => {
      child.stdout.on('data', (d) => String(d).includes('http://') && ready());
      child.on('exit', () => fail(new Error('the server did not start')));
    });
    const get = (path) => new Promise((done, fail) => {
      http.get({ host: '127.0.0.1', port, path }, (res) => { res.resume(); done(res.statusCode); }).on('error', fail);
    });
    assert.strictEqual(await get('/view/%'), 400);
    assert.strictEqual(await get('//'), 400);
    assert.strictEqual(await get('/api/me'), 200);
  } finally { child.kill(); }
});
