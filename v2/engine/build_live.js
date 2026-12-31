'use strict';

// node v2/engine/build_live.js [KON] [CLANG] [--console] : builds v2/engine/build_live.kon, which makes the live host,
// and runs it. For the callers that are still JavaScript; build_live.kon says what it makes.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const kon = path.resolve(root, process.argv.slice(2).find(a => !a.startsWith('--')) || 'target/v2-selfhost/kon-stage3.exe');
const out = path.join(root, 'target/konengine');
fs.mkdirSync(out, { recursive: true });
const tool = path.join(out, 'build_live.exe');
const run = (file, args) => {
    const r = spawnSync(file, args, { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) { console.error(`${path.basename(file)} failed${r.error ? `: ${r.error}` : ''}`); process.exit(1); }
};
run(kon, ['build', 'v2/engine/build_live.kon', '--kon-opt', '-o', tool]);
run(tool, process.argv.slice(2));
