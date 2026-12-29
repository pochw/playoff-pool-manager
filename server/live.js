// Keeps the pool current from Sleeper without anyone pressing a button:
//   - scores, every minute while playoff games are on
//   - which teams can still play in each round, and which are out
//   - injury status and season average for each player, once a day
//
// Only scores are written to the store. The rest lives in memory and is added
// to API answers, so a request never waits on Sleeper, and if Sleeper is down
// the pool still works: it just knows less.

import { sleeperWeekFor } from '../src/core/config.js';
import { isOver } from '../src/core/rounds.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const GAMES_IN_ROUND = [6, 4, 2, 1];

// Copy one week's Sleeper points into the store. Scores the admin typed in by
// hand are left alone. Returns how many were written.
export async function syncWeek(store, weekId, stats) {
  const points = {};
  for (const p of await store.listPlayers()) {
    const s = p.sleeperId && stats[p.sleeperId];
    if (s && typeof s.pts_ppr === 'number') points[p.id] = s.pts_ppr;
  }
  return store.syncScores(weekId, points);
}

export class Live {
  constructor(store, sleeper, now = Date.now) {
    Object.assign(this, { store, sleeper, now });
    this.games = [];          // every known playoff game
    this.out = new Map();     // team -> the round it lost in
    this.info = new Map();    // sleeperId -> { avg, injury }
    this.settled = new Set(); // rounds whose scores can't change any more
    this.nextGames = 0;
    this.nextPlayers = 0;
  }

  start() {
    const run = () => this.tick().catch((err) => console.error('Sleeper update failed:', err.message));
    run();
    setInterval(run, MINUTE).unref();
  }

  async tick() {
    const { season, weeks } = await this.store.getConfig();
    if (season !== this.season) {
      this.season = season;
      this.games = [];
      this.out.clear();
      this.settled.clear();
      this.nextGames = this.nextPlayers = 0;
    }
    const now = this.now();
    let failure = null;

    if (now >= this.nextPlayers) {
      this.nextPlayers = now + HOUR; // when to try again if this fails
      try {
        await this.loadPlayers(season);
        this.nextPlayers = now + DAY;
      } catch (err) { failure = err; }
    }

    if (now >= this.nextGames) {
      this.games = await this.sleeper.getSchedule(season);
      await this.syncRounds(season, weeks);
      // Hourly is plenty unless a game is close. Dates have no kickoff time, so
      // "close" runs from the day before to the day after.
      const close = this.games.some((g) => !isOver(g) && Math.abs(Date.parse(g.date) - now) < 1.5 * DAY);
      this.nextGames = now + (close ? 0 : HOUR);
    }
    if (failure) throw failure;
  }

  async syncRounds(season, weeks) {
    for (const week of weeks) {
      const n = sleeperWeekFor({ weeks }, week.id);
      const games = this.games.filter((g) => g.week === n);
      if (this.settled.has(week.id) || !games.some((g) => g.status !== 'pre_game')) continue;
      const stats = await this.sleeper.getPostStats(season, n);
      await syncWeek(this.store, week.id, stats);
      this.markLosers(games, stats);
      // The league corrects stats for a couple of days after a game.
      const last = Math.max(...games.map((g) => Date.parse(g.date)));
      if (games.length >= GAMES_IN_ROUND[n - 1] && games.every(isOver) && this.now() - last > 4 * DAY) this.settled.add(week.id);
    }
    this.trustSchedule();
  }

  async loadPlayers(season) {
    const [players, averages] = await Promise.all([
      this.sleeper.getPlayers(), this.sleeper.getSeasonAverages(season),
    ]);
    this.info = new Map(Object.values(players).map((p) => [String(p.player_id),
      { avg: averages[p.player_id] ?? null, injury: p.injury_status || null }]));
  }

  // The schedule has no scores, so add up each team's touchdowns, field goals,
  // two-point tries and safeties. Sleeper's team totals leave out extra points,
  // so a close game can come out even; then nobody is out until the next round's
  // schedule shows who won. (Don't use pts_allow: it leaves out touchdowns by a
  // defense, and named the wrong loser in 24 of 816 games.)
  markLosers(games, stats) {
    const scored = (team) => {
      const t = stats[`TEAM_${team}`];
      return t && 6 * (t.td || 0) + 3 * (t.fgm || 0) + 2 * ((t.pass_2pt || 0) + (t.rush_2pt || 0) + (stats[team]?.safe || 0));
    };
    for (const g of games.filter(isOver)) {
      const home = scored(g.home);
      const away = scored(g.away);
      // Start over for this game: Sleeper may have corrected it.
      for (const team of [g.home, g.away]) if (this.out.get(team) === g.week) this.out.delete(team);
      if (home < away) this.out.set(g.home, g.week);
      if (away < home) this.out.set(g.away, g.week);
    }
  }

  // A team with a game in a later round won, whatever the points looked like.
  trustSchedule() {
    for (const { week, home, away } of this.games) {
      const later = this.games.filter((g) => g.week > week).flatMap((g) => [g.home, g.away]);
      for (const [won, lost] of [[home, away], [away, home]]) {
        if (!later.includes(won)) continue;
        if (this.out.get(won) === week) this.out.delete(won);
        this.out.set(lost, week);
      }
    }
  }

  // Config as players and rules should see it: each round's games, and the teams
  // that can play in it. Teams the admin picked by hand win.
  config(config) {
    const weeks = config.weeks.map((week) => {
      const n = sleeperWeekFor(config, week.id);
      const games = this.games.filter((g) => g.week === n).map(({ home, away, date, status }) => ({ home, away, date, status }));
      let teams = week.teams || [];
      if (!teams.length) {
        teams = games.length >= GAMES_IN_ROUND[n - 1]
          ? games.flatMap((g) => [g.away, g.home])
          : (config.playoffTeams || []).filter((t) => !this.out.has(t));
      }
      return { ...week, games, teams };
    });
    return { ...config, weeks, out: [...this.out.keys()] };
  }

  players(players) {
    return players.map((p) => ({ ...p, avg: null, injury: null, ...this.info.get(p.sleeperId) }));
  }
}
