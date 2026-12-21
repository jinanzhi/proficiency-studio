const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {PassThrough}=require('node:stream'),{EventEmitter}=require('node:events');
const w=require('./vector-workshop.cjs'),{Runtime}=require('./runtime.cjs');
function fixture(t,extra=[],layerCount=1){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vector-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'models'));
  const rt=new Runtime(root);
  const model='test.gguf',other='other.gguf';
  const paths=[model,other,...extra].map(n=>path.join(root,'models',n));
  paths.forEach(p=>fs.writeFileSync(p,'fixture'));
  const main={meta:{'general.architecture':'demo','demo.embedding_length':4,'demo.block_count':4}};
  const vector={meta:{'general.architecture':'controlvector','controlvector.model_hint':'demo'},
    directions:Array.from({length:layerCount},(_,i)=>({key:'direction.'+(i+1),dims:[4],offset:i*16,type:0})),dataStart:0};
  // Isolate the metadata reader without producing model or control-vector files.
  const arc=require('./arc-profile.cjs');
  const original=arc.inspect;
  arc.inspect=p=>paths.includes(p)?main:vector;
  const id=require.resolve('./vector-workshop.cjs');
  delete require.cache[id];
  const lab=require(id);
  arc.inspect=original;
  t.after(()=>delete require.cache[id]);
  const source=path.join(root,'fixture.bin');
  fs.writeFileSync(source,Buffer.from(new Float32Array([7,0,0,0]).buffer));
  rt.config.model=model;
  return {rt,lab,model,other,source,vector,root};
}
test('workshop keeps mixes per model and serializes signed multi-vector args',async t=>{
  const {rt,lab,model,other,source}=fixture(t),p=lab.profile(rt,model);
  for(const name of ['A','B','C'])lab.publish(p,name,source);
  assert.equal(lab.list(rt,other).rows.length,0);
  const rows=lab.list(rt,model).rows.map((x,i)=>({...x,enabled:true,scale:[0.45,-0.6,0][i]}));
  rt.config.controlVectorEnabled=true;
  lab.save(rt,{model,rows});
  assert.equal(rt.config.controlVectorEnabled,false);
  const reloaded=new Runtime(rt.root);
  const input=reloaded.buildServerArgs(p.source,'');
  assert.equal(input.filter(x=>x==='--control-vector-scaled').length,2);
  const cli=await reloaded.launchArgs('mock',input,(_,a,b,cb)=>cb(null,'--control-vector-scaled FNAME:SCALE,...',''));
  assert.ok(cli.some(x=>x.endsWith('A.gguf:0.45')));
  assert.ok(cli.some(x=>x.endsWith('B.gguf:-0.6')));
  assert.deepEqual(lab.mixArgs(reloaded,other),[]);
  reloaded.config.controlVectorEnabled=true;
  assert.deepEqual(lab.mixArgs(reloaded,model),[]);
});
test('workshop rejects misnamed, mismatched, duplicate and corrupt imports',t=>{
  const {rt,lab,model,source,vector}=fixture(t),p=lab.profile(rt,model);
  assert.throws(()=>lab.publish(p,'../escape',source));
  lab.publish(p,'A',source);
  assert.throws(()=>lab.publish(p,'A',source));
  const item={enabled:true,scale:1,name:'A'};
  for(const rows of [[item,item],[{...item,scale:3}],[{...item,scale:NaN}]]){
    assert.throws(()=>lab.save(rt,{model,rows}));
  }
  vector.directions[0].dims=[8];assert.throws(()=>lab.publish(p,'B',source));
  vector.directions[0].dims=[4];vector.meta['controlvector.model_hint']='wrong';
  assert.throws(()=>lab.publish(p,'B',source));
});
test('forge checks pairing and cleans cancelled or failed simulations',t=>{
  const {rt,lab,model,root}=fixture(t);
  const positive=path.join(root,'a.txt'),negative=path.join(root,'b.txt');
  fs.writeFileSync(positive,'1\n2');fs.writeFileSync(negative,'3');
  assert.throws(()=>w.pairs(positive,negative));
  fs.writeFileSync(negative,'3\n4');
  assert.deepEqual(w.pairs(positive,negative),['1','3','2','4']);
  let child,dir;
  const job=new lab.Forge(rt,(bin,args,opt)=>{
    dir=opt.cwd;child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();
    child.kill=()=>child.emit('close',null);return child;
  });
  const req={model,name:'test',positive,negative};
  rt.child={};assert.throws(()=>job.start(req));rt.child=null;
  job.start(req);assert.throws(()=>job.start(req));
  child.stdout.write('PA');child.stdout.write('IR 1\r\n');
  assert.equal(job.status().done,1);
  job.cancel();assert.equal(job.status().phase,'cancelled');assert.ok(!fs.existsSync(dir));
  job.start(req);child.emit('close',7);
  assert.equal(job.status().phase,'failed');assert.ok(!fs.existsSync(dir));
  assert.deepEqual(lab.list(rt,model).rows,[]);
});

const variants=['Huihui-Qwen4-35B-A3B-UD-IQ3_S-00001-of-00002.gguf',
  'Huihui-Qwen4-35B-A3B-Q4_K_M.gguf','Qwen4-35B-A3B-GSQ-RCO-IQ3_S.gguf'];
