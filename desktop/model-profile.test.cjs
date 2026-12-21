'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {signature,describe,draftKind,adapterFits,shard}=require('./model-profile.cjs');
const {Runtime}=require('./runtime.cjs');
const {generationOptions}=require('./generation-options.cjs');
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'model-profile-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('versions and active parameter counts retain decimals',()=>{
  assert.deepEqual(signature('MiniCPM5-15B-A2.5B'),{family:'minicpm5',size:'15b',moe:'a2.5b'});
  for(const [s,f] of [['Qwen 4_35B','qwen4'],['Qwen4.5','qwen4.5'],['Qwen40','qwen40'],['Qwen3_6','qwen3.6']])assert.equal(signature(s).family,f);
});
test('renamed models use architecture and template instead of misleading filenames',()=>{
  const p=describe('Qwen4-35B.gguf',{meta:{'general.architecture':'gemma4','general.size_label':'26B-A4B'}});
  assert.equal(p.family,'gemma4');
  assert.equal(p.size,'26b');
  const future=describe('custom.gguf',{meta:{'general.architecture':'newmodel'},thinking:'extended'});
  assert.equal(generationOptions({reasoningLevel:3},'local',future).reasoning_effort,'xhigh');
});
test('different shard numbering widths and suffixes survive reconstruction',()=>{
  assert.equal(shard('test-01-of-12.GGUF').file(2),'test-02-of-12.GGUF');
  assert.equal(shard('test-00002-of-00003.gguf').index,2);
});
test('draft matching checks projection and vocabulary even when hidden widths differ',()=>{
  const main={meta:{'general.architecture':'gemma4','gemma4.embedding_length':2816},tokens:'abc'};
  const head={meta:{'general.architecture':'gemma4-assistant'},tokens:'abc',shapes:new Map([
    ['nextn.post_projection.weight',[1024,2816]],['nextn.pre_projection.weight',[5632,1024]]])};
  assert.equal(draftKind(main,head),'mtp');
  assert.equal(draftKind(main,{...head,tokens:'def'}),'');
  head.shapes.set('nextn.post_projection.weight',[1024,2048]);
  assert.equal(draftKind(main,head),'');
});
test('adapter targets can span shards but mismatched ranks and vector widths are rejected',()=>{
  const p={width:32,arch:'demo',layers:12};
  const parts=[{shapes:new Map()},{shapes:new Map([['x.weight',[32,64]]])}];
  const a={meta:{'general.architecture':'demo'},shapes:new Map([['x.weight.lora_a',[32,4]],['x.weight.lora_b',[4,64]]])};
  assert.ok(adapterFits(p,parts,a,false));
  a.shapes.set('x.weight.lora_b',[8,64]);
  assert.ok(!adapterFits(p,parts,a,false));
  const v={meta:{'general.architecture':'controlvector'},directions:[{key:'direction.11',dims:[64]}]};
  assert.ok(!adapterFits(p,[],v,true));
});
test('ambiguous projectors require a mapping',t=>{
  const rt=new Runtime(temp(t)),model='Qwen4-35B-A3B.gguf';
  const files=['a','b'].map(x=>({name:'mmproj-Qwen4-35B-A3B-'+x+'.gguf',size:42}));
  assert.equal(rt.matchVisionProjector(model,{},files),'');
  assert.equal(rt.matchVisionProjector(model,{visionProjectors:{[model]:files[1].name}},files),files[1].name);
});
test('native MTP with vision is gated on validated architecture and engine support',t=>{
  const rt=new Runtime(temp(t)),name='custom.gguf';
  rt.hasNativeMtp=()=>true;
  rt.profile=()=>({arch:'qwen35moe'});
  rt.hasMappedVision=()=>true;
  assert.equal(rt.mtpCapability(name).withVision,true);
  rt.hasMappedVision=()=>false;
  assert.equal(rt.mtpCapability(name).withVision,false);
});
test('retrieval excludes opposite tasks and secondary shards',t=>{
  const rag=require('./rag-engine.cjs'),root=temp(t),dir=path.join(root,'models','embedding');
  fs.mkdirSync(dir,{recursive:true});
  for(const n of ['a-rerank.gguf','EmbeddingGemma2-00002-of-00002.gguf','Future-Embed.GGUF'])fs.writeFileSync(path.join(dir,n),'GGUF');
  assert.equal(path.basename(rag.findEmbeddingModel(root)),'Future-Embed.GGUF');
});
test('alternate SDXL accelerator spelling is usable only when unambiguous',t=>{
  const {getSdLoraOptions}=require('./tools.cjs'),root=temp(t),dir=path.join(root,'models','sd_loras');
  fs.mkdirSync(dir,{recursive:true});
  const available=()=>getSdLoraOptions(root).accelerators.dmd2;
  fs.writeFileSync(path.join(dir,'DMD2-SDXL-8step.safetensors'),'dummy');
  assert.equal(available(),false);
  fs.writeFileSync(path.join(dir,'DMD2-SDXL-4step.safetensors'),'dummy');
  assert.equal(available(),true);
  fs.writeFileSync(path.join(dir,'DMD2-SDXL-4step-v2.safetensors'),'dummy');
  assert.equal(available(),false);
});

