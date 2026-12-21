'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createTurn}=require('./lib/tool-workflow.cjs');
const {inputAllowance,compactRound}=require('./context-manager.cjs');
const {Runtime}=require('./runtime.cjs');
const {getToolDefinitions,toolSystemPrompt}=require('./tools.cjs');
const policy=require('./launch-policy.js');
function temp(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
test('network-only tools never advertise unavailable suites',()=>{
  const cfg={web_search:true,local_agent:false,run_python:false,attachment_reader:false,generate_image:false,desktop_automation:false,render_svg:false};
  const definitions=getToolDefinitions(cfg);
  assert.deepEqual(definitions.map(x=>x.function.name),['web_search','fetch_webpage']);
  assert.equal(toolSystemPrompt(cfg,'','',{definitions}),'');
  assert.doesNotMatch(toolSystemPrompt(cfg,'','',{definitions,webSearchForced:true}),/guide|office|sd_paint|python/);
});
test('failed edits are reconciled by normalized target and intended content',()=>{
  const turn=createTurn(process.cwd());
  const a={path:'one.json',new_str:'{}'};
  turn.record('edit_file',a,{ok:false,error:'bad range'});
  for(const other of [{...a,path:'two.json'},{...a,new_str:'[]'}])turn.record('edit_file',other,{ok:true});
  assert.equal(turn.failures.size,1);
  turn.record('edit_file',{...a,path:'./one.json',create_if_missing:true},{ok:true});
  assert.equal(turn.failures.size,0);
});
test('different argument ordering is harmless and approval denials remain visible',()=>{
  const turn=createTurn(process.cwd());
  turn.record('read_file',{path:'a',start:1},{error:'missing'});
  turn.record('read_file',{start:1,path:'a'},{ok:true});
  assert.equal(turn.failures.size,0);
  turn.record('run_shell',{command:'demo'},{denied:true});
  turn.record('run_shell',{command:'demo'},{ok:true});
  assert.equal(turn.failures.size,1);
});
test('guide recovery resets only after completion and does not spend image retries',()=>{
  const turn=createTurn('.');
  const guide={need_tool_guide:true,next_call:{arguments:{topic:'desktop'}}};
  turn.guide('desktop_gui','{}','a',guide,new Set());
  assert.ok(turn.retry('guide',1));
  assert.ok(!turn.retry('guide',1));
  assert.ok(turn.retry('image',1));
  turn.guide('browser_control','{}','b',{ok:true},new Set());
  assert.equal(turn.pending.size,1);
  turn.guide('desktop_gui','{}','c',{ok:true},new Set(['topic:desktop']));
  assert.equal(turn.pending.size,0);
  assert.ok(turn.retry('guide',1));
  assert.ok(!turn.retry('image',1));
});
test('round budgets include image inputs and call arguments and preserve active guide and latest results',()=>{
  assert.equal(inputAllowance(8192,1024,512),6528);
  const message={role:'tool',tool_call_id:'x',content:JSON.stringify({path:'a',text:'a'.repeat(6000)})};
  const base=[{role:'assistant',tool_calls:[{id:'x'}]},message,{...message,tool_call_id:'guide'},
    {role:'assistant',tool_calls:[{id:'y'}]},{...message,tool_call_id:'y'}];
  const ids=new Set(['guide']);
  assert.equal(compactRound(base,7000,ids,true),base);
  for(const extra of [{role:'user',content:[{type:'image_url'}]},{role:'assistant',tool_calls:[{arguments:'a'.repeat(9000)}]}]){
    const out=compactRound([extra,...base],7000,ids,true);
    assert.equal(JSON.parse(out[2].content).path,'a');
    assert.ok(JSON.parse(out[2].content).truncated);
    assert.equal(out[3],base[2]);assert.equal(out[5],base[4]);
    assert.equal(JSON.parse(message.content).text.length,6000);
  }
});
test('inventory refreshes on resource changes and avoids repeated full scans',async t=>{
  const r=new Runtime(temp(t));r.health=async()=>({online:false});
  let stamp=0,count=0;
  r.inventoryStamp=()=>stamp;
  r.scanInventory=()=>({count:++count});
  await r.status();r.inventory.checked=0;
  assert.equal((await r.status()).count,1);
  stamp++;r.inventory.checked=0;
  assert.equal((await r.status()).count,2);
  r.inventory.time=0;r.inventory.checked=0;
  assert.equal((await r.status()).count,3);
});
test('actual settings are bound to the running process, not unsaved preferences',async t=>{
  const r=new Runtime(temp(t));r.health=async()=>({online:false});
  r.child={};r.loadedBase={child:r.child,launch:{ubatch:128}};
  assert.equal((await r.status()).activeLaunch.ubatch,128);
  r.child={};assert.equal((await r.status()).activeLaunch,null);
});
test('memory preview and launch limits honor low memory, threshold and opt out',()=>{
  const cfg={context:65537,ubatchSize:512};
  assert.deepEqual(policy(cfg,true,4095),{ubatch:128,skipDraft:true});
  assert.deepEqual(policy({...cfg,context:65536},true,4095),{ubatch:256,skipDraft:false});
  assert.deepEqual(policy({...cfg,memorySaver:false},true,4095),{ubatch:512,skipDraft:false});
});
test('shared import never replaces prior files or leaves temporary files',async t=>{
  const root=temp(t),dir=path.join(root,'in'),file=path.join(root,'demo.gguf');
  const copy=require('./lib/import-gguf.cjs');
  fs.writeFileSync(file,'invalid');
  await assert.rejects(copy(file,dir),/GGUF/);
  fs.writeFileSync(file,'GGUF1');await copy(file,dir);
  fs.writeFileSync(file,'GGUF2');await assert.rejects(copy(file,dir),/已存在/);
  assert.deepEqual(fs.readdirSync(dir),['demo.gguf']);
  assert.equal(fs.readFileSync(path.join(dir,'demo.gguf'),'utf8'),'GGUF1');
});

test('image tag correction followed by guide and success leaves no stale failure',()=>{
 const turn=createTurn('.');
 turn.record('generate_image',{prompt:'示例'},{ok:false,rewrite_tags:true,error:'translate'});
 turn.record('generate_image',{prompt:'example'},{need_lora_guide:true});
 turn.record('generate_image',{prompt:'corrected'},{ok:true});
 assert.equal(turn.failures.size,0);
});
