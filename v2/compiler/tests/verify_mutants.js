'use strict';
// Faults planted in the checker behind the X2 rules (spec 26.49 on): each mutant is this tree's compiler with one check
// taken out, built once, and the suite that pins the check must fail on it. A mutant its suite passes means the suite
// tests nothing. First each suite must pass on the compiler without a fault: one that fails anyway catches everything. About 30 s to build each and up to a minute to test; not a gate row, run it when a rule changes.
// usage: node v2/compiler/tests/verify_mutants.js SEED CLANG Z3 LIBS [NAME,NAME]
//   SEED  a compiler that builds this tree; LIBS  the folder of a finished build of this tree (its kon-runtime.a,
//   kon-crt.a and runtime/host.o are used).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const [seedArg, clangArg, z3Arg, libsArg, only] = process.argv.slice(2);
assert.ok(seedArg && clangArg && z3Arg && libsArg, 'usage: node v2/compiler/tests/verify_mutants.js SEED CLANG Z3 LIBS [NAME,NAME]');
const root = path.resolve(__dirname, '../../..');
const [seed, clang, z3, libs] = [seedArg, clangArg, z3Arg, libsArg].map(x => path.resolve(x));

// name, suite, file, the text that makes the check, what stands there in the mutant; and, where two places each hold the
// fault off, the second one in the same three.
const mutants = [
    ['unread-is-proved', 'prove_build', 'prove_v2.kon', 'if !named.promised || p.answered[i] { continue }', 'if true { continue }'],
    ['unknown-is-proved', 'prove_build', 'tv_v2.kon', '            if said[q] == smt.Unknown { status = Unknown }\n            if said[q] == smt.Missing { status = Timeout }\n            if asks[q].kind == 2 {', '            if asks[q].kind == 2 {'],
    ['vacuous-is-proved', 'prove_build', 'tv_v2.kon', 'if out.status == Proved && !returns {', 'if false {'],
    ['generic-contracts-dropped', 'prove_build', 'source_ir_v2.kon', 'if contract.declaration==declaration || contract.site!=0 && contract.site==value.start {', 'if contract.declaration==declaration {'],
    ['claim-unread', '../../dist/package_proof_test', '../dist/project.kon', 'if text.equal(content, run.claim) {', 'if true {'],
    ['claim-source-unasked', '../../dist/package_proof_test', '../dist/project.kon', 'if partDiffers(run.name, "source", proofField(run.claim, "source"), run.fingerprint) { differs = true }', ''],
    ['claim-compiler-unasked', '../../dist/package_proof_test', '../dist/project.kon', 'if partDiffers(run.name, "compiler", proofField(run.claim, "compiler"), compiler) { differs = true }', ''],
    ['claim-solver-unasked', '../../dist/package_proof_test', '../dist/project.kon', 'if partDiffers(run.name, "solver", proofField(run.claim, "solver"), solver) { differs = true }', ''],
    ['claim-contracts-unasked', '../../dist/package_proof_test', '../dist/project.kon', 'if !text.equal(proofField(run.claim, "contracts"), written) {', 'if false {'],
    ['cached-proof-unhashed', '../../dist/package_proof_test', '../dist/project.kon', 'if text.equal(hash.sha256(bytes), print_) { return some(text.', 'if true { return some(text.'],
    ['named-may-claim-nothing', '../../dist/package_proof_test', '../dist/project.kon', 'if asked { return none }', ''],
    ['unproved-is-written', '../../dist/package_proof_test', '../dist/kon.kon', '                print("not everything the package promises is proved, so package.proof is not written")\n                return status\n', ''],
    ['open-said-proved', '../../dist/package_proof_test', 'prove_list_v2.kon', 'if row.number == 0 { word = String("open") }', ''],
    ['instances-said-proved', '../../dist/package_proof_test', 'prove_list_v2.kon', 'if said.generic { word = String("instances") }', ''],
    ['struct-promise-unsaid', '../../dist/package_proof_test', 'prove_list_v2.kon', 'out.written = header(source, tokens, first, struct_)', 'out.generic = out.generic'],
    ['hang-waited-for', 'ai_prove', 'smt_v2.kon', 'let digits = text.fromUint(longest)', 'let digits = text.fromUint(0)'],
    ['asked-after-a-hang', 'ai_prove', 'prove_v2.kon', 'if said.hung { stuck = true }', ''],
    ['clock-by-load', 'ai_prove', 'smt_v2.kon', 'most = 60 + questions * (work / Slowest)', 'most = 60'],
    ['body-steps-unread', 'placed', 'placed_v2.kon', 'if new.op != item.op || new.ty != item.ty && !hushed || new.imm != item.imm ||', 'if new.op != item.op ||'],
    ['body-operands-unread', 'placed', 'placed_v2.kon', 'if !agrees(edit w, one, after) {', 'if false {'],
    ['body-ways-swapped', 'placed', 'placed_v2.kon', 'if w.begins[at] != there + 1 { fail(edit w, "a way to another block", there) }', ''],
    ['no-graph-unsupported', 'placed', 'tv_v2.kon', 'if second.byteLength > 0 {', 'if false {'],
    ['clean-erases-early', 'placed', 'opt_v2.kon', 'if gone { dead.add(id) }', 'if gone { g.ins[id] = s.ins(s.Nothing, 0) }'],
    ['loops-left-out', 'placed', 'optimizer_v2.kon', 'if pf.on && tv.has_loop(view m.graphs[f]) { looped = true }\n        total += cost', 'if pf.on && tv.has_loop(view m.graphs[f]) { continue }\n        total += cost'],
    ['errors-unread', 'ai_prove', 'smt_v2.kon', 'if word == "(error" { return take out }', ''],
    ['five-copies-as-one', 'ai_prove', 'tv_v2.kon', 'e.copies = e.copies * (copies + 1)', 'e.copies = e.copies * 2'],
    ['silence-is-proof', 'ai_prove', 'smt_v2.kon', 'for i in 0..count { out.add(Missing) }', 'for i in 0..count { out.add(Unsat) }'],
    ['await-names-forgotten', 'await_flow', 'async_lower_v2.kon', '        round.add(Span { start: node.start, end: node.end, depth: w.depth })\n', ''],
    ['await-depth-unasked', 'await_flow', 'async_lower_v2.kon', 'if spans[k].depth >= w.locals[local].depth && uses(', 'if uses('],
    ['await-loan-allowed', 'await_flow', 'async_lower_v2.kon', '            if kind == syn.Kind.BorrowType {', '            if false {'],
    ['await-break-goes-on', 'await_flow', 'async_lower_v2.kon', 'if node.kind == syn.Kind.Break { target = w.loops[loop].after }', ''],
    ['await-inner-break-taken', 'await_flow', 'async_lower_v2.kon', '        if inner || loops.length == 0 { continue }', '        if loops.length == 0 { continue }'],
    ['await-count-stays', 'await_flow', 'async_lower_v2.kon', '        if up { put(edit w.out, " + 1") }', ''],
    ['await-never-rests', 'await_flow', 'async_lower_v2.kon', '        put(edit w.out, ".rests(edit asyncContext) {{\\n")', '        put(edit w.out, ".rests(edit asyncContext) && false {{\\n")'],
    ['await-private-allowed', 'await_flow', 'async_lower_v2.kon', '        if (function.flags & 1) == 0 {', '        if false {'],
    ['await-third-file-named', 'await_flow', 'async_lower_v2.kon', '            if tree.tokens[token - 1].kind == tok.Kind.Dot {', '            if false {'],
    ['expected-unread', 'local_inference', 'source_ir_v2.kon', 'if info.kind==prototype.kind && info.symbol==prototype.symbol && info.arguments.count+info.value_arguments.count>0 { return wanted }', ''],
    ['any-type-expected', 'local_inference', 'source_ir_v2.kon', 'if info.kind==prototype.kind && info.symbol==prototype.symbol && info.arguments.count+info.value_arguments.count>0 { return wanted }', 'if info.kind==prototype.kind { return wanted }'],
    ['literals-first', 'local_inference', 'source_ir_v2.kon', 'if trees.reading_turn(view tree,written[k])!=last { continue }', 'if trees.reading_turn(view tree,written[k])!=3 - last { continue }'],
    ['literal-arguments-first', 'local_inference', 'source_ir_v2.kon', 'trees.reading_turn(view tree,trees.argument_value(view tree,order[k]))==last', 'trees.reading_turn(view tree,trees.argument_value(view tree,order[k]))==3 - last'],
    ['ghost-values-unread', 'local_inference', 'source_ir_v2.kon', 'for k in ready.first..ready.end {', 'for k in ready.end..ready.end {'],
    ['misfit-allowed', 'local_inference', 'source_ir_v2.kon', '            if !fits { return 0 }\n', ''],
    ['unfixed-allowed', 'local_inference', 'source_ir_v2.kon', 'if types[q].ty==0 { return unknown_argument(edit state,declaration,types[q].name,site) }', 'if types[q].ty==0 { types.set(q,TypeBinding{definition:types[q].definition,name:types[q].name,ty:9,used:false}) }'],
    ['last-type-wins', 'local_inference', 'source_ir_v2.kon', 'if value.count==0 && binding.ty!=0 && binding.ty!=actual { return two_types(edit state,value,name,binding.ty,actual) }', ''],
    ['rules-stay', 'rules_over_time', 'cli_v2.kon', 'if timed { leave_out(edit units,view whole_program.rules) }', ''],
    ['rule-before-defers', 'rules_over_time', 'source_ir_v2.kon', '    var cleanup=node(edit state,ir.NodeKind.Defer,1,site)\n    cleanup.a=body\n    checks.add(add(edit state,cleanup))\n}\n// `$rule(', '    checks.add(body)\n}\n// `$rule('],
    ['rule-time-off-by-one', 'rules_over_time', 'rules_v2.kon', 'return Limit { ticks: said.number * rate / 1000,', 'return Limit { ticks: said.number * rate / 1000 + 1,'],
    ['rule-part-of-a-tick', 'rules_over_time', 'rules_v2.kon', 'if said.number * rate % 1000 != 0 {', 'if false {'],
    ['rule-anywhere', 'rules_over_time', 'source_ir_v2.kon', '    if !clock { return 0 }\n', ''],
    ['rule-breaks-quietly', 'rules_over_time', 'replay_v2.kon', ' || dump.same(view stop.reason, "rule") { return 1 }', ' { return 1 }'],
    ['rule-is-an-event', 'rules_over_time', 'llvm_native_v2.kon', '!(m.nodes[e.node-1].call_target==ir.CallTargetKind.Declaration && replay.rule_part(view m,m.nodes[e.node-1].a))', 'true'],
    ['tick-lost-is-fine', 'rules_ticks', 'ticks_exec_v2.kon', '    e.now.lost = or_(edit e, e.now.lost, still)\n', ''],
    ['tick-unknown-is-fine', 'rules_ticks', 'ticks_exec_v2.kon', '            if said.answer == smt.Unsat { break }\n            if said.answer != smt.Sat {', '            if said.answer != smt.Sat { break }\n            if false {'],
    ['tick-not-played', 'rules_ticks', 'ticks_v2.kon', 'if ended == 0 || rule.isNone() && trap.isNone() {', 'if false {'],
    ['tick-promise-forgotten', 'rules_ticks', 'ticks_exec_v2.kon', '        holds = and_(edit e, holds, e.done[k].holds)\n', ''],
    ['tick-promise-anywhere', 'rules_ticks', 'ticks_exec_v2.kon', '    if e.harness == 0 || e.depth != e.harness + 1 { return false }\n', '    if e.harness == 0 { return false }\n'],
    ['tick-within-early', 'rules_ticks', 'ticks_exec_v2.kon', 'let long = calc(edit e, s.Compare, 1, 7, run, most)', 'let long = calc(edit e, s.Compare, 1, 3, run, most)'],
    ['tick-not-the-first', 'rules_ticks', 'ticks_exec_v2.kon', '            if k == from_ { break }\n', '            if true { break }\n'],
    ['tick-divides-unsigned', 'rules_ticks', 'ticks_exec_v2.kon', 'if op == s.Sdiv { which = 1 } else', 'if false { which = 1 } else'],
    ['tick-any-function', 'rules_ticks', 'ticks_v2.kon', 'if !decl_attrs.has(attributes, d, "deterministic") {', 'if false {'],
    ['tick-loop-ends', 'rules_ticks', 'ticks_exec_v2.kon', '                loses(edit e, on, "a loop whose end an input decides may go on for more than 256 rounds")\n                e.enough = true\n', ''],
    ['condition-unasked', 'refined_types', 'source_ir_v2.kon', 'if !holds.unwrap() { return worded_problem(', 'if false { return worded_problem('],
    ['condition-unasked-running', 'refined_types', 'source_ir_v2.kon', 'condition=both_hold(edit state,condition,said,site)', 'condition=constant_value(edit state,scalar.Value{bits:1,width:1,signed:false,boolean:true},site)'],
    ['condition-sees-the-caller', 'refined_types', 'source_ir_v2.kon', '    while state.bindings.length>0 { state.bindings.pop() }\n    return take kept', '    return take kept'],
    ['condition-parameters-alike', 'refined_types', 'source_ir_v2.kon', 'state.range_values[made.values.start+k].value.bits { same=false }', 'state.range_values[made.values.start+k].value.bits { }'],
    ['condition-of-another-type', 'refined_types', 'source_ir_v2.kon', 'if inside && (entry.holds==0 || original==entry.ty) {', 'if inside && (entry.holds==0 || original==entry.ty || range_of(view state,original)!=0) {'],
    ['condition-taken-from-a-range', 'refined_types', 'source_ir_v2.kon', '!entry.known || entry.holds!=0 { return id }', '!entry.known { return id }'],
    ['condition-of-the-cut-value', 'refined_types', 'source_ir_v2.kon', 'let above=!inside && wide_less(entry.last,full.high)', 'let above=!inside && wide_less(entry.last,full.high) && entry.holds==0'],
    ['reload-forgets-the-condition', 'reload_matrix', 'hot_reload_v2.kon', 'if bound != 0 && bounds[bound - 1].holds != 0 {', 'if false {'],
    ['ghosts-stay', 'ghost', 'cli_v2.kon', 'if units.bytes[at]!=10 && units.bytes[at]!=13 { units.bytes[at]=32 }', ''],
    ['ghost-names-unchecked', 'ghost', 'ghost_v2.kon', 'if !holds(view out.ranges, at[k].start, at[k].end) {', 'if false {'],
    ['ghost-changes-the-program', 'ghost', 'source_ir_v2.kon', 'if ghostly && state.error.kind==Error.None { lemmas.changes_nothing(edit state,before_value,value) }', ''],
    ['contract-changes-the-program', 'ghost', 'lemma_lower_v2.kon', 'if changes_since(view state,start) { source_ir.worded_problem(edit state,source_ir.Error.ConstForbidden,value,', 'if false { source_ir.worded_problem(edit state,source_ir.Error.ConstForbidden,value,'],
    ['law-tried-is-proved', 'laws', 'prove_v2.kon', '        tried += 1\n', '        proved += 1\n'],
    ['law-example-unread', 'laws', 'prove_v2.kon', 'if found.example.byteLength > 0 {', 'if false {'],
    ['law-z3-unread', 'laws', 'prove_v2.kon', 'if p.laws[i].status == String("counterexample") && named.law[4].byteLength > 0 {', 'if false {'],
    ['law-without-z3', 'laws', 'prove_v2.kon', 'if no_z3 || found.held == 0 {', 'if found.held == 0 {'],
    ['law-broken-builds', 'laws', 'prove_v2.kon', 'if total != p.proved || p.unlawful > 0 {', 'if total != p.proved {'],
    ['law-any-method', 'laws', 'laws_v2.kon', 'if !method.found {', 'if false {'],
    ['law-may-change', 'laws', 'laws_v2.kon', 'if !method.reads && !method.on_type {', 'if false {'],
    ['law-half-derived', 'laws', 'laws_v2.kon', 'if !is_derived(view has, laws[l].also[k]) { derived = false }', ''],
    ['law-invariant-unread', 'laws', 'laws_v2.kon', 'put(edit body, "if !(")', 'put(edit body, "if false && !(")'],
    ['law-generic-unsaid', 'laws', 'laws_v2.kon', 'if some_ && ast(tree, owner.d).count != 0 {', 'if false {'],
    ['law-written-by-hand', 'laws', 'laws_v2.kon', 'if is_law(tree, source, ast(tree, part.value)) { return Problem', 'if false { return Problem'],
    ['law-in-the-image', 'laws', 'laws_v2.kon', '    if !asks() { return }\n', ''],
    ['lemma-unproved-is-used', 'lemmas', 'prove_v2.kon', 'if status != String("proved") && status != String("current") {\n            var held', 'if false {\n            var held'],
    ['lemma-may-stop', 'lemmas', 'prove_v2.kon', 'spec.never_stops = decoder || named.lemma', 'spec.never_stops = decoder'],
    ['lemma-itself-unmeasured', 'lemmas', 'lemma_lower_v2.kon', 'children.add(measures.measure_check(edit state,smaller,value))\n                    }', 'children.add(smaller)\n                    }'],
    ['lemma-itself-unasked', 'lemmas', 'lemma_lower_v2.kon', 'if state.measure==0 || state.function!=state.measure_of { source_ir.worded_problem(edit state,source_ir.Error.Ghost,value,"lemma: a lemma that names', 'if false { source_ir.worded_problem(edit state,source_ir.Error.Ghost,value,"lemma: a lemma that names'],
    ['lemma-circle', 'lemmas', 'ghost_v2.kon', 'if reached[at] == leans[i].from_ { return i }', ''],
    ['lemma-needs-unasked', 'lemmas', 'lemma_lower_v2.kon', 'if reads.contract_word(view tree,source,attribute)!=word { continue }', 'if reads.contract_word(view tree,source,attribute)!=word || word==1 { continue }'],
    ['lemma-loop-unmeasured', 'lemmas', 'lemma_lower_v2.kon', 'if !measured { source_ir.worded_problem', 'if false { source_ir.worded_problem'],
    ['lemma-needs-assumed', 'lemmas', 'lemma_lower_v2.kon', 'source_ir.builtin(edit state,"$lemma",', 'source_ir.builtin(edit state,"$contract",'],
    ['ghost-end-unasked', 'ghost', 'tv_v2.kon', 'while settled && k + 1 < g.ghosts.length {', 'while false {'],
    ['ghost-callee-unasked', 'ghost', 'prove_v2.kon', 'called != String("$postcondition") && called != String("$ghost") &&', 'called != String("$postcondition") &&'],
    ['ghost-old-unmarked', 'ghost', 'source_ir_v2.kon', 'if state.ghostly { checks.add(ghost_mark(edit state,"$ghost",call)) }\n    checks.add(add(edit state,bind))\n    if state.ghostly { checks.add(ghost_mark(edit state,"$ghost_end",call)) }', 'checks.add(add(edit state,bind))'],
    ['measure-may-stay', 'decreases', 'measure_lower_v2.kon', 'let smaller=source_ir.binary_node(edit state,ir.Operator.Less,now_read,last_read,site)', 'let smaller=source_ir.binary_node(edit state,ir.Operator.LessEqual,now_read,last_read,site)'],
    ['call-may-stay', 'decreases', 'measure_lower_v2.kon', 'let smaller=source_ir.binary_node(edit state,ir.Operator.Less,value,start,site)', 'let smaller=source_ir.binary_node(edit state,ir.Operator.LessEqual,value,start,site)'],
    ['measure-unproved', 'decreases', 'prove_v2.kon', ' && called != String("$decreases") { continue }', ' { continue }'],
    ['loops-unmarked', 'decreases', 'contracts_v2.kon', 'if n.kind == ir.NodeKind.While && !measured_loop(view m, n) {', 'if false {'],
    ['recursion-unmarked', 'decreases', 'effect_flow_v2.kon', 'if part[next[k] - 1] != part[d] { continue }', 'if part[next[k] - 1] != part[d] || true { continue }'],
    ['mutual-unmarked', 'decreases', 'effect_flow_v2.kon', 'if part[next[k] - 1] != part[d] { continue }', 'if next[k] != d + 1 { continue }'],
    ['closure-call-unmeasured', 'decreases', 'measure_lower_v2.kon', 'if state.function!=state.measure_of {', 'if false {'],
    ['cost-wraps-unasked', 'costs', 'costs_v2.kon', 'if !stays_above(edit w, m, n.a, n.b, node) { return unknown(Wraps, node) }', ''],
    ['cost-stuck-round', 'costs', 'costs_v2.kon', 'return !found.through && !found.round', 'return !found.through'],
    ['cost-from-below-zero', 'costs', 'costs_v2.kon', '        if !above { return 0 }\n', ''],
    ['cost-doubled-past', 'costs', 'costs_v2.kon', 'folds != 1 || room + grown > wide ||', 'folds != 1 ||'],
    ['cost-shift-of-width', 'costs', 'costs_v2.kon', 'by >= type_bits(m, type_at(view w, m, m.locals[on.root - 1].ty, on.path)) { return 0 }', 'false { return 0 }'],
    ['cost-comparison-free', 'costs', 'costs_v2.kon', '    let left = size_of(edit w, m, a, 0)\n    if plain(view left) != Huge { return take left }', '    if true { return number(1) }\n    let left = size_of(edit w, m, a, 0)\n    if plain(view left) != Huge { return take left }'],
    ['cost-units-left-out', 'costs', 'cli_v2.kon', '(contracts.states_thread_tag(view analysis.attributes) || costs.states_cost(view analysis.attributes))', 'contracts.states_thread_tag(view analysis.attributes)'],
    ['loops-unread', 'lint_verify', 'lint_verify_v2.kon', '            if value.c == 0 {', '            if false {'],
    ['cycles-unread', 'lint_verify', 'lint_verify_v2.kon', 'for k in 0..routines[at].calls.length { waiting.add(routines[at].calls[k].target) }', ''],
    ['names-mixed-up', 'lint_verify', 'lint_verify_v2.kon', 'if names[i].target == which && spelled(source, tree, names[i].start) == name { return true }', ''],
    ['promises-unasked', 'lint_verify', 'lint_verify_v2.kon', '(!back[call.target] || routines[call.target].ensures)', 'true'],
    ['shown-for-ever', 'placed', 'tv_v2.kon', 'for j in 0..all_ { shown[at][j] = false }', ''],
    ['callees-never-stop', 'decoder_profile', 'tv_v2.kon', 'if e.deep && direct && contains(view e.sure, callee) {', 'if e.deep && direct {'],
    ['leans-on-what-is-required', 'decoder_profile', 'prove_v2.kon', 'else if g.marks.length == 0 {\n                p.ctx.sure.add', 'else {\n                p.ctx.sure.add'],
    ['unsafe-unseen', 'decoder_profile', 'prove_v2.kon', 'if out.tokens[i].kind == tok.Kind.Unsafe { return true }', ''],
    ['one-function-answers-twice', 'decoder_profile', 'prove_v2.kon', ' || way_in(t, x, f, view symbol)', ''],
    ['index-unasked', 'decoder_profile', 'tv_v2.kon', 'if e.deep && kind != 4 {', 'if e.deep && kind != 4 && kind != 1 {'],
    ['unsigned-minus-fits', 'decoder_profile', 'tv_v2.kon', 'if item.imm == 1 { return "(ite (bvult {a} {b}) #b1 #b0)" }', 'if item.imm == 1 { return "#b0" }'],
    ['negate-fits', 'decoder_profile', 'llvm_native_v2.kon', 'if stops && n.op==ir.Operator.Negate {', 'if false {'],
    ['no-answer-is-proof', 'decoder_profile', 'tv_v2.kon', '                if said[q] == smt.Unsat { continue }\n                let halt = ', '                if said[q] != smt.Sat { continue }\n                let halt = '],
    ['tag-unproved', 'decoder_profile', 'tv_v2.kon', 'if said[q] != smt.Unsat { out.tagged = false }', ''],
    ['held-stored-twice', 'placed', 'tv_v2.kon', 'if stores[i] != 1 ||', 'if stores[i] == 0 ||'],
    ['held-before-stored', 'placed', 'tv_v2.kon', 'if by[item.a] == b && place[item.a] < k || by[item.a] != b && s.over(g, by[item.a], b) {', 'if true {'],
    ['held-any-address', 'placed', 'tv_v2.kon', '|| g.ins[what[i]].op != s.Slot ||', '||'],
    ['held-other-uses', 'placed', 'tv_v2.kon', '                bad[slot] = true\n', ''],
    ['one-wraps-is-all', 'decoder_profile', 'llvm_native_v2.kon', 'out[i]=decl_attrs.has(view attributes,declaration,"wraps")', 'out[i]=decl_attrs.any(view attributes,"wraps")'],
    ['large-result-uncounted', 'traps_left', 'llvm_native_v2.kon', 'view mod_attrs.types,first)', 'view mod_attrs.types,0)'],
    ['large-result-always', 'traps_left', 'llvm_native_v2.kon', 'var first:u64=0\n            let own=', 'var first:u64=1\n            let own='],
    ['or-gives-both', 'traps_left', 'opt_v2.kon', 'item.op == s.Or && answer == 1) {', 'item.op == s.Or) {'],
    ['different-is-ordered', 'traps_left', 'opt_v2.kon', 'item.imm == 5 && fact[told[i]] == 1) {\n            let a', 'item.imm == 5 && fact[told[i]] != 0) {\n            let a'],
    ['asked-after-swapped', 'traps_left', 'opt_v2.kon', '= s.constant(edit g, 1, side)', '= s.constant(edit g, 1, 1 - side)'],
    ['ends-may-touch', 'traps_left', 'limits_v2.kon', 'if even == 2 { if x.high < y.low {', 'if even == 2 { if x.high <= y.low {'],
    ['not-equal-moves-the-end', 'traps_left', 'limits_v2.kon', 'if c == out.low && c < ALL {', 'if c < ALL {'],
    ['edit-stays-too', 'traps_left', 'llvm_attrs_v2.kon', 'p.capability == ir.Capability.View && t.kind == ir.TypeKind.View && is_llvm_ptr_borrow(t)', 'is_llvm_ptr_borrow(t)'],
    // Either of the two rules keeps a lock out, so both are taken away.
    ['locks-stay-too', 'traps_left', 'llvm_attrs_v2.kon', '    if sum.unsafe_or_raw || sum.callback_or_closure || sum.writes_global { return 0 }\n    let sig = m.signatures[d.signature - 1]\n    var out: u64 = 0\n    var at = first\n    for i in 0..sig.parameters.count {\n        let p = m.parameters[sig.parameters.start + i]\n        let t = m.types[p.ty - 1]\n        if t.kind == ir.TypeKind.Unit { continue }\n        if at < 63 && p.capability == ir.Capability.View && t.kind == ir.TypeKind.View && is_llvm_ptr_borrow(t) &&\n            !has_unsafe(view facts, p.ty) && !has_interior_alias(view m, view facts, t.element) { out = out |', '    if false { return 0 }\n    let sig = m.signatures[d.signature - 1]\n    var out: u64 = 0\n    var at = first\n    for i in 0..sig.parameters.count {\n        let p = m.parameters[sig.parameters.start + i]\n        let t = m.types[p.ty - 1]\n        if t.kind == ir.TypeKind.Unit { continue }\n        if at < 63 && p.capability == ir.Capability.View && t.kind == ir.TypeKind.View && is_llvm_ptr_borrow(t) &&\n            !has_unsafe(view facts, p.ty) { out = out |'],
    ['promise-of-another', 'traps_left', 'fast_dev_v2.kon', 'if symbol_of(t, edit s, line + 7, stop, false) == f.symbol {', 'if true {',
        'llvm_native_v2.kon', 'staged.append(";still @f")', 'staged.append(";still #f")'],
    ['promise-keeps-the-unused', 'traps_left', 'dce_v2.kon', 'begins(t, probe, ";still @")', 'begins(t, probe, ";never @")'],
    ['broken-promise-unseen', 'traps_left', 'ssa_v2.kon', 'if (item.op == Store || item.op == Copy || item.op == Atomic) && lasting(view g, item.a) {', 'if false {'],
    ['broken-in-a-call-unseen', 'traps_left', 'ssa_v2.kon', 'if item.op == Call && item.imm < known.length && known[item.imm] != 0 {', 'if false {'],
    ['unkept-through-a-loop-proved', 'traps_left', 'tv_v2.kon', 'if bits & stays != 0 { broken = 1 }', ''],
    ['unkept-in-a-call-proved', 'traps_left', 'tv_v2.kon', 'if bits & stays != 0 && broken == 0 { broken = 2 }', ''],
    ['all-loads-stay', 'traps_left', 'tv_v2.kon', 'let is = item.op == s.Load && steady(before, item.a, 0)', 'let is = item.op == s.Load'],
    ['facts-after-change', 'narrowing', 'source_ir_v2.kon', 'for i in 0..state.facts.length { if state.facts[i].root==root { state.facts[i].live=false } }', ''],
    ['condition-read-before', 'narrowing', 'source_ir_v2.kon', ' || place.root<=state.changed.length && state.changed[place.root-1]>id', ''],
    ['facts-round-a-loop', 'narrowing', 'source_ir_v2.kon', 'if state.module.locals[state.facts[i].root-1].mutable { state.facts[i].live=false }', ''],
    ['facts-in-defer', 'narrowing', 'source_ir_v2.kon', 'if value.kind==syn.Kind.Defer { state.later=true }', ''],
    ['or-is-and', 'narrowing', 'source_ir_v2.kon', 'if n.op==ir.Operator.LogicalAnd && answer || n.op==ir.Operator.LogicalOr && !answer {', 'if n.op==ir.Operator.LogicalAnd || n.op==ir.Operator.LogicalOr {'],
    ['at-most-is-below', 'narrowing', 'source_ir_v2.kon', 'else if op==ir.Operator.LessEqual { known.high=bound.high }', 'else if op==ir.Operator.LessEqual { known.high=wide_before(bound.high) }'],
    ['facts-outlive-block', 'narrowing', 'source_ir_v2.kon', 'func forget(state:edit State, count:u64) { while state.facts.length>count { state.facts.pop() } }', 'func forget(state:edit State, count:u64) { }'],
    ['cast-that-cuts', 'narrowing', 'source_ir_v2.kon', 'if wide_less(inner.low,type_low(shape)) || wide_less(type_high(shape),inner.high) { return 0 }', ''],
    ['none-is-some', 'narrowing', 'source_ir_v2.kon', 'if form==0 || (form==1)!=answer { return }', 'if form==0 { return }'],
    ['limit-off-by-one', 'narrowing', 'limits_v2.kon', 'down(edit out.high, c - 1) } else { down(edit out.high, c) }', 'down(edit out.high, c - 1) } else if c > 0 { down(edit out.high, c - 1) }'],
    ['signed-as-unsigned', 'narrowing', 'limits_v2.kon', 'if out.under >= TOP {', 'if true {'],
    ['add-all-of-itself', 'list_add_all', 'source_ir_v2.kon', 'let declaration=builtin(edit state,"addAll",ir.Receiver.Edit,subject,formal,capability,1,ir.EffectKind.Allocate)\n    let receiver=receiver_node(edit state,view tree,source,callee.a,ir.Receiver.Edit)', 'let declaration=builtin(edit state,"addAll",ir.Receiver.View,subject,formal,capability,1,ir.EffectKind.Allocate)\n    let receiver=receiver_node(edit state,view tree,source,callee.a,ir.Receiver.View)'],
    ['add-all-of-owners', 'list_add_all', 'source_ir_v2.kon', 'let copies=type_is_copy(edit state,element,0)\n    var formal=subject', 'let copies=true\n    var formal=subject'],
    ['add-all-allocates-unsaid', 'list_add_all', 'source_ir_v2.kon', 'subject,formal,capability,1,ir.EffectKind.Allocate)\n    let receiver=', 'subject,formal,capability,1,ir.EffectKind.Edit)\n    let receiver='],
    ['add-all-untainted', 'list_add_all', 'taint_v2.kon', 'if isBuiltinDecl && argUnion != 0 {', 'if false {'],
    ['add-all-limit-unasked', 'list_add_all', 'llvm_native_v2.kon', 'br i1 %over, label %trap, label %allocate\\nallocate:\\n  %needed = add i64 %length, %count', 'br i1 false, label %trap, label %allocate\\nallocate:\\n  %needed = add i64 %length, %count'],
    ['add-all-one-too-many', 'list_add_all', 'llvm_native_v2.kon', '%room = sub i64 %capacity, %length\\n  %fits', '%free = sub i64 %capacity, %length\\n  %room = add i64 %free, 1\\n  %fits'],
    ['add-all-room-each-time', 'list_add_all', 'llvm_native_v2.kon', '%room = select i1 %exact, i64 %needed, i64 %doubled', '%room = select i1 %exact, i64 %needed, i64 %needed'],
    ['slice-one-further', 'slices', 'llvm_native_v2.kon', 'out.append(".ok = icmp ult i64 ")\nout.append(index)', 'out.append(".ok = icmp ule i64 ")\nout.append(index)'],
    ['slice-begins-at-nothing', 'slices', 'llvm_native_v2.kon', '    if through!=0 { above=through }\n', ''],
    ['tail-borrow-allowed', 'tailcall', 'tailcall_v2.kon', 'let local = borrows(m, f, b, view held, input(f, e, k), edit seen)', 'let local: u64 = 0'],
    ['tail-free-allowed', 'tailcall', 'tailcall_v2.kon', 'if why == Why.Other { why = Why.Freed }', 'if why == Why.Other { continue }'],
    ['tail-defer-allowed', 'tailcall', 'tailcall_v2.kon', 'if in_defer(m, next.node) { why = Why.Deferred }', 'if in_defer(m, next.node) { continue }'],
    ['tail-promise-allowed', 'tailcall', 'tailcall_v2.kon', 'if why == Why.Other && promised_from(m, f, i) { why = Why.Promised }', 'if promised_from(m, f, i) { continue }'],
    ['tail-registers-trusted', 'tailcall', 'tailcall_v2.kon', 'return all.whole <= 3 && all.float <= 4', 'return true'],
    ['tail-lanes-allowed', 'tailcall', 'tailcall_v2.kon', 'if lanes(m, ty, 0) { return Why.Lanes }', ''],
    ['tail-parameters-unasked', 'tailcall', 'tailcall_v2.kon', 'if f.events[input(f, e, first + k) - 1].ty != ty { return Why.Parameters }', ''],
    ['tail-stays-a-call', 'tailcall', 'llvm_native_v2.kon', 'out.append("musttail call ")', 'out.append("call ")'],
    ['drops-unread', 'no_drop', 'no_drop_v2.kon', 'if lost != 0 { add(edit found, Lost { declaration: lost, span: plan.span, way: Way.Dropped }) }', ''],
    ['overwrite-allowed', 'no_drop', 'no_drop_v2.kon', 'if lost != 0 { add(edit found, Lost { declaration: lost, span: plan.span, way: Way.Replaced }) }', ''],
    ['unused-allowed', 'no_drop', 'no_drop_v2.kon', 'for s in 0..statements { unused(m, r, m.node_inputs[node.operands.start + s], edit found) }', ''],
    ['part-kept', 'no_drop', 'no_drop_v2.kon', 'if node.kind == ir.NodeKind.Extract || node.kind == ir.NodeKind.IndexValue { unused(m, r, node.a, edit found) }', ''],
    ['containers-allowed', 'no_drop', 'no_drop_v2.kon', 'if seen_through(m, r, t + 1) { continue }', 'if true { continue }'],
    ['capture-allowed', 'no_drop', 'no_drop_v2.kon', 'if lost != 0 { add(edit found, Lost { declaration: lost, span: one.span, way: Way.Captured }) }', ''],
    ['wildcard-trusted', 'no_drop', 'no_drop_v2.kon', 'if known.kind == ir.PatternKind.Wildcard && taken_before(m, first, arm, variant) { continue }', 'if known.kind == ir.PatternKind.Wildcard { continue }'],
    ['sizes-unasked', 'dead_fields', 'source_ir_v2.kon', '    if target!=0 { state.sized.add(target) }', ''],
    ['flat-unasked', 'dead_fields', 'source_ir_v2.kon', 'for i in 0..finished.flat.length/2 { sized.add(finished.flat[i*2]) }', ''],
    ['attributes-unasked', 'dead_fields', 'dead_fields_v2.kon', 'if d == 0 || d > m.declarations.length || attributes[i].name.length == 0 || attributes[i].name[0] == 36 { continue }', 'if true { continue }'],
    ['foreign-unasked', 'dead_fields', 'dead_fields_v2.kon', 'declaration.kind == ir.DeclKind.Foreign || declaration.exported', 'declaration.exported'],
    ['exports-unasked', 'dead_fields', 'dead_fields_v2.kon', 'declaration.kind == ir.DeclKind.Foreign || declaration.exported', 'declaration.kind == ir.DeclKind.Foreign'],
    ['raw-pointers-unasked', 'dead_fields', 'dead_fields_v2.kon', 'if t.kind == ir.TypeKind.RawPointer { pin(m, i + 1, edit pinned) }', ''],
    ['insides-unasked', 'dead_fields', 'dead_fields_v2.kon', '        for i in 0..t.fields.count { waiting.add(m.fields[t.fields.start + i].ty) }', ''],
    ['owned-goes', 'dead_fields', 'dead_fields_v2.kon', '    var fine = false', '    var fine = true'],
    ['no-field-kept', 'dead_fields', 'dead_fields_v2.kon', 'if left > 1 && !read[f]', 'if !read[f]'],
    ['uncalled-reads', 'dead_fields', 'dead_fields_v2.kon', 'if declaration != 0 && !kept[declaration - 1] { continue }', ''],
    ['loans-unread', 'dead_fields', 'dead_fields_v2.kon', 'e.place != 0 && e.kind != exec.EventKind.WritePlace', 'e.place != 0 && e.kind == exec.EventKind.ReadPlace'],
    ['path-unchecked', 'dead_fields', 'llvm_native_v2.kon', '    let result:Result<Address,Error> =target(view m,view f,view body,edit out,e.place,ty,id,tbaa,view table,hoare)', '    if in_gone_field(view body,e.place,view table) { return true }\n    let result:Result<Address,Error> =target(view m,view f,view body,edit out,e.place,ty,id,tbaa,view table,hoare)'],
    ['old-sizes-promised', 'dead_fields', 'llvm_native_v2.kon', 'if table.gone.length!=0 || table.turned.length!=0 { for i in 0..table.known.length { out.add(table.known[i]) } }', ''],
    ['places-unmoved', 'dead_fields', 'type_layout_v2.kon', 'for f in fields.start+field.ordinal+1..fields.start+fields.count { out.places.set(f, out.places[f]-1) }', ''],
    ['cached-newest-goes', 'cached', 'cached_v2.kon', '%then = select i1 %around, i64 0, i64 %after', '%then = select i1 %around, i64 0, i64 %old'],
    ['cached-one-more', 'cached', 'cached_v2.kon', '%around = icmp eq i64 %after, {s.kept}', '%around = icmp ugt i64 %after, {s.kept}'],
    ['cached-chain-forgotten', 'cached', 'cached_v2.kon', '%last = and i64 %seen, 18446744069414584320', '%last = and i64 %seen, 0'],
    ['cached-first-number-only', 'cached', 'cached_v2.kon', '%d{i} = or i64 {differs}, %x{i}', '%d{i} = or i64 {differs}, 0'],
    ['cached-zeros-alike', 'cached', 'cached_v2.kon', '  %c{as_bits} = bitcast {kind} {held} to i{bits}\\n', '  %z{as_bits} = bitcast {kind} {held} to i{bits}\\n  %c{as_bits} = shl i{bits} %z{as_bits}, 1\\n'],
    ['cached-case-unasked', 'cached', 'cached_v2.kon', '        keep_word(edit w, "%c{tag}", word)\n', ''],
    ['cached-key-as-found', 'cached', 'cached_v2.kon', '    if cases { say(', '    if false { say('],
    ['cached-shared-store', 'cached', 'cached_v2.kon', '{store} = internal thread_local global', '{store} = internal global'],
    ['cached-view-of-text', 'cached', 'cached_v2.kon', 'return if m.types[t.element - 1].kind == ir.TypeKind.StaticText { 0 } else { t.element }', 'return t.element'],
    ['cached-owned', 'cached', 'cached_v2.kon', 'if t.destructor != 0 || t.drop != ir.DropState.Trivial || t.copy != ir.CopyState.Copy { return most() }', ''],
    ['cached-unlimited-key', 'cached', 'cached_v2.kon', '    if key > KeyWords { return', '    if false { return'],
    ['cached-impure', 'cached', 'contracts_v2.kon', 'if contract == 8 { return pure_forbids() }', 'if contract == 8 { return 0 }'],
    ['cached-still-pure', 'cached', 'llvm_attrs_v2.kon', '        summaries.set(d, own)\n    }\n    var changed', '    }\n    var changed'],
    ['cached-in-hot-code', 'cached', 'cli_v2.kon', 'if !freestanding && !tuning.hot && !tuning.failure_trace && (platform_kind==0', 'if !freestanding && !tuning.failure_trace && (platform_kind==0'],
    ['word-with-a-gap', 'unit_builds', 'attribute_words_v2.kon', '        while next < end && (source[next] == 32 ||', '        while next < end && false && (source[next] == 32 ||'],
    ['word-after-a-comment', 'unit_builds', 'attribute_words_v2.kon', '        if next < end && source[next] == 47 { return true }\n', ''],
    ['word-in-a-text', 'unit_builds', 'attribute_words_v2.kon', '        let read = lexer.lex_budget_large(text, 16777216)\n', '        for w in 0..words.length { out.set(w, true) }\n        let read = lexer.lex_budget_large(text, 16777216)\n'],
    ['word-by-a-macro', 'unit_builds', 'cli_v2.kon', 'if decl_attrs.any(view analysis.attributes,refusing[i])', 'if false'],
    ['word-saved-taken', 'unit_builds', 'cli_v2.kon', '"schedule","multi","saved"]', '"schedule","multi"]'],
    ['exported-body-skipped', 'unit_builds', 'source_ir_v2.kon', '{ return ast(view tree,node).flags&2==0 }', '{ return true }'],
    ['exported-body-unseen', 'unit_builds', 'tree_key_v2.kon', '(node.flags & 4294967294) != 0', '(node.flags & 4294967292) != 0'],
    ['order-one-short', 'field_order', 'field_order_v2.kon', 'for i in 0..best.length { numbers.add(', 'for i in 1..best.length { numbers.add('],
    ['order-one-twice', 'field_order', 'field_order_v2.kon', 'numbers.add(stay[best[i]])', 'numbers.add(stay[best[0]])'],
    ['order-of-the-seen', 'field_order', 'field_order_v2.kon', 'for i in 0..pinned.length { now.fixed.set(i, pinned[i]) }', 'for i in 0..pinned.length { now.fixed.set(i, false) }'],
    ['order-for-nothing', 'field_order', 'field_order_v2.kon', 'if least < size {', 'if least <= size {'],
    ['cases-for-nothing', 'field_order', 'field_order_v2.kon', 'if valid && up(largest, 8) < up(before, 8) {', 'if valid {'],
    ['layout-any-word', 'field_order', 'attributes_v2.kon', 'value.texts.length != 1 || !named(view value.texts[0], "fixed")', 'value.texts.length != 1'],
    ['layout-by-name-unasked', 'field_order', 'dead_fields_v2.kon', '        if t.kind == ir.TypeKind.Enum && t.symbol != 0 && symbols[t.symbol - 1] { pin(m, i + 1, edit pinned) }\n', ''],
    ['layout-switch-unread', 'field_order', 'cli_v2.kon', 'let reorder=!env_is_zero("KON_LAYOUT")', 'let reorder=true'],
    ['moved-sizes-unpromised', 'field_order', 'llvm_native_v2.kon', 'if table.gone.length!=0 || table.turned.length!=0 {', 'if table.gone.length!=0 {'],
    ['moved-type-as-written', 'field_order', 'llvm_native_v2.kon', 'let lies=layouts.lying(view table.turned,t.fields.start+j)', 'let lies=t.fields.start+j'],
    ['moved-places-as-written', 'field_order', 'type_layout_v2.kon', '            out.places.set(index, place)\n', ''],
    ['moved-offsets-as-written', 'field_order', 'type_layout_v2.kon', '        let index = lying(view out.turned, fields.start+i)\n', '        let index = fields.start+i\n'],
    ['keys-look-inside', 'field_order', 'dead_fields_v2.kon', '"$hash_key", ', ''],
    ['taken-edits-forgotten', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if k==ir.TypeKind.Closure && !edits ||', 'if k==ir.TypeKind.Closure ||'],
    ['own-loans-refused', 'attack_sixth', '../ownership/own_check_v2.kon', 'if bits[(loan-1)*np+above-1] { return true }', ''],
    ['empty-box-opened', 'attack_sixth', '../lib/saved.kon', 'if held == 0 && size > 0 || size > c.budget', 'if size > c.budget'],
    ['empty-elements-uncounted', 'attack_sixth', '../lib/saved.kon', 'if length > c.budget {', 'if false {'],
    ['where-saved', 'attack_sixth', 'hot_reload_v2.kon', 'if bound != 0 && bounds[bound - 1].holds != 0 { reason', 'if false { reason'],
    ['lent-untainted', 'attack_sixth', 'taint_v2.kon', 'if bits != 0 && taintWrite(', 'if false && taintWrite('],
    ['lent-by-call-untainted', 'attack_sixth', 'taint_v2.kon', 'if root != 0 { out.add(root) } else { lentRoots(m, holds, nodeId, edit out) }', 'if root != 0 { out.add(root) }'],
    ['duty-made-again', 'attack_sixth', 'no_drop_v2.kon', 'if ends_own(m, r, function) { return }', 'if true { return }'],
    ['copy-lent-on', 'attack_sixth', '../ownership/own_check_v2.kon', '    if !b.loans[loan-1].behind { return false }\n', ''],
    ['copy-outlives-its-scope', 'attack_sixth', '../ownership/own_check_v2.kon', 'if copied(view b,loan) && loan_live(', 'if false && loan_live('],
    ['copy-of-a-let-unended', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if class==o.Class.Copy { cl.plain(edit c,target,n.span) }', ''],
    ['copy-of-a-loop-unended', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if o.local_at(view b,element).class==o.Class.Copy { cl.plain(edit c,element,n.span) }', ''],
    ['index-unended', 'attack_sixth', '../ownership/own_lower_v2.kon', '            cl.plain(edit c,index,n.span)\n', ''],
    ['copy-of-a-pattern-unended', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if o.local_at(view b,target).class==o.Class.Copy { cl.plain(edit c,target,span) }', ''],
    ['early-ways-out-unended', 'attack_sixth', '../ownership/own_ir_v2.kon', 'if !early && (local_id>b.lent.length || !b.lent[local_id-1]) { return }', 'if local_id>b.lent.length || !b.lent[local_id-1] { return }'],
    ['lent-by-the-old-field', 'attack_sixth', '../ownership/own_ir_v2.kon', 'pub func flag_whole():u32 { return 32 }', 'pub func flag_whole():u32 { return 0 }'],
    ['given-to-itself-freed', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if !back { o.kill(', 'if true { o.kill('],
    ['field-given-to-itself-freed', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if back { flags=', 'if false { flags='],
    ['given-back-is-refused', 'attack_fifth', '../ownership/own_lower_v2.kon', 'let back:bool=source==p &&', 'let back:bool=false &&'],
    ['moved-up-an-array-freed', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if !back && source!=0 && o.place_at(view b,source).local==target && ', 'if !back && source!=0 && o.place_at(view b,source).local==target && !o.has_dynamic(view b,p) && '],
    ['named-element-from-one-without-freed', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if !back && source!=0 && o.place_at(view b,source).local==target && ', 'if !back && source!=0 && o.place_at(view b,source).local==target && o.has_dynamic(view b,p) && '],
    ['moved-by-a-call-freed', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if may_move(view s,callee) { for j in', 'if false { for j in'],
    ['moved-behind-a-reference-freed', 'attack_sixth', '../ownership/own_check_v2.kon', 'if loan.is_edit && !loan.external && !listed(view found,loan.place) {', 'if false {'],
    ['moved-by-a-known-body-freed', 'attack_sixth', '../ownership/own_effects_v2.kon', 'if n.kind==ir.NodeKind.Assign && moves_borrow(', 'if false && moves_borrow('],
    ['moved-by-an-unknown-body-freed', 'attack_sixth', '../ownership/own_lower_v2.kon', '& (ef.moves() | ef.unknown()))!=0', '& ef.moves())!=0'],
    ['moved-in-an-array-freed', 'attack_sixth', '../ownership/own_lower_v2.kon', '{ inside*2 }', '{ inside }'],
    ['moved-nothing-is-refused', 'attack_sixth', '../ownership/own_lower_v2.kon', 'return callee==0 || callee>s.effects.length ||', 'return true || callee>s.effects.length ||'],
    ['one-place-is-refused', 'attack_sixth', '../ownership/own_lower_v2.kon', 'return borrow_places(view m,ty,edit above)>1', 'return borrow_places(view m,ty,edit above)>0'],
    ['given-to-change-held-as-a-view', 'attack_sixth', '../ownership/own_lower_v2.kon', 'let is_edit=holds_edits(view m,if shown!=0 { shown } else { n.ty })', 'let is_edit=class_of(view m,n.ty)==o.Class.Edit'],
    ['given-to-look-held-as-an-edit', 'attack_sixth', '../ownership/own_lower_v2.kon', 'let is_edit=holds_edits(view m,if shown!=0 { shown } else { n.ty })', 'let is_edit=true'],
    ['given-in-part-held-by-the-whole', 'attack_sixth', '../ownership/own_lower_v2.kon', 'let is_edit=holds_edits(view m,if shown!=0 { shown } else { n.ty })', 'let is_edit=holds_edits(view m,n.ty)'],
    ['halves-owe-nothing', 'attack_sixth', 'source_ir_v2.kon', ' || spelled=="splitAt" || spelled=="$split_given" ||', ' ||'],
    ['halves-overlap', 'attack_sixth', 'llvm_native_v2.kon', '%slice{id}.right = insertvalue {s} {w}, i64 %slice{id}.cut, 1', '%slice{id}.right = insertvalue {s} {w}, i64 %slice{id}.first, 1'],
    ['no-cut-at-the-end', 'attack_sixth', 'llvm_native_v2.kon', '%slice{id}.last, %slice{id}.first\\n  %slice{id}.ok = icmp ule i64', '%slice{id}.last, %slice{id}.first\\n  %slice{id}.ok = icmp ult i64'],
    ['element-without-the-loan', 'attack_sixth', '../ownership/own_lower_v2.kon', '        if data!=0 { o.flow(edit b,current,data,step.span,s.flags | o.flag_whole()) }\n', ''],
    ['element-lent-by-the-slice', 'attack_sixth', '../ownership/own_lower_v2.kon', '    if s.sliced {\n', '    if false {\n'],
    ['loop-lent-by-the-slice', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if slice!=0 { lender=', 'if false { lender='],
    ['field-returned-as-the-whole', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if source!=0 && kept_reference(', 'if false && kept_reference('],
    ['called-by-its-reference-alone', 'attack_sixth', '../ownership/own_lower_v2.kon', 'signature=callable_signature(view m,element_of(view m,place_type(view m,n.a)))', 'signature=callable_signature(view m,place_type(view m,n.a))'],
    ['closures-out-of-a-transaction', 'attack_sixth', 'looks_v2.kon', '    return took_outside(edit state, ty, before)', '    return false'],
    ['reference-anywhere-lends-on', 'attack_sixth', '../ownership/own_lower_v2.kon', '        if steps.length==0 { return false }\n', '        if steps.length==0 { return true }\n'],
    ['store-raced', 'attack_sixth', 'race_v2.kon', 'if own_store(t, base + 6, operand_end(t, base + 6, stop)) {', 'if false {'],
    ['shown-bytes-as-text', 'attack_sixth', '../ownership/own_check_v2.kon', 'if (inst.flags & o.flag_static())!=0 {', 'if false {'],
    ['shown-by-the-caller', 'attack_sixth', '../ownership/own_lower_v2.kon', 'return shown!=0 && m.types[shown-1].kind!=ir.TypeKind.StaticText && lasting(', 'return shown!=0 && lasting('],
    ['shown-inside-the-callers', 'attack_sixth', '../ownership/own_lower_v2.kon', 'ir.slice_kind(k) { return own }', 'ir.slice_kind(k) { return true }'],
    ['text-out-of-an-option', 'attack_sixth', 'source_ir_v2.kon', 'if shown_text(view state, found.unwrap().first) && !out.changing {', 'if false {'],
    ['view-moved-out-of-a-call', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if !copy(view m,ty) && value.class!=o.Class.View { kind=o.Access.Move', 'if !copy(view m,ty) { kind=o.Access.Move'],
    ['edit-read-out-of-a-call', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if !copy(view m,ty) && value.class!=o.Class.View { kind=o.Access.Move', 'if !copy(view m,ty) && value.class==o.Class.Owned { kind=o.Access.Move'],
    ['compared-and-let-go', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if s.looked_at==id { return p }', 'if s.looked_at==id { return 0 }'],
    ['loans-ignored', 'spec_rules', '../ownership/own_check_v2.kon', 'if l+1!=inst.loan && conflicts(', 'if false && conflicts('],
    ['writes-anywhere', 'spec_rules', '../ownership/own_check_v2.kon', 'if denied { o.report(', 'if false { o.report('],
    ['escapes-allowed', 'spec_rules', '../ownership/own_check_v2.kon', 'if bad {\n                        var code=o.Code.Borrow003', 'if false {\n                        var code=o.Code.Borrow003'],
    ['self-borrows-allowed', 'spec_rules', '../ownership/own_check_v2.kon', 'if state.selfs.length!=0 {', 'if false {'],
    ['moves-unmarked', 'spec_rules', '../ownership/own_lower_v2.kon', 'if n.kind==ir.NodeKind.Read && !copied_pointee(view m,n) && !copy(', 'if false && !copied_pointee(view m,n) && !copy('],
    ['captures-unmarked', 'spec_rules', '../ownership/own_lower_v2.kon', 'if !is_copy { report(edit b,o.Code.Own002,captured.span)', 'if false { report(edit b,o.Code.Own002,captured.span)'],
    ['return-in-defer', 'spec_rules', '../ownership/own_lower_v2.kon', 'if !cl.allowed(view c,cl.Exit.Return) { report(', 'if false { report('],
    ['box-of-a-dyn-lent-to-nobody', 'attack_sixth', '../ownership/own_lower_v2.kon', 'if receiver.kind==ir.NodeKind.Cast && dyn_handle(view m,receiver.ty) { receiver=node(view m,receiver.a) }', ''],
    ['borrow-behind-dyn', 'spec_rules', '../ownership/own_lower_v2.kon', 'if handle.kind==ir.TypeKind.Box && holds_borrows(view m,handle.element) {', 'if false {'],
    ['foreign-without-unsafe', 'spec_rules', 'source_ir_v2.kon', '.kind==ir.DeclKind.Foreign && state.unsafe_depth==0 {', '.kind==ir.DeclKind.Foreign && false {'],
    ['raw-read-without-unsafe', 'spec_rules', 'source_ir_v2.kon', 'func raw_load(state:edit State, tree:view syn.Output, source:ViewSlice<u8>, value:syn.Node):u64 {\n    if state.unsafe_depth==0 { return problem(edit state,Error.Unsafe,value) }\n', 'func raw_load(state:edit State, tree:view syn.Output, source:ViewSlice<u8>, value:syn.Node):u64 {\n'],
    ['raw-owner-without-unsafe', 'spec_rules', 'source_ir_v2.kon', 'func raw_adopt(state:edit State, tree:view syn.Output, source:ViewSlice<u8>, value:syn.Node, mode:u64):u64 {\n    if state.unsafe_depth==0 { return problem(edit state,Error.Unsafe,value) }\n', 'func raw_adopt(state:edit State, tree:view syn.Output, source:ViewSlice<u8>, value:syn.Node, mode:u64):u64 {\n'],
    ['owners-to-c', 'spec_rules', 'source_ir_v2.kon', 'if !compatible { problem(edit state,Error.Ffi', 'if false { problem(edit state,Error.Ffi'],
    ['slices-from-c', 'spec_rules', 'source_ir_v2.kon', 'if boundary && !ffi_type(edit state,result,false,0) {', 'if false {'],
    ['parts-dead-while-built', 'spec_rules', '../ownership/own_lower_v2.kon', '    if slice_reservation!=0 { activate_receiver(', '    let late:u64=holder_of(view b,top)\n    o.init(edit b,late,n.span,s.flags)\n    if slice_reservation!=0 { activate_receiver('],
    ['captures-dead-while-built', 'spec_rules', '../ownership/own_lower_v2.kon', '    if complete { s.last_value=event(view b,edit s,exec.EventKind.Evaluate,id,n.ty,take values,0) }', '    let late:u64=holder_of(view b,top)\n    o.init(edit b,late,n.span,s.flags)\n    if complete { s.last_value=event(view b,edit s,exec.EventKind.Evaluate,id,n.ty,take values,0) }'],
    ['left-side-not-lent', 'spec_rules', '../ownership/own_lower_v2.kon', '                lent=keep_operand(view m,edit b,edit s,first,first_value,n.span)\n', ''],
    ['last-round-still-held', 'spec_rules', '../ownership/own_lower_v2.kon', '    o.kill(edit b,top,span,s.flags)\n    o.init(edit b,result,span,s.flags)\n    return top', '    o.init(edit b,result,span,s.flags)\n    return top'],
    ['callbacks-with-captures', 'spec_rules', 'source_ir_v2.kon', '(state.module.nodes)[argument-1].kind!=ir.NodeKind.FunctionValue {', 'false {'],
];

// Suites that are part of expected_programs.kon, which SEED builds once for all of them.
const IN_KON = { slices: 'slices', local_inference: 'local-inference', decreases: 'decreases', no_drop: 'no-drop' };
const expected = path.join(root, `target/expected-programs-${process.pid}.exe`);

// With `first`, stops the program at the first failed assertion it reports: one is enough.
// `overlay`: the changed file in place of the one it was made from, for a program of the suite that imports the compiler.
function run(program, args, first, dir = path.join(root, 'target'), overlay = '') {
    return new Promise((done, fail) => {
        const child = spawn(program, args, { cwd: root, env: { ...process.env, KON_CC: clang, KON_Z3: z3, KON_TEST_DIR: dir, KON_SOURCE_OVERLAY: overlay }, windowsHide: true });
        let text = '';
        child.stdout.on('data', d => { text += d; });
        child.stderr.on('data', d => {
            text += d;
            if (first && /AssertionError[^\n]*\n/.test(text)) {
                first = false;
                // With the compilers and provers it started.
                if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
                else child.kill();
            }
        });
        child.on('error', fail);
        child.on('close', status => done({ status: status === null ? 1 : status, text }));
    });
}
async function test([name, suite, file, from, to, ...also]) {
    const work = fs.mkdtempSync(path.join(root, 'target/mutant-'));
    try {
        for (const dir of ['compiler', 'ownership', 'ir', 'lib', 'diagnostics', 'migration', 'dist', 'bootstrap', 'tools/port', 'tools/common', 'engine/senses']) {
            const source = path.join(root, 'v2', dir);
            if (fs.existsSync(source)) fs.cpSync(source, path.join(work, 'v2', dir), { recursive: true, filter: f => !/[\\/]tests([\\/]|$)/.test(path.relative(source, f)) });
        }
        for (const [where, old, made] of file ? [[file, from, to], ...(also.length ? [also] : [])] : []) {
            const target = path.join(work, 'v2/compiler', where);
            const text = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
            assert.equal(text.split(old).length, 2, `${name}: the text to change must stand once in ${where}`);
            fs.writeFileSync(target, text.replace(old, () => made));
        }
        const out = path.join(work, 'out');
        fs.cpSync(libs, out, { recursive: true, filter: f => !/kon-objects|\.exe$/.test(f) });
        const kon = path.join(out, 'kon.exe');
        const built = await run(seed, ['build', path.join(work, 'v2/compiler/cli_v2.kon'), '--kon-opt', '--large-program', '-o', kon, '--link', path.join(libs, 'runtime/host.o')]);
        assert.equal(built.status, 0, `${name} does not build: ${built.text}`);
        const instead = file ? `${path.join(root, 'v2/compiler', file)}|${path.join(work, 'v2/compiler', file)}` : '';
        const said = suite in IN_KON ? await run(expected, [kon, clang, z3, IN_KON[suite]], false, work, instead)
            : await run(process.execPath, [path.join(__dirname, suite + '.js'), kon, clang, z3], true, work, instead);
        const why = said.text.split('\n').find(line => /AssertionError|^FAIL /.test(line)) || said.text.slice(0, 200);
        if (!file) {
            assert.equal(said.status, 0, `${suite} fails on a compiler without a fault, so it can show nothing (is LIBS of this tree?): ${said.text.slice(0, 3000)}`);
            console.log(`${name}: ${suite} passes`);
            return true;
        }
        console.log(`${name}: ${said.status === 0 ? 'NOT CAUGHT' : 'caught'} by ${suite}${said.status === 0 ? '' : ` (${why.trim().slice(0, 160)})`}`);
        return said.status !== 0;
    } finally {
        // A prover that was just stopped can hold a file for a while: that says nothing about the fault.
        try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }); }
        catch (error) { console.log(`left behind: ${work} (${error.code})`); }
    }
}
async function all() {
    const wanted = mutants.filter(m => !only || only.split(',').includes(m[0]) || only.split(',').includes(m[1]));
    assert.ok(wanted.length > 0, 'no such mutant');
    if (wanted.some(m => m[1] in IN_KON)) {
        const built = await run(seed, ['build', path.join(__dirname, 'expected_programs.kon'), '--kon-opt', '-o', expected]);
        assert.equal(built.status, 0, `expected_programs.kon does not build: ${built.text}`);
    }
    for (const suite of new Set(wanted.map(m => m[1]))) await test(['without a fault', suite]);
    let next = 0;
    let caught = 0;
    const worker = async () => { while (next < wanted.length) if (await test(wanted[next++])) caught++; };
    await Promise.all([worker(), worker()]);
    fs.rmSync(expected, { force: true });
    console.log(`verify-mutants: ${caught} of ${wanted.length} planted faults caught${caught === wanted.length ? ': PASS' : ''}`);
    process.exit(caught === wanted.length ? 0 : 1);
}
all().catch(error => { console.error(error); process.exit(1); });