test('readable paths strip quantization, not fine-tune, author or version',()=>{
  const folder=name=>w.libraryParts(name,{'general.architecture':'qwen4exp'}).join('/');
  assert.equal(folder(variants[0]),'Qwen4-35B-A3B/Huihui');
  assert.equal(folder(variants[0]),folder(variants[1]));
  assert.equal(folder(variants[2]),'Qwen4-35B-A3B/GSQ-RCO');
  for(const quant of ['Q6_K','BF16','Q8_0','UD-Q4_K_XL','IQ4_XS','i1-Q4_K_M_hb16']){
    assert.equal(folder('Qwen4-35B-A3B-GSQ-RCO-'+quant+'.gguf'),folder(variants[2]));
  }
  assert.notEqual(folder('Qwen4-35B-A3B-V2-Q4_K_M.gguf'),folder('Qwen4-35B-A3B-V3-Q4_K_M.gguf'));
  assert.notEqual(folder('Qwen4-35B-A3B-QAT-Q4_K_M.gguf'),folder('Qwen4-35B-A3B-Q4_K_M.gguf'));
  assert.notEqual(folder('Qwen4-35B-A3B-V2-Q4_K_M.gguf'),folder('Qwen4-12B-V2-Q4_K_M.gguf'));
  assert.deepEqual(w.libraryParts('Dark-Craving-26B-A4B-v3.0.i1-Q4_K_M_hb16.gguf',{'general.architecture':'gemma4'}),['Gemma4-26B-A4B','Dark-Craving-v3.0']);
});
test('one physical vector shared, separate strengths, no cross-tune activation',t=>{
  const {rt,lab,source}=fixture(t,variants);
  const [a,b,c]=variants;
  lab.publish(lab.profile(rt,a),'Tone',source);
  assert.throws(()=>lab.publish(lab.profile(rt,b),'Tone',source));
  lab.save(rt,{model:a,rows:[{name:'Tone',enabled:true,scale:0.2}]});
  assert.equal(lab.list(rt,b).rows[0].enabled,false);
  lab.save(rt,{model:b,rows:[{name:'Tone',enabled:true,scale:-0.7}]});
  assert.equal(lab.mixArgs(rt,a)[1],lab.mixArgs(rt,b)[1]);
  assert.equal(lab.mixArgs(rt,a)[2],'0.2');
  assert.equal(lab.mixArgs(rt,b)[2],'-0.7');
  assert.deepEqual(lab.list(rt,c).rows,[]);
});
test('migration preserves conflicting old content and remaps the matching preference',t=>{
  const {rt,lab}=fixture(t,variants);
  const [a,b]=variants;
  for(const [i,model] of [a,b].entries()){
    const key=require('crypto').createHash('sha256').update(model).digest('hex').slice(0,20);
    const dir=path.join(rt.controlVectorsDir,'workshop',key);
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'Tone.gguf'),Buffer.alloc(16,i+1));
  }
  rt.config.styleVectors=Object.fromEntries([a,b].map(k=>[k,[{name:'Tone',enabled:true,scale:0.3}]]));
  assert.equal(lab.list(rt,b).rows.length,2);
  for(const [i,model] of [a,b].entries())assert.equal(fs.readFileSync(lab.mixArgs(rt,model)[1])[0],i+1);
  assert.equal(lab.list(rt,a).rows.length,2);
});
test('control page can save an inactive model without switching the chat model',t=>{
  const {rt,lab,model,other}=fixture(t);
  fs.writeFileSync(path.join(rt.controlVectorsDir,'selected.gguf'),'fixture');
  const opts={file:'selected.gguf',enabled:true,model:other,scale:0.7,mode:'project'};
  lab.saveSingle(rt,opts);
  assert.equal(rt.config.model,model);
  assert.equal(rt.config.controlVectorEnabled,false);
  assert.equal(lab.list(rt,other).single.scale,0.7);
  assert.throws(()=>lab.saveSingle(rt,{...opts,scale:-1}));
  assert.throws(()=>lab.saveSingle(rt,{...opts,file:'../selected.gguf'}));
  rt.save({model:other});
  assert.equal(rt.config.controlVectorMode,'project');
  assert.equal(rt.config.controlVectorEnabled,true);
  assert.equal(rt.config.controlVectorScale,0.7);
});

test('returning to a model after a switch and restart mounts exactly its saved mix',t=>{
  const {rt,lab,source,root}=fixture(t,variants);
  const [a,b,c]=variants;
  lab.publish(lab.profile(rt,a),'Tone',source);
  lab.save(rt,{model:a,rows:[{name:'Tone',enabled:true,scale:-0.65}]});
  lab.save(rt,{model:b,rows:[{name:'Tone',enabled:false,scale:0.45}]});
  const read=(r,n)=>{
    const args=r.buildServerArgs(path.join(root,'models',n),'');
    return args.includes('--control-vector-scaled')?args[args.indexOf('--control-vector-scaled')+2]:null;
  };
  for(const n of [a,b,c,a]){
    rt.save({model:n});
    assert.equal(read(rt,n),n===a?'-0.65':null);
  }
  const next=new Runtime(root);
  assert.equal(read(next,a),'-0.65');
  assert.equal(lab.list(next,b).rows[0].scale,0.45);
});

test('sliders at zero disable both sources and prevent conflicting settings',t=>{
  const {rt,lab,model,source}=fixture(t);
  lab.publish(lab.profile(rt,model),'Tone',source);
  fs.writeFileSync(path.join(rt.controlVectorsDir,'selected.gguf'),'fixture');
  const single={file:'selected.gguf',enabled:true,mode:'add',scale:0};
  const rows=[{name:'Tone',enabled:true,scale:0}];
  lab.save(rt,{model,single,rows});
  assert.equal(rt.config.controlVectorEnabled,false);
  assert.equal(rt.config.styleVectors[model][0].enabled,false);
  rows[0].scale=-0.25;
  lab.save(rt,{model,single,rows});
  assert.equal(rt.config.styleVectors[model][0].enabled,true);
  assert.throws(()=>lab.save(rt,{model,single:{...single,scale:1},rows}),/conflicting/);
});
test('unregistered models appear after the last shard arrives and share by fine-tune',t=>{
  const names=['SolarDrift-8B-Writer-Q4_K_M.gguf','SolarDrift-8B-Writer-IQ3_S.gguf','SolarDrift-8B-Poet-Q4_K_M.gguf',
    'SolarDrift-8B-Split-Q4_K_M-00001-of-00002.gguf','SolarDrift-8B-Split-Q4_K_M-00002-of-00002.gguf'];
  const {rt,lab,root}=fixture(t,names);
  const second=path.join(root,'models',names[4]);
  fs.unlinkSync(second);
  const scan=()=>lab.discover(rt,rt.models());
  assert.ok(!scan().includes(names[3]));
  fs.writeFileSync(second,'fixture');
  const found=scan();
  for(const name of names.slice(0,4))assert.ok(found.includes(name),name);
  const dirs=names.slice(0,3).map(n=>lab.profile(rt,n).dir);
  assert.equal(dirs[0],dirs[1]);
  assert.notEqual(dirs[0],dirs[2]);
});

test('signed shared additive sliders blend with styles and endpoint edits preserve scales',t=>{
  const {rt,model,lab,source}=fixture(t),p=lab.profile(rt,model);
  lab.publish(p,'Style',source);
  const file='selected.gguf',shared=path.join(rt.controlVectorsDir,file);
  fs.writeFileSync(shared,'fixture');
  const single={file,mode:'add',enabled:true,scale:-0.3,blend:true};
  lab.save(rt,{model,single,rows:[{name:'Style',scale:0.25,enabled:true}]});
  lab.rename(rt,{model,name:'Style',labels:['Cool','Warm']});
  lab.rename(rt,{model,name:file,shared:true,labels:['Low','High']});
  const fresh=new Runtime(rt.root),state=lab.list(fresh,model);
  assert.deepEqual(state.rows[0].labels,['Cool','Warm']);
  assert.deepEqual(state.single.files[0].labels,['Low','High']);
  assert.equal(state.single.blend,true);
  assert.equal(state.single.scale,-0.3);
  const argv=fresh.buildServerArgs(p.source,'','',shared);
  assert.ok(argv.includes('0.25')&&argv.includes('-0.3'));
  assert.throws(()=>lab.rename(rt,{model,name:'Style',labels:['','Warm']}));
});

