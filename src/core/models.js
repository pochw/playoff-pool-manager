// Pure data-model factories and helpers. Framework-agnostic.
// These shapes are designed to double as future API payloads.

export function slugify(str) {
  return String(str)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// A pool participant. `id` is the EntryID people log in with.
export function createEntry({ id, name }) {
  const cleanName = String(name || '').trim();
  return {
    id: id ? String(id).trim() : slugify(cleanName) || cryptoId(),
    name: cleanName,
    createdAt: new Date().toISOString(),
  };
}

// A selectable NFL player. `id` is derived from the name so the same person
// gets a stable identity across weeks (this powers the no-reuse rule).
// `sleeperId` (optional) is the Sleeper API player_id, used to join stats
// reliably by id rather than by ambiguous name.
export function createPlayer({ name, position, team = '', sleeperId = null }) {
  const cleanName = String(name || '').trim();
  return {
    id: slugify(cleanName),
    name: cleanName,
    position: String(position || '').toUpperCase(),
    team: String(team || '').toUpperCase(),
    sleeperId: sleeperId ? String(sleeperId) : null,
  };
}

// Use the configured roster for writes, scoring and reuse, including old backups.
export function rosterPicks(config, slots = {}) {
  return Object.fromEntries(config.rosterSlots.filter((s) => slots[s.id])
    .map((s) => [s.id, String(slots[s.id])]));
}

// One weekly lineup for one entry. `slots` maps rosterSlot.id -> playerId.
export function createLineup({ entryId, week, slots = {} }) {
  return {
    entryId,
    week,
    slots: { ...slots },
    submittedAt: null,
    locked: false,
  };
}

// Composite key for storing/finding a lineup.
export function lineupKey(entryId, week) {
  return `${entryId}::${week}`;
}

function cryptoId() {
  return 'e-' + Math.random().toString(36).slice(2, 10);
}
