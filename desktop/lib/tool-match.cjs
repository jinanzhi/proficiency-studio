const safe=new Set('sd_paint_png generate_image get_tool_guide web_search fetch_webpage read_file show_file search_files search_knowledge_base search_kb list_attachments search_attachment read_attachment_chunks inspect_attachment_image update_multistep_todo update_task_plan'.split(' '));
const aliases={generateimage:'sd_paint_png',sdpaint:'sd_paint_png',texttoimage:'sd_paint_png',drawimage:'sd_paint_png',生图:'sd_paint_png',searchweb:'web_search',联网搜索:'web_search',readwebpage:'fetch_webpage',getguide:'get_tool_guide',工具说明:'get_tool_guide',searchkb:'search_knowledge_base',updatetaskplan:'update_multistep_todo'};
const fields={提示词:'prompt',正面提示词:'prompt',positiveprompt:'prompt',反向提示词:'negative_prompt',负面提示词:'negative_prompt',negative:'negative_prompt',negprompt:'negative_prompt',宽度:'width',高度:'height',imagewidth:'width',imageheight:'height',lora:'loras',loraname:'name',权重:'weight',关键词:'query',keyword:'query',searchquery:'query',maxresults:'count',limit:'max_results',filepath:'path',文件路径:'path',网址:'url',主题:'topic',工具:'topic',toolname:'topic',attachmentid:'attachment_id'};
const topics='sd_paint sd_paint_png generate_image lora web_animation svg_rig office docx xlsx pptx pdf chart audio design blender browser desktop plugins local_skills'.split(' ');
const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[\s_.-]+/g,'');
function distance(a,b){
 let prev=Array.from({length:b.length+1},(_,i)=>i),before;
 for(let i=1;i<=a.length;i++){
   const row=[i];
   for(let j=1;j<=b.length;j++){
     row[j]=Math.min(row[j-1]+1,prev[j]+1,prev[j-1]+Number(a[i-1]!==b[j-1]));
     if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])row[j]=Math.min(row[j],before[j-2]+1);
   }
   before=prev;prev=row;
 }
 return prev[b.length];
}
function match(raw,keys,map={}){
 if(typeof raw!=='string'||raw.length>80||keys.includes(raw))return {key:raw};
 const s=norm(raw),exact=keys.filter(k=>norm(k)===s);
 if(exact.length===1)return {key:exact[0]};
 if(Object.hasOwn(map,s)&&keys.includes(map[s]))return {key:map[s]};
 const limit=s.length>=11?2:1;
 const near=exact.length?exact:s.length<4?[]:keys.filter(k=>{
   const x=norm(k);
   return x.length>=4&&Math.abs(x.length-s.length)<=limit&&distance(x,s)<=limit;
 });
 return near.length===1?{key:near[0]}:{key:raw,near};
}
function resolveName(name,defs,strict=false){
 const names=(defs||[]).map(t=>t.function?.name).filter(Boolean);
 const {key,near}=match(name,names,aliases);
 if(key===name&&!near?.length)return name;
 if(safe.has(key)&&!near?.length)return key;
 if(strict)throw Error('请确认工具名，候选为 '+(near||[key]).join('、'));
 return name;
}
function normalizeFields(obj,props,name){
 if(!props||!obj||typeof obj!=='object'||Array.isArray(obj))return obj;
 const out={},keys=Object.keys(props);
 for(const [raw,value] of Object.entries(obj)){
   const {key,near}=match(raw,keys,fields);
   if(near?.length)throw Error('参数 '+raw+' 有多个候选 '+near.join('、'));
   if(raw!==key&&!safe.has(name))throw Error('请确认参数 '+raw+'，可能是 '+key);
   if(Object.hasOwn(out,key))throw Error('重复参数 '+key+'，请只提供一次');
   const spec=Object.hasOwn(props,key)?props[key]:null;
   let v=value;
   if(name==='get_tool_guide'&&key==='topic'&&typeof v==='string')v=match(v,topics,{生图:'sd_paint'}).key;
   if(spec?.items?.properties&&Array.isArray(v))v=v.map(x=>normalizeFields(x,spec.items.properties,name));
   if(spec?.properties)v=normalizeFields(v,spec.properties,name);
   Object.defineProperty(out,key,{value:v,enumerable:true,writable:true,configurable:true});
 }
 return out;
}
module.exports={resolveName,normalizeFields};
