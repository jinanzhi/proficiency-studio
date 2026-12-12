const test=require('node:test'),assert=require('node:assert/strict');
const {requiredGuides,toolOutcome}=require('./lib/tool-workflow.cjs');
const {executeTool,getToolDefinitions,getToolGuide}=require('./tools.cjs');
const {formatToolTrace}=require('./lib/tool-protocol.cjs');
test('Python module routing and plain scripts remain distinct',()=>{
 assert.deepEqual(requiredGuides('run_python',{code:'from office_kit import WordDoc\nimport matplotlib.pyplot as plt'}),['office','chart']);
 assert.deepEqual(requiredGuides('run_python',{code:'print(1+1)'}),[]);
 assert.deepEqual(requiredGuides('read_file',{path:'x'}),[]);
});
test('Python guide gate precedes script execution and records the loaded topic',async()=>{
 const reads=new Set(),ctx={root:require('node:path').resolve(__dirname,'..'),builtinTools:{run_python:true},readLoraGuides:reads};
 const blocked=await executeTool('run_python',{code:'import office_kit\nraise Exception("must not execute")'},ctx);
 assert.equal(blocked.need_tool_guide,true);assert.equal(blocked.next_call.arguments.topic,'office');
 const guide=await executeTool('get_tool_guide',{topic:'office'},ctx);assert.equal(guide.ok,true);assert.ok(reads.has('topic:office'));
});
test('automation-only configuration offers reachable browser guidance before mutations',async()=>{
 const config={generate_image:false,run_python:false,local_agent:false,desktop_automation:true};
 const defs=getToolDefinitions(config);assert.ok(defs.find(x=>x.function.name==='get_tool_guide').function.parameters.properties.topic.enum.includes('browser'));
 const result=await executeTool('browser_control',{action:'click',ref:'b1'},{builtinTools:config,readLoraGuides:new Set()});
 assert.equal(result.need_tool_guide,true);assert.equal(result.next_call.arguments.topic,'browser');
 assert.equal(getToolGuide('browser').ok,true);
 assert.deepEqual(requiredGuides('browser_control',{action:'snapshot'}),[]);
});
test('outcome and trace do not mistake failure, refusal or prerequisite for success',()=>{
 for(const r of [{ok:false},{error:'failed'},{exitCode:2}])assert.equal(toolOutcome(r),'failed');
 assert.equal(toolOutcome({denied:true,error:'declined'}),'denied');assert.equal(toolOutcome({ok:false,need_tool_guide:true}),'guide');assert.equal(toolOutcome({exitCode:0}),'success');
 assert.match(formatToolTrace('run_python',{}, {exitCode:2}),/失败/);
 assert.match(formatToolTrace('run_python',{}, {ok:false,need_tool_guide:true}),/尚未执行/);
});

test('Python routing ignores literals and recognizes CAD and raw Office modules',()=>{
  const routes=code=>requiredGuides('run_python',{code});
  assert.deepEqual(routes('print("import office_kit") # import audio_kit'),[]);
  assert.deepEqual(routes('import docx, openpyxl, pptx'),['office']);
  assert.deepEqual(routes('from creative_kit import build_forma_model'),['cad_3d']);
  assert.deepEqual(routes('import creative_kit as kit\nkit.check_godot_project(".")'),['godot']);
  assert.equal(toolOutcome(undefined),'failed');
});
