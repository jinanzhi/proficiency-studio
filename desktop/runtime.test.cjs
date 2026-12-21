const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Runtime}=require('./runtime.cjs');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('Qwen4 saver skips the draft only above 64K, preserving the per-model preference',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'memory-draft-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const r=new Runtime(root),model='Huihui-Qwen4-35B-A3B-UD.gguf',dir=path.join(root,'models');
  fs.mkdirSync(path.join(dir,'drafters'),{recursive:true});
  fs.writeFileSync(path.join(dir,model),'GGUF');
  fs.writeFileSync(path.join(dir,'drafters','mtp-Qwen4-35B-A3B.gguf'),'GGUF');
  r.save({model,context:65536,mtpEnabled:true});
  assert.ok(r.buildServerArgs(model).includes('--model-draft'));
  r.save({context:131072});
  const args=r.buildServerArgs(model);
  assert.ok(!args.includes('--model-draft')&&!args.includes('--spec-type'));
  assert.equal(r.config.mtpModels[model],true);
  r.save({memorySaver:false});
  assert.ok(r.buildServerArgs(model).includes('--model-draft'));
  r.save({memorySaver:true,context:32768});
  assert.ok(r.buildServerArgs(model).includes('--model-draft'));
});
test('memory saver limits launch buffers without overwriting user preferences',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'mem-saver-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const r=new Runtime(root);
  r.save({ubatchSize:1024,context:65536});
  const read=(args,flag)=>args.includes(flag)?args[args.indexOf(flag)+1]:undefined;
  const args=r.buildServerArgs('Qwen4-35B-A3B.gguf');
  assert.equal(read(args,'-ub'),'256');
  assert.equal(read(args,'-c'),'65536');
  assert.equal(read(args,'--cache-type-k'),'q4_0');
  assert.equal(read(args,'--cache-ram'),'0');
  assert.equal(read(args,'--ctx-checkpoints'),'4');
  assert.equal(read(args,'--sleep-idle-seconds'),'900');
  assert.equal(r.config.ubatchSize,1024);
  r.save({memorySaver:false,idleMinutes:0});
  const restored=new Runtime(root).buildServerArgs('Qwen4-35B-A3B.gguf');
  assert.equal(read(restored,'-ub'),'1024');
  for(const flag of ['--cache-ram','--ctx-checkpoints','--sleep-idle-seconds'])assert.ok(!restored.includes(flag));
  assert.throws(()=>r.save({idleMinutes:-1}));
  r.save({memorySaver:true,idleMinutes:5,ubatchSize:128});
  assert.equal(read(r.buildServerArgs('Gemma4.gguf'),'-ub'),'128');
  assert.equal(read(r.buildServerArgs('Gemma4.gguf'),'--sleep-idle-seconds'),'300');
});
test('status polling leaves sleeping engines asleep, explicit use wakes without restart',async t=>{
  const old=global.fetch,root=fs.mkdtempSync(path.join(os.tmpdir(),'mem-sleep-'));
  t.after(()=>{global.fetch=old;fs.rmSync(root,{recursive:true,force:true});});
  const r=new Runtime(root),calls=[],child={};
  r.child=child;r.nextSleepCheck=0;
  global.fetch=async url=>{calls.push(new URL(url).pathname);return Response.json({is_sleeping:true});};
  assert.equal((await r.status()).sleeping,true);
  assert.equal((await r.status()).sleeping,true);
  assert.deepEqual(calls,['/health','/props','/health']);
  await r.ensureReady();
  assert.equal(calls.at(-1),'/lora-adapters');
  assert.equal(r.child,child);
  assert.equal((await r.status()).sleeping,false);
});
test('Dark Craving v3 uses its matching projector and Gemma 4 26B draft only',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dark-vision-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const r=new Runtime(root),dir=path.join(root,'models');
  fs.mkdirSync(path.join(dir,'drafters'),{recursive:true});
  const model='Dark-Craving-26B-A4B-v3.0.i1-Q4_K_M_hb16.gguf';
  const mm='mmproj-Dark-Craving-26b-v3.0-BF16.gguf';
  const draft=path.join(dir,'drafters','mtp-gemma-4-26B-A4B-it-Q8_0.gguf');
  for(const f of [path.join(dir,model),path.join(dir,mm),draft])fs.writeFileSync(f,'GGUF');
  assert.equal(r.resolveVisionProjector(model),mm);
  assert.equal(r.resolveVisionProjector('Gemma4-26B-A4B.gguf'),'');
  assert.equal(r.resolveVisionProjector(model.replace('v3.0','v2.0')),'');
  assert.equal(r.findDrafter(model),draft);
  assert.deepEqual(r.models().map(m=>m.name),[model]);
});
test('STEM is automatic only for compatible Qwen4 models and remembers individual opt-outs',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'stem-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const r=new Runtime(root),file='qwen4_stem_rft_v4.gguf',other='manual.gguf';
  const first='Huihui-Qwen4-35B-A3B-UD.gguf',second='Qwen4-35B-A3B-GSQ.gguf';
  fs.mkdirSync(path.join(root,'models'));
  for(const model of [first,second,'Gemma4.gguf','Qwen3.6-35B-A3B.gguf','Qwen4-9B.gguf']){
    fs.writeFileSync(path.join(root,'models',model),'GGUF');
  }
  assert.equal(r.stemSettings(first),null);
  for(const f of [file,other])fs.writeFileSync(path.join(root,'loras',f),'GGUF');
  assert.deepEqual(Object.keys(r.scanInventory().stemMap).sort(),[first,second]);
  assert.equal(r.stemSettings(first).scale,0.5);
  assert.deepEqual(r.loras().map(l=>l.name),[other]);
  r.saveStem(first,{enabled:false,scale:0.4});
  assert.equal(new Runtime(root).stemSettings(first).enabled,false);
  assert.ok(!r.buildServerArgs(first).includes('--lora-scaled'));
  assert.ok(r.buildServerArgs(second).includes('--lora-scaled'));
  r.save({model:first,stem:{enabled:true,scale:0.7},lora:other,loraScale:0.6});
  const args=await r.launchArgs('mock',r.buildServerArgs(first,'',path.join(root,'loras',other)),
    (bin,args,options,cb)=>cb(null,'--lora-scaled FNAME:SCALE',''));
  assert.deepEqual(args.filter(x=>x.includes('.gguf:')).map(x=>path.basename(x)),[file+':0.7',other+':0.6']);
  assert.throws(()=>r.saveStem(first,{enabled:true,scale:NaN}));
});
test('STEM image/text POST preserves other adapter scales and ignores unowned engines',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'stem-switch-'));
  const old=global.fetch;
  t.after(()=>{global.fetch=old;fs.rmSync(root,{recursive:true,force:true});});
  const r=new Runtime(root),posts=[];
  global.fetch=async(url,opts)=>{
    assert.equal(url,'http://127.0.0.1:4444/lora-adapters');
    if(!opts.method)return Response.json([{id:0,path:'other.gguf',scale:0.8},{id:1,path:'loras/qwen4_stem_rft_v4.gguf',scale:0}]);
    posts.push(JSON.parse(opts.body));return Response.json({success:true});
  };
  const child={};r.activeStem={child,port:4444,scale:0.5};
  await r.prepareStemTurn(false);
  assert.equal(posts.length,0);
  r.child=child;
  for(const image of [false,true,false])await r.prepareStemTurn(image);
  assert.deepEqual(posts.map(a=>a[0].scale),[0.5,0,0.5]);
  Object.assign(r.activeStem,{multiple:true,scale:0.7});
  await r.prepareStemTurn(true);await r.prepareStemTurn(false);
  assert.deepEqual(posts.slice(-2),[0,0.7].map(scale=>[{id:0,scale:0.8},{id:1,scale}]));
  global.fetch=async()=>new Response('',{status:503});
  await assert.rejects(r.prepareStemTurn(false),/503/);
});
test('Inkling prefers the mainline BF16 draft only after the download completes',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'inkling-draft-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const r=new Runtime(root),dir=path.join(root,'models','drafters');
  fs.mkdirSync(dir,{recursive:true});
  const model='Inkling-2-Mini-Unbound-Q4.gguf';
  const q8=path.join(dir,'dspark-Inkling-2-Mini-Q8_0.gguf');
  const bf=path.join(dir,'dspark-Inkling-2-Mini-BF16-mainline.gguf');
  fs.writeFileSync(q8,'GGUF');
  fs.writeFileSync(bf+'.part','GGUF');
  assert.equal(r.findDrafter(model),q8);
  fs.renameSync(bf+'.part',bf);
  assert.equal(r.mtpCapability(model).drafterPath,bf);
  const local=path.join(dir,'dspark-Inkling-2-Mini-Q8_0-mainline.gguf');
  fs.writeFileSync(local,'GGUF');
  assert.equal(r.findDrafter(model),bf);
  fs.truncateSync(local,404128352);
  r.config.memorySaver=true;
  assert.equal(r.mtpCapability(model).drafterPath,local);
  r.config.memorySaver=false;
  assert.equal(r.findDrafter(model),bf);
  fs.unlinkSync(bf);
  assert.equal(r.findDrafter(model),local);
  assert.equal(r.mtpCapability(model).specType,'draft-dspark');
});
test('automatic CPU vision matches model version and size, ignores old switches and missing files',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vision-auto-'));
  try{
    const r=new Runtime(root),dir=path.join(root,'models');
    fs.mkdirSync(dir);
    const model='Huihui-Qwen4-35B-A3B-UD-IQ3_S-00001-of-00002.gguf';
    const proj='mmproj-Qwen4-35B-A3B-Heretic-BF16.gguf';
    const old='mmproj-Qwen3.6-35B-A3B-f16.gguf';
    const mini='mmproj-Inkling-2-Mini-Q8_0.gguf';
    for(const file of [model,proj,old,mini])fs.writeFileSync(path.join(dir,file),'GGUF');
    r.save({model,visionEnabled:false,mmproj:'missing.gguf',visionProjectors:{[model]:old}});
    assert.equal(r.scanInventory().config.visionProjectors[model],proj);
    assert.equal(r.resolveVisionProjector('Inkling-2-Mini-Unbound-Q4.gguf'),mini);
    assert.equal(r.resolveVisionProjector('Qwen3.6-35B-A3B-APEX.gguf'),old);
    for(const other of ['Qwen4-9B.gguf','Qwen3.5-35B-A3B.gguf','Gemma4-35B-A3B.gguf','Qwen4-35B-A4B.gguf']){
      assert.equal(r.resolveVisionProjector(other),'');
    }
    assert.ok(!r.buildServerArgs(model).includes('--mmproj'));
    r.save({model,vision:true});
    const args=r.buildServerArgs(model);
    assert.equal(args[args.indexOf('--mmproj')+1],path.join(dir,proj));
    assert.ok(args.includes('--no-mmproj-offload'));
    fs.unlinkSync(path.join(dir,proj));
    assert.ok(!r.buildServerArgs(model).some(v=>v.includes('mmproj')));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('Qwen4 full vocabulary draft is preferred while other families keep their own draft',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'draft-auto-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const r=new Runtime(root),dir=path.join(root,'models','drafters');
  fs.mkdirSync(dir,{recursive:true});
  const fresh='mtp-Qwen4-35B-A3B-Q4_K-full-vocab-Q4_0-tables.gguf';
  const gemma='mtp-gemma-4-12b-it.gguf';
  for(const file of [fresh,gemma,'mtp-Qwen4-35B-A3B-Heretic-Q4_K_M.gguf'])fs.writeFileSync(path.join(dir,file),'GGUF');
  assert.equal(r.findDrafter('Qwen4-35B-A3B-Unbound.gguf'),path.join(dir,fresh));
  assert.equal(r.findDrafter('gemma-4-12b.gguf'),path.join(dir,gemma));
});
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

test('production soft-accept env and Qwen3.6 default MTP=1 are injected automatically',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-prod-env-'));
  try{
    fs.mkdirSync(path.join(tmp,'models'),{recursive:true});
    const qwenModel='Huihui-Qwen3.6-35B-A3B.gguf';
    fs.writeFileSync(path.join(tmp,'models',qwenModel),'GGUF...mtp.layers.0.weight');
    const r=new Runtime(tmp);
    const saved=r.save({model:qwenModel});
    assert.equal(saved.mtpEnabled,true);
    assert.equal(saved.mtpDraftMax,1);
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
    assert.equal(rt.mtpCapability('Gemma4-26B-A4B-QAT.gguf').defaultDraftMax, 1);
    assert.equal(rt.mtpCapability('gemma-4-12b-heretic-Q4_K_M.gguf').defaultDraftMax, 1);
    assert.equal(rt.resolveServerBinary('Inkling-2-Mini-Uncensored-Q3_K_M.gguf'), inkBin);

    rt.save({ model: 'Gemma4-26B-A4B-QAT.gguf', mtpDraftMax: 3 });
    rt.save({ model: 'gemma-4-12b-heretic-Q4_K_M.gguf' });
    assert.equal(rt.config.mtpDraftMax, 1);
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
test('background warmup exercises speculative decoding and yields to the first real message',async t=>{
  const old=global.fetch,root=fs.mkdtempSync(path.join(os.tmpdir(),'warmup-'));
  t.after(()=>{global.fetch=old;fs.rmSync(root,{recursive:true,force:true});});
  const r=new Runtime(root),child=r.child={},requests=[];
  r.health=async()=>({online:true,owned:true});
  global.fetch=async(url,options)=>{
    if(url.endsWith('/health'))return Response.json({});
    requests.push(JSON.parse(options.body));
    if(requests.length===1)return new Promise((resolve,reject)=>{
      options.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});
    });
    return Response.json({});
  };
  const first=r.scheduleBackgroundWarmup(child,true);
  await pause(0);
  assert.equal(requests[0].max_tokens,6);
  const controller=r.warmup;
  await r.ensureReady();
  assert.ok(controller.signal.aborted);
  await first;
  assert.equal(r.warmup,null);
  const second=r.scheduleBackgroundWarmup(child,true);
  await r.ensureReady();
  await second;
  assert.equal(requests.length,1);
  await r.scheduleBackgroundWarmup(child,false);
  assert.equal(requests[1].max_tokens,1);
});
test('Arc selects compatible tensor kernels on Windows and has a complete fallback',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'arc-profile-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const rt=new Runtime(root);
  rt.buildServerEnv=()=>({});
  rt.resolveServerBinary=()=>path.join(root,'apps','llama','llama-server.exe');
  const dir=path.join(root,'apps','llama_arc_qwen4');
  fs.mkdirSync(dir,{recursive:true});
  const model=path.join(root,'models','future-rename.gguf');
  fs.mkdirSync(path.dirname(model),{recursive:true});
  fs.writeFileSync(model,arcFixture(21));
  const args=['-m',model,'--model-draft','mtp-Qwen4-35B-A3B-Q4_K-full-vocab-Q4_0-tables.gguf','--spec-type','draft-mtp','--spec-draft-n-max','1','-c','32768','--cache-type-k','q8_0','--cache-type-v','q8_0','--flash-attn','on','-ngl','99'];
  const checkFallback=a=>{
    const r=rt.selectLaunch(a,22*1024**3);
    assert.equal(r.bin,rt.resolveServerBinary());
    assert.equal(r.accelerated,false);
    assert.equal(r.env.PS_MTP_SHORT,undefined);
  };
  for(const file of ['llama-server.exe','llama-server-impl.dll','ggml.dll','ggml-base.dll','ggml-cpu.dll','ggml-vulkan.dll','llama-common.dll','llama.dll','mtmd.dll']){
    checkFallback(args);fs.writeFileSync(path.join(dir,file),'test');
  }
  assert.equal(rt.selectLaunch(args,22*1024**3-1).accelerated,process.platform==='win32');
  const route=rt.selectLaunch(args,22*1024**3);
  assert.equal(route.accelerated,process.platform==='win32');
  if(route.accelerated){
    assert.equal(route.bin,path.join(dir,'llama-server.exe'));
    assert.equal(route.env.GGML_VK_MAX_NODES_PER_SUBMIT,'256');
    rt.buildServerEnv=()=>({GGML_VK_MAX_NODES_PER_SUBMIT:'100'});
    assert.equal(rt.selectLaunch(args).env.GGML_VK_MAX_NODES_PER_SUBMIT,'100');
    rt.buildServerEnv=()=>({});
    for(const key of ['PS_ARC_EXPERT','PS_IQ3_DOT'])assert.equal(route.env[key],'1');
    assert.equal(route.env.PS_MTP_SHORT,undefined);
    const flags=t.mock.method(require('./arc-profile.cjs'),'flagsFor',(_files,draft)=>
      draft?{PS_MTP_SHORT:'1'}:{PS_ARC_EXPERT:'1'});
    for(const depth of ['1','2','3','8']){
      const testArgs=args.slice();
      testArgs[testArgs.indexOf('--spec-draft-n-max')+1]=depth;
      const selected=rt.selectLaunch(testArgs);
      assert.equal(selected.env.PS_MTP_SHORT,['1','2'].includes(depth)?'1':undefined);
    }
    flags.mock.restore();
  }
  for(const [flag,value] of Object.entries({'-m':'Qwen4-35B-A3B-GSQ.gguf','-c':'65536','--model-draft':'other.gguf','--spec-type':'draft-dspark','--spec-draft-n-max':'2','--flash-attn':'off','--cache-type-v':'q4_0','-ngl':'0'})){
    const other=args.slice();other[other.indexOf(flag)+1]=value;
    if(['-m','--spec-type','-ngl'].includes(flag))checkFallback(other);
    else assert.equal(rt.selectLaunch(other).accelerated,route.accelerated);
  }
  checkFallback(args.slice(0,2));
  rt.config.controlVectorEnabled=true;assert.equal(rt.selectLaunch(args).accelerated,route.accelerated);rt.config.controlVectorEnabled=false;
  rt.config.lora='manual.gguf';assert.equal(rt.selectLaunch(args).accelerated,route.accelerated);rt.config.lora='';
  rt.buildServerEnv=()=>({PS_MTP_SHORT:'1',PS_ARC_OUTPUT:'1'});
  assert.equal(rt.selectLaunch(args).env.PS_MTP_SHORT,undefined);
  rt.buildServerEnv=()=>({PS_DISABLE_ARC:'1'});checkFallback(args);
  rt.buildServerEnv=()=>({LLAMA_BIN:'custom'});checkFallback(args);
});

