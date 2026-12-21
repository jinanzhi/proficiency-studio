'use strict';
function requiredGuides(name,args={}){
 if(name==='browser_control'&&args.action==='eval_js')return ['browser'];
 if(name==='desktop_gui'&&(args.action==='hotkey'||args.foreground===true))return ['desktop'];
 return [];
}
function toolOutcome(result){
 if(result==null)return 'failed';
 if(result?.denied)return 'denied';
 if(result?.rewrite_tags||result?.need_tool_guide||result?.need_lora_guide)return 'guide';
 if(result?.ok===false||result?.error||(result?.exitCode!==undefined&&result.exitCode!==0))return 'failed';
 return 'success';
}
module.exports={requiredGuides,toolOutcome};

// Retries must not settle an unrelated operation or a denied request.
function operationKey(name,raw,root){
 const path=require('node:path');
 let args;
 try{args=typeof raw==='string'?JSON.parse(raw):raw;}catch{return name+'\n'+raw;}
 if(args&&typeof args==='object'&&!Array.isArray(args)){
   if(name==='edit_file'&&typeof args.path==='string'&&args.path&&!args.file_id){
     const file=path.resolve(root,args.path);
     return name+'\n'+(process.platform==='win32'?file.toLowerCase():file)+'\n'+JSON.stringify(args.new_str);
   }
   if(name==='edit_file'&&args.file_id)return name+'\nid:'+args.file_id+'\n'+JSON.stringify(args.new_str);
   return name+'\n'+JSON.stringify(Object.entries(args).sort(([a],[b])=>a.localeCompare(b)));
 }
 return name+'\n'+raw;
}

function createTurn(root){
 const failures=new Map(),pending=new Map(),attempts=new Map();
 return {
   failures,pending,
   retry(kind,limit){
     const used=attempts.get(kind)||0;
     if(used>=limit)return false;
     attempts.set(kind,used+1);
     return true;
   },
   reset(kind){attempts.delete(kind);},
   guide(name,raw,key,result,seen){
     if(name==='get_tool_guide'||name==='generate_image')return;
     if(toolOutcome(result)==='guide'){
       pending.set(key,{name,topic:result.next_call?.arguments?.topic});
       return;
     }
     if(!pending.delete(key)&&pending.size){
       for(const [id,item] of pending){
         if(item.name!==name)continue;
         if(!result?.required_topics?.includes(item.topic)&&!seen.has('topic:'+item.topic))continue;
         pending.delete(id);
         break;
       }
     }
     if(!pending.size)attempts.delete('guide');
   },
   record(name,args,result){
     const outcome=toolOutcome(result),key=operationKey(name,args,root);
     if(outcome==='success'){
       failures.delete(key);
       if(name==='run_python'&&key.startsWith('run_python\n[[')){
         const current=Object.fromEntries(JSON.parse(key.slice(name.length+1)));
         // A missing import retried in a fresh interpreter. Keep every other argument identical.
         const lines=typeof current.code==='string'?current.code.split(/\r?\n/):[];
         while(lines.length>1 && /^(?:from [\w.]+ import |import )[\w., *]+$/.test(lines[0].trim())){
           lines.shift();
           const body=lines.join('\n').trim();
           if(!body)continue;
           for(const prior of failures.keys()){
             if(!prior.startsWith('run_python\n[[')||prior.endsWith('\ndenied'))continue;
             const old=Object.fromEntries(JSON.parse(prior.slice(name.length+1)));
             if(typeof old.code==='string'&&old.code.trim().replaceAll('\r\n','\n')===body&&operationKey(name,{...current,code:old.code},root)===prior)failures.delete(prior);
           }
         }
       }
       if(name==='run_python'&&result?.files?.length&&key.startsWith('run_python\n[[')){
         const current=Object.fromEntries(JSON.parse(key.slice(name.length+1)));
         for(const prior of failures.keys()){
           if(!prior.startsWith('run_python\n[[')||prior.endsWith('\ndenied'))continue;
           const old=Object.fromEntries(JSON.parse(prior.slice(name.length+1)));
           if(typeof old.code!=='string'||old.workdir!==current.workdir)continue;
           const mentions=(code,file)=>typeof code==='string'&&file&&['"',"'"].some(q=>code.includes(q+file+q));
           if(result.files.some(f=>[f.name,f.path].some(file=>mentions(old.code,file)&&mentions(current.code,file))))failures.delete(prior);
         }
       }
     }
     else if(outcome==='failed'||outcome==='denied'){
       const msg=result?.error||result?.stderr||(outcome==='denied'?'用户已拒绝':'退出码 '+result?.exitCode);
       failures.set(outcome==='denied'?key+'\ndenied':key,String(msg).slice(0,300));
     }
     return key;
   }
 };
}
module.exports.createTurn=createTurn;
