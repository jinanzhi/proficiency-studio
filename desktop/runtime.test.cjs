const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Runtime}=require('./runtime.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('KV cache auto uses the launch model and context limit, manual modes take priority',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kv-args-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const r=new Runtime(root);
  const q='Huihui-Qwen4-35B-A3B-UD-IQ3_S-00001-of-00002.gguf';
  const other='Gemma4-26B.gguf';
  for(const [name,context,kvCacheMode,k,v] of [
    [q,32768,'auto','q8_0','q8_0'],[other,8192,'auto','q8_0','q8_0'],
    [q,32769,'auto','q4_0','q4_0'],['QWEN-4-35B.gguf',131072,'auto','q4_0','q4_0'],
    [other,65536,'auto','q8_0','q4_0'],['Qwen3.5.gguf',32769,'auto','q8_0','q4_0'],
    [q,65536,'q8_0','q8_0','q8_0'],[q,1024,'k8v4','q8_0','q4_0'],
    [other,1024,'q4_0','q4_0','q4_0']
  ]){
    Object.assign(r.config,{context,kvCacheMode});
    const args=r.buildServerArgs(path.join(root,'Qwen4',name));
    for(const [flag,expected] of Object.entries({'-c':String(context),'--flash-attn':'on','--cache-type-k':k,'--cache-type-v':v})){
      assert.equal(args.filter(a=>a===flag).length,1);
      assert.equal(args[args.indexOf(flag)+1],expected,name+' '+kvCacheMode+' '+flag);
    }
  }
});
test('KV settings persist independently without touching a live server or changing its launch args',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'kv-persist-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const r=new Runtime(root);
  fs.writeFileSync(r.configFile,JSON.stringify({context:65536,port:4321}));
  const active=new Runtime(root);
  assert.equal(active.config.kvCacheMode,'auto');
  assert.equal(active.config.flashAttention,true);
  const child={kill:()=>assert.fail('unexpected stop')};
  active.child=child;
  active.start=active.stop=()=>assert.fail('unexpected restart');
  const args=active.buildServerArgs('Qwen4.gguf');
  for(const kvCacheMode of ['q4_0','q8_0','k8v4','auto']){
    active.saveKvSettings({kvCacheMode,flashAttention:false,port:9999});
    assert.equal(active.child,child);
    const next=new Runtime(root);
    assert.equal(next.config.port,4321);
    assert.equal(next.config.context,65536);
    assert.equal(next.config.kvCacheMode,kvCacheMode);
    const argv=next.buildServerArgs('Qwen4.gguf');
    assert.equal(argv[argv.indexOf('--flash-attn')+1],'off');
    assert.ok(!argv.some(a=>a.startsWith('--cache-type-')));
  }
  assert.equal(args[args.indexOf('--cache-type-k')+1],'q4_0');
  assert.throws(()=>active.saveKvSettings({kvCacheMode:'bad',flashAttention:true}));
  fs.writeFileSync(r.configFile,JSON.stringify({kvCacheMode:'bad',flashAttention:'off'}));
  const legacy=new Runtime(root);
  assert.equal(legacy.config.kvCacheMode,'auto');
  assert.equal(legacy.config.flashAttention,false);
  legacy.save({kvCacheMode:'k8v4',flashAttention:true});
  legacy.save({context:32768});
  assert.equal(new Runtime(root).config.kvCacheMode,'k8v4');
});
test('只有完整且具有 GGUF 文件头的下载会进入模型库',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'proficiency-download-'));fs.mkdirSync(path.join(root,'models'));
  const runtime=new Runtime(root);const original=global.fetch;
  try{
    global.fetch=async()=>new Response(Buffer.from('GGUFvalid-model-fixture'));
    const {id}=await runtime.download('https://models.example/valid.gguf');
    for(let i=0;i<100&&runtime.jobs.get(id).status==='downloading';i++)await pause(10);
    assert.equal(runtime.jobs.get(id).status,'completed');assert.equal(runtime.models()[0].name,'valid.gguf');
    assert.equal(fs.existsSync(path.join(root,'models','valid.gguf.part')),false);
    global.fetch=async()=>new Response('<html>登录后下载</html>');
    const bad=await runtime.download('https://models.example/login.gguf');
    for(let i=0;i<100&&runtime.jobs.get(bad.id).status==='downloading';i++)await pause(10);
    assert.equal(runtime.jobs.get(bad.id).status,'failed');assert.equal(runtime.models().length,1);
    assert.equal(fs.existsSync(path.join(root,'models','login.gguf.part')),false);
    await assert.rejects(runtime.download('https://models.example/valid.gguf'),/已存在/);
  }finally{global.fetch=original;runtime.dispose();fs.rmSync(root,{recursive:true,force:true});}
});

