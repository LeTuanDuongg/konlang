// Runs inside a real VS Code by e2e.js. Each step works on real files with the real compiler.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

const folder = process.env.KON_E2E_FOLDER;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function until(test, what, ms = 120000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = test();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out waiting for ' + what);
}

function diagnosticsOf(name) {
  return vscode.languages.getDiagnostics(vscode.Uri.file(path.join(folder, name)));
}

async function open(name) {
  const document = await vscode.workspace.openTextDocument(path.join(folder, name));
  await vscode.window.showTextDocument(document);
  return document;
}

async function run() {
  // An error appears on the right line as soon as the file is opened.
  const bad = await open('moved.kon');
  assert.strictEqual(bad.languageId, 'kon');
  const moved = await until(() => { const d = diagnosticsOf('moved.kon'); return d.length ? d : null; }, 'moved diagnostics');
  assert.strictEqual(moved[0].range.start.line, 3);
  assert.strictEqual(moved[0].severity, vscode.DiagnosticSeverity.Error);
  assert.match(moved[0].message, /^`a` was given away on line 3 and is gone/);
  assert.strictEqual(String(moved[0].code), 'K2-OWN-001');
  assert.strictEqual(moved[0].relatedInformation.length, 1);
  assert.strictEqual(moved[0].relatedInformation[0].location.range.start.line, 2);
  assert.ok(moved[0].range.end.character > moved[0].range.start.character, 'marks a word');

  // Fixing the file and saving clears it.
  const editor = vscode.window.activeTextEditor;
  await editor.edit(edit => edit.replace(new vscode.Range(3, 0, 3, bad.lineAt(3).text.length), '    print(b.length)'));
  await bad.save();
  await until(() => diagnosticsOf('moved.kon').length === 0, 'the error to clear');

  // An error in an imported file is shown on that file.
  await open('uses_bad.kon');
  const imported = await until(() => { const d = diagnosticsOf(path.join('sub', 'bad_module.kon')); return d.length ? d : null; }, 'imported diagnostics');
  assert.strictEqual(imported[0].range.start.line, 1);
  assert.match(imported[0].message, /is not defined here/);

  // Run saves first, and runs the program in the terminal with the library available.
  const program = await open('writes.kon');
  const ed = vscode.window.activeTextEditor;
  await ed.edit(edit => edit.replace(new vscode.Range(0, 0, 0, program.lineAt(0).text.length), '// unsaved edit'));
  assert.ok(program.isDirty);
  await vscode.commands.executeCommand('konlang.run');
  assert.ok(!program.isDirty, 'run saved the file');
  const marker = path.join(folder, 'chạy ra.txt');
  await until(() => fs.existsSync(marker), 'the program to run');
  assert.strictEqual(fs.readFileSync(marker, 'utf8'), 'đã chạy');

  // Saving formats, and a file that does not parse is left as typed.
  const messy = await open('messy.kon');
  const messyEditor = vscode.window.activeTextEditor;
  await messyEditor.edit(edit => edit.insert(new vscode.Position(0, 0), '// edited\n'));
  await messy.save();
  assert.strictEqual(fs.readFileSync(path.join(folder, 'messy.kon'), 'utf8'), '// edited\nfunc main(): i32 {\n    let x = 1 + 2\n\n    return x\n}\n');
  const broken = await open('broken.kon');
  const before = broken.getText();
  await vscode.commands.executeCommand('editor.action.formatDocument');
  await sleep(1500);
  assert.strictEqual(broken.getText(), before);

  // The button and F5 are offered for Kon files.
  const own = vscode.extensions.all.find(item => item.id === 'konlang.konlang');
  assert.ok(own, 'extension loaded');
  const contributes = own.packageJSON.contributes;
  assert.ok(contributes.menus['editor/title/run'].some(item => item.command === 'konlang.run'));
  assert.ok(contributes.keybindings.some(item => item.command === 'konlang.run' && item.key === 'f5'));

  // Semantic queries also work after opening unrelated malformed buffers above.
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  // Every semantic provider uses the real offline server, including unsaved buffers.
  const symbols=await open('symbols.kon');
  const symbolEditor=vscode.window.activeTextEditor;
  const dependencyUri=vscode.Uri.file(path.join(folder,'symbol_dep.kon'));
  const defined=await vscode.commands.executeCommand('vscode.executeDefinitionProvider',symbols.uri,new vscode.Position(2,23));
  assert.strictEqual(defined[0].uri.toString(),dependencyUri.toString());
  const hover=await vscode.commands.executeCommand('vscode.executeHoverProvider',symbols.uri,new vscode.Position(3,14));
  assert.ok(hover.some(h=>h.contents.some(c=>c.value==='i32')));
  const references=await vscode.commands.executeCommand('vscode.executeReferenceProvider',symbols.uri,new vscode.Position(2,23));
  assert.strictEqual(references.length,2);
  const completions=await vscode.commands.executeCommand('vscode.executeCompletionItemProvider',symbols.uri,new vscode.Position(2,21));
  assert.ok(completions.items.some(item=>(item.label.label||item.label)==='identity'),JSON.stringify(completions));
  // Between the brackets of a call its parameters are shown.
  const help=await vscode.commands.executeCommand('vscode.executeSignatureHelpProvider',symbols.uri,new vscode.Position(2,33));
  assert.ok(help?.signatures[0].label.startsWith('identity('),JSON.stringify(help));
  const semantic=await vscode.commands.executeCommand('vscode.provideDocumentSemanticTokens',symbols.uri);
  assert.ok(semantic?.data.length>0,'source-derived semantic tokens reach the editor');
  const renamed=await vscode.commands.executeCommand('vscode.executeDocumentRenameProvider',symbols.uri,new vscode.Position(2,23),'passThrough');
  assert.ok(renamed.entries().some(([uri])=>uri.toString()===dependencyUri.toString()));
  assert.strictEqual(fs.readFileSync(dependencyUri.fsPath,'utf8'),'pub func identity<T>(value:T):T { return take value }\n');
  assert.ok(await symbolEditor.edit(edit=>edit.replace(new vscode.Range(2,33,2,34),'true')),'unsaved edit applied');
  assert.ok(symbols.getText().includes('identity<i32>(true)'),symbols.getText());
  await until(()=>diagnosticsOf('symbols.kon').length>0,'unsaved type diagnostics');
  assert.ok(symbols.isDirty);
  assert.ok(fs.readFileSync(symbols.uri.fsPath,'utf8').includes('(3)'));

  // A stop at a line, its variables, a step, and on to the end: `kon debug --dap` behind the editor's own debugger.
  if (process.platform !== 'win32') return;
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  const steps=await open('steps.kon');
  vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(steps.uri,new vscode.Position(3,0)),true,'i == 2')]);
  const stops=[];let over=false;
  const tracked=vscode.debug.registerDebugAdapterTrackerFactory('kon',{createDebugAdapterTracker:()=>({onDidSendMessage(m){if(m.type==='event'&&m.event==='stopped')stops.push(m.body);}})});
  const gone=vscode.debug.onDidTerminateDebugSession(()=>{over=true;});
  await vscode.commands.executeCommand('konlang.debug');
  await until(()=>stops.length===1,'the breakpoint');
  const session=vscode.debug.activeDebugSession;
  const frames=(await session.customRequest('stackTrace',{threadId:stops[0].threadId})).stackFrames;
  assert.strictEqual(frames[0].line,4);
  assert.strictEqual(path.basename(frames[0].source.path),'steps.kon');
  const scope=(await session.customRequest('scopes',{frameId:frames[0].id})).scopes[0];
  const variables=(await session.customRequest('variables',{variablesReference:scope.variablesReference})).variables;
  assert.deepStrictEqual(variables.map(v=>`${v.name}=${v.value}`),['sum=1','i=2']);
  await vscode.commands.executeCommand('workbench.action.debug.stepOver');
  await until(()=>stops.length===2,'the step');
  assert.strictEqual(stops[1].reason,'step');
  await vscode.commands.executeCommand('workbench.action.debug.continue');
  await until(()=>over,'the end of the program');
  tracked.dispose();gone.dispose();
}

module.exports = { run };
