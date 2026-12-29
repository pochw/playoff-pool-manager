// Moves a running practice pool to its next step: open, locked, live, done.
//   node practice/next.js [port]
const res = await fetch(`http://localhost:${process.argv[2] || 8099}/practice/next`, { method: 'POST' })
  .catch(() => { console.error('The practice pool isn’t running. Start it with: npm run practice'); process.exit(1); });
if (!res.ok) { console.error(`The practice pool reported a problem: ${await res.text()}`); process.exit(1); }
const { round, phase } = await res.json();
console.log(`${round}: ${phase}. Refresh the page to see it.`);
