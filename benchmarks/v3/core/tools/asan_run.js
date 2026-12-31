// Native ASan run of Track B Core programs: own_emit -> LLVM IR (+sanitize_address) -> clang -fsanitize=address.
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const root = path.resolve(__dirname, '../../../..');
const [emitter, clang] = process.argv.slice(2, 4).map(p => path.resolve(p));
// The files are named after the program alone, so runs that may meet another program of that name give a folder of their own.
const work = path.join(process.env.KON_MEMORY_WORK || path.join(root, 'target'), 'asan');
fs.mkdirSync(work, { recursive: true });
// A `// link:` module-definition file (.def) becomes an import library made by the llvm-dlltool beside clang,
// as `kon build --link` does.
function linkArgument(argument){
  if(/^-l[\w-]+$/.test(argument))return argument;
  const file=path.join(root,argument);
  if(!file.endsWith('.def'))return file;
  const library=path.join(work,path.basename(file,'.def')+'.import.a');
  const tool=path.join(path.dirname(clang),'llvm-dlltool'+path.extname(clang));
  const made=spawnSync(tool,['-m','i386:x86-64','-d',file,'-l',library],{encoding:'utf8'});
  if(made.status!==0)throw new Error('llvm-dlltool '+file+': '+(made.stderr||''));
  return library;
}

// For a store or a load of no bytes ASan looks at the byte before its address (plain LLVM does it too), so at the start of a
// block it reports an error where nothing is read or written. Such a store is left out and such a load gives the only value
// there is. A type is of no bytes when all it holds is.
function withoutEmptyAccesses(ir) {
  const types = Array.from(ir.matchAll(/^(%t\d+) = type \{([^\r\n]*)\}\r?$/gm), ([, name, fields]) => [name, fields.split(',').map(field => field.trim()).filter(Boolean)]);
  const empty = new Set();
  for (let before = -1; before !== empty.size;) {
    before = empty.size;
    for (const [name, fields] of types) if (fields.every(field => empty.has(field))) empty.add(name);
  }
  if (!empty.size) return ir;
  return ir.replace(/^  store (%t\d+) [^\r\n]*, ptr [^\r\n]*\r?\n/gm, (line, type) => empty.has(type) ? '' : line)
    .replace(/^(  %[\w.]+ = )load (%t\d+), ptr [^\r\n]*/gm, (line, result, type) => empty.has(type) ? `${result}freeze ${type} zeroinitializer` : line);
}

const env = { ...process.env, ASAN_OPTIONS: 'detect_leaks=0:halt_on_error=1' };
if (process.platform === 'win32') {
  // Copy only when missing or changed: a DLL in use by a concurrent run cannot be overwritten.
  for (const file of ['libclang_rt.asan_dynamic-x86_64.dll', 'libc++.dll', 'libunwind.dll']) {
    const from = path.join(path.dirname(clang), file), to = path.join(work, file);
    const same = fs.existsSync(to) && fs.statSync(to).size === fs.statSync(from).size;
    if (!same) fs.copyFileSync(from, to);
  }
}
const hostLib = process.platform === 'win32' ? '-lshell32' : '-lm';
const cases = process.argv.slice(4);
const release = cases[0] === '--release';
if (release) cases.shift();
const optimization = release ? '-O2' : '-O0';
let pass = 0, fail = 0;
for (const rel of cases) {
  const name = path.basename(rel, '.kon');
  const source = path.join(root, rel), adapter = path.join(work, name + '.abi.c');
  const links = Array.from(fs.readFileSync(source, 'utf8').matchAll(/^\/\/ link: (.+)$/gm), ([, link]) => {
    const argument = link.trim();
    return linkArgument(argument);
  });
  const sys = path.join(root, 'v2/lib/sys.c');
  if (!links.includes(sys)) links.push(sys);
  fs.rmSync(adapter, { force: true });
  const emit = spawnSync(emitter, [], { cwd: root, env: { ...env, KON_OWN_FILE: source, KON_OWN_ADAPTER: adapter }, encoding: 'utf8', timeout: 120000, maxBuffer: 256 << 20 });
  if (emit.status !== 0) { console.log(`FAIL ${name}: emitter ${emit.status} ${(emit.stderr || '').slice(0, 200)}`); fail++; continue; }
  if (fs.existsSync(adapter)) links.push(adapter);
  // Loops over threads are in a file of their own, which only programs that have some need.
  const threads = path.join(root, 'v2/runtime/scoped_thread.c');
  if (emit.stdout.includes('call i32 @kon_v2_parallel_for') && !links.includes(threads)) links.push(threads);
  const ll = path.join(work, name + '.ll'), exe = path.join(work, name + '.exe');
  // Function attributes precede `section`, `comdat` and the other trailing clauses.
  fs.writeFileSync(ll, withoutEmptyAccesses(emit.stdout).replace(/^(define [^\r\n]+?)((?: (?:section|partition|comdat|align|gc|prefix|prologue|personality)\b[^\r\n]*)?) \{$/gm,
    '$1 sanitize_address$2 {'));
  const b = spawnSync(clang, [optimization, '-fsanitize=address', '-Wno-override-module', ll, ...links,
    ...['io.c', 'text.c', 'alloc.c', 'memory.c'].map(f => path.join(root, 'v2/runtime', f)),
    path.join(root, 'v2/runtime/host_files.c'), hostLib, '-o', exe],
    { cwd: root, env, encoding: 'utf8', timeout: 180000 });
  if (b.status !== 0) { console.log(`FAIL ${name}: link ${(b.stderr || '').slice(0, 300)}`); fail++; continue; }
  // Match the accounting runner's bounded capture for differential traces.
  const r = spawnSync(exe, [], { cwd: root, env, encoding: 'utf8', timeout: 600000, maxBuffer: 16 << 20 });
  if (r.error) throw r.error;
  const bad = r.status !== 0 || /AddressSanitizer|DEADLYSIGNAL/.test(r.stderr || '');
  console.log(`${bad ? 'FAIL' : 'PASS'} ${name} exit=${r.status}${bad ? ' ' + (r.stderr || '').slice(0, 300) : ''}`);
  bad ? fail++ : pass++;
}
console.log(`ASan programs: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
