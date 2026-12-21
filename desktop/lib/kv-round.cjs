'use strict';
// Read the source each time. Only collapse identical results still present in this request.
const reads=new Set(['read_file','search_files','read_attachment_chunks','search_attachment','list_attachments','get_tool_guide','fetch_webpage','search_knowledge_base','run_readonly_powershell']);
function reuseReads(messages){
 const calls=new Map(),seen=new Map();
 let output=messages;
 for(const [index,m] of messages.entries()){
   if(m.role==='assistant')for(const c of m.tool_calls||[]){
     if(c.id&&reads.has(c.function?.name))calls.set(c.id,c.function);
   }
   if(m.role!=='tool'||typeof m.content!=='string'||m.content.length<512)continue;
   const f=calls.get(m.tool_call_id);
   if(!f)continue;
   let value;
   try{value=JSON.parse(m.content)}catch{continue}
   if(value?.ok!==true||value.error||value.truncated||value.partial||value.need_tool_guide||value.need_lora_guide)continue;
   const old=seen.get(m.content);
   if(old&&old.f.name===f.name&&old.f.arguments===f.arguments){
     if(output===messages)output=messages.slice();
     output[index]={...m,content:JSON.stringify({ok:true,unchanged:true,same_as:old.id,tool:f.name})};
   }else seen.set(m.content,{id:m.tool_call_id,f});
 }
 return output;
}
function promptStats({total,cache,processed}){
 if(![total,cache,processed].every(Number.isFinite)||total<=0||cache<0||cache>total)return;
 const fresh=total-cache;
 return {total,cache,fresh,done:Math.max(0,Math.min(fresh,processed-cache))};
}
module.exports={reuseReads,promptStats};
