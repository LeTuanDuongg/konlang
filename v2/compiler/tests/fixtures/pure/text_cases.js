'use strict';
// A Kon program that prints what the text runtime says about every Unicode grapheme test case and about random
// bytes, valid UTF-8 or not: the C and the Kon runtime must print the same.
const cases = require('../../../../unicode/generated/grapheme-cases.json').cases;

function utf8(scalars) { return [...Buffer.from(String.fromCodePoint(...scalars), 'utf8')]; }

module.exports = function textCases() {
    const inputs = cases.map(c => utf8(c.scalars));
    let state = 7060;
    const next = () => { state = (state * 1103515245 + 12345) % 2147483648; return state; };
    const pool = [0x41, 0x0d, 0x0a, 0xc3, 0xa0, 0xe0, 0xa4, 0x95, 0xf0, 0x9f, 0x87, 0xbb, 0x80, 0xff, 0xed, 0xa0, 0xc0, 0x00];
    for (let i = 0; i < 400; i++) {
        const bytes = [];
        const length = next() % 12;
        for (let k = 0; k < length; k++) bytes.push(next() % 3 === 0 ? next() % 256 : pool[next() % pool.length]);
        inputs.push(bytes);
    }
    // ASCII, which is checked eight bytes at a time, with one other byte at every place.
    for (let i = 0; i < 28; i++) {
        const bytes = Array.from({ length: 28 }, (_, k) => 97 + k % 26);
        bytes[i] = [0x80, 0xc3, 0xff, 0x7f][i % 4];
        inputs.push(bytes, bytes.slice(0, i + 1), bytes.map(byte => byte === 0xc3 ? 0x41 : byte));
    }
    let out = 'extern "C" func kon_v2_text_measure(bytes: *u8, length: u64, out: *u8): i32\n' +
        'extern "C" func kon_v2_text_location(bytes: *u8, length: u64, offset: u64, out: *u8): i32\n' +
        'extern "C" func kon_v2_text_byte_offset(bytes: *u8, length: u64, line: u64, character: u64, out: *u8): i32\n' +
        'extern "C" func kon_v2_text_validate(bytes: *u8, length: u64): i32\n' +
        'func word(room: view List<u8>, at: u64): u64 {\n    var v: u64 = 0\n' +
        '    for i in 0..(8 as u64) { v = v | (room[at + i] as u64) << (i * 8) }\n    return v\n}\n' +
        'func show(bytes: view List<u8>) {\n    var room: List<u8> = List<u8>.filled(32, 9)\n    var status: i32 = 0\n' +
        '    unsafe { status = kon_v2_text_measure(bytes.data(), bytes.length, room.data()) }\n' +
        '    print(status as i64 * 1000000 + word(view room, 8) as i64 * 1000 + word(view room, 16) as i64)\n' +
        '    print(word(view room, 24))\n' +
        '    unsafe { status = kon_v2_text_validate(bytes.data(), bytes.length) }\n    print(status)\n' +
        '    for at in 0..(bytes.length + 2) {\n' +
        '        unsafe { status = kon_v2_text_location(bytes.data(), bytes.length, at, room.data()) }\n' +
        '        if status == 0 { print(word(view room, 0) * 10000 + word(view room, 8) * 100 + word(view room, 16)) } else { print(status) }\n' +
        '    }\n' +
        '    for line in 0..(3 as u64) {\n        for character in 0..(4 as u64) {\n' +
        '            unsafe { status = kon_v2_text_byte_offset(bytes.data(), bytes.length, line, character, room.data()) }\n' +
        '            if status == 0 { print(word(view room, 0)) } else { print(status) }\n        }\n    }\n}\n' +
        '';
    // Fifty cases to a function, so no function grows large.
    const parts = Math.ceil(inputs.length / 50);
    for (let p = 0; p < parts; p++) {
        out += `func part${p}() {\n`;
        inputs.slice(p * 50, p * 50 + 50).forEach((bytes, i) => {
            out += `    let b${i}: List<u8> = list[${bytes.join(', ')}]\n    show(view b${i})\n`;
        });
        out += '}\n';
    }
    out += 'func main(): i32 {\n';
    for (let p = 0; p < parts; p++) out += `    part${p}()\n`;
    return out + '    return 0\n}\n';
};