test('保存的上下文长度和 GPU 层数在重启后保留，不被默认值覆盖',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'proficiency-cfg-'));fs.mkdirSync(path.join(root,'models'));
  try{
    const r1=new Runtime(root);
    r1.save({context:32768,gpuPercent:80,gpuLayers:33});
    r1.dispose();
    const r2=new Runtime(root);
    assert.equal(r2.config.context,32768);
    assert.equal(r2.config.gpuPercent,80);
    assert.equal(r2.config.gpuLayers,33);
    r2.dispose();
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('LoRA 目录扫描与配置校验正确，缺失或非 GGUF 报错',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'proficiency-lora-'));
  fs.mkdirSync(path.join(root,'models'));
  try{
    const r=new Runtime(root);
    assert.equal(fs.existsSync(path.join(root,'loras')),true);
    assert.deepEqual(r.loras(),[]);
    assert.throws(()=>r.save({lora:'missing.gguf'}),/不存在/);
    assert.throws(()=>r.save({lora:'bad.safetensors'}),/GGUF/);
    fs.writeFileSync(path.join(root,'loras','pi-adapter.gguf'),Buffer.from('GGUFlora'));
    assert.equal(r.loras().length,1);
    assert.equal(r.loras()[0].name,'pi-adapter.gguf');
    const saved=r.save({lora:'pi-adapter.gguf'});
    assert.equal(saved.lora,'pi-adapter.gguf');
    const cleared=r.save({lora:''});
    assert.equal(cleared.lora,'');
    r.dispose();
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('按模型自动匹配和记忆 LoRA，切换不兼容底座时自动卸载',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'proficiency-lora-match-'));
  fs.mkdirSync(path.join(root,'models'));
  fs.mkdirSync(path.join(root,'loras'));
  try{
    fs.writeFileSync(path.join(root,'models','Qwen3.8-27B-Q3_K_M.gguf'),Buffer.from('GGUF1'));
    fs.writeFileSync(path.join(root,'models','Huihui-Qwen3.6-35B-A3B.gguf'),Buffer.from('GGUF2'));
    fs.writeFileSync(path.join(root,'loras','Qwen3.8-27B-pi-lora-F16.gguf'),Buffer.from('GGUF3'));
    const r=new Runtime(root);
    r.save({model:'Qwen3.8-27B-Q3_K_M.gguf',lora:'Qwen3.8-27B-pi-lora-F16.gguf'});
    assert.throws(()=>r.save({model:'Huihui-Qwen3.6-35B-A3B.gguf',lora:'Qwen3.8-27B-pi-lora-F16.gguf'}),/不匹配/);
    const switched=r.save({model:'Huihui-Qwen3.6-35B-A3B.gguf'});
    assert.equal(switched.lora,'');
    const back=r.save({model:'Qwen3.8-27B-Q3_K_M.gguf'});
    assert.equal(back.lora,'Qwen3.8-27B-pi-lora-F16.gguf');
    r.dispose();
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('MTP 投机解码和 ubatchSize 配置校验与持久化',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'proficiency-mtp-'));
  fs.mkdirSync(path.join(root,'models'));
  try{
    const r=new Runtime(root);
    fs.writeFileSync(path.join(root,'models','Qwen3.8-27B-MTP-Q4_K_M.gguf'),'GGUF...mtp.layers.0.weight');
    const saved=r.save({model:'Qwen3.8-27B-MTP-Q4_K_M.gguf',mtpEnabled:true,mtpDraftMax:3,ubatchSize:1024});
    assert.equal(saved.mtpEnabled,true);
    assert.equal(saved.mtpDraftMax,3);
    assert.equal(saved.ubatchSize,1024);
    assert.throws(()=>r.save({mtpDraftMax:12}),/预测深度/);
    assert.throws(()=>r.save({ubatchSize:64}),/微批大小/);
    r.dispose();
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('findDrafter matches Gemma 4 26B-A4B MTP drafter in models/drafters',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-draft-'));
  try{
    fs.mkdirSync(path.join(tmp,'models','drafters'),{recursive:true});
    const dFile=path.join(tmp,'models','drafters','gemma-4-26B-A4B-it-MTP-Q8_0.gguf');
    fs.writeFileSync(dFile,'GGUF');
    const rtInstance=new Runtime(tmp);
    assert.equal(rtInstance.findDrafter('G4-MeroMero-26B-A4B-it-uncensored-heretic-Q3_K_M.gguf'),dFile);
    assert.equal(rtInstance.findDrafter('Qwen3.6-35B-A3B.gguf'),'');
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('adaptive MTP auto-enables for supported models, locks off for unsupported, and allows manual off',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-amtp-'));
  try{
    fs.mkdirSync(path.join(tmp,'models','drafters'),{recursive:true});
    fs.writeFileSync(path.join(tmp,'models','G4-MeroMero-26B-A4B-Q3_K_M.gguf'),'GGUF');
    fs.writeFileSync(path.join(tmp,'models','Llama-3-8B.gguf'),'GGUF');
    const r=new Runtime(tmp);
    let cfg=r.save({model:'G4-MeroMero-26B-A4B-Q3_K_M.gguf',mtpEnabled:true});
    assert.equal(cfg.mtpEnabled,false);
    fs.writeFileSync(path.join(tmp,'models','drafters','gemma-4-26B-A4B-it-MTP-Q8_0.gguf'),'GGUF');
    cfg=r.save({model:'Llama-3-8B.gguf'});
    assert.equal(cfg.mtpEnabled,false);
    cfg=r.save({model:'G4-MeroMero-26B-A4B-Q3_K_M.gguf'});
    assert.equal(cfg.mtpEnabled,true);
    cfg=r.save({model:'G4-MeroMero-26B-A4B-Q3_K_M.gguf',mtpEnabled:false});
    assert.equal(cfg.mtpEnabled,false);
    assert.equal(cfg.mtpModels['G4-MeroMero-26B-A4B-Q3_K_M.gguf'],false);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('findDrafter and buildServerArgs auto-adapt Inkling-2-Mini / MiniMax DSpark drafter',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-dspark-'));
  try{
    fs.mkdirSync(path.join(tmp,'models','drafters'),{recursive:true});
    const inklingModel='Inkling-2-Mini-Uncensored-Q3_K_M.gguf';
    const minimaxModel='MiniMax-M2-Q3_K_M.gguf';
    const inklingDrafter=path.join(tmp,'models','drafters','dspark-Inkling-2-Mini-Q8_0.gguf');
    const minimaxDrafter=path.join(tmp,'models','drafters','dspark-MiniMax-M2-Q8_0.gguf');
    fs.writeFileSync(path.join(tmp,'models',inklingModel),'GGUF');
    fs.writeFileSync(path.join(tmp,'models',minimaxModel),'GGUF');

    const r=new Runtime(tmp);
    assert.equal(r.mtpCapability(inklingModel).supported,false);

    fs.writeFileSync(inklingDrafter,'GGUF');
    fs.writeFileSync(minimaxDrafter,'GGUF');
    assert.equal(r.findDrafter(inklingModel),inklingDrafter);
    assert.equal(r.findDrafter(minimaxModel),minimaxDrafter);

    const cap=r.mtpCapability(inklingModel);
    assert.equal(cap.supported,true);
    assert.equal(cap.mode,'dspark');
    assert.equal(cap.specType,'draft-dspark');
    assert.equal(cap.defaultDraftMax,3);

    const saved=r.save({model:inklingModel});
    assert.equal(saved.mtpEnabled,true);
    assert.equal(saved.mtpDraftMax,3);

    const args=r.buildServerArgs(path.join(tmp,'models',inklingModel));
    assert.equal(args[args.indexOf('--model-draft')+1],inklingDrafter);
    assert.equal(args[args.indexOf('-ngld')+1],'99');
    assert.equal(args[args.indexOf('--spec-type')+1],'draft-dspark');
    assert.equal(args[args.indexOf('--spec-draft-n-max')+1],'3');
    r.dispose();
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('production soft-accept env and Qwen3.6 default MTP=2 are injected automatically',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-prod-env-'));
  try{
    fs.mkdirSync(path.join(tmp,'models'),{recursive:true});
    const qwenModel='Huihui-Qwen3.6-35B-A3B.gguf';
    fs.writeFileSync(path.join(tmp,'models',qwenModel),'GGUF...mtp.layers.0.weight');
    const r=new Runtime(tmp);
    const saved=r.save({model:qwenModel});
    assert.equal(saved.mtpEnabled,true);
    assert.equal(saved.mtpDraftMax,2);
    const env=r.buildServerEnv();
    assert.equal(env.LLAMA_SPEC_SOFT_GAMMA,'0.35');
    assert.equal(env.LLAMA_SPEC_SOFT_MINP,'0.05');
    assert.equal(env.LLAMA_SPEC_SOFT_PMAX,'0.75');
    r.dispose();
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('Raon uses its own engine and DFlash2 without changing Gemma routing', () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'prof-raon-'));
  try{
    const name='Raon-1-mini-Uncensored-Q3_K_M.gguf';
    const bin=path.join(root,'apps','llama_raon','llama-server.exe');
    const draft=path.join(root,'models','drafters','Raon-1-mini-dflash2-Q8_0.gguf');
    fs.mkdirSync(path.dirname(bin),{recursive:true});
    fs.mkdirSync(path.dirname(draft),{recursive:true});
    fs.writeFileSync(draft,'GGUF');
    const r=new Runtime(root);
    assert.throws(()=>r.resolveServerBinary(name),/llama_raon/);
    fs.writeFileSync(bin,'');
    const gemma='Gemma4-26B-A4B-Q4_K_M.gguf';
    assert.equal(r.resolveServerBinary(gemma),process.env.LLAMA_BIN||path.join(root,'apps','llama','llama-server.exe'));
    assert.equal(r.resolveServerBinary(name),bin);
    r.save({model:name});
    assert.equal(r.mtpCapability(name).mode,'dflash2');
    assert.equal(r.config.mtpEnabled,true);
    assert.equal(r.config.mtpDraftMax,3);
    const env=r.buildServerEnv();
    assert.equal(env.LLAMA_SPEC_SOFT_GAMMA,'0.35');
    assert.equal(env.LLAMA_SPEC_SOFT_PMAX,'0.75');
    assert.equal(env.LLAMA_SPEC_SOFT_MINP,'0.05');
    const args=r.buildServerArgs(name);
    assert.equal(args[args.indexOf('--model-draft')+1],draft);
    assert.equal(args[args.indexOf('--spec-type')+1],'draft-dflash');
    assert.equal(args[args.indexOf('--spec-draft-sampling')+1],'probabilistic');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('softAcceptGamma defaults to 0.35 and round-trips boundaries for both engines',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'prof-gamma-'));
  try{
    const r=new Runtime(root);
    assert.equal(r.config.softAcceptGamma,0.35);
    for(const model of ['Gemma4-26B-A4B.gguf','Raon-1-mini-Uncensored-Q3_K_M.gguf']){
      for(const value of [0,0.35,0.50]){
        r.save({model,softAcceptGamma:value});
        const fresh=new Runtime(root);
        assert.equal(fresh.config.softAcceptGamma,value);
        const env=fresh.buildServerEnv();
        assert.equal(env.LLAMA_SPEC_SOFT_GAMMA,String(value));
        assert.equal(env.LLAMA_SPEC_SOFT_PMAX,'0.75');
        assert.equal(env.LLAMA_SPEC_SOFT_MINP,'0.05');
      }
    }
    for(const value of [-0.01,0.51,null,'0.35',NaN])assert.throws(()=>r.save({softAcceptGamma:value}),/gamma/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('hides split 00002 shards and separates mmproj from main models, supports loraScale and modelLoraMap', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-rt-v82-'));
  const modelsDir = path.join(tmp, 'models');
  const lorasDir = path.join(tmp, 'loras');
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.mkdirSync(lorasDir, { recursive: true });
  fs.writeFileSync(path.join(modelsDir, 'Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf'), 'GGUF');
  fs.writeFileSync(path.join(modelsDir, 'Qwen4-35B-A3B-UD-IQ3_XXS-00002-of-00002.gguf'), 'GGUF');
  fs.writeFileSync(path.join(modelsDir, 'mmproj-Qwen4-35B-A3B-BF16.gguf'), 'GGUF');
  fs.writeFileSync(path.join(modelsDir, 'Gemma4-26B-A4B-Q4.gguf'), 'GGUF');
  fs.writeFileSync(path.join(lorasDir, 'Qwen4-35B-A3B-Uncensored-Heretic-LoRA.gguf'), 'GGUF');

  const rt = new Runtime(tmp);
  const mNames = rt.models().map(m => m.name);
  assert.equal(mNames.includes('Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf'), true);
  assert.equal(mNames.includes('Qwen4-35B-A3B-UD-IQ3_XXS-00002-of-00002.gguf'), false);
  assert.equal(mNames.includes('mmproj-Qwen4-35B-A3B-BF16.gguf'), false);

  const vNames = rt.visionModels().map(m => m.name);
  assert.deepEqual(vNames, ['mmproj-Qwen4-35B-A3B-BF16.gguf']);

  const st = await rt.status();
  const qwenLoras = st.modelLoraMap['Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf'];
  const gemmaLoras = st.modelLoraMap['Gemma4-26B-A4B-Q4.gguf'];
  assert.equal(qwenLoras[0].compatible, true);
  assert.equal(gemmaLoras[0].compatible, false);

  rt.save({ model: 'Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf', lora: 'Qwen4-35B-A3B-Uncensored-Heretic-LoRA.gguf', loraScale: 0.7 });
  const args = rt.buildServerArgs(path.join(modelsDir, rt.config.model), '', path.join(lorasDir, rt.config.lora));
  assert.equal(args.includes('--no-warmup'), true);
  assert.equal(args.includes('--lora-scaled'), true);
  assert.equal(args[args.indexOf('--lora-scaled') + 2], '0.7');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('hasNativeMtp caches scan results and invalidates on file modification', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-mtp-cache-'));
  try {
    const modelsDir = path.join(tmp, 'models');
    fs.mkdirSync(modelsDir, { recursive: true });
    const f = path.join(modelsDir, 'Demo-MTP.gguf');
    fs.writeFileSync(f, 'GGUF_PLAIN_HEADER');
    const rt = new Runtime(tmp);
    assert.equal(rt.hasNativeMtp('Demo-MTP.gguf'), false);
    assert.equal(rt._mtpCache.size, 1);
    assert.equal(rt.hasNativeMtp('Demo-MTP.gguf'), false);
    fs.writeFileSync(f, 'GGUF_WITH_nextn_predict_layers_ADDED');
    assert.equal(rt.hasNativeMtp('Demo-MTP.gguf'), true);
    assert.equal(rt._mtpCache.size, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Gemma 4 26B/12B drafters default to depth 2, remember per-model depth, and EmbeddingGemma 2 takes priority', () => {
  const { findEmbeddingModel } = require('./rag-engine.cjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-v106-'));
  try {
    fs.mkdirSync(path.join(tmp, 'models', 'drafters'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'models', 'embedding'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'apps', 'llama_inkling'), { recursive: true });

    const d26 = path.join(tmp, 'models', 'drafters', 'mtp-gemma-4-26B-A4B-it.gguf');
    const d12 = path.join(tmp, 'models', 'drafters', 'mtp-gemma-4-12B-it.gguf');
    const inkBin = path.join(tmp, 'apps', 'llama_inkling', 'llama-server.exe');
    fs.writeFileSync(d26, 'GGUF');
    fs.writeFileSync(d12, 'GGUF');
    fs.writeFileSync(inkBin, '');
    fs.writeFileSync(path.join(tmp, 'models', 'embedding', 'bge-m3-Q8_0.gguf'), 'GGUF');
    fs.writeFileSync(path.join(tmp, 'models', 'embedding', 'embeddinggemma-2-Q8_0.gguf'), 'GGUF');

    const rt = new Runtime(tmp);
    assert.equal(rt.findDrafter('Gemma4-26B-A4B-QAT.gguf'), d26);
    assert.equal(rt.findDrafter('gemma-4-12b-heretic-Q4_K_M.gguf'), d12);
    assert.equal(rt.mtpCapability('Gemma4-26B-A4B-QAT.gguf').defaultDraftMax, 2);
    assert.equal(rt.mtpCapability('gemma-4-12b-heretic-Q4_K_M.gguf').defaultDraftMax, 2);
    assert.equal(rt.resolveServerBinary('Inkling-2-Mini-Uncensored-Q3_K_M.gguf'), inkBin);

    rt.save({ model: 'Gemma4-26B-A4B-QAT.gguf', mtpDraftMax: 3 });
    rt.save({ model: 'gemma-4-12b-heretic-Q4_K_M.gguf' });
    assert.equal(rt.config.mtpDraftMax, 2);
    rt.save({ model: 'Gemma4-26B-A4B-QAT.gguf' });
    assert.equal(rt.config.mtpDraftMax, 3);

    assert.equal(path.basename(findEmbeddingModel(tmp)), 'embeddinggemma-2-Q8_0.gguf');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('hasLazyEmbeddingTable detects per_layer_token_embd generically from GGUF header regardless of filename', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-ple-'));
  try {
    const modelsDir = path.join(tmp, 'models');
    fs.mkdirSync(modelsDir, { recursive: true });
    fs.writeFileSync(path.join(modelsDir, 'FutureArch-50B.gguf'), 'GGUF...per_layer_token_embd.weight...');
    fs.writeFileSync(path.join(modelsDir, 'PlainModel-7B.gguf'), 'GGUF...blk.0.attn_q.weight...');
    const rt = new Runtime(tmp);
    rt.save({ model: 'FutureArch-50B.gguf' });
    const args1 = rt.buildServerArgs(path.join(modelsDir, 'FutureArch-50B.gguf'));
    assert.equal(args1.includes('-ot'), true);
    assert.equal(args1[args1.indexOf('-ot') + 1], '(per_layer_token_embd|ple_ngram_embd)=CPU');
    rt.save({ model: 'PlainModel-7B.gguf' });
    const args2 = rt.buildServerArgs(path.join(modelsDir, 'PlainModel-7B.gguf'));
    assert.equal(args2.includes('-ot'), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('split GGUF shards: detects per_layer_token_embd and mtp in shard 2 and emits lazy-mode args',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'proficiency-rt-shards-'));
  try{
    fs.mkdirSync(path.join(tmp,'models'),{recursive:true});
    const s1='Qwen4-35B-A3B-Uncensored-Heretic-v2-GSQ-RCO-IQ3_S-00001-of-00002.gguf';
    const s2='Qwen4-35B-A3B-Uncensored-Heretic-v2-GSQ-RCO-IQ3_S-00002-of-00002.gguf';
    fs.writeFileSync(path.join(tmp,'models',s1),'GGUF core weights only');
    fs.writeFileSync(path.join(tmp,'models',s2),'GGUF per_layer_token_embd.weight mtp.layers.0');
    const r=new Runtime(tmp);
    r.save({model:s1});
    assert.equal(r.hasLazyEmbeddingTable(s1),true);
    assert.equal(r.hasNativeMtp(s1),true);
    const args=r.buildServerArgs(path.join(tmp,'models',s1));
    assert.equal(args[args.indexOf('--lazy-mode')+1],'on');
    assert.equal(args[args.indexOf('--load-mode')+1],'none');
    assert.equal(args[args.indexOf('-ot')+1],'(per_layer_token_embd|ple_ngram_embd)=CPU');
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('control-vector 按模型独立记忆、自动挂载并正确生成 --control-vector / --control-vector-scaled 参数',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'proficiency-cvec-'));
  try{
    fs.mkdirSync(path.join(tmp,'models'),{recursive:true});
    fs.mkdirSync(path.join(tmp,'control_vectors'),{recursive:true});
    const mQ4='Qwen4-35B-A3B-Unbound.gguf';
    const mG4='Gemma4-26B-A4B-QAT.gguf';
    fs.writeFileSync(path.join(tmp,'models',mQ4),'GGUF');
    fs.writeFileSync(path.join(tmp,'models',mG4),'GGUF');
    const cvQ4='qwen4-35b-a3b-cvec-nht.gguf';
    const cvGen='generic-style-cvec.gguf';
    fs.writeFileSync(path.join(tmp,'control_vectors',cvQ4),'GGUF');
    fs.writeFileSync(path.join(tmp,'control_vectors',cvGen),'GGUF');
    const r=new Runtime(tmp);
    r.save({model:mQ4,controlVector:cvQ4,controlVectorEnabled:true,controlVectorScale:1.25});
    assert.equal(r.config.controlVector,cvQ4);
    assert.equal(r.config.controlVectorEnabled,true);
    assert.equal(r.config.controlVectorScale,1.25);
    const argsScaled=r.buildServerArgs(path.join(tmp,'models',mQ4),'','',path.join(tmp,'control_vectors',cvQ4));
    const idx=argsScaled.indexOf('--control-vector-scaled');
    assert.ok(idx>=0);
    assert.equal(argsScaled[idx+1],path.join(tmp,'control_vectors',cvQ4));
    assert.equal(argsScaled[idx+2],'1.25');

    // Switch to Gemma4 -> Qwen4 vector must not carry over; incompatible mount must throw
    r.save({model:mG4});
    assert.equal(r.config.controlVector,'');
    assert.equal(r.config.controlVectorEnabled,false);
    assert.throws(()=>r.save({model:mG4,controlVector:cvQ4,controlVectorEnabled:true}),/不匹配/);

    // Switch back to Qwen4 -> remembers vector, scale, and enabled state automatically
    r.save({model:mQ4});
    assert.equal(r.config.controlVector,cvQ4);
    assert.equal(r.config.controlVectorEnabled,true);
    assert.equal(r.config.controlVectorScale,1.25);

    // Disable toggle keeps file binding remembered but omits CLI flag
    r.save({controlVectorEnabled:false});
    assert.equal(r.config.controlVector,cvQ4);
    assert.equal(r.config.controlVectorEnabled,false);
    const argsOff=r.buildServerArgs(path.join(tmp,'models',mQ4),'','',path.join(tmp,'control_vectors',cvQ4));
    assert.ok(!argsOff.includes('--control-vector')&&!argsOff.includes('--control-vector-scaled'));

    // Scale 1.0 uses --control-vector
    r.save({controlVectorEnabled:true,controlVectorScale:1.0});
    const argsUnit=r.buildServerArgs(path.join(tmp,'models',mQ4),'','',path.join(tmp,'control_vectors',cvQ4));
    assert.ok(argsUnit.includes('--control-vector'));
    assert.ok(!argsUnit.includes('--control-vector-scaled'));
  }finally{
    fs.rmSync(tmp,{recursive:true,force:true});
  }
});
