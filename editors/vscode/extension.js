'use strict';
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const cp = require('child_process');
const os = require('os');
const lsp = require('./lsp_vscode');
const timeline = require('./replay_timeline');
let languageService;
const { parseErrors, withoutRepeats, chooseCompiler } = require('./kon_errors');
const trapLinks = require('./trap_links');

/**
 * KonLang v2.0 Offline Diagnostic Catalog
 * Sourced directly from KON_V2_SPEC.md §11 & §11.1
 */
const V2_DIAGNOSTICS = {
  'K2-SYN-001': {
    title: 'Semicolon or multiple statements on one line',
    why: 'KonLang v2 has no statement semicolon separator. Every statement is terminated by a significant newline.',
    invalid: 'let x = 1; let y = 2',
    fix: 'Put each statement on its own line:\nlet x = 1\nlet y = 2'
  },
  'K2-SYN-002': {
    title: 'Missing newline/block separator',
    why: 'A logical statement was not terminated before the next statement started.',
    invalid: 'let x = 1 let y = 2',
    fix: 'Add a newline between the statements.'
  },
  'K2-SYN-003': {
    title: 'Legacy v1 syntax rejected in v2',
    why: 'KonLang v2 has one unified syntax. Constructs like `fn`, `let mut`, `Vec<T>`, `?`, `->`, and `impl` are not accepted.',
    invalid: 'fn square(x: i32) -> i32 { ... }',
    fix: 'Use v2 canonical syntax: `func square(x: i32): i32 { ... }`'
  },
  'K2-TYPE-001': {
    title: 'Empty collection cannot infer element type',
    why: 'Empty `[]` or `list[]` has no contextual expected type to infer its element type `T`.',
    invalid: 'let values = list[]',
    fix: 'Provide an explicit type annotation: `let values: List<i32> = list[]`'
  },
  'K2-TYPE-002': {
    title: 'Incompatible assignment or argument type',
    why: 'Static type checking prevented assigning a value of an unexpected type.',
    invalid: 'var age = 20\nage = "twenty"',
    fix: 'Ensure the assigned value matches the declared variable type.'
  },
  'K2-ALIAS-001': {
    title: 'Cyclic type alias expansion',
    why: 'Type alias expansion must terminate; recursive aliases are rejected even if using Box/Option/List.',
    invalid: 'type Loop = Box<Loop>',
    fix: 'Use a nominal struct or enum for recursive structures instead of a type alias.'
  },
  'K2-ALIAS-002': {
    title: 'Duplicate type name or invalid alias visibility',
    why: 'An alias shadows an existing type or exposes a private type in a public alias.',
    invalid: 'type Count = i32\ntype Count = u32',
    fix: 'Use unique names and ensure aliased types match the alias visibility.'
  },
  'K2-OWN-001': {
    title: 'Move from already-moved place',
    why: 'Affine values can only be consumed once. A binding was read after its ownership was transferred.',
    invalid: 'let bag = Bag { values: list[1] }\nlet v = (take bag).consume()\nprint(bag.values.length)',
    fix: 'Do not access bindings after passing them with `take` or consuming methods.'
  },
  'K2-OWN-002': {
    title: 'Named affine argument passed to owning parameter without take',
    why: 'KonLang v2 forbids silent owner moves. Passing a named affine owner to a by-value parameter requires `take`.',
    invalid: 'consume(player)',
    fix: 'Mark the transfer explicitly: `consume(take player)`'
  },
  'K2-CALL-001': {
    title: 'Edit argument missing edit or illegal auto loan',
    why: 'Exclusive mutation requires explicit `edit`. Only read-only `view` borrowing can be inferred automatically.',
    invalid: 'heal(player, 20)',
    fix: 'Pass the exclusive loan explicitly: `heal(edit player, 20)`'
  },
  'K2-DEFER-001': {
    title: 'Deferred action error or illegal control transfer',
    why: 'A `defer` block cannot contain return, break, continue, or leave unhandled Result errors.',
    invalid: 'defer { return 0 }',
    fix: 'Keep `defer` bodies as pure unit-effect cleanup actions.'
  },
  'K2-BORROW-001': {
    title: 'Overlapping shared and exclusive loans',
    why: 'An exclusive `edit` loan cannot be granted while a `view` loan over the same place is live.',
    invalid: 'let reading = view n\nlet writing = edit n\nprint(reading)',
    fix: 'Ensure the read loan is no longer used before taking an exclusive loan.'
  },
  'K2-BORROW-002': {
    title: 'Cannot edit immutable storage',
    why: 'Attempted to create an `edit` loan from an immutable `let` binding.',
    invalid: 'let n = 10\nlet writing = edit n',
    fix: 'Declare the variable as mutable with `var`: `var n = 10`'
  },
  'K2-BORROW-003': {
    title: 'Illegal returned borrow origin or escape',
    why: 'A function returning a borrow must declare its origin parameter with `from paramName`.',
    invalid: 'func first<T>(items: view List<T>): view T { return view items[0] }',
    fix: 'Add the source annotation: `func first<T>(items: view List<T>): view T from items`'
  },
  'K2-TEXT-001': {
    title: 'Ambiguous string length property',
    why: 'KonLang v2 removed `.length` from strings to eliminate ambiguity between bytes and characters.',
    invalid: 'print(text.length)',
    fix: 'Use `text.byteLength` for UTF-8 bytes, `text.characterCount()` for code points, or `text.graphemeCount()` for visual clusters.'
  },
  'K2-OWN-004': {
    title: 'Cannot move local variable on return while borrowed',
    why: 'A local variable cannot be implicitly or explicitly moved while an active view or edit loan over it exists.',
    invalid: 'let text = String("data")\nlet b: view String = view text\nreturn text',
    fix: 'Ensure all borrow loans over the variable terminate before returning it.'
  },
  'K2-OWN-005': {
    title: 'Cannot return previously moved variable',
    why: 'An owned variable was already moved earlier in the function and cannot be returned.',
    invalid: 'consume(take text)\nreturn text',
    fix: 'Do not access or return a variable after it has been moved.'
  },
  'K2-OWN-007': {
    title: 'Cannot return borrowed capability as owned',
    why: 'A borrowed capability (view T or edit T) cannot be returned when an owning return type T is expected.',
    invalid: 'func escape(r: view String): String { return r }',
    fix: 'Return an owned value or change the function signature to return view String from r.'
  },
  'K2-DEFER-003': {
    title: 'Cannot move local variable referenced in pending defer',
    why: 'LIFO defer blocks execute after the return value expression is evaluated. A local variable referenced in a defer block must remain alive locally until all defers finish.',
    invalid: 'let text = String("data")\ndefer { print(text) }\nreturn text',
    fix: 'Do not move variables that are required by subsequent defer cleanup blocks.'
  },
  'K2-GUARD-001': {
    title: 'Mutation or exclusive edit forbidden in when guard',
    why: 'Match pattern guards must be pure and side-effect free. Invoking methods with edit self or mutating state during guard evaluation is strictly forbidden (§8.2, §25.3).',
    invalid: 'Signal.Tick(t) when ctx.bump() => { ... }',
    fix: 'Remove mutation from guard; perform mutations inside the match arm body instead.'
  },
  'K2-GUARD-002': {
    title: 'I/O, foreign calls, or unverified side effects in when guard',
    why: 'Pattern guards evaluate speculatively and must not perform observable I/O (e.g. print, file writes) or invoke unverified foreign functions (§8.2, §25.3).',
    invalid: 'Event.Data(v) when print(v) => { ... }',
    fix: 'Keep guards as pure read-only boolean tests.'
  },
  'K2-GUARD-003': {
    title: 'Heap allocation forbidden in when guard',
    why: 'Pattern guards must not allocate heap memory to prevent memory overhead or leaks on failed pattern branches (§8.2, §25.3).',
    invalid: 'Key.Entry(k) when String(k).byteLength > 0 => { ... }',
    fix: 'Use pure scalar comparisons or precomputed values for pattern guards.'
  },
  'K2-GUARD-004': {
    title: 'Scope exit registration (defer) forbidden in when guard',
    why: 'Pattern guards cannot register deferred actions (§8.2, §25.3).',
    invalid: 'Pattern when (defer cleanup()) => { ... }',
    fix: 'Register defer actions within the surrounding function or arm block.'
  }
};

