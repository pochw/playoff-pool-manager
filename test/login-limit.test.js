// test/login-limit.test.js — wrong passwords and codes are limited.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { createApi } from '../server/api.js';
import { hashSecret } from '../server/lib/auth.js';
import { LoginLimit, clientKey, MAX_TRIES, WINDOW_MS } from '../server/lib/login-limit.js';

describe('the wrong-password limit', () => {
  const req = (ip, socket = '172.18.0.3') => ({
    headers: ip ? { 'cf-connecting-ip': ip } : {}, socket: { remoteAddress: socket },
  });

  test('five wrong tries make one address wait, and the wait runs out', () => {
    const limit = new LoginLimit();
    for (let i = 0; i < MAX_TRIES; i++) {
      assert.strictEqual(limit.wait('a', 1000), 0);
      limit.fail('a', 1000);
    }
    assert.strictEqual(limit.wait('a', 1000), WINDOW_MS / 1000);
    assert.strictEqual(limit.wait('b', 1000), 0, 'nobody else is held up');
    assert.strictEqual(limit.wait('a', 1000 + WINDOW_MS), 0);
    limit.fail('b', 1000 + WINDOW_MS);
    assert.strictEqual(limit.failures.has('a'), false, 'old addresses are forgotten');
  });

  test('the address is the visitor, not the tunnel', () => {
    assert.strictEqual(clientKey(req('203.0.113.9')), '203.0.113.9');
    assert.strictEqual(clientKey(req(null)), '172.18.0.3');
    assert.strictEqual(clientKey(req(null, '::ffff:172.18.0.3')), '::ffff:172.18.0.3');
  });

  test('one IPv6 /64 is one address', () => {
    assert.strictEqual(clientKey(req('2001:db8:1:2::5')), '2001:db8:1:2');
    assert.strictEqual(clientKey(req('2001:DB8:1:2:9:8:7:6')), '2001:db8:1:2');
    assert.strictEqual(clientKey(req('2001:db8::5')), '2001:db8:0:0');
    assert.notStrictEqual(clientKey(req('2001:db8:1:3::5')), clientKey(req('2001:db8:1:2::5')));
  });
});

describe('the admin sign-in', () => {
  let server;
  let base;

  before(async () => {
    // Signing in never touches the store.
    const api = createApi({}, { adminPassword: 'test-admin', serverSecret: 'test-secret' });
    server = http.createServer((req, res) => api(req, res, new URL(req.url, 'http://x').pathname));
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => new Promise((done) => server.close(done)));

  const signIn = (password, ip) => fetch(`${base}/api/auth/admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify({ password }),
  });

  test('after five wrong passwords even the right one waits, from that address only', async () => {
    for (let i = 0; i < 5; i++) {
      assert.strictEqual((await signIn(`guess${i}`, '203.0.113.1')).status, 401);
    }
    const res = await signIn('test-admin', '203.0.113.1');
    assert.strictEqual(res.status, 429);
    assert.strictEqual(res.headers.getSetCookie().length, 0);
    assert.ok(Number(res.headers.get('retry-after')) > 0);
    assert.match((await res.json()).error, /Too many wrong passwords. Try again in 15 minutes/);
    assert.strictEqual((await signIn('test-admin', '203.0.113.2')).status, 200);
  });

  test('signing in clears the count', async () => {
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 4; i++) {
        assert.strictEqual((await signIn('nope', '203.0.113.3')).status, 401);
      }
      assert.strictEqual((await signIn('test-admin', '203.0.113.3')).status, 200);
    }
  });
});

describe('the participant login', () => {
  let server;
  let base;
  const entries = ['John', 'Bill', 'Ann', 'Sue', 'Tom', 'Kim'].map((id) => ({ id, name: id }));
  const secret = hashSecret('right');

  before(async () => {
    const store = {
      listEntries: async () => entries,
      getEntry: async (id) => entries.find((e) => e.id === id),
      getEntryAuth: async (id) => (entries.some((e) => e.id === id) ? secret : null),
    };
    const api = createApi(store, { adminPassword: 'test-admin', serverSecret: 'test-secret' });
    server = http.createServer((req, res) => api(req, res, new URL(req.url, 'http://x').pathname));
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => new Promise((done) => server.close(done)));

  const logIn = (entryId, code, ip) => fetch(`${base}/api/auth/participant`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify({ entryId, code }),
  });

  test('five wrong codes hold up that entry from that address only', async () => {
    for (let i = 0; i < 5; i++) {
      // However the name is typed, it is the same entry.
      assert.strictEqual((await logIn(i % 2 ? 'john' : ' JOHN ', 'wrong', '203.0.113.1')).status, 401);
    }
    const res = await logIn('John', 'right', '203.0.113.1');
    assert.strictEqual(res.status, 429);
    assert.strictEqual(res.headers.getSetCookie().length, 0);
    assert.match((await res.json()).error, /Too many wrong tries. Try again in 15 minutes/);
    assert.strictEqual((await logIn('Bill', 'right', '203.0.113.1')).status, 200, 'same house, another player');
    assert.strictEqual((await logIn('John', 'right', '203.0.113.2')).status, 200, 'John from elsewhere');
  });

  test('guesses sent all at once are still counted', async () => {
    const all = await Promise.all(Array.from({ length: 12 }, () => logIn('John', 'wrong', '203.0.113.3')));
    assert.strictEqual(all.filter((r) => r.status === 401).length, 5);
  });

  test('20 wrong codes across entries hold up the address, and a login does not reset that', async () => {
    for (let i = 0; i < 20; i++) {
      assert.strictEqual((await logIn(entries[1 + (i % 5)].id, 'wrong', '203.0.113.4')).status, 401);
      if (i === 10) assert.strictEqual((await logIn('John', 'right', '203.0.113.4')).status, 200);
    }
    assert.strictEqual((await logIn('John', 'right', '203.0.113.4')).status, 429);
  });
});
