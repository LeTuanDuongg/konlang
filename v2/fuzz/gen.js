// Generates a random program twice, in canonical V2 and in C, with the same meaning.
// All values stay within about +/-32767, so no operation overflows, divides by zero or leaves bounds:
// any difference in printed output is a compiler bug (or a bug here, which the C -O0/-O2 check helps catch).
// generate(seed, skip) returns {kon, c, statements}; statement ids in `skip` are left out, for reduction.
'use strict';
const extra = require('./features.js');

const M = 32749;
const C_TYPE = { i64: 'int64_t', i32: 'int32_t', u64: 'uint64_t', u8: 'uint8_t' };

class Rng {
  constructor(seed) { this.s = (seed * 2654435761 + 12345) >>> 0; }
  next() { this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0; return this.s >>> 8; }
  int(n) { return this.next() % n; }
  pick(list) { return list[this.int(list.length)]; }
  chance(p) { return this.int(100) < p; }
}

class Gen {
  constructor(seed, skip, features) {
    this.r = new Rng(seed);
    this.skip = skip || new Set();
    this.features = features || new Set();
    // Statement-level feature kinds; `trap` only shapes the end of main.
    this.featureKinds = [...this.features].filter(f => f !== 'trap');
    this.constCtx = false;
    this.consts = [];
    this.jobs = [];
    this.drivers = [];
    this.used = new Set();
    this.nextId = 0;
    this.nextName = 0;
    this.kon = [];
    this.c = [];
    this.indent = 0;
    this.scopes = [];
    this.loops = [];
    this.fns = { pure: [], bump: [], listFn: [], opt: [], tryer: [], takeFn: [], constFn: [] };
    this.returnType = null;
    this.depth = 0;
  }

  name(prefix) { this.nextName += 1; return prefix + this.nextName; }
  both(k, c) {
    const pad = '    '.repeat(this.indent);
    this.kon.push(pad + k);
    this.c.push(pad + (c === undefined ? k : c));
  }

  // ---- Scopes --------------------------------------------------------------------------
  push(kind) { this.scopes.push({ kind: kind || 'block', vars: [], defers: [] }); }
  pop() { const s = this.scopes.pop(); this.runDefers(s); }
  runDefers(scope) {
    for (let i = scope.defers.length - 1; i >= 0; i--) this.c.push('    '.repeat(this.indent) + scope.defers[i]);
  }
  declare(v) { this.scopes[this.scopes.length - 1].vars.push(v); }
  vars(filter) {
    const out = [];
    for (const s of this.scopes) for (const v of s.vars) if (filter(v)) out.push(v);
    return out;
  }
  ints(t) { return this.vars(v => v.t === t); }
  mutableInts(t) { return this.vars(v => v.t === t && v.mut); }

  // ---- Expressions: {k, c} in both languages, parenthesized --------------------------------
  lit(t, n) { return { k: `(${n} as ${t})`, c: `((${C_TYPE[t]})${n})` }; }

  signed(t, d) {
    const r = this.r;
    const vs = this.ints(t);
    if (d <= 0 || r.chance(25)) {
      if (vs.length && r.chance(70)) { const v = r.pick(vs); return { k: v.k, c: v.c }; }
      return this.lit(t, r.int(2000) - 1000);
    }
    const a = this.signed(t, d - 1);
    const b = this.signed(t, d - 1);
    const pick = r.int(15);
    const wrap = (k, c) => ({ k: `(${k} % ${M})`, c: `(${c} % ${M})` });
    if (pick === 0) return wrap(`(${a.k} + ${b.k})`, `(${a.c} + ${b.c})`);
    if (pick === 1) return wrap(`(${a.k} - ${b.k})`, `(${a.c} - ${b.c})`);
    if (pick === 2) return wrap(`(${a.k} * ${b.k})`, `(${a.c} * ${b.c})`);
    if (pick === 3) return { k: `(${a.k} / (${b.k} | 1))`, c: `(${a.c} / (${b.c} | 1))` };
    if (pick === 4) return { k: `(${a.k} % (${b.k} | 1))`, c: `(${a.c} % (${b.c} | 1))` };
    if (pick === 5) return { k: `(${a.k} & ${b.k})`, c: `(${a.c} & ${b.c})` };
    if (pick === 6) return { k: `(${a.k} | ${b.k})`, c: `(${a.c} | ${b.c})` };
    if (pick === 7) return { k: `(${a.k} ^ ${b.k})`, c: `(${a.c} ^ ${b.c})` };
    if (pick === 8) { const s = r.int(8); return { k: `(${a.k} >> (${s} as ${t}))`, c: `(${a.c} >> ${s})` }; }
    if (pick === 9) { const s = r.int(8); return { k: `((${a.k} & 255) << (${s} as ${t}))`, c: `((${a.c} & 255) << ${s})` }; }
    if (pick === 10) return { k: `(-${a.k})`, c: `(-${a.c})` };
    if (pick === 11) {
      const other = t === 'i64' ? 'i32' : 'i64';
      const e = this.signed(other, d - 1);
      return { k: `(${e.k} as ${t})`, c: `((${C_TYPE[t]})${e.c})` };
    }
    if (pick === 12) { const e = this.unsigned(d - 1); return { k: `(${e.k} as ${t})`, c: `((${C_TYPE[t]})${e.c})` }; }
    if (pick === 13) { const e = this.byte(d - 1); return { k: `(${e.k} as ${t})`, c: `((${C_TYPE[t]})${e.c})` }; }
    return this.place(t, d);
  }