function arcFixture(type){
  const u=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
  const count=n=>Buffer.concat([u(n),u(0)]);
  const str=s=>Buffer.concat([count(s.length),Buffer.from(s)]);
  return Buffer.concat([Buffer.from('GGUF'),u(3),count(1),count(1),str('general.architecture'),u(8),str('newmoe'),
    str('blk.3.ffn_down_exps.weight'),u(3),count(512),count(2048),count(256),u(type),count(0),Buffer.alloc(64)]);
}
test('Arc GGUF directory rejects broken headers and refreshes changed quantization',t=>{
  const arc=require('./arc-profile.cjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'arc-read-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'any.gguf');
  fs.writeFileSync(file,arcFixture(23));
  assert.deepEqual(arc.flagsFor([file]),{PS_ARC_EXPERT:'1'});
  assert.deepEqual(arc.flagsFor([file,file+'missing']),{});
  fs.writeFileSync(file,Buffer.concat([arcFixture(2),Buffer.alloc(10)]));
  assert.deepEqual(arc.flagsFor([file]),{});
  fs.writeFileSync(file,arcFixture(21).subarray(0,35));
  assert.deepEqual(arc.flagsFor([file]),{});
});
test('Arc reads experts on later shards and requires a verified MTP vocabulary',()=>{
  const arc=require('./arc-profile.cjs');
  const meta={'general.architecture':'qwen4exp','qwen4exp.embedding_length':2048,'qwen4exp.block_count':41,'qwen4exp.expert_count':256,'qwen4exp.nextn_predict_layers':1};
  const tokens='b7f4906b5bf6a845baf3f41fdcdcd70f0f2f234eb702aabb830ce1536604e5d6';
  const parts=[{meta:{...meta,'split.count':2,'split.no':0},tokens,output:14,experts:new Set()},
    {meta:{'split.count':2,'split.no':1},experts:new Set([21])},{meta,tokens,output:2,nextn:true}];
  const select=(files=[0,1],draft=2)=>arc.flagsFor(files,draft,i=>parts[i]);
  const expert={PS_IQ3_DOT:'1',PS_ARC_EXPERT:'1'};
  assert.deepEqual(select(),{...expert,PS_ARC_OUTPUT:'1',PS_MTP_SHORT:'1'});
  assert.deepEqual(select([0]),{});
  assert.deepEqual(select([0,1],null),expert);
  parts[2].tokens='other';
  assert.deepEqual(select(),expert);
  parts[2].tokens=tokens;parts[2].output=14;
  assert.deepEqual(select(),expert);
  parts[1].experts.clear();parts[2].output=2;
  assert.deepEqual(select(),{PS_ARC_OUTPUT:'1',PS_MTP_SHORT:'1'});
});

