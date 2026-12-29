// Players screen: manage the selectable player pool. Add one, bulk-import
// many, edit position/team, and delete (with a usage warning + undo).

import { el } from '../dom.js';
import { toast } from '../toast.js';
import { createPlayer, slugify } from '../../core/models.js';

const POS = ['QB', 'RB', 'WR', 'TE'];

export async function renderPlayers(main, ctx) {
  const [players, lineups] = await Promise.all([
    ctx.repo.listPlayers(),
    ctx.repo.listLineups(),
  ]);

  // Count how many lineups reference each player (for a usage column).
  const usage = {};
  for (const l of lineups) {
    for (const pid of Object.values(l.slots)) {
      if (pid) usage[pid] = (usage[pid] || 0) + 1;
    }
  }

  main.appendChild(el('h1', { text: 'Players' }));
  main.appendChild(el('p', { class: 'muted', text: 'The pool of selectable players. Editing name is disabled to keep lineup references stable. To rename, delete and re-add. Give each player a team: once the playoff teams are set, a player without one can’t be picked.' }));

  // Import from Sleeper (server mode only).
  if (typeof ctx.repo.importSleeperPlayers === 'function') {
    const status = el('span', { class: 'muted' });
    const btn = el('button', {
      class: 'btn', text: 'Import playoff-team players from Sleeper',
      onClick: async () => {
        btn.disabled = true; status.textContent = ' importing…';
        try {
          const r = await ctx.repo.importSleeperPlayers();
          toast(`Imported ${r.imported} players from ${r.teams.length} teams.`);
          ctx.rerender();
        } catch (e) {
          status.textContent = ' ' + e.message;
          btn.disabled = false;
        }
      },
    });
    main.appendChild(el('div', { class: 'row' }, [btn, status]));
  }

  // --- Add single ---
  const name = el('input', { placeholder: 'Player name', 'aria-label': 'Player name', class: 'input' });
  const pos = el('select', { class: 'input sm', 'aria-label': 'Position' }, POS.map((p) => el('option', { value: p, text: p })));
  const team = el('input', { placeholder: 'Team', 'aria-label': 'Team (optional)', class: 'input sm' });
  const addForm = el('form', { class: 'row' }, [
    name, pos, team,
    el('button', { class: 'btn primary', type: 'submit', text: 'Add player' }),
  ]);
  addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!name.value.trim()) return;
    await ctx.repo.upsertPlayer(createPlayer({ name: name.value, position: pos.value, team: team.value }));
    ctx.rerender();
  });
  main.appendChild(addForm);

  // --- Bulk import ---
  main.appendChild(el('h2', { text: 'Bulk import' }));
  main.appendChild(el('p', { class: 'muted', text: 'One player per line: "Name, POS, Team" (Team optional). Use commas or tabs, or paste straight from a sheet.' }));
  const ta = el('textarea', {
    class: 'input textarea', 'aria-label': 'Players to import',
    rows: '6',
    placeholder: 'Sample Passer, QB, KC\nSample Runner, RB, PHI\nSample Catcher, WR, CIN',
  });
  const importBtn = el('button', {
    class: 'btn', text: 'Import list',
    onClick: async () => {
      let result;
      try { result = await bulkImport(ctx.repo, ta.value); }
      catch (err) { return toast(`The import stopped early. ${err.message}`); } // keeps the pasted list
      const { added, skipped } = result;
      toast(`Imported ${added} player${added === 1 ? '' : 's'}${skipped ? `, skipped ${skipped}` : ''}.`);
      ctx.rerender();
    },
  });
  main.appendChild(el('div', {}, [ta, el('div', { class: 'row' }, [importBtn])]));

  // --- List ---
  main.appendChild(el('h2', { text: `Pool (${players.length})` }));
  if (!players.length) {
    main.appendChild(el('p', { class: 'muted', text: 'No players yet.' }));
    return;
  }

  const sorted = [...players].sort((a, b) =>
    a.position.localeCompare(b.position) || a.name.localeCompare(b.name));

  const rows = sorted.map((p) => {
    const posSel = el('select', { class: 'input sm', 'aria-label': `Position for ${p.name}` },
      POS.map((x) => el('option', { value: x, text: x, ...(x === p.position ? { selected: 'selected' } : {}) })));
    const teamIn = el('input', { class: 'input sm', 'aria-label': `Team for ${p.name}`, value: p.team || '' });
    const used = usage[p.id] || 0;
    return el('tr', {}, [
      el('td', { class: 'lead', text: p.name }),
      el('td', {}, posSel),
      el('td', {}, teamIn),
      el('td', { class: 'num', text: used ? `${used} used` : '–' }),
      el('td', { class: 'acts' }, [
        el('button', {
          class: 'btn sm', text: 'Save',
          onClick: async () => {
            await ctx.repo.upsertPlayer(createPlayer({ name: p.name, position: posSel.value, team: teamIn.value }));
            toast('Saved.');
          },
        }),
        el('button', {
          class: 'btn danger sm', text: 'Delete',
          onClick: async () => {
            if (used && !confirm(`${p.name} is used in ${used} lineup(s). Delete anyway? Those slots will show as unknown.`)) return;
            await ctx.repo.deletePlayer(p.id);
            toast(`Deleted ${p.name}`, {
              actionLabel: 'Undo',
              onAction: async () => { await ctx.repo.upsertPlayer(p); ctx.rerender(); },
            });
            ctx.rerender();
          },
        }),
      ]),
    ]);
  });

  main.appendChild(el('table', { class: 'table stack' }, [
    el('thead', {}, el('tr', {}, [
      el('th', { text: 'Name' }), el('th', { text: 'Pos' }), el('th', { text: 'Team' }),
      el('th', { class: 'num', text: 'Used' }), el('th', { text: '' }),
    ])),
    el('tbody', {}, rows),
  ]));
}

// Parse pasted text into players. Accepts comma- or tab-separated lines.
async function bulkImport(repo, text) {
  let added = 0, skipped = 0;
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const raw = line.trim();
    if (!raw) continue;
    const parts = raw.split(/[,\t]/).map((s) => s.trim());
    const name = parts[0];
    const position = (parts[1] || '').toUpperCase();
    const team = parts[2] || '';
    if (!name || !POS.includes(position) || !slugify(name)) { skipped++; continue; }
    await repo.upsertPlayer(createPlayer({ name, position, team }));
    added++;
  }
  return { added, skipped };
}