  // A read of a field or list element, or a call, when one is available.
  place(t, d) {
    const r = this.r;
    if (t === 'i64') {
      if (!this.constCtx && this.fns.constFn.length && r.chance(15)) {
        if (r.chance(50)) { const k = r.pick(this.consts); return { k, c: k }; }
        const f = r.pick(this.fns.constFn);
        const a = this.signed('i64', Math.max(d - 1, 0)), b = this.signed('i64', Math.max(d - 1, 0));
        return { k: `${f}(${a.k}, ${b.k})`, c: `${f}(${a.c}, ${b.c})` };
      }
      const structs = this.vars(v => v.t === 'S');
      if (structs.length && r.chance(40)) {
        const s = r.pick(structs);
        if (r.chance(30)) return { k: `(${s.k}.inner.y)`, c: `(${s.c}.inner.y)` };
        if (r.chance(30)) return { k: `(${s.k}.total())`, c: `S_total(&${s.c})` };
        return { k: `(${s.k}.a)`, c: `(${s.c}.a)` };
      }
      const lists = this.vars(v => v.t === 'LI');
      if (lists.length && r.chance(50)) {
        const l = r.pick(lists);
        const i = this.unsigned(1);
        return { k: `(${l.k}[${i.k} % ${l.k}.length])`, c: `(${l.c}.d[${i.c} % ${l.c}.n])` };
      }
      if (!this.constCtx && this.fns.pure.length && d > 0 && r.chance(60)) {
        const f = r.pick(this.fns.pure);
        const a = this.signed('i64', d - 1), b = this.signed('i64', d - 1);
        return { k: `${f}(${a.k}, ${b.k})`, c: `${f}(${a.c}, ${b.c})` };
      }
    }
    if (t === 'i32') {
      const structs = this.vars(v => v.t === 'S');
      if (structs.length) { const s = r.pick(structs); return { k: `(${s.k}.b)`, c: `(${s.c}.b)` }; }
    }
    return this.lit(t, r.int(100));
  }

  unsigned(d) {
    const r = this.r;
    const vs = this.ints('u64');
    if (d <= 0 || r.chance(25)) {
      if (vs.length && r.chance(70)) { const v = r.pick(vs); return { k: v.k, c: v.c }; }
      return this.lit('u64', r.int(5000));
    }
    const a = this.unsigned(d - 1);
    const b = this.unsigned(d - 1);
    const pick = r.int(10);
    if (pick === 0) return { k: `((${a.k} + ${b.k}) & 65535)`, c: `((${a.c} + ${b.c}) & 65535)` };
    if (pick === 1) return { k: `((${a.k} * ${b.k}) & 65535)`, c: `((${a.c} * ${b.c}) & 65535)` };
    if (pick === 2) return { k: `(${a.k} ^ ${b.k})`, c: `(${a.c} ^ ${b.c})` };
    if (pick === 3) return { k: `(${a.k} & ${b.k})`, c: `(${a.c} & ${b.c})` };
    if (pick === 4) return { k: `(${a.k} | ${b.k})`, c: `(${a.c} | ${b.c})` };
    if (pick === 5) { const s = r.int(8); return { k: `(${a.k} >> (${s} as u64))`, c: `(${a.c} >> ${s})` }; }
    if (pick === 6) return { k: `(${a.k} % (${b.k} | 1))`, c: `(${a.c} % (${b.c} | 1))` };
    if (pick === 7) return { k: `(${a.k} / (${b.k} | 1))`, c: `(${a.c} / (${b.c} | 1))` };
    if (pick === 8) {
      const e = this.signed('i64', d - 1);
      return { k: `(((${e.k} % 1000) + 1000) as u64)`, c: `((uint64_t)((${e.c} % 1000) + 1000))` };
    }
    const lists = this.vars(v => v.t === 'LI');
    if (lists.length) { const l = r.pick(lists); return { k: `(${l.k}.length)`, c: `(${l.c}.n)` }; }
    return a;
  }