/**
 * KonLang v2 Keywords & Hover Documentation
 */
const HOVER_DOCS = {
  'func': '**func** (KonLang v2.0)\n\nDeclares a function or method.\n\n```kon\nfunc name(params): ReturnType {\n    // body\n}\n```\nReturn type annotation `: Type` appears after `)`. Omission means `unit`.',
  'let': '**let** (KonLang v2.0)\n\nBinds an immutable variable. Reassignment or taking an `edit` loan is forbidden.\n\n```kon\nlet x = 42\n```',
  'var': '**var** (KonLang v2.0)\n\nBinds a mutable variable whose value can be reassigned or borrowed exclusively via `edit`.\n\n```kon\nvar count = 0\ncount += 1\n```',
  'view': '**view** (KonLang v2.0)\n\nCreates a **shared read-only loan** (`view T`) of an initialized place. Multiple `view` loans may coexist without conflict.\n\n```kon\nfunc inspect(player: view Player) { ... }\n```',
  'edit': '**edit** (KonLang v2.0)\n\nCreates an **exclusive mutable loan** (`edit T`). Excludes all other overlapping reads, writes, and loans.\n\n```kon\nfunc heal(player: edit Player, amount: i32) { ... }\nheal(edit player, 20)\n```',
  'take': '**take** (KonLang v2.0 Revision 1.4)\n\nExplicitly transfers ownership of a named non-Copy owner across bindings (`let b = take a`), assignments, call arguments (`consume(take a)`), struct/enum init, and closures.\n\n**Safe Implicit Move on Return (§2.3, §25.1):** Returning an unborrowed, eligible owned local variable (`return name`) does NOT require `take`.\n\n```kon\nconsume(take player)\n(take bag).consume()\n```',
  'return': '**return** (KonLang v2.0 Revision 1.4)\n\nReturns from the current function. Supports **Safe Implicit Move on Return** for unborrowed, owned local variables without requiring `take` (§2.3, §25.1).\n\n```kon\nfunc createGreeting(): String {\n    let msg = String("Hello")\n    return msg // Safe implicit move of msg\n}\n```',
  'defer': '**defer** (KonLang v2.0)\n\nRegisters a deterministic cleanup action executed in LIFO order upon exiting the enclosing lexical block.\n\n```kon\ndefer {\n    print("Cleanup done")\n}\n```',
  'try': '**try** (KonLang v2.0)\n\nPrefix operator for explicit error propagation. Unwraps `ok(T)`/`some(T)`, or early-returns `err(E)`/`none`.\n\n```kon\nlet contents = try File.read(path)\n```',
  'struct': '**struct** (KonLang v2.0)\n\nDeclares a nominal composite data type. In KonLang v2, methods live directly inside the struct body.\n\n```kon\nstruct Player {\n    name: String\n    health: i32\n\n    func isAlive(view self): bool {\n        return self.health > 0\n    }\n}\n```',
  'enum': '**enum** (KonLang v2.0)\n\nDeclares an algebraic tagged union. May define associated payload variants and inline methods.\n\n```kon\nenum Message {\n    Quit\n    Text(String)\n}\n```',
  'interface': '**interface** (KonLang v2.0)\n\nDefines a set of required method signatures. Types opt-in at declaration with `implements`.\n\n```kon\ninterface Show {\n    func toText(view self): String\n}\n```',
  'implements': '**implements** (KonLang v2.0)\n\nDeclares interface conformance directly on a `struct` or `enum`.\n\n```kon\nstruct Player implements Show {\n    ...\n}\n```',
  'type': '**type** (KonLang v2.0)\n\nDeclares a transparent type alias at module scope. Expands without creating a distinct nominal type.\n\n```kon\ntype Players = List<Player>\n```',
  'const': '**const** (KonLang v2.0)\n\nDeclares a pure compile-time constant integer or boolean at module scope or as a generic value parameter.\n\n```kon\nconst DefaultSlots: u64 = 16\nstruct Buffer<T, const Count: u64> { data: [T; Count] }\n```',
  'match': '**match** (KonLang v2.0)\n\nExhaustive pattern matching construct. Can be used as an expression or statement.\n\n```kon\nmatch result {\n    ok(val) => { print(val) }\n    err(e) => { print("Error") }\n}\n```',
  'when': '**when** (KonLang v2.0 Revision 1.4)\n\nPattern guard attaching to any match arm. Evaluated under the **Automatic Guard Effect Inference** contract (§8.2, §25.3). Must be pure and side-effect free without mutation, I/O, or allocation.\n\n```kon\nmatch action {\n    Action.Attack(power) when power > 50 => { print("Critical") }\n    Action.Attack(power) when isCritical(power) => { print("High") }\n    _ => { print("Normal") }\n}\n```',
  'from': '**from** (KonLang v2.0 Revision 1.4)\n\nExplicit lifetime origin annotation for borrowed returns. Supports single origin `from param` and multi-origin `from (a, b)` for aggregate projections.\n\n```kon\nfunc borrowPair(a: view Config, b: view Config): ConfigPair from (a, b) {\n    return ConfigPair { left: a, right: b }\n}\n```',
  'capture': '**capture** (KonLang v2.0 Revision 1.4)\n\nExplicit environment capture clause for closures: `capture(view x, edit y, take z)`. Non-Copy moves require `take`.\n\n```kon\nlet add = capture(view offset) |x: i32|: i32 { x + offset }\n```',
  'move': '**move** (KonLang v2.0)\n\nExplicit consuming iteration marker for `for` loops.\n\n```kon\nfor item in move generator { ... }\n```',
  'list': '**list** (KonLang v2.0)\n\nConstructs an owned dynamic `List<T>` on the heap.\n\n```kon\nvar dynamic = list[10, 20, 30]\n```'
};

