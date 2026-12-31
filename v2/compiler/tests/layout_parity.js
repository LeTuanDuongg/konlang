'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const fixtureDir = path.join(__dirname, 'fixtures', 'layout');
const scratch = path.resolve(__dirname, '../../../target');
const probe = String.raw`
#include <stdio.h>
#include "descriptors.h"

#define PRINT_FIELD(type, c_type, name, offset)                           \
    printf("%s\"" #name "\": %zu", field_separator, offsetof(struct type, name)); \
    field_separator = ", ";

#define PRINT_LAYOUT(type, attributes, size, align, fields)               \
    do {                                                                 \
        const char *field_separator = "";                                \
        printf("%s\n  \"" #type "\": {\"size\": %zu, \"align\": %zu, \"fields\": {", \
               layout_separator, sizeof(struct type), _Alignof(struct type)); \
        fields(PRINT_FIELD, type)                                        \
        printf("}}");                                                    \
        layout_separator = ",";                                          \
    } while (0);

int main(void) {
    const char *layout_separator = "";
    printf("{");
    DESCRIPTOR_LAYOUTS(PRINT_LAYOUT)
    puts("\n}");
    return 0;
}
`;

function run(label, program, args, input) {
    const result = spawnSync(program, args, {
        input, encoding: 'utf8', timeout: 30_000, windowsHide: true,
    });
    if (result.error) throw new Error(label + ': ' + result.error.message);
    if (result.status !== 0) {
        const outcome = result.signal || 'exit ' + result.status;
        throw new Error(label + ' failed (' + outcome + ')\n' + result.stderr.trim());
    }
    return result.stdout;
}

function compare(expected, actual, location, diff) {
    if (typeof expected === 'object' && actual !== null &&
        typeof actual === 'object' && !Array.isArray(actual)) {
        const prefix = location ? location + '.' : '';
        for (const [key, value] of Object.entries(expected)) {
            if (Object.hasOwn(actual, key)) {
                compare(value, actual[key], prefix + key, diff);
            } else {
                diff.push(prefix + key + ': missing from Kon layout');
            }
        }
        for (const key of Object.keys(actual)) {
            if (!Object.hasOwn(expected, key)) {
                diff.push(prefix + key + ': unexpected in Kon layout');
            }
        }
    } else if (expected !== actual) {
        diff.push((location || '<root>') + ': Clang ' + JSON.stringify(expected) +
            ', Kon ' + JSON.stringify(actual));
    }
}

function main(args) {
    if (args.length < 1 || args.length > 2) {
        throw new Error('usage: layout_parity.js <clang> [kon-layout.json]');
    }
    const [clangPath, konLayoutPath] = args;
    const clang = path.resolve(clangPath);
    const flags = ['-x', 'c', '-std=c11', '-Werror'];
    for (const target of ['x86_64-none-elf', 'aarch64-none-elf']) {
        run(target, clang, [
            ...flags, '--target=' + target, '-ffreestanding', '-fsyntax-only',
            path.join(fixtureDir, 'descriptors.h'),
        ]);
    }

    fs.mkdirSync(scratch, { recursive: true });
    const work = fs.mkdtempSync(path.join(scratch, 'layout-parity-'));
    const object = path.join(work, 'probe.o');
    const exe = path.join(work, process.platform === 'win32' ? 'probe.exe' : 'probe');
    let output;
    try {
        // Keep Clang's intermediate object in the harness scratch directory.
        run('host probe compilation', clang,
            [...flags, '-I', fixtureDir, '-c', '-', '-o', object], probe);
        run('host probe link', clang, [object, '-o', exe]);
        output = run('host probe execution', exe, []);
    } finally {
        fs.rmSync(exe, { force: true });
        fs.rmSync(object, { force: true });
        fs.rmdirSync(work);
    }

    process.stdout.write(output);
    if (konLayoutPath !== undefined) {
        const reference = JSON.parse(output);
        const actual = JSON.parse(fs.readFileSync(konLayoutPath, 'utf8'));
        const diff = [];
        compare(reference, actual, '', diff);
        if (diff.length) throw new Error('layout mismatch\n' + diff.join('\n'));
    }
}

try {
    main(process.argv.slice(2));
} catch (error) {
    console.error('layout_parity.js: ' + error.message);
    process.exitCode = 1;
}
