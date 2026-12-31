"use strict";

// Authored checks only; execute when the owner resumes test execution.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {bundle, konString, konModule} = require("../../diagnostics/generate.js");
const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, "../../diagnostics/catalog.json"), "utf8"));
const {entries} = bundle(catalog);
assert.ok(entries.length >= 82);
assert.deepEqual(entries.map(entry => entry.code), entries.map(entry => entry.code).sort());
assert.ok(entries.every(entry => entry.example_note || entry.invalid_examples.length && entry.valid_examples.length));
assert.ok(entries.every(entry => !JSON.stringify(entry).includes("../conformance/")));
assert.equal(konString('{"value":"}"}'), '"{{\\"value\\":\\"}}\\"}}"');
assert.match(konModule([]), /return ""/);
const duplicate = structuredClone(catalog);
duplicate.entries.push(duplicate.entries[0]);
assert.throws(() => bundle(duplicate), /duplicate/);
const traversal = structuredClone(catalog);
traversal.entries[0].invalid_examples[0].file = "../../docs/KON_V2_SPEC.md";
assert.throws(() => bundle(traversal), /invalid example path/);
const missing = structuredClone(catalog);
missing.entries[0].valid_examples = [];
assert.throws(() => bundle(missing), /example_note/);