test('pausing the actual forge controller then reopening saves one complete corpus and clears the run',async t=>{
  const {rt,lab,root,model}=fixture(t);
  const reader=require('./arc-profile.cjs'),cal=require('./vector-calibration.cjs');
  const original=cal.runner;
  const oldInspect=reader.inspect;
  const id=require.resolve('./vector-workshop.cjs');
  reader.inspect=()=>({hasChatTemplate:true,meta:{'general.architecture':'demo','demo.embedding_length':4,'demo.block_count':4}});
  delete require.cache[id];
  const {Forge}=require(id);
  reader.inspect=oldInspect;
  t.after(()=>{cal.runner=original;delete require.cache[id];});
  let calls=0,probes=0;
  cal.runner=(forge,p,cwd,signal)=>({
    progress:fields=>Object.assign(forge.state,fields),
    server:async(sign,fn)=>fn(),
    post:async(route,body)=>{
      if(body.messages.length===1)probes++;
      else if(++calls===3)forge.cancel();
      signal.throwIfAborted();
      return {choices:[{finish_reason:'stop',message:{content:body.messages[0].content.includes('PLUS')?'A':'B'}}]};
    }
  });
  const task={model,name:'demo',collect:true,positiveStyle:'PLUS',negativeStyle:'MINUS',count:2};
  const first=new Forge(rt);
  rt.child={};
  rt.loadedBase={child:rt.child,source:path.join(root,'models','other.gguf')};
  assert.throws(()=>first.auto(task),/Unload the other model/);
  rt.loadedBase.source=path.join(root,'models',model);
  first.auto(task);
  assert.equal(first.status().library,lab.profile(rt,model).parts.join(' / '));
  await first.finished;
  assert.equal(first.status().phase,'cancelled');
  const next=new Forge(new Runtime(root)),jobs=next.pending();
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].done,1);
  assert.equal(first.status().pairs,1);
  assert.deepEqual(next.batchInfo('demo'),{model,count:1});
  assert.equal(next.snapshot(jobs[0].id),1);
  const partial=lab.corpusPlan(rt,{batch:'demo',captureMode:'direct'});
  assert.equal(partial.samples.length,1);
  assert.deepEqual(partial.samples[0].answers,['A','B']);
  assert.throws(()=>next.auto(task),/Resume/);
  next.rt.child={};
  next.rt.loadedBase={child:next.rt.child,source:path.join(root,'models',model)};
  next.auto({resume:jobs[0].id});await next.finished;
  assert.equal(next.status().phase,'complete');
  assert.equal(next.status().pairs,2);
  assert.equal(calls,5);
  assert.equal(probes,1);
  assert.deepEqual(next.pending(),[]);
  assert.deepEqual(next.batches(),['demo']);
  assert.equal(fs.readdirSync(lab.profile(rt,model).dir).length,0);
});

test('corpus folder opens the library even before the first save and preserves manual edits',t=>{
  const {rt,lab,model,root}=fixture(t),forge=new lab.Forge(rt);
  const dir=forge.corpusFolder();
  assert.equal(dir,path.join(root,'data','vector-corpora'));
  assert.ok(fs.statSync(dir).isDirectory());
  const samples=['Q1','Q2'].map((question,first)=>({question,first,answers:['A','B']}));
  lab.storeBatch(rt,'Tone',model,{styles:['warm','cold'],labels:['Cold','Warm']},samples);
  const file=path.join(dir,'Tone.json'),data=JSON.parse(fs.readFileSync(file,'utf8'));
  data.samples[0].answers[0]='Edited';
  fs.writeFileSync(file,JSON.stringify(data));
  assert.equal(forge.corpusFolder(),dir);
  assert.equal(lab.corpusPlan(rt,{batch:'Tone'}).samples[0].answers[0],'Edited');
});

test('corpus removal resolves only a named saved corpus, never a model, checkpoint or arbitrary JSON',t=>{
  const {rt,lab,model,root}=fixture(t),forge=new lab.Forge(rt);
  lab.storeBatch(rt,'Tone',model,{styles:['warm','cold']},[]);
  const dir=path.join(root,'data','vector-corpora');
  assert.equal(forge.batchFile('Tone'),path.join(dir,'Tone.json'));
  fs.writeFileSync(path.join(dir,'other.json'),'{}');
  for(const name of ['../runtime','other','missing','Tone.json',''])assert.throws(()=>forge.batchFile(name));
  assert.ok(fs.existsSync(forge.batchFile('Tone')));
});

test('projection stays first with signed styles on reload and rejects older engines',async t=>{
  const {rt,model,lab,source}=fixture(t),p=lab.profile(rt,model);
  lab.publish(p,'Style',source);
  const file='qwen4-35b-a3b-cvec-nht.gguf',shared=path.join(rt.controlVectorsDir,file);
  fs.writeFileSync(shared,'fixture');
  const single={file,mode:'project',enabled:true,scale:1};
  const rows=[{name:'Style',scale:-0.25,enabled:true}];
  lab.save(rt,{model,single,rows});
  const fresh=new Runtime(rt.root),args=fresh.buildServerArgs(p.source,'','',shared);
  assert.equal(args[args.indexOf('--cvec-mode')+1],'project-style');
  const i=args.indexOf('--control-vector-scaled');
  assert.deepEqual(args.slice(i,i+6),['--control-vector-scaled',shared,'1','--control-vector-scaled',path.join(p.dir,'Style.gguf'),'-0.25']);
  const help=modes=>(bin,opts,flags,cb)=>cb(null,'--cvec-mode '+modes+'\n--control-vector-scaled FNAME:SCALE','');
  await assert.rejects(fresh.launchArgs('',args,help('add|project')),/combined projection/);
  const argv=await fresh.launchArgs('',args,help('add|project|project-style'));
  assert.ok(argv[i+1].endsWith(file+':1')&&argv[i+3].endsWith('Style.gguf:-0.25'));
  lab.save(rt,{model,single,rows:[]});
  assert.ok(rt.buildServerArgs(p.source,'','',shared).includes('project'));
  lab.save(rt,{model,single:{...single,blend:true,mode:'add',scale:-0.8},rows});
  const migrated=new Runtime(rt.root);
  assert.equal(migrated.config.controlVectorScale,0.8);
  assert.ok(migrated.buildServerArgs(p.source,'','',shared).includes('project-style'));
});

