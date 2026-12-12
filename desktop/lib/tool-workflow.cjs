'use strict';
function requiredGuides(name,args={}){
 if(name==='run_python'){
 const code=String(args.code||'').replace(/\\\r?\n/g,' ').replace(/#[^\n]*|("{3}|'{3})[\s\S]*?\1|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,' ');
 const routes={office_kit:'office',docx:'office',openpyxl:'office',pptx:'office',xlsxwriter:'office',audio_kit:'audio',svg_kit:'svg_rig',blender_bridge:'blender',bpy:'blender',matplotlib:'chart',seaborn:'chart'};
 const topics=new Set();
 for(const m of code.matchAll(/(?:^|[;:\n])\s*(?:from\s+([\w.]+)\s+)?import\s+(\([^)]*\)|[^\n;]+)/g)){
   for(const item of m[2].replace(/[()]/g,'').split(',')){
     const mod=(m[1]||item.trim()).split(/[.\s]/)[0];
     if(routes[mod])topics.add(routes[mod]);
     if(mod==='creative_kit'){
       const alias=item.trim().split(/\s+as\s+/).pop();
       const calls=m[1]?item:code.split(alias+'.').slice(1).map(s=>s.match(/^\w+/)?.[0]).join(' ');
       if(/forma|cad_/i.test(calls))topics.add('cad_3d');
       if(/godot/i.test(calls))topics.add('godot');
       if(!/forma|cad_|godot/i.test(calls)||/typst|d2|vectoriz/i.test(calls))topics.add('design');
     }
   }
 }
 return [...topics];
 }
 if(name==='browser_control'&&!['status','tabs','snapshot'].includes(args.action||'status'))return ['browser'];
 if(name==='desktop_gui'&&!['status','list_windows','inspect_window','screenshot'].includes(args.action||'status'))return ['desktop'];
 return [];
}
function toolOutcome(result){
 if(result==null)return 'failed';
 if(result?.denied)return 'denied';
 if(result?.need_tool_guide||result?.need_lora_guide)return 'guide';
 if(result?.ok===false||result?.error||(result?.exitCode!==undefined&&result.exitCode!==0))return 'failed';
 return 'success';
}
module.exports={requiredGuides,toolOutcome};

function retainVisibleReply(previous, label='继续处理', correction=false){
 const text=String(previous||'').trim();
 return text ? (correction?'【先前回复，尚未验证；以下有更正】\n\n':'')+text+'\n\n> '+label : '';
}
module.exports.retainVisibleReply=retainVisibleReply;
