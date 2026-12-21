'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {AgentCore}=require('./lib/agent-core.cjs');
const {ToolRegistry}=require('./lib/tool-registry.cjs');
const {providerFor}=require('./lib/provider.cjs');
const tools=require('./tools.cjs');
const fresh=opts=>new AgentCore({signal:new AbortController().signal,...opts});
const call=name=>({function:{name}});
test('model loads a group without intent classification; disabled tools stay unavailable',async()=>{
  const defs=tools.getToolDefinitions({desktop_automation:false});
  const r=new ToolRegistry(defs,async n=>n);
  const active=()=>r.definitions().map(t=>t.function.name);
  assert.ok(active().includes('load_tools'));
  assert.ok(!active().includes('manage_files'));
  await assert.rejects(r.execute('manage_files','{}',{}));
  await r.execute('load_tools','{"group":"files"}',{});
  assert.equal(await r.execute('manage_files','{}',{}),'manage_files');
  await r.execute('load_tools','{"group":"all"}',{});
  assert.ok(!active().includes('desktop_gui'));
  assert.ok(!active().includes('browser_control'));
  const all=new ToolRegistry(defs,async()=>{},{full:true});
  assert.deepEqual(all.definitions(),defs);
});
test('reads overlap with a three-task ceiling and writes remain barriers',async()=>{
  const registry=new ToolRegistry(['web_search','edit_file'].map(call),async()=>{});
  const agent=fresh({registry});
  let pending=0,peak=0;
  const order=[];
  const jobs=['web_search','web_search','web_search','web_search','edit_file','web_search'].map((name,id)=>({...call(name),id}));
  const run=async tc=>{
    peak=Math.max(peak,++pending);
    await new Promise(r=>setTimeout(r,6-tc.id));
    pending--;return tc.id;
  };
  for await(const {tc,prefetched} of agent.schedule(jobs,run)){
    if(prefetched)order.push(prefetched.value);
    else {assert.equal(pending,0);order.push(tc.id);}
  }
  assert.equal(peak,3);
  assert.deepEqual(order,[0,1,2,3,4,5]);
});
test('useful work can exceed sixteen turns; identical outputs and time cap trigger final response',async()=>{
  const a=fresh();let n=0;
  await a.run(({index})=>{n++;a.result('read_file',String(index),{ok:true});return index===21;});
  assert.equal(n,22);
  const b=fresh();
  await b.run(()=>{b.result('read_file','{}',{ok:true});});
  assert.equal(b.reason,'stall');
  let time=0;
  const c=fresh({now:()=>time++,timeout:3});
  await c.run(()=>{});
  assert.equal(c.reason,'time');
});
test('agent events and cancellation work without Electron',async()=>{
  const controller=new AbortController(),a=fresh({signal:controller.signal}),events=[];
  for(const e of ['start','round','end'])a.on(e,()=>events.push(e));
  await assert.rejects(a.run(()=>{controller.abort();}),{name:'AbortError'});
  assert.deepEqual(events,['start','round','end']);
});
test('local and remote providers use common transport, cancellation and separate credentials',async()=>{
  for(const local of [true,false]){
    const signal=new AbortController().signal;
    const p=providerFor({local,signal,connection:{base:'http://fixture/v1/',model:'m',key:local?'':'demo'},
      request:(_,url,options)=>({url,options}),stream:o=>o.post({messages:[]})});
    const {url,options}=await p.stream({});
    assert.equal(url,'http://fixture/v1/chat/completions');
    assert.equal(options.signal,signal);
    assert.equal(JSON.parse(options.body).cache_prompt,local?true:undefined);
    assert.equal(options.headers.authorization,local?undefined:'Bearer demo');
  }
});

test('search is available and painting becomes visible after the SD guide',()=>{
  const defs=tools.getToolDefinitions({generate_image:true,web_search:true});
  const r=new ToolRegistry(defs,async()=>{});
  const names=()=>r.definitions().map(d=>d.function.name);
  assert.ok(names().includes('web_search'));
  r.acceptGuides(new Set(['office']));
  assert.ok(!names().includes('sd_paint_png'));
  assert.match(tools.toolSystemPrompt({},'','',{definitions:r.definitions()}),/sd_paint/);
  r.acceptGuides(new Set(['sd_paint:overview']));
  assert.ok(names().includes('sd_paint_png'));
});

test('reference images skip unrelated hits, reject foreign thumbnails and interleave subjects',async()=>{
  const {searchImages}=require('./lib/search-images.cjs');
  const hit=(t,id,host='ts1.mm.bing.net')=>' m="'+JSON.stringify({t,turl:'https://'+host+'/th?id=OIP.'+id,purl:'https://example.org/'+id}).replaceAll('"','&quot;')+'"';
  const get=async u=>({ok:true,text:async()=>hit('irrelevant','x')+hit('planet','bad','invalid.org')+hit('planet','a')+hit('planet','b')+hit('moon','c')});
  const rows=await searchImages(['planet','moon'],get,s=>s.replaceAll('&quot;','"'));
  assert.deepEqual(rows.map(x=>x.title),['planet','moon']);
  assert.deepEqual(await searchImages(['planet'],async()=>{throw Error('offline');},s=>s),[]);
});

test('reference strip displays separate sources and removes broken or tiny previews',()=>{
  const js=require('node:fs').readFileSync(require('node:path').join(__dirname,'workspace.js'),'utf8');
  const fn=js.slice(js.indexOf('function showWebImages'),js.indexOf('function renderMessages'));
  let strip,opened;
  class Element{
    children=[];
    append(...nodes){for(const n of nodes){this.children.push(n);n.parent=this;}}
    remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
    setAttribute(){}
  }
  const host={querySelector:s=>s==='.content'?{before:g=>strip=g}:null};
  const show=require('node:vm').runInNewContext(fn+';showWebImages',{URL,CSS:{escape:v=>v},Image:Element,document:{querySelector:()=>host,createElement:()=>new Element()},guarded:f=>f,tr:x=>x,api:(_,url)=>opened=url});
  show({id:'m',web_images:JSON.stringify([1,2,3,4].map(i=>({thumb:'https://ts1.mm.bing.net/th?id=OIP.'+i,title:'example',url:'https://example.org/'+i})))});
  strip.children[3].children[0].onerror();
  Object.assign(strip.children[2].children[0],{naturalHeight:32,naturalWidth:30}).onload();
  assert.equal(strip.children.length,2);
  strip.children[1].onclick();
  assert.equal(opened,'https://example.org/2');
});