  byte(d) {
    const r = this.r;
    const vs = this.ints('u8');
    if (d <= 0 || r.chance(30)) {
      if (vs.length && r.chance(70)) { const v = r.pick(vs); return { k: v.k, c: v.c }; }
      return this.lit('u8', r.int(256));
    }
    const e = this.unsigned(d - 1);
    return { k: `((${e.k} & 255) as u8)`, c: `((uint8_t)(${e.c} & 255))` };
  }

  expr(t, d) {
    if (t === 'u64') return this.unsigned(d);
    if (t === 'u8') return this.byte(d);
    return this.signed(t, d);
  }

  bool(d) {
    const r = this.r;
    const bools = this.ints('bool');
    if (bools.length && r.chance(15)) { const v = r.pick(bools); return { k: v.k, c: v.c }; }
    if (d > 0 && r.chance(35)) {
      const a = this.bool(d - 1), b = this.bool(d - 1);
      const pick = r.int(3);
      if (pick === 0) return { k: `(${a.k} && ${b.k})`, c: `(${a.c} && ${b.c})` };
      if (pick === 1) return { k: `(${a.k} || ${b.k})`, c: `(${a.c} || ${b.c})` };
      return { k: `(!${a.k})`, c: `(!${a.c})` };
    }
    const counters = this.mutableInts('i64');
    if (!this.constCtx && d >= 0 && this.fns.bump.length && counters.length && r.chance(25)) {
      const f = r.pick(this.fns.bump), v = r.pick(counters), n = r.int(9);
      return { k: `${f}(edit ${v.k}, (${n} as i64))`, c: `${f}(&${v.c}, ${n})` };
    }
    const t = r.pick(['i64', 'i64', 'i32', 'u64', 'u8']);
    const a = this.expr(t, 1), b = this.expr(t, 1);
    const op = r.pick(['<', '<=', '>', '>=', '==', '!=']);
    return { k: `(${a.k} ${op} ${b.k})`, c: `(${a.c} ${op} ${b.c})` };
  }

  // ---- Statements --------------------------------------------------------------------------
  // A statement whose id is in `skip` is generated, consuming randomness, but not kept.
  stmt(fn, droppable) {
    this.nextId += 1;
    const id = this.nextId;
    if (droppable && this.skip.has(id)) {
      const k = this.kon.length, c = this.c.length;
      const scopes = this.scopes.map(s => ({ vars: s.vars.length, defers: s.defers.length }));
      fn();
      this.kon.length = k; this.c.length = c;
      this.scopes.forEach((s, i) => { s.vars.length = scopes[i].vars; s.defers.length = scopes[i].defers; });
      return;
    }
    fn();
  }

  normalized(v, e) {
    if (v.t === 'i64' || v.t === 'i32') {
      this.both(`${v.k} = ${e.k} % ${M}`, `${v.c} = ${e.c} % ${M};`);
    } else if (v.t === 'u64') {
      this.both(`${v.k} = ${e.k} & 65535`, `${v.c} = ${e.c} & 65535;`);
    } else {
      this.both(`${v.k} = ${e.k}`, `${v.c} = ${e.c};`);
    }
  }

  block(budget) {
    this.indent += 1;
    this.push();
    this.statements(budget);
    this.pop();
    this.indent -= 1;
  }

  statements(budget) {
    for (let i = 0; i < budget; i++) this.statement();
  }

  statement() {
    const r = this.r;
    this.depth += 1;
    if (this.featureKinds.length && this.depth <= 3 && r.chance(20)) {
      this.stmt(() => this.featureStatement(), true);
      this.depth -= 1;
      return;
    }
    const pick = r.int(this.depth > 3 ? 12 : 24);
    if (pick < 3) this.declareInt();
    else if (pick < 6) this.stmt(() => this.assign(), true);
    else if (pick < 8) this.stmt(() => this.compound(), true);
    else if (pick === 8) this.declareStruct();
    else if (pick === 9) this.declareList();
    else if (pick === 10) this.stmt(() => this.structOp(), true);
    else if (pick === 11) this.stmt(() => this.listOp(), true);
    else if (pick < 15) this.stmt(() => this.ifElse(), true);
    else if (pick < 17) this.stmt(() => this.whileLoop(), true);
    else if (pick < 19) this.stmt(() => this.forLoop(), true);
    else if (pick === 19) this.stmt(() => this.enumMatch(), true);
    else if (pick === 20) this.stmt(() => this.optionMatch(), true);
    else if (pick === 21) this.stmt(() => this.deferred(), true);
    else if (pick === 22) this.stmt(() => this.exitStatement(), true);
    else this.stmt(() => this.callStatement(), true);
    this.depth -= 1;
  }

