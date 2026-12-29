// Lineups screen: pick an entry + week, fill the roster, see live validation
// (no-reuse across weeks, position eligibility, duplicates), then save/lock.
// Deadlines auto-lock a week; the admin can override locally.

import { el, clear } from '../dom.js';
import { createLineup, createPlayer } from '../../core/models.js';
import { validateLineup, pickedElsewhere, isLineupLocked } from '../../core/rules.js';
import { getWeek } from '../../core/config.js';
import { currentWeek } from '../../core/rounds.js';
import { roundStrip, roundPts, fmtDate as fmt } from '../board.js';
import { computeStandings } from '../../core/standings.js';

export async function renderLineups(main, ctx) {
  const [config, entries, players, allLineups, scores] = await Promise.all([
    ctx.repo.getLiveConfig(),
    ctx.repo.listEntries(),
    ctx.repo.listPlayers(),
    ctx.repo.listLineups(),
    ctx.repo.getScores(),
  ]);

  main.appendChild(el('h1', { text: 'Lineups' }));

  if (!entries.length) {
    main.appendChild(el('p', { class: 'muted', text: 'Add an entry first (Entries tab).' }));
    return;
  }
  if (!players.length) {
    main.appendChild(el('p', { class: 'muted', text: 'Add players first (Players tab) so you have people to pick.' }));
  }

  // --- Selectors ---
  const state = window.__lineupState || (window.__lineupState = {});
  state.entryId = state.entryId && entries.some((e) => e.id === state.entryId)
    ? state.entryId : entries[0].id;
  state.week = state.week || currentWeek(config).id;

  const entrySelect = el(
    'select',
    { class: 'input', onChange: (e) => { state.entryId = e.target.value; state.override = false; ctx.rerender(); } },
    entries.map((en) => optionEl(en.id, `${en.name} (${en.id})`, en.id === state.entryId))
  );
  main.appendChild(labeled('Entry', entrySelect));

  const mine = computeStandings(config, entries, allLineups, scores).rows.find((r) => r.entryId === state.entryId);
  main.appendChild(roundStrip(config, state.week, (w) => {
    const l = allLineups.find((x) => x.entryId === state.entryId && x.week === w.id);
    const picks = l ? config.rosterSlots.filter((s) => l.slots[s.id]).length : 0;
    return { value: roundPts(mine, w),
      note: isLineupLocked(l || {}, w.deadline) ? 'Locked' : `${picks} of ${config.rosterSlots.length}` };
  }, (id) => { state.week = id; state.override = false; return ctx.rerender(); }));

  // --- Load or create the lineup ---
  const existing = allLineups.find((l) => l.entryId === state.entryId && l.week === state.week);
  const lineup = existing ? structuredClone(existing) : createLineup({ entryId: state.entryId, week: state.week });

  const playersById = Object.fromEntries(players.map((p) => [p.id, p]));
  const week = getWeek(config, state.week);
  const used = pickedElsewhere(config, state.entryId, state.week, allLineups);

  const deadlinePassed = isLineupLocked({}, week.deadline);
  const locked = lineup.locked || (deadlinePassed && !state.override);

  main.appendChild(el('h2', { text: week.name }));

  // --- Deadline / lock banner ---
  if (week.deadline) {
    main.appendChild(el('div', { class: deadlinePassed ? 'banner warn' : 'banner' }, [
      el('span', { text: `Deadline: ${fmt(week.deadline)}${deadlinePassed ? ' (passed)' : ''}` }),
      deadlinePassed ? overrideToggle(state, ctx) : null,
    ]));
  }

  // --- Roster slots ---
  const slotRows = config.rosterSlots.map((slot) => {
    const eligible = players.filter(
      (p) => slot.positions.includes(p.position) && (!used.has(p.id) || lineup.slots[slot.id] === p.id)
    );
    const select = el(
      'select',
      {
        'aria-label': slot.label,
        disabled: locked || false,
        onChange: (e) => { lineup.slots[slot.id] = e.target.value || undefined; },
      },
      [optionEl('', 'Pick a player', !lineup.slots[slot.id])].concat(
        eligible.map((p) =>
          optionEl(p.id, `${p.name} · ${p.position}${p.team ? ' · ' + p.team : ''}`, lineup.slots[slot.id] === p.id)
        )
      )
    );
    return el('li', { class: 'slot' }, [el('span', { class: 'pos', text: slot.label }), select]);
  });

  main.appendChild(el('ul', { class: 'lineup' }, slotRows));

  if (used.size) {
    main.appendChild(el('details', {}, [
      el('summary', { text: `${used.size} ${used.size === 1 ? 'player' : 'players'} already picked in other rounds` }),
      el('p', { class: 'muted', text: [...used.keys()].map((pid) => (playersById[pid] || { name: pid }).name).join(', ') }),
    ]));
  }
  main.appendChild(renderAddPlayer(ctx));

  // --- Validation feedback ---
  const feedback = el('div', { class: 'feedback' });
  main.appendChild(feedback);

  function refreshValidation() {
    const result = validateLineup(config, lineup, allLineups, playersById);
    clear(feedback);
    if (result.valid) {
      feedback.appendChild(el('div', { class: 'ok', text: 'Valid lineup' }));
    } else {
      feedback.appendChild(el('ul', { class: 'errors' },
        result.errors.map((er) => el('li', { text: er.message }))
      ));
    }
  }
  refreshValidation();

  // --- Actions ---
  async function save(lockOnly) {
    if (lockOnly && JSON.stringify(lineup.slots) !== JSON.stringify(existing?.slots || {})
        && !confirm('Discard unsaved edits and lock the saved picks?')) return;
    saveBtn.disabled = lockBtn.disabled = true;
    try {
      await ctx.repo.saveLineup(lockOnly ? {
        entryId: lineup.entryId, week: lineup.week, revision: lineup.revision,
        lockOnly: true, locked: !lineup.locked,
      } : lineup);
      ctx.rerender();
    } catch (err) {
      saveBtn.disabled = !!locked;
      lockBtn.disabled = false;
      alert('Change not saved. ' + err.message);
    }
  }
  const saveBtn = el('button', {
    class: 'btn primary', text: 'Save lineup', disabled: locked || false,
    onClick: () => save(false),
  });
  const lockBtn = el('button', {
    class: 'btn', text: lineup.locked ? 'Unlock' : 'Lock',
    onClick: () => save(true),
  });

  main.querySelectorAll('.lineup select').forEach((s) =>
    s.addEventListener('change', refreshValidation)
  );

  main.appendChild(el('div', { class: 'savebar' }, [saveBtn, lockBtn,
    lineup.locked ? el('span', { class: 'badge locked', text: 'Locked' }) : null,
    deadlinePassed && !lineup.locked ? el('span', { class: 'badge locked', text: 'Past deadline' }) : null,
    existing?.submittedAt ? el('span', { class: 'status', text: `Saved ${fmt(existing.submittedAt)}` }) : null,
  ]));
}

