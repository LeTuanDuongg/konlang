// Builds a Kon program for Android with the NDK: a command-line program, or an installable APK.
// usage: node v2/android/build.js exe source.kon output [--abi x86_64|arm64-v8a]
//        node v2/android/build.js apk source.kon output.apk --name "Lantern" --id dev.konlang.lantern [--controls pad,J=32,M=77]
// Needs target/v2-current built, the Android SDK and its NDK, and a JDK for signing.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '../..');
const compiler = path.resolve(process.env.KON || path.join(root, 'target/v2-current/kon.exe'));
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA, 'Android/Sdk');
function newest(folder) {
  const names = fs.readdirSync(folder).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return path.join(folder, names[names.length - 1]);
}
const ndk = process.env.ANDROID_NDK_HOME || newest(path.join(sdk, 'ndk'));
const tools = path.join(ndk, 'toolchains/llvm/prebuilt/windows-x86_64/bin');
const clang = path.join(tools, 'clang.exe');
const API = 28;
const ABIS = { 'x86_64': 'x86_64-unknown-linux-android', 'arm64-v8a': 'aarch64-unknown-linux-android' };

function run(program, args, env) {
  const batch = /\.bat$/i.test(program);
  const done = spawnSync(batch ? 'cmd.exe' : program, batch ? ['/c', program, ...args] : args, { encoding: 'utf8', env: { ...process.env, ...env } });
  if (done.status !== 0) throw new Error(`${path.basename(program)} ${args.slice(0, 4).join(' ')} failed:\n${done.stdout || ''}${done.stderr || ''}${done.error || ''}`);
  return done.stdout;
}

const built = path.join(root, 'target/android');

// A folder laid out like an unpacked kon.exe: bin/kon.exe with this ABI's runtime beside it, and the library in std/.
function toolchainFor(abi, controls, vulkan = false) {
  if (!Object.hasOwn(ABIS, abi)) throw new Error(`unsupported Android ABI: ${abi}`);
  const home = path.join(built, abi);
  const bin = path.join(home, 'bin');
  const std = path.join(home, 'std');
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(std, { recursive: true });
  fs.copyFileSync(compiler, path.join(bin, 'kon.exe'));
  fs.mkdirSync(path.join(bin, 'runtime'), { recursive: true });
  fs.mkdirSync(path.join(bin, 'unicode/generated'), { recursive: true });
  for (const name of ['io.c', 'text.c', 'text.h', 'alloc.c', 'memory.c', 'memory.h']) {
    fs.copyFileSync(path.join(root, 'v2/runtime', name), path.join(bin, 'runtime', name));
  }
  fs.copyFileSync(path.join(root, 'v2/unicode/generated/unicode_tables.h'),
    path.join(bin, 'unicode/generated/unicode_tables.h'));
  const triple = `${ABIS[abi]}${API}`;
  const objects = [];
  // The target-aware CLI compiles io/text/alloc; this archive supplies Android host bridges.
  const sources = ['v2/lib/sys.c', 'v2/lib/net.c', 'v2/android/kon_gfx_android.c'];
  for (const source of sources) {
    const object = path.join(home, path.basename(source, '.c') + '.o');
    run(clang, [`--target=${triple}`, '-O2', '-fPIC', '-c', path.join(root, source), '-o', object, `-I${path.join(ndk, 'sources/android/native_app_glue')}`, `-DKON_CONTROLS="${controls || ''}"`, ...(vulkan ? ['-DKON_VULKAN'] : []), '-w']);
    objects.push(object);
  }
  const glue = path.join(home, 'native_app_glue.o');
  run(clang, [`--target=${triple}`, '-O2', '-fPIC', '-c', path.join(ndk, 'sources/android/native_app_glue/android_native_app_glue.c'), '-o', glue, '-w']);
  const archive = path.join(bin, 'kon-runtime.a');
  fs.rmSync(archive, { force: true });
  run(path.join(tools, 'llvm-ar.exe'), ['rcs', archive, ...objects]);
  const lib = path.join(root, 'v2/lib');
  for (const name of fs.readdirSync(lib)) if (name.length > 4 && name.endsWith('.kon') && !name.endsWith('_test.kon')) fs.copyFileSync(path.join(lib, name), path.join(std, name));
  const wrapper = path.join(home, 'kon_cc.exe');
  const host = process.env.KON_HOST_CLANG || path.join(path.dirname(root), 'KonLang/.tools/llvm-mingw/llvm-mingw-20261020-ucrt-x86_64/bin/clang.exe');
  const hostClang = fs.existsSync(host) ? host : 'C:/kon/.tools/llvm-mingw/llvm-mingw-20261020-ucrt-x86_64/bin/clang.exe';
  run(hostClang, ['-O1', path.join(__dirname, 'kon_cc.c'), '-o', wrapper]);
  const target = abi === 'x86_64' ? 'android-x86_64' : 'android-aarch64';
  return { home, kon: path.join(bin, 'kon.exe'), wrapper, triple, target, glue, archive };
}