  declareInt() {
    const r = this.r;
    const t = r.pick(['i64', 'i64', 'i64', 'i32', 'u64', 'u8', 'bool']);
    const n = this.name('v');
    if (t === 'bool') {
      const e = this.bool(1);
      this.both(`var ${n} = ${e.k}`, `bool ${n} = ${e.c};`);
    } else {
      const e = this.expr(t, 2);
      if (t === 'u8') this.both(`var ${n}: u8 = ${e.k}`, `uint8_t ${n} = ${e.c};`);
      else if (t === 'u64') this.both(`var ${n}: u64 = ${e.k} & 65535`, `uint64_t ${n} = ${e.c} & 65535;`);
      else this.both(`var ${n}: ${t} = ${e.k} % ${M}`, `${C_TYPE[t]} ${n} = ${e.c} % ${M};`);
    }
    this.declare({ k: n, c: n, t, mut: true });
  }

  assign() {
    const r = this.r;
    const t = r.pick(['i64', 'i64', 'i32', 'u64', 'u8']);
    const vs = this.mutableInts(t);
    if (!vs.length) return;
    this.normalized(r.pick(vs), this.expr(t, 3));
  }

  compound() {
    const r = this.r;
    const vs = this.mutableInts('i64');
    if (!vs.length) return;
    const v = r.pick(vs);
    const e = this.signed('i64', 2);
    const op = r.pick(['+=', '-=', '*=', '&=', '|=', '^=']);
    this.both(`${v.k} ${op} ${e.k}`, `${v.c} ${op} ${e.c};`);
    this.both(`${v.k} %= ${M}`, `${v.c} %= ${M};`);
  }

  declareStruct() {
    const n = this.name('s');
    const a = this.signed('i64', 1), b = this.signed('i32', 1), c = this.byte(1), y = this.signed('i64', 1);
    this.both(`var ${n} = S { a: ${a.k} % ${M}, b: ${b.k} % ${M}, c: ${c.k}, inner: Inner { y: ${y.k} % ${M} } }`,
      `S ${n} = { ${a.c} % ${M}, ${b.c} % ${M}, ${c.c}, { ${y.c} % ${M} } };`);
    this.declare({ k: n, c: n, t: 'S', mut: true });
  }

  declareList() {
    const n = this.name('l');
    const a = this.signed('i64', 1);
    this.both(`var ${n} = list[${a.k} % ${M}]`, `LI ${n} = li_new(${a.c} % ${M});`);
    const extra = this.r.int(6);
    for (let i = 0; i < extra; i++) {
      const e = this.signed('i64', 1);
      this.both(`${n}.add(${e.k} % ${M})`, `li_add(&${n}, ${e.c} % ${M});`);
    }
    this.declare({ k: n, c: n, t: 'LI', mut: true });
  }

  structOp() {
    const r = this.r;
    const ss = this.vars(v => v.t === 'S');
    if (!ss.length) return;
    const s = r.pick(ss);
    const t = this.name('t');
    const pick = r.int(6);
    const e = this.signed('i64', 2);
    this.both(`let ${t}: i64 = ${e.k} % ${M}`, `int64_t ${t} = ${e.c} % ${M};`);
    if (pick === 0) this.both(`${s.k}.a = ${t}`, `${s.c}.a = ${t};`);
    else if (pick === 1) this.both(`${s.k}.inner.y = ${t}`, `${s.c}.inner.y = ${t};`);
    else if (pick === 2) this.both(`${s.k}.b = (${t} as i32)`, `${s.c}.b = (int32_t)${t};`);
    else if (pick === 3) this.both(`${s.k}.bump(${t})`, `S_bump(&${s.c}, ${t});`);
    else if (pick === 4) {
      // A copy must not share anything with its source.
      const n = this.name('s');
      this.both(`var ${n} = ${s.k}`, `S ${n} = ${s.c};`);
      this.both(`${n}.a = ${t}`, `${n}.a = ${t};`);
      this.declare({ k: n, c: n, t: 'S', mut: true });
    } else {
      this.both(`${s.k}.c = (((${t} & 255) as u8))`, `${s.c}.c = (uint8_t)(${t} & 255);`);
    }
  }

