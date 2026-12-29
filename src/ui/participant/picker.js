// The player list for one box on the card. Tapping a player saves the pick:
// the sheet stays open until the server has accepted it, so a pick that looks
// saved is saved.

import { el, clear } from '../dom.js';
import { roundName, matchup, points } from '../card.js';
import { pickedElsewhere, teamsPlaying, isLineupLocked } from '../../core/rules.js';
import { getWeek } from '../../core/config.js';

const INJURY = { IR: 'injured reserve', PUP: 'injured reserve', NA: 'not active', Sus: 'suspended' };
const mayPlay = (p) => !p.injury || p.injury === 'Questionable' || p.injury === 'Doubtful';

// onSave(playerId | null) resolves once saved, or throws with a message to show.
export function openPicker({ config, players, myLineups, entryId, week, slot, onSave }) {
  const slots = myLineups.find((l) => l.week === week.id)?.slots || {};
  const current = slots[slot.id];
  const elsewhere = pickedElsewhere(config, entryId, week.id, myLineups);
  const playing = teamsPlaying(config, week.id);
  let query = '';
  let saving = false;

  const list = el('ul', { class: 'opts' });
  const error = el('p', { class: 'error', role: 'alert' });
  const search = el('input', { class: 'input', type: 'search', placeholder: 'Search by name or team', 'aria-label': 'Search by name or team',
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
    onInput: (e) => { query = e.target.value; draw(); } });
  const dialog = el('dialog', { class: 'sheet', 'aria-labelledby': 'sheet-title' }, [
    el('header', {}, [
      el('h2', { id: 'sheet-title', text: `${roundName(week)} ${slot.label}` }),
      current ? el('button', { class: 'plain', type: 'button', text: 'Remove pick', onClick: () => save(null) }) : null,
      el('button', { class: 'plain', type: 'button', text: 'Close', onClick: () => dialog.close() }),
    ]),
    el('div', { class: 'sheet-search' }, [search, error]),
    list,
  ]);

  // Why this player can't go in this box, or ''.
  function taken(p) {
    const other = elsewhere.get(p.id);
    if (other) {
      const w = getWeek(config, other);
      return `${isLineupLocked({}, w.deadline) ? 'Used in' : 'Picked for'} ${roundName(w)}`;
    }
    return Object.entries(slots).some(([id, pid]) => pid === p.id && id !== slot.id) ? 'Already in this lineup' : '';
  }

  function row(p) {
    const why = taken(p);
    const status = p.injury ? el('em', { class: mayPlay(p) ? 'maybe' : '', text: INJURY[p.injury] || p.injury.toLowerCase() }) : null;
    const facts = [slot.positions.length > 1 ? `${p.position}, ` : '', p.team, ' ', matchup(week, p.team)].join('').trim();
    return el('li', {}, el('button', { type: 'button', disabled: !!why, 'aria-current': p.id === current ? 'true' : null, onClick: () => save(p.id) }, [
      el('span', {}, [
        el('b', { text: p.name }),
        el('small', {}, why ? why : [facts, status ? ', ' : null, status, p.id === current ? ', your pick now' : null]),
      ]),
      el('span', { class: 'avg', text: p.avg === null || p.avg === undefined ? '–' : points(p.avg) }),
    ]));
  }

  function draw() {
    const q = query.trim().toLowerCase();
    const found = Object.values(players)
      .filter((p) => slot.positions.includes(p.position)
        && (!q || p.name.toLowerCase().includes(q) || p.team.toLowerCase() === q))
      .sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || a.name.localeCompare(b.name));
    const free = found.filter((p) => !taken(p) && (!playing || playing.has(p.team)));
    const group = (label, rows) => (rows.length ? [el('li', { class: 'lab', text: label }), ...rows.map(row)] : []);
    clear(list);
    const items = [
      ...group('Points per game this season', free.filter(mayPlay)),
      ...group('Not playing right now', free.filter((p) => !mayPlay(p))),
      ...group('Can’t be used again', found.filter(taken)),
    ];
    if (!items.length) {
      items.push(el('li', { class: 'lab', text: q
        ? `No ${slot.label} matches “${query.trim()}”. Try a last name or a team, like SF.`
        : 'No players to pick from yet. The commissioner adds them once the playoff teams are set.' }));
    }
    items.forEach((item) => list.appendChild(item));
  }

  async function save(playerId) {
    if (saving) return;
    if (playerId && playerId === current) return dialog.close();
    saving = true;
    clear(error);
    dialog.classList.add('saving');
    try {
      await onSave(playerId);
      dialog.close();
    } catch (ex) {
      error.textContent = ex.message;
    } finally {
      saving = false;
      dialog.classList.remove('saving');
    }
  }

  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // the backdrop
  dialog.addEventListener('close', () => {
    dialog.remove();
    document.getElementById(`pick-${week.id}-${slot.id}`)?.focus({ preventScroll: true });
  });
  draw();
  document.body.appendChild(dialog);
  dialog.showModal();
}