test('borrowed base: retain with headroom, release under memory pressure, reuse isolated worker only for matching jobs',async t=>{
  const {rt,root,model}=fixture(t),source=path.join(root,'models',model);
  const reader=require('./arc-profile.cjs'),old=reader.inspect;
  const id=require.resolve('./vector-calibration.cjs'),cached=require.cache[id];
  delete require.cache[id];
  reader.inspect=()=>({hasChatTemplate:true});
  const {runner}=require(id);
  reader.inspect=old;
  if(cached)require.cache[id]=cached;else delete require.cache[id];
  const original=global.fetch;
  t.after(()=>{global.fetch=original;});
  const child=rt.child={};
  rt.loadedBase={child,source,port:41001,reusable:true};
  rt.resolveServerBinary=()=>'<test>';
  const calls=[];
  let metaPath=source;
  global.fetch=async (url,opts)=>{
    assert.equal(new URL(url).port,'41001');
    assert.ok(!opts.headers?.Authorization);
    calls.push(new URL(url).pathname);
    return {ok:true,json:async()=>({model_path:metaPath,chat_template:'test'})};
  };
  rt.stop=async()=>{calls.push('stop');rt.child=null;};
  const forge={rt,state:{},launch(){calls.push('extract');throw Error('test extractor');}};
  const io=runner(forge,{source,model},root,new AbortController().signal);
  await io.server(0,()=>io.post('/v1/chat/completions',{messages:[]}));
  assert.deepEqual(calls,['/health','/props','/v1/chat/completions']);
  assert.equal(rt.child,child);
  rt.loadedBase.reusable=false;
  rt.loadedBase.contextSize=8192;
  await io.server(0,()=>io.post('/tokenize',{content:'ok'}),true);
  assert.equal(calls.at(-1),'/tokenize');
  rt.loadedBase.reusable=true;
  metaPath=source+'.other';
  await assert.rejects(io.server(0,()=>assert.fail()),{stageCode:12});
  const free=t.mock.method(os,'freemem',()=>16*1024**3);
  await assert.rejects(io.extract([],'final',()=>{}),/test extractor/);
  assert.equal(rt.child,child);
  assert.equal(forge.state.mount,'keep');
  free.mock.mockImplementation(()=>1024);
  await assert.rejects(io.extract([],'final',()=>{}),/test extractor/);
  assert.deepEqual(calls.slice(-2),['stop','extract']);
  metaPath=source;
  rt.launchArgs=async(_,args)=>args;
  rt.hasLazyEmbeddingTable=()=>false;
  let launches=0,kills=0;
  forge.launch=()=>{
    launches++;
    const proc=new EventEmitter();
    proc.kill=()=>{kills++;proc.emit('close',0);};
    return proc;
  };
  global.fetch=async (url,opts)=>{
    if(!url.endsWith('/health'))assert.ok(opts.headers.Authorization);
    return {ok:true,json:async()=>({model_path:source,chat_template:'test'})};
  };
  for(let i=0;i<2;i++){
    const next=runner(forge,{source,model},root,new AbortController().signal);
    await next.server(0,()=>next.post('/tokenize',{}));
    assert.equal(launches,1);
    assert.equal(kills,0);
  }
  rt.config.gpuLayers=11;
  await runner(forge,{source,model},root,new AbortController().signal).server(0,async()=>{});
  assert.equal(launches,2);
  assert.equal(kills,1);
  await Runtime.prototype.stop.call(rt);
  assert.equal(kills,2);
  assert.equal(rt.workshopWorker,null);
  let attempts=0,callbacks=0;
  forge.launch=(_,args)=>{
    const proc=new EventEmitter();
    if(++attempts===1)queueMicrotask(()=>proc.emit('close',3));
    else assert.equal(args[args.indexOf('-ngl')+1],'0');
    proc.kill=()=>proc.emit('close',0);
    return proc;
  };
  await runner(forge,{source,model},root,new AbortController().signal).server(0,async()=>{callbacks++;});
  assert.equal(attempts,2);assert.equal(callbacks,1);
  await rt.releaseWorkshop();
});

test('isolated calibration releases an adapted model and never stops a replacement process',async t=>{
  const {rt,root,model}=fixture(t),source=path.join(root,'models',model);
  const {runner}=require('./vector-calibration.cjs');
  rt.resolveServerBinary=()=>'<test>';
  rt.hasLazyEmbeddingTable=()=>false;
  rt.launchArgs=async(bin,args)=>args;
  const child=rt.child={},events=[];
  rt.loadedBase={child,source,port:41001,reusable:false};
  rt.stop=async()=>{events.push('stop');rt.child=null;};
  const forge={rt,state:{},launch(bin,argv){
    assert.ok(!argv.includes('--lora')&&!argv.includes('--control-vector-scaled'));
    events.push('isolated');throw Error('test launch');
  }};
  const io=runner(forge,{source,model},root,new AbortController().signal);
  rt.child={};
  await assert.rejects(io.server(0,()=>assert.fail()),{stageCode:10});
  assert.deepEqual(events,[]);
  rt.child=child;
  await assert.rejects(io.server(0,()=>assert.fail()),/test launch/);
  assert.deepEqual(events,['stop','isolated']);
});

test('remount waits for the selected model and leaves other or external processes alone',async t=>{
  const {rt,model,root,other}=fixture(t);
  const events=[];
  rt.stop=async()=>{events.push('stop');rt.child=null;};
  rt.start=async()=>{events.push('start');};
  rt.ensureReady=async()=>{events.push('ready');};
  await assert.rejects(rt.remountVectors(model),/changed/);
  rt.child={exitCode:0};
  rt.loadedBase={child:rt.child,source:path.join(root,'models',other)};
  await assert.rejects(rt.remountVectors(model),/changed/);
  assert.deepEqual(events,[]);
  rt.loadedBase.source=path.join(root,'models',model);
  await rt.remountVectors(model);
  assert.deepEqual(events,['stop','start','ready']);
});

test('vector tab starts on sliders and remembers all four pages independently of drafts',()=>{
  const src=fs.readFileSync(path.join(__dirname,'workspace-vectors.js'),'utf8');
  const store=new Map([['proficiency.vectorDraft.v1',JSON.stringify({pane:'train',values:{}})]]);
  assert.doesNotMatch(src,/vfModes|captureMode\s*:/);
  function open(owned=false){
    const keys=['mix','create','train','more'];
    const pages=keys.map(pane=>({dataset:{pane}}));
    const children=keys.map(tab=>({dataset:{tab},setAttribute(k,v){this[k]=v;}}));
    const env={localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
      status:{owned},live:()=>true,unload:{},$:q=>q==='.vector-lab'?{querySelectorAll:()=>pages}:q==='.vf-tabs'?{children}:
        /data-pane="(create|train)"/.test(q)?{firstElementChild:{after(){}}}:null};
    require('node:vm').runInNewContext(src.slice(0,src.indexOf('async function renderVectors'))+
      src.slice(src.indexOf('  let pane='),src.indexOf('  function libraryState')),env);
    return {children,unload:env.unload,current:()=>pages.filter(x=>!x.hidden).map(x=>x.dataset.pane)};
  }
  assert.deepEqual(open().current(),['mix']);
  for(const [i,key] of ['create','train','more','mix'].entries()){
    const ui=open();
    ui.children[(i+1)%4].onclick();
    assert.deepEqual(open().current(),[key]);
    assert.equal(open().unload.hidden,true);
    assert.equal(open(true).unload.hidden,!['create','train'].includes(key));
  }
  store.set('proficiency.vectorPane.v1','missing');
  assert.deepEqual(open().current(),['mix']);
});

