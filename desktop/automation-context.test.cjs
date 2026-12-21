const test=require('node:test'),assert=require('node:assert/strict');
const {Observations}=require('./lib/automation-context.cjs');
const {ToolRegistry}=require('./lib/tool-registry.cjs');
test('snapshot paging and per-turn incremental controls',()=>{
 const o=new Observations(),r={ok:true,controls:'a\nb',text_excerpt:'z'.repeat(1900)};
 const a=o.compact('desktop_gui',{},r);
 assert.equal(o.read(a.snapshot_id).next,1500);
 assert.equal(o.read(a.snapshot_id,1500).text.length,404);
 assert.equal(o.compact('desktop_gui',{},r).controls,'');
 assert.equal(o.compact('desktop_gui',{full:true},r).controls,r.controls);
 assert.equal(new Observations().read(a.snapshot_id).ok,false);
});
test('automation entry expands after use and collapses when idle',async()=>{
 const d=require('./tools.cjs').getToolDefinitions({mode:'execute',desktop_automation:true},{root:require('path').resolve('..')});
 const r=new ToolRegistry(d,async(name,raw)=>({ok:true,controls:JSON.parse(raw).action==='snapshot'?'x'.repeat(1600):'a'}));
 const schema=()=>r.definitions().find(x=>x.function.name==='browser_control').function.parameters.properties;
 assert.ok(schema().url);assert.ok(!schema().ref);
 await r.execute('browser_control','{"action":"open"}',{});
 assert.ok(schema().ref);
 assert.ok(!schema().snapshot_id);
 const snap=await r.execute('browser_control','{"action":"snapshot"}',{});
 assert.ok(schema().snapshot_id);
 const page=await r.execute('browser_control',JSON.stringify({action:'read_snapshot',snapshot_id:snap.snapshot_id,offset:1500}),{});
 assert.equal(page.text.length,100);
 for(let i=0;i<4;i++)r.advance();
 assert.ok(!schema().ref);
});

test('empty canvas waits for explicit screenshot',async()=>{
 const defs=require('./tools.cjs').getToolDefinitions({mode:'execute'},{root:require('path').resolve('..')});
 const calls=[];
 const r=new ToolRegistry(defs,async(name,raw)=>{
   const {action}=JSON.parse(raw);calls.push(action);
   return action==='screenshot'?{ok:true,_visionPreviewDataUrl:'test'}:{ok:true,controls:'',control_count:0,visual_content:true};
 });
 for(const localVision of [false,true])await r.execute('browser_control','{"action":"snapshot"}',{localVision});
 assert.deepEqual(calls,['snapshot','snapshot']);
 await r.execute('browser_control','{"action":"screenshot"}',{localVision:true});
 assert.deepEqual(calls,['snapshot','snapshot','screenshot']);
});

test('foreground actions expand on explicit request',async()=>{
 const d=require('./tools.cjs').getToolDefinitions({desktop_automation:true});
 const r=new ToolRegistry(d,async()=>({ok:true}));
 const actions=()=>r.definitions().find(x=>x.function.name==='desktop_gui').function.parameters.properties.action.enum;
 await r.execute('desktop_gui','{"action":"inspect_window"}',{});
 assert.ok(actions().includes('move_xy')&&actions().includes('click_xy'));
 assert.ok(actions().includes('type_control')&&!actions().includes('focus_window'));
 await r.execute('load_tools','{"group":"foreground"}',{});
 assert.ok(actions().includes('focus_window'));
});
test('loading all tools does not implicitly transfer desktop focus',async()=>{
 const d=require('./tools.cjs').getToolDefinitions({desktop_automation:true});
 const r=new ToolRegistry(d,async()=>({ok:true}),{stable:true});
 await r.execute('load_tools','{"group":"all"}',{});
 const focus=()=>r.execute('desktop_gui','{"action":"focus_window","window_title":"Example"}',{});
 assert.equal((await focus()).ok,false);
 await r.execute('load_tools','{"group":"foreground"}',{});
 assert.equal((await focus()).ok,true);
});
