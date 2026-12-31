"use strict";
// approved semantic correction, not an equivalence transformation.
const assert=require("node:assert/strict");
const editCopyFiles=["argument","assignment","binding","capture","enum","list","match","option","result","return-field","return-local","struct"]
 .map(name=>`v2/conformance/fixtures/OWN-01-transfer-${name}-copy-invalid.kon`);
function verifyEditCopy(before,after){
 const restored=structuredClone(after);
 assert.equal(before.nodes.length,after.nodes.length);
 assert.equal(before.locals.length,after.locals.length);
 let changed=0;
 for(let i=0;i<before.nodes.length;i++){
  const old=before.nodes[i],now=after.nodes[i];
  if(old.ty===now.ty)continue;
  assert.equal(old.kind,"2","only an existing Read may copy its pointee");
  assert.equal(now.kind,old.kind);
  const reference=before.types[Number(old.ty)-1],element=before.types[Number(now.ty)-1];
  assert.equal(reference.kind,"14","the original read must be edit");
  assert.equal(reference.element,now.ty);
  assert.equal(element.kind,"3","this review covers i32 pointees only");
  assert.equal(element.bits,"32");assert.equal(element.signed,"1");
  assert.equal(element.copy,"1");assert.equal(element.drop,"1");
  assert.equal(before.places[Number(old.a)-1].ty,old.ty);
  const bindings=before.nodes.filter(n=>n.kind==="6"&&n.b===String(i+1));
  assert.equal(bindings.length,1,"the read must initialize exactly one binding");
  const local=Number(bindings[0].a)-1;
  assert.equal(before.locals[local].ty,old.ty);
  assert.equal(after.locals[local].ty,now.ty);
  restored.locals[local].ty=before.locals[local].ty;
  restored.nodes[i].ty=old.ty;
  changed++;
 }
 assert.equal(changed,1,"each reviewed fixture has exactly one inferred Copy edit binding");
 assert.deepEqual(restored,before,"all other IR, origins, places and evaluation order must remain exact");
 return true;
}
module.exports={verifyEditCopy,editCopyFiles};
if(require.main===module){
 const before={types:[{kind:"14",element:"2"},{kind:"3",bits:"32",signed:"1",copy:"1",drop:"1"}],
  places:[{ty:"1"}],locals:[{ty:"1"}],nodes:[{kind:"2",ty:"1",a:"1"},{kind:"6",ty:"0",a:"1",b:"1"}]};
 const after=structuredClone(before);after.nodes[0].ty="2";after.locals[0].ty="2";
 assert.ok(verifyEditCopy(before,after));
 const mutations=[m=>m.nodes[0].kind="4",m=>m.types[0].kind="13",m=>m.types[1].copy="2",
  m=>m.types[1].drop="3",m=>m.nodes[0].a="2",m=>m.locals[0].ty="1",m=>m.nodes[1].b="2",
  m=>m.places[0].ty="2",m=>m.nodes[1].a="2",m=>m.nodes.push(m.nodes[0]),m=>m.extra=true];
 for(const change of mutations){const forged=structuredClone(after);change(forged);assert.throws(()=>verifyEditCopy(before,forged));}
 assert.throws(()=>verifyEditCopy(before,before));
 console.log("source-IR edit-copy proof: exact correction accepted; 12 unrelated, unsafe or absent changes rejected");
}