test('Arc hashes the complete GGUF vocabulary across reader windows',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'arc-tokens-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'tokens.gguf'),fixture=arcFixture(21);
  const name=Buffer.from('tokenizer.ggml.tokens');
  const array=Buffer.alloc(8+name.length+16);
  array.writeBigUInt64LE(BigInt(name.length));
  name.copy(array,8);
  array.writeUInt32LE(9,8+name.length);
  array.writeUInt32LE(8,12+name.length);
  array.writeBigUInt64LE(248320n,16+name.length);
  const raw=Buffer.alloc(248320*9);
  for(let i=0;i<248320;i++){raw[i*9]=1;raw[i*9+8]=i%251;}
  fixture.writeUInt32LE(2,16);
  fs.writeFileSync(file,Buffer.concat([fixture.subarray(0,24),array,raw,fixture.subarray(24)]));
  const info=require('./arc-profile.cjs').inspect(file);
  assert.equal(info.tokens,require('node:crypto').createHash('sha256').update(raw).digest('hex'));
  assert.equal(info.experts.has(21),true);
});

test('vision opt-out is per model, persists, keeps availability and does not disable STEM',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vision-choice-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const rt=new Runtime(root),dir=path.join(root,'models');
  const first='Huihui-Qwen4-35B-A3B-UD.gguf',second='Qwen4-35B-A3B-GSQ.gguf';
  const proj='mmproj-Qwen4-35B-A3B-Heretic-BF16.gguf';
  fs.mkdirSync(dir);
  for(const file of [first,second,proj])fs.writeFileSync(path.join(dir,file),'GGUF');
  fs.writeFileSync(path.join(root,'loras','qwen4_stem_rft_v4.gguf'),'GGUF');
  assert.equal(rt.resolveVisionProjector(first),proj);
  assert.equal(rt.enabledVisionProjector(first),'');
  assert.ok(!rt.buildServerArgs(first,proj).includes('--mmproj'));
  rt.save({model:first,vision:true});
  assert.equal(new Runtime(root).enabledVisionProjector(),proj);
  assert.equal(rt.enabledVisionProjector(second),'');
  rt.save({model:first,vision:false});
  const fresh=new Runtime(root),inventory=fresh.scanInventory();
  assert.equal(inventory.visionMatches[first],proj);
  assert.equal(inventory.config.visionProjectors[first],undefined);
  assert.equal(inventory.config.visionEnabled,false);
  assert.equal(fresh.resolveVisionProjector(),'');
  assert.equal(fresh.resolveVisionProjector(second),proj);
  for(const args of [fresh.buildServerArgs(first),fresh.buildServerArgs(first,proj)]){
    assert.ok(!args.includes('--mmproj')&&!args.includes('--no-mmproj-offload'));
    assert.ok(args.includes('--lora-scaled'));
  }
  fresh.save({model:second});fresh.save({model:first});
  assert.equal(fresh.resolveVisionProjector(),'');
  assert.throws(()=>fresh.save({vision:'false'}),/Invalid vision/);
  fresh.save({vision:true});
  assert.equal(new Runtime(root).resolveVisionProjector(),proj);
  assert.ok(fresh.buildServerArgs(first).includes('--no-mmproj-offload'));
});

