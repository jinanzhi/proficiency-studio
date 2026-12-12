const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {Runtime}=require('./runtime.cjs');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-reliability-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'models'));
  return dir;
}
test('shard totals and legacy NHT preset migration',t=>{
  const root=fixture(t),name='Qwen4-35B-A3B-00001-of-00002.gguf',file='qwen4-35b-a3b-cvec-nht.gguf';
  for(const model of [name,name.replace('00001','00002')])fs.writeFileSync(path.join(root,'models',model),'GGUF');
  const r=new Runtime(root);
  assert.equal(r.models()[0].size,8);
  fs.writeFileSync(r.configFile,JSON.stringify({model:name,controlVector:file,controlVectorEnabled:true,controlVectorScale:-0.5,
    controlVectors:{[name]:file},controlVectorEnabledModels:{[name]:true},controlVectorScales:{[name]:-0.5}}));
  const cfg=new Runtime(root).config;
  assert.equal(cfg.controlVectorEnabled,false);
  assert.equal(cfg.controlVectorScale,-0.5);
});
test('retrieval includes late chunks and persists file removal',async t=>{
  const root=fixture(t),dir=path.join(root,'docs');fs.mkdirSync(dir);
  const file=path.join(dir,'long.txt');
  fs.writeFileSync(file,'some plain text '.repeat(3500)+' lastkeywordxyz');
  fs.writeFileSync(path.join(dir,'small.txt'),'abc');
  const rag=require('./rag-engine.cjs');
  const result=await rag.searchKnowledgeBase(root,[dir],'lastkeywordxyz');
  assert.match(result.matches[0].content,/lastkeywordxyz/);
  fs.unlinkSync(file);
  await rag.searchKnowledgeBase(root,[dir],'abc');
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(root,'data','kb_index.json'))).files).length,1);
});
test('cancelled caller does not poison server startup and failed vectors are retried',async t=>{
  const root=fixture(t);
  for(const f of ['apps/llama/llama-server.exe','models/embedding/test.gguf','docs/one.txt']){
    const target=path.join(root,f);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,'testdoc');
  }
  const mod={exports:{}},ctl=new AbortController();
  let spawns=0,fail=true;
  const req=name=>name.endsWith('child_process')?{spawn(){spawns++;return Object.assign(new (require('events').EventEmitter)(),{kill(){}});}}:require(name);
  const fakeFetch=async url=>url.endsWith('health')?{ok:true}:{ok:!fail,json:async()=>({data:[{embedding:[0,1]}]})};
  vm.compileFunction(fs.readFileSync(path.join(__dirname,'rag-engine.cjs'),'utf8')+'\nmodule.exports.ready=ensureEmbeddingServer;',['module','require','fetch'])(mod,req,fakeFetch);
  const rag=mod.exports;t.after(()=>rag.dispose());
  const first=rag.ready(root,ctl.signal);ctl.abort();
  assert.equal(await first,null);
  assert.match(await rag.ready(root),/1235/);
  assert.equal(spawns,1);
  const index=()=>Object.values(JSON.parse(fs.readFileSync(path.join(root,'data','kb_index.json'))).files)[0];
  await rag.searchKnowledgeBase(root,[path.join(root,'docs')],'testdoc');
  assert.equal(index().vectors,null);fail=false;
  await rag.searchKnowledgeBase(root,[path.join(root,'docs')],'testdoc');
  assert.deepEqual(index().vectors,[[0,1]]);
});

test('launch formatting supports signed scales, spaces and old two-argument engines',async t=>{
  const root=fixture(t),r=new Runtime(root),file=path.join(root,'control_vectors','one two.gguf'),adapter=path.join(root,'loras','a.gguf');
  const args=['--control-vector-scaled',file,'-0.5','--lora-scaled',adapter,'0.7'];
  const help=syntax=>(_bin,_args,_opts,callback)=>callback(null,'--control-vector-scaled '+syntax+'\n--lora-scaled '+syntax,'');
  assert.deepEqual(await r.launchArgs('engine',args,help('FNAME:SCALE,...')),['--control-vector-scaled',path.join('control_vectors','one two.gguf')+':-0.5','--lora-scaled',path.join('loras','a.gguf')+':0.7']);
  assert.deepEqual(await r.launchArgs('engine',args,help('FNAME SCALE')),args);
});
test('projection is opt-in per model, uses linear strength and rejects incompatible engines',async t=>{
  const root=fixture(t),r=new Runtime(root);
  const model='Qwen4-35B-A3B-Example.gguf',other='Qwen4-35B-A3B-Other.gguf',vector='qwen4-35b-a3b-cvec-nht.gguf';
  const file=path.join(root,'control_vectors',vector);
  for(const name of [model,other])fs.writeFileSync(path.join(root,'models',name),'GGUF');
  fs.writeFileSync(file,'GGUF');
  const settings={model,controlVector:vector,controlVectorEnabled:true,controlVectorMode:'project',controlVectorScale:0.8};
  for(const scale of [-0.5,1.1])assert.throws(()=>r.save({...settings,controlVectorScale:scale}),/0–1/);
  r.save(settings);
  const args=r.buildServerArgs(model,'','',file);
  assert.deepEqual(args.slice(2,7),['--cvec-mode','project','--control-vector-layer-range','1','39']);
  const help=text=>(_bin,_args,_opts,cb)=>cb(null,text,'');
  await assert.rejects(r.launchArgs('bin',args,help('--control-vector-scaled FNAME:SCALE')),/不支持正交投影/);
  const actual=await r.launchArgs('bin',args,help('--cvec-mode add|project\n--control-vector-scaled FNAME:SCALE'));
  assert.ok(actual.includes(path.relative(root,file)+':0.8'));
  r.save({model:other});
  assert.equal(r.config.controlVectorMode,'add');
  assert.ok(!r.buildServerArgs(other,'','',file).includes('--cvec-mode'));
  r.save({model});
  const after=new Runtime(root);
  assert.equal(after.config.controlVectorEnabled,true);
  assert.equal(after.config.controlVectorMode,'project');
  assert.equal(after.config.controlVectorScale,0.8);
});
