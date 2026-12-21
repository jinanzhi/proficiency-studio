const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {requiredGuides}=require('./lib/tool-workflow.cjs');
const {previewGlb}=require('./lib/glb-preview.cjs');

test('Shape guide is available on demand',async t=>{
  const args={code:'from shape_bridge import generate_3d'};
  assert.deepEqual([...requiredGuides('run_python',args)],[]);
  const {executeTool}=require('./tools.cjs');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'shape-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  installShape(root);
  const ctx={root,readLoraGuides:new Set()};
  assert.match((await executeTool('get_tool_guide',{topic:'shape'},ctx)).content,/generate_3d/);
  assert.ok(ctx.readLoraGuides.has('topic:shape'));
});
test('GLB viewer rejects renamed text files',()=>{
  assert.throws(()=>previewGlb('.',__filename),/Invalid GLB/);
});
test('GLB viewer isolates scene data and blocks network',t=>{
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'glb-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const f of ['build/three.min.js','examples/js/loaders/GLTFLoader.js','examples/js/controls/OrbitControls.js']){
    const p=path.join(root,'apps/glb-viewer',f);
    fs.mkdirSync(path.dirname(p),{recursive:true});
    fs.writeFileSync(p,'');
  }
  const data=Buffer.alloc(48);
  data.write('glTF');data.writeUInt32LE(2,4);data.writeUInt32LE(data.length,8);
  data.write('</script><script>bad()',20);
  const file=path.join(root,'sample.glb');
  fs.writeFileSync(file,data);
  const {html}=previewGlb(root,file);
  assert.match(html,/connect-src blob: data:/);
  assert.doesNotMatch(html,/bad\(\)/);
});

test('3D tool requires an installed engine, Python and write access',async t=>{
  const {executeTool,getToolDefinitions}=require('./tools.cjs');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'shape-route-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const visible=opts=>getToolDefinitions(opts,{root}).some(d=>d.function.name==='generate_3d');
  assert.equal(visible({}),false);
  installShape(root);
  assert.ok(visible({}));
  const schema=getToolDefinitions({},{root}).find(d=>d.function.name==='generate_3d').function.parameters.properties;
  assert.equal(schema.quality,undefined);
  assert.equal(schema.engine,undefined);
  assert.equal(visible({run_python:false}),false);
  assert.equal(visible({mode:'readonly'}),false);
  const ctx={root,sessionAttachmentIds:['a','b'],currentAttachmentIds:['a','b'],
    attachments:{store:{db:{prepare:()=>({get:id=>({mime:'image/png',name:id+'.png',file:path.join(root,id)})})}}}};
  const call=args=>executeTool('generate_3d',args,ctx);
  await assert.rejects(call({}),/Multiple images/);
  await assert.rejects(call({attachment_id:'other'}),/Unknown attachment/);
  ctx.currentAttachmentIds=['a'];
  await assert.rejects(call({attachment_id:'a.png'}),/Select an image/);
  await assert.rejects(call({attachment_id:'other'}),/Unknown attachment/);
});
test('3D result tells model file is displayed without echoing disk path',()=>{
  const {compactToolResult}=require('./lib/tool-protocol.cjs');
  const r=compactToolResult('generate_3d',{ok:true,files:[{name:'chair.glb',path:'private/chair.glb'}]});
  assert.equal(r.displayed,true);
  assert.equal(r.file,'chair.glb');
  assert.ok(!JSON.stringify(r).includes('private'));
});