test('vision modes preserve manual choices and require a compatible engine for implicit auto',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vision-map-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const rt=new Runtime(root),model='Qwen4-35B-A3B-test.gguf',proj='mmproj-Qwen4-35B-A3B-test.gguf';
  const dir=path.join(root,'models'),bin=path.join(root,'apps','llama');
  fs.mkdirSync(dir);fs.mkdirSync(bin,{recursive:true});
  for(const name of [model,proj])fs.writeFileSync(path.join(dir,name),'GGUF');
  rt.save({model});
  assert.equal(rt.visionMode(),'off');
  fs.writeFileSync(path.join(bin,'mtmd.dll'),'PS_VISION_MMAP mapped');
  rt.mtpCapability=()=>({mode:'drafter'});
  assert.equal(rt.visionMode(),'auto');
  assert.equal(rt.enabledVisionProjector(),proj);
  rt.mtpCapability=()=>({mode:'native'});
  assert.equal(rt.visionMode(),'auto');
  rt.save({vision:'auto'});
  assert.equal(new Runtime(root).visionMode(),'auto');
  assert.ok(rt.buildServerArgs(model).includes('--mmproj'));
  assert.equal(rt.scanInventory().visionModes[model],'auto');
  rt.save({vision:false});
  assert.equal(rt.visionMode(),'off');
  assert.ok(!rt.buildServerArgs(model).includes('--mmproj'));
  rt.save({vision:true});
  assert.equal(rt.visionMode(),'on');
});