test('trash only the selected style across quantizations, preserving other libraries and corpus',async t=>{
  const models=['Novel-8B-Writer-Q4_K_M.gguf','Novel-8B-Writer-IQ3_S.gguf','Novel-8B-Poet-Q4_K_M.gguf'];
  const {rt,lab,source,root}=fixture(t,models);
  const [model,other,poet]=models,settings={model,name:'Warm'};
  for(const variant of [model,poet]){
    const p=lab.profile(rt,variant);
    for(const name of ['Warm','Short'])lab.publish(p,name,source);
    lab.rename(rt,{model:variant,name:'Warm',labels:['Low','High']});
  }
  for(const m of models)lab.save(rt,{model:m,rows:['Warm','Short'].map(name=>({name,enabled:true,scale:0.3}))});
  const file=path.join(lab.profile(rt,model).dir,'Warm.gguf');
  const corpus=path.join(new lab.Forge(rt).corpusFolder(),'Warm.json');
  fs.writeFileSync(corpus,'untouched');
  const shared=path.join(rt.controlVectorsDir,'Warm.gguf');
  fs.copyFileSync(source,shared);
  rt.child={};rt.loadedBase={child:rt.child,vectorFiles:[file]};
  const before=JSON.stringify(rt.config);
  assert.equal(await lab.deleteStyle(rt,settings,()=>false,assert.fail),false);
  await assert.rejects(lab.deleteStyle(rt,{model,name:'../Warm'},assert.fail,assert.fail));
  await assert.rejects(lab.deleteStyle(rt,{model,name:'warm'},assert.fail,assert.fail));
  await assert.rejects(lab.deleteStyle(rt,settings,()=>true,async()=>{throw Error('trash failed');}),/trash failed/);
  assert.equal(JSON.stringify(rt.config),before);
  assert.ok(fs.existsSync(file));
  const result=await lab.deleteStyle(rt,settings,(library,loaded)=>{
    assert.equal(loaded,true);assert.match(library,/Writer/);return true;
  },async target=>{assert.equal(target,file);fs.renameSync(target,path.join(root,'trashed'));});
  assert.equal(result.loaded,true);
  const fresh=new Runtime(root);
  for(const variant of [model,other]){
    assert.deepEqual(fresh.config.styleVectors[variant].map(x=>x.name),['Short']);
    assert.deepEqual(lab.list(fresh,variant).rows.map(x=>x.name),['Short']);
    assert.equal(lab.mixArgs(fresh,variant).length,3);
  }
  assert.equal(fresh.config.styleVectors[poet].length,2);
  assert.equal(Object.keys(fresh.config.vectorLabels).length,1);
  assert.ok(lab.list(fresh,poet).rows.some(x=>x.name==='Warm'&&x.labels[0]==='Low'));
  assert.ok(fs.existsSync(shared));
  assert.equal(fs.readFileSync(corpus,'utf8'),'untouched');
});

test('extend 8 to 80 to 160 without overwriting previous answers, labels or custom fields',t=>{
  const {rt,model,lab,root}=fixture(t),forge=new lab.Forge(rt);
  const req={collect:true,positiveStyle:'A',negativeStyle:'B',lengthAxis:true,labels:['Cold','Warm']};
  const lines=lab.presets();
  const fixture160=()=>Array.from({length:160},(_,i)=>lines[i]||'Extra prompt '+i);
  const first=lab.corpusPlan(rt,{...req,count:8},fixture160);
  const records=plan=>plan.prompts.map((question,i)=>({question,first:i%2,answers:['Yes','No']}));
  lab.storeBatch(rt,'Trial',model,first,records(first));
  const file=forge.batchFile('Trial');
  const edited=JSON.parse(fs.readFileSync(file));
  edited.samples[0].answers[0]='Manually edited';
  edited.note='keep';
  fs.writeFileSync(file,JSON.stringify(edited));
  const request={name:'Trial',model,collect:true,append:true};
  for(const [target,extra] of [[80,72],[160,80]]){
    const plan=lab.corpusPlan(rt,{...request,target},fixture160);
    assert.equal(plan.prompts.length,extra);
    assert.deepEqual(plan.styles,['A','B']);
    assert.deepEqual(plan.labels,req.labels);
    assert.equal(plan.lengthAxis,true);
    const generated=records(plan);
    assert.equal(lab.storeBatch(rt,'Trial',model,plan,generated.slice(0,2),'job',true),target-extra+2);
    assert.equal(lab.storeBatch(rt,'Trial',model,plan,generated,'job'),target);
    const data=JSON.parse(fs.readFileSync(file));
    assert.equal(new Set(data.samples.map(x=>x.question)).size,target);
    assert.deepEqual(data.samples.slice(0,8),edited.samples);
    assert.equal(data.note,'keep');
    assert.equal(data.partialRun,undefined);
  }
  assert.throws(()=>lab.corpusPlan(rt,{...request,target:160}),/No new/);
  const questions=path.join(root,'extra.txt');
  fs.writeFileSync(questions,edited.samples[0].question+'\nNew prompt?\nnew Prompt！');
  const custom=lab.corpusPlan(rt,{...request,questions});
  assert.deepEqual(custom.prompts,['New prompt?']);
  assert.throws(()=>lab.corpusPlan(rt,{...request,questions,model:'other.gguf'}),/original corpus model/);
  const latest=JSON.parse(fs.readFileSync(file));
  latest.styles[0]='new';
  fs.writeFileSync(file,JSON.stringify(latest));
  assert.throws(()=>lab.storeBatch(rt,'Trial',model,custom,records(custom),'job2'),/styles changed/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),latest);
});

test('rename the GGUF across quantizations and preserve endpoints, strengths and other fine-tunes',t=>{
  const models=['Novel-8B-Writer-Q4_K_M.gguf','Novel-8B-Writer-IQ3_S.gguf','Novel-8B-Poet-Q4_K_M.gguf'];
  const {rt,lab,source,root}=fixture(t,models);
  const [model,other,poet]=models,name='Warm',newName='热情 V2';
  for(const variant of [model,poet]){
    lab.publish(lab.profile(rt,variant),name,source);
    lab.rename(rt,{model:variant,name,labels:['冷','热']});
  }
  for(const [i,m] of models.entries())
    lab.save(rt,{model:m,rows:[{name,enabled:i!==1,scale:[0.55,-0.25,1][i]}]});
  const dir=lab.profile(rt,model).dir,old=path.join(dir,name+'.gguf'),dest=path.join(dir,newName+'.gguf');
  const corpus=path.join(new lab.Forge(rt).corpusFolder(),name+'.json');
  fs.writeFileSync(corpus,'untouched');
  rt.loadedBase={vectorFiles:[old]};
  lab.renameStyle(rt,{model,name,newName});
  assert.deepEqual(rt.loadedBase.vectorFiles,[dest]);
  assert.equal(fs.existsSync(old),false);
  assert.deepEqual(fs.readFileSync(dest),fs.readFileSync(source));
  assert.equal(fs.readFileSync(corpus,'utf8'),'untouched');
  const fresh=new Runtime(root);
  for(const [i,m] of [model,other,poet].entries()){
    const [row]=lab.list(fresh,m).rows;
    assert.equal(row.name,m===poet?name:newName);
    assert.deepEqual(row.labels,['冷','热']);
    assert.equal(row.enabled,i!==1);
    assert.equal(row.scale,[0.55,-0.25,1][i]);
  }
  assert.deepEqual(lab.mixArgs(fresh,model),['--control-vector-scaled',dest,'0.55']);
});

