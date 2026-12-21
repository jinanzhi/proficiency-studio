'use strict';
const fs=require('node:fs');
function checkGlb(file){
  const size=fs.statSync(file).size;
  if(size<28||size>64*1024*1024)throw Error('Invalid GLB size');
  const b=fs.readFileSync(file);
  const n=b.readUInt32LE(12);
  if(b.toString('ascii',0,4)!=='glTF'||b.readUInt32LE(4)!==2||b.readUInt32LE(8)!==size||
     b.readUInt32LE(16)!==0x4e4f534a||20+n+8>size)throw Error('Invalid GLB header');
  const doc=JSON.parse(b.toString('utf8',20,20+n));
  if(!doc.meshes?.some(m=>m.primitives?.some(p=>doc.accessors?.[p.attributes?.POSITION]?.count>=3))||
     b.readUInt32LE(24+n)!==0x004e4942||b.readUInt32LE(20+n)!==size-28-n)throw Error('GLB missing geometry');
  return doc;
}
module.exports={checkGlb};
