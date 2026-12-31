'use strict';
// NODE_PATH may point to installed TextMate/Oniguruma test tools; no runtime extension dependency.
// spec: 12.1/a-syntax-grammar-highlights-func-struct-let
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const textmate=require('vscode-textmate'),oniguruma=require('vscode-oniguruma');
const root=path.resolve(__dirname,'../../..');
const scenarioFile=path.join(root,'v2/conformance/scenarios/TOOL-01-grammar.json');
const scenario=JSON.parse(fs.readFileSync(scenarioFile));
async function main(){
  await oniguruma.loadWASM(fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')));
  for(const relative of ['editors/vscode/syntaxes/kon.tmLanguage.json','v2/tooling/grammar/kon.tmLanguage.json']){
    const file=path.join(root,relative),raw=fs.readFileSync(file,'utf8');
    const registry=new textmate.Registry({
      onigLib:Promise.resolve({createOnigScanner:p=>new oniguruma.OnigScanner(p),createOnigString:s=>new oniguruma.OnigString(s)}),
      loadGrammar:async scope=>scope==='source.kon'?textmate.parseRawGrammar(raw,file):null
    });
    try{
      const grammar=await registry.loadGrammar('source.kon');assert(grammar);
      function tokenize(source){
        let state=textmate.INITIAL;
        return source.split(/\r\n|\r|\n/).map(line=>{
          const result=grammar.tokenizeLine(line,state);assert(!result.stoppedEarly);
          state=result.ruleStack;return {line,tokens:result.tokens};
        });
      }
      // Specialized scopes retain the .kon language suffix (e.g. keyword.control.defer.kon).
      const scoped=(scope,name)=>scope===name||scope.endsWith('.kon')&&scope.slice(0,-4).startsWith(name.slice(0,-4)+'.');
      function expect(rows,word,scope){
        assert(rows.some(({line,tokens})=>{
          const start=line.indexOf(word);if(start<0)return false;
          const covering=tokens.filter(t=>t.startIndex<start+word.length&&t.endIndex>start);
          return covering.length&&covering.every(t=>t.scopes.some(s=>scoped(s,scope)));
        }),`${relative}: ${word} expected ${scope}`);
      }
      const fixture=fs.readFileSync(path.resolve(path.dirname(scenarioFile),scenario.source),'utf8');
      const rows=tokenize(fixture);
      for(const check of scenario.expected.checks)expect(rows,check.text,check.scope);
      for(const word of ['fn','->'])expect(tokenize('fn main() -> i32 { return 0; }'),word,'invalid.deprecated.syntax.kon');
      const quoted=tokenize('func main() { print("fn -> impl") }');
      expect(quoted,'fn -> impl','string.quoted.double.kon');
      assert(!quoted[0].tokens.some(t=>t.scopes.some(s=>s.startsWith('invalid.deprecated'))));
      const nested=tokenize('/* one /* two */ three */ func main() {}');
      expect(nested,'three','comment.block.kon');expect(nested,'main','entity.name.function.kon');
      const advanced=tokenize([
        'pub struct Packet<T> derive(Show, Order) where T: Show + Order { value: T }',
        'enum State derive(Copy) { Idle }',
        'const func initial(): i32 { return 1 }',
        'func run(): Result<i32, i32> { errdefer { print(0) } return ok(1) }',
      ].join('\n'));
      expect([advanced[0]],'derive','keyword.other.derive.kon');
      expect([advanced[1]],'derive','keyword.other.derive.kon');
      if(relative.startsWith('editors/')){
        expect([advanced[0]],'Packet','entity.name.type.struct.kon');
        expect([advanced[1]],'State','entity.name.type.enum.kon');
      }
      expect([advanced[2]],'func','storage.type.function.kon');
      expect([advanced[2]],'initial','entity.name.function.kon');
      expect([advanced[3]],'errdefer','keyword.control.defer.kon');
      const identifiers=tokenize('func derive(): i32 { return 1 }\nfunc errdefer(): i32 { return derive() }');
      expect([identifiers[0]],'derive','entity.name.function.kon');
      expect([identifiers[1]],'errdefer','entity.name.function.kon');
      assert(!identifiers.some(({tokens})=>tokens.some(({scopes})=>scopes.some(scope=>
        scope==='keyword.other.derive.kon'||scope==='keyword.control.defer.kon'))));
      assert(!/"(?:foreground|background|fontStyle)"\s*:/.test(raw),'grammar must use theme scopes');
      console.log(`${relative}: TOOL-01 fixture and all negative controls passed with TextMate/Oniguruma`);
    }finally{registry.dispose();}
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