/**
 * KonLang Document Symbol Provider
 */
class KonDocumentSymbolProvider {
  provideDocumentSymbols(document) {
    const symbols = [];
    const text = document.getText();
    const lines = text.split(/\r?\n/);

    let currentStructOrEnum = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (trimmed.startsWith('//') || trimmed.length === 0) {
        continue;
      }

      // Check for closing brace of struct/enum/interface
      if (currentStructOrEnum && /^\s*\}/.test(line)) {
        currentStructOrEnum.range = new vscode.Range(currentStructOrEnum.range.start, new vscode.Position(i, line.length));
        symbols.push(currentStructOrEnum);
        currentStructOrEnum = null;
        continue;
      }

      // struct / enum / interface declaration
      const typeMatch = line.match(/^\s*(?:pub\s+)?(struct|enum|interface)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (typeMatch) {
        const kind = typeMatch[1] === 'struct' ? vscode.SymbolKind.Struct
          : typeMatch[1] === 'enum' ? vscode.SymbolKind.Enum
          : vscode.SymbolKind.Interface;
        const name = typeMatch[2];
        const range = new vscode.Range(i, 0, i, line.length);
        currentStructOrEnum = new vscode.DocumentSymbol(name, typeMatch[1], kind, range, range);
        continue;
      }

      // type alias
      const aliasMatch = line.match(/^\s*(?:pub\s+)?type\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (aliasMatch) {
        const name = aliasMatch[1];
        const range = new vscode.Range(i, 0, i, line.length);
        symbols.push(new vscode.DocumentSymbol(name, 'type alias', vscode.SymbolKind.TypeParameter, range, range));
        continue;
      }

      // const declaration
      const constMatch = line.match(/^\s*(?:pub\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (constMatch) {
        const name = constMatch[1];
        const range = new vscode.Range(i, 0, i, line.length);
        symbols.push(new vscode.DocumentSymbol(name, 'constant', vscode.SymbolKind.Constant, range, range));
        continue;
      }

      // func declaration (method inside struct/enum/interface or top-level function)
      const funcMatch = line.match(/^\s*(?:pub\s+)?(?:export\s+)?func\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (funcMatch) {
        const name = funcMatch[1];
        const range = new vscode.Range(i, 0, i, line.length);
        if (currentStructOrEnum) {
          currentStructOrEnum.children.push(new vscode.DocumentSymbol(name, 'method', vscode.SymbolKind.Method, range, range));
        } else {
          symbols.push(new vscode.DocumentSymbol(name, 'function', vscode.SymbolKind.Function, range, range));
        }
        continue;
      }

      // field inside struct
      if (currentStructOrEnum && currentStructOrEnum.detail === 'struct') {
        const fieldMatch = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([^,;]+)/);
        if (fieldMatch && !fieldMatch[1].startsWith('func')) {
          const name = fieldMatch[1];
          const typeName = fieldMatch[2].trim();
          const range = new vscode.Range(i, 0, i, line.length);
          currentStructOrEnum.children.push(new vscode.DocumentSymbol(name, typeName, vscode.SymbolKind.Field, range, range));
        }
      }

      // variant inside enum
      if (currentStructOrEnum && currentStructOrEnum.detail === 'enum') {
        const variantMatch = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)(?:\s*\([^)]*\))?/);
        if (variantMatch && variantMatch[1] !== 'func') {
          const name = variantMatch[1];
          const range = new vscode.Range(i, 0, i, line.length);
          currentStructOrEnum.children.push(new vscode.DocumentSymbol(name, 'variant', vscode.SymbolKind.EnumMember, range, range));
        }
      }
    }

