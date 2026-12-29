// Pure configuration for the pool. No DOM, no storage, no network.
// Roster and scoring are DATA so rule changes never require touching logic.

export const POSITIONS = ['QB', 'RB', 'WR', 'TE'];

// NFL team abbreviations as used by the Sleeper API (also our team field).
export const NFL_TEAMS = [
  'ARI', 'ATL', 'BAL', 'BUF', 'CAR', 'CHI', 'CIN', 'CLE', 'DAL', 'DEN',
  'DET', 'GB', 'HOU', 'IND', 'JAX', 'KC', 'LAC', 'LAR', 'LV', 'MIA',
  'MIN', 'NE', 'NO', 'NYG', 'NYJ', 'PHI', 'PIT', 'SEA', 'SF', 'TB',
  'TEN', 'WAS',
];

export const DEFAULT_CONFIG = {
  poolName: 'Playoff Pool',
  season: '2026',

  // Playoff weeks, in order. `id` is stable; `name` is for display.
  // `deadline` is an ISO datetime (or null); once it passes, lineups for that
  // week auto-lock. The server enforces this.
  weeks: [
    { id: 'WC', name: 'Wild Card', deadline: null },
    { id: 'DIV', name: 'Divisional', deadline: null },
    { id: 'CONF', name: 'Conference Championships', deadline: null },
    { id: 'SB', name: 'Super Bowl', deadline: null },
  ],

  // Roster slots for each weekly lineup. `positions` lists which player
  // positions are eligible for the slot (Flex accepts RB/WR/TE).
  rosterSlots: [
    { id: 'QB', label: 'QB', positions: ['QB'] },
    { id: 'RB1', label: 'RB', positions: ['RB'] },
    { id: 'RB2', label: 'RB', positions: ['RB'] },
    { id: 'WR1', label: 'WR', positions: ['WR'] },
    { id: 'WR2', label: 'WR', positions: ['WR'] },
    { id: 'TE', label: 'TE', positions: ['TE'] },
    { id: 'FLEX', label: 'Flex', positions: ['RB', 'WR', 'TE'] },
  ],

  // A player, once used by an entry, cannot be used again in later weeks.
  playerReuseAllowed: false,

  // Teams in the playoffs this season (Sleeper/NFL abbreviations). The Sleeper
  // player import is filtered to these teams' rosters. Set each season.
  playoffTeams: [],
};

// Map a pool week id to the Sleeper postseason week number.
// Postseason weeks: 1=Wild Card, 2=Divisional, 3=Conference, 4=Super Bowl.
export function sleeperWeekFor(config, weekId) {
  const idx = config.weeks.findIndex((w) => w.id === weekId);
  return idx >= 0 ? idx + 1 : null;
}

export function getWeek(config, weekId) {
  return config.weeks.find((w) => w.id === weekId) || null;
}