test('vector rename blocks collisions and traversal and rolls back when saving fails',t=>{
  const {rt,lab,model,source}=fixture(t),profile=lab.profile(rt,model);
  const old=lab.publish(profile,'Style',source),other=lab.publish(profile,'Other',source);
  const rename=newName=>lab.renameStyle(rt,{model,name:'Style',newName});
  for(const bad of ['Other','other','../x','NUL','','x.gguf'])assert.throws(()=>rename(bad));
  rename('Style');
  assert.ok(fs.existsSync(other));
  const persist=rt.persistConfig;
  rt.persistConfig=()=>{throw Error('disk full');};
  assert.throws(()=>rename('New'),/disk full/);
  assert.ok(fs.existsSync(old));
  assert.ok(!fs.existsSync(path.join(profile.dir,'New.gguf')));
  rt.persistConfig=persist;
  rename('style');
  assert.ok(fs.readdirSync(profile.dir).includes('style.gguf'));
});

test('preview uses complete base and refinement pairs without consuming the original run',async t=>{
  const {rt,root,model,source}=fixture(t);
  const cp=require('./vector-checkpoint.cjs'),cal=require('./vector-calibration.cjs');
  const arc=require('./arc-profile.cjs'),inspect=arc.inspect,runner=cal.runner;
  const id=require.resolve('./vector-workshop.cjs');
  arc.inspect=file=>file.endsWith(model)?{hasChatTemplate:true,meta:{'general.architecture':'demo','demo.embedding_length':4,'demo.block_count':4}}:
    {meta:{'general.architecture':'controlvector','controlvector.model_hint':'demo'},directions:[{key:'direction.1',dims:[4],offset:0,type:0}],dataStart:0};
  delete require.cache[id];
  const {Forge}=require(id);
  arc.inspect=inspect;
  t.after(()=>{cal.runner=runner;delete require.cache[id];});
  const run=cp.create(rt,model,'Test',{prompts:['a','b','c'],second:true,collect:false});
  const io={};cp.attach(run,io);
  const forge=new Forge(rt);
  assert.throws(()=>forge.auto({resume:run.id,preview:true}),/No completed/);
  io.commit('q-0',{buffer:['1 9 2','1 9 3','1 9 4','1 9 5']});
  io.commit('q-1',{skipped:true});
  io.commit('s0-0',{plus:'incomplete'});
  io.commit('s1-1',{lines:['1 9 6','1 9 7']});
  const before=forge.pending();
  cal.runner=(job,p,dir)=>({async extract(rows,kind,progress){
    assert.deepEqual(rows,['1 9 2','1 9 3','1 9 4','1 9 5']);
    fs.copyFileSync(source,path.join(dir,'final.gguf'));progress(2);
  }});
  const names=new Set();
  for(let i=0;i<2;i++){
    const state=forge.auto({resume:run.id,preview:true});
    await forge.finished;
    assert.equal(forge.status().phase,'complete');
    assert.deepEqual(forge.pending(),before);
    names.add(state.name);
  }
  assert.equal(names.size,2);
});

test('baseline generation uses bare questions, resumes once and never overwrites answers.json',async t=>{
  const {rt,model,root}=fixture(t);
  const reader=require('./arc-profile.cjs'),cal=require('./vector-calibration.cjs');
  const original=cal.runner,oldInspect=reader.inspect,id=require.resolve('./vector-workshop.cjs');
  reader.inspect=()=>({hasChatTemplate:true,meta:{'general.architecture':'demo','demo.embedding_length':4,'demo.block_count':4}});
  delete require.cache[id];
  const lab=require(id);
  reader.inspect=oldInspect;
  t.after(()=>{cal.runner=original;delete require.cache[id];});
  const prompts=lab.presets(),calls=[];
  let pause=true;
  cal.runner=(forge,p,cwd,signal)=>({
    progress:fields=>Object.assign(forge.state,fields),
    server:async(sign,fn)=>fn(),
    post:async(route,body)=>{
      assert.equal(route,'/v1/chat/completions');
      assert.equal(body.messages.length,1);
      const [msg]=body.messages;
      assert.equal(msg.role,'user');
      assert.equal(body.cache_prompt,false);
      if(msg.content!=='17 × 13 = ?'){
        if(pause&&calls.length===1){pause=false;forge.cancel();signal.throwIfAborted();}
        calls.push(msg.content);
      }
      return {choices:[{finish_reason:'stop',message:{content:msg.content+' '+calls.length}}]};
    }
  });
  const first=new lab.Forge(rt),req={model,baseline:true};
  const file=path.join(root,'data','answers.json');
  first.auto(req);await first.finished;
  assert.equal(first.status().phase,'cancelled');
  assert.equal(fs.existsSync(file),false);
  assert.deepEqual(first.batches(),[]);
  const [job]=first.pending();
  assert.equal(job.baseline,true);assert.equal(job.done,1);
  const next=new lab.Forge(rt);
  next.auto({resume:job.id});await next.finished;
  assert.equal(next.status().phase,'complete');
  assert.deepEqual(calls,prompts);
  assert.equal(lab.baselineCount(rt),prompts.length);
  assert.deepEqual(next.pending(),[]);
  assert.equal(lab.corpusPlan(rt,{collect:true,direction:'Warm',count:8}).originals.length,8);
  const originalFile=fs.readFileSync(file);
  assert.throws(()=>next.auto(req),/answers.json/);
  assert.deepEqual(fs.readFileSync(file),originalFile);
});

