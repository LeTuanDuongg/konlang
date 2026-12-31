#!/usr/bin/env node
"use strict";

// Generate installed data, never execute or certify source examples.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = __dirname;
const conformance = path.resolve(root, "../conformance");
const required = ["code", "title", "summary", "why", "category", "since"];
const hash = value => crypto.createHash("sha256").update(value).digest("hex");

function requireText(value, label) {
    if (typeof value !== "string" || !value.trim() || /[\x00-\x1f\x7f]/.test(value)) {
        throw new Error(`${label}: expected nonempty single-line text without control bytes`);
    }
    return value;
}

function bundle(catalog) {
    if (catalog.schema_version !== 1 || catalog.spec_revision !== "1.4" || catalog.locale !== "en") {
        throw new Error("unsupported source catalog version or locale");
    }
    if (!Array.isArray(catalog.entries) || !catalog.entries.length || catalog.pending_codes?.length !== 0) {
        throw new Error("catalog entries missing or pending namespaces remain");
    }
    const seen = new Set();
    const inputs = {};
    const entries = catalog.entries.map(entry => {
        for (const key of required) requireText(entry[key], `${entry.code}.${key}`);
        if (!/^K2-[A-Z0-9]+-[0-9]{3}$/.test(entry.code) || seen.has(entry.code)) {
            throw new Error(`invalid or duplicate code: ${entry.code}`);
        }
        seen.add(entry.code);
        if (!Array.isArray(entry.fixes) || !entry.fixes.length) throw new Error(`${entry.code}: missing fixes`);
        const output = {schema_version: 1};
        for (const key of required) output[key] = entry[key];
        for (const key of ["invalid_examples", "valid_examples"]) {
            if (!Array.isArray(entry[key])) throw new Error(`${entry.code}: missing ${key}`);
            // An entry without an example says why.
            if (!entry[key].length) requireText(entry.example_note, `${entry.code}.example_note`);
            output[key] = entry[key].map(example => {
                if (typeof example.file !== "string" ||
                    !/^\.\.\/conformance\/(fixtures\/(?:match-reach\/)?[A-Z0-9-]+[a-z0-9-]*\.kon|scenarios\/[A-Z0-9-]+[a-z0-9-]*\.json)$/.test(example.file) &&
                    !/^\.\/examples\/[A-Z0-9]+-[0-9]{3}-(?:in)?valid\.kon$/.test(example.file)) {
                    throw new Error(`${entry.code}: invalid example path`);
                }
                const absolute = fs.realpathSync(path.resolve(root, example.file));
                const own = example.file.startsWith("./examples/");
                const relative = path.relative(fs.realpathSync(own ? root : conformance), absolute);
                if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
                    throw new Error(`${entry.code}: example escapes its directory`);
                }
                const bytes = fs.readFileSync(absolute);
                const source = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
                if (source.includes("\x1b")) throw new Error(`${entry.code}: terminal escape in example`);
                const scenario = absolute.endsWith(".json");
                const outputExample = {
                    name: path.basename(absolute),
                    kind: scenario ? "tool-scenario" : "source",
                    phase: example.phase || (entry.category === "syntax" ? "parse" : "check"),
                    language: scenario ? "json" : "kon",
                    source,
                    status: "authored-not-executed"
                };
                if (scenario) {
                    const data = JSON.parse(source);
                    if (!data.expected || data.phase !== "format") {
                        throw new Error(`${entry.code}: invalid tool scenario`);
                    }
                    outputExample.phase = data.phase;
                }
                inputs[`${own ? "diagnostics" : "conformance"}/${relative.split(path.sep).join("/")}`] = hash(bytes);
                // The kon.toml beside the example, for a rule that a project turns on.
                if (example.project) {
                    if (example.project !== example.file.replace(/\.kon$/, ".toml") || !own) throw new Error(`${entry.code}: invalid example project`);
                    const project = fs.readFileSync(path.resolve(root, example.project));
                    outputExample.project = new TextDecoder("utf-8", {fatal: true}).decode(project);
                    if (outputExample.project.includes("\x1b")) throw new Error(`${entry.code}: terminal escape in example`);
                    inputs[`diagnostics/examples/${path.basename(example.project)}`] = hash(project);
                }
                return outputExample;
            });
        }
        output.fixes = entry.fixes.map((fix, i) => requireText(fix, `${entry.code}.fixes[${i}]`));
        if (entry.classification_note) output.classification_note = requireText(entry.classification_note, entry.code);
        if (entry.example_note) output.example_note = requireText(entry.example_note, entry.code);
        if (entry.check) output.check = entry.check.map(flag => requireText(flag, entry.code));
        output.status = "examples-authored-not-executed";
        return output;
    });
    entries.sort((a, b) => a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
    return {entries, inputs};
}