    if (currentStructOrEnum) {
      symbols.push(currentStructOrEnum);
    }

    return symbols;
  }
}

/**
 * KonLang Hover Provider
 */
class KonHoverProvider {
  provideHover(document, position) {
    const range = document.getWordRangeAtPosition(position);
    if (!range) return null;
    const word = document.getText(range);

    if (HOVER_DOCS[word]) {
      return new vscode.Hover(new vscode.MarkdownString(HOVER_DOCS[word]));
    }

    // Diagnostics code hover
    if (V2_DIAGNOSTICS[word]) {
      const diag = V2_DIAGNOSTICS[word];
      const content = new vscode.MarkdownString();
      content.appendMarkdown(`### ${word}: ${diag.title}\n\n`);
      content.appendMarkdown(`${diag.why}\n\n`);
      content.appendMarkdown(`**Invalid:**\n\`\`\`kon\n${diag.invalid}\n\`\`\`\n\n`);
      content.appendMarkdown(`**Fix:**\n\`\`\`kon\n${diag.fix}\n\`\`\``);
      return new vscode.Hover(content);
    }

    // Built-in types hover
    const typeDocs = {
      'String': '**String** (KonLang v2.0)\n\nOwned, heap-allocated dynamic UTF-8 text buffer.\n- `.byteLength`: UTF-8 bytes count\n- `.characterCount()`: Unicode scalar values count\n- `.graphemeCount()`: Extended grapheme clusters count\n- `.append(source)`: Mutate and append text',
      'List': '**List<T>** (KonLang v2.0)\n\nOwned heap-allocated dynamic list replacing v1 `Vec<T>`.\n- `.length`: Element count\n- `.add(value)`: Append element\n- `.pop()`: Remove & return last element\n- `.remove(index)`: Remove & shift tail',
      'Option': '**Option<T>** (KonLang v2.0)\n\nRepresents an optional value (`some(T)` or `none`).\n- `.isSome()`: Branch refinement check\n- `.isNone()`: Check if none\n- `.unwrap()`: Extract payload',
      'Result': '**Result<T, E>** (KonLang v2.0)\n\nRepresents success (`ok(T)`) or failure (`err(E)`).\n- `.isOk()` / `.isErr()`: Branch refinement check\n- `try`: Error propagation operator',
      'Arena': '**Arena** (KonLang v2.0 Allocator)\n\nRegion-based memory allocator resource. Created with `Arena.create(capacity)`.\nPassed with `take arena` to `AllocList<T, Arena>`.',
      'AllocList': '**AllocList<T, A>** (KonLang v2.0)\n\nList with user-selected allocator `A: Allocator`. Takes ownership of the allocator without hidden globals.'
    };

    if (typeDocs[word]) {
      return new vscode.Hover(new vscode.MarkdownString(typeDocs[word]));
    }

    return null;
  }
}

