'use strict';
// z3 for a suite that validates one program in several builds: each text goes to z3 once, and a build that asks it again gets
// the same answer (fixtures/tv/z3_once.kon). z3's limits count its work and not its time, so asking again would give the same,
// only later. Nothing outlives the suite: the answers lie in its own folder.
//     const asked = require('./z3_once')(kon, env, work);   // env.KON_Z3 now names the stand-in
//     console.log(asked());
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

module.exports = (kon, env, work) => {
    const kept = path.join(work, 'answers');
    fs.mkdirSync(kept);
    const exe = path.join(work, 'z3-once.exe');
    const made = spawnSync(kon, ['build', path.join(__dirname, 'fixtures/tv/z3_once.kon'), '-o', exe, '--release'], { cwd: work, env, encoding: 'utf8', windowsHide: true });
    assert.equal(made.status, 0, `z3_once: ${made.stdout}${made.stderr}${made.error || ''}`);
    const real = env.KON_Z3;
    Object.assign(env, { KON_Z3: exe, KON_Z3_REAL: real, KON_Z3_KEPT: kept });
    // The stand-in has to be no other than z3: without it nothing would be proved, and nothing refuted.
    const says = (program, args) => spawnSync(program, args, { cwd: work, env, encoding: 'utf8', windowsHide: true }).stdout;
    assert.equal(says(exe, ['--version']), says(real, ['--version']));
    const probe = path.join(work, 'probe.smt2');
    fs.writeFileSync(probe, '(set-option :rlimit 1000000)\n(declare-const x (_ BitVec 8))\n(echo "Q0")\n(push)\n(assert (not (= (bvadd x x) (bvshl x #x01))))\n(check-sat)\n(pop)\n(echo "Q1")\n(push)\n(assert (= x #x07))\n(check-sat)\n(get-value (x))\n(pop)\n(get-info :rlimit)\n');
    const first = says(exe, ['-smt2', '-T:60', probe]);
    assert.equal(first, says(real, ['-smt2', '-T:60', probe]));
    assert.match(first.replace(/\r/g, '').trim(), /^Q0\nunsat\nQ1\nsat\n\(\(x #x07\)\)\n\(:rlimit \d+\)$/);
    assert.equal(says(exe, ['-smt2', '-T:60', probe]), first);
    assert.equal(fs.readdirSync(kept).length, 2, 'the second time it is not asked');
    for (const name of fs.readdirSync(kept)) fs.rmSync(path.join(kept, name));
    return () => {
        const names = fs.readdirSync(kept).filter(name => !name.startsWith('draft-'));
        const again = names.filter(name => name.startsWith('again-')).length;
        return `z3 read ${names.length - again} texts, and ${again} more were asked that it had answered`;
    };
};
