// Prod-3 feature generators for gen.js. Each feature adds statements, functions or prelude text in both
// languages. A program generated with no features is byte-identical to the original generator's output,
// because nothing here consumes randomness unless a feature is enabled.
'use strict';

const M = 32749;

// Every feature the generator knows, with the form it exercises.
const FEATURES = {
  iter: 'borrowed iteration: `for v in edit counter` over an Iterator<i64>, with break, continue and return',
  genum: 'generic enum Pick<T> at i64 and i32, matched with guards and wildcards',
  derive: 'derive(Copy, Equal, Hash, Order, Show) on a struct and on the generic enum',
  constfn: '`const func` evaluated into a `const` and called at run time',
  attr: '`@section` on functions, `@link_name` on exported functions and on an extern',
  packed: '`@packed` struct layout and field access (Kernel-2b; off while the compiler rejects it)',
  vrp: 'provable bounds (index loops, guarded and reverse indexing) and wrapping i64/i32/u8/u64 overflow',
  arena: 'FrameArena<i64> and FrameArena<String>: bounded push, rejected values, slices, reset',
  arenaview: 'reading FrameArena<String> elements through readSlice (needs `arena`)',
  async: 'async frames over Delay futures, polled a bounded number of times and dropped (cancelled)',
  trap: 'a terminal trap (list bounds, division by zero, unwrap of none) after a flushed output prefix',
};

// One small program per feature. fuzz.js builds each with --release before a campaign; a feature whose
// probe the compiler rejects is turned off for that campaign and the diagnostic is recorded.
const PROBES = {
  iter: `struct Counter implements Iterator<i64> {
    cursor: i64
    limit: i64
    func next(edit self): Option<i64> {
        if self.cursor >= self.limit { return none }
        let value = self.cursor
        self.cursor += 1
        return some(value)
    }
}
func main(): i32 {
    var it = Counter { cursor: 0, limit: 4 }
    var total: i64 = 0
    for v in edit it { if v == 2 { break } total += v }
    return (total + it.cursor) as i32 - 4
}
`,
  genum: `enum Pick<T> {
    Both(T, T)
    One(T)
    Nothing
}
func main(): i32 {
    let g = Pick<i32>.Both(3, 4)
    match g {
        Pick.Both(x, y) when x > 5 => { return 1 }
        Pick.Both(x, _) => { return x - 3 }
        Pick.One(x) => { return 2 }
        Pick.Nothing => { return 3 }
    }
}
`,
  derive: `struct PD derive(Copy, Equal, Hash, Order, Show) {
    x: i64
    y: i32
}
func main(): i32 {
    let a = PD { x: 1, y: 2 }
    let b = a
    let text = "{a}"
    if !a.equals(view b) || a.hash() != b.hash() || a.compare(view b) != 0 { return 1 }
    return text.byteLength as i32 - 14
}
`,
  constfn: `const func cf(a: i64, b: i64): i64 {
    var r: i64 = (a - b) % 32749
    if r < 0 { r = r * 3 }
    return r
}
const K: i64 = cf((0 - 5), 3)
func main(): i32 { return (K - cf(0 - 5, 3)) as i32 }
`,
  attr: `@link_name("llabs")
extern "C" func fzAbs(x: i64): i64
@section(".text.fz")
func inner(a: i64, b: i64): i64 { return a + b }
@link_name("kon_fz_probe")
export func outer(a: i64, b: i64): i64 { return a - b }
func main(): i32 {
    var r: i64 = 0
    unsafe { r = fzAbs(0 - 3) }
    return (r + inner(1, 2) + outer(1, 2) - 5) as i32
}
`,
  packed: `@packed
struct Packed implements Copy {
    a: u8
    b: u32
    c: u16
}
func main(): i32 {
    var p = Packed { a: 1, b: 2, c: 3 }
    p.b = p.b * (3 as u32) + (p.a as u32)
    return (p.b as i32) - 7
}
`,
  vrp: `func main(): i32 {
    var l = list[1 as i64, 2, 3]
    var t: i64 = 0
    for i in 0..l.length { t += l[i] }
    var w: i32 = 2147483000
    w = w * (5 as i32)
    return (t - 6) as i32 + ((w % (7 as i32)) - (w % (7 as i32)))
}
`,
  arena: `import "std/pool.kon" as pool
func main(): i32 {
    var a = pool.frameArena<i64>(2)
    var n: i64 = 0
    if a.tryPush(4).isErr() { n += 1 }
    var w = a.writeSlice()
    w[0] = 5
    let v = a.readSlice()
    for i in 0..v.length { n += v[i] }
    a.reset()
    var s = pool.frameArena<String>(1)
    match s.tryPush(String("ab")) {
        ok(u) => { n += 1 }
        err(t) => { n += 100 }
    }
    match s.tryPush(String("abc")) {
        ok(u) => { n += 100 }
        err(t) => { n += t.byteLength as i64 }
    }
    return (n - 9) as i32 + (a.count() as i32)
}
`,
  arenaview: `import "std/pool.kon" as pool
func main(): i32 {
    var a = pool.frameArena<String>(2)
    let _ = a.tryPush(String("abc"))
    var n: i64 = 0
    let v = a.readSlice()
    for i in 0..v.length { n += (v[i].byteLength as i64) }
    return (n - 3) as i32
}
`,
  async: `import "std/future.kon" as future
struct Delay implements future.Future<i64> {
    left: i64
    value: i64
    func poll(take self, cx: edit future.Context): future.Poll<i64, Delay> {
        if self.left == 0 { return future.Poll<i64, Delay>.Ready(self.value) }
        future.yieldNow(edit cx)
        return future.Poll<i64, Delay>.Pending(Delay { left: self.left - 1, value: self.value })
    }
}
func delay(left: i64, value: i64): Delay { return Delay { left: left, value: value } }
async func job(src: List<i64>, k: i64): i64 {
    var items: List<i64> = list[k]
    let a: i64 = await delay(2, k)
    items.add(a)
    return a + (items.length as i64)
}
func main(): i32 {
    var cx = future.context()
    var frame = job(list[1], 3)
    match (take frame).poll(edit cx) {
        future.Poll.Pending(next) => { let dropped = take next
            return 0 }
        future.Poll.Ready(value) => { return 1 }
    }
}
`,
  trap: `extern "C" func _flushall(): i32
func main(): i32 {
    unsafe { let flushed = _flushall() }
    return 0
}
`,
};

