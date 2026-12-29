-- Schema for the Postgres-backed store (production self-host).

CREATE TABLE IF NOT EXISTS config (
  id      INTEGER PRIMARY KEY DEFAULT 1,
  data    JSONB NOT NULL,
  CONSTRAINT config_singleton CHECK (id = 1)
);

CREATE TABLE IF NOT EXISTS entries (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  salt        TEXT,
  hash        TEXT
);

-- Migration: keep the plain login code so the admin can look it up when a
-- participant forgets it (salt/hash still do the login check). Codes set
-- before this column existed stay NULL until the admin sets them again.
ALTER TABLE entries ADD COLUMN IF NOT EXISTS code TEXT;

CREATE TABLE IF NOT EXISTS players (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  position  TEXT NOT NULL,
  team      TEXT DEFAULT ''
);
-- Migration: add Sleeper id for stats joins (safe on existing databases).
ALTER TABLE players ADD COLUMN IF NOT EXISTS sleeper_id TEXT;

CREATE TABLE IF NOT EXISTS lineups (
  entry_id      TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  week          TEXT NOT NULL,
  slots         JSONB NOT NULL DEFAULT '{}'::jsonb,
  submitted_at  TIMESTAMPTZ,
  locked        BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (entry_id, week)
);

-- Existing rows and restored rows get independent edit revisions.
ALTER TABLE lineups ADD COLUMN IF NOT EXISTS revision UUID NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE IF NOT EXISTS scores (
  week       TEXT NOT NULL,
  player_id  TEXT NOT NULL,
  points     NUMERIC NOT NULL,
  PRIMARY KEY (week, player_id)
);
-- Migration: true when the admin typed the score in, so the automatic sync
-- leaves it alone. Scores saved before this column existed count as synced.
ALTER TABLE scores ADD COLUMN IF NOT EXISTS manual BOOLEAN NOT NULL DEFAULT false;
