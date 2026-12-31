'use strict';
// spec: 12/indent-four-spaces-no-tabs-for-indentation, 12/keep-one-simple-statement-per-line-one
// spec: 12/maximum-preferred-line-width-140-columns-if, 12/braces-on-the-declaration-control-line-body
// spec: 12/spaces-after-commas-and-colons-in-type, 12/wrap-long-argument-generic-initializer-lists-with
// spec: 12/preserve-string-content-numeric-value-imported-paths, 12/idempotence
// spec: 11/k2-fmt-001-formatter-cannot-preserve-parsed
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const compiler=path.resolve(process.argv[2]),root=path.resolve(__dirname,'../../..');
const work=fs.mkdtempSync(path.join(root,'target/format-layout-'));
const source='struct Counter { value:i32\nfunc add(edit self,n:i32){self.value+=n} }\nfunc sum(a:i32,b:i32):i32{return a+b}\nfunc main():i32{var counter=Counter{value:0}\ncounter.add(sum(1,2))\nif counter.value==3{print(counter.value)}else{print(0)}\nreturn 0}\n';
const wanted='struct Counter {\n    value: i32\n    func add(edit self, n: i32) { self.value += n }\n}\nfunc sum(a: i32, b: i32): i32 { return a + b }\nfunc main(): i32 {\n    var counter = Counter { value: 0 }\n    counter.add(sum(1, 2))\n    if counter.value == 3 { print(counter.value) } else { print(0) }\n    return 0\n}\n';
function run(args,expected=0,program=compiler){const r=spawnSync(program,args,{encoding:'utf8',windowsHide:true,timeout:60000});assert.ifError(r.error);assert.equal(r.status,expected,r.stdout+r.stderr);return r.stdout;}
const file=path.join(work,'main.kon');fs.writeFileSync(file,source);
const result=run(['fmt','--stdout',file]);
assert.equal(result,wanted,'canonical bodies, statements and else layout');
assert.equal(fs.readFileSync(file,'utf8'),source,'stdout formatting cannot write source');
const formatted=path.join(work,'formatted.kon');fs.writeFileSync(formatted,result);
assert.equal(run(['fmt','--stdout',formatted]),result,'canonical formatting is idempotent');
let built=0;
function native(file){
    const binary=path.join(work,`native-${built++}${process.platform==='win32'?'.exe':''}`);
    run(['build',file,'-o',binary,'--release']);
    const r=spawnSync(binary,[],{encoding:'utf8',windowsHide:true,timeout:10000});
    assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);assert.equal(r.stderr,'');return r.stdout;
}
const outputs=[file,formatted].map(native);assert.equal(outputs[0],outputs[1]);assert.equal(outputs[0].trim(),'3');
console.log('Canonical formatter: AST-guided bodies/statements/else, unchanged stdout source, idempotence and native output preserved');
function layoutCase(name,source,verify){
    const file=path.join(work,name+'.kon');fs.writeFileSync(file,source);
    const result=run(['fmt','--stdout',file]);verify(result);
    fs.writeFileSync(file,result);assert.equal(run(['fmt','--stdout',file]),result,name+' idempotence');
    return result;
}
const long='firstVeryVeryVeryVeryLongParameterName: i32, secondVeryVeryVeryVeryLongParameterName: i32, thirdVeryVeryVeryVeryLongParameterName: i32';
const wide=layoutCase('wide',`struct Triple<FirstVeryVeryVeryVeryLongTypeParameterName, SecondVeryVeryVeryVeryLongTypeParameterName, ThirdVeryVeryVeryVeryLongTypeParameterName> { first: FirstVeryVeryVeryVeryLongTypeParameterName\nsecond: SecondVeryVeryVeryVeryLongTypeParameterName\nthird: ThirdVeryVeryVeryVeryLongTypeParameterName }\nfunc add(${long}):i32{return firstVeryVeryVeryVeryLongParameterName+secondVeryVeryVeryVeryLongParameterName+thirdVeryVeryVeryVeryLongParameterName}\nfunc main():i32{let firstVeryVeryVeryVeryLongLocalValue:i32=1\nlet secondVeryVeryVeryVeryLongLocalValue:i32=2\nlet thirdVeryVeryVeryVeryLongLocalValue:i32=3\nlet values=list[firstVeryVeryVeryVeryLongLocalValue,secondVeryVeryVeryVeryLongLocalValue,thirdVeryVeryVeryVeryLongLocalValue,firstVeryVeryVeryVeryLongLocalValue,secondVeryVeryVeryVeryLongLocalValue]\nprint(add(firstVeryVeryVeryVeryLongLocalValue,secondVeryVeryVeryVeryLongLocalValue,thirdVeryVeryVeryVeryLongLocalValue))\nreturn 0}\n`,result=>{
    assert.match(result,/struct Triple<\n    FirstVeryVeryVeryVeryLongTypeParameterName,\n    SecondVeryVeryVeryVeryLongTypeParameterName,\n    ThirdVeryVeryVeryVeryLongTypeParameterName>/);
    assert.match(result,/func add\(\n    firstVeryVeryVeryVeryLongParameterName: i32,\n    secondVeryVeryVeryVeryLongParameterName: i32,\n    thirdVeryVeryVeryVeryLongParameterName: i32\n\)/);
    assert.match(result,/list\[\n        firstVeryVeryVeryVeryLongLocalValue,/);
});
assert.equal(native(path.join(work,'wide.kon')).trim(),'6');
layoutCase('sensitive','enum Message { Number(i32)\nEmpty }\nfunc main():i32{ // keep this comment\nlet message=Message.Number(3)\nmatch message { Message.Number(value)=>{print(value)}\nMessage.Empty=>{print(0)} }\nreturn 0}\n',result=>{
    assert.match(result,/enum Message \{\n    Number\(i32\)\n    Empty\n\}/);
    assert.match(result,/\{ \/\/ keep this comment\n/);
    assert.match(result,/Message.Number\(value\) => \{ print\(value\) \}\n/);
});
layoutCase('return-newline','func f(){return\nprint(1)}\nfunc main():i32{f()\nreturn 0}\n',result=>assert.match(result,/return\n    print\(1\)/));
layoutCase('spacing','func f (a: i32): i32 {return a}\nfunc main ():i32{let values: List < i32 > =list[1,2]\nif values [0]<values [1]{print(f (1))}\nreturn 0}\n',result=>{
    assert.match(result,/func main\(\)/);assert.match(result,/List<i32>/);
    assert.match(result,/values\[0\] < values\[1\]/);assert.match(result,/print\(f\(1\)\)/);
});
layoutCase('shifts','func main():i32{let shifted=(1<<3)>>1\nprint(shifted)\nreturn 0}\n',result=>assert.match(result,/\(1 << 3\) >> 1/));
const conditionalWanted='enum Way derive(Copy) {\n    Up\n    Count(i32)\n}\nfunc qualified(way: Way): i32 {\n    if Way.Count(n) = way {\n        return n\n    } else {\n        return 4\n    }\n}\nfunc chained(a: Option<i32>, b: Option<i32>): i32 {\n    if some(n) = a {\n        return n\n    } else if some(m) = b {\n        return m\n    } else if a.isNone() {\n        if some(k) = b {\n            return k\n        }\n    }\n    return 5\n}\nfunc main(): i32 {\n    print(qualified(Way.Count(1)) + qualified(Way.Up))\n    print(chained(none, some(2)) + chained(none, none))\n    return 0\n}\n';
// A block of one statement stays on the line it was written on.
const conditionalShort=conditionalWanted.replace(/ \{\n {8,}([^\n]*)\n +\}/g,' { $1 }').replace(/ \{\n {8,}([^\n]*)\n +\}/g,' { $1 }');
// `if <pattern> = value` desugars to a match; its else must stay on the closing brace's line.
for(const [name,source] of [['conditional-binding',conditionalWanted],['conditional-binding-joined',conditionalWanted.replace(/ \{\n +/g,'{').replace(/\n +\}/g,'}')]]){
    layoutCase(name,source,result=>assert.equal(result,source===conditionalWanted?conditionalWanted:conditionalShort));
    run(['check',path.join(work,name+'.kon')]);
    assert.equal(native(path.join(work,name+'.kon')).replace(/\r\n/g,'\n'),'5\n7\n');
}
console.log('Canonical formatter: conditional bindings with else and else-if');
layoutCase('closure',`func main():i32{let add=func (${long}):i32{return firstVeryVeryVeryVeryLongParameterName+secondVeryVeryVeryVeryLongParameterName+thirdVeryVeryVeryVeryLongParameterName}\nprint(add(1,2,3))\nreturn 0}\n`,result=>{
    assert.match(result,/func\(\n        firstVeryVeryVeryVeryLongParameterName: i32,/);
});
assert.equal(native(path.join(work,'closure.kon')).trim(),'6');
console.log('Canonical formatter: long parameter/generic/initializer lists, enum and match, comments and significant return newlines');
const oracle=JSON.parse(fs.readFileSync(path.join(root,'v2/conformance/scenarios/FMT-02-native-oracle.json')));
const original=path.resolve(root,'v2/conformance/scenarios',oracle.input);
const originalBytes=fs.readFileSync(original);
const candidate=path.join(work,'defer.kon');
fs.writeFileSync(candidate,run(['fmt','--stdout',original]));
const trace=native(original);assert.equal(trace.replace(/\r\n/g,'\n'),oracle.expected.stdout);
assert.equal(native(candidate),trace);
assert.equal(run(['fmt','--stdout',candidate]),fs.readFileSync(candidate,'utf8'));
assert.deepEqual(fs.readFileSync(original),originalBytes);
// Inject only the candidate at the formatter's output boundary; exercise its real validation and file-write path.
function rejectsCandidate(name,input,candidate){
    const formatter=path.join(root,'v2/dist/fmt.kon');
    let instrumented=fs.readFileSync(formatter,'utf8').replace(/import "([^\"]+)"/g,(_,specifier)=>
        `import "${path.relative(work,path.resolve(path.dirname(formatter),specifier)).replaceAll('\\','/')}"`);
    const boundary='layout(source, tokens, edit output)';assert(instrumented.includes(boundary));
    instrumented=instrumented.replace(boundary,`output = list[${[...Buffer.from(candidate)].join(',')}]`);
    fs.writeFileSync(path.join(work,name+'-formatter.kon'),instrumented);
    const driver=path.join(work,name+'-driver.kon'),binary=driver+(process.platform==='win32'?'.exe':'');
    fs.writeFileSync(driver,`import "./${name}-formatter.kon" as formatter\nfunc main():i32{return formatter.run()}\n`);
    run(['build',driver,'-o',binary,'--release','--link','v2/compiler/cli_host.c','v2/lib/sys.c',
        'v2/runtime/path_bridge.c','v2/runtime/host_files.c',
        process.platform==='win32'?'-lshell32':'-lm']);
    const file=path.join(work,name+'-input.kon');fs.writeFileSync(file,input);
    for(const args of [['fmt','--stdout',file],['fmt',file]]){
        assert.match(run(args,2,binary),/K2-FMT-001:/);
        assert.equal(fs.readFileSync(file,'utf8'),input,'failed preservation must never write source');
    }
}
const joined=JSON.parse(fs.readFileSync(path.join(root,'v2/conformance/scenarios/FMT-01-structure-change.json')));
const preserved=JSON.parse(fs.readFileSync(path.join(root,'v2/conformance/scenarios/FMT-01-preserve-structure.json')));
layoutCase('FMT-01-preserve-structure',preserved.input,result=>assert.equal(result,preserved.candidate));
rejectsCandidate('joined-return',joined.input,joined.candidate);
const swapped=originalBytes.toString('utf8').replace('"outer-first"','"swap-temp"').replace('"outer-last"','"outer-first"').replace('"swap-temp"','"outer-last"');
rejectsCandidate('defer-order',originalBytes.toString('utf8'),swapped);
const control=path.join(work,'swapped.kon');fs.writeFileSync(control,swapped);assert.notEqual(native(control),trace);
console.log(`FMT-01/FMT-02 ${process.platform}: exact native defer trace; joined return and swapped defers reject with K2-FMT-001 without writes; changed trace fails oracle. Other targets not run.`);
