# Playoff pool: spec

A fantasy football pool for the four rounds of the NFL playoffs. Each person picks a lineup for every round
and can use a player only once. The most points over all rounds wins.

Three kinds of people use it: **participants**, the **admin**, and anyone with the **read-only link**.

## Rounds and lineups

- Rounds, in order: Wild Card, Divisional, Conference Championships, Super Bowl.
- Seven picks a round: QB, RB, RB, WR, WR, TE, Flex. Flex takes a RB, WR or TE.
- **No reuse.** A player can be in one round only per entry. Later rounds count too, because picks can be
  made ahead. Different entries can pick the same player.
- A pick must fit its box and be on a team that can play that round.
- Picks save one at a time. Empty boxes are allowed and score zero.
- Only the box being changed is checked for reuse, position and team. So a pick whose team has since lost
  never blocks fixing another box. The same player twice in one round is always refused.
- These checks apply to participants. The admin's page shows the same problems but lets the admin save anyway.

## Locking

- The admin sets each round's deadline by hand, about an hour before the first kickoff. Sleeper has no kickoff times.
- All seven picks lock together at the deadline, even for later games.
- **A round with no deadline never locks**, and its points never count in the standings. Settings warns about this.
- The admin can also lock or unlock one lineup, and can edit after the deadline with an override.
- The server decides. A page left open past the deadline can't save.

## Who can see what

- Participants see everyone's picks for a round only after its deadline. Points in an open round are left out
  of the standings, because they would hint at picks.
- The admin sees all picks and login codes at any time.
- The read-only link opens the admin pages without a login. It can't change anything or see login codes.
  It does see picks in open rounds.
- Entry names and standings can be read without logging in.

## Teams that can play

- Settings holds the season's playoff teams. The import brings in only their players.
- Each round's teams fill in from Sleeper's schedule. Until that is complete, it is the playoff teams that haven't lost.
- Teams the admin picks for a round win over the automatic list.
- A loser is worked out from touchdowns, field goals, two-point tries and safeties. Sleeper leaves out extra
  points, so a close game can stay undecided. Then neither team is out until the next round's schedule shows who won.
  Don't use points allowed: it leaves out touchdowns by a defense.
- If no teams are known, every player is allowed.

## Scoring

- Full PPR points from Sleeper (`pts_ppr`). No scoring rules of our own.
- Checked every minute near a game, otherwise hourly. A round keeps updating until four days after its last game,
  for the league's corrections.
- A score the admin types in wins until it is cleared. Then Sleeper's is used at the next update.
- If Sleeper is down, the pool keeps working with what it has.

## Standings and winners

- Ranked by total points over all rounds. Ties share a place, and the next place is skipped (1, 1, 3). No tiebreaker.
- Each round's high score is listed. A tie names everyone. A high of zero or less has no winner.

## Logging in

- Participants use an EntryID, where capitals don't matter, and a code the admin sets.
- A login lasts 30 days. Changing or clearing the code, or removing the entry, ends it at once. The same goes for
  the admin password and the read-only link.
- Wrong tries, counted per address over 15 minutes: five for the admin password, five for one entry, 20 across all entries.
- Codes are stored readably so the admin can look them up.

## Participant pages

- **Card:** the seven boxes by four rounds, on one screen. Tap a box to pick, with Undo.
  White is final, yellow is still in play, a crossed-out name can't play.
- **Player list:** best season average first, with matchup and injury. Players already used say where. Players who are
  out injured are listed lower but can still be picked.
- **Standings:** tap a name for that person's card. On a wide screen it sits beside the card.
- **Rules:** a short version of this spec. Keep the two in step.
- **`/demo`:** the same pages with made-up games, kept in the visitor's browser. It never touches the pool.

## Admin pages

Entries and codes, players (by hand, in bulk or from Sleeper), lineups, scores, submissions (who is in), standings and settings.

- An import from Sleeper adds and updates players. It never removes anyone.
- Two people editing one lineup can't overwrite each other: the second is told to reload.
- A save that fails says so and shows the pool's real values.

## Data

- One set of entries, players, lineups, scores and settings: in Postgres when live, or a JSON file without it.
  Both must behave the same.
- **Never in Git:** `.env` and `data/pool-data*.json`.
- A player's ID comes from their name, so two players with the same name can't both be in the pool.
- Exports leave out login codes. An import replaces everything. A file with a missing or broken section is refused, but a
  valid file with empty lists empties the pool. That's how Reset works.
- A full database dump is the only backup that includes login codes.

## How it's built

- `src/core/` holds the rules and scoring, with no page, storage or network code. The browser and server run the same files.
- Node with no required packages except `pg` for Postgres. No build step.

## Checks

- `npm test`. The whole-season test also runs on Postgres when given a database.
- `node practice/server.js` plays an invented season through the pool. `practice/check-scores.js` checks every score, rank
  and winner separately.
- By hand: the card, player list and standings at phone width.

## Out of scope

- Entry fees and payouts.
- Our own scoring rules, kickers and team defenses.
- Seasons side by side. One pool at a time.
- An iPhone app.
