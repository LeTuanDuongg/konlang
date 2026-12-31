'use strict';
// The code and the data of an image by section, without the one that names its debug file.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

module.exports = bytes => {
    const head = bytes.readUInt32LE(0x3c);
    const first = head + 24 + bytes.readUInt16LE(head + 20);
    const all = Array.from({ length: bytes.readUInt16LE(head + 6) }, (_, i) => first + i * 40);
    const parts = all.map(at => [bytes.toString('latin1', at, at + 8).replace(/\0+$/, ''), bytes.subarray(bytes.readUInt32LE(at + 20), bytes.readUInt32LE(at + 20) + bytes.readUInt32LE(at + 16))]);
    assert.ok(parts.some(([name, part]) => name === '.text' && part.length > 1000));
    return parts.filter(([, part]) => !part.includes('RSDS')).map(([name, part]) => [name, crypto.createHash('sha256').update(part).digest('hex')]);
};
