const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Bridge,parse,prompt}=require('./lib/gemini-web.cjs');
const {providerFor}=require('./lib/provider.cjs');
test('Gemini Web transports one job once and delivers tool results without a local model',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'gemini-web-'));
 const bridge=new Bridge(root,0);
 t.after(()=>{bridge.close();fs.rmSync(root,{recursive:true,force:true});});
 await bridge.start();
 assert.equal(JSON.parse(fs.readFileSync(path.join(bridge.dir,'manifest.json'))).manifest_version,3);
 const post=(p,data={},key=bridge.key)=>fetch('http://127.0.0.1:'+bridge.port+p,{method:'POST',headers:{authorization:'Bearer '+key},body:JSON.stringify(data)});
 const ctrl=new AbortController(),api=providerFor({connection:{protocol:'gemini-web',bridge},signal:ctrl.signal});
 const tools=[{function:{name:'search_files'}}],messages=[{role:'user',content:'列目录'}];
 const first=api.stream({messages,options:{tools}});
 assert.equal((await post('/take-temporary',{},'bad')).status,403);
 assert.notEqual((await post('/take')).status,200);
 const job=await (await post('/take-temporary')).json();
 assert.match(job.input,/列目录/);
 assert.deepEqual(await (await post('/take-temporary')).json(),{});
 await assert.rejects(bridge.ask('other'),/上一条/);
 assert.equal((await post('/done',{id:'stale'})).status,409);
 await post('/done',{id:job.id,text:'{"tool":"search_files","args":{}}'});
 const res=await first;
 assert.equal(res.toolCalls[0].function.name,'search_files');
 messages.push({role:'assistant',tool_calls:res.toolCalls},{role:'tool',content:'["sample.txt"]'});
 const next=api.stream({messages,options:{tools}});
 const second=await (await post('/take-temporary')).json();
 assert.match(second.input,/sample.txt/);
 await post('/done',{id:second.id,text:'找到 sample.txt'});
 assert.equal((await next).content,'找到 sample.txt');
 const abort=api.post({messages});
 await post('/take-temporary');ctrl.abort();await assert.rejects(abort,/abort/i);
 assert.equal(bridge.job,null);
});
test('Gemini Web preserves prose and rejects unsupported attachments',()=>{
 assert.deepEqual(parse('{"tool":"not_available","args":{}}').toolCalls,[]);
 assert.throws(()=>prompt([{role:'user',content:[{type:'image_url'}]}]),/文字/);
});
test('Gemini Web content script fills, sends and reads a simulated page',()=>{
 const vm=require('node:vm'),ctx={importScripts(){},chrome:{action:{onClicked:{addListener(){}}},runtime:{onInstalled:{addListener(){}}}},location:{origin:'https://gemini.google.com'}};
 const box={focus(){},innerText:'',getClientRects:()=>[1]},button={getClientRects:()=>[1],getAttribute:()=>null,click(){this.clicked=true;}};
 let mode='开启临时对话';
 const toggle={getClientRects:()=>[1],getAttribute:()=>mode,click(){mode='关闭临时对话';}};
 ctx.document={execCommand:(a,b,value)=>box.innerText=value,querySelectorAll:s=>s.startsWith('button[aria-label]')?[toggle]:s.startsWith('rich-textarea')?[box]:s.startsWith('button.send')?[button]:s==='model-response'?[{querySelector:()=>({innerText:'你好'})}]:[]};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'lib/gemini-worker.js'),'utf8'),ctx);
 assert.equal(ctx.page('fill','hello').filled,undefined);
 assert.equal(box.innerText,'');
 assert.ok(ctx.page('prepare').switching);
 assert.ok(ctx.page('verify').ready);
 assert.ok(ctx.page('fill','hello').filled);
 mode='开启临时对话';
 assert.ok(ctx.page('send').error);
 assert.ok(!button.clicked);
 mode='关闭临时对话';
 assert.throws(()=>ctx.page('fill','overwrite'),/草稿/);
 assert.ok(ctx.page('send').sent&&button.clicked);
 assert.equal(ctx.page('read').text,'你好');
});


