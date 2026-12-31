'use strict';

// node v2/engine/new_game.js NAME [--template starter3d] [--into FOLDER] [--play] [--test]
// node v2/engine/new_game.js --auto [--play]
// Makes a new live 3D Kon game from a template in v2/engine/templates (default starter3d) in v2/games/NAME (or
// FOLDER), builds the KonEngine live host if it is missing, and with --play starts it live:
// `target\konengine\KonLive.exe v2\games\NAME`. --auto picks the first free name live1, live2, ... (Kon Hub's
// NEW LIVE GAME button). The last game made is written to target/konengine/last.txt for the Hub's PLAY LAST.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const option = name => {
    const at = args.indexOf(name);
    if (at < 0) return null;
    const value = args[at + 1];
    args.splice(at, 2);
    return value;
};
const flag = name => {
    const at = args.indexOf(name);
    if (at < 0) return false;
    args.splice(at, 1);
    return true;
};
const template = option('--template') || 'starter3d';
const into = option('--into');
const play = flag('--play');
const auto = flag('--auto');
// Tests make games under target/ and leave the Hub's PLAY LAST alone.
const keepLast = !flag('--test');
const fail = message => { console.error(message); process.exit(1); };

let name = args[0];
if (auto) {
    for (let n = 1; ; ++n) if (!fs.existsSync(path.join(root, 'v2/games', `live${n}`))) { name = `live${n}`; break; }
}
if (!name || !/^[a-z][a-z0-9_]*$/.test(name)) fail('usage: node v2/engine/new_game.js NAME [--into FOLDER] [--play]  (NAME: lower case letters, digits, _)');
const from = path.join(root, 'v2/engine/templates', template);
if (!fs.existsSync(path.join(from, 'game.kon'))) fail(`no template ${template} in v2/engine/templates`);
const folder = path.resolve(root, into || path.join('v2/games', name));
if (fs.existsSync(folder)) fail(`${path.relative(root, folder)} is there already`);
if (path.relative(root, folder).startsWith('..')) fail('the game must be inside the repository (its build runs from the top)');

// Imports in the template are relative to it: "../../X.kon" names v2/engine, "../../../lib/X.kon" names v2/lib, "../../../gpu/X.kon" names v2/gpu.
const posix = p => p.split(path.sep).join('/');
const toEngine = posix(path.relative(folder, path.join(root, 'v2/engine'))) + '/';
const toLib = posix(path.relative(folder, path.join(root, 'v2/lib'))) + '/';
const toGpu = posix(path.relative(folder, path.join(root, 'v2/gpu'))) + '/';
fs.mkdirSync(folder, { recursive: true });
for (const file of fs.readdirSync(from)) {
    const source = path.join(from, file);
    // The card and the picture of the template in Kon Hub are not the new game's.
    if (!fs.statSync(source).isFile() || file.startsWith('hub')) continue;
    let text = fs.readFileSync(source, 'utf8');
    if (file.endsWith('.kon')) {
        text = text.replace(/"(\.\.\/\.\.\/\.\.\/(lib|gpu)\/|\.\.\/\.\.\/)/g, (whole, prefix, sub) => {
            if (sub === 'lib') return '"' + toLib;
            if (sub === 'gpu') return '"' + toGpu;
            return '"' + toEngine;
        });
        text = text.replaceAll(`target/konengine/${template}.save`, `target/konengine/${name}.save`);
    }
    text = text.replaceAll('GAME_NAME', name);
    fs.writeFileSync(path.join(folder, file), text);
}
const relative = posix(path.relative(root, folder));
console.log(`made ${relative} from the ${template} template`);

if (fs.existsSync(path.join(folder, 'kon.rtx'))) {
    const spvProbe = path.join(root, 'target/render_ng/rt_reflect_deep_comp.spv');
    if (!fs.existsSync(spvProbe)) {
        const compiler = path.join(root, 'target/v2-selfhost/kon-stage3.exe');
        if (fs.existsSync(compiler)) {
            const s1 = spawnSync(process.execPath, [path.join(__dirname, 'render_ng/build_shaders.js'), compiler], { cwd: root, stdio: 'inherit' });
            if (s1.status !== 0) fail('render_ng shaders could not be built');
            const s2 = spawnSync(process.execPath, [path.join(__dirname, 'render_ng/rt/build_rt_shaders.js'), compiler], { cwd: root, stdio: 'inherit' });
            if (s2.status !== 0) fail('render_ng rt shaders could not be built');
        }
    }
}

const host = path.join(root, 'target/konengine/KonLive.exe');
if (!fs.existsSync(host)) {
    const built = spawnSync(process.execPath, [path.join(__dirname, 'build_live.js')], { cwd: root, stdio: 'inherit' });
    if (built.status !== 0) fail('the live host could not be built');
}
fs.mkdirSync(path.join(root, 'target/konengine'), { recursive: true });
if (keepLast) fs.writeFileSync(path.join(root, 'target/konengine/last.txt'), relative);
const run = `target\\konengine\\KonLive.exe ${relative.replaceAll('/', '\\')}`;
if (play) {
    const child = spawn(host, [relative], { cwd: root, detached: true, stdio: 'ignore' });
    child.unref();
    console.log(`started live: ${run}`);
} else {
    console.log(`run it live: ${run}`);
}
console.log(`edit ${relative}/rules.kon while it runs and save: the change is swapped in, the game kept`);
