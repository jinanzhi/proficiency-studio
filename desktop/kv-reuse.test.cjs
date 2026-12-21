const test=require('node:test'),assert=require('node:assert/strict');
const {compactToolResult}=require('./lib/tool-protocol.cjs');
const {ToolRegistry}=require('./lib/tool-registry.cjs');
const {streamAnswer}=require('./chat-stream.cjs');
const {vectorPayload}=require('./runtime.cjs');
test('compact file hits preserve path, handle, lines and truncation flags',()=>{
 const raw={ok:true,partial:true,matches:[1,4,8].map(line=>({line,path:'nested/foo',file_id:'f3',snippet:'same'}))};
 const r=compactToolResult('search_files',raw);
 assert.deepEqual(r.files,[{path:'nested/foo',file_id:'f3',lines:'1: same\n4: same\n8: same'}]);
 assert.equal(r.partial,true);assert.equal(raw.matches.length,3);
 raw.matches[0].extra=true;assert.equal(compactToolResult('search_files',raw),raw);
});
test('local tools keep a stable prefix and respect memory pressure',async()=>{
 const t=require('./tools.cjs');
 const r=new ToolRegistry(t.getToolDefinitions({local_agent:true,run_python:true},{root:require('path').resolve('..')}),()=>{});
 const names=()=>r.definitions().map(d=>d.function.name);
 const before=names();await r.execute('load_tools','{"group":"files"}',{});
 const after=names();assert.ok(after.includes('manage_files'));
 assert.deepEqual(before.slice(0,4),after.slice(0,4));
 for(let i=0;i<5;i++)r.advance(true);
 assert.deepEqual(names(),after);r.advance();assert.ok(!names().includes('manage_files'));
});
test('prompt progress never becomes message content or leaks into external requests',async()=>{
 for(const local of [true,false]){
  const stats={total:900,cache:700,processed:800},seen=[];
  const result=await streamAnswer({messages:[],options:{},local,onDelta:()=>{},onPromptProgress:p=>seen.push(p),
   post:async body=>{assert.equal(body.return_progress,local?true:undefined);return new Response('data: '+JSON.stringify({prompt_progress:stats,choices:[]})+'\ndata: {"choices":[{"delta":{"content":"ok"}}]}\ndata: [DONE]\n')}});
  assert.equal(result.content,'ok');assert.deepEqual(seen,[stats]);
 }
});
test('hot vectors preserve CLI order, unit scales and projection range',()=>{
 assert.deepEqual(vectorPayload(['--cvec-mode','project-style','--control-vector-layer-range','1','39','--control-vector','a','--control-vector-scaled','b','-0.2']),{mode:'project-style',start:1,end:39,vectors:[{file:'a',scale:1},{file:'b',scale:-.2}]});
 assert.deepEqual(vectorPayload([]).vectors,[]);
});
test('applying sliders uses one live process and skips unchanged vectors',async t=>{
 const {Runtime}=require('./runtime.cjs'),path=require('node:path'),http=require('node:http');
 const child={},model='model.gguf',received=[];
 const srv=http.createServer(async(req,res)=>{
   let body='';for await(const chunk of req)body+=chunk;
   received.push([req.url,JSON.parse(body)]);
   res.end('{"success":true}');
 });
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 t.after(()=>srv.close());
 const base={child,settings:{},vectorKey:'test',source:path.join(__dirname,'models',model),contextSize:8192,port:srv.address().port};
 let args=['--control-vector-scaled',__filename,'-0.25'];
 const rt={root:__dirname,child,loadedBase:base,config:{model},ensureReady:async()=>{},stemSettings:()=>null,buildServerArgs:()=>args,kvNotice:''};
 for(let i=0;i<2;i++)await Runtime.prototype.remountVectors.call(rt,model);
 assert.equal(received.length,1);assert.equal(received[0][0],'/control-vectors');
 assert.equal(received[0][1].config.vectors[0].scale,-.25);assert.equal(base.clean,false);
 args=[];await Runtime.prototype.remountVectors.call(rt,model);
 assert.equal(received.length,2);assert.deepEqual(base.vectorFiles,[]);assert.ok(base.clean);
});

