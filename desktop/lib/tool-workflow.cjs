'use strict';
function requiredGuides(name,args={},seen=new Set()){
 if(name==='run_python'){
 const code=String(args.code||'').replace(/\\\r?\n/g,' ').replace(/#[^\n]*|("{3}|'{3})[\s\S]*?\1|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,' ');
 const routes={office_kit:'office',office_tasks:'office',docx:'docx',openpyxl:'xlsx',pptx:'pptx',xlsxwriter:'xlsx',pypdf:'pdf',reportlab:'pdf',pdfplumber:'pdf',fitz:'pdf',pymupdf:'pdf',audio_kit:'audio',svg_kit:'svg_rig',blender_bridge:'blender',bpy:'blender',matplotlib:'chart',seaborn:'chart'};
 const topics=new Set();
 for(const m of code.matchAll(/(?:^|[;:\n])\s*(?:from\s+([\w.]+)\s+)?import\s+(\([^)]*\)|[^\n;]+)/g)){
   for(const item of m[2].replace(/[()]/g,'').split(',')){
     const mod=(m[1]||item.trim()).split(/[.\s]/)[0];
     const helper=mod==='office_tasks'||mod==='office_kit';
     const specific=mod==='office_kit'&&m[1]?({Doc:'docx',Deck:'pptx',Book:'xlsx'})[item.trim().split(/\s/)[0]]:null;
     if(specific)topics.add(specific);
     else if(routes[mod]&&(!helper||!['docx','xlsx','pptx','pdf'].some(f=>seen.has('topic:'+f))))topics.add(routes[mod]);
     if(mod==='creative_kit'){
       const alias=item.trim().split(/\s+as\s+/).pop();
       const calls=m[1]?item:code.split(alias+'.').slice(1).map(s=>s.match(/^\w+/)?.[0]).join(' ');
       if(/forma|cad_/i.test(calls))topics.add('cad_3d');
       if(/godot/i.test(calls))topics.add('godot');
       if(!/forma|cad_|godot/i.test(calls)||/typst|d2|vectoriz/i.test(calls))topics.add('design');
     }
   }
 }
 const formats=['docx','xlsx','pptx','pdf'].filter(f=>topics.has(f));
 if(formats.length>1&&!formats.every(f=>seen.has('topic:'+f))){
   for(const f of formats)topics.delete(f);
   topics.add('office');
 }else if(formats.length===1){
   topics.delete('office');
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
