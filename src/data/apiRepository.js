// HTTP implementation of the Repository contract, backed by the admin API.
// The admin screens call these methods and never build a request themselves.

import { Repository } from './repository.js';

// `unsaved` marks a failed write, so app.js can say so and show the real values.
async function req(method, url, body) {
  try { return await send(method, url, body); }
  catch (err) { err.unsaved = method !== 'GET'; throw err; }
}

async function send(method, url, body) {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch(() => { throw new Error('No connection to the pool.'); });
  if (res.status === 401 || res.status === 403) {
    const err = new Error('You’ve been logged out. Log in and try again.');
    err.code = res.status;
    throw err;
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  return res.json();
}

export class ApiRepository extends Repository {
  // --- Config ---
  async getConfig() { return req('GET', '/api/admin/config'); }
  async saveConfig(config) { return req('PUT', '/api/admin/config', config); }
  async getLiveConfig() { return req('GET', '/api/config'); }

  // --- Entries (list includes hasCode flag) ---
  async listEntries() { return req('GET', '/api/admin/entries'); }
  async saveEntry(entry) { return req('POST', '/api/admin/entries', entry); }
  async deleteEntry(entryId) { return req('DELETE', `/api/admin/entries/${encodeURIComponent(entryId)}`); }
  async setEntryCode(entryId, code) { return req('POST', `/api/admin/entries/${encodeURIComponent(entryId)}/code`, { code }); }

  // --- Players ---
  async listPlayers() { return req('GET', '/api/admin/players'); }
  async upsertPlayer(player) { return req('POST', '/api/admin/players', player); }
  async deletePlayer(playerId) { return req('DELETE', `/api/admin/players/${encodeURIComponent(playerId)}`); }

  // --- Lineups ---
  async listLineups() { return req('GET', '/api/admin/lineups'); }
  async getLineup(entryId, week) { return req('GET', `/api/admin/lineups/${encodeURIComponent(entryId)}/${encodeURIComponent(week)}`); }
  async saveLineup(lineup) { return req('PUT', '/api/admin/lineups', lineup); }

  // --- Scores ---
  async getScores() { return req('GET', '/api/admin/scores'); }
  async setPlayerScore(week, playerId, points) { return req('PUT', '/api/admin/scores', { week, playerId, points }); }

  // --- Sleeper integration ---
  async importSleeperPlayers() { return req('POST', '/api/admin/players/import-sleeper'); }
  async syncSleeperScores(week) { return req('POST', '/api/admin/scores/sync-sleeper', week ? { week } : {}); }

  // --- Backup / migration ---
  async exportAll() { return req('GET', '/api/admin/export'); }
  async importAll(snapshot) { return req('POST', '/api/admin/import', snapshot); }
}