/**
 * Diagnostic collection
 */
let diagnosticCollection;

function findCompilerExecutable() {
  const setting = vscode.workspace.getConfiguration('konlang').get('compilerPath');
  return chooseCompiler(setting, process.env.LOCALAPPDATA, fs.existsSync);
}

function linkArguments() {
  const files = vscode.workspace.getConfiguration('konlang').get('link') || [];
  return files.length ? ['--link', ...files] : [];
}

let missingCompilerShown = false;

function reportMissingCompiler() {
  if (missingCompilerShown) return;
  missingCompilerShown = true;
  vscode.window.showErrorMessage('KonLang: kon.exe was not found. Put it at %LOCALAPPDATA%\\Kon\\kon.exe, on PATH, or set konlang.compilerPath.');
}

// The word at the position, so the mark can be seen; one character if there is none.
function markAt(document, line, column) {
  const start = new vscode.Position(line, column);
  const word = document ? document.getWordRangeAtPosition(start) : undefined;
  return word || new vscode.Range(start, new vscode.Position(line, column + 1));
}

function documentFor(file) {
  return vscode.workspace.textDocuments.find(item => path.normalize(item.uri.fsPath).toLowerCase() === path.normalize(file).toLowerCase());
}

let latestCheck = 0;
// Which files each checked program last marked, so that fixing it clears them all.
const markedBy = new Map();

