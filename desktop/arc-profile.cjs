'use strict';
const fs=require('node:fs');
const crypto=require('node:crypto');
const knownTokens='b7f4906b5bf6a845baf3f41fdcdcd70f0f2f234eb702aabb830ce1536604e5d6';
const cache=new Map();
const widths=[1,1,2,2,4,4,4,1,0,0,8,8,8];

// Read only the GGUF directory. Never allocate from an unchecked file length.
function directory(fd,size){
  const limit=Math.min(size,32*1024*1024);
  const buf=Buffer.allocUnsafe(256*1024);
  let base=0,end=0,pos=0,hash=null,hashed=0;
  function flush(){
    if(hash&&pos>hashed){
      hash.update(buf.subarray(hashed-base,pos-base));
      hashed=pos;
    }
  }
  function take(n){
    if(!Number.isSafeInteger(n)||n<0||pos+n>limit)throw Error('GGUF header limit');
    if(pos+n>end){
      flush();
      base=pos;
      end=base+fs.readSync(fd,buf,0,Math.min(buf.length,limit-base),base);
      if(pos+n>end)throw Error('Truncated GGUF');
    }
    const start=pos-base;
    pos+=n;
    return start;
  }
  function skip(n){
    if(!Number.isSafeInteger(n)||n<0||pos+n>limit)throw Error('GGUF header limit');
    if(hash){
      while(n>0){
        const part=Math.min(n,end-pos||buf.length);
        take(part);
        n-=part;
      }
    }else pos+=n;
  }
  function uint(n=4){
    const i=take(n);
    return n===8?buf.readUInt32LE(i)+4294967296*buf.readUInt32LE(i+4):buf.readUIntLE(i,n);
  }
  function name(){
    const n=uint(8);
    if(n>4096)throw Error('Invalid name');
    const i=take(n);
    return buf.toString('utf8',i,i+n);
  }
  if(uint()!==0x46554747||![2,3].includes(uint()))return null;
  const tensors=uint(8),keys=uint(8);
  if(!tensors||tensors>100000||keys>65536)return null;
  const meta=Object.create(null),experts=new Set();
  const directions=[];
  let hasChatTemplate=false,tokens='',output,lazy=false,nativeMtp=false,nextn=false;
  for(let j=0;j<keys;j++){
    const key=name(),type=uint();
    if(key.endsWith('nextn_predict_layers'))nativeMtp=true;
    if(type===8){
      if(key==='general.architecture'||key==='general.type'||key==='controlvector.model_hint'||key==='general.finetune')meta[key]=name();
      else {const length=uint(8);if(key==='tokenizer.chat_template'&&length>0)hasChatTemplate=true;skip(length);}
    }else if(type===9){
      const item=uint(),count=uint(8);
      if(item===8){
        if(count>2000000)return null;
        if(key==='tokenizer.ggml.tokens'&&count===248320){
          hash=crypto.createHash('sha256');
          hashed=pos;
        }
        for(let k=0;k<count;k++)skip(uint(8));
        if(hash){
          flush();
          tokens=hash.digest('hex');
          hash=null;
        }
      }else if(widths[item])skip(widths[item]*count);
      else return null;
    }else if(widths[type]){
      const value=uint(widths[type]);
      if(key.startsWith('split.')||key.startsWith('qwen4exp.')||/\.(embedding_length|block_count|nextn_predict_layers)$/.test(key))meta[key]=value;
    }
    else return null;
  }
  for(let j=0;j<tensors;j++){
    const key=name(),rank=uint();
    if(!rank||rank>4)return null;
    const dims=Array.from({length:rank},()=>uint(8)),type=uint(),offset=uint(8);
    if(dims.some(d=>!d||d>0xffffffff)||offset>=size)return null;
    if(meta['general.architecture']==='controlvector')directions.push({key,dims,type,offset});
    if(key.includes('per_layer_token_embd')||key.includes('ple_ngram_embd'))lazy=true;
    if(key==='blk.40.nextn.eh_proj.weight')nextn=true;
    if(key.includes('mtp.')||key.includes('.nextn.'))nativeMtp=true;
    if(rank===3&&/^blk\.\d+\.ffn_(gate|up|down|gate_up)_exps\.weight$/.test(key)
        &&dims[0]%256===0&&dims[2]>1&&[21,23].includes(type))experts.add(type);
    if(key==='output.weight'&&rank===2&&dims[0]===2048&&dims[1]===248320)output=type;
  }
  if(pos>=size)return null;
  return {meta,hasChatTemplate,tokens,output,experts,lazy,nativeMtp,nextn,directions,dataStart:Math.ceil(pos/32)*32};
}

function inspect(file){
  if(!file)return null;
  try{
    const stat=fs.statSync(file);
    const id=[stat.size,stat.mtimeMs,stat.ctimeMs,stat.ino].join('/');
    if(cache.get(file)?.id===id)return cache.get(file).info;
    const fd=fs.openSync(file,'r');
    let info;
    try{info=directory(fd,stat.size);}finally{fs.closeSync(fd);}
    if(cache.size>=128)cache.delete(cache.keys().next().value);
    cache.set(file,{id,info});
    return info;
  }catch{return null;}
}

function standardQwen(info){
  const m=info?.meta;
  return m?.['general.architecture']==='qwen4exp'&&m['qwen4exp.embedding_length']===2048
    &&m['qwen4exp.block_count']===41&&m['qwen4exp.expert_count']===256&&info.tokens===knownTokens;
}

function compatibleHead(info){
  return standardQwen(info)&&info.nextn&&info.meta['qwen4exp.nextn_predict_layers']===1
    &&(info.meta['split.count']??1)===1&&info.output!==undefined;
}

function flagsFor(files,draft,read=inspect){
  const parts=files.map(file=>read(file)),main=parts[0],flags={};
  if(!main?.meta['general.architecture']||parts.some((p,i)=>!p||
      (p.meta['split.count']??1)!==parts.length||(p.meta['split.no']??0)!==i))return flags;
  if(parts.some(p=>p.experts.size))flags.PS_ARC_EXPERT='1';
  if(parts.some(p=>p.experts.has(21)))flags.PS_IQ3_DOT='1';
  // The static shortlist uses token IDs, so matching the vocabulary size alone is unsafe.
  if(draft&&standardQwen(main)&&parts.some(p=>p.output!==undefined)){
    const head=read(draft);
    if(compatibleHead(head)&&head.output===2){
      flags.PS_ARC_OUTPUT='1';
      flags.PS_MTP_SHORT='1';
    }
  }
  return flags;
}
module.exports={inspect,standardQwen,compatibleHead,flagsFor};
