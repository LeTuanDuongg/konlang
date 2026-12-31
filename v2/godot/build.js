// Builds a Kon program as a Godot extension and puts it in a Godot project.
// usage: node v2/godot/build.js <source.kon> <folder of project.godot>
// Needs kon (KON, or kon on PATH), its unpacked Clang (KON_CLANG, or found in %LOCALAPPDATA%\Kon\toolchain), and
// Godot 4.7 or newer (GODOT), which supplies the extension header. An installed NDK enables Android arm64.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const [source, project] = process.argv.slice(2);
if (!source || !project) {
  console.error('usage: node v2/godot/build.js <source.kon> <folder of project.godot>');
  process.exit(2);
}
const kon = process.env.KON || 'kon';
const godot = process.env.GODOT || 'godot';

function run(program, args, cwd, env) {
  const done = spawnSync(program, args, { encoding: 'utf8', cwd, env: { ...process.env, ...env }, timeout: 120000, windowsHide: true });
  if (done.status !== 0) {
    console.error(`${path.basename(program)} failed:\n${done.stdout || ''}${done.stderr || ''}${done.error || ''}`);
    process.exit(1);
  }
}

// The header comes from the Godot that will load the library, so the two always agree.
const header = path.resolve(__dirname, '../../target/godot');
fs.mkdirSync(header, { recursive: true });
run(godot, ['--headless', '--dump-gdextension-interface'], header);

// The most recently unpacked toolchain, since running kon unpacks its own first.
function findClang() {
  if (process.env.KON_CLANG) return process.env.KON_CLANG;
  run(kon, ['license']);
  const folder = path.join(process.env.LOCALAPPDATA, 'Kon/toolchain');
  const found = fs.readdirSync(folder).map(name => path.join(folder, name, 'bin/clang.exe')).filter(file => fs.existsSync(file));
  found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!found.length) { console.error('no Clang found; set KON_CLANG'); process.exit(1); }
  return found[0];
}
const clang = findClang();

function androidClang() {
  if (process.env.KON_GODOT_ANDROID === '0') return undefined;
  const fromNdk = root => path.resolve(root, 'toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe');
  const ndk = process.env.ANDROID_NDK_HOME || process.env.ANDROID_NDK_ROOT;
  const configured = process.env.NDK_CLANG || (ndk && fromNdk(ndk));
  if (configured) {
    if (!fs.existsSync(configured)) throw new Error(`Android Clang not found at ${configured}`);
    return path.resolve(configured);
  }
  const sdk = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA, 'Android/Sdk');
  const available = path.join(sdk, 'ndk');
  if (!fs.existsSync(available)) return undefined;
  return fs.readdirSync(available).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map(version => fromNdk(path.join(available, version))).find(file => fs.existsSync(file));
}

// Link Kon's ordinary main into the extension so it can start on a separate stack.
const wrapper = path.join(header, 'kon_cc.exe');
run(clang, ['-O1', path.resolve(__dirname, '../android/kon_cc.c'), '-o', wrapper]);
const object = path.join(header, 'kon_godot.o');
const bridge = path.join(__dirname, 'kon_godot.c');
const system = path.resolve(__dirname, '../lib/sys.c');
run(clang, ['-O2', '-c', bridge, `-I${header}`, '-o', object]);

const bin = path.join(path.resolve(project), 'bin');
fs.mkdirSync(bin, { recursive: true });
const name = path.basename(source, '.kon');
const cwd = path.dirname(path.resolve(source));
run(kon, ['build', path.resolve(source), '-o', path.join(bin, `${name}.dll`), '--release',
  '--link', object, system], cwd, { KON_CC: wrapper, KON_WRAP_CLANG: clang, KON_WRAP_TRIPLE: '', KON_WRAP_LINK: '-shared|-static' });

const libraries = [`windows.x86_64 = "res://bin/${name}.dll"`];
const ndk = androidClang();
if (ndk) {
  const triple = 'aarch64-unknown-linux-android28';
  const armBridge = path.join(header, 'kon_godot-arm64.o');
  const armStack = path.join(header, 'kon_fiber-arm64.o');
  run(ndk, [`--target=${triple}`, '-fPIC', '-O2', '-c', bridge, `-I${header}`, '-o', armBridge]);
  run(ndk, [`--target=${triple}`, '-fPIC', '-c', path.join(__dirname, 'kon_fiber_arm64.S'), '-o', armStack]);
  const output = path.join(bin, `lib${name}.android.arm64.so`);
  const exports = path.join(__dirname, 'exports.android.map');
  run(kon, ['build', path.resolve(source), '-o', output, '--release', '--target', 'android-aarch64',
    '--link', armBridge, armStack, system], cwd, {
    KON_CC: wrapper, KON_WRAP_CLANG: ndk, KON_WRAP_TRIPLE: triple,
    KON_WRAP_LINK: `-shared|-Wl,-z,defs|-Wl,--version-script=${exports}`,
  });
  const elf = fs.readFileSync(output);
  if (elf.subarray(0, 4).toString('hex') !== '7f454c46' || elf[4] !== 2 || elf[5] !== 1 ||
      elf.readUInt16LE(16) !== 3 || elf.readUInt16LE(18) !== 183) throw new Error(`Expected an Android arm64 shared library at ${output}`);
  libraries.push(`android.arm64 = "res://bin/lib${name}.android.arm64.so"`);
  console.log(`${output}: ${elf.length} bytes (Android arm64 ELF)`);
}

fs.writeFileSync(path.join(path.resolve(project), `${name}.gdextension`), `[configuration]
entry_symbol = "kon_godot_init"
compatibility_minimum = "4.7"

[libraries]
${libraries.join('\n')}
`);
// Godot 4.7.2 crashes if the first import registers a class after editor startup.
// Seed its derived registry so it loads the extension before initializing the editor.
const registry = path.join(path.resolve(project), '.godot/extension_list.cfg');
fs.mkdirSync(path.dirname(registry), { recursive: true });
const extensions = fs.existsSync(registry) ? fs.readFileSync(registry, 'utf8').split(/\r?\n/).filter(Boolean) : [];
const resource = `res://${name}.gdextension`;
if (!extensions.includes(resource)) {
  extensions.push(resource);
  const pending = registry + '.' + process.pid;
  fs.writeFileSync(pending, extensions.join('\n') + '\n');
  fs.renameSync(pending, registry);
}
console.log(`${path.join(bin, name + '.dll')}: ${fs.statSync(path.join(bin, name + '.dll')).size} bytes`);
