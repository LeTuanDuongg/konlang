// Sorts 5 million values in five patterns with this library and Rust's sort_unstable, and times both.
// Each Kon program checks its checksum against Rust's result.
// node patterns.js <kon> <rustc> <rust-linker> <out-dir>   (KON_CC must name Clang)
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs'), path = require('path');
const [, , kon, rustc, linker, out] = process.argv;
fs.mkdirSync(out, { recursive: true });
const here = __dirname;
const count = 5000000;

const patterns = {
  random: ['state as i64', 'state as i64'],
  sorted: ['i as i64', 'i as i64'],
  reversed: [`((${count} as u64) - i) as i64`, `(${count} - i) as i64`],
  fewUnique: ['(state % 16) as i64', '(state % 16) as i64'],
  organ: [`((i as i64) - ${count / 2}) * ((i as i64) - ${count / 2}) / 1000000`, `((i as i64) - ${count / 2}) * ((i as i64) - ${count / 2}) / 1000000`],
};

function time(exe, runs) {
  const t = [];
  for (let i = 0; i < runs; i++) {
    const s = process.hrtime.bigint();
    const r = spawnSync('cmd.exe', ['/d', '/c', 'start', '""', '/b', '/wait', '/affinity', '4', path.normalize(exe)], { windowsVerbatimArguments: true });
    if (r.status !== 0) return 'exit ' + r.status;
    t.push(Number(process.hrtime.bigint() - s) / 1e6);
  }
  return Math.round(Math.min(...t) - 21);
}

for (const name of Object.keys(patterns)) {
  const [konExpr, rustExpr] = patterns[name];
  const rs = path.join(out, name + '.rs'), rsExe = path.join(out, name + '_rust.exe');
  fs.writeFileSync(rs, `fn main() {
    let mut values: Vec<i64> = Vec::new();
    let mut state = 1u64;
    for i in 0..${count}u64 {
        state = (state * 1664525 + 1013904223) & 4294967295;
        values.push(${rustExpr});
    }
    values.sort_unstable();
    let mut checksum = 0i64;
    let mut i = 0;
    while i < ${count} { checksum += values[i]; i += 1000; }
    println!("{}", checksum);
}
`);
  const built = spawnSync(rustc, ['-C', 'opt-level=2', '-C', 'linker=' + linker, rs, '-o', rsExe], { encoding: 'utf8', cwd: out });
  if (built.status !== 0) { console.log(name, 'rust failed', built.stderr.slice(0, 300)); continue; }
  const expected = spawnSync(rsExe, [], { encoding: 'utf8' }).stdout.trim();
  const source = `check_${name}.kon`;
  fs.writeFileSync(path.join(here, source), `import "../sort.kon" as sorting

func main(): i32 {
    var values: List<i64> = list[]
    var state: u64 = 1
    var i: u64 = 0
    while i < ${count} {
        state = (state * 1664525 + 1013904223) & 4294967295
        values.add(${konExpr})
        i += 1
    }
    sorting.sortI64(edit values)
    if !sorting.isSorted(values) { return 2 }
    var checksum: i64 = 0
    i = 0
    while i < ${count} {
        checksum += values[i]
        i += 1000
    }
    if checksum != ${expected} { return 1 }
    return 0
}
`);
  const konExe = path.join(out, name + '_kon.exe');
  const k = spawnSync(kon, ['build', source, '-o', konExe, '--release'], { encoding: 'utf8', cwd: here });
  fs.unlinkSync(path.join(here, source));
  if (k.status !== 0) { console.log(name, 'kon failed', (k.stdout + k.stderr).replace(/\s+/g, ' ').slice(0, 200)); continue; }
  console.log(name.padEnd(10), 'kon', String(time(konExe, 5)).padStart(6), ' rust', String(time(rsExe, 5)).padStart(6));
}