test('subtract a non-unit nuisance direction without changing the existing style',t=>{
  const {rt,model,source,lab,root}=fixture(t),p=lab.profile(rt,model);
  const axis=path.join(root,'axis.bin');
  fs.writeFileSync(source,Buffer.from(new Float32Array([1,3,2,0]).buffer));
  fs.writeFileSync(axis,Buffer.from(new Float32Array([2,2,0,0]).buffer));
  const out=lab.rejectStyle(p,source,axis);
  assert.deepEqual([...new Float32Array(out.buffer,out.byteOffset,4)],[-1,1,2,0].map(x=>Math.fround(x*Math.sqrt(14/6))));
  assert.equal(fs.readFileSync(source).readFloatLE(),1);
  assert.throws(()=>lab.rejectStyle(p,source,source));
});
test('corpus names accept punctuation and retain safe file boundaries',t=>{
  const {rt,lab,model}=fixture(t),forge=new lab.Forge(rt);
  const samples=['Q1','Q2'].map((question,first)=>({question,first,answers:['A','B']}));
  const save=name=>lab.storeBatch(rt,name,model,{styles:['warm','cold']},samples);
  for(const batch of ['修辞+列表','【修辞】  (列表) & #1.2 ✨','语'.repeat(80)]){
    save(batch);
    assert.ok(forge.batches().includes(batch));
    assert.ok(fs.existsSync(forge.batchFile(batch)));
    assert.equal(lab.corpusPlan(rt,{batch}).samples.length,2);
  }
  for(const bad of ['../x','..\\x','aux.txt','COM1','CON .abc','x:y','a?','x.','..',' ','x'.repeat(97)])assert.throws(()=>save(bad));
});
test('joint projection restores norm and ignores order and duplicate axes',t=>{
  const {rt,model,source,lab,root}=fixture(t),p=lab.profile(rt,model);
  const write=(name,data)=>{const file=path.join(root,name);fs.writeFileSync(file,Buffer.from(new Float32Array(data).buffer));return file};
  const a=write('a',[1,1,0,0]),b=write('b',[0,1,1,0]);
  fs.writeFileSync(source,Buffer.from(new Float32Array([2,3,5,1]).buffer));
  const out=refs=>{const buf=lab.rejectStyle(p,source,refs);return Array.from(new Float32Array(buf.buffer,buf.byteOffset,4))};
  const v=out([a,b]);
  assert.ok(Math.abs(v[0]+v[1])+Math.abs(v[1]+v[2])<1e-5);
  assert.ok(Math.abs(Math.hypot(...v)-Math.sqrt(39))<1e-5);
  assert.deepEqual(v,out([b,a,a]));
});
test('skill protection adds independent groups once, keeps user axes and invalidates on model changes',t=>{
  const {rt,lab,model,root}=fixture(t),p=lab.profile(rt,model);
  const groups=require('./vector-guards.cjs');
  const plan=()=>({prompts:['main','ref'],samples:[{},{}],splitAt:1,splitAts:[1]});
  const cold=plan();lab.addGuards(rt,p,cold);
  assert.deepEqual(cold.splitAts,[1,2,6,10,14,18,22,26]);
  assert.equal(cold.guardStart,1);assert.equal(cold.samples.length,30);
  assert.throws(()=>lab.addGuards(rt,p,{...plan(),collect:true}));
  const files=groups.map((_,i)=>{
    const file=path.join(root,i+'.bin');
    fs.writeFileSync(file,Buffer.from(new Float32Array([1,0,0,0]).buffer));
    return file;
  });
  lab.cacheGuards(rt,p,files);
  const warm=plan();lab.addGuards(rt,p,warm);
  assert.equal(warm.samples.length,2);assert.ok(warm.protectSkills);
  fs.appendFileSync(p.source,'changed');
  const changed=plan();lab.addGuards(rt,p,changed);
  assert.equal(changed.guardStart,1);
});

test('skill weighting preserves energy and active layers across depths',()=>{
  for(const n of [12,29,40,64]){
    const info={dataStart:0,directions:Array.from({length:n},(_,i)=>({key:'direction.'+(i+1),offset:i*8})).reverse()};
    const a=new Float32Array(n*2).fill(1),b=Buffer.from(a.buffer);
    w.balanceLayers(b,info,2);
    assert.ok(a.every(x=>x>0));
    assert.ok(a[0]<a[n]&&a.at(-1)<a[n]);
    assert.ok(Math.abs(a.reduce((s,x)=>s+x*x,0)-2*n)<1e-4);
  }
});

test('style gain targets norm seven across layers without changing the file',t=>{
  const {rt,lab,model,source,vector}=fixture(t),p=lab.profile(rt,model);
  vector.directions.push({...vector.directions[0],key:'direction.2',offset:16});
  const bytes=Buffer.from(new Float32Array([3,0,0,0,0,4,0,0]).buffer);
  fs.writeFileSync(source,bytes);
  lab.publish(p,'Tone',source);
  for(const scale of [1,-2,1.8,0.01,-0.01]){
    lab.save(rt,{model,rows:[{name:'Tone',enabled:true,scale}]});
    const [,file,factor]=lab.mixArgs(rt,model);
    assert.ok(Math.abs(5*Number(factor)-7*scale)<1e-10);
    assert.deepEqual(fs.readFileSync(file),bytes);
  }
});

test('tool guard samples contrast broken calls, loops and repeated guide lookup',()=>{
  const [end,loop,handoff]=require('./vector-guards.cjs').slice(-3);
  for(const {answers:[ok,bad]} of end){
    assert.ok(JSON.parse(ok).arguments);
    assert.throws(()=>JSON.parse(bad));
  }
  for(const {answers:[ok,bad]} of loop){
    const value=s=>Object.values(JSON.parse(s).arguments)[0];
    assert.equal(value(bad).split(value(ok)).length,4);
  }
  for(const {answers:[ok,bad]} of handoff){
    assert.notEqual(JSON.parse(ok).name,'get_tool_guide');
    assert.equal(JSON.parse(bad).name,'get_tool_guide');
  }
});
test('soft skill guards preserve hard style exclusions and global energy',t=>{
  const {rt,model,source,lab,root}=fixture(t),p=lab.profile(rt,model);
  const put=(file,v)=>{fs.writeFileSync(file,Buffer.from(new Float32Array(v).buffer));return file};
  put(source,[1,.1,1,0]);
  const hard=put(path.join(root,'hard'),[1,0,0,0]);
  const guard=put(path.join(root,'guard'),[1,1,0,0]);
  const out=lab.protectedStyle(p,source,[hard,...require('./vector-guards.cjs').map(()=>guard)]);
  const v=new Float32Array(out.buffer,out.byteOffset,4);
  assert.ok(Math.abs(v[0])<1e-6&&v[1]>0&&v[1]<.1);
  assert.ok(Math.abs(Math.hypot(...v)-Math.sqrt(2.01))<1e-5);
});
test('orthogonal protection keeps closure calibration private and preserves user exclusions',t=>{
  const {rt,lab,model,root,source}=fixture(t),p=lab.profile(rt,model);
  const dir=path.join(root,'data','vector-guards');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'closure.json'),JSON.stringify(require('./vector-guards.cjs').slice(-3)));
  const plan=()=>({guardVersion:4,prompts:['main'],samples:[{}]});
  const cold=plan();lab.addGuards(rt,p,cold);
  assert.equal(cold.samples.length,41);
  assert.equal(cold.splitAts.length,10);
  const put=(name,data)=>{const file=path.join(root,name);fs.writeFileSync(file,Buffer.from(new Float32Array(data).buffer));return file};
  const user=put('user',[1,0,0,0]),base=put('base',[1,2,3,4]);
  const refs=Array.from({length:10},(_,i)=>put('g'+i,i<7?[0,1,0,0]:[0,0,1,0]));
  lab.cacheGuards(rt,p,refs,4);
  const warm=plan();lab.addGuards(rt,p,warm);assert.equal(warm.samples.length,1);
  const out=lab.protectedStyle(p,base,[user,...lab.guardFiles(rt,p,4)],4);
  const v=new Float32Array(out.buffer,out.byteOffset,4);
  assert.ok(Math.hypot(...v.slice(0,3))<1e-6&&Math.abs(v[3]-Math.sqrt(30))<1e-5);
  assert.equal(lab.list(rt,model).rows.length,0);
});

