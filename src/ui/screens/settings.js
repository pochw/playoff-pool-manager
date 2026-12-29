// Settings screen: pool name, backup (export/import JSON), and reset.
// An export has everything but login codes, so it can move a pool to another server.

import { el, download } from '../dom.js';
import { NFL_TEAMS } from '../../core/config.js';

export async function renderSettings(main, ctx) {
  const [config, live] = await Promise.all([ctx.repo.getConfig(), ctx.repo.getLiveConfig()]);

  main.appendChild(el('h1', { text: 'Settings' }));

  // Pool name
  const nameInput = el('input', { class: 'input', value: config.poolName || '' });
  const nameForm = el('form', { class: 'row' }, [
    labeled('Pool name', nameInput),
    el('button', { class: 'btn primary', type: 'submit', text: 'Save' }),
  ]);
  nameForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    config.poolName = nameInput.value.trim();
    await ctx.repo.saveConfig(config);
    location.reload(); // the server writes the name into the page
  });
  main.appendChild(nameForm);

  // Roster summary (read-only for now; it's config-driven data)
  main.appendChild(el('h2', { text: 'Roster' }));
  main.appendChild(el('p', { class: 'muted',
    text: config.rosterSlots.map((s) => s.label).join(', ') }));

  // Per-week deadlines. Once a deadline passes, that week's lineups auto-lock.
  main.appendChild(el('h2', { text: 'Deadlines' }));
  main.appendChild(el('p', { class: 'muted', text: 'Set to ~1 hour before each week’s first kickoff. Lineups lock automatically once the time passes.' }));
  const deadlineRows = config.weeks.map((w) => {
    const input = el('input', {
      class: 'input', type: 'datetime-local', 'aria-label': `Deadline for ${w.name}`, value: isoToLocalInput(w.deadline),
      onChange: async (e) => {
        w.deadline = e.target.value ? new Date(e.target.value).toISOString() : null;
        await ctx.repo.saveConfig(config);
      },
    });
    return el('tr', {}, [el('td', { class: 'lead', text: w.name }), el('td', {}, input)]);
  });
  main.appendChild(el('table', { class: 'table stack' }, [el('tbody', {}, deadlineRows)]));
  if (config.weeks.some((w) => !w.deadline)) {
    main.appendChild(el('div', { class: 'banner warn' }, el('span', { text: 'A week with no deadline never locks: participants could change picks after kickoff. Set each one before that round starts.' })));
  }

  // Playoff teams — used to scope the Sleeper player import.
  main.appendChild(el('h2', { text: 'Playoff teams' }));
  main.appendChild(el('p', { class: 'muted', text: 'Select the teams in the playoffs. The "Import from Sleeper" button on the Players tab pulls only these teams’ rosters.' }));
  const selected = new Set((config.playoffTeams || []).map((t) => t.toUpperCase()));
  const chips = NFL_TEAMS.map((team) => {
    const chip = el('button', {
      type: 'button',
      class: 'team-chip' + (selected.has(team) ? ' on' : ''),
      text: team, 'aria-pressed': String(selected.has(team)),
      onClick: async () => {
        if (selected.has(team)) selected.delete(team); else selected.add(team);
        chip.className = 'team-chip' + (selected.has(team) ? ' on' : '');
        chip.setAttribute('aria-pressed', String(selected.has(team)));
        config.playoffTeams = [...selected];
        await ctx.repo.saveConfig(config);
      },
    });
    return chip;
  });
  main.appendChild(el('div', { class: 'team-grid' }, chips));

  // Teams playing each week — hides bye teams (Wild Card) and eliminated
  // teams (later rounds) from participants' pickers, and the server rejects
  // their players. None selected = the server works it out from the schedule.
  main.appendChild(el('h2', { text: 'Teams playing each week' }));
  main.appendChild(el('p', { class: 'muted', text: 'Leave a week empty and it fills in from Sleeper’s schedule and results. Select teams only to overrule that; your selection stays until you clear it.' }));
  const pool = (config.playoffTeams || []).map((t) => t.toUpperCase()).sort();
  if (!pool.length) {
    main.appendChild(el('p', { class: 'muted', text: 'Select the playoff teams above first.' }));
  } else {
    const weekRows = config.weeks.map((w) => {
      const on = new Set((w.teams || []).map((t) => t.toUpperCase()));
      const count = el('span', { class: 'muted' });
      const showCount = () => { const auto = live.weeks.find((x) => x.id === w.id)?.teams || [];
        count.textContent = on.size ? `${on.size} teams, set by you` : `Automatic: ${auto.length ? auto.join(', ') : 'all teams'}`; };
      showCount();
      const chips = pool.map((team) => {
        const chip = el('button', {
          type: 'button', class: 'team-chip' + (on.has(team) ? ' on' : ''), text: team, 'aria-pressed': String(on.has(team)),
          onClick: async () => {
            if (on.has(team)) on.delete(team); else on.add(team);
            chip.className = 'team-chip' + (on.has(team) ? ' on' : '');
            chip.setAttribute('aria-pressed', String(on.has(team)));
            w.teams = [...on];
            showCount();
            await ctx.repo.saveConfig(config);
          },
        });
        return chip;
      });
      return el('tr', {}, [el('td', { class: 'lead' }, [el('div', { text: w.name }), count]), el('td', {}, el('div', { class: 'team-grid' }, chips))]);
    });
    main.appendChild(el('table', { class: 'table stack' }, [el('tbody', {}, weekRows)]));
  }

  // Backup
  main.appendChild(el('h2', { text: 'Backup' }));
  main.appendChild(el('p', { text: 'JSON leaves out login codes. Matching entry IDs keep their current codes. Set missing codes on the Entries tab. Full recovery requires a database backup.' }));
  main.appendChild(el('div', { class: 'row' }, [
    el('button', {
      class: 'btn', text: 'Export JSON',
      onClick: async () => {
        const snap = await ctx.repo.exportAll();
        download(`playoff-pool-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(snap, null, 2));
      },
    }),
    (() => {
      const file = el('input', { type: 'file', accept: 'application/json', style: 'display:none' });
      file.addEventListener('change', async () => {
        const f = file.files[0];
        if (!f) return;
        file.value = ''; // so the same file can be chosen again
        try {
          const snap = JSON.parse(await f.text());
          const count = (list) => list?.length || 0;
          if (!confirm(`Replace everything in the pool with this file? It has ${count(snap?.entries)} entries, ${count(snap?.players)} players and ${count(snap?.lineups)} lineups.`)) return;
          await ctx.repo.importAll(snap);
          alert('Imported. Check the Entries tab for missing login codes.');
          ctx.rerender();
        } catch (err) {
          alert('Import failed: ' + err.message);
        }
      });
      const btn = el('button', { class: 'btn', text: 'Import JSON', onClick: () => file.click() });
      return el('span', {}, [btn, file]);
    })(),
  ]));

  // Danger zone
  main.appendChild(el('h2', { text: 'Reset the pool' }));
  main.appendChild(el('button', {
    class: 'btn danger', text: 'Reset all data',
    onClick: async () => {
      if (!confirm('Erase all entries, lineups, players and scores?')) return;
      await ctx.repo.importAll({ entries: [], players: [], lineups: [], scores: {} });
      ctx.rerender();
    },
  }));
}

function labeled(label, node) {
  return el('label', { class: 'field' }, [el('span', { class: 'field-label', text: label }), node]);
}

// Convert stored ISO (UTC) <-> the local value a datetime-local input expects.
function isoToLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
