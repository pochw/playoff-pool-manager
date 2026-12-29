// Pure scoring. Points come from Sleeper or are typed in by the admin.
//
// scoresByWeek shape: { [weekId]: { [playerId]: points } }

export function playerScore(scoresByWeek, week, playerId) {
  const weekScores = scoresByWeek[week];
  if (!weekScores) return 0;
  const pts = weekScores[playerId];
  return typeof pts === 'number' ? pts : 0;
}

// Total points for one entry's lineup in a week.
export function scoreLineup(lineup, scoresByWeek) {
  let total = 0;
  for (const playerId of Object.values(lineup.slots)) {
    if (playerId) total += playerScore(scoresByWeek, lineup.week, playerId);
  }
  return round2(total);
}

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