test('only an exact continuation in the same session gets a delta',async()=>{
 const jobs=[],bridge={ask:async(input,signal,job)=>{jobs.push(job);return 'OK';}};
 const messages=[{role:'user',content:'first'}];
 const send=sessionId=>providerFor({connection:{protocol:'gemini-web',bridge,sessionId}}).stream({messages,options:{}});
 await send('a');
 messages.push({role:'assistant',content:'OK'},{role:'user',content:'second'});
 await send('a');
 assert.equal(jobs[1].delta,'user: second');
 assert.equal(jobs[1].resume,jobs[0].key);
 messages.push({role:'assistant',content:'OK'},{role:'user',content:'third'});
 messages[0].content='edited';
 await send('a');
 assert.equal(jobs[2].resume,null);
 messages.push({role:'assistant',content:'OK'},{role:'user',content:'fourth'});
 await send('b');
 assert.equal(jobs[3].resume,null);
});

test('Gemini requests route images to workspace and keep native tools off',()=>{
 const p=prompt([{role:'user',content:'画图'}],[{function:{name:'sd_paint_png'}}]);
 assert.match(p,/不调用 Gemini 自带工具/);
 assert.match(p,/工作台展示图片和文件/);
 assert.match(p,/sd_paint_png/);
 assert.match(prompt([]),/只回复文字/);
});
test('Gemini isolates calls in an unfocused minimized window',async()=>{
 const vm=require('node:vm'),created=[],reports=[];
 const windows=[{id:7,incognito:true},{id:8,incognito:false}];
 const chrome={windows:{update:async()=>{},get:async()=>({state:'minimized',tabs:[{id:10,url:'https://gemini.google.com/app'}]}),create:async opts=>{created.push(opts);return {id:8,tabs:[{id:10}]}}},tabs:{update:async()=>{},create:async opts=>{created.push(opts);return {id:10}},get:async()=>({windowId:8,url:'https://gemini.google.com/app',status:'complete'})},scripting:{executeScript:async()=>[{result:{error:'stop'}}]},action:{onClicked:{addListener(){}}},runtime:{onInstalled:{addListener(){}}}};
 const ctx={chrome,importScripts(){},setTimeout:f=>f()};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'lib/gemini-worker.js'),'utf8'),ctx);
 ctx.post=async(route,msg)=>reports.push(msg);
 await ctx.run({id:'1'});
 assert.equal(created.length,1);
 assert.equal(created[0].focused,false);
 assert.equal(created[0].state,'minimized');
 assert.equal(created[0].type,'normal');
});


test('manually restored windows stay visible and detached tabs are not closed',async()=>{
 const vm=require('node:vm'),removed=[];
 const chrome={tabs:{get:async()=>({windowId:8}),remove:async id=>removed.push(id)},action:{onClicked:{addListener(){}}},runtime:{onInstalled:{addListener(){}}}};
 const ctx=vm.createContext({chrome,importScripts(){}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'lib/gemini-worker.js'),'utf8'),ctx);
 vm.runInContext('currentPage={windowId:5,id:2}',ctx);
 await ctx.release();
 assert.deepEqual(removed,[]);
});

test('Gemini native image is bound to the active job and saved in its session',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'gemini-img-'));
 const bridge=new Bridge(root,0);
 t.after(()=>{bridge.close();fs.rmSync(root,{recursive:true,force:true});});
 await bridge.start();
 const post=(p,data={})=>fetch('http://127.0.0.1:'+bridge.port+p,{method:'POST',headers:{authorization:'Bearer '+bridge.key},body:JSON.stringify(data)});
 const api=providerFor({connection:{protocol:'gemini-web',bridge,sessionId:'orange'}});
 const pending=api.stream({messages:[{role:'user',content:'orange'}],options:{}});
 const {id}=await (await post('/take-temporary')).json();
 const sharp=require('sharp');
 const data=(await sharp({create:{width:32,height:20,channels:3,background:'#ffaa00'}}).png().toBuffer()).toString('base64');
 assert.equal((await post('/image',{id:'stale',data})).status,409);
 assert.equal((await post('/image',{id,data})).status,200);
 await post('/done',{id,text:'ready'});
 const result=await pending;
 const [url]=result.nativeImages;
 assert.ok(result.content.includes('![Gemini]('+url+')'));
 const file=decodeURIComponent(url.slice('local-file://'.length));
 assert.equal(path.dirname(file),path.join(root,'data','tool_outputs','sessions','orange','images'));
 assert.equal((await sharp(file).metadata()).width,32);
});