function overrideToggle(state, ctx) {
  const cb = el('input', { type: 'checkbox', ...(state.override ? { checked: 'checked' } : {}) });
  cb.addEventListener('change', () => { state.override = cb.checked; ctx.rerender(); });
  return el('label', { class: 'override' }, [cb, el('span', { text: 'Admin edit override' })]);
}

function renderAddPlayer(ctx) {
  const name = el('input', { placeholder: 'Player name', 'aria-label': 'Player name', class: 'input' });
  const pos = el('select', { class: 'input sm', 'aria-label': 'Position' },
    ['QB', 'RB', 'WR', 'TE'].map((p) => optionEl(p, p, false)));
  const team = el('input', { placeholder: 'Team', 'aria-label': 'Team (optional)', class: 'input sm' });
  const form = el('form', { class: 'row' }, [
    name, pos, team,
    el('button', { class: 'btn', type: 'submit', text: 'Add player' }),
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!name.value.trim()) return;
    await ctx.repo.upsertPlayer(createPlayer({ name: name.value, position: pos.value, team: team.value }));
    ctx.rerender();
  });
  return el('details', {}, [el('summary', { text: 'Add a player to the pool' }), form]);
}

function optionEl(value, label, selected) {
  return el('option', { value, text: label, ...(selected ? { selected: 'selected' } : {}) });
}
function labeled(label, node) {
  return el('label', { class: 'field' }, [el('span', { class: 'field-label', text: label }), node]);
}