  listOp() {
    const r = this.r;
    const ls = this.vars(v => v.t === 'LI');
    if (!ls.length) return;
    const l = r.pick(ls);
    const pick = r.int(6);
    const e = this.signed('i64', 2);
    if (pick === 0) {
      this.both(`${l.k}.add(${e.k} % ${M})`, `li_add(&${l.c}, ${e.c} % ${M});`);
      return;
    }
    const ix = this.name('i');
    const u = this.unsigned(1);
    this.both(`let ${ix}: u64 = ${u.k} % ${l.k}.length`, `uint64_t ${ix} = ${u.c} % ${l.c}.n;`);
    if (pick === 1) {
      this.both(`${l.k}[${ix}] = ${e.k} % ${M}`, `${l.c}.d[${ix}] = ${e.c} % ${M};`);
    } else if (pick === 2) {
      this.both(`${l.k}[${ix}] += ${e.k}`, `${l.c}.d[${ix}] += ${e.c};`);
      this.both(`${l.k}[${ix}] %= ${M}`, `${l.c}.d[${ix}] %= ${M};`);
    } else if (pick === 3 && this.fns.listFn.length) {
      const f = r.pick(this.fns.listFn);
      // The value expression can read the list. Evaluate it before the
      // explicit edit loan is active, in both variants of the program.
      const value = this.name('argument');
      this.both(`let ${value}: i64 = ${e.k} % ${M}`, `int64_t ${value} = ${e.c} % ${M};`);
      this.both(`${f}(edit ${l.k}, ${value})`, `${f}(&${l.c}, ${value});`);
    } else if (pick === 4) {
      // Pop, but never below one element, since other statements index the list.
      this.both(`if ${l.k}.length > 1 {`, `if (${l.c}.n > 1) {`);
      this.indent += 1;
      const g = this.name('g');
      this.both(`let ${g} = ${l.k}.pop()`, `int64_t ${g} = li_pop(&${l.c});`);
      this.both(`match ${g} {`, `{`);
      this.indent += 1;
      const n = this.name('n');
      const vs = this.mutableInts('i64');
      if (vs.length) {
        const v = r.pick(vs);
        this.both(`some(${n}) => { ${v.k} = (${v.k} + ${n}) % ${M} }`, `${v.c} = (${v.c} + ${g}) % ${M};`);
      } else {
        this.both(`some(${n}) => { }`, `(void)${g};`);
      }
      this.kon.push('    '.repeat(this.indent) + `none => { }`);
      this.indent -= 1;
      this.both(`}`, `}`);
      this.indent -= 1;
      this.both(`}`, `}`);
    } else {
      this.both(`${l.k}[${ix}] = ${l.k}[${ix}]`, `${l.c}.d[${ix}] = ${l.c}.d[${ix}];`);
    }
  }

  ifElse() {
    const r = this.r;
    const c = this.bool(2);
    this.both(`if ${c.k} {`, `if (${c.c}) {`);
    this.block(1 + r.int(3));
    if (r.chance(50)) {
      this.both(`} else {`, `} else {`);
      this.block(1 + r.int(3));
    }
    this.both(`}`, `}`);
  }

  whileLoop() {
    const r = this.r;
    const w = this.name('w');
    const limit = 1 + r.int(6);
    this.both(`var ${w}: i64 = 0`, `int64_t ${w} = 0;`);
    this.both(`while ${w} < ${limit} {`, `while (${w} < ${limit}) {`);
    this.indent += 1;
    this.both(`${w} += 1`, `${w} += 1;`);
    this.indent -= 1;
    this.loops.push(this.scopes.length);
    this.block(1 + r.int(3));
    this.loops.pop();
    this.both(`}`, `}`);
  }

  forLoop() {
    const r = this.r;
    const i = this.name('i');
    const from = r.int(4), to = from + r.int(6);
    this.both(`for ${i} in (${from} as i64)..(${to} as i64) {`, `for (int64_t ${i} = ${from}; ${i} < ${to}; ${i}++) {`);
    this.loops.push(this.scopes.length);
    this.indent += 1;
    this.push('loop');
    this.declare({ k: i, c: i, t: 'i64', mut: false });
    this.statements(1 + r.int(3));
    this.pop();
    this.indent -= 1;
    this.loops.pop();
    this.both(`}`, `}`);
  }

  enumMatch() {
    const r = this.r;
    const e = this.name('e');
    const a = this.signed('i64', 1), b = this.signed('i64', 1);
    const kind = r.int(3);
    if (kind === 0) this.both(`let ${e} = E.One(${a.k} % ${M})`, `E ${e} = { 0, ${a.c} % ${M}, 0 };`);
    else if (kind === 1) this.both(`let ${e} = E.Two(${a.k} % ${M}, ${b.k} % ${M})`, `E ${e} = { 1, ${a.c} % ${M}, ${b.c} % ${M} };`);
    else this.both(`let ${e} = E.Zero`, `E ${e} = { 2, 0, 0 };`);
    const guard = r.int(200) - 100;
    const n = this.name('n'), m = this.name('n'), o = this.name('n');
    const vs = this.mutableInts('i64');
    const target = vs.length ? r.pick(vs) : null;
    const set = (k, c) => target ? [`${target.k} = (${k}) % ${M}`, `${target.c} = (${c}) % ${M};`] : [``, ``];
    const a1 = set(`${n} + 1`, `${e}.x + 1`), a2 = set(`${o} - 1`, `${e}.x - 1`), a3 = set(`${m} * 2`, `${e}.x * 2`), a4 = set(`(0 as i64) + 7`, `7`);
    const k = (arm, stmts) => this.kon.push('    '.repeat(this.indent + 1) + `${arm} => { ${stmts} }`);
    this.kon.push('    '.repeat(this.indent) + `match ${e} {`);
    k(`E.One(${n}) when ${n} > ${guard}`, a1[0]);
    k(`E.One(${o})`, a2[0]);
    k(`E.Two(${m}, _)`, a3[0]);
    k(`E.Zero`, a4[0]);
    this.kon.push('    '.repeat(this.indent) + `}`);
    this.c.push('    '.repeat(this.indent) + `if (${e}.tag == 0 && ${e}.x > ${guard}) { ${a1[1]} } else if (${e}.tag == 0) { ${a2[1]} } else if (${e}.tag == 1) { ${a3[1]} } else { ${a4[1]} }`);
  }