function compile(toolchain, source, output, extra, links, release) {
  const env = { KON_CC: toolchain.wrapper, KON_WRAP_CLANG: clang, KON_WRAP_TRIPLE: toolchain.triple, KON_WRAP_LINK: extra.join('|') };
  const args = ['build', source, '-o', output, '--target', toolchain.target];
  if (release) args.push('--release');
  args.push('--link', toolchain.archive, ...links);
  const done = spawnSync(toolchain.kon, args, { encoding: 'utf8', env: { ...process.env, ...env }, cwd: path.dirname(path.resolve(source)) });
  if (done.status !== 0) throw new Error(`kon build failed (${done.status}):\n${done.stdout}${done.stderr}`);
}

function option(args, name, fallback) {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : fallback;
}
function manyOption(args, name) {
  const at = args.indexOf(name);
  if (at < 0) return [];
  const list = [];
  for (let i = at + 1; i < args.length && !args[i].startsWith('--'); i++) list.push(path.resolve(args[i]));
  return list;
}

function buildExe(args) {
  const [source, output] = args;
  const abi = option(args, '--abi', 'x86_64');
  const toolchain = toolchainFor(abi);
  compile(toolchain, path.resolve(source), path.resolve(output), ['-lm'], manyOption(args, '--link'), true);
  console.log(`${output}: ${abi}, ${fs.statSync(output).size} bytes`);
}

function escapeXml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

function buildApk(args) {
  const [source, output] = args;
  const name = option(args, '--name', path.basename(source, '.kon'));
  const id = option(args, '--id', 'dev.konlang.' + path.basename(source, '.kon').replace(/[^a-z0-9]/gi, '').toLowerCase());
  const abis = option(args, '--abi', 'x86_64,arm64-v8a').split(',');
  const buildTools = newest(path.join(sdk, 'build-tools'));
  const platform = newest(path.join(sdk, 'platforms'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-apk-'));
  const manifest = path.join(work, 'AndroidManifest.xml');
  fs.writeFileSync(manifest, `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${escapeXml(id)}" android:versionCode="1" android:versionName="0.1">
  <uses-sdk android:minSdkVersion="${API}" android:targetSdkVersion="35"/>
  <application android:label="${escapeXml(name)}" android:hasCode="false" android:extractNativeLibs="true" android:theme="@android:style/Theme.NoTitleBar.Fullscreen">
    <activity android:name="android.app.NativeActivity" android:exported="true" android:configChanges="orientation|keyboardHidden|screenSize|screenLayout" android:screenOrientation="sensorLandscape">
      <meta-data android:name="android.app.lib_name" android:value="kon"/>
      <intent-filter>
        <action android:name="android.intent.action.MAIN"/>
        <category android:name="android.intent.category.LAUNCHER"/>
      </intent-filter>
    </activity>
  </application>
</manifest>
`);
  const unsigned = path.join(work, 'unsigned.apk');
  run(path.join(buildTools, 'aapt2.exe'), ['link', '-o', unsigned, '--manifest', manifest, '-I', path.join(platform, 'android.jar')]);
  const libs = path.join(work, 'lib');
  for (const abi of abis) {
    const vulkan = args.includes('--vulkan');
    const toolchain = toolchainFor(abi, option(args, '--controls', ''), vulkan);
    const folder = path.join(libs, abi);
    fs.mkdirSync(folder, { recursive: true });
    compile(toolchain, path.resolve(source), path.join(folder, 'libkon.so'), ['-shared', toolchain.glue, '-u', 'ANativeActivity_onCreate', '-landroid', '-llog', '-lm', '-lOpenSLES', ...(vulkan ? ['-lvulkan'] : []), '-Wl,-z,max-page-size=16384', '-Wl,--no-undefined'], manyOption(args, '--link'), true);
  }
  // aapt takes paths as they will be stored, so it runs from the work folder.
  const files = abis.map(abi => `lib/${abi}/libkon.so`);
  const added = spawnSync(path.join(buildTools, 'aapt.exe'), ['add', 'unsigned.apk', ...files], { cwd: work, encoding: 'utf8' });
  if (added.status !== 0) throw new Error('aapt add failed: ' + added.stderr);
  const aligned = path.join(work, 'aligned.apk');
  run(path.join(buildTools, 'zipalign.exe'), ['-f', '-p', '16', unsigned, aligned]);
  const keystore = path.join(built, 'debug.keystore');
  fs.mkdirSync(built, { recursive: true });
  if (!fs.existsSync(keystore)) {
    run('keytool', ['-genkeypair', '-keystore', keystore, '-storepass', 'android', '-keypass', 'android', '-alias', 'debug', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Kon Debug']);
  }
  fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
  run(path.join(buildTools, 'apksigner.bat'), ['sign', '--v4-signing-enabled', 'false', '--ks', keystore, '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--out', path.resolve(output), aligned]);
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`${output}: ${abis.join(', ')}, ${(fs.statSync(output).size / 1024).toFixed(0)} KB`);
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'exe') buildExe(rest);
else if (mode === 'apk') buildApk(rest);
else { console.error('usage: node build.js exe|apk source.kon output [options]'); process.exit(2); }