test('save and load can cold start after extraction and release the cached tokenizer',async t=>{
  const {rt,model,other}=fixture(t),events=[];
  rt.workshopWorker={close:async()=>{events.push('release');rt.workshopWorker=null}};
  rt.startOnce=async()=>{await rt.releaseWorkshop();events.push('load')};
  rt.ensureReady=async()=>events.push('ready');
  await assert.rejects(rt.remountVectors(other,true),/changed/);
  await rt.remountVectors(model,true);
  assert.deepEqual(events,['release','load','ready']);
});
test('bounded protection limits angular drift but keeps manual axes fully removed',t=>{
  const {rt,model,lab,root}=fixture(t),p=lab.profile(rt,model);
  const put=(name,data)=>{const file=path.join(root,name);fs.writeFileSync(file,Buffer.from(new Float32Array(data).buffer));return file};
  const base=put('base',[1,1,1,0]),manual=put('manual',[1,0,0,0]);
  const guard=put('guard',[1,1,0,0]);
  const out=lab.protectedStyle(p,base,[manual,...Array(10).fill(guard)],5);
  const v=new Float32Array(out.buffer,out.byteOffset,4);
  assert.ok(Math.abs(v[0])<1e-6&&v[1]>0&&v[2]>v[1]);
  assert.ok(Math.abs(Math.hypot(...v)-Math.sqrt(3))<1e-5);
  assert.ok(Math.abs(Math.atan2(v[2],v[1])-Math.PI/4-.12)<1e-5);
});
test('norm eight protection preserves manual exclusions, angular bound and total energy',t=>{
  const {rt,model,lab,root}=fixture(t),p=lab.profile(rt,model);
  const put=(name,data)=>{const file=path.join(root,name);fs.writeFileSync(file,Buffer.from(new Float32Array(data).buffer));return file};
  const base=put('base',[1,1,1,0]),manual=put('manual',[1,0,0,0]);
  const guard=put('guard',[1,1,0,0]);
  const out=lab.protectedStyle(p,base,[manual,...Array(10).fill(guard)],6);
  const v=new Float32Array(out.buffer,out.byteOffset,4);
  assert.ok(Math.abs(v[0])<1e-6&&v[1]>0&&v[2]>v[1]);
  assert.ok(Math.abs(Math.hypot(...v)-Math.sqrt(3))<1e-5);
  assert.ok(Math.abs(Math.atan2(v[2],v[1])-Math.PI/4-.32)<1e-5);
});

test('v7 preserves manual projection and total energy while shifting relative gains deeper',t=>{
  const {rt,model,lab,root}=fixture(t,[],3),p=lab.profile(rt,model);
  const put=(name,row)=>{
    const file=path.join(root,name);
    fs.writeFileSync(file,Buffer.from(new Float32Array([...row,...row,...row]).buffer));
    return file;
  };
  const base=put('base',[1,1,1,0]),manual=put('manual',[1,0,0,0]),guard=put('guard',[1,1,0,0]);
  const read=version=>{
    const b=lab.protectedStyle(p,base,[manual,...Array(10).fill(guard)],version);
    return new Float32Array(b.buffer,b.byteOffset,12);
  };
  const old=read(6),current=read(7);
  assert.ok(Math.abs(Math.hypot(...current)-3)<1e-5);
  let last=0;
  for(let i=0;i<12;i+=4){
    assert.ok(Math.abs(current[i])<1e-6);
    const ratio=current[i+1]/old[i+1];
    assert.ok(ratio>last);
    assert.ok(Math.abs(current[i+2]/old[i+2]-ratio)<1e-5);
    last=ratio;
  }
  const sim=current.reduce((s,x,i)=>s+x*old[i],0)/(Math.hypot(...current)*Math.hypot(...old));
  assert.ok(sim>=.94-1e-6);
  assert.deepEqual(read(6),old);
});
test('verified Qwen4 35B variants reuse QUASAR library while mismatched shapes stay separate',()=>{
 const meta={'general.architecture':'qwen4exp','qwen4exp.embedding_length':2048,'qwen4exp.block_count':41,'qwen4exp.nextn_predict_layers':1};
 for(const v of ['Unbound-RCO','Uncensored-HauhauCS-Balanced']){
   const f='Qwen4-35B-A3B-'+v+'-IQ3_M-00001-of-00002.gguf';
   assert.deepEqual(w.libraryParts(f,meta),['Qwen4-35B-A3B','QUASAR']);
   for(const patch of [{'qwen4exp.embedding_length':4096},{'qwen4exp.block_count':42}])assert.equal(w.libraryParts(f,{...meta,...patch})[1],v);
 }
});
test('new Qwen4 tunes resolve by architecture, including renamed and split GGUFs',()=>{
 const m={'general.architecture':'qwen4exp','qwen4exp.embedding_length':2048,'qwen4exp.block_count':41,'qwen4exp.nextn_predict_layers':1,'qwen4exp.expert_count':256,'qwen4exp.expert_used_count':8};
 const match=(n,extra={})=>w.libraryParts(n+'.gguf',{...m,...extra}).join('/');
 const shared='Qwen4-35B-A3B/QUASAR';
 for(const n of ['NewAuthor-Qwen4-35B-A3B-Tune-v7-XQ_4-00001-of-00003','Qwen4-35B-NewTune','Renamed-Model','Qwen-4_35B_A3B_AnyEdition'])assert.equal(match(n),shared);
 for(const n of ['Qwen4-12B-NewTune','Qwen4-35B-A5B-Foo','Qwen3.6-35B-A3B-Foo'])assert.notEqual(match(n),shared);
 for(const k of ['expert_count','expert_used_count','embedding_length','block_count'])assert.notEqual(match('Qwen4-35B-A3B-QUASAR', {['qwen4exp.'+k]:17}),shared);
});