function runCompilerCheck(document) {
  if (!document || document.languageId !== 'kon' || document.uri.scheme !== 'file') return;
  const filePath = document.uri.fsPath;
  const compiler = findCompilerExecutable();
  const thisCheck = ++latestCheck;

  cp.execFile(compiler, ['check', filePath, ...lsp.overflowWords(vscode), ...linkArguments()], { cwd: path.dirname(filePath), maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (thisCheck !== latestCheck) return;
    if (error && error.code === 'ENOENT') {
      reportMissingCompiler();
      return;
    }
    for (const uri of markedBy.get(filePath) || []) diagnosticCollection.delete(uri);
    const byFile = new Map();
    for (const item of withoutRepeats(parseErrors((stdout || '') + (stderr || '')))) {
      const file = item.file || filePath;
      const line = Math.max(0, item.line - 1);
      const column = Math.max(0, item.column - 1);
      const severity = item.file ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
      const diagnostic = new vscode.Diagnostic(markAt(documentFor(file), line, column), item.message, severity);
      diagnostic.source = 'kon';
      diagnostic.code = item.code;
      diagnostic.relatedInformation = item.related.map(place => new vscode.DiagnosticRelatedInformation(
        new vscode.Location(vscode.Uri.file(place.file), markAt(documentFor(place.file), Math.max(0, place.line - 1), Math.max(0, place.column - 1))),
        'Related place'));
      if (!byFile.has(file)) byFile.set(file, []);
      byFile.get(file).push(diagnostic);
    }
    const marked = [];
    for (const [file, list] of byFile) {
      const uri = vscode.Uri.file(file);
      diagnosticCollection.set(uri, list);
      marked.push(uri);
    }
    markedBy.set(filePath, marked);
  });
}