test('stable local discovery survives navigation, page reads, approvals and expiry',async()=>{
 const t=require('./tools.cjs');
 const defs=t.getToolDefinitions({mode:'execute',desktop_automation:true,view_image:true,attachment_reader:false,web_search:true,generate_image:true});
 const r=new ToolRegistry(defs,async()=>({ok:true,controls:'',control_count:0}),{stable:true});
 const before=r.definitions();
 r.acceptGuides(new Set(['sd_paint:overview']));
 assert.deepEqual(r.definitions(),before);
 for(const name of ['browser_control','desktop_gui','view_image','read_file','fetch_webpage','show_file','manage_files']){
   assert.ok(before.some(d=>d.function.name===name),name);
   await r.execute(name,JSON.stringify({action:'snapshot'}),{});
   r.advance(false);
   assert.deepEqual(r.definitions(),before);
 }
 assert.ok(!before.find(d=>d.function.name==='desktop_gui').function.parameters.properties.foreground);
});
test('unchanged results reference only matching reads in the same prompt',()=>{
 const {reuseReads,promptStats}=require('./lib/kv-round.cjs');
 const pair=(id,value,name='read_file')=>[{role:'assistant',tool_calls:[{id,function:{name,arguments:'{}'}}]},{role:'tool',tool_call_id:id,content:JSON.stringify({ok:true,data:value.repeat(700)})}];
 const src=[...pair('a','A'),...pair('b','A'),...pair('c','B'),...pair('d','B','run_python')];
 const out=reuseReads(src);
 assert.equal(JSON.parse(out[3].content).same_as,'a');
 assert.ok(src[3].content.length>600);
 assert.equal(out[5],src[5]);assert.equal(out[7],src[7]);
 assert.deepEqual(reuseReads(src.slice(2)),src.slice(2));
 assert.deepEqual(promptStats({total:605,cache:600,processed:604}),{total:605,cache:600,done:4,fresh:5});
 assert.equal(promptStats({total:1,cache:2,processed:2}),undefined);
});
test('changed vector invalidates and removes a saved prompt',async()=>{
 const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'slot-test-')),child={pid:1};
 fs.writeFileSync(path.join(dir,'test.bin'),'data');
 const r={child,config:{},loadedBase:{child,settings:{},slot:{launch:'a'},stamp:'new'}};
 assert.equal(await require('./lib/kv-transfer.cjs').restore(r,{dir,filename:'test.bin',launch:'a',stamp:'old'}),false);
 assert.equal(fs.existsSync(dir),false);
});

test('local tool loops budget only the new suffix after measured vision input',async()=>{
 const {AgentCore}=require('./lib/agent-core.cjs');
 const sent=[];
 const core=new AgentCore({signal:new AbortController().signal,provider:{stream:({messages,onPromptProgress})=>{
   sent.push(messages);onPromptProgress({total:1800,cache:0,processed:1800});
 }}});
 const run=(messages,promptLimit=6000)=>core.sample({messages,local:true,budget:5200,promptLimit,vision:true,guideIds:new Set(),options:{}});
 const tool={role:'tool',content:'x'.repeat(3000)},call={role:'assistant',tool_calls:[{id:'a'}]};
 const base=[tool,{role:'user',content:[{type:'image_url'}]},call];
 await run(base);
 const next=[...base,{role:'tool',content:'y'.repeat(1600)},call];
 await run(next);
 assert.equal(sent[1][0],tool);
 await run(next,1900);
 assert.notEqual(sent[2][0],tool);
 await run([...next,{role:'tool',content:'ok'}]);
 assert.equal(sent[3][0],sent[2][0]);
 await run([{...tool},...next.slice(1)]);
 assert.notEqual(sent[4][0],tool);
});
