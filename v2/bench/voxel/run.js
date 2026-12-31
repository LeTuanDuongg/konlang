// Builds voxel.kon, voxel.rs and voxel.c, checks that they agree, and times each with the same world.
// usage: KON=<kon.exe> CLANG=<clang> RUSTC=<rustc> node v2/bench/voxel/run.js [runs]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const runs = Number(process.argv[2] || 7);
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-voxel-'));
const source = name => path.join(__dirname, name);

function build(program, args) {
  const done = spawnSync(program, args, { encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`${program} failed:\n${done.stdout}${done.stderr}`);
}

const programs = [
  ['C (clang -O2)', path.join(out, 'c.exe'), () => build(process.env.CLANG, ['-O2', source('voxel.c'), '-o', path.join(out, 'c.exe')])],
  ['Rust (-O)', path.join(out, 'rust.exe'), () => build(process.env.RUSTC, ['-C', 'opt-level=3', '--edition=2021', source('voxel.rs'), '-o', path.join(out, 'rust.exe')])],
  ['Kon (--release)', path.join(out, 'kon.exe'), () => build(process.env.KON, ['build', source('voxel.kon'), '-o', path.join(out, 'kon.exe'), '--release'])],
];

let expected = null;
const results = [];
for (const [name, exe, make] of programs) {
  make();
  const times = [];
  let printed = '';
  for (let i = 0; i < runs; i++) {
    const start = process.hrtime.bigint();
    const done = spawnSync(exe, [], { encoding: 'utf8' });
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
    if (done.status !== 0) throw new Error(`${name} exited with ${done.status}: ${done.stderr}`);
    printed = done.stdout.trim().split(/\r?\n/).join(' ');
  }
  if (expected === null) expected = printed;
  if (printed !== expected) throw new Error(`${name} printed ${printed}, others printed ${expected}`);
  times.sort((a, b) => a - b);
  results.push({ name, best: times[0], median: times[Math.floor(times.length / 2)], size: fs.statSync(exe).size });
}
console.log(`same result from all three: ${expected}`);
const base = results[0].median;
for (const r of results) {
  console.log(`${r.name.padEnd(18)} median ${r.median.toFixed(0).padStart(6)} ms   best ${r.best.toFixed(0).padStart(6)} ms   ${(r.median / base).toFixed(2)}x C   ${(r.size / 1024).toFixed(0)} KB`);
}
fs.rmSync(out, { recursive: true, force: true });
