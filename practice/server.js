// A practice pool: the real server code, a fictional season, made-up entries.
//   node practice/server.js [port] [season.json] then open http://localhost:8099
// Nothing here can reach the live pool. The data is in memory and ends with the program,
// or in DATABASE_URL, which must name an empty database called pool_practice.
//
// Move the season along with POST /practice/next:
//   open -> locked -> live -> done, for each of the four rounds.
// Log in as p1 to p12, code "practice". The admin password is "practice" too.

import http from 'node:http';
import fs from 'node:fs';
import { createApi } from '../server/api.js';
import { Live } from '../server/live.js';
import { serveStatic, originOf } from '../server/static.js';
import { FileStore } from '../server/store/fileStore.js';
import { PgStore } from '../server/store/pgStore.js';
import { validateLineup } from '../src/core/rules.js';

const port = Number(process.argv[2]) || 8099;
const base = `http://127.0.0.1:${port}`;
const season = JSON.parse(fs.readFileSync(process.argv[3] || new URL('./season-sample.json', import.meta.url)));
const games = season.schedule.filter((g) => g.status === 'complete');
const PHASES = ['open', 'locked', 'live', 'done'];
const WEEKS = ['WC', 'DIV', 'CONF', 'SB'];
let step = 0; // 0 = Wild Card open, 15 = Super Bowl done
const round = () => Math.floor(step / 4) + 1;
const phase = () => PHASES[step % 4];

// In "live" the first game is over, the second is on and the rest are to come.
function statusOf(g) {
  if (g.week < round() || phase() === 'done') return 'complete';
  if (phase() !== 'live') return 'pre_game';
  const same = games.filter((x) => x.week === g.week);
  return same.length === 1 ? 'in_game' : ['complete', 'in_game'][same.indexOf(g)] || 'pre_game';
}
const sleeper = {
  getPlayers: async () => season.players,
  getSeasonAverages: async () => season.averages,
  getSchedule: async () => games.filter((g) => g.week <= round())
    .map((g) => ({ ...g, date: new Date().toISOString().slice(0, 10), status: statusOf(g) })),
  getPostStats: async (_season, week) => {
    const played = {}; // how much of each team's game is over
    for (const g of games.filter((x) => x.week === week)) played[g.home] = played[g.away] = { complete: 1, in_game: 0.5 }[statusOf(g)] || 0;
    return Object.fromEntries(Object.entries(season.stats[week]).flatMap(([id, s]) => {
      const part = played[season.players[id]?.team || id.replace('TEAM_', '')];
      return part ? [[id, part === 1 ? s : { ...s, pts_ppr: Math.round((s.pts_ppr || 0) * part * 100) / 100 }]] : [];
    }));
  },
};

const url = process.env.DATABASE_URL;
if (url && (new URL(url).pathname !== '/pool_practice' || new URL(url).search)) throw new Error('DATABASE_URL must end in /pool_practice');
const store = url ? new PgStore(url) : new FileStore(null);
await store.init();
const live = new Live(store, sleeper);
const handleApi = createApi(store, { adminPassword: 'practice', viewerToken: 'practice', serverSecret: 'practice', sleeper, live });

async function session(path, login) {
  const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(login) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return async (method, to, body) => {
    const r = await fetch(base + to, { method, headers: { cookie }, body: body && JSON.stringify(body) });
    const answer = await r.json();
    if (!r.ok) throw new Error(`${method} ${to}: ${r.status} ${JSON.stringify(answer)}`);
    return answer;
  };
}
const refresh = async () => { live.nextGames = 0; await live.tick(); };

// Everyone but p1 picks at the same time, through the website's own requests: best players first, with some luck.
// p11 fills four of the seven boxes, and p12 forgets the Divisional round.
async function othersPick() {
  const week = WEEKS[round() - 1];
  await Promise.all(Array.from({ length: 11 }, (_, i) => i + 2).map(async (n) => {
    if (n === 12 && week === 'DIV') return;
    const entryId = `p${n}`;
    const me = await session('/api/auth/participant', { entryId, code: 'practice' });
    const [config, players, mine] = await Promise.all(['/api/config', '/api/players', '/api/lineups/mine'].map((u) => me('GET', u)));
    const byId = Object.fromEntries(players.map((p) => [p.id, p]));
    const luck = new Map(players.map((p) => [p, (p.avg || 0) * (0.5 + Math.random())]));
    const ranked = [...players].sort((a, b) => luck.get(b) - luck.get(a));
    let slots = {}, revision = null;
    for (const slot of config.rosterSlots.slice(0, n === 11 ? 4 : 7)) {
      const pick = ranked.find((p) => !validateLineup(config, { entryId, week, slots: { ...slots, [slot.id]: p.id } }, mine, byId)
        .errors.some((e) => e.slot === slot.id));
      if (!pick) { console.log(`${entryId} has no ${slot.label} left for ${week}`); continue; }
      ({ slots, revision } = await me('PUT', `/api/lineups/mine/${week}`, { slots: { ...slots, [slot.id]: pick.id }, revision }));
    }
  }));
}

let moving = Promise.resolve(); // one step at a time
const next = () => (moving = moving.then(advance));
async function advance() {
  if (step === 15) return;
  step++;
  if (phase() === 'locked') {
    const config = await store.getConfig();
    config.weeks[round() - 1].deadline = new Date(Date.now() - 1000).toISOString();
    await store.saveConfig(config);
  }
  await refresh();
  if (phase() === 'open') await othersPick();
}

http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, base);
    if (pathname === '/practice/next' && req.method === 'POST') await next();
    if (pathname.startsWith('/practice/')) return res.end(JSON.stringify({ round: WEEKS[round() - 1], phase: phase() }));
    if (await handleApi(req, res, pathname)) return;
    serveStatic(res, pathname, { poolName: (await store.getConfig()).poolName, origin: originOf(req) });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500);
    res.end('Practice server error');
  }
}).listen(port, async () => {
  const admin = await session('/api/auth/admin', { password: 'practice' });
  const config = await admin('GET', '/api/admin/config');
  const inDays = (days) => new Date(Date.now() + days * 86400e3).toISOString();
  await admin('PUT', '/api/admin/config', { ...config, poolName: 'Practice Pool', season: season.season,
    playoffTeams: [...new Set(games.flatMap((g) => [g.home, g.away]))], weeks: config.weeks.map((w, i) => ({ ...w, deadline: inDays(1 + 7 * i) })) });
  console.log('Imported', (await admin('POST', '/api/admin/players/import-sleeper')).imported, 'players');
  for (let n = 1; n <= 12; n++) await admin('POST', '/api/admin/entries', { id: `p${n}`, name: `Practice ${n}`, code: 'practice' });
  await refresh();
  await othersPick();
  console.log(`Practice pool ready on http://localhost:${port}`);
});