// The text kon fmt gives for this buffer, which may not be saved yet. Nothing to change if it refuses, as for a file that
// does not parse; the error marks already say why.
function formatDocument(document) {
  return new Promise((resolve) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'kon-fmt-'));
    const file = path.join(folder, 'buffer.kon');
    const finish = (edits) => {
      fs.rmSync(folder, { recursive: true, force: true });
      resolve(edits);
    };
    fs.writeFileSync(file, document.getText());
    cp.execFile(findCompilerExecutable(), ['fmt', '--stdout', file], { maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error) {
        if (error.code === 'ENOENT') reportMissingCompiler();
        finish([]);
        return;
      }
      if (stdout === document.getText()) {
        finish([]);
        return;
      }
      const whole = new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length));
      finish([vscode.TextEdit.replace(whole, stdout)]);
    });
  });
}

// Saves the file and runs it in the terminal, where it can print and read input.
async function runCurrentFile(kind, extra) {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'kon') {
    vscode.window.showWarningMessage('KonLang: open a .kon file first.');
    return;
  }
  if (editor.document.isUntitled) {
    vscode.window.showWarningMessage('KonLang: save the file first.');
    return;
  }
  await editor.document.save();
  const filePath = editor.document.uri.fsPath;
  const execution = new vscode.ProcessExecution(findCompilerExecutable(), [kind, filePath, ...extra, ...lsp.overflowWords(vscode), ...linkArguments()], { cwd: path.dirname(filePath) });
  const task = new vscode.Task({ type: 'konlang', kind }, vscode.TaskScope.Workspace, kind + ' ' + path.basename(filePath), 'kon', execution);
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, focus: true, clear: true, panel: vscode.TaskPanelKind.Dedicated };
  await vscode.tasks.executeTask(task);
}

// What F5 starts: the open file, unless launch.json says otherwise. `kon debug --dap` builds it and speaks with the editor.
function debugConfiguration(folder, config) {
  const editor = vscode.window.activeTextEditor;
  if (!config.type && !config.request) {
    if (!editor || editor.document.languageId !== 'kon') return config;
    Object.assign(config, { type: 'kon', request: 'launch', name: 'Debug this Kon file', program: editor.document.uri.fsPath });
  }
  if (!config.cwd) config.cwd = folder ? folder.uri.fsPath : path.dirname(config.program || '.');
  if (!config.link) config.link = vscode.workspace.getConfiguration('konlang').get('link') || [];
  return config;
}

async function debugCurrentFile() {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'kon' || editor.document.isUntitled) {
    vscode.window.showWarningMessage('KonLang: open a saved .kon file first.');
    return;
  }
  await editor.document.save();
  await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(editor.document.uri), { type: 'kon', request: 'launch', name: 'Debug this Kon file', program: editor.document.uri.fsPath });
}

// The library folders a one-file kon.exe has unpacked, newest first.
function unpackedToolchains() {
  const kept = path.join(process.env.LOCALAPPDATA || '', 'Kon', 'toolchain');
  try {
    return fs.readdirSync(kept).map(name => path.join(kept, name))
      .sort((left, right) => fs.statSync(right).mtimeMs - fs.statSync(left).mtimeMs);
  } catch { return []; }
}

// Opens the places of a trap report from the terminal.
const trapLinkProvider = {
  provideTerminalLinks(context) {
    const place = trapLinks.placeIn(context.line);
    return place ? [{ startIndex: place.start, length: place.length, tooltip: 'Open the Kon source', place }] : [];
  },
  async handleTerminalLink(link) {
    const { file, line } = link.place;
    const folders = (vscode.workspace.workspaceFolders || []).map(folder => folder.uri.fsPath);
    const known = trapLinks.candidates(file, folders, findCompilerExecutable(), unpackedToolchains()).find(item => fs.existsSync(item));
    // The project may be a folder inside the one that is open.
    const found = known ? vscode.Uri.file(known) : (await vscode.workspace.findFiles('**/' + file.replace(/^(\.\.\/)+/, ''), null, 1))[0];
    if (!found) {
      vscode.window.showWarningMessage(`KonLang: ${file} is in none of the open folders.`);
      return;
    }
    const start = new vscode.Position(line - 1, 0);
    await vscode.window.showTextDocument(found, { selection: new vscode.Range(start, start) });
  }
};

