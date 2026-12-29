// REST API: auth, participant self-submission (server-authoritative rules),
// and admin operations that mirror the Repository contract used by the SPA.

import { Router } from './lib/router.js';
import { readJson, sendJson, parseCookies, setCookie, clearCookie } from './lib/http.js';
import { hashSecret, verifySecret, signToken, verifyToken, loginKey } from './lib/auth.js';
import { LoginLimit, clientKey, waitMessage } from './lib/login-limit.js';

import { getWeek, sleeperWeekFor } from '../src/core/config.js';
import { createEntry, createPlayer, createLineup, rosterPicks } from '../src/core/models.js';
import { validateLineup, isLineupLocked, blockingErrors } from '../src/core/rules.js';
import { computeStandings } from '../src/core/standings.js';
import { Live, syncWeek } from './live.js';
import * as sleeperApi from './sleeper.js';

const COOKIE = 'pool_session';

export function createApi(store, opts) {
  const { adminPassword, viewerToken, serverSecret, cookieSecure, sleeper = sleeperApi, live = new Live(store, sleeper) } = opts;
  const router = new Router();
  const adminLimit = new LoginLimit();
  // Participants: five wrong codes for one entry, or 20 across all entries,
  // from one address. The 20 leaves room for a house full of players.
  const entryLimit = new LoginLimit();
  const addressLimit = new LoginLimit(20);

  // A login carries a key made from the code, password or link it was made with.
  // It lasts only while that is still the current one, and the entry exists.
  const keyFor = async ({ role, entryId }, checked) => {
    const auth = checked || (role === 'participant' ? await store.getEntryAuth(entryId) : null);
    const made = { participant: auth?.hash, admin: adminPassword, viewer: viewerToken }[role];
    return made ? loginKey(`${role}:${made}`, serverSecret) : null;
  };
  const userOf = async (req) => {
    const user = verifyToken(parseCookies(req)[COOKIE], serverSecret);
    return user?.key && user.key === await keyFor(user) ? user : null;
  };
  // `checked`: the stored code this login was just checked against, in case it changes now.
  const login = async (res, payload, checked) =>
    setCookie(res, COOKIE, signToken({ ...payload, key: await keyFor(payload, checked) }, serverSecret), { maxAge: 60 * 60 * 24 * 30, secure: cookieSecure });

  // ---------- Auth ----------
  router.post('/api/auth/admin', async (req, res) => {
    const { password } = await readJson(req);
    const key = clientKey(req);
    const wait = adminLimit.wait(key);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      return sendJson(res, 429, { error: waitMessage(wait) });
    }
    if (!adminPassword || password !== adminPassword) {
      adminLimit.fail(key);
      return sendJson(res, 401, { error: 'Invalid password' });
    }
    adminLimit.clear(key);
    await login(res, { role: 'admin' });
    sendJson(res, 200, { role: 'admin' });
  });

  router.post('/api/auth/participant', async (req, res) => {
    const body = await readJson(req);
    // EntryIDs match case-insensitively: phones auto-capitalize the first
    // letter, and nobody remembers whether theirs was "john" or "John".
    const typed = String(body.entryId || '').trim();
    const entryId = (await store.listEntries()).map((e) => e.id)
      .find((id) => id.toLowerCase() === typed.toLowerCase()) || typed;
    const code = String(body.code || '').trim();
    const auth = await store.getEntryAuth(entryId);
    // No await between the check and the count, or a burst of guesses sent at
    // once would all get past the check.
    const address = clientKey(req);
    const entryKey = `${address} ${entryId.toLowerCase()}`;
    const wait = Math.max(entryLimit.wait(entryKey), addressLimit.wait(address));
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      return sendJson(res, 429, { error: waitMessage(wait, 'tries') });
    }
    if (!auth || !verifySecret(code, auth.salt, auth.hash)) {
      entryLimit.fail(entryKey);
      addressLimit.fail(address);
      return sendJson(res, 401, { error: 'Invalid EntryID or code' });
    }
    // The address count stays, or one valid code would buy endless guesses.
    entryLimit.clear(entryKey);
    await login(res, { role: 'participant', entryId }, auth);
    const entry = await store.getEntry(entryId);
    sendJson(res, 200, { role: 'participant', entryId, name: entry ? entry.name : '' });
  });

  router.post('/api/auth/logout', async (req, res) => {
    clearCookie(res, COOKIE);
    sendJson(res, 200, { ok: true });
  });

  router.get('/api/me', async (req, res, user) => {
    if (!user) return sendJson(res, 200, { role: null });
    if (user.role === 'participant') {
      const entry = await store.getEntry(user.entryId);
      return sendJson(res, 200, { role: 'participant', entryId: user.entryId, name: entry ? entry.name : '' });
    }
    sendJson(res, 200, { role: user.role });
  });

  // ---------- Public ----------
  router.get('/api/config', async (req, res) => sendJson(res, 200, live.config(await store.getConfig())));

  router.get('/api/standings', async (req, res) => {
    const [config, entries, lineups, scores] = await Promise.all([
      store.getConfig(), store.listEntries(), store.listLineups(), store.getScores(),
    ]);
    // Points in a round that is still open would hint at who picked whom.
    const closed = Object.fromEntries(config.weeks.filter((w) => isLineupLocked({}, w.deadline)).map((w) => [w.id, scores[w.id] || {}]));
    const result = computeStandings(config, entries, lineups, closed);
    sendJson(res, 200, { poolName: config.poolName, weeks: config.weeks, ...result });
  });

  // ---------- Participant (self) ----------
  router.get('/api/players', requireUser(async (req, res) => {
    sendJson(res, 200, live.players(await store.listPlayers()));
  }));

  // Everyone's lineups and points, for rounds whose deadline has passed. Open
  // rounds are left out: nobody may see a pick while it can still be copied.
  router.get('/api/cards', requireUser(async (req, res) => {
    const [config, lineups, scores] = await Promise.all([
      store.getConfig(), store.listLineups(), store.getScores(),
    ]);
    const locked = config.weeks.filter((w) => isLineupLocked({}, w.deadline)).map((w) => w.id);
    sendJson(res, 200, {
      lineups: lineups.filter((l) => locked.includes(l.week))
        .map(({ entryId, week, slots }) => ({ entryId, week, slots })),
      scores: Object.fromEntries(locked.map((id) => [id, scores[id] || {}])),
    });
  }));

  router.get('/api/lineups/mine', requireParticipant(async (req, res, user) => {
    const all = await store.listLineups();
    sendJson(res, 200, all.filter((l) => l.entryId === user.entryId));
  }));

  router.put('/api/lineups/mine/:week', requireParticipant(async (req, res, user, params) => {
    await writeLineup(store, live, res, user.entryId, params.week, await readJson(req), false);
  }));

  // ---------- Admin ----------
  router.get('/api/admin/config', requireAdmin(async (req, res) => sendJson(res, 200, await store.getConfig())));
  router.put('/api/admin/config', requireAdmin(async (req, res) => {
    const config = await readJson(req);
    if (!isConfig(config)) return sendJson(res, 400, { error: 'Those settings are incomplete, so nothing was saved.' });
    sendJson(res, 200, await store.saveConfig(config));
  }));

  router.get('/api/admin/entries', requireAdmin(async (req, res, user) => {
    const entries = await store.listEntries();
    const withFlag = await Promise.all(entries.map(async (e) => {
      const auth = await store.getEntryAuth(e.id);
      // The plain code is for the admin only — the read-only viewer link must
      // never see it, or anyone with that link could log in as anyone.
      const code = user.role === 'admin' && auth ? auth.code || null : undefined;
      return { ...e, hasCode: !!auth, code };
    }));
    sendJson(res, 200, withFlag);
  }));
  router.post('/api/admin/entries', requireAdmin(async (req, res) => {
    const { id, name, code } = await readJson(req);
    const entry = createEntry({ id, name });
    // Saving over an entry would hand its lineups to someone else. Logins
    // ignore capitals, so this does too.
    const taken = (await store.listEntries()).find((e) => e.id.toLowerCase() === entry.id.toLowerCase());
    if (taken) return sendJson(res, 409, { error: `EntryID "${taken.id}" already belongs to ${taken.name}. Type a different EntryID.` });
    const auth = code ? codeAuth(code) : undefined;
    sendJson(res, 200, await store.saveEntry(entry, auth));
  }));
  router.post('/api/admin/entries/:id/code', requireAdmin(async (req, res, _u, params) => {
    const entry = await store.getEntry(params.id);
    if (!entry) return sendJson(res, 404, { error: 'No such entry' });
    const { code } = await readJson(req);
    const auth = code ? codeAuth(code) : null; // null clears the code
    await store.saveEntry(entry, auth);
    sendJson(res, 200, { ok: true, hasCode: !!code });
  }));
  router.delete('/api/admin/entries/:id', requireAdmin(async (req, res, _u, params) => {
    await store.deleteEntry(params.id);
    sendJson(res, 200, { ok: true });
  }));

  router.get('/api/admin/players', requireAdmin(async (req, res) => sendJson(res, 200, await store.listPlayers())));
  router.post('/api/admin/players', requireAdmin(async (req, res) => {
    const body = await readJson(req);
    const list = Array.isArray(body) ? body : [body];
    // Edits and hand-added players come without a Sleeper id. Keep the one we
    // have, or that player's scores would stop.
    const known = new Map((await store.listPlayers()).map((p) => [p.id, p.sleeperId]));
    const saved = [];
    for (const p of list) {
      const player = createPlayer(p);
      player.sleeperId ||= known.get(player.id) || null;
      saved.push(await store.upsertPlayer(player));
    }
    sendJson(res, 200, saved);
  }));
  router.delete('/api/admin/players/:id', requireAdmin(async (req, res, _u, params) => {
    await store.deletePlayer(params.id);
    sendJson(res, 200, { ok: true });
  }));

  // Import players from Sleeper, filtered to the configured playoff teams.
  router.post('/api/admin/players/import-sleeper', requireAdmin(async (req, res) => {
    const config = await store.getConfig();
    const teams = (config.playoffTeams || []).map((t) => t.toUpperCase());
    if (!teams.length) {
      return sendJson(res, 400, { error: 'Set the playoff teams first (Settings).' });
    }
    const [all, averages] = await Promise.all([sleeper.getPlayers(), sleeper.getSeasonAverages(config.season)]);
    let imported = 0;
    for (const p of Object.values(all)) {
      if (!teams.includes(String(p.team).toUpperCase())) continue;
      // Sleeper still lists some retired players as active. They have no spot on
      // the depth chart and no games this season.
      if (p.depth_chart_order == null && averages[p.player_id] === undefined) continue;
      const name = p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim();
      if (!name) continue;
      await store.upsertPlayer(createPlayer({ name, position: p.position, team: p.team, sleeperId: p.player_id }));
      imported++;
    }
    sendJson(res, 200, { imported, teams });
  }));

  // Sync scores from Sleeper for one week (or all weeks) using pts_ppr. This
  // also happens by itself during games (live.js).
  router.post('/api/admin/scores/sync-sleeper', requireAdmin(async (req, res) => {
    const config = await store.getConfig();
    const season = config.season;
    const body = await readJson(req);
    const weekIds = body.week ? [body.week] : config.weeks.map((w) => w.id);
    const results = [];
    for (const weekId of weekIds) {
      const sw = sleeperWeekFor(config, weekId);
      try {
        const stats = await sleeper.getPostStats(season, sw);
        results.push({ week: weekId, updated: await syncWeek(store, weekId, stats) });
      } catch (err) {
        console.error('Score sync failed:', err.message);
        results.push({ week: weekId, updated: 0, error: 'No data yet or fetch failed' });
      }
    }
    sendJson(res, 200, { season, results });
  }));

  router.get('/api/admin/lineups', requireAdmin(async (req, res) => sendJson(res, 200, await store.listLineups())));
  router.get('/api/admin/lineups/:entryId/:week', requireAdmin(async (req, res, _u, params) => {
    sendJson(res, 200, await store.getLineup(params.entryId, params.week));
  }));
  router.put('/api/admin/lineups', requireAdmin(async (req, res) => {
    const body = await readJson(req);
    await writeLineup(store, live, res, body.entryId, body.week, body, true);
  }));

  router.get('/api/admin/scores', requireAdmin(async (req, res) => sendJson(res, 200, await store.getScores())));
  router.put('/api/admin/scores', requireAdmin(async (req, res) => {
    const { week, playerId, points } = await readJson(req);
    sendJson(res, 200, await store.setPlayerScore(week, playerId, points));
  }));

  router.get('/api/admin/export', requireAdmin(async (req, res) => sendJson(res, 200, await store.exportAll())));
  router.post('/api/admin/import', requireAdmin(async (req, res) => {
    const snapshot = await readJson(req);
    const problem = snapshotProblem(snapshot);
    if (problem) return sendJson(res, 400, { error: `${problem} Nothing was changed.` });
    const config = snapshot.config || await store.getConfig();
    for (const lineup of snapshot.lineups) lineup.slots = rosterPicks(config, lineup.slots);
    sendJson(res, 200, await store.importAll(snapshot));
  }));

  // Dispatcher: returns true if it handled the request.
  return async function handleApi(req, res, pathname) {
    // Read-only share link: /view/<token> sets a viewer session (no login)
    // then redirects into the admin console, which renders read-only.
    if (pathname === '/view' || pathname.startsWith('/view/')) {
      const token = decodeURIComponent(pathname.split('/')[2] || '');
      if (viewerToken && token === viewerToken) await login(res, { role: 'viewer' });
      res.writeHead(302, { Location: '/admin' });
      res.end();
      return true;
    }
    if (!pathname.startsWith('/api/')) return false;
    const match = router.match(req.method, pathname);
    if (!match) {
      sendJson(res, 404, { error: 'Not found' });
      return true;
    }
    try {
      // Logging out needs no check, so it works even if the database is down.
      const user = pathname === '/api/auth/logout' ? null : await userOf(req);
      await match.handler(req, res, user, match.params);
    } catch (err) {
      if (err.status) { sendJson(res, err.status, { error: err.message }); return true; }
      console.error('API error:', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Server error' });
    }
    return true;
  };

  // Entry login codes: the hash does the login check; the plain code is kept
  // too so the admin can look it up for a participant who forgot it.
  function codeAuth(code) {
    return { ...hashSecret(code), code: String(code) };
  }

  // ---------- guards ----------
  function requireUser(handler) {
    return (req, res, user, params) => {
      if (!user) return sendJson(res, 401, { error: 'Login required' });
      return handler(req, res, user, params);
    };
  }
  function requireAdmin(handler) {
    return (req, res, user, params) => {
      // Admins can do everything; viewers (read-only role) can do GETs only.
      const ok = user && (user.role === 'admin' || (user.role === 'viewer' && req.method === 'GET'));
      if (!ok) return sendJson(res, 403, { error: user && user.role === 'viewer' ? 'Read-only account' : 'Admin only' });
      return handler(req, res, user, params);
    };
  }
  function requireParticipant(handler) {
    return (req, res, user, params) => {
      if (!user) return sendJson(res, 401, { error: 'Login required' });
      // Admin may act on behalf via admin routes; this route is the participant's own.
      if (user.role !== 'participant') return sendJson(res, 403, { error: 'Participant only' });
      return handler(req, res, user, params);
    };
  }
}