test('3D is a first-turn tool, no game or object keyword routing',async t=>{
 const {ToolRegistry}=require('./lib/tool-registry.cjs');
 const {getToolDefinitions,executeTool}=require('./tools.cjs');
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'assets-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  installShape(root);
 const defs=getToolDefinitions({},{root});
 const tools=new ToolRegistry(defs,executeTool).definitions();
 assert.equal(tools.filter(t=>t.function.name==='generate_3d').length,1);
 const schema=tools.find(t=>t.function.name==='generate_3d').function.parameters;
 assert.equal(schema.properties.grounded.type,'boolean');
 assert.equal(schema.properties.prompt,undefined);
 await assert.rejects(executeTool('generate_3d',{prompt:'a glider'},{root,builtinTools:{generate_image:false}}),/参考图|Select an image/);
});
test('3D output checks geometry and embedded binary data',t=>{
 const {checkGlb}=require('./lib/asset-check.cjs');
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'asset-check-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=path.join(root,'model.glb');
 const doc=Buffer.from(JSON.stringify({meshes:[{primitives:[{attributes:{POSITION:0}}]}],accessors:[{count:3}]}));
 const b=Buffer.alloc(doc.length+28+36);
 b.write('glTF');b.writeUInt32LE(2,4);b.writeUInt32LE(b.length,8);
 b.writeUInt32LE(doc.length,12);b.write('JSON',16);doc.copy(b,20);
 b.writeUInt32LE(36,20+doc.length);b.write('BIN\0',24+doc.length);
 fs.writeFileSync(file,b);assert.equal(checkGlb(file).meshes.length,1);
 b.writeUInt32LE(0,20+doc.length);fs.writeFileSync(file,b);
 assert.throws(()=>checkGlb(file),/geometry/);
});

test('Godot bridge locates the edit_file project and session asset from Python',async t=>{
 const {executeTool}=require('./tools.cjs');
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'game-path-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const out=path.join(root,'data','tool_outputs','sessions','scene');
 const workRoot=path.join(out,'workspace');
 fs.mkdirSync(workRoot,{recursive:true});
 const ctx={root,workRoot,sessionId:'scene',builtinTools:{run_python:true,local_agent:true}};
 await executeTool('edit_file',{path:'demo/project.godot',new_str:'config_version=5',create_if_missing:true},ctx);
 fs.writeFileSync(path.join(out,'mesh.glb'),'glTF');
 const code='from creative_kit import stage_godot_asset\nprint(stage_godot_asset("mesh.glb", "demo"))';
 const r=await executeTool('run_python',{code},ctx);
 assert.ok(r.ok,r.stderr||r.error);
 assert.equal(r.stdout.trim(),'res://assets/mesh.glb');
 assert.equal(fs.readFileSync(path.join(workRoot,'demo','assets','mesh.glb'),'utf8'),'glTF');
 fs.mkdirSync(path.join(out,'demo'));
 fs.writeFileSync(path.join(out,'demo','project.godot'),'config_version=5');
 const ambiguous=await executeTool('run_python',{code},ctx);
 assert.equal(ambiguous.ok,false);
 assert.match(ambiguous.stderr,/Multiple projects/);
});

test('assembly and reconstruction share one capability-driven tool',async t=>{
  const tools=require('./tools.cjs');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'assembly-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const bin=path.join(root,'apps/tools/forma/node_modules/forma-3d/bin');
  fs.mkdirSync(bin,{recursive:true});
  fs.writeFileSync(path.join(bin,'forma.mjs'),'');
  fs.writeFileSync(path.join(root,'apps/tools/blender.exe'),'');
  const defs=opts=>tools.getToolDefinitions(opts,{root}).filter(d=>d.function.name==='generate_3d');
  assert.equal(defs({}).length,1);
  assert.equal(defs({})[0].function.parameters.properties.assembly.type,'string');
  assert.equal(defs({})[0].function.parameters.properties.prompt,undefined);
  assert.equal(defs({mode:'readonly'}).length,0);
  assert.equal(defs({run_python:false}).length,0);
  installShape(root);
  assert.equal(defs({}).length,1);
  assert.ok(defs({})[0].function.parameters.properties.attachment_id);
  await assert.rejects(tools.executeTool('generate_3d',{assembly:'x',attachment_id:'y'},{root}),/assembly/);
});
function installShape(root){for(const f of ['hyshape/worker.py','hyshape/project.py','hyshape/raster.dll','hyshape/config.yaml','hyshape/model.fp16.safetensors','hyshape/src/hy3dgen/shapegen/pipelines.py','spar3d/env/Scripts/python.exe','spar3d/foreground.py','spar3d/u2netp.onnx']){const p=path.join(root,"apps",f);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,"")}}
