// node run.mjs RUNTIME.js FILE.wasm...
// Runs each program as a page does, one after the other, and writes FILE.wasm.said: what it printed, then a line `= exit N`,
// `= trap WHY` or `= invalid WHY`, and `= live N` when it ended with blocks of memory still in use.
// With FILE.wasm.calls beside it the page calls its function `told_case` instead, once for each line with the numbers there,
// each time in a new instance, for a stop is the end of one; `= call N` stands before what each call said.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [runtime, ...files] = process.argv.slice(2);
const { KonHost } = await import(pathToFileURL(path.resolve(runtime)).href);
for (const file of files) {
    const said = [];
    if (fs.existsSync(file + '.calls')) {
        const bytes = fs.readFileSync(file);
        for (const [at, line] of fs.readFileSync(file + '.calls', 'utf8').trim().split('\n').entries()) {
            said.push(`= call ${at}\n`);
            const host = new KonHost({ print: text => said.push(text + '\n') });
            try {
                await host.load(bytes);
                host.exports.told_case(...line.trim().split(' ').map(BigInt));
                said.push('= exit 0\n');
            } catch (error) { said.push(`= trap ${error.message}\n`); }
        }
        fs.writeFileSync(file + '.said', said.join(''));
        continue;
    }
    const host = new KonHost({ print: text => said.push(text + '\n') });
    try {
        await host.load(fs.readFileSync(file));
        try {
            const code = host.start();
            said.push(`= exit ${code ?? 0}\n`);
            const live = host.exports.kon_web_live_blocks?.() ?? 0;
            if (live) said.push(`= live ${live}\n`);
        } catch (error) { said.push(`= trap ${error.message}\n`); }
    } catch (error) { said.push(`= invalid ${error.message}\n`); }
    fs.writeFileSync(file + '.said', said.join(''));
}
