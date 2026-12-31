'use strict';
// spec: 26.48/snapshot-struct-plain-data-that-may-be
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../../..');
const kon = path.resolve(process.argv[2]);
const work = fs.mkdtempSync(path.join(root, 'target/h4-layout-'));
const file = path.join(work, 'state.kon');

function check(source, status, diagnostic) {
    fs.writeFileSync(file, source);
    const result = spawnSync(kon, ['check', file], {
        cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true
    });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    assert.equal(result.status, status, source + output);
    if (diagnostic) assert.match(output, diagnostic);
}

const source = type => `struct Handle implements Copy { address: *u8 }
struct Point implements Copy { x: f32 }
@snapshot
struct State {
    ticks: u64
    field: ${type}
}
func main(): i32 { return 0 }
`;
check(source('[Point;8]'), 0);
for (const type of ['String', 'Box<u64>', 'List<u8>', '[String;3]', '*u8', '[Handle;2]']) {
    check(source(type), 3, /K2-ATTR-003: .*state\.kon:6:5/);
}
check(source('u32').replace('@snapshot', '@snapshot(1)'), 3, /K2-ATTR-001: .*state\.kon:3:1/);
check('@snapshot\nfunc main(): i32 { return 0 }\n', 3, /K2-ATTR-001: .*state\.kon:1:1/);
console.log('H4 fixed layout: nested Copy array accepted, six unsafe fields and two malformed attributes pinned');