  optionMatch() {
    const r = this.r;
    if (!this.fns.opt.length && !this.fns.tryer.length) return;
    const f = r.pick(this.fns.opt.concat(this.fns.tryer));
    const a = this.signed('i64', 2);
    const g = this.name('g'), n = this.name('n');
    const vs = this.mutableInts('i64');
    const target = vs.length ? r.pick(vs) : null;
    this.both(`let ${g} = ${f}(${a.k} % ${M})`, `OI ${g} = ${f}(${a.c} % ${M});`);
    const yes = target ? `${target.k} = (${n} + 3) % ${M}` : ``;
    const yesC = target ? `${target.c} = (${g}.v + 3) % ${M};` : ``;
    const no = target ? `${target.k} = 11` : ``;
    const noC = target ? `${target.c} = 11;` : ``;
    this.kon.push('    '.repeat(this.indent) + `match ${g} {`);
    this.kon.push('    '.repeat(this.indent + 1) + `some(${n}) => { ${yes} }`);
    this.kon.push('    '.repeat(this.indent + 1) + `none => { ${no} }`);
    this.kon.push('    '.repeat(this.indent) + `}`);
    this.c.push('    '.repeat(this.indent) + `if (${g}.some) { ${yesC} } else { ${noC} }`);
  }

  deferred() {
    const r = this.r;
    const vs = this.mutableInts('i64');
    if (!vs.length) return;
    const v = r.pick(vs);
    const k = r.int(50);
    this.both(`defer { ${v.k} = (${v.k} * 3 + ${k}) % ${M} }`, `/* defer */`);
    this.scopes[this.scopes.length - 1].defers.push(`${v.c} = (${v.c} * 3 + ${k}) % ${M};`);
  }

  // break, continue or return, running the deferred code of every scope it leaves.
  exitStatement() {
    const r = this.r;
    const inLoop = this.loops.length > 0;
    const leave = (down) => {
      for (let i = this.scopes.length - 1; i >= down; i--) this.runDefers(this.scopes[i]);
    };
    const c = this.bool(1);
    this.both(`if ${c.k} {`, `if (${c.c}) {`);
    this.indent += 1;
    if (inLoop && r.chance(70)) {
      const down = this.loops[this.loops.length - 1];
      leave(down);
      if (r.chance(50)) this.both(`break`, `break;`); else this.both(`continue`, `continue;`);
    } else if (this.returnType === 'i64') {
      const e = this.signed('i64', 1);
      // The value is computed before scopes exit.
      const t = this.name('t');
      this.both(`let ${t}: i64 = ${e.k} % ${M}`, `int64_t ${t} = ${e.c} % ${M};`);
      leave(0);
      this.both(`return ${t}`, `return ${t};`);
    } else {
      this.both(`let unused${this.nextId}: i64 = 0`, `(void)0;`);
    }
    this.indent -= 1;
    this.both(`}`, `}`);
  }

  callStatement() {
    const r = this.r;
    const vs = this.mutableInts('i64');
    if (!vs.length) return;
    const v = r.pick(vs);
    if (this.fns.bump.length && r.chance(40)) {
      const f = r.pick(this.fns.bump), n = r.int(9);
      const u = this.name('u');
      this.both(`let ${u} = ${f}(edit ${v.k}, (${n} as i64))`, `bool ${u} = ${f}(&${v.c}, ${n}); (void)${u};`);
    } else if (this.fns.takeFn.length && r.chance(50)) {
      const f = r.pick(this.fns.takeFn);
      const a = this.signed('i64', 1);
      const n = this.name('l');
      this.both(`var ${n} = list[${a.k} % ${M}]`, `LI ${n} = li_new(${a.c} % ${M});`);
      this.both(`${v.k} = ${f}(take ${n}) % ${M}`, `${v.c} = ${f}(${n}) % ${M};`);
    } else if (this.fns.pure.length) {
      const f = r.pick(this.fns.pure);
      const a = this.signed('i64', 2), b = this.signed('i64', 2);
      this.both(`${v.k} = ${f}(${a.k}, ${b.k}) % ${M}`, `${v.c} = ${f}(${a.c}, ${b.c}) % ${M};`);
    }
  }

  // ---- Functions ----------------------------------------------------------------------------
  param(n, t) { this.declare({ k: n, c: n, t, mut: false }); }

