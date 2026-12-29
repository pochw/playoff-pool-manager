// Repository interface (contract): what the admin screens can ask for. Every
// method is async, so the screens don't know or care where the data is kept.
//
// This base class documents the contract and throws if a method is not
// implemented by a subclass.

export class Repository {
  // --- Config ---
  async getConfig() { notImpl('getConfig'); }
  async saveConfig(config) { notImpl('saveConfig'); }
  // Config plus what the server knows from the playoff schedule (each round's
  // games and teams). For showing and checking only: never save it back.
  async getLiveConfig() { return this.getConfig(); }

  // --- Entries ---
  async listEntries() { notImpl('listEntries'); }
  async saveEntry(entry) { notImpl('saveEntry'); }
  async deleteEntry(entryId) { notImpl('deleteEntry'); }

  // --- Players (the selectable pool) ---
  async listPlayers() { notImpl('listPlayers'); }
  async upsertPlayer(player) { notImpl('upsertPlayer'); }
  async deletePlayer(playerId) { notImpl('deletePlayer'); }

  // --- Lineups ---
  async listLineups() { notImpl('listLineups'); }
  async getLineup(entryId, week) { notImpl('getLineup'); }
  async saveLineup(lineup) { notImpl('saveLineup'); }

  // --- Scores: { [weekId]: { [playerId]: points } } ---
  async getScores() { notImpl('getScores'); }
  async setPlayerScore(week, playerId, points) { notImpl('setPlayerScore'); }

  // --- Backup / migration ---
  async exportAll() { notImpl('exportAll'); }
  async importAll(snapshot) { notImpl('importAll'); }
}

function notImpl(name) {
  throw new Error(`Repository.${name}() not implemented`);
}
