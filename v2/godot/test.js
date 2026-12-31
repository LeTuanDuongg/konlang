// Builds the bridge test and the demo, runs both inside headless Godot, and exports the demo and runs that too.
// usage: KON=<kon.exe> GODOT=<Godot console exe> node v2/godot/test.js
// A failing run exits with a nonzero code of its own, so the code and the printed line are both checked.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const godot = process.env.GODOT || 'godot';
const limit = 90000;

// A scratch copy, so test runs leave nothing in the source tree and each first run is a first run.
function scratchCopy(project) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-godot-'));
  for (const name of fs.readdirSync(project)) {
    if (name === '.godot') continue;
    fs.cpSync(path.join(project, name), path.join(copy, name), { recursive: true });
  }
  return copy;
}

function runInGodot(source, project, wanted, extra) {
  const copy = scratchCopy(project);
  const build = spawnSync(process.execPath, [path.join(__dirname, 'build.js'), source, copy], { encoding: 'utf8' });
  if (build.status !== 0) throw new Error(`build of ${source} failed:\n${build.stdout}${build.stderr}`);
  const imported = spawnSync(godot, ['--headless', '--path', copy, '--import'], { encoding: 'utf8', timeout: limit });
  if (imported.status !== 0) throw new Error(`first import exited with ${imported.status} on ${project}:\n${(imported.stdout + imported.stderr).slice(-3000)}`);
  // The editor opens once to record the extension, as it does for anyone starting a project.
  const opened = spawnSync(godot, ['--headless', '--path', copy, '-e', '--quit-after', '600'], { encoding: 'utf8', timeout: limit });
  if (opened.status !== 0) throw new Error(`the editor exited with ${opened.status} on ${project}`);
  const played = spawnSync(godot, ['--headless', '--path', copy, ...extra], { encoding: 'utf8', timeout: limit });
  check(source, played, wanted);
  console.log(`passed: ${path.basename(source)}`);
  if (fs.existsSync(path.join(copy, 'export_presets.cfg'))) runExported(source, copy, wanted, extra);
  fs.rmSync(copy, { recursive: true, force: true });
}

// The plugin inside a real editor: .kon files show, a mistake stops the build, and a change reaches the library.
function runPluginCheck(project) {
  const copy = scratchCopy(project);
  const addon = path.join(copy, 'addons/kon_check');
  fs.cpSync(path.join(__dirname, 'tests/plugin_check'), addon, { recursive: true });
  const settings = path.join(copy, 'project.godot');
  fs.writeFileSync(settings, fs.readFileSync(settings, 'utf8').replace('PackedStringArray("res://addons/kon/plugin.cfg")', 'PackedStringArray("res://addons/kon/plugin.cfg", "res://addons/kon_check/plugin.cfg")'));
  const opened = spawnSync(godot, ['--headless', '--path', copy, '-e', '--quit-after', '6000'], { encoding: 'utf8', timeout: limit });
  const output = (opened.stdout || '') + (opened.stderr || '');
  fs.rmSync(copy, { recursive: true, force: true });
  if (opened.status !== 0 || !output.includes('kon plugin check: 0')) throw new Error(`the plugin check failed with ${opened.status}:\n${output.slice(-1500)}`);
  console.log('passed: the plugin in the editor');
}

function check(source, done, wanted) {
  if (done.status !== 0) throw new Error(`${source} exited with ${done.status}:\n${(done.stdout + done.stderr).slice(-1500)}`);
  if (!done.stdout.includes(wanted)) throw new Error(`${source} did not print "${wanted}":\n${done.stdout.slice(-1500)}`);
}

// The exported game runs from another folder, so it can only be using what the export produced.
function runExported(source, copy, wanted, extra) {
  const templates = path.join(process.env.APPDATA, 'Godot/export_templates');
  if (!fs.existsSync(templates) || !fs.readdirSync(templates).length) {
    console.log(`skipped, not passed: exporting ${path.basename(source)}, because Godot has no export templates`);
    return;
  }
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-export-'));
  const exe = path.join(out, 'game.exe');
  const exported = spawnSync(godot, ['--headless', '--path', copy, '--export-release', 'Windows Desktop', exe], { encoding: 'utf8', timeout: limit });
  if (exported.status !== 0 || !fs.existsSync(exe)) throw new Error(`export of ${source} failed:\n${(exported.stdout + exported.stderr).slice(-1500)}`);
  const played = spawnSync(exe, ['--headless', ...extra], { encoding: 'utf8', timeout: limit, cwd: out });
  check(source, played, wanted);
  fs.rmSync(out, { recursive: true, force: true });
  console.log(`passed: exported ${path.basename(source)}`);
}

runInGodot(path.join(__dirname, 'tests/bridge/bridge_test.kon'), path.join(__dirname, 'tests/bridge'), 'kon bridge: all checks passed', []);
const demo = path.join(__dirname, 'demo');
const installed = spawnSync(process.execPath, [path.join(__dirname, 'install.js'), demo], { encoding: 'utf8' });
if (installed.status !== 0) throw new Error(`install failed:\n${installed.stdout}${installed.stderr}`);
runPluginCheck(demo);
runInGodot(path.join(demo, 'main.kon'), demo, 'gather: all lights gathered', ['--', '--autoplay']);
const skyroll = path.join(__dirname, 'games/skyroll');
const skyrollInstalled = spawnSync(process.execPath, [path.join(__dirname, 'install.js'), skyroll], { encoding: 'utf8' });
if (skyrollInstalled.status !== 0) throw new Error(`install failed:\n${skyrollInstalled.stdout}${skyrollInstalled.stderr}`);
// A fixed step rate lets the game play as fast as the machine can, so its route is the same on any machine.
runInGodot(path.join(skyroll, 'main.kon'), skyroll, 'skyroll: all levels finished', ['--fixed-fps', '60', '--', '--autoplay']);
const voxel = path.join(__dirname, 'voxel');
runInGodot(path.join(voxel, 'stream.kon'), voxel, 'voxel: 96 frames uploaded', ['--fixed-fps', '60', '--quit-after', '500']);
