// Starts a real VS Code with a throwaway profile, runs e2e_runner.js in it, and reports. A window opens while it runs.
// usage: node editors/vscode/tests/e2e.js <kon.exe>
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const kon = path.resolve(process.argv[2]);
const extension = path.resolve(__dirname, '..');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'kon vscode tệp '));
const folder = path.join(top, 'dự án');
fs.mkdirSync(path.join(folder, 'sub'), { recursive: true });
fs.mkdirSync(path.join(folder, '.vscode'));
fs.writeFileSync(path.join(folder, '.vscode/settings.json'), JSON.stringify({ 'konlang.compilerPath': kon, 'task.allowAutomaticTasks': 'off' }));
fs.writeFileSync(path.join(folder, 'moved.kon'), 'func main(): i32 {\n    var a: List<u8> = list[]\n    let b = take a\n    print(a.length)\n    return 0\n}\n');
fs.writeFileSync(path.join(folder, 'uses_bad.kon'), 'import "sub/bad_module.kon" as m\nfunc main(): i32 {\n    return m.bad()\n}\n');
fs.writeFileSync(path.join(folder, 'sub/bad_module.kon'), 'pub func bad(): i32 {\n    return nothing\n}\n');
fs.writeFileSync(path.join(folder, 'writes.kon'), '// first line\nimport "std/text.kon" as text\nfunc main(): i32 {\n    let content = text.of("đã chạy")\n    let done = text.writeFile("chạy ra.txt", content)\n    return 0\n}\n');

fs.writeFileSync(path.join(folder, 'messy.kon'), 'func main():i32{\nlet x=1+2\n\n\nreturn x\n}');
fs.writeFileSync(path.join(folder, 'broken.kon'), 'func main( {\n  let x=1\n');
fs.writeFileSync(path.join(folder,'symbols.kon'),'import "symbol_dep.kon" as dep\nfunc main():i32 {\n    let answer=dep.identity<i32>(3)\n    return answer-3\n}\n');
fs.writeFileSync(path.join(folder,'symbol_dep.kon'),'pub func identity<T>(value:T):T { return take value }\n');

fs.writeFileSync(path.join(folder,'steps.kon'),'func main(): i32 {\n    var sum = 0\n    for i in 0..4 {\n        sum += i\n    }\n    print(sum)\n    return 0\n}\n');
const code = path.join(path.dirname(process.env.KON_CODE || spawnSync('where.exe', ['code.cmd'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0]), '..', 'Code.exe');
const entry = path.join(__dirname, 'e2e_entry.js');
const result = path.join(top, 'result.txt');
const env = { ...process.env, KON_E2E_FOLDER: folder, KON_E2E_RESULT: result };
delete env.ELECTRON_RUN_AS_NODE;
const done = spawnSync(code, [folder, '--extensionDevelopmentPath=' + extension, '--extensionTestsPath=' + entry,
  '--user-data-dir=' + path.join(top, 'profile'), '--extensions-dir=' + path.join(top, 'extensions'),
  '--disable-workspace-trust', '--disable-gpu', '--skip-welcome', '--skip-release-notes', '--disable-updates'],
  { env, encoding: 'utf8', timeout: 400000 });
const text = fs.existsSync(result) ? fs.readFileSync(result, 'utf8') : `no result; exit ${done.status} ${done.error || ''}\n${(done.stderr || '').slice(-800)}`;
console.log(text);
try { fs.rmSync(top, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { console.log('left behind:', top); }
process.exit(text.startsWith('passed') ? 0 : 1);