const isConfig = (c) => Array.isArray(c?.weeks) && c.weeks.length > 0 && c.weeks.every((w) => w?.id && w.name)
  && Array.isArray(c.rosterSlots) && c.rosterSlots.length > 0 && c.rosterSlots.every((s) => s?.id && Array.isArray(s.positions));

// An import replaces everything, so check the whole file first. Returns what is
// wrong with it, or ''.
function snapshotProblem(s) {
  const { entries, players, lineups, scores, config } = s;
  if (![entries, players, lineups].every(Array.isArray) || !scores || typeof scores !== 'object') return 'That file is not a pool backup.';
  if (config && !isConfig(config)) return 'The settings in that file are incomplete.';
  if (!entries.every((e) => e?.id && e.name)) return 'An entry in that file has no id or name.';
  if (!players.every((p) => p?.id && p.name && p.position)) return 'A player in that file has no id, name or position.';
  const ids = new Set(entries.map((e) => e.id));
  if (!lineups.every((l) => l?.week && l.slots && ids.has(l.entryId))) return 'A lineup in that file belongs to nobody.';
  return '';
}

// Serialize across rounds for one entry. Do not acknowledge a save until commit.
async function writeLineup(store, live, res, entryId, weekId, body, admin) {
  const conflict = [409, { error: 'Lineup changed elsewhere. Reload the page and try again.' }];
  const result = await store.withEntry(entryId, async (tx) => {
    const config = live.config(await tx.getConfig());
    const week = getWeek(config, weekId);
    if (!week) return [404, { error: 'Unknown week' }];
    const existing = await tx.getLineup(entryId, weekId);
    if (!admin && isLineupLocked(existing, week.deadline)) {
      return [423, { error: week.name + ' is locked.' }];
    }
    if ((body.revision ?? null) !== (existing?.revision ?? null)) return conflict;

    let lineup;
    if (admin && body.lockOnly === true) {
      // Ignore draft picks. Keep the original submission time.
      lineup = { ...(existing || createLineup({ entryId, week: weekId })), locked: !!body.locked };
    } else {
      const slots = rosterPicks(config, body.slots || {});
      lineup = createLineup({ entryId, week: weekId, slots });
      if (admin) {
        // Admin may override eligibility. Only Lock/Unlock changes an existing lock.
        lineup.locked = existing?.locked ?? !!body.locked;
      } else {
        const allLineups = await tx.listLineups();
        const byId = Object.fromEntries((await tx.listPlayers()).map((p) => [p.id, p]));
        const checked = validateLineup(config, lineup, allLineups, byId);
        const errors = blockingErrors(checked, slots, existing?.slots);
        if (errors.length) return [400, { error: 'Invalid lineup', errors }];
      }
      // Undo entry deletion may also restore a lock with no submission yet.
      lineup.submittedAt = admin && !existing && body.restore === true
        ? body.submittedAt ?? null : new Date().toISOString();
    }
    const saved = await tx.saveLineup(lineup, body.revision);
    return saved ? [200, saved] : conflict;
  });
  if (!result) return sendJson(res, 404, { error: 'No such entry' });
  sendJson(res, ...result);
}