test('vision tool can only retrieve this session images and honors vision state',async t=>{
  const {executeTool}=require('./tools.cjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vision-read-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'sample.png');
  await require('sharp')({create:{width:3,height:3,channels:3,background:'blue'}}).png().toFile(file);
  const ctx={root,visionActive:true,builtinTools:{view_image:true},sessionAttachmentIds:['img'],attachments:{store:{db:{prepare:()=>({get:id=>({id,mime:'image/png',name:'sample.png',file})})}}}};
  const listed=await executeTool('list_attachments',{},ctx);
  assert.equal(listed.attachments[0].attachment_id,'img');
  const r=await executeTool('view_image',{attachment_id:'img'},ctx);
  const dir=path.join(root,'data','tool_outputs','sessions','test');
  fs.mkdirSync(dir,{recursive:true});
  fs.copyFileSync(file,path.join(dir,'preview.png'));
  const scope={...ctx,sessionId:'test'};
  assert.equal((await executeTool('view_image',{path:'preview.png'},scope))._visionPreviewDataUrl,r._visionPreviewDataUrl);
  await assert.rejects(executeTool('view_image',{path:file},scope),/Outside session/);
  const named=await executeTool('view_image',{attachment_id:'sample.png'},ctx);
  assert.equal(named._visionPreviewDataUrl,r._visionPreviewDataUrl);
  await assert.rejects(executeTool('view_image',{attachment_id:'sample.png'},{...ctx,sessionAttachmentIds:['img','img2']}),/Multiple images/);
  assert.match(r._visionPreviewDataUrl,/^data:image\/png;base64,/);
  await assert.rejects(executeTool('view_image',{attachment_id:'other'},ctx),/No matching/);
  await assert.rejects(executeTool('view_image',{},{...ctx,visionActive:false}),/unavailable/);
});

test('hot switch uses reported IDs and restores scales on failed readback',async t=>{
  const r=Object.create(Runtime.prototype),child={};
  Object.assign(r,{root:'root',child,config:{model:'m',lora:'',loraScale:1},
    ensureReady:async()=>{},stemSettings:()=>({enabled:true,scale:.5}),activeStem:{scale:.5},
    save(v,preview){assert.ok(preview);return {...this.config,...v};},
    persistConfig(v){this.config=v;},stop(){assert.fail('unexpected reload');}});
  r.loadedBase={child,settings:{...r.config},port:12345,source:path.join('root','models','m'),
    registered:['style.gguf','qwen4_stem_rft_v4.gguf'],visionPreference:'auto'};
  let rows=[{id:12,path:'qwen4_stem_rft_v4.gguf',scale:0},{id:5,path:'style.gguf',scale:0}],fail=false;
  t.mock.method(global,'fetch',async(url,opt)=>{
    if(opt.body){
      const values=JSON.parse(opt.body);
      for(const row of rows)row.scale=values.find(v=>v.id===row.id).scale;
      if(fail){rows[1].scale=.9;fail=false;}
    }
    return {ok:true,json:async()=>structuredClone(rows)};
  });
  assert.ok((await r.apply({lora:'style.gguf',loraScale:.4})).hot);
  assert.deepEqual(rows.map(v=>v.scale),[.5,.4]);
  const calls=global.fetch.mock.callCount();
  assert.ok((await r.apply({lora:'style.gguf',loraScale:.4})).unchanged);
  assert.equal(global.fetch.mock.callCount(),calls);
  fail=true;
  await assert.rejects(r.apply({lora:''}),/校验失败/);
  assert.equal(r.config.lora,'style.gguf');
  assert.deepEqual(rows.map(v=>v.scale),[.5,.4]);
  await r.apply({lora:''});
  assert.deepEqual(rows.map(v=>v.scale),[.5,0]);
});
