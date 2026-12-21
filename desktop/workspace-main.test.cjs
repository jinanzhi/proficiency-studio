const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const {WorkspaceStore}=require('./workspace-store.cjs');
const {estimateText}=require('./context-manager.cjs');

// Real main-process IPC and SQLite, with UI, network and native Electron facilities isolated.
async function harness(local,{startupError,streamSteps,stemTurns,streamFactory,imageFixture,executeTool}={}){
  let streamIndex=0;
  const events=[],requests=[],attachmentCalls=[],logs=[],handlers=new Map();let store,window;
  class Database{
    constructor(){this.raw=new DatabaseSync(':memory:');}
    pragma(s){this.raw.exec('PRAGMA '+s);}
    exec(s){this.raw.exec(s);}
    prepare(s){return this.raw.prepare(s);}
    transaction(fn){return ()=>{this.raw.exec('BEGIN');try{const r=fn();this.raw.exec('COMMIT');return r;}catch(e){this.raw.exec('ROLLBACK');throw e;}};}
    close(){this.raw.close();}
  }
  class Store extends WorkspaceStore{constructor(...args){super(...args);store=this;}}
  class Window extends EventEmitter{
    constructor(){super();window=this;this.webContents={send:(name,data)=>events.push(data),getURL:()=>'/workspace.html'};}
    static getAllWindows(){return [];}
    isDestroyed(){return false;}
    loadFile(){}
  }
  class Attachments{
    async content(text,metadata,{images=true}={}){
      attachmentCalls.push({text,images});
      return metadata.length&&images?[{type:'text',text},{type:'image_url',image_url:{url:'data:image/png;base64,test'}}]:text;
    }
    async smartContent(text,metadata,{images=true}={}){
      return this.content(text,metadata,{images});
    }
  }
  const app=new EventEmitter();app.whenReady=()=>Promise.resolve();
  const runtime={config:{context:4096,port:1234,model:'unit-model.gguf',visionEnabled:false},models:()=>[{name:'unit-model.gguf'}],status:async()=>({online:true,owned:true}),ensureReady:async()=>{if(startupError)throw Error(startupError);},ensureReasoning:async()=>{},dispose(){}};
  if(stemTurns){
    runtime.config.context=16384;
    runtime.resolveVisionProjector=()=>'fixture-mmproj.gguf';
    runtime.prepareStemTurn=async image=>stemTurns.push(image);
  }
  const electron={BrowserWindow:Window,ipcMain:{handle:(name,handler)=>handlers.set(name,handler)},app,
    screen:{getCursorScreenPoint:()=>({}),getDisplayNearestPoint:()=>({workAreaSize:{width:1200,height:900}})},safeStorage:{}};
  const fetchImpl=async(url,options)=>{
    const body=JSON.parse(options.body);requests.push({url,body});
    if(body.stream&&streamFactory)return new Response(streamFactory());
    if(url.endsWith('/tokenize'))return Response.json({tokens:Array(estimateText(body.content)).fill(1)});
    if(url.endsWith('/apply-template'))return Response.json({prompt:body.messages.map(m=>m.role+': '+m.content).join('\n')});
    if(!body.stream)return Response.json({choices:[{message:{content:JSON.stringify({summary:'新增分段记忆',state:{'当前目标':['完成架构升级'],'关键文件与标识':['CACHE_KEY']}})}}]});
    return new Response('data: '+JSON.stringify({choices:[{delta:streamSteps?.[streamIndex++]||{content:'回复正文'}}]})+'\n\ndata: [DONE]\n\n');
  };
  const module={exports:{}};
  const context=vm.createContext({AbortController,AbortSignal,Buffer,fetch:fetchImpl,console:{info:(...args)=>logs.push(args)},setTimeout,clearTimeout,setInterval:()=>0,clearInterval(){}});
  const customRequire=name=>{
    if(stemTurns&&name==='node:fs')return {...fs,existsSync:file=>path.basename(file)==='fixture-mmproj.gguf'||fs.existsSync(file)};
    if(name==='electron')return electron;
    if(executeTool&&name==='./tools.cjs')return {...require(name),executeTool,...(imageFixture?{getToolDefinitions:()=>['sd_paint_png','get_tool_guide'].map(name=>({type:'function',function:{name}}))}:{})};
    if(name==='better-sqlite3')return Database;
    if(name==='./workspace-store.cjs')return {WorkspaceStore:Store};
    if(name==='./attachments.cjs')return {Attachments};
    if(name==='./mobile-server.cjs')return {startMobile:()=>({close(){}})};
    // Token counter must use this harness's network, including the /tokenize calls.
    if(name==='./context-manager.cjs'){const real=require(name);return {...real,createTokenCounter:options=>real.createTokenCounter({...options,fetchImpl})};}
    return require(name);
  };
  vm.compileFunction(fs.readFileSync(path.join(__dirname,'workspace-main.cjs'),'utf8'),['require','module','exports','__dirname'],{parsingContext:context})(customRequire,module,module.exports,__dirname);
  module.exports.setupWorkspace(__dirname,runtime);await new Promise(setImmediate);
  const call=async(action,value)=>{const result=await handlers.get('proficiency:workspace')({sender:window.webContents},action,value);assert.ok(result.ok,result.error);return result.data;};
  const id=await call('session.create',{});
  const providerId=local?'local':await call('provider.save',{name:'External',base:'http://external.test/v1',model:'cloud-model'});
  await call('preferences.save',{maxTokens:512,autoCompact:true,providerContexts:{[providerId]:4096}});
  const send=async(text,attachments=[])=>{
    const start=events.length;await call('chat.send',{sessionId:id,text,providerId,attachments});
    for(let i=0;i<500;i++){const done=events.slice(start).find(e=>e.type==='done');if(done){assert.equal(done.error,undefined);return done;}await new Promise(setImmediate);}
    throw Error('未完成请求');
  };
  return {runtime,call,send,id,store,events,requests,logs,attachmentCalls,providerId};
}

