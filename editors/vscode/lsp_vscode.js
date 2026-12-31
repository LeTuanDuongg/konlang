'use strict';
const {Client}=require('./lsp_client');

// konlang.checkOverflow, for `kon lsp`, `kon check` and `kon run`.
function overflowWords(vscode) {
  const word={on:'--check-overflow',off:'--no-check-overflow'}[vscode.workspace.getConfiguration('konlang').get('checkOverflow')];
  return word?[word]:[];
}

async function start(vscode,context,compiler,diagnostics) {
  const range=value=>new vscode.Range(value.start.line,value.start.character,value.end.line,value.end.character);
  // A range of VS Code turns itself into an array in JSON; the protocol asks for `start` and `end`.
  const plain=value=>({start:{line:value.start.line,character:value.start.character},end:{line:value.end.line,character:value.end.character}});
  const location=value=>new vscode.Location(vscode.Uri.parse(value.uri),range(value.range));
  const opened=new Map();
  const client=new Client(compiler,(method,params)=>{
    if(method!=='textDocument/publishDiagnostics')return;
    const document=vscode.workspace.textDocuments.find(d=>d.uri.toString()===params.uri);
    if(document&&params.version!==undefined&&document.version!==params.version)return;
    diagnostics.set(vscode.Uri.parse(params.uri),params.diagnostics.map(item=>{
      const diagnostic=new vscode.Diagnostic(range(item.range),item.message,vscode.DiagnosticSeverity.Error);
      diagnostic.code=item.code;diagnostic.source='kon';
      diagnostic.relatedInformation=(item.relatedInformation||[]).map(related=>new vscode.DiagnosticRelatedInformation(location(related.location),related.message));
      return diagnostic;
    }));
  },error=>vscode.window.showErrorMessage(`Kon language server: ${error.message}`),overflowWords(vscode));
  context.subscriptions.push(client);
  try {
    const server=await client.request('initialize',{processId:process.pid,capabilities:{workspace:{workspaceEdit:{documentChanges:true}},textDocument:{}},
      initializationOptions:{strictTaint:vscode.workspace.getConfiguration('konlang').get('strictTaint',false)}});
    client.notification('initialized');
    const eligible=d=>d.languageId==='kon'&&d.uri.scheme==='file';
    // `changes` is what one edit event replaced; without it, or when an event was missed, the whole text is sent.
    function sync(document,changes) {
      if(!eligible(document))return;
      const uri=document.uri.toString(),version=opened.get(uri);
      if(version===document.version)return;
      if(version===undefined)client.notification('textDocument/didOpen',{textDocument:{uri,languageId:'kon',version:document.version,text:document.getText()}});
      else client.notification('textDocument/didChange',{textDocument:{uri,version:document.version},
        contentChanges:changes&&version===document.version-1?changes.map(change=>({range:plain(change.range),text:change.text})):[{text:document.getText()}]});
      opened.set(uri,document.version);
    }
    const selector={language:'kon',scheme:'file'};
    async function query(method,document,position,extra={},token) {
      if(token?.isCancellationRequested)return null;
      sync(document);const version=document.version;
      try {
        const result=await client.request(method,{textDocument:{uri:document.uri.toString(),version},...(position?{position:{line:position.line,character:position.character}}:{}),...extra});
        return token?.isCancellationRequested||document.version!==version?null:result;
      } catch(error) {
        if([-32602,-32801].includes(error.code)||error.code===-32803&&!['textDocument/references','textDocument/rename'].includes(method))return null;
        throw error;
      }
    }
    const caps=server.capabilities;
    if(caps.hoverProvider)context.subscriptions.push(vscode.languages.registerHoverProvider(selector,{async provideHover(doc,pos,token){
      const value=await query('textDocument/hover',doc,pos,{},token);
      return value?new vscode.Hover(value.contents.value,value.range?range(value.range):undefined):null;
    }}));
    if(caps.definitionProvider)context.subscriptions.push(vscode.languages.registerDefinitionProvider(selector,{async provideDefinition(doc,pos,token){
      return (await query('textDocument/definition',doc,pos,{},token)||[]).map(location);
    }}));
    if(caps.referencesProvider)context.subscriptions.push(vscode.languages.registerReferenceProvider(selector,{async provideReferences(doc,pos,options,token){
      return (await query('textDocument/references',doc,pos,{context:options},token)||[]).map(location);
    }}));
    if(caps.completionProvider)context.subscriptions.push(vscode.languages.registerCompletionItemProvider(selector,{async provideCompletionItems(doc,pos,token){
      const value=await query('textDocument/completion',doc,pos,{},token);
      return new vscode.CompletionList((value?.items||[]).map(item=>{
        const result=new vscode.CompletionItem(item.labelDetails?{label:item.label,detail:item.labelDetails.detail}:item.label,item.kind-1);result.detail=item.detail;
        if(item.textEdit){result.range=range(item.textEdit.range);result.insertText=item.textEdit.newText;}
        return result;
      }),value?.isIncomplete||false);
    }},'.'));
    if(caps.signatureHelpProvider)context.subscriptions.push(vscode.languages.registerSignatureHelpProvider(selector,{async provideSignatureHelp(doc,pos,token){
      const value=await query('textDocument/signatureHelp',doc,pos,{},token);
      if(!value||!value.signatures.length)return null;
      const result=new vscode.SignatureHelp();
      result.signatures=value.signatures.map(one=>{const shown=new vscode.SignatureInformation(one.label);shown.parameters=one.parameters.map(p=>new vscode.ParameterInformation(p.label));return shown;});
      result.activeSignature=value.activeSignature;result.activeParameter=value.activeParameter;
      return result;
    }},...caps.signatureHelpProvider.triggerCharacters));
    if(caps.renameProvider)context.subscriptions.push(vscode.languages.registerRenameProvider(selector,{async provideRenameEdits(doc,pos,newName,token){
      const value=await query('textDocument/rename',doc,pos,{newName},token);
      if(!value)throw new Error('Kon cannot safely apply this rename; fix source errors or choose a different name.');
      const result=new vscode.WorkspaceEdit();
      for(const change of value.documentChanges||[]){
        const current=vscode.workspace.textDocuments.find(d=>d.uri.toString()===change.textDocument.uri);
        if(current&&change.textDocument.version!==null&&current.version!==change.textDocument.version)throw new Error('A source changed while Kon checked the rename. Retry.');
        result.set(vscode.Uri.parse(change.textDocument.uri),change.edits.map(edit=>new vscode.TextEdit(range(edit.range),edit.newText)));
      }
      return result;
    }}));
    if(caps.documentFormattingProvider)context.subscriptions.push(vscode.languages.registerDocumentFormattingEditProvider(selector,{async provideDocumentFormattingEdits(doc,options,token){
      return (await query('textDocument/formatting',doc,null,{options},token)||[]).map(edit=>new vscode.TextEdit(range(edit.range),edit.newText));
    }}));
    if(caps.semanticTokensProvider){
      const legend=caps.semanticTokensProvider.legend;
      context.subscriptions.push(vscode.languages.registerDocumentSemanticTokensProvider(selector,{async provideDocumentSemanticTokens(doc,token){
        const value=await query('textDocument/semanticTokens/full',doc,null,{},token);
        return value?new vscode.SemanticTokens(new Uint32Array(value.data)):null;
      }},new vscode.SemanticTokensLegend(legend.tokenTypes,legend.tokenModifiers)));
    }
    if(caps.inlayHintProvider)context.subscriptions.push(vscode.languages.registerInlayHintsProvider(selector,{async provideInlayHints(doc,viewRange,token){
      const reqRange={start:{line:viewRange.start.line,character:viewRange.start.character},end:{line:viewRange.end.line,character:viewRange.end.character}};
      const value=await query('textDocument/inlayHint',doc,null,{range:reqRange},token);
      return (value||[]).map(item=>new vscode.InlayHint(new vscode.Position(item.position.line,item.position.character),item.label,item.kind));
    }}));
    if(caps.codeActionProvider)context.subscriptions.push(vscode.languages.registerCodeActionsProvider(selector,{async provideCodeActions(doc,selRange,ctx,token){
      const reqRange={start:{line:selRange.start.line,character:selRange.start.character},end:{line:selRange.end.line,character:selRange.end.character}};
      const diags=(ctx.diagnostics||[]).map(d=>({code:typeof d.code==='string'?d.code:String(d.code||''),range:{start:{line:d.range.start.line,character:d.range.start.character},end:{line:d.range.end.line,character:d.range.end.character}}}));
      const value=await query('textDocument/codeAction',doc,null,{range:reqRange,context:{diagnostics:diags}},token);
      return (value||[]).map(item=>{
        const action=new vscode.CodeAction(item.title,vscode.CodeActionKind.QuickFix);
        if(item.edit&&item.edit.changes){
          const wsEdit=new vscode.WorkspaceEdit();
          for(const [u,edits] of Object.entries(item.edit.changes)){
            wsEdit.set(vscode.Uri.parse(u),edits.map(e=>new vscode.TextEdit(range(e.range),e.newText)));
          }
          action.edit=wsEdit;
        }
        action.isPreferred=item.isPreferred===true;
        return action;
      });
    }},{providedCodeActionKinds:[vscode.CodeActionKind.QuickFix]}));
    context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(document=>sync(document)),vscode.workspace.onDidChangeTextDocument(event=>sync(event.document,event.contentChanges)),vscode.workspace.onDidCloseTextDocument(document=>{
      const uri=document.uri.toString();if(!opened.has(uri))return;
      client.notification('textDocument/didClose',{textDocument:{uri}});opened.delete(uri);
    }));
    context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(document=>{
      if(opened.has(document.uri.toString()))client.notification('textDocument/didSave',{textDocument:{uri:document.uri.toString()}});
    }));
    // Modules that are not open change on disk too: a branch switch, a generator, another editor.
    const watcher=vscode.workspace.createFileSystemWatcher('**/*.kon');
    const changed=type=>uri=>client.notification('workspace/didChangeWatchedFiles',{changes:[{uri:uri.toString(),type}]});
    context.subscriptions.push(watcher,watcher.onDidCreate(changed(1)),watcher.onDidChange(changed(2)),watcher.onDidDelete(changed(3)));
    // What `kon sense` finds in a game that runs live: shown at the line, gone when the next run no longer has it.
    const sensed=vscode.workspace.createFileSystemWatcher('**/kon-sense/findings.json');
    context.subscriptions.push(sensed,sensed.onDidCreate(changed(1)),sensed.onDidChange(changed(2)),sensed.onDidDelete(changed(3)));
    vscode.workspace.textDocuments.forEach(document=>sync(document));
    return {check:sync};
  } catch(error) {client.dispose();throw error;}
}
module.exports={start,overflowWords};
