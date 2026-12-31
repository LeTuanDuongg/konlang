// Messages that teach (extra roadmap X6.1): 116 common mistakes, one file each in fixtures/mistakes. For every one the
// first line keeps its code and names the thing that is wrong, and the message says what to write instead.
//   node v2/compiler/tests/teaching_messages.js path/to/kon.exe [--score]
// `--score` prints how many of the messages do each, and passes; it measures an older compiler on the same corpus.
const { execFile } = require('child_process'), fs = require('fs'), path = require('path');
const kon = path.resolve(process.argv[2]), score = process.argv.includes('--score');
const folder = path.join(__dirname, 'fixtures/mistakes');
// name: [code, what the first line has to name, what the fix has to say, the fix as done: a text of the file and what replaces it]
const cases = {
  'const-divide-by-zero': ['K2-CONST-001', 'divides by zero', 'divides by zero'],
  'dup-function': ['K2-ALIAS-002', '`f`', 'rename one'],
  'dup-extern': ['K2-ALIAS-002', '`abs`', 'remove it', ['extern "C" func abs(x: i64): i64\n', '']],
  'ffi-taken-name': ['K2-FFI-001', '`fflush`', '`extern "C" func fflush(stream: *u8): i32`',
    ['stream: u64): i32\nfunc main() {\n    unsafe {\n        let told = fflush(0)', 'stream: *u8): i32\nfunc main() {\n    unsafe {\n        let told = fflush((0 as u64) as *u8)']],
  'form-function-of-types': ['K2-FRONTEND-001', 'types of its own', 'a function that calls it',
    ['let f = largest', 'let f = func(a: i64, b: i64): i64 => largest(a, b)']],
  'name-box-new': ['K2-TYPE-002', '`Box`', '`Box(value)`', ['Box.new(3)', 'Box(3)']],
  'own-hole-in-a-list': ['K2-OWN-001', 'leave a hole', '`.remove(index)`', ['take all[0]', 'all.remove(0)']],
  'dup-parameter': ['K2-ALIAS-002', '`a`', 'rename one'],
  'dup-type': ['K2-ALIAS-002', '`Point`', 'rename one'],
  'effect-noalloc-allocates': ['K2-EFFECT-001', 'hot', 'drop the `@noalloc`'],
  'flow-break-outside-loop': ['K2-DEFER-001', '`break`', '`return`'],
  'form-loop-edits-unnamed': ['K2-FRONTEND-001', 'no name', '`var items = ...`',
    ['for edit x in list[1, 2]', 'var items = list[1, 2]\n    for edit x in items']],
  'form-index-unnamed': ['K2-FRONTEND-001', 'has no name', '`let items = ...`',
    ['print(scores()[0])', 'let items = scores()\n    print(items[0])']],
  'form-index-text': ['K2-FRONTEND-001', 'a text is not indexed', '`text.byte(i)`',
    ['print("abc"[0])', 'let text = "abc"\n    print(text.byte(0))']],
  'form-length-unnamed': ['K2-FRONTEND-001', 'the length of an array', '`items.length`',
    ['print(row().length)', 'let items = row()\n    print(items.length)']],
  'form-call-element': ['K2-FRONTEND-001', 'through a name', '`let f = ...`',
    ['print(all[0]())', 'let f = all[0]\n    print(f())']],
  'form-call-number': ['K2-FRONTEND-001', 'not a function', 'cannot be called',
    ['1(2)', '1 + 2']],
  'form-range-as-value': ['K2-FRONTEND-001', 'a range is no value', '`xs.slice(low, high)`',
    ['xs[0..2]', 'xs.slice(0, 2)']],
  'form-type-as-value': ['K2-FRONTEND-001', 'is no value', '`let xs: List<i32> = list[]`',
    ['let xs = List<i32>', 'let xs: List<i32> = list[]']],
  'form-function-with-types': ['K2-FRONTEND-001', 'is no value', '`func(x: i32): i32 => f(x)`',
    ['same<i32>', 'func(x: i32): i32 => same(x)']],
  'form-field-of-result': ['K2-FRONTEND-001', '`i32` has no fields', 'with a dot',
    ['count().value', 'count()']],
  'form-unwrap-number': ['K2-FRONTEND-001', 'only an Option or a Result', '`i32`',
    ['count().unwrap()', 'count()']],
  'form-unwrap-borrowed': ['K2-FRONTEND-001', 'only borrowed', '`if some(x) = value {',
    ['print(name.unwrap())', 'if some(x) = name { print(x) }']],
  'form-parts-of-unnamed': ['K2-FRONTEND-001', 'with a name', '`let v = ...`',
    ['let a = at().xy', 'let v = at()\n    let a = v.xy']],
  'form-parts-at-index': ['K2-FRONTEND-001', 'computed index', '`var v = vs[i]`',
    ['points[i].xy = [0.0, 0.0]', 'var v = points[i]\n    v.xy = [0.0, 0.0]\n    points[i] = v']],
  'form-parts-lent': ['K2-FRONTEND-001', 'no place of their own', '`var part = v.xy`',
    ['clear(edit v.xy)', 'var part = v.xy\n    clear(edit part)\n    v.xy = part']],
  'form-parts-changed': ['K2-FRONTEND-001', 'with `=` only', '`v.x += 1.0`',
    ['v.xy += [1.0, 1.0]', 'v.xy = [v.x + 1.0, v.y + 1.0]']],
  'form-type-in-two-modules': ['K2-FRONTEND-001', 'one module before its name', '`module.Type`',
    ['text.inner.Thing', 'i32']],
  'form-implements-array': ['K2-FRONTEND-001', 'the name of an interface', '`implements Copy, Order`',
    ['[i32; 2]', 'Copy']],
  'form-generic-circle': ['K2-FRONTEND-001', 'hold each other', 'by its index',
    ['trees: List<Tree<T>>', 'value: T\n    trees: List<u64>']],
  'form-types-not-found': ['K2-FRONTEND-001', 'cannot be found from the argument', '`f<i32>(x)`',
    ['first(p) }\nfunc main', 'first<i32>(p) }\nfunc main']],
  'form-pattern-open-length': ['K2-FRONTEND-001', 'is a parameter', '`for i, x in items`',
    ['match items {\n        [a, b] => { print(a + b) }\n        _ => { }\n    }', 'for i, x in items { print("{i} {x}") }']],
  'form-allocator': ['K2-FRONTEND-001', 'from an `Arena`', '`AllocList<T, Arena>`',
    ['AllocList<i32, String>.withAllocator(String("a"))', 'AllocList<i32, Arena>.withAllocator(Arena.create(64))']],
  'form-list-of-borrows': ['K2-FRONTEND-001', '`view String` holds a borrow', 'a copy of it, or its index',
    ['var names: List<view String> = list[]\n    names.add(view name)', 'var names: List<u64> = list[]\n    names.add(0)']],
  'form-list-may-borrow': ['K2-FRONTEND-001', 'may hold a borrow', 'the type parameter alone',
    ['List<Option<T>>', 'List<T>']],
  'form-list-of-trees': ['K2-FRONTEND-001', '`Tree` contains itself', 'by index',
    ['parts: List<Tree>\n}\nfunc main() {\n    var tree = Tree { value: 1, parts: list[] }\n    tree.parts.add(', 'parts: List<u64>\n}\nfunc main() {\n    var all = list[Tree { value: 1, parts: list[1] }]\n    all.add(']],
  'form-value-outside-function': ['K2-FRONTEND-001', 'from outside Kon', 'a function that calls it inside `unsafe {',
    ['func main() {\n    print(twice(abs))', 'func size(x: i32): i32 {\n    unsafe { return abs(x) }\n}\nfunc main() {\n    print(twice(size))']],
  'form-value-lending-function': ['K2-FRONTEND-001', 'that says `from`', 'a value of its own',
    ['view String from a { return a }', 'u64 { return a.byteLength }']],
  'form-allocator-list-made': ['K2-FRONTEND-001', '`withAllocator`', '`.add(value)`',
    ['.filled(3, 0)', '.withAllocator(Arena.create(64))\n    cells.add(0)']],
  'form-allocator-type': ['K2-FRONTEND-001', '`Allocator` is a kept name', '`Arena`',
    ['Allocator', 'Arena']],
  'form-allocator-address': ['K2-FRONTEND-001', 'belongs to its arena', 'use a `List`',
    ['cells = AllocList<i32, Arena>.withAllocator(Arena.create(64))', 'cells: List<i32> = list[]']],
  'form-loop-over-borrows': ['K2-FRONTEND-001', 'hands out borrows', 'let `next` return the value',
    ['Iterator<view String> {\n    kept: List<String>\n    pub func intoIterator(take self): Words { return take self }\n    pub func next(edit self): Option<view String>', 'Iterator<String> {\n    kept: List<String>\n    pub func intoIterator(take self): Words { return take self }\n    pub func next(edit self): Option<String>']],
  'import-missing-file': ['K2-FRONTEND-001', 'cannot find this file', '`kon install`'],
  'loop-moves-list': ['K2-TYPE-002', '`for x in move`', '`while some(x) = items.pop()`'],
  'loop-moves-range': ['K2-TYPE-002', '`for x in move`', '`for i in 0..n`'],
  'match-bare-variant': ['K2-MATCH-002', 'new binding', '`Color.Red`'],
  'match-missing-variant': ['K2-MATCH-001', '`Blue`', 'add an arm'],
  'name-int-type': ['K2-TYPE-002', '`int`', '`i32`'],
  'name-missing-import': ['K2-TYPE-002', '`math`', '`import math`'],
  'name-missing-self': ['K2-TYPE-002', '`x`', '`self.x`'],
  'name-misspelled-field': ['K2-TYPE-002', '`p.widht`', '`width`'],
  'name-misspelled-function': ['K2-TYPE-002', '`dubble`', '`double`'],
  'name-misspelled-method': ['K2-FRONTEND-001', '`lenght`', '`length`'],
  'name-misspelled-type': ['K2-TYPE-002', '`Piont`', '`Point`'],
  'name-misspelled-variable': ['K2-TYPE-002', '`totl`', '`total`'],
  'name-null': ['K2-TYPE-002', '`null`', '`none`'],
  'name-out-of-scope': ['K2-TYPE-002', '`inner`', 'before the block'],
  'name-private-of-module': ['K2-TYPE-002', '`t.isDigit`', 'without `pub`'],
  'name-this': ['K2-TYPE-002', '`this', '`self`'],
  'own-assign-to-let': ['K2-BORROW-002', 'another value', '`var`'],
  'own-change-view': ['K2-BORROW-002', 'takes it as `view`', '`xs: edit List<i32>`'],
  'own-change-while-borrowed': ['K2-BORROW-001', '`first` of line 3 still looks into `xs`', 'above this line'],
  'own-edit-of-let': ['K2-BORROW-002', '`let` on line 2', '`var xs`'],
  'own-missing-edit': ['K2-CALL-001', 'argument', '`edit`'],
  'own-missing-take': ['K2-OWN-002', '`s` is given away', '`take s`'],
  'own-missing-take-argument': ['K2-OWN-002', '`s` is given away', '`take s`'],
  'own-moved-in-loop': ['K2-OWN-001', 'the second time it is gone', '`s.clone()`'],
  'own-moved-on-one-branch': ['K2-OWN-001', 'given away on line 4', '`s.clone()`'],
  'own-return-borrow-of-local': ['K2-BORROW-003', 'borrowed from `s`', '`return take s`'],
  'own-unwrap-without-take': ['K2-OWN-002', '`a` is given away', '`take a`'],
  'own-use-after-move': ['K2-OWN-001', 'given away on line 3', '`s.clone()`'],
  'syn-and-word': ['K2-SYN-003', '`and`', '`&&`'],
  'syn-arrow-return': ['K2-SYN-003', 'result type', '`: i32` after the parameters'],
  'syn-assign-in-condition': ['K2-SYN-003', '`=`', '`==`'],
  'syn-c-for': ['K2-SYN-003', 'parentheses', '`for i in 0..3 {`'],
  'syn-call-in-text': ['K2-FRONTEND-001', '`length`', 'without the parentheses'],
  'syn-change-in-text': ['K2-SYN-003', '`names`', 'on the line before'],
  'syn-variants-with-blanks': ['K2-SYN-002', 'comma stands between', 'line of its own'],
  'syn-double-colon': ['K2-SYN-003', '`::`', 'write `.`'],
  'syn-else-if': ['K2-SYN-002', 'else if', '`else if`'],
  'syn-fn-keyword': ['K2-SYN-003', '`fn`', '`func`'],
  'syn-increment': ['K2-SYN-003', '`++`', '`+= 1`'],
  'syn-let-mut': ['K2-SYN-003', '`let mut`', '`var`'],
  'syn-missing-brace': ['K2-SYN-003', '`{` above', '`if true {`, has no `}` of its own'],
  'syn-missing-paren': ['K2-SYN-003', '`(`', 'missing `)`'],
  'syn-number-with-type': ['K2-SYN-003', '`let n: u8 = 1`', '`1 as u8`'],
  'syn-semicolon': ['K2-SYN-001', '`;`', 'remove'],
  'syn-single-quotes': ['K2-SYN-003', 'single', 'double quotes'],
  'syn-ternary': ['K2-SYN-003', '`a ? b : c`', '`if a { b } else { c }`'],
  'syn-unclosed-text': ['K2-SYN-003', 'text', 'closing quote'],
  'type-argument': ['K2-TYPE-002', 'expected `i32`, found `str`', 'expected `i32`'],
  'type-bound-not-met': ['K2-IFACE-001', '`Point` does not implement `Show`', '`struct Point derive(Copy, Show) {`'],
  'type-compare-strings-and-numbers': ['K2-TYPE-002', '`str`', 'both sides'],
  'type-condition-not-bool': ['K2-TYPE-002', 'expected `bool`, found `i32`', '`n != 0`'],
  'type-empty-list-unknown': ['K2-TYPE-001', '`list[]`', '`var items: List<i64> = list[]`'],
  'type-extra-field': ['K2-TYPE-002', '`z`', 'fields are x'],
  'type-field-value': ['K2-TYPE-002', 'expected `i32`, found `str`', 'expected `i32`'],
  'type-float-to-integer': ['K2-TYPE-002', 'expected `i32`', 'expected `i32`'],
  'type-int-and-float': ['K2-TYPE-002', '`f64`', 'convert one'],
  'type-integer-widths': ['K2-TYPE-002', '`i64`', 'convert one'],
  'type-interface-missing-method': ['K2-IFACE-001', '`area`', '`func area(view self): i32 { ... }`'],
  'type-let-annotation': ['K2-TYPE-002', 'expected `i32`, found `str`', 'expected `i32`'],
  'type-list-add': ['K2-TYPE-002', 'expected `i32`, found `str`', 'expected `i32`'],
  'type-list-element': ['K2-TYPE-002', 'expected `i32`, found `str`', 'expected `i32`'],
  'type-literal-too-big': ['K2-CONST-001', '`u8`', '`u16` holds this one'],
  'type-missing-field': ['K2-TYPE-002', '`y`', 'add `y: ...`'],
  'type-missing-return': ['K2-TYPE-002', 'without `return`', 'add a `return`'],
  'type-negative-to-unsigned': ['K2-CONST-001', '`u64`', 'signed type'],
  'type-no-such-list-method': ['K2-FRONTEND-001', '`push`', '`xs.add(2)`'],
  'type-not-copy': ['K2-IFACE-001', '`Name` does not implement `Copy`', '`text` is a `String`'],
  'type-not-send': ['K2-IFACE-001', '`Held` does not implement `Send`', 'holds no borrow, raw pointer or `Func`'],
  'type-option-compared': ['K2-TYPE-002', '`Option<i32>`', '`a == some(1)`'],
  'type-option-used-as-value': ['K2-TYPE-002', '`Option<i32>`', '`(first ?: 0) + 1`'],
  'type-print-result': ['K2-IFACE-001', '`Fault`', '`struct Fault derive(Show)'],
  'type-settled-earlier': ['K2-TYPE-002', '`i64`', 'it is `u8` since line 5'],
  'borrow-pattern-number': ['K2-BORROW-002', '`n`', 'write `Number(edit n)` in the pattern, and `match edit k` above it'],
  'borrow-pattern-text': ['K2-BORROW-002', '`s`', 'write `some(edit s) = edit word`'],
  'borrow-element-as-value': ['K2-BORROW-003', '`self`', 'view T from self {`, with `return view self.slots[i]`'],
  'type-result-ignored-as-value': ['K2-TYPE-002', '`Result<i32, i32>`', '`match parse(1) {'],
  'type-return-value': ['K2-TYPE-002', 'expected `i32`, found `bool`', 'expected `i32`'],
  'type-struct-has-no-plus': ['K2-TYPE-002', '`P`', '`implements Add`'],
  'type-too-few-arguments': ['K2-TYPE-002', '2 arguments, found 1', '(a, b)'],
  'type-too-many-arguments': ['K2-TYPE-002', '2 arguments, found 3', '(a, b)'],
  'type-try-outside-result': ['K2-TYPE-002', '`try`', '`match parse(1) {'],
  'type-unknown-generic-argument': ['K2-TYPE-002', 'which type', '`name<i32>(...)`'],
  'unsafe-call-outside': ['K2-UNSAFE-001', 'unsafe', '`unsafe {'],
};
const files = fs.readdirSync(folder).filter(f => f.endsWith('.kon')).map(f => f.slice(0, -4)).sort();
if (files.join() !== Object.keys(cases).sort().join()) throw new Error('the corpus and the table differ');
const say = name => new Promise(done => execFile(kon, ['check', path.join(folder, name + '.kon')], { encoding: 'utf8', timeout: 60000 },
  (error, stdout, stderr) => done({ code: error ? error.code : 0, text: stdout + stderr })));