for(const local of [true,false])test(`one stop interrupts a stalled ${local?'local':'remote'} stream, preserves text and frees the slot`,async()=>{
  let cancelled=0;
  const h=await harness(local,{streamFactory:()=>new ReadableStream({
    start(c){c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"已输出部分"}}]}\n\n'));},
    cancel(){cancelled++;return new Promise(()=>{});}
  })});
  try{
    await h.call('chat.send',{sessionId:h.id,text:'test',providerId:h.providerId});
    const received=type=>h.events.find(e=>e.type===type);
    for(let n=0;n<200&&!received('delta');n++)await new Promise(setImmediate);
    assert.equal(received('delta')?.content,'已输出部分');
    assert.equal(await h.call('chat.stop',h.id),true);
    for(let n=0;n<200&&!received('done');n++)await new Promise(setImmediate);
    assert.equal(received('done')?.cancelled,true);
    assert.equal(cancelled,1);
    assert.equal((await h.call('snapshot')).active.length,0);
    const msg=(await h.call('session.get',h.id)).messages.at(-1);
    assert.equal(msg.status,'interrupted');
    assert.equal(msg.content,'已输出部分');
    assert.equal(h.requests.filter(r=>r.body.stream).length,1);
    assert.equal(await h.call('chat.stop',h.id),false);
  }finally{h.store.close();}
});

for(const local of [true,false])test(`${local?'本地':'外部 API'} IPC 生成链：分段落库、原文召回、调试信息和流式正文`,async()=>{
  const h=await harness(local);
  try{
    for(let i=0;i<10;i++)h.store.addMessage(h.id,i%2?'assistant':'user','CACHE_KEY 中文事实'+i+'中'.repeat(380));
    await h.send('请继续 CACHE_KEY');
    const session=await h.call('session.get',h.id);
    assert.ok(session.context.chunks.length);assert.equal(session.context.state['当前目标'][0],'完成架构升级');
    assert.equal(session.messages.length,12);assert.equal(session.messages.at(-1).content,'回复正文');
    assert.ok(h.logs.some(([label])=>label==='[context]'));
    assert.ok(h.events.some(e=>e.type==='context'&&e.debug.breakdown.recall.tokens>0));
    const final=h.requests.filter(r=>r.body.stream).at(-1).body;
    assert.ok(final.messages.some(m=>m.content.includes('[历史原文召回]')));
    assert.equal(h.requests.some(r=>r.url.endsWith('/tokenize')),local);
    assert.ok(h.attachmentCalls.filter(c=>c.text!=='请继续 CACHE_KEY').every(c=>c.images===false));
  }finally{h.store.close();}
});