// Attribute lines for a pure function, or none.
function functionAttributes(g, name) {
  if (!g.has('attr') || !g.r.chance(40)) return { lines: [], exported: false };
  g.used.add('attr');
  const pick = g.r.int(3);
  const lines = [];
  if (pick !== 1) lines.push(`@section(".text.fz${g.nextName}")`);
  if (pick !== 0) lines.push(`@link_name("kon_fz_${name}")`);
  return { lines, exported: pick !== 0 };
}

function install(Gen) {
  const P = Gen.prototype;

  P.has = function (f) { return this.features.has(f); };

  // One statement of an enabled feature kind.
  P.featureStatement = function (kind) {
    const k = kind || this.r.pick(this.featureKinds);
    this.used.add(k);
    if (k === 'arenaview') return this.has('arena') ? this.arenaStrings() : undefined;
    if (k === 'iter') return this.iterLoop();
    if (k === 'genum') return this.genericEnum();
    if (k === 'derive') return this.derived();
    if (k === 'constfn') return this.constCall();
    if (k === 'attr') return this.attrCall();
    if (k === 'packed') return this.packedOp();
    if (k === 'vrp') return this.r.chance(50) ? this.boundsProof() : this.wrapping();
    if (k === 'arena') return this.r.chance(50) ? this.arenaInts() : this.arenaStrings();
    if (k === 'async') return this.asyncDrive();
  };

  P.accumulator = function () {
    const n = this.name('acc');
    this.both(`var ${n}: i64 = 0`, `int64_t ${n} = 0;`);
    this.declare({ k: n, c: n, t: 'i64', mut: true });
    return n;
  };

  // ---- Borrowed iteration ---------------------------------------------------------------
  P.iterLoop = function () {
    const r = this.r;
    const acc = this.accumulator();
    const it = this.name('it'), v = this.name('v');
    const from = r.int(5), to = from + r.int(9), step = 1 + r.int(3), k = 1 + r.int(7);
    this.both(`var ${it} = Counter { cursor: ${from}, limit: ${to}, step: ${step} }`,
      `int64_t ${it} = ${from};`);
    this.both(`for ${v} in edit ${it} {`, `while (${it} < ${to}) {`);
    this.loops.push(this.scopes.length);
    this.indent += 1;
    this.push('loop');
    this.c.push('    '.repeat(this.indent) + `int64_t ${v} = ${it}; ${it} += ${step};`);
    this.declare({ k: v, c: v, t: 'i64', mut: false });
    this.both(`${acc} = (${acc} + ${v} * ${k}) % ${M}`, `${acc} = (${acc} + ${v} * ${k}) % ${M};`);
    this.statements(r.int(3));
    this.pop();
    this.indent -= 1;
    this.loops.pop();
    this.both(`}`, `}`);
    // The iterator resumes at its advanced position after the loop.
    this.both(`${acc} = (${acc} + ${it}.cursor) % ${M}`, `${acc} = (${acc} + ${it}) % ${M};`);
  };

  // ---- Generic enum ---------------------------------------------------------------------
  P.pickValue = function (t) {
    const r = this.r;
    const a = this.signed('i64', 1), b = this.signed('i64', 1);
    const cast = x => t === 'i64' ? x : `((${x}) as i32)`;
    const kind = r.int(3);
    const ka = cast(`${a.k} % ${M}`), kb = cast(`${b.k} % ${M}`);
    const ca = `(${a.c} % ${M})`, cb = `(${b.c} % ${M})`;
    if (kind === 0) return { k: `Pick<${t}>.Both(${ka}, ${kb})`, c: `pk_make(0, ${ca}, ${cb})` };
    if (kind === 1) return { k: `Pick<${t}>.One(${ka})`, c: `pk_make(1, ${ca}, 0)` };
    return { k: `Pick<${t}>.Nothing`, c: `pk_make(2, 0, 0)` };
  };

  P.genericEnum = function () {
    const r = this.r;
    const acc = this.accumulator();
    const t = r.pick(['i64', 'i32']);
    const g = this.name('g');
    const value = this.pickValue(t);
    this.both(`let ${g} = ${value.k}`, `PK ${g} = ${value.c};`);
    const guard = r.int(200) - 100;
    const x = this.name('x'), y = this.name('y');
    const wide = n => t === 'i64' ? n : `(${n} as i64)`;
    const pad = '    '.repeat(this.indent);
    if (r.chance(30)) {
      this.kon.push(pad + `if Pick.One(${x}) = ${g} {`);
      this.kon.push(pad + `    ${acc} = (${acc} + ${wide(x)} * 5) % ${M}`);
      this.kon.push(pad + `}`);
      this.c.push(pad + `if (${g}.tag == 1) { ${acc} = (${acc} + ${g}.a * 5) % ${M}; }`);
      return;
    }
    this.kon.push(pad + `match ${g} {`);
    this.kon.push(pad + `    Pick.Both(${x}, ${y}) when ${wide(x)} > ${guard} => { ${acc} = (${wide(x)} - ${wide(y)}) % ${M} }`);
    this.kon.push(pad + `    Pick.Both(${x}, _) => { ${acc} = (${wide(x)} + 3) % ${M} }`);
    this.kon.push(pad + `    Pick.One(${x}) => { ${acc} = (${wide(x)} * 2) % ${M} }`);
    this.kon.push(pad + `    Pick.Nothing => { ${acc} = 17 }`);
    this.kon.push(pad + `}`);
    this.c.push(pad + `if (${g}.tag == 0 && ${g}.a > ${guard}) { ${acc} = (${g}.a - ${g}.b) % ${M}; }` +
      ` else if (${g}.tag == 0) { ${acc} = (${g}.a + 3) % ${M}; }` +
      ` else if (${g}.tag == 1) { ${acc} = (${g}.a * 2) % ${M}; } else { ${acc} = 17; }`);
  };

  // ---- Derives --------------------------------------------------------------------------
  P.derived = function () {
    const r = this.r;
    const acc = this.accumulator();
    if (this.has('genum') && r.chance(40)) {
      const t = r.pick(['i64', 'i32']);
      const a = this.name('g'), b = this.name('g');
      const va = this.pickValue(t);
      this.both(`let ${a} = ${va.k}`, `PK ${a} = ${va.c};`);
      if (r.chance(40)) this.both(`let ${b} = ${a}`, `PK ${b} = ${a};`);
      else { const vb = this.pickValue(t); this.both(`let ${b} = ${vb.k}`, `PK ${b} = ${vb.c};`); }
      this.both(`if ${a}.equals(view ${b}) { ${acc} = 1 }`, `if (pk_equal(${a}, ${b})) { ${acc} = 1; }`);
      this.both(`${acc} = ${acc} * 10 + ((${a}.compare(view ${b}) + 1) as i64)`,
        `${acc} = ${acc} * 10 + (pk_compare(${a}, ${b}) + 1);`);
      this.both(`if ${a}.equals(view ${b}) && ${a}.hash() == ${b}.hash() { ${acc} += 100 }`,
        `if (pk_equal(${a}, ${b})) { ${acc} += 100; }`);
      return;
    }
    const a = this.name('p'), b = this.name('p');
    const point = () => {
      const x = this.signed('i64', 1), y = this.signed('i32', 1);
      return { k: `PD { x: ${x.k} % ${M}, y: ${y.k} % ${M} }`, c: `{ ${x.c} % ${M}, ${y.c} % ${M} }` };
    };
    const pa = point();
    this.both(`let ${a} = ${pa.k}`, `PD ${a} = ${pa.c};`);
    if (r.chance(40)) this.both(`let ${b} = ${a}`, `PD ${b} = ${a};`);
    else { const pb = point(); this.both(`let ${b} = ${pb.k}`, `PD ${b} = ${pb.c};`); }
    this.both(`if ${a}.equals(view ${b}) { ${acc} = 1 }`, `if (pd_equal(${a}, ${b})) { ${acc} = 1; }`);
    this.both(`${acc} = ${acc} * 10 + ((${a}.compare(view ${b}) + 1) as i64)`,
      `${acc} = ${acc} * 10 + (pd_compare(${a}, ${b}) + 1);`);
    this.both(`if ${a}.equals(view ${b}) && ${a}.hash() == ${b}.hash() { ${acc} += 100 }`,
      `if (pd_equal(${a}, ${b})) { ${acc} += 100; }`);
    // Show text: the length of "PD(x: 1, y: -2)" checks the derived formatting of both widths.
    const s = this.name('text');
    this.both(`let ${s} = "{${a}}"`, `int ${s} = pd_show_length(${a});`);
    this.both(`${acc} = (${acc} * 7 + (${s}.byteLength as i64)) % ${M}`, `${acc} = (${acc} * 7 + ${s}) % ${M};`);
    // The derived Copy leaves the source usable.
    this.both(`let ${b}copy = ${a}`, `PD ${b}copy = ${a};`);
    this.both(`${acc} = (${acc} + ${a}.x - ${b}copy.x + (${a}.y as i64)) % ${M}`,
      `${acc} = (${acc} + ${a}.x - ${b}copy.x + (int64_t)${a}.y) % ${M};`);
  };

  // ---- const func -----------------------------------------------------------------------
  // The body uses only the parameters and a local: no calls, lists, structs or loans.
  P.constFunction = function () {
    const r = this.r;
    const f = this.name('cf');
    const saved = this.saveFn('i64');
    this.constCtx = true;
    this.both(`const func ${f}(a: i64, b: i64): i64 {`, `static int64_t ${f}(int64_t a, int64_t b) {`);
    this.indent += 1;
    this.push();
    this.param('a', 'i64');
    this.param('b', 'i64');
    this.both(`var r: i64 = (a - b) % ${M}`, `int64_t r = (a - b) % ${M};`);
    const rv = { k: 'r', c: 'r', t: 'i64', mut: true };
    this.declare(rv);
    for (let i = 0, n = 1 + r.int(3); i < n; i++) {
      const pick = r.int(3);
      if (pick === 0) this.normalized(rv, this.signed('i64', 2));
      else if (pick === 1) {
        const c = this.bool(1);
        this.both(`if ${c.k} {`, `if (${c.c}) {`);
        this.indent += 1; this.normalized(rv, this.signed('i64', 2)); this.indent -= 1;
        this.both(`} else {`, `} else {`);
        this.indent += 1; this.normalized(rv, this.signed('i64', 1)); this.indent -= 1;
        this.both(`}`, `}`);
      } else {
        const w = this.name('w'), limit = 1 + r.int(5);
        this.both(`var ${w}: i64 = 0`, `int64_t ${w} = 0;`);
        this.both(`while ${w} < ${limit} {`, `while (${w} < ${limit}) {`);
        this.indent += 1;
        this.both(`${w} += 1`, `${w} += 1;`);
        this.both(`r = (r * 3 + ${w}) % ${M}`, `r = (r * 3 + ${w}) % ${M};`);
        this.indent -= 1;
        this.both(`}`, `}`);
      }
    }
    this.pop();
    this.both(`return r`, `return r;`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.constCtx = false;
    this.restoreFn(saved);
    const x = r.int(2000) - 1000, y = r.int(2000) - 1000;
    const c = this.name('K');
    // A negative literal argument is written as a subtraction from zero.
    const lit = n => n < 0 ? `(0 - ${-n})` : `${n}`;
    this.both(`const ${c}: i64 = ${f}(${lit(x)}, ${lit(y)})`, `#define ${c} (${f}(${x}, ${y}))`);
    this.both(``, ``);
    this.fns.constFn.push(f);
    this.consts.push(c);
  };

  P.constCall = function () {
    if (!this.fns.constFn.length) return;
    const r = this.r;
    const acc = this.accumulator();
    const c = r.pick(this.consts), f = r.pick(this.fns.constFn);
    const a = this.signed('i64', 2), b = this.signed('i64', 2);
    this.both(`${acc} = (${c} + ${f}(${a.k} % ${M}, ${b.k} % ${M})) % ${M}`,
      `${acc} = (${c} + ${f}(${a.c} % ${M}, ${b.c} % ${M})) % ${M};`);
  };

  // ---- Attributes -----------------------------------------------------------------------
  P.attrCall = function () {
    const acc = this.accumulator();
    const e = this.signed('i64', 2);
    this.both(`unsafe { ${acc} = fzAbs(${e.k}) % ${M} }`, `${acc} = llabs(${e.c}) % ${M};`);
  };

  P.packedOp = function () {
    const r = this.r;
    const acc = this.accumulator();
    const n = this.name('pk');
    const a = this.byte(1), b = this.unsigned(1), c = r.int(60000);
    this.both(`var ${n} = Packed { a: ${a.k}, b: ((${b.k} & 65535) as u32), c: (${c} as u16) }`,
      `Packed ${n} = { ${a.c}, (uint32_t)(${b.c} & 65535), ${c} };`);
    this.both(`${n}.b = ${n}.b * (3 as u32) + (${n}.a as u32)`, `${n}.b = ${n}.b * 3u + (uint32_t)${n}.a;`);
    this.both(`${acc} = ((${n}.b as i64) + (${n}.c as i64) - (${n}.a as i64)) % ${M}`,
      `${acc} = ((int64_t)${n}.b + (int64_t)${n}.c - (int64_t)${n}.a) % ${M};`);
  };

  // ---- VRP: provable bounds and wrapping arithmetic -------------------------------------
  P.boundsProof = function () {
    const r = this.r;
    if (!this.vars(v => v.t === 'LI').length || r.chance(30)) this.declareList();
    const l = r.pick(this.vars(v => v.t === 'LI'));
    const acc = this.accumulator();
    const i = this.name('i');
    const pick = r.int(3);
    if (pick === 0) {
      this.both(`for ${i} in 0..${l.k}.length {`, `for (uint64_t ${i} = 0; ${i} < ${l.c}.n; ${i}++) {`);
      this.both(`    ${acc} = (${acc} * 5 + ${l.k}[${i}]) % ${M}`, `    ${acc} = (${acc} * 5 + ${l.c}.d[${i}]) % ${M};`);
      this.both(`}`, `}`);
    } else if (pick === 1) {
      const u = this.unsigned(1);
      this.both(`let ${i}: u64 = ${u.k} % 8`, `uint64_t ${i} = ${u.c} % 8;`);
      this.both(`if ${i} < ${l.k}.length { ${acc} = ${l.k}[${i}] } else { ${acc} = 0 - 1 }`,
        `if (${i} < ${l.c}.n) { ${acc} = ${l.c}.d[${i}]; } else { ${acc} = -1; }`);
    } else {
      this.both(`var ${i}: u64 = ${l.k}.length`, `uint64_t ${i} = ${l.c}.n;`);
      this.both(`while ${i} > 0 {`, `while (${i} > 0) {`);
      this.both(`    ${i} -= 1`, `    ${i} -= 1;`);
      this.both(`    ${acc} = (${acc} * 3 + ${l.k}[${i}]) % ${M}`, `    ${acc} = (${acc} * 3 + ${l.c}.d[${i}]) % ${M};`);
      this.both(`}`, `}`);
    }
  };

  P.wrapping = function () {
    const r = this.r;
    const acc = this.accumulator();
    const t = r.pick(['i64', 'i32', 'u8', 'u64']);
    const n = this.name('wrap');
    const start = { i64: '9223372036854775000', i32: '2147483000', u8: '250', u64: '18446744073709551000' }[t];
    const C = { i64: 'int64_t', i32: 'int32_t', u8: 'uint8_t', u64: 'uint64_t' }[t];
    const U = { i64: 'uint64_t', i32: 'uint32_t', u8: 'uint8_t', u64: 'uint64_t' }[t];
    const cstart = { i64: '(int64_t)9223372036854775000ULL', i32: '2147483000', u8: '250', u64: '18446744073709551000ULL' }[t];
    this.both(`var ${n}: ${t} = ${start}`, `${C} ${n} = ${cstart};`);
    for (let i = 0, k = 1 + r.int(3); i < k; i++) {
      const op = r.pick(['+', '-', '*']);
      const v = 1 + r.int(t === 'u8' ? 200 : 100000);
      this.both(`${n} = ${n} ${op} (${v} as ${t})`, `${n} = (${C})((${U})${n} ${op} (${U})${v});`);
    }
    if (t === 'u8') this.both(`${acc} = (${n} as i64)`, `${acc} = (int64_t)${n};`);
    else if (t === 'i64') this.both(`${acc} = ${n} % ${M}`, `${acc} = ${n} % ${M};`);
    else this.both(`${acc} = ((${n} % (${M} as ${t})) as i64)`, `${acc} = (int64_t)(${n} % ${M});`);
  };

  // ---- FrameArena -----------------------------------------------------------------------
  P.arenaInts = function () {
    const r = this.r;
    const acc = this.accumulator();
    const a = this.name('arena'), n = this.name('arenaN');
    const cap = r.int(5), pushes = r.int(7);
    this.both(`var ${a} = pool.frameArena<i64>(${cap})`, `int64_t ${a}[8]; uint64_t ${n} = 0;`);
    for (let i = 0; i < pushes; i++) {
      const e = this.signed('i64', 1);
      const tmp = this.name('t');
      this.both(`let ${tmp}: i64 = ${e.k} % ${M}`, `int64_t ${tmp} = ${e.c} % ${M};`);
      this.both(`if ${a}.tryPush(${tmp}).isErr() { ${acc} += 1 }`,
        `if (${n} == ${cap}) { ${acc} += 1; } else { ${a}[${n}++] = ${tmp}; }`);
    }
    const ix = r.int(4), val = r.int(1000);
    this.both(`if (${ix} as u64) < ${a}.count() {`, `if (${ix} < ${n}) {`);
    const w = this.name('slots');
    this.both(`    var ${w} = ${a}.writeSlice()`, ``);
    this.both(`    ${w}[${ix}] = ${val}`, `    ${a}[${ix}] = ${val};`);
    this.both(`}`, `}`);
    const view = this.name('view'), i = this.name('i');
    this.both(`let ${view} = ${a}.readSlice()`, ``);
    this.both(`for ${i} in 0..${view}.length { ${acc} = (${acc} * 3 + ${view}[${i}]) % ${M} }`,
      `for (uint64_t ${i} = 0; ${i} < ${n}; ${i}++) { ${acc} = (${acc} * 3 + ${a}[${i}]) % ${M}; }`);
    this.both(`${acc} = (${acc} + (${a}.count() as i64) * 10 + (${a}.capacity() as i64)) % ${M}`,
      `${acc} = (${acc} + (int64_t)${n} * 10 + ${cap}) % ${M};`);
    this.both(`${a}.reset()`, `${n} = 0;`);
    this.both(`if ${a}.tryPush(${acc}).isErr() { ${acc} += 1000 }`,
      `if (${n} == ${cap}) { ${acc} += 1000; } else { ${a}[${n}++] = ${acc}; }`);
    this.both(`${acc} = (${acc} + (${a}.count() as i64)) % ${M}`, `${acc} = (${acc} + (int64_t)${n}) % ${M};`);
  };

  P.arenaStrings = function () {
    const r = this.r;
    const acc = this.accumulator();
    const a = this.name('arena'), n = this.name('arenaN'), lens = this.name('lens');
    const cap = r.int(4), pushes = r.int(6);
    this.both(`var ${a} = pool.frameArena<String>(${cap})`, `int ${lens}[8]; uint64_t ${n} = 0;`);
    const push = () => {
      const len = r.int(12);
      const text = 'abcdefghijkl'.slice(0, len);
      const u = this.name('stored'), s = this.name('rejected');
      const pad = '    '.repeat(this.indent);
      this.kon.push(pad + `match ${a}.tryPush(String("${text}")) {`);
      this.kon.push(pad + `    ok(${u}) => { ${acc} += 1 }`);
      this.kon.push(pad + `    err(${s}) => { ${acc} = (${acc} + (${s}.byteLength as i64) * 10) % ${M} }`);
      this.kon.push(pad + `}`);
      this.c.push(pad + `if (${n} < ${cap}) { ${lens}[${n}++] = ${len}; ${acc} += 1; } else { ${acc} = (${acc} + ${len} * 10) % ${M}; }`);
    };
    for (let i = 0; i < pushes; i++) push();
    if (this.has('arenaview')) {
      const view = this.name('view'), i = this.name('i');
      this.both(`let ${view} = ${a}.readSlice()`, ``);
      this.both(`for ${i} in 0..${view}.length { ${acc} = (${acc} * 3 + (${view}[${i}].byteLength as i64)) % ${M} }`,
        `for (uint64_t ${i} = 0; ${i} < ${n}; ${i}++) { ${acc} = (${acc} * 3 + ${lens}[${i}]) % ${M}; }`);
    }
    if (r.chance(60)) {
      this.both(`${a}.reset()`, `${n} = 0;`);
      push();
    }
    this.both(`${acc} = (${acc} + (${a}.count() as i64)) % ${M}`, `${acc} = (${acc} + (int64_t)${n}) % ${M};`);
  };

  // ---- Async frames and cancellation ----------------------------------------------------
  // Each Delay(left) is pending `left` times. A frame completes after 1 + (the sum of the lefts of
  // the awaits it reaches) polls, nested frames included; the C mirror counts them in `*pend`.
  P.asyncJob = function () {
    const r = this.r;
    const f = this.name('job');
    const child = this.jobs.length && r.chance(40) ? r.pick(this.jobs) : null;
    const awaits = 1 + r.int(3);
    this.both(`async func ${f}(src: List<i64>, k: i64): i64 {`,
      `static int64_t ${f}(LI src, int64_t k, int64_t *pend) {`);
    this.indent += 1;
    this.both(`var items: List<i64> = list[k % ${M}]`, `LI items = li_new(k % ${M});`);
    this.both(`for i in 0..src.length { items.add(src[i]) }`, `for (uint64_t i = 0; i < src.n; i++) li_add(&items, src.d[i]);`);
    this.both(`var total: i64 = k`, `int64_t total = k;`);
    for (let w = 0; w < awaits; w++) {
      const left = r.int(4), mul = 1 + r.int(9);
      const a = `a${w}`;
      if (child && w === awaits - 1) {
        this.both(`let ${a}: i64 = await ${child}(list[total % ${M}, ${mul}], total % ${M})`,
          `int64_t ${a} = ${child}(li_pair(total % ${M}, ${mul}), total % ${M}, pend);`);
      } else {
        this.both(`let ${a}: i64 = await delay(${left}, (total * ${mul}) % ${M})`,
          `*pend += ${left}; int64_t ${a} = (total * ${mul}) % ${M};`);
      }
      this.both(`items.add(${a})`, `li_add(&items, ${a});`);
      this.both(`for i in 0..items.length { total = (total * 3 + items[i]) % ${M} }`,
        `for (uint64_t i = 0; i < items.n; i++) total = (total * 3 + items.d[i]) % ${M};`);
      if (w < awaits - 1 && r.chance(30)) {
        const limit = r.int(30000) - 15000;
        this.both(`if total > ${limit} { return (total + 1) % ${M} }`, `if (total > ${limit}) return (total + 1) % ${M};`);
      }
    }
    this.both(`return (total + (items.length as i64)) % ${M}`, `return (total + (int64_t)items.n) % ${M};`);
    this.indent -= 1;
    this.both(`}`, `}`);
    // A driver polls at most `limit` times, then drops the frame, which cancels it.
    const d = this.name('drive');
    this.both(`func ${d}(limit: i64, src: List<i64>, k: i64): i64 {`, `static int64_t ${d}(int64_t limit, LI src, int64_t k) {`);
    this.indent += 1;
    const kon = [
      `var cx = future.context()`,
      `var frame = some(${f}(take src, k))`,
      `var polls: i64 = 0`,
      `while polls < limit {`,
      `    polls += 1`,
      `    match take frame {`,
      `        some(current) => {`,
      `            match (take current).poll(edit cx) {`,
      `                future.Poll.Pending(next) => { frame = some(take next) }`,
      `                future.Poll.Ready(value) => { return value * 100 + polls }`,
      `            }`,
      `        }`,
      `        none => { return 0 - 7 }`,
      `    }`,
      `}`,
      `return 0 - polls`,
    ];
    const pad = '    '.repeat(this.indent);
    for (const line of kon) this.kon.push(pad + line);
    this.c.push(pad + `int64_t pend = 0; int64_t v = ${f}(src, k, &pend);`);
    this.c.push(pad + `if (limit >= pend + 1) return v * 100 + pend + 1;`);
    this.c.push(pad + `return limit > 0 ? -limit : 0;`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.jobs.push(f);
    this.drivers.push(d);
  };

  P.asyncDrive = function () {
    if (!this.drivers.length) return;
    const r = this.r;
    const acc = this.accumulator();
    const d = r.pick(this.drivers);
    const limit = r.int(10);
    const a = this.signed('i64', 1), b = this.signed('i64', 1);
    const l = this.name('l');
    this.both(`var ${l} = list[${a.k} % ${M}]`, `LI ${l} = li_new(${a.c} % ${M});`);
    this.both(`${acc} = ${d}(${limit}, take ${l}, ${b.k} % ${M}) % ${M}`, `${acc} = ${d}(${limit}, ${l}, ${b.c} % ${M}) % ${M};`);
  };

  // ---- Terminal trap ---------------------------------------------------------------------
  // The prefix is flushed first, because a trap does not flush buffered output.
  P.trapTail = function () {
    const r = this.r;
    if (!this.has('trap') || !r.chance(25)) return null;
    const kind = r.pick(['bounds', 'divide', 'unwrap']);
    this.used.add('trap');
    this.both(`unsafe { let flushed = _flushall() }`, `return 0;`);
    if (kind === 'bounds') {
      this.both(`var trapList = list[seed]`, ``);
      this.both(`let trapIndex: u64 = trapList.length + ((seed & 1) as u64)`, ``);
      this.both(`show(trapList[trapIndex])`, ``);
    } else if (kind === 'divide') {
      this.both(`let trapZero: i64 = seed - seed`, ``);
      this.both(`show(100 / trapZero)`, ``);
    } else {
      this.both(`var trapOption: Option<i64> = none`, ``);
      this.both(`if seed > 100000 { trapOption = some(seed) }`, ``);
      this.both(`show(trapOption.unwrap())`, ``);
    }
    return kind;
  };

  // ---- Program-level items -----------------------------------------------------------------
  P.featureFunctions = function () {
    if (this.has('constfn')) for (let i = 0, n = 1 + this.r.int(2); i < n; i++) this.constFunction();
    if (this.has('async')) for (let i = 0, n = 1 + this.r.int(3); i < n; i++) this.asyncJob();
  };
}

function preludes(features) {
  const has = f => features.has(f);
  const kon = [], c = [];
  const imports = [];
  if (has('async')) imports.push('import "std/future.kon" as future');
  if (has('arena')) imports.push('import "std/pool.kon" as pool');
  if (has('iter')) {
    kon.push(`struct Counter implements Iterator<i64> {
    cursor: i64
    limit: i64
    step: i64

    func next(edit self): Option<i64> {
        if self.cursor >= self.limit { return none }
        let value = self.cursor
        self.cursor += self.step
        return some(value)
    }
}
`);
  }
  if (has('genum') || has('derive')) {
    if (has('genum') && has('derive')) {
      kon.push(`enum Pick<T> derive(Copy, Equal, Hash, Order) where T: Copy + Equal + Hash + Order {`);
    } else kon.push(`enum Pick<T> {`);
    kon.push(`    Both(T, T)\n    One(T)\n    Nothing\n}\n`);
    c.push(`typedef struct { int tag; int64_t a, b; } PK;
static PK pk_make(int tag, int64_t a, int64_t b) { PK p = { tag, a, b }; return p; }
static bool pk_equal(PK x, PK y) { return x.tag == y.tag && (x.tag == 2 || x.a == y.a) && (x.tag != 0 || x.b == y.b); }
static int cmp64(int64_t x, int64_t y) { return x < y ? -1 : x > y ? 1 : 0; }
static int pk_compare(PK x, PK y) {
    if (x.tag != y.tag) return cmp64(x.tag, y.tag);
    if (x.tag == 2) return 0;
    int c = cmp64(x.a, y.a);
    if (c != 0 || x.tag == 1) return c;
    return cmp64(x.b, y.b);
}`);
  }
  if (has('derive')) {
    kon.push(`struct PD derive(Copy, Equal, Hash, Order, Show) {
    x: i64
    y: i32
}
`);
    c.push(`typedef struct { int64_t x; int32_t y; } PD;
static bool pd_equal(PD p, PD q) { return p.x == q.x && p.y == q.y; }
static int pd_compare(PD p, PD q) { return p.x != q.x ? (p.x < q.x ? -1 : 1) : p.y != q.y ? (p.y < q.y ? -1 : 1) : 0; }
static int pd_show_length(PD p) { return snprintf(NULL, 0, "PD(x: %lld, y: %d)", (long long)p.x, (int)p.y); }`);
  }
  if (has('attr')) {
    kon.push(`@link_name("llabs")
extern "C" func fzAbs(x: i64): i64
`);
  }
  if (has('packed')) {
    kon.push(`@packed
struct Packed implements Copy {
    a: u8
    b: u32
    c: u16
}
`);
    c.push(`typedef struct __attribute__((packed)) { uint8_t a; uint32_t b; uint16_t c; } Packed;`);
  }
  if (has('trap')) kon.push(`extern "C" func _flushall(): i32\n`);
  if (has('async')) {
    kon.push(`struct Delay implements future.Future<i64> {
    left: i64
    value: i64

    func poll(take self, cx: edit future.Context): future.Poll<i64, Delay> {
        if self.left == 0 { return future.Poll<i64, Delay>.Ready(self.value) }
        future.yieldNow(edit cx)
        return future.Poll<i64, Delay>.Pending(Delay { left: self.left - 1, value: self.value })
    }
}

func delay(left: i64, value: i64): Delay { return Delay { left: left, value: value } }
`);
    c.push(`static LI li_pair(int64_t a, int64_t b) { LI l = li_new(a); li_add(&l, b); return l; }`);
  }
  return {
    imports: imports.length ? imports.join('\n') + '\n\n' : '',
    kon: kon.length ? kon.join('\n') + '\n' : '',
    c: c.length ? c.join('\n') + '\n\n' : '',
  };
}

module.exports = { FEATURES, PROBES, M, install, preludes, functionAttributes };
