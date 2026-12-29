// Entries screen: add/list/remove pool participants (EntryIDs), manage their
// login codes (server mode), and expand an entry to see used players by week.

import { el } from '../dom.js';
import { toast } from '../toast.js';
import { createEntry } from '../../core/models.js';

export async function renderEntries(main, ctx) {
  const [config, entries, players, lineups] = await Promise.all([
    ctx.repo.getConfig(),
    ctx.repo.listEntries(),
    ctx.repo.listPlayers(),
    ctx.repo.listLineups(),
  ]);
  const playersById = Object.fromEntries(players.map((p) => [p.id, p]));
  const supportsCode = typeof ctx.repo.setEntryCode === 'function';

  main.appendChild(el('h1', { text: 'Entries' }));
  main.appendChild(el('p', { class: 'muted', text: supportsCode
    ? 'Pool participants. Give each a login code so they can submit their own lineups. Select a name to see used players.'
    : 'Pool participants. The EntryID is what players reference when submitting a lineup. Select a name to see used players.' }));

  // Add form
  const idInput = el('input', { placeholder: 'EntryID (optional)', 'aria-label': 'EntryID (optional)', class: 'input' });
  const nameInput = el('input', { placeholder: 'Name', 'aria-label': 'Name', class: 'input' });
  const codeInput = supportsCode ? el('input', { placeholder: 'Login code (optional)', 'aria-label': 'Login code (optional)', class: 'input' }) : null;
  const form = el('form', { class: 'row' }, [
    idInput, nameInput, codeInput,
    el('button', { class: 'btn primary', type: 'submit', text: 'Add entry' }),
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!nameInput.value.trim()) return;
    try {
      const saved = await ctx.repo.saveEntry(createEntry({ id: idInput.value, name: nameInput.value }));
      if (supportsCode && codeInput.value.trim()) {
        await ctx.repo.setEntryCode(saved.id, codeInput.value.trim());
      }
    } catch (err) { return toast(err.message); } // keeps what was typed
    ctx.rerender();
  });
  main.appendChild(form);

  if (!entries.length) {
    main.appendChild(el('p', { class: 'muted', text: 'No entries yet.' }));
    return;
  }

  const state = window.__entriesState || (window.__entriesState = { expanded: {} });
  const bodyRows = [];

  for (const entry of entries) {
    const entryLineups = lineups.filter((l) => l.entryId === entry.id);
    const usedCount = new Set(entryLineups.flatMap((l) => Object.values(l.slots).filter(Boolean))).size;

    const cells = [
      el('td', { class: 'mono', text: entry.id }),
      el('td', { class: 'lead' }, el('button', { class: 'expand', type: 'button', text: entry.name,
        'aria-expanded': String(!!state.expanded[entry.id]),
        onClick: () => { state.expanded[entry.id] = !state.expanded[entry.id]; ctx.rerender(); } })),
      el('td', { class: 'num muted', text: `${usedCount} used` }),
    ];

    if (supportsCode) {
      // `code` is only sent to the admin; viewers get just `hasCode`. A code set
      // before codes were stored readably has hasCode but no code.
      let codeLabel;
      if (!entry.hasCode) codeLabel = el('span', { class: 'muted', text: 'no code' });
      else if (entry.code) codeLabel = el('span', { class: 'mono code-value', text: entry.code });
      else if (entry.code === null) codeLabel = el('span', { class: 'muted', title: 'Set before codes were viewable. Set it again to see it.', text: 'code hidden' });
      else codeLabel = el('span', { class: 'badge ok-badge', text: 'code set' });
      cells.push(el('td', { class: 'code-cell' }, [
        codeLabel,
        el('button', {
          class: 'btn sm', text: entry.hasCode ? 'Change' : 'Set code',
          onClick: async () => {
            const code = prompt(`Login code for ${entry.name}:`, entry.code || '');
            if (code === null) return;
            await ctx.repo.setEntryCode(entry.id, code.trim());
            toast(code.trim() ? 'Code set.' : 'Code cleared.');
            ctx.rerender();
          },
        }),
      ]));
    }

    cells.push(el('td', { class: 'acts' }, [
      el('button', {
        class: 'btn danger sm', text: 'Remove',
        onClick: async () => {
          if (!confirm(`Remove ${entry.name}? This deletes their lineups too.`)) return;
          const backupLineups = entryLineups.map((l) => structuredClone(l));
          await ctx.repo.deleteEntry(entry.id);
          toast(`Removed ${entry.name}`, {
            actionLabel: 'Undo',
            onAction: async () => {
              await ctx.repo.saveEntry(entry);
              for (const l of backupLineups) await ctx.repo.saveLineup({ ...l, revision: null, restore: true });
              ctx.rerender();
            },
          });
          ctx.rerender();
        },
      }),
    ]));

    bodyRows.push(el('tr', {}, cells));

    if (state.expanded[entry.id]) {
      bodyRows.push(el('tr', { class: 'detail-row' }, [
        el('td', { colspan: supportsCode ? '5' : '4' }, usageDetail(config, entryLineups, playersById)),
      ]));
    }
  }

  const headCells = [
    el('th', { text: 'EntryID' }), el('th', { text: 'Name' }), el('th', { class: 'num', text: 'Players' }),
  ];
  if (supportsCode) headCells.push(el('th', { text: 'Login code' }));
  headCells.push(el('th', { text: '' }));

  main.appendChild(el('table', { class: 'table stack' }, [
    el('thead', {}, el('tr', {}, headCells)),
    el('tbody', {}, bodyRows),
  ]));
}

function usageDetail(config, entryLineups, playersById) {
  const byWeek = config.weeks.map((week) => {
    const lineup = entryLineups.find((l) => l.week === week.id);
    const names = lineup
      ? Object.values(lineup.slots).filter(Boolean).map((pid) => (playersById[pid] || { name: pid }).name)
      : [];
    return el('div', { class: 'week-usage' }, [
      el('span', { class: 'field-label', text: week.name }),
      names.length
        ? el('div', { class: 'chips' }, names.map((n) => el('span', { class: 'chip', text: n })))
        : el('span', { class: 'muted', text: '–' }),
    ]);
  });
  return el('div', { class: 'usage-grid' }, byWeek);
}