test('STEM switches once per local message using only the current attachments',async()=>{
  for(const local of [true,false]){
    const stemTurns=[],h=await harness(local,{stemTurns});
    try{
      if(!local)await h.call('preferences.save',{providerContexts:{[h.store.snapshot().providers[0].id]:16384}});
      h.store.db.prepare('INSERT INTO attachment VALUES(?,?,?,?,?,?,?)').run('image','photo.png','image/png',10,'unused','','');
      await h.send('你好');
      await h.send('查看图片',['image']);
      await h.send('接着回答');
      assert.deepEqual(stemTurns,local?[false,true,false]:[]);
    }finally{h.store.close();}
  }
});

test('外部 API 的当前图片进入请求，后续历史图片不重复发送',async()=>{
  const h=await harness(false);
  try{
    const provider=h.store.snapshot().providers[0];await h.call('preferences.save',{providerContexts:{[provider.id]:8192}});
    h.store.db.prepare('INSERT INTO attachment VALUES(?,?,?,?,?,?,?)').run('image','photo.png','image/png',10,'unused','','');
    await h.send('查看图片',['image']);
    const first=h.requests.filter(r=>r.body.stream).at(-1).body.messages;
    assert.ok(first.at(-1).content.some(p=>p.type==='image_url'));
    await h.send('接着回答');
    const second=h.requests.filter(r=>r.body.stream).at(-1).body.messages;
    assert.ok(second.every(m=>typeof m.content==='string'||m.content.every(p=>p.type!=='image_url')));
  }finally{h.store.close();}
});

test('续接任务时把 SQLite 任务记录送给模型',async()=>{
  const h=await harness(false);
  try{
    h.store.taskProgress(h.id,{objective:'验证独立任务',visible:true,rounds:2,status:'interrupted',pending:['运行回归'],steps:[{tool:'edit_file',ok:true}],files:['src/example.js'],tests:[]});
    await h.send('继续');
    const request=h.requests.filter(r=>r.body.stream).at(-1).body;
    assert.ok(request.messages.some(m=>m.role==='system'&&m.content.includes('src/example.js')&&m.content.includes('运行回归')));
    const task=(await h.call('session.get',h.id)).task;
    assert.equal(task.objective,'验证独立任务');
    assert.equal(task.status,'paused');
  }finally{h.store.close();}
});

test('普通聊天因本地模型启动失败时不生成任务记录',async()=>{
  const h=await harness(true,{startupError:'模型未挂载'});
  try{
    await h.call('chat.send',{sessionId:h.id,text:'你好',providerId:'local'});
    let done;
    for(let i=0;i<100&&!done;i++){await new Promise(setImmediate);done=h.events.find(e=>e.type==='done');}
    assert.equal(done?.error,'模型未挂载');
    assert.equal((await h.call('session.get',h.id)).task,null);
  }finally{h.store.close();}
});

 test('guide-only explanation is complete and visible tool preamble survives the next round',async()=>{
 const h=await harness(false,{streamSteps:[{content:'我先查阅说明。',tool_calls:[{index:0,id:'guide_one',type:'function',function:{name:'get_tool_guide',arguments:JSON.stringify({topic:'sd_paint'})}}]},{content:'说明包含基模、总则与 LoRA 清单。'}]});
 try{
 await h.send('只查阅 sd_paint，告诉我说明内容，不要生图');
 assert.equal(h.requests.filter(r=>r.body.stream).length,2);
 const session=await h.call('session.get',h.id);
 assert.match(session.messages.at(-1).content,/我先查阅说明/);
 assert.match(session.messages.at(-1).content,/说明包含基模/);
 assert.ok(!h.events.some(e=>e.type==='tool-status'&&/查阅指南完成，正在继续执行/.test(e.label||'')));
 const deltas=h.events.filter(e=>e.type==='delta'&&e.content?.includes('说明包含基模'));
 assert.ok(deltas.length>0);assert.ok(deltas.every(e=>e.content.includes('我先查阅说明')));
 }finally{h.store.close();}
 });

