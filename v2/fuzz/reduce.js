// Minimizes one failing seed: drops generated statements one at a time while the failure category stays
// the same, then writes the smallest program to <work-dir>/reduced-<category>-<seed>.{kon,c}.
// node reduce.js <kon> <clang> <work-dir> <seed> [--prod3] [fuzz.js options]
'use strict';
const fs = require('fs'), path = require('path');
const { createChecker, parseArguments, probe } = require('./fuzz.js');

(async () => {
  const argv = process.argv.slice(2);
  const positional = argv.filter(a => !a.startsWith('--'));
  const seed = +positional[3];
  // parseArguments expects first-seed and count where reduce.js has the seed.
  const options = parseArguments([...positional.slice(0, 3), String(seed), '1', '1', ...argv.filter(a => a.startsWith('--'))]);
  fs.mkdirSync(options.work, { recursive: true });
  if (options.prod3) {
    const p = await probe(options);
    options.features = p.accepted;
    options.debugFlags = p.debugFlags;
  }
  const check = createChecker(options);
  const first = await check(seed, new Set(), 'r');
  if (first.category === 'pass') { console.log('seed', seed, 'passes; nothing to reduce'); return; }
  const target = first.category;
  const skip = new Set();
  let best = first;
  let changed = true;
  // Later statements first: dropping them rarely changes the names earlier ones use.
  while (changed) {
    changed = false;
    for (let id = first.program.statements; id >= 1; id--) {
      if (skip.has(id)) continue;
      skip.add(id);
      const r = await check(seed, skip, 'r');
      if (r.category === target) { best = r; changed = true; } else skip.delete(id);
    }
  }
  const base = path.join(options.work, `reduced-${target}-${seed}`);
  fs.writeFileSync(base + '.kon', best.program.kon);
  fs.writeFileSync(base + '.c', best.program.c);
  console.log(`${target} seed ${seed}: kept ${first.program.statements - skip.size} of ${first.program.statements} statements`);
  console.log('skip', JSON.stringify([...skip].sort((a, b) => a - b)));
  console.log(base + '.kon');
})();
