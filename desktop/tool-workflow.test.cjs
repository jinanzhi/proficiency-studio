const test=require('node:test'),assert=require('node:assert/strict');
const {requiredGuides,toolOutcome}=require('./lib/tool-workflow.cjs');
const {executeTool,getToolDefinitions,getToolGuide}=require('./tools.cjs');
const {formatToolTrace}=require('./lib/tool-protocol.cjs');
test('Python imports and plain scripts need no guide',()=>{
 assert.deepEqual(requiredGuides('run_python',{code:'from office_kit import WordDoc\nimport matplotlib.pyplot as plt'}),[]);
 assert.deepEqual(requiredGuides('run_python',{code:'print(1+1)'}),[]);
 assert.deepEqual(requiredGuides('read_file',{path:'x'}),[]);
});
test('Python guidance can be loaded independently',async()=>{
 const reads=new Set(),ctx={root:require('node:path').resolve(__dirname,'..'),builtinTools:{run_python:true},readLoraGuides:reads};
 assert.deepEqual(requiredGuides('run_python',{code:'import office_kit'}),[]);
 const guide=await executeTool('get_tool_guide',{topic:'office'},ctx);assert.equal(guide.ok,true);assert.ok(reads.has('topic:office'));
});
test('automation-only configuration offers reachable browser guidance before mutations',async()=>{
 const config={generate_image:false,run_python:false,local_agent:false,desktop_automation:true};
 const defs=getToolDefinitions(config);assert.ok(defs.find(x=>x.function.name==='get_tool_guide').function.parameters.properties.topic.enum.includes('browser'));
 const result=await executeTool('browser_control',{action:'eval_js',script:'1'},{builtinTools:config,readLoraGuides:new Set()});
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

test('Module names never override script execution',()=>{
  const routes=code=>requiredGuides('run_python',{code});
  assert.deepEqual(routes('print("import office_kit") # import audio_kit'),[]);
  assert.deepEqual(routes('import docx, openpyxl, pptx'),[]);
  assert.ok(!routes('from creative_kit import build_forma_model').includes('cad_3d'));
  assert.deepEqual(routes('import blender_bridge'),[]);
  assert.deepEqual(routes('import creative_kit as kit\nkit.check_godot_project(".")'),[]);
  assert.equal(toolOutcome(undefined),'failed');
});

test('only standalone named protocol calls execute',()=>{
 const {extractLeakedToolCalls:parse}=require('./lib/tool-protocol.cjs');
 const allowed=['sd_paint_png'];
 const call=JSON.stringify({tool:allowed[0],args:{prompt:'x',width:512}});
 assert.equal(parse(call,allowed).toolCalls.length,1);
 assert.equal(parse('<tool_call>'+call+'</tool_call>',allowed).toolCalls.length,1);
 for(const sample of [JSON.stringify({tool:allowed[0],args:[]}),JSON.stringify({name:allowed[0]}),'Example '+call,JSON.stringify({prompt:'x',width:512}),String.fromCharCode(96).repeat(3)+call])assert.equal(parse(sample,allowed),null);
});
