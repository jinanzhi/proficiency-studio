'use strict';
const path=require('node:path');
const {inspect,standardQwen}=require('./arc-profile.cjs');

function signature(value){
  const s=String(value||'').toLowerCase();
  const version=s.match(/(qwen|gemma|glm|ornith|minicpm|inkling|raon)[-_ ]*(\d+(?:[._]\d+(?![\db]))*)/);
  let family=version?version[1]+version[2].replaceAll('_','.'):'';
  if(/^(inkling2|raon1)$/.test(family)&&/[-_ ]?mini/.test(s))family+='-mini';
  if(!family&&/dark-craving-26b-a4b-v3\.0|g4-?meromero/.test(s))family='gemma4';
  if(!family&&s.includes('glimmer')&&s.includes('muse'))family='muse-glimmer';
  if(!family&&/inkling/.test(s))family='inkling';
  if(!family&&/minimax/.test(s))family='minimax';
  if(!family&&/gpt[-_ ]?oss/.test(s))family='gpt-oss';
  const size=s.match(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?b)(?![a-z0-9])/)?.[1]||'';
  const moe=s.match(/(?:^|[^a-z0-9])(a\d+(?:\.\d+)?b)(?![a-z0-9])/)?.[1]||'';
  return {family,size,moe};
}

function describe(name,info){
  const m=info?.meta||{},arch=m['general.architecture']||'';
  const file=signature(path.basename(name||'')),label=signature([m['general.basename'],m['general.name']].join(' '));
  const scale=signature(m['general.size_label']);
  let family=label.family||file.family;
  if(arch==='qwen35'||arch==='qwen35moe'){
    family=[file.family,label.family].find(f=>/^qwen3\.\d+$/.test(f))||'qwen3.5';
  }else if(arch==='inkling2_loop')family='inkling2-mini';
  else if(arch&&!['clip','controlvector','dflash'].includes(arch)){
    const base=signature(arch).family;
    if(base)family=label.family.startsWith(base+'.')?label.family:base;
    if(!base)family=arch;
    if(arch==='qwen4exp')family='qwen4';
  }
  let size=(file.size===label.size&&label.size)||scale.size||label.size||file.size,moe=scale.moe||label.moe||file.moe;
  if(arch==='clip'){size=label.size||file.size;moe=label.moe||file.moe;}
  if(standardQwen(info)){size='35b';moe='a3b';}
  const width=m[arch+'.embedding_length']||info?.shapes?.get('token_embd.weight')?.[0];
  const layers=m[arch+'.block_count']-(m[arch+'.nextn_predict_layers']||0);
  const thinking=family==='qwen4'?'extended':/^(inkling|minimax)/.test(family)?'effort':info?.thinking||'budget';
  return {family,size,moe,arch,width,layers,thinking,...(info?.efforts?{efforts:info.efforts}:{})};
}

function profile(name){
  if(name&&typeof name==='object')return name;
  return describe(name,path.isAbsolute(name||'')?inspect(name):null);
}

function matches(a,b){
  return ['family','size','moe'].every(k=>!a[k]||!b[k]||a[k]===b[k]);
}

function adapterFits(base,parts,adapter,vector){
  if(!adapter)return true;
  const m=adapter.meta,arch=m['general.architecture'];
  if(vector){
    if(arch!=='controlvector')return false;
    if(base.arch&&m['controlvector.model_hint']&&base.arch!==m['controlvector.model_hint'])return false;
    return adapter.directions.length>0&&adapter.directions.every(({key,dims})=>
      dims.length===1&&(!base.width||dims[0]===base.width)&&(!base.layers||Number(key.split('.').pop())<base.layers));
  }
  if(base.arch&&arch&&base.arch!==arch)return false;
  if(m['adapter.type']&&m['adapter.type']!=='lora')return false;
  if(!parts.length||parts.some(p=>!p))return true;
  let pairs=0;
  for(const [key,dims] of adapter.shapes){
    if(!key.endsWith('.lora_a'))continue;
    pairs++;
    const stem=key.slice(0,-7),b=adapter.shapes.get(stem+'.lora_b');
    const target=parts.find(p=>p.shapes.has(stem))?.shapes.get(stem);
    if(!target||!b||[2,3].some(i=>(dims[i]??1)!==(target[i]??1)||(b[i]??1)!==(target[i]??1)))return false;
    // llama.cpp stores embedding adapters as two rank-first lookup tables.
    if(stem.endsWith('token_embd.weight')){
      if(dims[0]!==b[0]||dims[1]!==target[1]||b[1]!==target[0])return false;
    }else if(dims[0]!==target[0]||b[1]!==target[1]||dims[1]!==b[0])return false;
  }
  return pairs>0;
}

function draftKind(main,head){
  if(!main||!head||!main.tokens||main.tokens!==head.tokens)return '';
  const a=main.meta['general.architecture'],b=head.meta['general.architecture'];
  const width=main.meta[a+'.embedding_length'];
  if(!width)return '';
  if(a==='muse-glimmer'&&b==='dflash'&&head.meta['dflash.embedding_length']===width&&
     head.shapes.get('selector_hidden.weight')?.[0]===width&&
     head.shapes.get('selector_successor.weight')?.[1]===main.meta.vocab&&
     head.shapes.get('fc.weight')?.[1]===width)return 'dflash2';
  if(a==='gemma4'&&b==='gemma4-assistant'&&head.shapes.get('nextn.post_projection.weight')?.[1]===width&&
     head.shapes.get('nextn.pre_projection.weight')?.[0]===2*width)return 'mtp';
  if(a==='inkling2_loop'&&b==='dflash'&&head.shapes.get('mask_embd.weight')?.[0]===width&&
     head.shapes.get('markov_w1.weight')?.[1]===main.meta.vocab)return 'dspark';
  return '';
}
function retrievalProfile(file){
  const m=inspect(file)?.meta||{};
  const label=[path.basename(file||''),m['general.name'],m['general.basename'],m['general.finetune']].join(' ');
  const rerank=/rerank|cross[-_ ]?encoder/i.test(label);
  const gemma2=/embedding[-_ ]?gemma[-_ ]?2(?!\d)/i.test(label);
  const embedding=gemma2?3:/embedding[-_ ]?gemma/i.test(label)?2:/embed|bge-m3|sentence[-_ ]?transformer/i.test(label)?1:0;
  return {rerank,gemma2,embedding};
}

function shard(name){
  const m=String(name||'').match(/^(.*)-(\d{1,5})(-of-)(\d{1,5})(\.gguf)$/i);
  if(!m)return null;
  return {index:Number(m[2]),total:Number(m[4]),file:i=>m[1]+'-'+String(i).padStart(m[2].length,'0')+m[3]+m[4]+m[5]};
}
module.exports={shard,retrievalProfile,signature,describe,profile,matches,adapterFits,draftKind};