test('large GGUF metadata, zero prediction layers and in-place replacement',t=>{
  const {inspect}=require('./arc-profile.cjs');
  const file=path.join(temp(t),'custom.gguf');
  function uint(v,n=4){const b=Buffer.alloc(n);b.writeUInt32LE(v);return b;}
  const str=v=>Buffer.concat([uint(v.length,8),Buffer.from(v)]);
  const pad=33*1024*1024;
  const start=Buffer.concat([Buffer.from('GGUF'),uint(3),uint(1,8),uint(4,8),str('description'),uint(8),uint(pad,8)]);
  const tail=Buffer.concat([str('general.architecture'),uint(8),str('future'),
    str('future.nextn_predict_layers'),uint(4),uint(0),
    str('tokenizer.chat_template'),uint(8),str("reasoning_effort == 'xhigh'"),
    str('output.weight'),uint(2),uint(8,8),uint(128,8),uint(0),uint(0,8),Buffer.alloc(4200)]);
  const fd=fs.openSync(file,'w');
  try{fs.writeSync(fd,start);fs.writeSync(fd,tail,0,tail.length,start.length+pad);}
  finally{fs.closeSync(fd);}
  const h=inspect(file);
  assert.equal(h.thinking,'extended');
  assert.equal(h.nativeMtp,false);
  assert.equal(inspect(file),h);
  fs.writeFileSync(file,'GGUF');
  assert.equal(inspect(file),null);
});

test('Muse DFlash2 requires matching vocabulary, width and selector',()=>{
  const main={tokens:'a',meta:{'general.architecture':'muse-glimmer','muse-glimmer.embedding_length':6656,vocab:202048}};
  const head={tokens:'a',meta:{'general.architecture':'dflash','dflash.embedding_length':6656},shapes:new Map([
    ['selector_hidden.weight',[6656,256]],['selector_successor.weight',[256,202048]],['fc.weight',[33280,6656]]])};
  assert.equal(draftKind(main,head),'dflash2');
  assert.equal(draftKind(main,{...head,tokens:'b'}),'');
  head.shapes.delete('selector_hidden.weight');
  assert.equal(draftKind(main,head),'');
  assert.equal(signature('mmproj-Muse-Glimmer-1.5-30B-INT4.gguf').family,'muse-glimmer');
});
test('Python workdir is scoped to the actual session',t=>{
  const base=temp(t), child=path.join(base,'game');
  fs.mkdirSync(child);
  const check=require('./tools.cjs').classifyPythonCode;
  assert.equal(check('import shutil',child,base).needsApproval,false);
  assert.equal(check('import shutil',base+'2',base).needsApproval,true);
  assert.equal(check('shutil.rmtree("game")',child,base).needsApproval,true);
});

test('Muse uses only its four supported reasoning strengths',()=>{
  const {declaredEfforts}=require('./arc-profile.cjs');
  const model={efforts:declaredEfforts("{% set reasoning_effort_map = {'low': 8, 'medium': 32, 'high': 256, 'xhigh': 512} %}")};
  assert.deepEqual(declaredEfforts("reasoning_effort not in ('xhigh','high','low','off')"),['off','low','high','xhigh']);
  assert.equal(declaredEfforts('reasoning_effort in values'),undefined);
  assert.deepEqual([0,1,2,3].map(reasoningLevel=>generationOptions({reasoningLevel},'local',model).chat_template_kwargs.reasoning_effort),['low','medium','high','xhigh']);
  assert.equal(require('./generation-options.cjs').localNoThinkPayload(model).chat_template_kwargs.reasoning_effort,'low');
});

test('embedding LoRA matches llama.cpp rank-first layout',()=>{
  const target={shapes:new Map([['token_embd.weight',[6656,202048]]])};
  const adapter={meta:{},shapes:new Map([['token_embd.weight.lora_a',[1,202048]],['token_embd.weight.lora_b',[1,6656]]])};
  assert.ok(adapterFits({},[target],adapter));
  adapter.shapes.set('token_embd.weight.lora_b',[2,6656]);
  assert.ok(!adapterFits({},[target],adapter));
});

test('GGUF singleton dimensions and consistent marketed size',()=>{
  const meta={'general.architecture':'fixture','general.size_label':'28B','general.name':'Fixture-30B'};
  assert.equal(describe('Fixture-30B-IQ3.gguf',{meta}).size,'30b');
  const target={shapes:new Map([['block.weight',[256,512,1,1]]])};
  const adapter={meta:{},shapes:new Map([['block.weight.lora_a',[256,1]],['block.weight.lora_b',[1,512]]])};
  assert.ok(adapterFits({},[target],adapter));
  target.shapes.set('block.weight',[256,512,4,1]);
  assert.ok(!adapterFits({},[target],adapter));
});

test('DFlash2 sampling tuned independently of other architectures',t=>{
  const root=temp(t),r=new Runtime(root);
  r.mtpCapability=()=>({mode:'dflash2',supported:true,drafterPath:'head.gguf',specType:'draft-dflash'});
  r.config.mtpEnabled=true;
  for(const arch of ['muse-glimmer','other']){
    r.profile=()=>({arch,family:arch});
    const args=r.buildServerArgs('example.gguf','');
    assert.equal(args[args.indexOf('--spec-draft-sampling')+1],arch==='muse-glimmer'?'greedy':'probabilistic');
  }
});
