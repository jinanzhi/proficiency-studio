const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {PassThrough}=require('node:stream'),{EventEmitter}=require('node:events');
const w=require('./vector-workshop.cjs'),{Runtime}=require('./runtime.cjs');
function fixture(t,extra=[]){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vector-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'models'));
  const rt=new Runtime(root);
  const model='test.gguf',other='other.gguf';
  const paths=[model,other,...extra].map(n=>path.join(root,'models',n));
  paths.forEach(p=>fs.writeFileSync(p,'fixture'));
  const main={meta:{'general.architecture':'demo','demo.embedding_length':4,'demo.block_count':4}};
  const vector={meta:{'general.architecture':'controlvector','controlvector.model_hint':'demo'},
    directions:[{key:'direction.1',dims:[4],offset:0,type:0}],dataStart:0};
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
  fs.writeFileSync(source,Buffer.alloc(16));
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

test('a borrowed base stays loaded for corpus work and is released before extraction',async t=>{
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
  metaPath=source+'.other';
  await assert.rejects(io.server(0,()=>assert.fail()),{stageCode:12});
  await assert.rejects(io.extract([],'final',()=>{}),/test extractor/);
  assert.deepEqual(calls.slice(-2),['stop','extract']);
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
  function open(){
    const keys=['mix','create','train','more'];
    const pages=keys.map(pane=>({dataset:{pane}}));
    const children=keys.map(tab=>({dataset:{tab},setAttribute(k,v){this[k]=v;}}));
    const env={localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
      live:()=>true,unload:{},$:q=>q==='.vector-lab'?{querySelectorAll:()=>pages}:q==='.vf-tabs'?{children}:null};
    require('node:vm').runInNewContext(src.slice(0,src.indexOf('async function renderVectors'))+
      src.slice(src.indexOf('  let pane='),src.indexOf('  function libraryState')),env);
    return {children,current:()=>pages.filter(x=>!x.hidden).map(x=>x.dataset.pane)};
  }
  assert.deepEqual(open().current(),['mix']);
  for(const [i,key] of ['create','train','more','mix'].entries()){
    const ui=open();
    ui.children[(i+1)%4].onclick();
    assert.deepEqual(open().current(),[key]);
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
      return {choices:[{finish_reason:'stop',message:{content:'Answer '+calls.length}}]};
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