  // A local copy lets the body assign to what came in.
  pureFunction() {
    const f = this.name('pure');
    const saved = this.saveFn('i64');
    const attrs = extra.functionAttributes(this, f);
    for (const line of attrs.lines) this.kon.push(line);
    this.both(`${attrs.exported ? 'export ' : ''}func ${f}(a: i64, b: i64): i64 {`, `static int64_t ${f}(int64_t a, int64_t b) {`);
    this.indent += 1;
    this.push();
    this.param('a', 'i64');
    this.param('b', 'i64');
    this.both(`var r: i64 = (a + b) % ${M}`, `int64_t r = (a + b) % ${M};`);
    this.declare({ k: 'r', c: 'r', t: 'i64', mut: true });
    this.statements(1 + this.r.int(4));
    const e = this.signed('i64', 2);
    const t = this.name('t');
    this.both(`let ${t}: i64 = (r + ${e.k}) % ${M}`, `int64_t ${t} = (r + ${e.c}) % ${M};`);
    this.pop();
    this.both(`return ${t}`, `return ${t};`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.restoreFn(saved);
    this.fns.pure.push(f);
  }

  bumpFunction() {
    const f = this.name('bump');
    const k = this.r.int(20);
    this.both(`func ${f}(c: edit i64, k: i64): bool {`, `static bool ${f}(int64_t *c, int64_t k) {`);
    this.indent += 1;
    // V2 cannot read an edit scalar yet, only update it in place.
    this.both(`c *= 3`, `*c *= 3;`);
    this.both(`c += k`, `*c += k;`);
    this.both(`c += ${k}`, `*c += ${k};`);
    this.both(`c %= ${M}`, `*c %= ${M};`);
    this.both(`return (k & 1) == 0`, `return (k & 1) == 0;`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.fns.bump.push(f);
  }

  listFunction() {
    const f = this.name('edlist');
    this.both(`func ${f}(v: edit List<i64>, k: i64) {`, `static void ${f}(LI *v, int64_t k) {`);
    this.indent += 1;
    this.both(`v.add(k)`, `li_add(v, k);`);
    this.both(`v[0] = (v[0] + k) % ${M}`, `v->d[0] = (v->d[0] + k) % ${M};`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.fns.listFn.push(f);
  }

  takeFunction() {
    const f = this.name('sum');
    this.both(`func ${f}(v: List<i64>): i64 {`, `static int64_t ${f}(LI v) {`);
    this.indent += 1;
    this.both(`var total: i64 = 0`, `int64_t total = 0;`);
    this.both(`var i: u64 = 0`, `uint64_t i = 0;`);
    this.both(`while i < v.length {`, `while (i < v.n) {`);
    this.indent += 1;
    this.both(`total = (total + v[i]) % ${M}`, `total = (total + v.d[i]) % ${M};`);
    this.both(`i += 1`, `i += 1;`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.both(`return total`, `return total;`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.fns.takeFn.push(f);
  }

  optFunction() {
    const f = this.name('opt');
    const limit = this.r.int(200) - 100;
    this.both(`func ${f}(x: i64): Option<i64> {`, `static OI ${f}(int64_t x) {`);
    this.indent += 1;
    this.both(`if x > ${limit} { return some((x * 2) % ${M}) }`, `if (x > ${limit}) { OI o = { true, (x * 2) % ${M} }; return o; }`);
    this.both(`return none`, `OI o = { false, 0 }; return o;`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.fns.opt.push(f);
  }

  tryFunction() {
    if (!this.fns.opt.length) return;
    const f = this.name('tried');
    const g = this.r.pick(this.fns.opt);
    const k = this.r.int(30);
    this.both(`func ${f}(x: i64): Option<i64> {`, `static OI ${f}(int64_t x) {`);
    this.indent += 1;
    this.both(`let y = try ${g}(x)`, `OI y0 = ${g}(x); if (!y0.some) return y0; int64_t y = y0.v;`);
    this.both(`return some((y + ${k}) % ${M})`, `OI o = { true, (y + ${k}) % ${M} }; return o;`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.fns.tryer.push(f);
  }

  saveFn(type) {
    const saved = { scopes: this.scopes, loops: this.loops, returnType: this.returnType };
    this.scopes = [];
    this.loops = [];
    this.returnType = type;
    return saved;
  }
  restoreFn(saved) { this.scopes = saved.scopes; this.loops = saved.loops; this.returnType = saved.returnType; }

  show(v) {
    if (v.t === 'bool') this.both(`if ${v.k} { show(1 as i64) } else { show(0 as i64) }`, `show(${v.c} ? 1 : 0);`);
    else if (v.t === 'S') this.both(`show(${v.k}.total())`, `show(S_total(&${v.c}));`);
    else if (v.t === 'LI') {
      this.both(`show(${v.k}.length as i64)`, `show((int64_t)${v.c}.n);`);
      this.both(`show(${v.k}[0])`, `show(${v.c}.d[0]);`);
    } else this.both(`show(${v.k} as i64)`, `show((int64_t)${v.c});`);
  }

  program() {
    this.both(`extern "C" func putchar(value: i32): i32`, ``);
    this.c.pop();
    this.both(``, ``);
    this.both(`func digits(v: i64) {`, `static void digits(int64_t v) {`);
    this.indent += 1;
    this.both(`if v >= 10 { digits(v / 10) }`, `if (v >= 10) digits(v / 10);`);
    this.both(`unsafe {`, `{`);
    this.indent += 1;
    this.both(`let done = putchar(((v % 10) + 48) as i32)`, `putchar((int)(v % 10) + 48);`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.both(`func show(v: i64) {`, `static void show(int64_t v) {`);
    this.indent += 1;
    this.both(`if v < 0 {`, `if (v < 0) {`);
    this.indent += 1;
    this.both(`unsafe {`, `{`);
    this.indent += 1;
    this.both(`let done = putchar(45)`, `putchar(45);`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.both(`digits(-v)`, `digits(-v);`);
    this.indent -= 1;
    this.both(`} else {`, `} else {`);
    this.indent += 1;
    this.both(`digits(v)`, `digits(v);`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.both(`unsafe {`, `{`);
    this.indent += 1;
    this.both(`let done = putchar(10)`, `putchar(10);`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.indent -= 1;
    this.both(`}`, `}`);
    const r = this.r;
    for (let i = 0, n = 1 + r.int(2); i < n; i++) this.bumpFunction();
    this.listFunction();
    this.takeFunction();
    for (let i = 0, n = 1 + r.int(2); i < n; i++) this.optFunction();
    this.tryFunction();
    this.featureFunctions();
    for (let i = 0, n = 2 + r.int(3); i < n; i++) this.pureFunction();
    const saved = this.saveFn('none');
    this.both(`func main(): i32 {`, `int main(void) {`);
    this.indent += 1;
    this.push();
    this.both(`var seed: i64 = ${r.int(1000)}`, `int64_t seed = ${0};`);
    this.c[this.c.length - 1] = this.kon[this.kon.length - 1].replace('var seed: i64', 'int64_t seed') + ';';
    this.declare({ k: 'seed', c: 'seed', t: 'i64', mut: true });
    this.statements(6 + r.int(10));
    for (const v of this.vars(() => true)) this.show(v);
    this.trap = this.trapTail();
    this.pop();
    this.both(`return 0`, `return 0;`);
    this.indent -= 1;
    this.both(`}`, `}`);
    this.restoreFn(saved);
  }
}

const KON_PRELUDE = `struct Inner implements Copy {
    y: i64
}

struct S implements Copy {
    a: i64
    b: i32
    c: u8
    inner: Inner

    func bump(edit self, k: i64) {
        self.a = (self.a + k) % ${M}
        self.inner.y = (self.inner.y - k) % ${M}
    }

    func total(view self): i64 {
        return (self.a + (self.b as i64) + (self.c as i64) + self.inner.y) % ${M}
    }
}

enum E implements Copy {
    One(i64)
    Two(i64, i64)
    Zero
}

`;

const C_PRELUDE = `#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
typedef struct { int64_t y; } Inner;
typedef struct { int64_t a; int32_t b; uint8_t c; Inner inner; } S;
typedef struct { int tag; int64_t x, z; } E;
typedef struct { bool some; int64_t v; } OI;
typedef struct { int64_t *d; uint64_t n, cap; } LI;
static void S_bump(S *s, int64_t k) { s->a = (s->a + k) % ${M}; s->inner.y = (s->inner.y - k) % ${M}; }
static int64_t S_total(const S *s) { return (s->a + (int64_t)s->b + (int64_t)s->c + s->inner.y) % ${M}; }
static void li_add(LI *l, int64_t v) { if (l->n == l->cap) { l->cap = l->cap ? l->cap * 2 : 4; l->d = realloc(l->d, l->cap * 8); } l->d[l->n++] = v; }
static LI li_new(int64_t v) { LI l = { 0, 0, 0 }; li_add(&l, v); return l; }
static int64_t li_pop(LI *l) { return l->d[--l->n]; }

`;

extra.install(Gen);

// `features` is a Set of names from FEATURES; omitted, the program is the original generator's.
function generate(seed, skip, features) {
  const g = new Gen(seed, skip, features);
  g.program();
  const p = extra.preludes(g.features);
  return {
    kon: p.imports + KON_PRELUDE + p.kon + g.kon.join('\n') + '\n',
    c: C_PRELUDE + p.c + g.c.join('\n') + '\n',
    statements: g.nextId,
    trap: g.trap || null,
    used: [...g.used].sort(),
  };
}

module.exports = { generate, FEATURES: extra.FEATURES };