test('failed setup rolls back messages and never leaves the local slot occupied',async()=>{
  const h=await harness(true);
  try{
    const orig=h.store.messageAttachments;
    h.store.messageAttachments=()=>{throw Error('write fault');};
    await assert.rejects(h.call('chat.send',{sessionId:h.id,text:'test',providerId:'local'}),/write fault/);
    assert.equal(h.store.session(h.id).messages.length,0);
    h.store.messageAttachments=orig;
    await h.send('retry');
    assert.equal(h.store.session(h.id).messages.length,2);
  }finally{h.store.close();}
});

test('checkpoint survives final write failure and the next local request succeeds',async()=>{
  const h=await harness(true);
  try{
    const orig=h.store.finishMessage;
    h.store.finishMessage=function(...args){
      if(args[3]==='done')throw Error('final write fault');
      return orig.apply(this,args);
    };
    await assert.rejects(h.send('test'),/final write fault/);
    assert.match(h.store.session(h.id).messages.at(-1).content,/回复正文/);
    h.store.finishMessage=orig;
    await h.send('retry');
  }finally{h.store.close();}
});

test('search keys never appear in preferences or plaintext storage',async()=>{
  const h=await harness(false);
  try{
    await assert.rejects(h.call('preferences.save',{searchApiKey:'dummy-key'}),/加密/);
    h.store.crypto={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
    await h.call('preferences.save',{searchApiKey:'dummy-key'});
    assert.equal(h.store.searchSecret(),'dummy-key');
    assert.equal(h.store.snapshot().preferences.searchApiKey,undefined);
    assert.equal(h.store.snapshot().preferences.hasSearchApiKey,true);
    assert.ok(!h.store.db.prepare("SELECT value FROM preference WHERE key='searchApiKey'").get().value.includes('dummy-key'));
    await h.call('preferences.save',{searchApiKey:''});
    assert.equal(h.store.searchSecret(),'');
  }finally{h.store.close();}
});

test('one model turn cannot consume an SD catalog that it just requested',async()=>{
  const calls=[{topic:'sd_paint'},{topic:'sd_paint',skills:['Fixture']}].map((args,index)=>({
    index,id:'g'+index,type:'function',function:{name:'get_tool_guide',arguments:JSON.stringify(args)}
  }));
  const h=await harness(false,{streamSteps:[{tool_calls:calls},{content:'只看说明'}]});
  try{
    await h.send('查阅目录与说明');
    const next=h.requests.filter(x=>x.body.stream)[1].body.messages;
    assert.match(next.find(x=>x.tool_call_id==='g1').content,/先单独查阅生图目录/);
  }finally{h.store.close();}
});

function imageTool(id,name,args){
  return {tool_calls:[{index:0,id,type:'function',function:{name,arguments:JSON.stringify(args)}}]};
}
test('SD overview and LoRA prerequisites with changed arguments resolve once the image exists',async()=>{
  const image=(n)=>imageTool('i'+n,'sd_paint_png',{prompt:'landscape '+n}),
    guide=n=>imageTool('g'+n,'get_tool_guide',{topic:'sd_paint',skills:n?[String(n)]:[]});
  let attempt=0;
  const h=await harness(false,{streamSteps:[image(1),guide(0),guide(1),image(2),guide(2),image(3),{content:'图片已生成。'}],
    executeTool:async(name,args,opts)=>{
      if(name==='get_tool_guide'){opts.readLoraGuides.add('topic:sd_paint');return {ok:true,topic:'sd_paint'};}
      if(++attempt<3)return {ok:false,[attempt===1?'need_tool_guide':'need_lora_guide']:true,next_call:{arguments:{topic:'sd_paint'}}};
      return {ok:true,path:__filename,markdown:'[image fixture]'};
    }});
  try{
    const done=await h.send('画一张山水画');
    assert.equal(attempt,3);
    assert.equal(h.requests.filter(r=>r.body.stream).length,7);
    assert.match(done.content,/图片已生成/);
    assert.doesNotMatch(done.content,/更正|继续处理|任务未完成/);
  }finally{h.store.close();}
});
test('an SD guide without a successful image still triggers a retry',async()=>{
  let attempts=0;
  const h=await harness(false,{streamSteps:[imageTool('x','sd_paint_png',{prompt:'a'}),{content:'已完成'},
    imageTool('y','sd_paint_png',{prompt:'b'}),{content:'已生成'}],executeTool:async()=>{
      if(++attempts===1)return {ok:false,need_tool_guide:true,next_call:{arguments:{topic:'sd_paint'}}};
      return {ok:true,path:__filename,markdown:'[image fixture]'};
    }});
  try{
    const done=await h.send('画山');
    assert.equal(attempts,2);assert.match(done.content,/生图尚未执行/);
  }finally{h.store.close();}
});

test('a corrected file creation clears its missing-range error and delivers one card',async t=>{
  const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'delivery-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'hello.json');
  fs.writeFileSync(file,'{}');
  const edit=(id,extra)=>imageTool(id,'edit_file',{path:'hello.json',new_str:'{}',...extra});
  const h=await harness(false,{streamSteps:[edit('a',{}),edit('b',{create_if_missing:true}),{content:'文件已就绪'}],
    executeTool:async(name,args)=>require('./agent-scaffold.cjs').execEditFile(dir,JSON.parse(args),{workRoot:dir})});
  try{
    const done=await h.send('请创建 hello.json');
    assert.match(done.content,/文件已就绪/);
    assert.doesNotMatch(done.content,/更正|未完成/);
    assert.equal(done.content.split('[tool-file:').length,2);
  }finally{h.store.close();}
});

test('empty cloud response after missing guide resumes tool chain without replaying successful actions',async()=>{
  const calls=[];
  const h=await harness(false,{streamSteps:[
    imageTool('blocked','sd_paint_png',{prompt:'landscape'}),{},
    imageTool('read','get_tool_guide',{topic:'sd_paint'}),
    imageTool('done','sd_paint_png',{prompt:'landscape'}),{content:'图片已生成。'}],
    executeTool:async(name,args,opts)=>{
      calls.push(name);
      if(calls.length===1)return {ok:false,need_tool_guide:true,next_call:{name:'get_tool_guide',arguments:{topic:'sd_paint'}}};
      if(name==='get_tool_guide'){opts.readLoraGuides.add('topic:sd_paint');return {ok:true,topic:'sd_paint'};}
      return {ok:true,path:__filename,markdown:'[image fixture]'};
    }});
  try{
    const done=await h.send('画山');
    const requests=h.requests.filter(r=>r.body.stream);
    assert.match(requests[2].body.messages.at(-1).content,/next_call/);
    assert.ok(requests[2].body.tools.length);
    assert.equal(calls.length,3);
    assert.equal(calls[1],'get_tool_guide');
    assert.match(done.content,/图片已生成/);
  }finally{h.store.close();}
});

for(const action of ['vectors.remount','runtime.wake','runtime.apply'])for(const outcome of ['ready','stop','failure'])test('send during '+action+': '+outcome,async()=>{
  const h=await harness(true),gate=Promise.withResolvers();
  h.runtime.child={};
  let calls=0;
  const start=()=>{calls++;return gate.promise;};
  h.runtime.remountVectors=h.runtime.apply=start;
  if(action==='runtime.wake')h.runtime.ensureReady=()=>calls?Promise.resolve():start();
  const mount=h.call(action,{model:h.runtime.config.model}).catch(e=>e);
  try{
    const send=sessionId=>h.call('chat.send',{sessionId,text:'hello',providerId:'local'});
    if(action==='runtime.wake')h.call(action).catch(()=>{});
    await send(h.id);
    assert.equal(calls,1);
    assert.ok(h.events.some(e=>e.type==='begin'));
    assert.equal(h.requests.length,0);
    await assert.rejects(send(await h.call('session.create',{})),/槽位/);
    if(outcome==='stop')await h.call('chat.stop',h.id);
    else if(outcome==='failure')gate.reject(Error('reload failed'));
    else gate.resolve();
    for(let i=0;i<200&&!h.events.some(e=>e.type==='done');i++)await new Promise(setImmediate);
    const done=h.events.find(e=>e.type==='done');
    assert.ok(done);
    if(outcome==='ready')assert.equal(done.content,'回复正文');
    if(outcome==='failure')assert.match(done.error,/reload failed/);
    if(outcome==='stop')assert.ok(done.cancelled);
    gate.resolve();await mount;
    assert.equal(h.requests.filter(r=>r.body.stream).length,outcome==='ready'?1:0);
    assert.equal((await h.call('snapshot')).active.length,0);
  }finally{gate.resolve();await mount;h.store.close();}
});
test('image cutoff after guide reaches the image tool exactly once with closed JSON',async()=>{
  const cut=imageTool('i','sd_paint_png',{});
  cut.tool_calls[0].function.arguments='{"width":768,"prompt":"morning, '+ 'green hill, '.repeat(200);
  const submitted=[];
  const h=await harness(false,{streamSteps:[imageTool('g','get_tool_guide',{topic:'sd_paint'}),cut,{content:'图片已生成。'}],
    executeTool:async(name,args,opts)=>{
      if(name==='get_tool_guide'){opts.readLoraGuides.add('topic:sd_paint');return {ok:true,topic:'sd_paint'};}
      submitted.push(args);
      return {ok:true,path:__filename,markdown:'[image fixture]'};
    }});
  try{
    const done=await h.send('画一张山水画');
    assert.equal(submitted.length,1);
    assert.ok(submitted[0].length<=2000);
    assert.equal(JSON.parse(submitted[0]).width,768);
    assert.match(JSON.parse(submitted[0]).prompt,/^morning/);
    assert.match(done.content,/图片已生成/);
  }finally{h.store.close();}
});
test('local narration after two guide blocks retries only the image and restores normal tools',async()=>{
 const paint=i=>imageTool('p'+i,'sd_paint_png',{prompt:'lighthouse '+i});
 const guide=i=>imageTool('g'+i,'get_tool_guide',{topic:'sd_paint',skills:i?['Sky']:[]});
 let attempts=0;
 const h=await harness(true,{imageFixture:true,streamSteps:[paint(0),paint(1),guide(0),guide(1),{content:'仅口头承诺调用 sd_paint_png'},paint(2),{content:'图片已生成'}],
 executeTool:async(name,args,opts)=>{
   if(name==='get_tool_guide'){
     opts.readLoraGuides.add(JSON.parse(args).skills.length?'detail:sky':'sd_paint:overview');
     return {ok:true,topic:'sd_paint'};
   }
   if(++attempts<=2)return {ok:false,need_tool_guide:true,next_call:{arguments:{topic:'sd_paint'}}};
   return {ok:true,path:__filename,markdown:'[image fixture]'};
 }});
 try{
   const done=await h.send('画海边灯塔');
   const req=h.requests.filter(r=>r.body.stream).map(r=>r.body);
   assert.equal(attempts,3);
   assert.equal(req[5].tool_choice,'required');
   assert.deepEqual(req[5].tools.map(t=>t.function.name),['sd_paint_png']);
   assert.equal(req[6].tool_choice,'auto');
   assert.doesNotMatch(done.content,/仅口头承诺/);
 }finally{h.store.close();}
});

test('steer is delivered after the tool and before the next model call',async()=>{
  const h=await harness(false,{streamSteps:[imageTool('r','read_file',{path:'a'}),{content:'中文'}],
    executeTool:async()=>{
      await h.call('chat.queue',{id:h.id,kind:'steer',text:'用中文'});
      return {ok:true,text:'example'};
    }});
  try{
    await h.send('read file');
    const requests=h.requests.filter(x=>x.body.stream);
    assert.equal(requests[1].body.messages.at(-1).content,'用中文');
    assert.equal(h.store.session(h.id).messages.at(-1).content,'中文');
    assert.equal(h.store.queue(h.id).length,0);
  }finally{h.store.close();}
});
test('queued follow-up runs as a separate turn exactly once',async()=>{
  const h=await harness(false,{streamSteps:[{content:'one'},{content:'two'}]});
  try{
    await h.call('chat.send',{sessionId:h.id,text:'first',providerId:h.providerId});
    await h.call('chat.queue',{id:h.id,kind:'follow',text:'second'});
    for(let n=0;n<200&&h.events.filter(e=>e.type==='done').length<2;n++)await new Promise(setImmediate);
    assert.deepEqual(h.store.session(h.id).messages.map(m=>m.content),['first','one','second','two']);
    assert.equal(h.store.queue(h.id).length,0);
  }finally{h.store.close();}
});

test('stop preserves queued text until manual resume',async()=>{
  const h=await harness(false,{streamSteps:[{content:'ok'},{content:'ok'}]});
  try{
    await h.call('chat.send',{sessionId:h.id,text:'first',providerId:h.providerId});
    await h.call('chat.queue',{id:h.id,kind:'follow',text:'second'});
    await h.call('chat.stop',h.id);
    for(let i=0;i<300&&!h.events.some(x=>x.type==='done');i++)await new Promise(setImmediate);
    assert.equal(h.store.queue(h.id).length,1);
    await h.call('chat.resumeQueue',h.id);
    for(let i=0;i<300&&h.events.filter(e=>e.type==='done').length<2;i++)await new Promise(setImmediate);
    assert.equal(h.store.queue(h.id).length,0);
    assert.equal(h.store.session(h.id).messages.at(-2).content,'second');
  }finally{h.store.close();}
});

test('discovery changes the next request and dispatches the loaded tool once',async()=>{
  const calls=[];
  const h=await harness(false,{streamSteps:[imageTool('g','load_tools',{group:'files'}),
    imageTool('s','manage_files',{action:'stat',path:'.'}),{content:'done'}],
    executeTool:async name=>{calls.push(name);return {ok:true};}});
  try{
    await h.send('inspect');
    const requests=h.requests.filter(x=>x.body.stream);
    const names=i=>requests[i].body.tools.map(x=>x.function.name);
    assert.ok(names(0).includes('load_tools'));
    assert.ok(!names(0).includes('manage_files'));
    assert.ok(names(1).includes('manage_files'));
    assert.deepEqual(calls,['manage_files']);
  }finally{h.store.close();}
});

test('local web search displays references, persists across forks and keeps URLs out of model input',async()=>{
  const images=[{thumb:'https://ts1.mm.bing.net/th?id=OIP.test',url:'https://example.org/a',title:'test'}];
  const h=await harness(true,{streamSteps:[imageTool('r','web_search',{query:'test',illustrate:true}),{content:'result'}],
    executeTool:async()=>({images,results:[{title:'test'}]})});
  try{
    await h.call('chat.send',{sessionId:h.id,text:'test',providerId:h.providerId,webSearchForced:true});
    for(let i=0;i<300&&!h.events.some(e=>e.type==='done');i++)await new Promise(setImmediate);
    const req=h.requests.filter(x=>x.body.stream);
    assert.equal(req[0].body.tool_choice,'auto');
    assert.ok(req[0].body.tools.some(d=>d.function.name==='web_search'));
    assert.ok(req[0].body.tools.length>1);
    assert.equal(req[1].body.tool_choice,'auto');
    assert.ok(!JSON.stringify(req[1].body.messages).includes('mm.bing.net'));
    const last=h.store.session(h.id).messages.at(-1);
    assert.deepEqual(JSON.parse(last.web_images),images);
    const child=await h.call('session.fork',{id:h.id,messageId:last.id});
    assert.equal(h.store.session(child).messages.at(-1).web_images,last.web_images);
  }finally{h.store.close();}
});