(async () => {
  const waiting = [...files], bad = [];
  const total = { refused: 0, code: 0, names: 0, fix: 0, both: 0 };
  await Promise.all([1, 2, 3, 4].map(async () => {
    while (waiting.length) {
      const name = waiting.shift(), [code, what, fix] = cases[name], { code: status, text } = await say(name);
      const first = text.split('\n')[0].replace(/ at \S*mistakes.*/, '');
      const got = { refused: status === 3 || status === 4, code: first.startsWith(code + ': '), names: first.includes(what),
        fix: text.includes(fix) };
      for (const key in got) if (got[key]) total[key]++;
      if (got.names && got.fix) total.both++;
      if (Object.values(got).includes(false)) bad.push(`${name}: ${Object.keys(got).filter(k => !got[k])} | ${text.slice(0, 400)}`);
    }
  }));
  // The import a message tells to add is one that works.
  const told = (await say('name-missing-import')).text.match(/`(import [^`]*)`/);
  const fixed = path.join(require('os').tmpdir(), `kon-taught-${process.pid}.kon`);
  if (told) fs.writeFileSync(fixed, told[1] + '\n' + fs.readFileSync(path.join(folder, 'name-missing-import.kon'), 'utf8'));
  const works = told && await new Promise(done => execFile(kon, ['check', fixed], { timeout: 60000 }, error => done(!error)));
  fs.rmSync(fixed, { force: true });
  if (!works) bad.push('name-missing-import: the import it tells to add does not work');
  // The compiler has a name of its own for what a function gives, `$result`; it is nobody's to write.
  fs.writeFileSync(fixed, '@ensures(result > 0)\nfunc f(): i64 { return 1 }\nfunc main() { print(f()) }\n');
  const inner = await new Promise(done => execFile(kon, ['check', fixed], { encoding: 'utf8', timeout: 60000 }, (error, stdout, stderr) => done(stdout + stderr)));
  fs.rmSync(fixed, { force: true });
  if (!inner.includes('`result` is not defined here') || inner.includes('`$')) bad.push(`a name of the compiler's own is shown: ${inner}`);
  // What a message tells to write instead is a program the compiler takes.
  const mended = files.filter(name => cases[name][3]), home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kon-mended-'));
  await Promise.all([0, 1, 2, 3].map(async lane => {
    for (let i = lane; i < mended.length; i += 4) {
      const name = mended[i], [from, to] = cases[name][3], text = fs.readFileSync(path.join(folder, name + '.kon'), 'utf8').replace(/\r\n/g, '\n');
      const file = path.join(home, name + '.kon');
      fs.writeFileSync(file, text.replace(from, () => to));
      const wrong = text.split(from).length !== 2 ? 'the fix has no one place' :
        await new Promise(done => execFile(kon, ['check', file], { timeout: 60000 }, (error, out, bad) => done(error && out + bad)));
      if (wrong) bad.push(`${name}: the fix it tells does not work | ${wrong}`);
    }
  }));
  fs.rmSync(home, { recursive: true, force: true });
  // A command line that cannot be read ends with 2 and says why.
  const lines = { 'nonsense': /K2-USAGE: kon has no command `nonsense`/, 'biuld a.kon': /did you mean `kon build`/, 'build': /`kon build` needs the file/, 'check': /`kon check` needs the file/,
    'build a.kon --shared --hot-reload --hot-reload': /--hot-reload stands here twice/, 'build a.kon --fast-dev --kon-opt': /--fast-dev and --kon-opt are two ways/, 'check a.kon --json --json': /--causal and --json: one of them/,
    'build a.kon -o': /-o needs the name of the file/, 'build a.kon --link': /--link needs an object/, 'build a.kon --link -Wl,--jobs=2': /--link does not take `-Wl,--jobs=2`/,
    'build a.kon --target': /--target needs a target/, 'build a.kon --lto': /go with --release/, 'build a.kon --sanitize=x': /takes address, undefined or thread/,
    'build a.kon --what': /does not take --what/, 'profile what a.json': /takes `summary` or `folded`/ };
  for (const [line, words] of Object.entries(lines)) {
    const got = await new Promise(done => execFile(kon, line ? line.split(' ') : [], { cwd: require('os').tmpdir(), encoding: 'utf8', timeout: 60000 }, (error, out, err) => done({ code: error ? error.code : 0, text: out + err })));
    if (got.code !== 2 || !words.test(got.text)) bad.push(`kon ${line}: ${got.code} ${got.text}`);
  }
  // Nothing at all and `kon help` are no mistakes.
  for (const words of [[], ['help']]) {
    const isListed = await new Promise(done => execFile(kon, words, { encoding: 'utf8', timeout: 60000 }, (error, out) => done(!error && out.includes('kon guide') && out.includes('kon check'))));
    if (!isListed) bad.push(`kon ${words.join('')} does not list the commands`);
  }
  const n = files.length;
  console.log(`${n} mistakes: ${total.refused} refused, ${total.code} with their code, ${total.names} name the thing, ${total.fix} say the fix, ${total.both} do both; ${mended.length} fixes tried`);
  if (score) return;
  if (bad.length) { console.log(bad.sort().join('\n')); process.exit(1); }
  console.log('teaching messages: PASS');
})();
