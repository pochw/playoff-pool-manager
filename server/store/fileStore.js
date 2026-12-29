// File/memory-backed store. Zero dependencies. Holds one snapshot in memory
// and (optionally) persists it to a JSON file on disk. Good for local dev and
// for a simple self-host that doesn't want to run Postgres.
//
// Implements the server Store contract also implemented by pgStore.

import { randomUUID } from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { DEFAULT_CONFIG } from '../../src/core/config.js';
import { lineupKey } from '../../src/core/models.js';

function emptySnapshot() {
  return {
    version: 2,
    config: structuredClone(DEFAULT_CONFIG),
    entries: [], // { id, name, createdAt, auth: { salt, hash, code } | null }
    players: [],
    lineups: [],
    scores: {},
    manualScores: {}, // { [weekId]: [playerId] } — typed in by the admin
  };
}

const stripAuth = ({ auth, ...pub }) => pub;

export class FileStore {
  constructor(filePath = null) {
    this.filePath = filePath;
    this.data = this._load();
    this.pending = new Map();
    for (const lineup of this.data.lineups) lineup.revision ||= randomUUID();
  }

  _load() {
    if (this.filePath && fs.existsSync(this.filePath)) {
      try {
        return { ...emptySnapshot(), ...JSON.parse(fs.readFileSync(this.filePath, 'utf8')) };
      } catch {
        /* fall through to empty */
      }
    }
    return emptySnapshot();
  }

  _persist() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2));
  }

  async init() { return this; }

  // --- Config ---
  async getConfig() { return this.data.config; }
  async saveConfig(config) { this.data.config = config; this._persist(); return config; }

  // --- Entries ---
  async listEntries() { return this.data.entries.map(stripAuth); }
  async getEntryAuth(entryId) {
    const e = this.data.entries.find((x) => x.id === entryId);
    return e ? e.auth || null : null;
  }
  async getEntry(entryId) {
    const e = this.data.entries.find((x) => x.id === entryId);
    return e ? stripAuth(e) : null;
  }
  // auth: { salt, hash, code } | undefined (undefined = keep existing)
  async saveEntry(entry, auth) {
    const i = this.data.entries.findIndex((e) => e.id === entry.id);
    const prev = i >= 0 ? this.data.entries[i] : null;
    const record = { ...entry, auth: auth !== undefined ? auth : (prev ? prev.auth : null) };
    if (i >= 0) this.data.entries[i] = record;
    else this.data.entries.push(record);
    this._persist();
    return stripAuth(record);
  }
  async deleteEntry(entryId) {
    this.data.entries = this.data.entries.filter((e) => e.id !== entryId);
    this.data.lineups = this.data.lineups.filter((l) => l.entryId !== entryId);
    this._persist();
  }

  // --- Players ---
  async listPlayers() { return this.data.players; }
  async upsertPlayer(player) {
    const i = this.data.players.findIndex((p) => p.id === player.id);
    if (i >= 0) this.data.players[i] = player;
    else this.data.players.push(player);
    this._persist();
    return player;
  }
  async deletePlayer(playerId) {
    this.data.players = this.data.players.filter((p) => p.id !== playerId);
    this._persist();
  }

  async withEntry(entryId, work) {
    const prior = this.pending.get(entryId);
    let release;
    const turn = new Promise((done) => { release = done; });
    this.pending.set(entryId, turn);
    try {
      await prior;
      return (await this.getEntry(entryId)) ? await work(this) : null;
    } finally {
      release();
      if (this.pending.get(entryId) === turn) this.pending.delete(entryId);
    }
  }

  // --- Lineups ---
  async listLineups() { return this.data.lineups; }
  async getLineup(entryId, week) {
    return this.data.lineups.find((l) => lineupKey(l.entryId, l.week) === lineupKey(entryId, week)) || null;
  }
  async saveLineup(lineup, expected = null) {
    const key = lineupKey(lineup.entryId, lineup.week);
    const i = this.data.lineups.findIndex((l) => lineupKey(l.entryId, l.week) === key);
    if ((this.data.lineups[i]?.revision ?? null) !== expected) return null;
    lineup = { ...lineup, revision: randomUUID() };
    if (i >= 0) this.data.lineups[i] = lineup;
    else this.data.lineups.push(lineup);
    this._persist();
    return lineup;
  }

  // --- Scores ---
  async getScores() { return this.data.scores; }
  // The admin's own score. Clearing it hands the player back to the sync.
  async setPlayerScore(week, playerId, points) {
    if (!this.data.scores[week]) this.data.scores[week] = {};
    const manual = new Set(this.data.manualScores[week]);
    if (points === null || points === undefined || points === '') {
      delete this.data.scores[week][playerId];
      manual.delete(playerId);
    } else {
      this.data.scores[week][playerId] = Number(points);
      manual.add(playerId);
    }
    this.data.manualScores[week] = [...manual];
    this._persist();
    return this.data.scores;
  }
  // Scores from Sleeper: { [playerId]: points }. Skips the admin's own.
  async syncScores(week, points) {
    const manual = new Set(this.data.manualScores[week]);
    const rows = Object.entries(points).filter(([id]) => !manual.has(id));
    this.data.scores[week] = { ...this.data.scores[week], ...Object.fromEntries(rows) };
    this._persist();
    return rows.length;
  }

  // --- Backup / migration (auth stripped from entries on export) ---
  async exportAll() {
    return {
      version: this.data.version,
      config: this.data.config,
      entries: this.data.entries.map(stripAuth),
      players: this.data.players,
      lineups: this.data.lineups,
      scores: this.data.scores,
      manualScores: this.data.manualScores,
    };
  }
  async importAll(snapshot) {
    const base = emptySnapshot();
    this.data = {
      ...base,
      ...snapshot,
      lineups: (snapshot.lineups || []).map((l) => ({ ...l, revision: randomUUID() })),
      config: snapshot.config || this.data.config, // as pgStore does
      // keep any existing auth for entries that survive the import
      entries: (snapshot.entries || []).map((e) => {
        const prev = this.data.entries.find((x) => x.id === e.id);
        return { ...e, auth: prev ? prev.auth : null };
      }),
    };
    this._persist();
    return this.exportAll();
  }
}
