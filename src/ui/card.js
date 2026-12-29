// The card: one entry's whole playoff run, a roster slot per row and a round
// per column. Yellow is still in play or still to pick, white is final, red
// can't play. The same card shows your own picks and anyone else's.

import { el } from './dom.js';
import { roundOver, teamState, gameFor } from '../core/rounds.js';
import { teamsPlaying } from '../core/rules.js';

export const roundName = (week) => week.name.replace(' Championships', '');

// "Amon-Ra St. Brown" -> "St. Brown", "Kenneth Walker III" -> "Walker"
export function lastName(name) {
  const parts = name.replace(/ (Jr\.?|Sr\.?|I{2,3}|IV|V)$/, '').split(' ');
  return parts.slice(1).join(' ') || name;
}

// "at BUF Sat", or '' when the game isn't known.
export function matchup(week, team) {
  const game = gameFor(week, team);
  if (!game) return '';
  const day = new Date(`${game.date}T12:00`).toLocaleDateString([], { weekday: 'short' });
  return `${game.away === team ? `at ${game.home}` : `vs ${game.away}`} ${day}`;
}

// Why a pick can't play in an open round: "GB lost", "BUF off", or ''.
export function cantPlay(config, week, team) {
  const playing = teamsPlaying(config, week.id);
  if (!playing || playing.has(team)) return '';
  return `${team || 'Player'} ${config.out?.includes(team) ? 'lost' : 'off'}`;
}

// Points for one round, and how many of its players haven't finished.
export function roundTotal(week, slots, scores, players) {
  const ids = Object.values(slots || {}).filter(Boolean);
  const points = ids.reduce((sum, id) => sum + (scores[week.id]?.[id] || 0), 0);
  const left = ids.filter((id) => teamState(week, players[id]?.team) !== 'final').length;
  return { points: Math.round(points * 100) / 100, left };
}

export const points = (n) => n.toFixed(1);

// lineups:  { [weekId]: { [slotId]: playerId } }
// lockedIn: (week) => boolean
// onPick:   (week, slot) => void, for your own card. Without it, rounds that
//           aren't locked are shown as hidden.
export function cardView({ id, config, players, lineups, scores, focus, lockedIn, onFocus, onPick, justPicked }) {
  const { weeks, rosterSlots } = config;
  const at = (row, col) => `grid-row:${row};grid-column:${col}`;
  const totalRow = rosterSlots.length + 2;

  const heads = weeks.map((w, i) => el('button', {
    class: 'hd', type: 'button', id: `${id}-${w.id}`, 'aria-pressed': String(w.id === focus),
    style: at(1, i + 2), onClick: () => onFocus(w.id),
  }, [
    w.id === focus ? roundName(w) : el('span', { 'aria-hidden': 'true', text: w.id }),
    w.id === focus ? null : el('span', { class: 'sr', text: roundName(w) }),
    el('small', { text: !lockedIn(w) ? 'Open' : roundOver(w) ? 'Final' : 'Playing' }),
  ]));

  const cells = rosterSlots.flatMap((slot, s) => [
    el('span', { class: 'slot-name', style: at(s + 2, 1), text: slot.label }),
    ...weeks.map((w, i) => box(slot, w, at(s + 2, i + 2))),
  ]);

  const totals = weeks.map((w, i) => {
    const locked = lockedIn(w);
    const { points: sum, left } = roundTotal(w, lineups[w.id], scores, players);
    return el('div', { class: classes('box tot', w.id === focus && 'wide', !locked && 'hole', locked && left && 'live'), style: at(totalRow, i + 2) },
      locked ? [el('span', { class: 'sr', text: `${roundName(w)} points: ` }), el('span', { class: 'pts', text: points(sum) })] : []);
  });

  return el('div', {
    class: 'card',
    style: `--col:${weeks.findIndex((w) => w.id === focus) + 2};--rows:${rosterSlots.length};--cols:${weeks.map((w) => `minmax(0,${w.id === focus ? 1.6 : 1}fr)`).join(' ')}`,
  }, [
    ...heads, ...cells,
    el('span', { class: 'slot-name', style: at(totalRow, 1), text: 'Pts' }), ...totals,
    el('i', { class: 'frame', 'aria-hidden': 'true' }),
  ]);

  function box(slot, week, style) {
    const locked = lockedIn(week);
    const where = el('span', { class: 'sr', text: `${roundName(week)} ${slot.label}: ` });
    if (!locked && !onPick) {
      return el('div', { class: 'box hole', style }, [where, el('span', { class: 'sr', text: 'hidden until the round locks' })]);
    }
    const wide = week.id === focus;
    const pid = lineups[week.id]?.[slot.id];
    const { cls, body } = pid ? filled(week, pid, locked, wide) : { cls: 'hole', body: empty(locked, wide) };
    const props = { class: classes('box', wide && 'wide', cls, justPicked === `${week.id}-${slot.id}` && 'hung'), style };
    return locked
      ? el('div', props, [where, ...body])
      : el('button', { ...props, type: 'button', id: `pick-${week.id}-${slot.id}`, onClick: () => onPick(week, slot) }, [where, ...body]);
  }

  function empty(locked, wide) {
    if (locked) return [sub('Empty')];
    return [wide ? el('span', { class: 'pick', text: 'Pick' }) : el('span', { class: 'sr', text: 'empty, pick early' })];
  }

  function filled(week, pid, locked, wide) {
    const player = players[pid] || { name: pid, team: '' };
    const name = el('span', { class: 'nm', text: lastName(player.name) });
    if (!locked) {
      const why = cantPlay(config, week, player.team);
      if (why) return { cls: 'gone', body: [name, sub(why)] };
      return { cls: '', body: [name, sub((wide && matchup(week, player.team)) || player.team)] };
    }
    const state = teamState(week, player.team);
    if (state === 'later') return { cls: '', body: [name, sub((wide && matchup(week, player.team)) || player.team)] };
    return { cls: state === 'live' ? 'live' : '', body: [name, el('span', { class: 'pts', text: points(scores[week.id]?.[pid] || 0) })] };
  }
}

const sub = (text) => el('span', { class: 'sub', text });
const classes = (...names) => names.filter(Boolean).join(' ');

// Squeeze long names to fit their box, the way jersey nameplates do. Both fonts
// have a width axis, so measure at full and minimum width and go between.
export function fitNames(root = document) {
  for (const node of root.querySelectorAll('.box .nm, .box .sub')) {
    const min = node.classList.contains('nm') ? 50 : 62;
    const room = node.parentNode.clientWidth - 6;
    node.style.fontStretch = '100%';
    const full = node.offsetWidth;
    if (full <= room) continue;
    node.style.fontStretch = `${min}%`;
    const least = node.offsetWidth;
    if (least < full) node.style.fontStretch = `${Math.max(min, min + ((100 - min) * (room - least)) / (full - least) - 1)}%`;
  }
}
