'use strict';
// Where the fetched C and C++ sources of the absorption wave are (docs/v3/roadmap/ABSORPTION_WAVE.md 8.5), or null: the
// folder KON_ABSORB_SOURCES names, or target/absorb/src of this checkout, of a folder above it, or of the main checkout.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');

module.exports = function sources() {
    if (process.env.KON_ABSORB_SOURCES) return path.resolve(process.env.KON_ABSORB_SOURCES);
    const tops = [];
    for (let above = root; ; above = path.dirname(above)) {
        tops.push(above);
        if (path.dirname(above) === above) break;
    }
    // A worktree beside the main checkout.
    const git = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
    if (git.status === 0) tops.push(path.dirname(git.stdout.trim()));
    return tops.map(top => path.join(top, 'target/absorb/src')).find(folder => fs.existsSync(folder)) ?? null;
};
