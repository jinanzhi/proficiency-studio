const test=require('node:test'),assert=require('node:assert/strict');
const {resolveName,normalizeFields}=require('./lib/tool-match.cjs');
const defs=['sd_paint_png','web_search','get_tool_guide','run_python','edit_file','manage_files'].map(name=>({function:{name}}));
test('resolve available names only',()=>{
 for(const n of ['SD-Paint.PNG','sd_panit_png','生图','generate_image'])assert.equal(resolveName(n,defs),'sd_paint_png');
 assert.equal(resolveName('web_serach',defs),'web_search');
 assert.equal(resolveName('web_serach',[]),'web_serach');
 for(const n of ['run_pythno','edit_flie','manage_fiels'])assert.throws(()=>resolveName(n,defs,true),/确认/);
});
test('preserve values and detect duplicate or ambiguous keys',()=>{
 const props={prompt:{},negative_prompt:{},width:{},loras:{items:{properties:{name:{},weight:{}}}}};
 const f=obj=>normalizeFields(obj,props,'sd_paint_png');
 assert.deepEqual(f({提示词:'X_y',negativePrompt:'hello',widht:512,lora:[{loraName:'A',wieght:.7}]}),{prompt:'X_y',negative_prompt:'hello',width:512,loras:[{name:'A',weight:.7}]});
 assert.throws(()=>f({width:1,宽度:2}),/重复/);
 assert.throws(()=>normalizeFields({start_linx:3},{start_line:{},start_link:{}},'read_file'),/多个/);
 assert.throws(()=>normalizeFields({commnad:'test'},{command:{}},'run_shell'),/确认/);
 assert.equal(normalizeFields({主题:'sd_panit'},{topic:{}},'get_tool_guide').topic,'sd_paint');
});
test('stream name typo still uses image closure',async()=>{
 const {streamAnswer}=require('./chat-stream.cjs');
 const delta={tool_calls:[{function:{name:'sd_panit_png',arguments:'{"prompt":"mountain'}}]};
 const r=await streamAnswer({post:async()=>Response.json({choices:[{message:delta}]}),options:{tools:defs},messages:[],local:true,onDelta(){}});
 assert.equal(r.toolCalls[0].function.name,'sd_paint_png');
 assert.equal(JSON.parse(r.toolCalls[0].function.arguments).prompt,'mountain');
});
