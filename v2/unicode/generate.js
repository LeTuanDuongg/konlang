'use strict';
// Build Unicode assets offline; this does not execute a grapheme implementation.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const manifest=require('./manifest.json');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function load(input) {
  if(!Number.isSafeInteger(input.size)||input.size<0||!input.sha256)throw Error('Unpinned input '+input.file);
  const resolved=path.resolve(__dirname,input.path);
  if(!resolved.startsWith(__dirname+path.sep))throw Error('Invalid data path');
  const bytes=fs.readFileSync(resolved);
  if(bytes.length!==input.size||digest(bytes)!==input.sha256)throw Error('Checksum mismatch '+input.file);
  return bytes;
}
function codepoint(text) {
  if(!/^[0-9A-Fa-f]{4,6}$/.test(text))throw Error('Invalid Unicode code point '+text);
  const n=Number.parseInt(text,16);
  if(n>0x10ffff)throw Error('Code point out of range');
  return n;
}
function ranges(text,select) {
  const rows=[];
  for(const line of text.split(/\r?\n/)) {
    const body=line.split('#')[0].trim();
    if(!body)continue;
    const fields=body.split(';').map(s=>s.trim()),property=select(fields);
    if(property===null)continue;
    const bounds=fields[0].split('..'),first=codepoint(bounds[0]),last=codepoint(bounds[1]||bounds[0]);
    if(bounds.length>2||last<first)throw Error('Invalid Unicode interval');
    rows.push([first,last,property]);
  }
  rows.sort((a,b)=>a[0]-b[0]);
  if(!rows.length)throw Error('Missing Unicode property data');
  for(let i=1;i<rows.length;i++)if(rows[i][0]<=rows[i-1][1])throw Error('Overlapping Unicode intervals');
  return rows;
}
function graphemeCases(text) {
  const cases=[];
  const lines=text.split(/\r?\n/);
  for(let i=0;i<lines.length;i++) {
    const body=lines[i].split('#')[0].trim();
    if(!body)continue;
    const tokens=body.split(/\s+/),scalars=[],breaks=[];
    if(tokens[0]!=='÷'||tokens[tokens.length-1]!=='÷'||tokens.length%2!==1)throw Error('Invalid grapheme case at '+(i+1));
    for(let j=0;j<tokens.length;j++) {
      if(j%2===0) {
        if(tokens[j]==='÷')breaks.push(scalars.length);
        else if(tokens[j]!=='×')throw Error('Invalid boundary marker');
      } else {
        const value=codepoint(tokens[j]);
        if(value>=0xd800&&value<=0xdfff)throw Error('Surrogate in scalar corpus');
        scalars.push(value);
      }
    }
    cases.push({source_line:i+1,scalars,break_before:breaks});
  }
  if(!cases.length)throw Error('Empty upstream conformance corpus');
  return cases;
}
function cHeader(tables) {
  const gcb=['Other','CR','LF','Control','Extend','ZWJ','Regional_Indicator','Prepend','SpacingMark','L','V','T','LV','LVT'];
  const incb=['None','Extend','Consonant','Linker'];
  const symbol=value=>value.toUpperCase();
  let result='/* Generated from pinned Unicode '+tables.unicode_version+' data; do not edit. */\n';
  result+='#ifndef KON_V2_UNICODE_TABLES_H\n#define KON_V2_UNICODE_TABLES_H\n#include <stdint.h>\n';
  result+='#define K2_UNICODE_VERSION "'+tables.unicode_version+'"\n';
  result+='struct k2_unicode_range { uint32_t first, last; uint8_t value; };\n';
  for(const [prefix,values]of [['GCB',gcb],['INCB',incb]]) {
    result+='enum k2_'+prefix.toLowerCase()+' { '+values.map((v,i)=>'K2_'+prefix+'_'+symbol(v)+'='+i).join(', ')+' };\n';
  }
  for(const [name,rows,values]of [['gcb',tables.grapheme_break,gcb],['incb',tables.indic_conjunct_break,incb],['ep',tables.extended_pictographic,null]]) {
    result+='static const struct k2_unicode_range k2_'+name+'_ranges[] = {\n';
    for(const [first,last,value]of rows) {
      const index=values?values.indexOf(value):value===true?1:-1;
      if(index<0||index>255)throw Error('Unknown C table property '+value);
      result+='    {'+first+', '+last+', '+index+'},\n';
    }
    result+='};\n#define K2_'+name.toUpperCase()+'_COUNT (sizeof k2_'+name+'_ranges / sizeof k2_'+name+'_ranges[0])\n';
  }
  return result+'#endif\n';
}
try {
  if(process.argv.length!==3)throw Error('Usage: node v2/unicode/generate.js new-output-directory');
  if(manifest.unicode_version!=='17.0.0')throw Error('Unexpected Unicode version');
  const inputs=new Map(manifest.required_inputs.map(input=>[input.file,load(input)]));
  const text=file=>{
    const value=inputs.get(file);
    if(!value)throw Error('Missing input '+file);
    return new TextDecoder('utf-8',{fatal:true}).decode(value);
  };
  const tables={
    schema_version:1,unicode_version:manifest.unicode_version,
    source_sha256:Object.fromEntries(manifest.required_inputs.map(i=>[i.file,i.sha256])),
    defaults:{grapheme_break:'Other',indic_conjunct_break:'None',extended_pictographic:false},
    grapheme_break:ranges(text('auxiliary/GraphemeBreakProperty.txt'),f=>f[1]||null),
    indic_conjunct_break:ranges(text('DerivedCoreProperties.txt'),f=>f[1]==='InCB'?f[2]||null:null),
    extended_pictographic:ranges(text('emoji/emoji-data.txt'),f=>f[1]==='Extended_Pictographic'?true:null)
  };
  const cases=graphemeCases(text('auxiliary/GraphemeBreakTest.txt'));
  const output=path.resolve(process.argv[2]);
  fs.mkdirSync(output,{recursive:false});
  fs.writeFileSync(path.join(output,'tables.json'),JSON.stringify(tables)+'\n',{flag:'wx'});
  fs.writeFileSync(path.join(output,'grapheme-cases.json'),JSON.stringify({schema_version:1,unicode_version:manifest.unicode_version,execution:'not-run',cases})+'\n',{flag:'wx'});
  fs.writeFileSync(path.join(output,'unicode_tables.h'),cHeader(tables),{flag:'wx'});
  fs.writeFileSync(path.join(output,'unicode_tables.kon'),require('./kon_tables.js').konTables(tables),{flag:'wx'});
  console.log(JSON.stringify({unicode:manifest.unicode_version,inputs:inputs.size,ranges:tables.grapheme_break.length+tables.indic_conjunct_break.length+tables.extended_pictographic.length,conformance_cases:cases.length,execution:'data-generation-only',output}));
} catch(error) {console.error(error.message);process.exitCode=1;}