async function activate(context) {
  diagnosticCollection = vscode.languages.createDiagnosticCollection('konlang');
  context.subscriptions.push(diagnosticCollection);

  context.subscriptions.push(
    vscode.languages.registerDocumentSymbolProvider({ language: 'kon' }, new KonDocumentSymbolProvider())
  );
  context.subscriptions.push(vscode.languages.registerHoverProvider({language:'kon'},new KonHoverProvider()));
  context.subscriptions.push(vscode.window.registerTerminalLinkProvider(trapLinkProvider));
  try {
    languageService = await lsp.start(vscode,context,findCompilerExecutable(),diagnosticCollection);
  } catch (error) {
    // Preserve saved-project checks when the configured compiler cannot start its LSP.
    vscode.window.showErrorMessage(`Kon language server could not start: ${error.message}`);
    context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider({language:'kon'}, {provideDocumentFormattingEdits:formatDocument}));
  }

  // Register Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('konlang.check', () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) {
        if(languageService)languageService.check(editor.document);
        else runCompilerCheck(editor.document);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('konlang.explain', async () => {
      const code = await vscode.window.showInputBox({
        prompt: 'Enter KonLang Diagnostic Code (e.g., K2-BORROW-001, K2-OWN-002, K2-SYN-001)',
        placeHolder: 'K2-BORROW-001'
      });
      if (code && V2_DIAGNOSTICS[code.trim().toUpperCase()]) {
        const diag = V2_DIAGNOSTICS[code.trim().toUpperCase()];
        const panel = vscode.window.createWebviewPanel('konExplain', `KonLang: ${code}`, vscode.ViewColumn.Beside, {});
        panel.webview.html = `
          <!DOCTYPE html>
          <html>
          <body style="font-family: sans-serif; padding: 16px; line-height: 1.5;">
            <h2>${code}: ${diag.title}</h2>
            <p><strong>Why:</strong> ${diag.why}</p>
            <h3>Invalid Example:</h3>
            <pre style="background: #222; color: #f88; padding: 12px; border-radius: 4px;">${diag.invalid}</pre>
            <h3>Fix:</h3>
            <pre style="background: #222; color: #8f8; padding: 12px; border-radius: 4px;">${diag.fix}</pre>
          </body>
          </html>
        `;
      } else if (code) {
        vscode.window.showWarningMessage(`Unknown diagnostic code: ${code}. Check KonLang v2 Specification §11.`);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('konlang.replayTimeline', () => timeline.open(vscode, findCompilerExecutable()))
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('konlang.run', () => runCurrentFile('run', []))
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('konlang.runRelease', () => runCurrentFile('run', ['--release']))
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('konlang.debug', debugCurrentFile),
    vscode.debug.registerDebugConfigurationProvider('kon', { resolveDebugConfiguration: debugConfiguration }),
    vscode.debug.registerDebugAdapterDescriptorFactory('kon', { createDebugAdapterDescriptor: () => new vscode.DebugAdapterExecutable(findCompilerExecutable(), ['debug', '--dap']) })
  );

  // The LSP checks unsaved buffers; legacy compilers retain saved-project diagnostics.
  if (!languageService) {
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => runCompilerCheck(doc))
  );
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((doc) => runCompilerCheck(doc))
  );
  vscode.workspace.textDocuments.forEach((doc) => runCompilerCheck(doc));
  }

  console.log('KonLang v2.0 Visual Studio Code Extension activated.');
}

function deactivate() {
  if (diagnosticCollection) {
    diagnosticCollection.clear();
    diagnosticCollection.dispose();
  }
}

module.exports = {
  activate,
  deactivate
};
