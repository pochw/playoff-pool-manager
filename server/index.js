// Server bootstrap. Picks a store based on environment, wires the API and
// static serving, and listens.
//
// Env:
//   PORT            (default 8080)
//   ADMIN_PASSWORD  (set it in production; unset -> a random one, printed at startup)
//   SERVER_SECRET   (set it in production; unset -> random, so logins end on restart)
//   DATABASE_URL    (set -> Postgres; unset -> file/memory store)
//   POOL_DATA_FILE  (file store persistence path; default ./data/pool-data.json)
//   COOKIE_SECURE   ('1' to mark session cookie Secure — enable behind HTTPS)
//   SLEEPER_AUTO    ('0' to stop the automatic Sleeper updates; default on)

import http from 'http';
import path from 'path';
import { randomBytes } from 'crypto';
import { URL, fileURLToPath } from 'url';

const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

import { createApi } from './api.js';
import { Live } from './live.js';
import * as sleeper from './sleeper.js';
import { serveStatic, originOf } from './static.js';
import { FileStore } from './store/fileStore.js';
import { PgStore } from './store/pgStore.js';

const PORT = Number(process.env.PORT) || 8080;

let adminPassword = process.env.ADMIN_PASSWORD;
if (!adminPassword) {
  adminPassword = randomBytes(9).toString('base64url');
  console.warn(`⚠  ADMIN_PASSWORD not set. For this run it is: ${adminPassword}`);
}
let serverSecret = process.env.SERVER_SECRET;
if (!serverSecret) {
  serverSecret = randomBytes(32).toString('hex');
  console.warn('⚠  SERVER_SECRET not set — using a random per-process secret (sessions reset on restart).');
}
const cookieSecure = process.env.COOKIE_SECURE === '1';
// Optional read-only share link: /view/<VIEWER_TOKEN> opens a read-only
// console with no login. The token is the credential (keep the link private).
const viewerToken = process.env.VIEWER_TOKEN || null;

async function main() {
  let store;
  if (process.env.DATABASE_URL) {
    console.log('Using Postgres store.');
    store = new PgStore(process.env.DATABASE_URL);
  } else {
    const file = process.env.POOL_DATA_FILE || path.join(PROJECT_ROOT, 'data', 'pool-data.json');
    console.log(`Using file store at ${file}`);
    store = new FileStore(file);
  }
  await store.init();

  const live = new Live(store, sleeper);
  if (process.env.SLEEPER_AUTO !== '0') live.start();
  const handleApi = createApi(store, { adminPassword, viewerToken, serverSecret, cookieSecure, live });

  const server = http.createServer(async (req, res) => {
    // An error that got past here would stop the whole server.
    try {
      const { pathname } = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const handled = await handleApi(req, res, pathname);
      if (handled) return;
      // Pages must still load if the database is down, so a missing name is fine.
      const { poolName } = /\.(?!html$)/.test(pathname) ? {} : await store.getConfig().catch(() => ({}));
      serveStatic(res, pathname, { poolName, origin: originOf(req) });
    } catch (err) {
      const badAddress = err instanceof URIError || err.code === 'ERR_INVALID_URL';
      if (!badAddress) console.error('Request error:', err);
      if (!res.headersSent) res.writeHead(badAddress ? 400 : 500, { 'Content-Type': 'text/plain' });
      res.end(badAddress ? 'Bad request' : 'Server error');
    }
  });

  server.listen(PORT, () => {
    console.log(`Playoff Pool server on http://localhost:${PORT}  (admin at /admin)`);
  });
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
