'use strict';
function requiredGuides(name,args={}){
 if(name==='run_python'){
 const code=String(args.code||'');const pairs=[['office_kit','office'],['audio_kit','audio'],['svg_kit','svg_rig'],['creative_kit','design'],['blender_bridge','blender'],['matplotlib','chart']];
 return [...new Set(pairs.filter(([m])=>new RegExp('(?:from\\s+'+m+'\\b|import\\s+[^\\n;]*\\b'+m+'\\b)').test(code)).map(([,t])=>t))];
 }
 if(name==='browser_control'&&!['status','tabs','snapshot'].includes(args.action||'status'))return ['browser'];
 if(name==='desktop_gui'&&!['status','list_windows','inspect_window','screenshot'].includes(args.action||'status'))return ['desktop'];
 return [];
}
function toolOutcome(result){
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
