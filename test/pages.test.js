// test/pages.test.js — the pool's name and address are written into each page.

import { test, before, after } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { serveStatic, originOf } from '../server/static.js';

let server;
let poolName;
const get = (path, headers = {}) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: server.address().port, path, headers }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; }).on('end', () => resolve({ status: res.statusCode, body }));
  }).on('error', reject);
});
before(() => new Promise((done) => {
  server = http.createServer((req, res) => serveStatic(res, req.url, { poolName, origin: originOf(req) }));
  server.listen(0, '127.0.0.1', done);
}));
after(() => server.close());

const live = { host: 'pool.example.com', 'x-forwarded-proto': 'https' };

test('the title and link preview use the pool name and the public address', async () => {
  poolName = "Sam's Playoff Pool";
  const { body } = await get('/', live);
  assert.match(body, /<title>Sam&#39;s Playoff Pool<\/title>/);
  assert.match(body, /og:title" content="Sam&#39;s Playoff Pool"/);
  assert.match(body, /og:image" content="https:\/\/pool\.example\.com\/share\.png"/);
  assert.match((await get('/demo', live)).body, /<title>Sam&#39;s Playoff Pool demo<\/title>/);
  assert.match((await get('/admin', live)).body, /<title>Sam&#39;s Playoff Pool admin<\/title>/);
});

test('a missing name falls back, and no placeholder is ever left', async () => {
  poolName = undefined;
  for (const path of ['/', '/demo', '/admin']) {
    const { body } = await get(path, live);
    assert.match(body, /<title>Playoff Pool/);
    assert.doesNotMatch(body, /\{\{/);
  }
});

test('a name or address with markup in it cannot break out of the page', async () => {
  poolName = '"><script>alert(1)</script>$&';
  const { body } = await get('/', { host: 'x"><script>', 'x-forwarded-proto': 'https' });
  assert.doesNotMatch(body, /<script>alert/);
  assert.doesNotMatch(body, /x"><script>/);
});

test('the preview image is there and is the size the page says', async () => {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/share.png`);
  assert.strictEqual(res.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await res.arrayBuffer());
  assert.deepStrictEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
});
