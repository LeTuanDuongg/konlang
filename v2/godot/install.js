// Sets up a folder as a Godot project written in Kon, or adds Kon to a project that exists. Nothing already there is
// replaced except the plugin's own files in addons/kon.
// usage: node v2/godot/install.js <project folder>
// Needs kon (KON, or kon on PATH), its unpacked Clang (KON_CLANG, or found in %LOCALAPPDATA%\Kon\toolchain), and
// Godot 4.7 or newer (GODOT), which supplies the extension header.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const target = process.argv[2];
if (!target) {
  console.error('usage: node v2/godot/install.js <project folder>');
  process.exit(2);
}
const project = path.resolve(target);
const addon = path.join(project, 'addons/kon');
const tools = path.join(addon, 'tool');
fs.mkdirSync(tools, { recursive: true });

for (const name of fs.readdirSync(path.join(__dirname, 'plugin'))) fs.copyFileSync(path.join(__dirname, 'plugin', name), path.join(addon, name));
fs.copyFileSync(path.join(__dirname, 'godot.kon'), path.join(addon, 'godot.kon'));
fs.copyFileSync(path.join(__dirname, 'kon_godot.c'), path.join(addon, 'kon_godot.c'));
fs.copyFileSync(path.join(__dirname, '../lib/sys.c'), path.join(tools, 'kon_sys.c'));

function writeIfMissing(name, contents) {
  const file = path.join(project, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, contents);
}

// Mobile on D3D12, because the Compatibility renderer hangs in some Intel OpenGL drivers.
writeIfMissing('project.godot', `config_version=5

[application]

config/name="${path.basename(project)}"
run/main_scene="res://main.tscn"

[rendering]

renderer/rendering_method="mobile"
rendering_device/driver.windows="d3d12"
`);
writeIfMissing('main.tscn', `[gd_scene format=3]

[node name="Main" type="KonProgram"]
`);
writeIfMissing('main.kon', `import "addons/kon/godot.kon" as godot

func main(): i32 {
    let label = godot.keep(godot.create("Label"))
    godot.set(label, "text", godot.ofText("Xin chào từ Kon"))
    godot.addChild(godot.me(), label)
    while godot.next() != godot.eventStop() {
    }
    return 0
}
`);

// Godot only runs a plugin that the project enables.
const settings = path.join(project, 'project.godot');
const text = fs.readFileSync(settings, 'utf8');
if (!text.includes('res://addons/kon/plugin.cfg')) {
  if (/^\[editor_plugins\]/m.test(text)) {
    console.error('project.godot already enables plugins; add res://addons/kon/plugin.cfg to them in Project Settings.');
  } else {
    fs.writeFileSync(settings, text.trimEnd() + '\n\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/kon/plugin.cfg")\n');
  }
}

// The tools the plugin uses on every build, and a first build, so that the node exists when the editor opens.
const built = spawnSync(process.execPath, [path.join(__dirname, 'build.js'), path.join(project, 'main.kon'), project], { encoding: 'utf8' });
if (built.status !== 0) {
  console.error(built.stdout + built.stderr);
  process.exit(1);
}
const scratch = path.resolve(__dirname, '../../target/godot');
fs.copyFileSync(path.join(scratch, 'kon_cc.exe'), path.join(tools, 'kon_cc.exe'));
fs.copyFileSync(path.join(scratch, 'kon_godot.o'), path.join(tools, 'kon_godot.o'));
console.log(`${project}: ready. Open it in Godot, edit main.kon, and press Run.`);
