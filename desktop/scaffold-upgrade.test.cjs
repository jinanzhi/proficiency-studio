const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {classifyBrowserAction,execBrowserControl}=require('./desktop-automation.cjs');
const {execSearchFiles,classifyShellCommand}=require('./agent-scaffold.cjs');
test('background navigation keeps readonly and approval boundaries',async()=>{
 for(const action of ['open','launch','wait','scroll','switch_tab'])assert.equal(classifyBrowserAction({action,url:'https://example.org'}).needsApproval,false);
 for(const action of ['upload','eval_js','click','press'])assert.equal(classifyBrowserAction({action}).needsApproval,true);
 assert.equal(classifyBrowserAction({action:'open',url:'file:///secret'}).needsApproval,true);
 await assert.rejects(execBrowserControl('.', {action:'open',url:'https://example.org'},{readonly:true}),/只读/);
});
test('search separates filenames from content and terminal is available immediately',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'search-'));
 try{
   fs.mkdirSync(path.join(root,'target'));
   fs.writeFileSync(path.join(root,'other.txt'),'target');
   const r=execSearchFiles(root,{query:'target',names_only:true},{workRoot:root});
   assert.deepEqual(r.matches,[{type:'dir',path:'target'}]);
   assert.equal(classifyShellCommand('Get-PSDrive | Select-Object Name').level,'readonly');
   assert.notEqual(classifyShellCommand('Get-Process | Stop-Process').level,'readonly');
   const defs=require('./tools.cjs').getToolDefinitions({local_agent:true});
   const active=new (require('./lib/tool-registry.cjs').ToolRegistry)(defs,()=>{}).definitions();
   assert.ok(active.some(d=>['run_shell','run_powershell'].includes(d.function.name)));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('OBJ polygon triangulation and invalid index',()=>{
 const {parseObj}=require('./lib/glb-preview.cjs');
 const vertices='v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\n';
 assert.equal(parseObj(vertices+'f 1/1 2 3 -1').length,18);
 assert.throws(()=>parseObj(vertices+'f 1 2 9'));
});
test('valid OBJ triangle has three vertices',()=>{
 const p=require('./lib/glb-preview.cjs');
 assert.equal(p.parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3').length,9);
});
test('Python repair settles only the delivered target',()=>{
 const t=require('./lib/tool-workflow.cjs').createTurn('.');
 for(const name of ['car','boat'])t.record('run_python',{code:'write("'+name+'.obj")'},{exitCode:1});
 t.record('run_python',{code:'fixed("car.obj")'},{ok:true,files:[{name:'car.obj'}]});
 assert.equal(t.failures.size,1);
 assert.match([...t.failures.keys()][0],/boat/);
});

test('a corrected Python import resolves only the retried body',()=>{
 const t=require('./lib/tool-workflow.cjs').createTurn('.');
 const code='print(work())';
 t.record('run_python',{code},{exitCode:1});
 t.record('run_python',{code,workdir:'other'},{exitCode:1});
 t.record('run_python',{code:'print(other())'},{exitCode:1});
 t.record('run_python',{code:'from helper import work\n'+code},{exitCode:0});
 assert.equal(t.failures.size,2);
});