function explanation(entry) {
    let result = `${entry.code} — ${entry.title}\nMeaning: ${entry.summary}\nWhy: ${entry.why}\n`;
    if (entry.classification_note) result += `Classification: ${entry.classification_note}\n`;
    if (entry.example_note) result += `Example: ${entry.example_note}\n`;
    if (entry.check) result += `Checked with: kon check FILE ${entry.check.join(" ")}\n`;
    for (const [key, label] of [["invalid_examples", "INVALID"], ["valid_examples", "VALID"]]) {
        for (const example of entry[key]) {
            result += `${label} (${example.kind}, ${example.phase}; authored, not executed):\n${example.source}\n`;
            if (example.project) result += `with this kon.toml beside it:\n${example.project}\n`;
        }
    }
    result += "Fixes:\n" + entry.fixes.map(fix => `- ${fix}\n`).join("");
    return result;
}

function konString(value) {
    // Braces are v2 interpolation syntax even inside a JSON payload.
    return JSON.stringify(value).replaceAll("{", "{{").replaceAll("}", "}}");
}

function konModule(entries) {
    let source = "// Generated by diagnostics/generate.js. Do not edit.\n";
    source += "// Canonical v2 data module; no installed CLI or compilation is claimed.\n\n";
    source += `pub func allJson(): str from static {\n    return ${konString(JSON.stringify(entries))}\n}\n\n`;
    source += `pub func codesText(): str from static {\n    return ${konString(entries.map(entry => entry.code).join("\n") + "\n")}\n}\n\n`;
    source += 'func same(code: view str, expected: str): bool {\n    if code.byteLength != expected.byteLength { return false }\n    for index in 0..expected.byteLength {\n        if code.byte(index) != expected.byte(index) { return false }\n    }\n    return true\n}\n\n';
    for (const [name, render] of [["entryJson", JSON.stringify], ["entryText", explanation]]) {
        source += `pub func ${name}(code: view str): str from static {\n`;
        for (const entry of entries) {
            source += `    if same(code, ${konString(entry.code)}) {\n        return ${konString(render(entry))}\n    }\n`;
        }
        source += '    return ""\n}\n\n';
    }
    return source;
}

function main() {
    if (process.argv.length !== 2) throw new Error("usage: node v2/diagnostics/generate.js");
    const input = fs.readFileSync(path.join(root, "catalog.json"));
    const {entries, inputs} = bundle(JSON.parse(input.toString("utf8")));
    const json = JSON.stringify(entries, null, 2) + "\n";
    const kon = konModule(entries);
    const destination = path.join(root, "generated");
    fs.mkdirSync(destination, {recursive: true});
    fs.writeFileSync(path.join(destination, "catalog.json"), json);
    fs.writeFileSync(path.join(destination, "catalog.kon"), kon);
    fs.writeFileSync(path.join(destination, "manifest.json"), JSON.stringify({
        schema_version: 1,
        spec_revision: "1.4",
        status: "generated-data-not-cli-or-conformance-evidence",
        source_sha256: hash(input),
        generator_sha256: hash(fs.readFileSync(__filename)),
        entries: entries.length,
        inputs: Object.fromEntries(Object.entries(inputs).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)),
        outputs: {"catalog.json": hash(json), "catalog.kon": hash(kon)},
        execution: "examples-not-run"
    }, null, 2) + "\n");
    console.log(`Generated ${entries.length} offline entries from ${Object.keys(inputs).length} examples; no examples executed.`);
}

module.exports = {bundle, explanation, konString, konModule};
if (require.main === module) {
    try { main(); }
    catch (error) { console.error(`diagnostic generation: ${error.message}`); process.exitCode = 1; }
}
