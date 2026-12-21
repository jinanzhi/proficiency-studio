const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {getToolDefinitions,getToolGuide,searchTools,toolSystemPrompt}=require('./tools.cjs');
test('readonly mode can discover and read guide topics including svg_rig',()=>{
 const defs=getToolDefinitions({mode:'readonly',run_python:true,local_agent:true});
 const guide=defs.find(d=>d.function.name==='get_tool_guide');
 assert.ok(guide);
 assert.ok(guide.function.parameters.properties.topic.enum.includes('svg_rig'));
 const result=getToolGuide('svg_rig',path.resolve(__dirname,'..'));
 assert.equal(result.ok,true);
 assert.ok(result.design_guide);
});
test('skill discovery routes to a declared topic and retrieves the actual guide',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'guide-route-'));
 try{
 fs.mkdirSync(path.join(root,'data','skills'),{recursive:true});
 fs.writeFileSync(path.join(root,'data','skills','fixture.md'),'# Fixture\nUse the documented API.');
 const result=searchTools('fixture',{root,builtinTools:{local_agent:true}});
 const hit=result.matches.find(x=>x.name==='fixture');assert.ok(hit);
 assert.match(hit.hint,/topic="local_skills"/);
 const guide=getToolDefinitions({local_agent:true},{root}).find(d=>d.function.name==='get_tool_guide');
 assert.ok(guide.function.parameters.properties.topic.enum.includes('local_skills'));
 assert.match(getToolGuide('local_skills',root,'fixture').content,/documented API/);
 assert.match(toolSystemPrompt({run_python:true,local_agent:true},root),/get_tool_guide\(topic\)/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('guide failures cannot masquerade as loaded catalogs and multiple skills are returned',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'guide-errors-'));
 try{
 fs.mkdirSync(path.join(root,'data','skills'),{recursive:true});
 for(const name of ['one','two'])fs.writeFileSync(path.join(root,'data','skills',name+'.md'),name+' API');
 assert.equal(getToolGuide('unknown',root).ok,false);
 assert.equal(getToolGuide('local_skills',root,'missing').ok,false);
 assert.equal(getToolGuide('sd_paint',root,'missing-lora').ok,false);
 assert.deepEqual(getToolGuide('local_skills',root,'',['one','two']).guides.map(g=>g.skill),['one','two']);
 const catalog=getToolGuide('sd_paint',root);assert.equal(catalog.guide_kind,'catalog');assert.equal(catalog.next_call,undefined);assert.ok(catalog.workflow.some(x=>x.includes('按需')));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('default style LoRA must supply its guide before inference side effects',async()=>{
 const {generateImage}=require('./tools.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'guide-default-'));
 try{
 for(const d of ['apps/sd','models/sd','models/sd_loras'])fs.mkdirSync(path.join(root,d),{recursive:true});
 fs.writeFileSync(path.join(root,'apps/sd/sd-cli.exe'),'fixture');fs.writeFileSync(path.join(root,'apps/sd/sd-cli'),'fixture');
 fs.writeFileSync(path.join(root,'models/sd/fixture.safetensors'),'fixture');
 fs.writeFileSync(path.join(root,'models/sd_loras/Style.safetensors'),'fixture');
 fs.writeFileSync(path.join(root,'models/sd_loras/Style.txt'),'fixture trigger');
 let touched=false;
 const result=await generateImage(root,{status:async()=>{touched=true;throw Error('must not start');}},{prompt:'fixture'},{builtinTools:{sd_style_lora:'Style'},readLoraGuides:new Set()});
 assert.equal(result.need_lora_guide,true);assert.match(result.error,/fixture trigger/);assert.equal(touched,false);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('image execution requires overview and explicit LoRA detail reads',async()=>{
 const {executeTool,generateImage}=require('./tools.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'image-sequence-'));
 try{
 for(const d of ['apps/sd','models/sd','models/sd_loras'])fs.mkdirSync(path.join(root,d),{recursive:true});
 for(const f of ['apps/sd/sd-cli.exe','apps/sd/sd-cli','models/sd/fixture.safetensors','models/sd_loras/Pixel.safetensors'])fs.writeFileSync(path.join(root,f),'fixture');
 fs.writeFileSync(path.join(root,'models/sd_loras/_guide.txt'),'Pixel style: choose Pixel only.');
 fs.writeFileSync(path.join(root,'models/sd_loras/Pixel.txt'),'pixel_trigger');
 const reads=new Set(),ctx={root,builtinTools:{generate_image:true},readLoraGuides:reads};
 const blocked=await executeTool('sd_paint_png',{prompt:'pixel'},ctx);assert.equal(blocked.need_tool_guide,true);
 const overview=await executeTool('get_tool_guide',{topic:'sd_paint'},ctx);assert.match(overview.user_rule,/choose Pixel only/);assert.ok(reads.has('sd_paint:overview'));
 const detailNeeded=await generateImage(root,null,{prompt:'pixel',loras:[{name:'Pixel'}]},{readLoraGuides:reads});assert.equal(detailNeeded.need_lora_guide,true);assert.equal(reads.has('detail:pixel'),false);assert.deepEqual(detailNeeded.next_call.arguments.skills,['Pixel']);
 await executeTool('get_tool_guide',detailNeeded.next_call.arguments,ctx);assert.ok(reads.has('detail:pixel'));
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
