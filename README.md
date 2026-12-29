# Playoff pool

Runs an NFL playoff fantasy pool, from everyone's weekly picks to live scores and standings.

![One person's card beside the standings, with invented players](docs/card.png)

*Every player and score pictured here is invented.*

## The problem

In this kind of pool you pick seven players each round, and **you can use a player only once** all postseason. That makes
it fun to play and tedious to run.

The pool I built this for has run on a form and a spreadsheet, with scores loaded by hand every week. Here, people pick on
their phones, the rules check themselves, and scores arrive during the games.

It has been through a full rehearsal. Its first real postseason is January 2027.

## How it works

![People use a server that applies the rules, saves the picks and gets scores from Sleeper](docs/how-it-works.svg)

- **One card per person.** Seven roster spots by four rounds, all on one screen. Tap a box to pick.
- **The server has the final say.** It refuses reused players, teams that are out and picks after the deadline, whatever
  the page says.
- **Other players can't see your picks early.** Cards open to everyone only when the round locks. Points in an open round
  stay out of the standings too, because they would hint at who picked whom. The commissioner can see picks at any time.
- **Scores update themselves.** The server checks [Sleeper](https://docs.sleeper.com) every minute near a game. A score the
  admin types in wins until it's cleared.

<img src="docs/phone.png" width="300" alt="The same card on a phone, partway through the Divisional round">

## Try it

You need Git and [Node](https://nodejs.org) 20.11 or newer. There is nothing else to install.

```
git clone https://github.com/pochw/playoff-pool-manager
cd playoff-pool-manager
npm run practice
```

That starts a practice pool with 12 made-up entries and an invented season.

1. Open http://localhost:8099 and log in as `p1` with the code `practice`. Make a few picks.
2. Move the season along, one step at a time, by running `npm run next` in a second terminal, in the
   same folder. Each round opens, locks, plays and finishes.
3. See the commissioner's side at http://localhost:8099/admin, in a private window so you stay logged in as `p1`. The
   password is `practice`.

To run a real pool, see [docs/deploy.md](docs/deploy.md).

## What I learned building it

**A rehearsal finds what tests miss.** Before trusting it with a real pool, I played a whole past postseason through it with
made-up entries. It once marked a winning team as knocked out, because the "points allowed" number leaves out touchdowns
scored by a defense. I checked older results, and that number named the wrong loser in 24 of 816 games. The server now adds up
touchdowns, field goals and other scores instead.

**Get a second opinion on the math.** A separate [score checker](practice/check-scores.js) recalculates every score, rank and
winner, and shares no code with the app. If the two disagree, one of them is wrong.

**Hidden information leaks sideways.** Hiding picks wasn't enough. If your score moved while a round was still open, everyone could
work out who you had.

**A save that fails has to say so.** Admin pages save as you type, and a failed save used to look like a good one. Now it says
"Not saved", gives the reason and shows what the pool really has.

## Limits

- One pool and one season at a time.
- Sleeper has no kickoff times, so someone sets the four deadlines by hand.
- Login codes are stored readably so the admin can look them up for people who forget. That's fine for a friendly pool, but don't reuse a real password.
- No entry fees or payouts, no kickers or team defenses, and no scoring rules beyond full PPR (a point per catch).

## Development

I designed and directed this and built it with AI coding tools. [docs/spec.md](docs/spec.md) says exactly how
it should behave. It's plain JavaScript with no framework and no build step. The rules live in one place, and the browser and
the server run the same files.

```
npm test
```

[MIT license](LICENSE). The [fonts](src/ui/fonts/README.txt) have their own. Not affiliated with the NFL or Sleeper.
