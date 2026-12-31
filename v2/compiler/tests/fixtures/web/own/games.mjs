// node games.mjs RUNTIME.js GAME.wasm
// 240 steps of a game with the keys below, then GAME.wasm.said: what `kon play --headless` writes into telemetry.json with
// --inputs 60*moveX=1;30*buttons=1,moveX=0.5;80*moveX=-1,moveY=1;70*moveY=-1
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [runtime, file] = process.argv.slice(2);
const { KonHost } = await import(pathToFileURL(path.resolve(runtime)).href);
const said = [];
try {
    const host = await new KonHost({ print: text => said.push(text) }).load(fs.readFileSync(file));
    host.start();
    for (let i = 0; i < 240; i++) {
        host.input = i < 60 ? { moveX: 1 } : i < 90 ? { buttons: 1, moveX: 0.5 } : i < 170 ? { moveX: -1, moveY: 1 } : { moveY: -1 };
        host.step(i === 239);
    }
    host.render();
    let hash = 14695981039346656037n;
    const { pixels, width, height } = host.frame;
    for (let i = 0; i < pixels.length; i++) if (i % 4 < 3) hash = BigInt.asUintN(64, (hash ^ BigInt(pixels[i])) * 1099511628211n);
    said.push(`"stateHash":${BigInt.asUintN(64, host.state)},`, `"events":${JSON.stringify(host.events)},`, `"numbers":${JSON.stringify([...host.numbers])},`,
        `"width":${width},"height":${height},`, `"pixelHash":${hash}}`);
    host.stop();
    said.push(`"liveBlocksAfterClose":${host.exports.kon_web_live_blocks()}}`);
} catch (error) { said.push(`= stopped ${error.message}`); }
fs.writeFileSync(file + '.said', said.join('\n') + '\n');
