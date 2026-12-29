// Postgres-backed store (production). Implements the same contract as
// FileStore. `pg` is imported dynamically so local/dev runs need not install
// it — only production (DATABASE_URL set) pulls it in.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_CONFIG } from '../../src/core/config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export class PgStore {
  constructor(connectionString) {
    this.connectionString = connectionString;
    this.pool = null;
  }

  async init() {
    const { default: pg } = await import('pg');
    this.pool = new pg.Pool({ connectionString: this.connectionString });
    this.pool.on('error', (err) => console.error('Idle Postgres connection failed:', err.message));
    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await this.pool.query(schema);
    // Seed default config if absent.
    const { rowCount } = await this.pool.query('SELECT 1 FROM config WHERE id = 1');
    if (!rowCount) {
      await this.pool.query('INSERT INTO config (id, data) VALUES (1, $1)', [DEFAULT_CONFIG]);
    }
    return this;
  }

  _q(text, params) { return this.pool.query(text, params); }

  // --- Config ---
  async getConfig() {
    const { rows } = await this._q('SELECT data FROM config WHERE id = 1');
    return rows[0] ? rows[0].data : structuredClone(DEFAULT_CONFIG);
  }
  async saveConfig(config) {
    await this._q(
      'INSERT INTO config (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = $1',
      [config]
    );
    return config;
  }

  // --- Entries ---
  async listEntries() {
    const { rows } = await this._q('SELECT id, name, created_at FROM entries ORDER BY name');
    return rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }));
  }
  async getEntryAuth(entryId) {
    const { rows } = await this._q('SELECT salt, hash, code FROM entries WHERE id = $1', [entryId]);
    if (!rows[0] || !rows[0].salt) return null;
    return { salt: rows[0].salt, hash: rows[0].hash, code: rows[0].code };
  }
  async getEntry(entryId) {
    const { rows } = await this._q('SELECT id, name, created_at FROM entries WHERE id = $1', [entryId]);
    return rows[0] ? { id: rows[0].id, name: rows[0].name, createdAt: rows[0].created_at } : null;
  }
  async saveEntry(entry, auth) {
    if (auth !== undefined) {
      await this._q(
        `INSERT INTO entries (id, name, salt, hash, code) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET name = $2, salt = $3, hash = $4, code = $5`,
        [entry.id, entry.name, auth ? auth.salt : null, auth ? auth.hash : null, auth ? auth.code || null : null]
      );
    } else {
      await this._q(
        `INSERT INTO entries (id, name) VALUES ($1, $2)
         ON CONFLICT (id) DO UPDATE SET name = $2`,
        [entry.id, entry.name]
      );
    }
    return this.getEntry(entry.id);
  }
  async deleteEntry(entryId) {
    await this._q('DELETE FROM entries WHERE id = $1', [entryId]); // cascades lineups
  }

  // --- Players ---
  async listPlayers() {
    const { rows } = await this._q('SELECT id, name, position, team, sleeper_id FROM players ORDER BY position, name');
    return rows.map((r) => ({ id: r.id, name: r.name, position: r.position, team: r.team, sleeperId: r.sleeper_id || null }));
  }
  async upsertPlayer(player) {
    await this._q(
      `INSERT INTO players (id, name, position, team, sleeper_id) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET name = $2, position = $3, team = $4, sleeper_id = $5`,
      [player.id, player.name, player.position, player.team || '', player.sleeperId || null]
    );
    return player;
  }
  async deletePlayer(playerId) {
    await this._q('DELETE FROM players WHERE id = $1', [playerId]);
  }

  // Lock the parent even for the first pick. Every round for this entry
  // must see the previous writer's commit before checking player reuse.
  async withEntry(entryId, work) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rowCount } = await client.query('SELECT id FROM entries WHERE id = $1 FOR UPDATE', [entryId]);
      const tx = new PgStore(this.connectionString);
      tx.pool = client;
      const result = rowCount ? await work(tx) : null;
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  // --- Lineups ---
  async listLineups() {
    const { rows } = await this._q('SELECT entry_id, week, slots, submitted_at, locked, revision FROM lineups');
    return rows.map(rowToLineup);
  }
  async getLineup(entryId, week) {
    const { rows } = await this._q(
      'SELECT entry_id, week, slots, submitted_at, locked, revision FROM lineups WHERE entry_id = $1 AND week = $2',
      [entryId, week]
    );
    return rows[0] ? rowToLineup(rows[0]) : null;
  }
  async saveLineup(lineup, expected = null) {
    const values = [lineup.entryId, lineup.week, lineup.slots, lineup.submittedAt || null, !!lineup.locked];
    const { rows } = expected == null
      ? await this._q(
        `INSERT INTO lineups (entry_id, week, slots, submitted_at, locked)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING *`, values)
      : await this._q(
        `UPDATE lineups SET slots = $3, submitted_at = $4, locked = $5, revision = gen_random_uuid()
         WHERE entry_id = $1 AND week = $2 AND revision::text = $6 RETURNING *`, [...values, expected]);
    return rows.length ? rowToLineup(rows[0]) : null;
  }

  // --- Scores ---
  async getScores() {
    const { rows } = await this._q('SELECT week, player_id, points FROM scores');
    const scores = {};
    for (const r of rows) {
      if (!scores[r.week]) scores[r.week] = {};
      scores[r.week][r.player_id] = Number(r.points);
    }
    return scores;
  }
  // The admin's own score. Clearing it hands the player back to the sync.
  async setPlayerScore(week, playerId, points) {
    if (points === null || points === undefined || points === '') {
      await this._q('DELETE FROM scores WHERE week = $1 AND player_id = $2', [week, playerId]);
    } else {
      await this._q(
        `INSERT INTO scores (week, player_id, points, manual) VALUES ($1, $2, $3, true)
         ON CONFLICT (week, player_id) DO UPDATE SET points = $3, manual = true`,
        [week, playerId, Number(points)]
      );
    }
    return this.getScores();
  }
  // Scores from Sleeper: { [playerId]: points }. Skips the admin's own.
  async syncScores(week, points) {
    const { rowCount } = await this._q(
      `INSERT INTO scores (week, player_id, points)
       SELECT $1, * FROM unnest($2::text[], $3::numeric[])
       ON CONFLICT (week, player_id) DO UPDATE SET points = EXCLUDED.points WHERE NOT scores.manual`,
      [week, Object.keys(points), Object.values(points)]
    );
    return rowCount;
  }

  // --- Backup / migration ---
  async exportAll() {
    const [config, entries, players, lineups, scores, manual] = await Promise.all([
      this.getConfig(), this.listEntries(), this.listPlayers(), this.listLineups(), this.getScores(),
      this._q('SELECT week, player_id FROM scores WHERE manual'),
    ]);
    const manualScores = {};
    for (const r of manual.rows) (manualScores[r.week] ||= []).push(r.player_id);
    return { version: 2, config, entries, players, lineups, scores, manualScores };
  }
  async importAll(snapshot) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM scores');
      await client.query('DELETE FROM lineups');
      await client.query('DELETE FROM players');
      // keep existing entry auth: only delete entries not present in snapshot
      const ids = (snapshot.entries || []).map((e) => e.id);
      await client.query('DELETE FROM entries WHERE NOT (id = ANY($1))', [ids]);
      if (snapshot.config) {
        await client.query(
          'INSERT INTO config (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = $1',
          [snapshot.config]
        );
      }
      for (const e of snapshot.entries || []) {
        await client.query(
          `INSERT INTO entries (id, name) VALUES ($1, $2)
           ON CONFLICT (id) DO UPDATE SET name = $2`,
          [e.id, e.name]
        );
      }
      for (const p of snapshot.players || []) {
        await client.query(
          'INSERT INTO players (id, name, position, team, sleeper_id) VALUES ($1, $2, $3, $4, $5)',
          [p.id, p.name, p.position, p.team || '', p.sleeperId || null]
        );
      }
      for (const l of snapshot.lineups || []) {
        await client.query(
          'INSERT INTO lineups (entry_id, week, slots, submitted_at, locked) VALUES ($1, $2, $3, $4, $5)',
          [l.entryId, l.week, l.slots, l.submittedAt || null, !!l.locked]
        );
      }
      for (const [week, byPlayer] of Object.entries(snapshot.scores || {})) {
        for (const [playerId, points] of Object.entries(byPlayer)) {
          const manual = (snapshot.manualScores?.[week] || []).includes(playerId);
          await client.query('INSERT INTO scores (week, player_id, points, manual) VALUES ($1, $2, $3, $4)', [week, playerId, Number(points), manual]);
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return this.exportAll();
  }
}

function rowToLineup(r) {
  return {
    entryId: r.entry_id,
    week: r.week,
    revision: r.revision,
    slots: r.slots || {},
    submittedAt: r.submitted_at || null,
    locked: !!r.locked,
  };
}
