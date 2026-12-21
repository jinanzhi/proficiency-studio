const {requiredGuides}=require('./lib/tool-workflow.cjs');
const {pythonCandidates,pythonModuleDir}=require('./python-runtime.cjs');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {execRunShell,resolveWorkRoot,execReadFile,execEditFile,execSearchFiles,execManageFiles,listCustomSkills,readCustomSkill}=require('./agent-scaffold.cjs');
const {execBrowserControl,execDesktopGui,classifyBrowserAction,classifyDesktopAction}=require('./desktop-automation.cjs');
const ragEngine=require('./rag-engine.cjs');

const BUILTIN_TOOLS=[
  {id:'generate_image',name:'本地生图 (Illustrious-XL)',desc:'通过 stable-diffusion.cpp 自动切换显存调用 Illustrious-XL 生图，由语言模型将中文需求转成英文标签'},
  {id:'web_search',name:'联网查资料',desc:'搜索互联网并读取网页正文，用于补充最新资料与事实核查'},
  {id:'run_python',name:'Python 脚本与 Office 产出',desc:'本地运行 Python 脚本，支持生成或修改 Word (.docx)、Excel (.xlsx)、PPT (.pptx) 与数据处理'},
  {id:'render_svg',name:'SVG 矢量图与 HTML 交互预览',desc:'在对话中直接渲染静态 SVG 矢量图，或交互式 HTML 报告/看板/可视化组件（支持预览、代码、全屏与导出）'},
  {id:'attachment_reader',name:'多轮按需翻阅长附件',desc:'超长附件不做有损摘要压缩，由模型主动检索并分页读取原文片段（仅限当前会话，不跨会话记忆）'},
  {id:'local_agent',name:'本地终端与文件脚手架',desc:'提供受控终端（只读自动放行、写删弹窗审批、输出自动截断）、分页读文件、局部改文件与目录检索'},
  {id:'local_kb',name:'统一 RAG 与本地知识库',desc:'用纯 CPU Embedding + BM25 混合检索对长网页与长附件即时去噪，并按需检索本地参考资料库'},
  {id:'desktop_automation',name:'浏览器与桌面自动化',desc:'独立后台浏览器与 Windows 窗口控件'}
];

function isToolEnabled(builtinTools,id){
  if(!builtinTools||typeof builtinTools!=='object')return true;
  return builtinTools[id]!==false;
}

function findSpeedLora(root){
  const list=listSdLoras(root);
  return speedMatch(list,speedPresets.dmd2)||speedMatch(list,speedPresets.hyper);
}
function speedMatch(list,preset){
  const canonical=list.find(l=>l.name.toLowerCase()===preset.name);
  if(canonical)return canonical;
  const candidates=list.filter(l=>{
    const name=l.name.toLowerCase().replace(/[-_. ]/g,'');
    if(/flux|sd15|sd3|sd21/.test(name))return false;
    return preset===speedPresets.dmd2
      ? name.includes('dmd2')&&name.includes('sdxl')&&/(?:^|[^0-9])4steps?/.test(name)
      : name.includes('hyperunified');
  });
  return candidates.length===1?candidates[0]:null;
}
const speedPresets={
  dmd2:{name:'dmd2_sdxl_4step_lora_fp16',weight:0.9,sampler:'lcm',sampleArgs:[]},
  hyper:{name:'hyper_unified',weight:1,sampler:'tcd',sampleArgs:['--scheduler','lcm','--eta','0.3']}
};
const isSpeedLora=name=>/dmd2|hyper[-_]?(?:sd|unified)|lightning/i.test(name);
function getSdLoraOptions(root){
  const list=listSdLoras(root),names=list.map(l=>l.name);
  return {accelerators:Object.fromEntries(Object.entries(speedPresets).map(([key,preset])=>[key,!!speedMatch(list,preset)])),styles:names.filter(name=>!isSpeedLora(name))};
}
function findTaesd(root){
  if(!root)return null;
  const vaeDir=path.join(root,'models','sd_vae');
  if(fs.existsSync(vaeDir)){
    const files=fs.readdirSync(vaeDir).filter(f=>/\.(safetensors|gguf|ckpt)$/i.test(f));
    const hit=files.find(f=>/taesdxl/i.test(f))||files.find(f=>/taesd/i.test(f))||files.find(f=>/^diffusion_pytorch_model\.safetensors$/i.test(f));
    if(hit)return {file:hit,name:hit.replace(/\.(safetensors|gguf|ckpt)$/i,''),path:path.join(vaeDir,hit)};
  }
  const sdDir=path.join(root,'models','sd');
  if(fs.existsSync(sdDir)){
    const files=fs.readdirSync(sdDir).filter(f=>/\.(safetensors|gguf|ckpt)$/i.test(f));
    const hit=files.find(f=>/taesdxl/i.test(f))||files.find(f=>/taesd/i.test(f));
    if(hit)return {file:hit,name:hit.replace(/\.(safetensors|gguf|ckpt)$/i,''),path:path.join(sdDir,hit)};
  }
  return null;
}
function buildSdVaeArgs(w,h,{useTaesd=false,taesdPath='',forceTiling=false}={}){
  if(!forceTiling&&useTaesd&&taesdPath)return ['--taesd',taesdPath];
  if(forceTiling||(Number(w)*Number(h)>1200000))return ['--vae-tiling','--vae-tile-size','512x512','--vae-tile-overlap','0.25'];
  return [];
}
function buildSdCacheArgs(settings,steps,strength=1){
  const effectiveSteps=Math.floor(steps*strength);
  if(settings?.sd_ucache===false||effectiveSteps<8)return [];
  if(effectiveSteps<12)return ['--cache-mode','ucache','--cache-option','threshold=1.5,start=0.4,end=0.85'];
  return ['--cache-mode','ucache','--cache-option','threshold=1.5'];
}
function buildSdDiffusionArgs(builtinTools){
  return builtinTools?.sd_diffusion_fa===false?[]:['--diffusion-fa'];
}
function extractPrimaryTrigger(rawTxt){
  const text=String(rawTxt||'').trim();
  if(!text)return '';
  // Multi-preset or Chinese-annotated guides must be chosen by the LLM, never dumped raw into CLIP
  if(/[\u4e00-\u9fff]/.test(text)||/^#/m.test(text)||text.length>140){
    const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    const prim=lines.find(l=>/^(?:主要标签|核心标签|触发词|激活词|激活提示词|trigger|main\s*tags?)\s*[:：]/i.test(l));
    if(prim){
      const val=prim.replace(/^[^:：]+[:：]\s*/,'').trim();
      return (!/[\u4e00-\u9fff]/.test(val)&&val.length<=140)?val:'';
    }
    return '';
  }
  return text.replace(/\s+/g,' ').trim();
}

function listSdModels(root){
  if(!root)return [];
  const dir=path.join(root,'models','sd');
  if(!fs.existsSync(dir))return [];
  const rank=n=>/wai/i.test(n)?3:(/illustrious/i.test(n)?2:(/noob|pornmaster/i.test(n)?1:0));
  return fs.readdirSync(dir).filter(f=>/\.(safetensors|gguf|ckpt)$/i.test(f)&&!/^taesd/i.test(f)).sort((a,b)=>rank(b)-rank(a)||a.localeCompare(b)).map(f=>{
    const stem=f.replace(/\.(safetensors|gguf|ckpt)$/i,'');
    const txtPath=path.join(dir,stem+'.txt');
    let note='';
    if(fs.existsSync(txtPath)){try{note=fs.readFileSync(txtPath,'utf8').trim().slice(0,400);}catch{}}
    return {file:f,name:stem,path:path.join(dir,f),note};
  });
}
function resolveSdModelDetailed(availableModels,rawName){
  const low=String(rawName||'').replace(/\s*\[默认\]\s*/g,' ').replace(/\s*\([^)]*\)\s*$/,'').replace(/\.(safetensors|gguf|ckpt)$/i,'').trim().toLowerCase();
  if(!low)return {hit:null,ambiguous:false,candidates:[]};
  const norm=s=>s.toLowerCase().replace(/[\s_-]+/g,'');
  const nLow=norm(low);
  const exact=availableModels.find(m=>m.name.toLowerCase()===low||m.file.toLowerCase()===low)||availableModels.find(m=>norm(m.name)===nLow);
  if(exact)return {hit:exact,ambiguous:false,candidates:[exact.name]};
  if(nLow.length>=4){
    const pref=availableModels.filter(m=>m.name.toLowerCase().startsWith(low)||norm(m.name).startsWith(nLow));
    if(pref.length===1)return {hit:pref[0],ambiguous:false,candidates:[pref[0].name]};
    if(pref.length>1)return {hit:null,ambiguous:true,candidates:pref.slice(0,5).map(m=>m.name)};
  }
  if(nLow.length>=6){
    const subs=availableModels.filter(m=>m.name.toLowerCase().includes(low)||norm(m.name).includes(nLow));
    if(subs.length===1)return {hit:subs[0],ambiguous:false,candidates:[subs[0].name]};
    if(subs.length>1)return {hit:null,ambiguous:true,candidates:subs.slice(0,5).map(m=>m.name)};
  }
  const near=nLow.length>=3?availableModels.filter(m=>m.name.toLowerCase().includes(low)||norm(m.name).includes(nLow)).slice(0,5).map(m=>m.name):[];
  return {hit:null,ambiguous:near.length>1,candidates:near};
}
function listSdLoras(root){
  if(!root)return [];
  const dir=path.join(root,'models','sd_loras');
  if(!fs.existsSync(dir))return [];
  return fs.readdirSync(dir).filter(f=>/\.safetensors$/i.test(f)).sort().map(f=>{
    const stem=f.replace(/\.safetensors$/i,'');
    const txtPath=path.join(dir,stem+'.txt');
    let trigger='';
    if(fs.existsSync(txtPath)){try{trigger=fs.readFileSync(txtPath,'utf8').trim().slice(0,4000);}catch{}}
    const autoTrigger=extractPrimaryTrigger(trigger);
    return {file:f,name:stem,trigger,autoTrigger};
  });
}
const TOOL_ALIASES={
  sd_paint_png:'generate_image',
  run_powershell:'run_shell',
  run_readonly_powershell:'run_shell',
  search_knowledge_base:'search_kb',
  update_multistep_todo:'update_task_plan'
};
function canonicalToolName(name){return TOOL_ALIASES[name]||name;}
const readTools=new Set(['get_tool_guide','read_file','show_file','search_files','manage_files','run_shell','run_readonly_powershell','web_search','fetch_webpage','search_kb','search_knowledge_base','list_attachments','search_attachment','read_attachment_chunks','inspect_attachment_image','view_image','browser_control','desktop_gui']);
function toolAllowed(builtinTools,name){
  return builtinTools?.mode!=='readonly'||readTools.has(name)||readTools.has(canonicalToolName(name));
}
function sdReady(root){return !!findSdBinary(root)&&listSdModels(root).length>0;}
const {findBinaryFast,detectCreativeCapabilities}=require('./lib/tool-capabilities.cjs');
const {resolveRoundToolChoice}=require('./lib/tool-protocol.cjs');
function assemblyReady(root){
  return !!root&&fs.existsSync(path.join(root,'apps/tools/forma/node_modules/forma-3d/bin/forma.mjs'))&&detectCreativeCapabilities(root).blender;
}
function getToolDefinitions(builtinTools,{plugins,kbDirs,root}={}){
  const defs=[];
  const hasImg=isToolEnabled(builtinTools,'generate_image')&&(!root||sdReady(root));
  const hasPy=isToolEnabled(builtinTools,'run_python');
  const shapeAvailable=hasPy&&hasShape(root);
  const hasPlugins=Array.isArray(plugins)&&plugins.some(p=>p&&p.enabled!==false);
  const hasAssembly=hasPy&&assemblyReady(root);
  if((shapeAvailable||hasAssembly)&&builtinTools?.mode!=='readonly'){
    defs.push({type:'function',function:{name:'generate_3d',description:(hasAssembly?'按尺寸或分件建模用 assembly，语法查同名指南。':'')+(shapeAvailable?(hasImg?'图片重建用 attachment_id，英文 prompt 可生成参考图再重建。':'图片转 GLB。'):'导出 GLB。'),parameters:{type:'object',properties:{...(hasAssembly?{assembly:{type:'string',description:'Forma 命名零件脚本，单独传入'}}:{}),...(shapeAvailable?{...(hasImg?{prompt:{type:'string'}}:{}),grounded:{type:'boolean',description:'落地摆正，悬空或动态姿势设 false'},attachment_id:{type:'string',description:'多图时从 list_attachments 选取'}}:{})}}}});
  }
  if(hasImg){
    const multiSd=!root||listSdModels(root).length>=2;
    defs.push({type:'function',function:{name:'sd_paint_png',description:'先查 sd_paint 指南。创作或精修图片，自动展示 PNG。正反提示词均为英文标签，逗号分隔。',parameters:{type:'object',properties:{prompt:{type:'string'},negative_prompt:{type:'string'},width:{type:'integer'},height:{type:'integer'},...(multiSd?{model:{type:'string'}}:{}),upscale:{type:'boolean',description:'1.5x 高清重绘精修'},source_latest:{type:'boolean',description:'精修本会话上一张成图；省略原参数可自动继承'},source_attachment:{type:'string'},strength:{type:'number'},loras:{type:'array',items:{type:'object',properties:{name:{type:'string'},weight:{type:'number'}},required:['name']}}}}}});
  }
  if(isToolEnabled(builtinTools,'web_search')){
    defs.push({type:'function',function:{name:'web_search',description:'搜网页并自动精排。找参考图用 image_queries，图片自动并排展示。',parameters:{type:'object',properties:{illustrate:{type:'boolean'},image_queries:{type:'array',items:{type:'string'},description:'具体对象的搜图词，每个角度一条'},query:{type:'string'},queries:{type:'array',items:{type:'string'}},count:{type:'integer'}}}}});
    defs.push({type:'function',function:{name:'fetch_webpage',description:'按编号或 url 深读网页正文（最多 3 篇）。',parameters:{type:'object',properties:{ids:{type:'array',items:{type:'integer'}},focus_query:{type:'string'},url:{type:'string'}}}}});
  }
  const caps=hasPy?detectCreativeCapabilities(root):{godot:false,blender:false,design:false};
  if(hasPy){
    defs.push({type:'function',function:{name:'run_python',description:'运行 Python。用相对路径在当前目录生成成品，自动展示。',parameters:{type:'object',properties:{code:{type:'string'},workdir:{type:'string'}},required:['code']}}});
  }
  if(isToolEnabled(builtinTools,'attachment_reader')){
    defs.push({type:'function',function:{name:'list_attachments',description:'列出当前会话附件目录与分段。',parameters:{type:'object',properties:{}}}});
    defs.push({type:'function',function:{name:'search_attachment',description:'检索附件关键词。',parameters:{type:'object',properties:{query:{type:'string'},attachment_id:{type:'string'},max_results:{type:'integer'}},required:['query']}}});
    defs.push({type:'function',function:{name:'read_attachment_chunks',description:'按段号读附件原文（每次 ≤6 段）。',parameters:{type:'object',properties:{attachment_id:{type:'string'},start_chunk:{type:'integer'},end_chunk:{type:'integer'}},required:['attachment_id','start_chunk']}}});
    defs.push({type:'function',function:{name:'inspect_attachment_image',description:'查看 docx 内嵌插图（1 起）。',parameters:{type:'object',properties:{attachment_id:{type:'string'},image_index:{type:'integer'}},required:['attachment_id','image_index']}}});
  }
  if(builtinTools?.view_image===true)defs.push({type:'function',function:{name:'view_image',description:'查看会话产物图片用 path，附件用 attachment_id，默认最近图片。',parameters:{type:'object',properties:{path:{type:'string'},attachment_id:{type:'string'}}}}});
  const hasAgent=isToolEnabled(builtinTools,'local_agent');
  if(hasAgent){
    defs.push({type:'function',function:{name:'update_multistep_todo',description:'仅在多步复杂任务中更新待办列表。',parameters:{type:'object',properties:{pending:{type:'array',items:{type:'string'},maxItems:10}},required:['pending']}}});
    defs.push({type:'function',function:{name:process.platform!=='win32'?'run_shell':builtinTools?.mode==='readonly'?'run_readonly_powershell':'run_powershell',description:process.platform!=='win32'?'Execute local shell commands.':builtinTools?.mode==='readonly'?'执行只读 Windows PowerShell 查询（如 git status/log、Get-ChildItem），可传 cwd。':'在用户电脑执行 PowerShell。查磁盘、注册表、进程或运行命令，按结果继续。',parameters:{type:'object',properties:{command:{type:'string'},cwd:{type:'string'},timeout_sec:{type:'integer'}},required:['command']}}});
    defs.push({type:'function',function:{name:'read_file',description:'分页读本地文件（≤400 行）。',parameters:{type:'object',properties:{path:{type:'string'},file_id:{type:'string'},start_line:{type:'integer'},end_line:{type:'integer'}}}}});
    defs.push({type:'function',function:{name:'show_file',description:'展示已有本地文件或预览图片、网页、文档。',parameters:{type:'object',properties:{path:{type:'string'},title:{type:'string'}},required:['path']}}});
    defs.push({type:'function',function:{name:'edit_file',description:'新建用 path、new_str、create_if_missing=true，返回实际路径并自动展示。修改用 old_str 或行号定位。',parameters:{type:'object',properties:{path:{type:'string'},file_id:{type:'string'},old_str:{type:'string'},start_line:{type:'integer'},end_line:{type:'integer'},new_str:{type:'string'},create_if_missing:{type:'boolean'}},required:['new_str']}}});
    defs.push({type:'function',function:{name:'search_files',description:'path 指定目录，默认仅会话目录。query 查名称和正文，names_only 只查文件和目录名。',parameters:{type:'object',properties:{names_only:{type:'boolean'},query:{type:'string'},path:{type:'string'},max_results:{type:'integer'}}}}});
    defs.push({type:'function',function:{name:'manage_files',description:'本地文件统计、建目录、移动、复制或移入回收站。',parameters:{type:'object',properties:{action:{type:'string',enum:['stat','mkdir','move','copy','trash']},path:{type:'string'},dest:{type:'string'},items:{type:'array',items:{type:'object',properties:{path:{type:'string'},dest:{type:'string'}},required:['path']}},overwrite:{type:'boolean'}},required:['action']}}});
  }
  if(isToolEnabled(builtinTools,'desktop_automation')){
    defs.push({type:'function',function:{name:'browser_control',description:'后台浏览器，open 直接打开网址。snapshot 获取控件编号，screenshot 看画面，frames 连拍拼图。长文填表用 file_path。',parameters:{type:'object',properties:{irreversible:{type:'boolean',description:'付款、永久删除、公开发布等重大操作设 true'},action:{type:'string',enum:['status','launch','tabs','open','switch_tab','snapshot','screenshot','read_snapshot','click','fill','press','scroll','upload','wait','eval_js']},snapshot_id:{type:'string'},offset:{type:'integer'},full:{type:'boolean'},url:{type:'string'},ref:{type:'string'},selector:{type:'string'},text:{type:'string'},file_path:{type:'string'},start_line:{type:'integer'},end_line:{type:'integer'},clear:{type:'boolean'},key:{type:'string'},direction:{type:'string',enum:['down','up']},amount:{type:'integer'},tab_index:{type:'integer'},frames:{type:'integer',minimum:1,maximum:4},title_contains:{type:'string'},new_tab:{type:'boolean'},seconds:{type:'number'},script:{type:'string'},cdp_url:{type:'string'}},required:['action']}}});
    if(process.platform==='win32')defs.push({type:'function',function:{name:'desktop_gui',description:'后台直接 inspect_window 再按控件名操作，无需聚焦。无控件时先截窗口，_xy 用图内坐标，返回新画面。',parameters:{type:'object',properties:{irreversible:{type:'boolean',description:'付款、永久删除、公开发布等重大操作设 true'},action:{type:'string',enum:['status','list_windows','focus_window','inspect_window','read_snapshot','click_control','type_control','hotkey','screenshot','move_xy','click_xy','drag_xy','scroll_xy']},snapshot_id:{type:'string'},offset:{type:'integer'},full:{type:'boolean'},window_title:{type:'string'},foreground:{type:'boolean',description:'true 接管真实键鼠，用屏幕坐标'},control_name:{type:'string'},control_type:{type:'string'},text:{type:'string'},file_path:{type:'string'},clear:{type:'boolean'},double_click:{type:'boolean'},right_click:{type:'boolean'},keys:{type:'array',items:{type:'string'}},x:{type:'integer'},y:{type:'integer'},to_x:{type:'integer'},to_y:{type:'integer'},button:{type:'string'},clicks:{type:'integer'},amount:{type:'integer'}},required:['action']}}});
  }
  if(isToolEnabled(builtinTools,'local_kb')&&ragEngine.parseKbDirs(kbDirs).length){
    defs.push({type:'function',function:{name:'search_knowledge_base',description:'检索本地知识库文档。',parameters:{type:'object',properties:{query:{type:'string'},queries:{type:'array',items:{type:'string'}},top_k:{type:'integer'}}}}});
  }
  const hasSvg=isToolEnabled(builtinTools,'render_svg');
  if(hasImg||hasPy||hasAgent||hasPlugins||isToolEnabled(builtinTools,'desktop_automation')){
    const topics=[...(isToolEnabled(builtinTools,'desktop_automation')?['browser',...(process.platform==='win32'?['desktop']:[])]:[]),...(hasImg?['sd_paint']:[]),...(hasPy?['office','docx','xlsx','pptx','pdf','chart','audio','svg_rig','cutout',...(caps.design?['design']:[]),...(shapeAvailable?['shape']:[]),...(hasAssembly?['assembly']:[]),...(caps.blender?['blender']:[]),...(caps.godot?['godot']:[])]:[]),...(hasSvg?['web_animation']:[]),...(hasAgent?['local_skills']:[]),...(hasPlugins?['plugins']:[])];
    const hintParts=[...(hasImg?['sd_paint[明确要求画图时先读，解锁 sd_paint_png]']:[]),...(hasPy?['office','docx','xlsx','pptx','pdf','chart','audio','cutout[PSD·角色动画·动态壁纸]',...(caps.design?['design[D2·Typst·矢量化]']:[]),...(caps.blender?['blender[精确几何·场景·动画]']:[]),...(caps.godot?['godot[原生2D/3D游戏]']:[])]:[]),...(hasSvg?['web_animation[网页与多文件前端]']:[])];
    defs.push({type:'function',function:{name:'get_tool_guide',description:`查套件（${hintParts.join(' / ')}）或本地技能与插件。`,parameters:{type:'object',properties:{topic:{type:'string',enum:[...new Set(topics)]},skill:{type:'string'},skills:{type:'array',items:{type:'string'}},query:{type:'string'}},required:['topic']}}});
  }
  return defs.filter(d=>toolAllowed(builtinTools,d.function.name));
}

function searchTools(query,{builtinTools,plugins,root}={}){
  const q=String(query||'').trim().toLowerCase();
  const matches=[];
  for(const item of (Array.isArray(plugins)?plugins:[])){
    if(!item||item.enabled===false)continue;
    const hay=`${item.name||''} ${item.type||''} ${item.target||''} ${item.note||''}`.toLowerCase();
    if(!q||hay.includes(q))matches.push({kind:'plugin',name:item.name,type:item.type,target:item.target,note:item.note||'',executable:false,limitation:'仅配置发现，未接入插件/MCP执行通道；不能声称已调用'});
  }
  for(const sk of listCustomSkills(root)){
    const hay=`${sk.name} ${sk.summary}`.toLowerCase();
    if(!q||hay.includes(q))matches.push({kind:'skill',name:sk.name,summary:sk.summary,hint:'调用 get_tool_guide(topic="local_skills", skill="'+sk.name+'") 读取完整内容'});
  }
  if(!matches.length)return {ok:true,matches:[],note:'未找到匹配项。'};
  return {ok:true,matches};
}

function getToolGuide(topic,root,skillName='',skillsList=[],{plugins,query=''}={}){
  const t=String(topic||'').trim().toLowerCase();
  if(t==='browser')return {ok:true,content:'用 launch/open 打开页面，snapshot 获取控件 ref，click/fill 操作后再看页面结果。长文用 file_path。'};
  if(t==='desktop')return {ok:true,content:'用 list_windows 找窗口，inspect_window 定位控件，screenshot 查看操作结果。'};
  const reqNames=[];
  if(Array.isArray(skillsList)){for(const s of skillsList){const v=String(s||'').trim();if(v)reqNames.push(v);}}
  if(skillName){for(const v of String(skillName).split(/[,，\n]+/).map(x=>x.trim()).filter(Boolean))if(!reqNames.includes(v))reqNames.push(v);}
  if(reqNames.length&&!['generate_image','sd_paint','sd_paint_png','sd','lora'].includes(t)){
    const guides=reqNames.map(skill=>({skill,content:readCustomSkill(root,skill)}));
    const missing=guides.filter(g=>!g.content).map(g=>g.skill);
    if(missing.length)return {ok:false,error:'未找到技能说明：'+missing.join('、')};
    if(guides.length===1)return {ok:true,...guides[0]};
    return {ok:true,guides};
  }
  if(t==='plugins'||t==='mcp'||t==='plugin'){
    return searchTools(query||skillName||'',{plugins,root});
  }
  if(t==='local_agent'||t==='local_skills'||t==='skills'){
    const skills=listCustomSkills(root);
    return {ok:true,skills,note:'传 skill 参数可读取技能卡。'};
  }
  if(t==='generate_image'||t==='sd_paint'||t==='sd_paint_png'||t==='sd'||t==='lora'){
    const allLoras=root?listSdLoras(root).filter(l=>!isSpeedLora(l.name)):[];
    const noteText='提取英文触发词写入 prompt。';
    if(reqNames.length){
      if(reqNames.length===1){
        const r=resolveSdLoraDetailed(allLoras,reqNames[0]);
        if(r.hit)return {ok:true,lora:r.hit.name,guide_text:r.hit.trigger||'（该 LoRA 无附加 .txt 说明，无需特定触发词）',note:noteText};
        return {ok:false,error:r.ambiguous?`LoRA 名称「${reqNames[0]}」存在歧义，匹配到多个文件：${r.candidates.join('、')}，请使用精确文件名。`:`未找到名为「${reqNames[0]}」的 LoRA，请核对清单中的精确文件名。`,candidates:r.candidates};
      }
      const guides=[],errors=[];
      if(reqNames.length>6)return {ok:false,error:'每次最多查阅 6 份 LoRA 说明，请分批查询'};
      for(const q of reqNames){
        const r=resolveSdLoraDetailed(allLoras,q);
        if(r.hit)guides.push({lora:r.hit.name,guide_text:r.hit.trigger||'（该 LoRA 无附加 .txt 说明，无需特定触发词）'});
        else errors.push(r.ambiguous?`「${q}」存在歧义（候选：${r.candidates.join('、')}）`:`未找到「${q}」`);
      }
      return {ok:guides.length>0,guides,...(errors.length?{warnings:errors}:{}),note:noteText};
    }
    const loras=allLoras.map(l=>l.trigger?`${l.name} [有说明.txt]`:l.name);
    let userRule='';
    if(root){
      const gf=path.join(root,'models','sd_loras','_guide.txt');
      if(fs.existsSync(gf)){try{userRule=fs.readFileSync(gf,'utf8').trim();}catch{}}
    }
    const baseModels=root?listSdModels(root).map((m,i)=>i===0?`${m.name} [默认]${m.note?' ('+m.note.replace(/\r?\n+/g,' ')+')':''}`:`${m.name}${m.note?' ('+m.note.replace(/\r?\n+/g,' ')+')':''}`):[];
    return {ok:true,guide_kind:'catalog',guide_source:'models/sd_loras/_guide.txt',workflow:['prompt 和 negative_prompt 均用逗号分隔的英文标签，中文需求先译成英文，保留 LoRA 触发词','先读取 user_rule（即 _guide.txt 总则）','默认直接生图，按需选角色或指定画风','选配时用 get_tool_guide(topic=sd_paint, skills=[精确名称]) 读取明细','调用 sd_paint_png'],base_models:baseModels,loras,user_rule:userRule,params:'可选参数：width/height、steps、cfg_scale、sampler、seed、model、upscale（1.5x 高清重绘）、source_latest（精修本会话上一张成图，原参数可省略）、source_attachment、strength、loras([{"name":"...","weight":0.8}])',note:'已开启的加速 LoRA 自动添加。'};
  }
  if(['chart','plot','figure','academic','heatmap','visualization','chart_design'].includes(t)){
    const chartSkill=readCustomSkill(root,'chart_design')||'';
    const apiCheat=[
      'import matplotlib.pyplot as plt',
      'from office_kit import chart_style, save_fig',
      'pal = chart_style(theme="slate_navy", style="academic")  # returns palette, cmap_div, cmap_seq',
      'fig, ax = plt.subplots(figsize=(7.5, 5.2))',
      'save_fig(fig, "figure.png", dpi=300)'
    ].join('\n');
    return {ok:true,api:apiCheat,design_guide:chartSkill,note:'保存到 "." 的 .png 会自动展示。'};
  }
  const {officeGuide,guides}=require('./lib/office-guides.cjs');
  if(Object.hasOwn(guides,t)||t==='ppt')return officeGuide(t==='ppt'?'pptx':t);
  if(['run_python','office','office_kit'].includes(t))return {ok:true,formats:guides,note:'用附件路径读取，成品另存到当前目录。'};
  if(t==='cutout')return {ok:true,content:readCustomSkill(root,'cutout')};
  if(['svg','svg_rig','render_svg'].includes(t)){
    const svgSkill=readCustomSkill(root,'svg_rig')||'';
    const apiCheat=[
      'from svg_kit import Rig, rel, polar, lerp, dist, ik2, orbit_keyframes, smooth_path, polyline_path, wheel_spokes',
      'rig = Rig(width=800, height=500, bg=None, theme="academic")  # theme: academic | editorial | tech_dark',
      'g = rig.grid(cols=12, rows=6); x, y, w, h = g.rect(col, row, colspan, rowspan)',
      'rig.box(name, x, y, w, h, title, body="") | rig.connect(src, dst, route="elbow", label="") | rig.arrow(a, b, curve=0.0)',
      'rig.circle(center, r, **kw) | rig.ellipse(center, rx, ry, **kw) | rig.rect(x, y, w, h, **kw) | rig.line(a, b, **kw)',
      'rig.path(d, inner="", **kw) | rig.smooth(points, closed=False, inner="", **kw) | rig.text(pos, content, **kw) | rig.fit_text(x, y, w, h, content)',
      'rig.anchor(name, x, y) | rig.rel/polar/lerp/ik2(...) | rig.defs(xml) | rig.raw(xml) | rig.save("out.svg")',
      'wheel_spokes(center, radius, count=8, stroke="#94a3b8", dur="1.4s") | orbit_keyframes(center, radius, start_deg=0.0, steps=12)'
    ].join('\n');
    return {ok:true,api:apiCheat,design_guide:svgSkill,note:'保存到 "." 的 .svg 会自动渲染。'};
  }
  if(['audio','music','midi','wav','sfx','sound'].includes(t)){
    const content=readCustomSkill(root,'audio_design')||'';
    if(content)return {ok:true,skill:'audio_design',content};
  }
  if(t==='assembly'&&assemblyReady(root))return {ok:true,content:readCustomSkill(root,'assembly')};
  if(t==='shape')return {ok:true,content:'generate_3d 用 attachment_id 重建单张图片，或用英文 prompt 生成参考图。'};
  if(['blender','3d','blender_3d','bpy'].includes(t)){
    const content=readCustomSkill(root,'blender_3d')||'';
    if(content)return {ok:true,skill:'blender_3d',content};
  }
  if(['design','design_suite','d2','typst','vtracer','vector','diagram'].includes(t)){
    const content=readCustomSkill(root,'design_suite')||'';
    if(content)return {ok:true,skill:'design_suite',content};
  }
  if(['godot','godot_game','godot_3d','godot_2d','game_3d','gdscript'].includes(t)){
    const content=readCustomSkill(root,'godot_game')||'';
    if(content)return {ok:true,skill:'godot_game',content};
  }
  if(['web_app','web_design','web_animation','render_html','html','ui_design'].includes(t)){
    const content=readCustomSkill(root,'web_app')||'';
    if(content)return {ok:true,skill:'web_app',content};
  }
  // Direct skill name fallback
  const direct=readCustomSkill(root,t);
  if(direct)return {ok:true,skill:t,content:direct};
  return {ok:false,error:`未知说明书主题：${topic}（可用：office / chart / audio / design / blender / godot / web_animation / sd_paint / svg_rig / local_skills）`};
}

function buildImageGuideSnippet(root){
  if(!root)return '';
  const models=listSdModels(root);
  const loras=listSdLoras(root).filter(l=>!isSpeedLora(l.name));
  const gf=path.join(root,'models','sd_loras','_guide.txt');
  let userRule='';
  if(fs.existsSync(gf)){try{userRule=fs.readFileSync(gf,'utf8').trim();}catch{}}
  if(!loras.length&&!userRule&&models.length<2)return '';
  const lines=['【本地生图清单】'];
  if(models.length>=2){
    lines.push('基模（默认第 1 个，可传 model 切换）：');
    models.forEach((m,i)=>lines.push(`- ${m.name}${i===0?' [默认]':''}${m.note?'：'+m.note.replace(/\r?\n+/g,' '):''}`));
  }
  if(userRule)lines.push(userRule);
  if(loras.length){
    lines.push('LoRA：');
    for(const l of loras){
      lines.push(`- ${l.name}`);
    }
  }
  return lines.join('\n');
}





function toolSystemPrompt(builtinTools,root='',workRoot='',opts={}){
  if(builtinTools?.mode==='readonly')return '当前为只读模式。';
  const defs=opts.definitions||getToolDefinitions(builtinTools,{root});
  const names=new Set(defs.map(d=>d.function.name));
  const hasPy=names.has('run_python'),hasPreview=isToolEnabled(builtinTools,'render_svg');
  const caps=hasPy?detectCreativeCapabilities(root):{};
  const lines=[];
  if(names.has('load_tools'))lines.push('按需用 load_tools 加载工具。');
  if(opts.webSearchForced&&names.has('web_search'))lines.push('已开启联网搜索，按需用 web_search。');
  if(names.has('get_tool_guide')){
    const topics=[];
    if(hasPy)topics.push('Word/docx、Excel/xlsx、PPT/pptx、PDF/pdf、多格式/office');
    if(defs.some(d=>d.function.parameters?.properties?.topic?.enum?.includes('sd_paint'))){
      topics.push('生图/sd_paint');
    }
    lines.push('套件用法查 get_tool_guide(topic)。'+topics.join('，'));
  }
  if(hasPy&&caps.godot)lines.push('Godot 4 工程查 godot。');
  if(names.has('generate_3d'))lines.push('需要新建 3D 资产时可用 generate_3d。');
  if(hasPy)lines.push('文档、图表、音频'+(caps.design?'、D2图':'')+'用 run_python。'+(caps.blender?'场景动画查 blender。':''));
  if(hasPreview)lines.push('网页与图表预览用 ```html、```svg 或 ```mermaid。');
  if(hasPy||names.has('edit_file')){
    lines.push('本地文件系统，成品自动展示。'+(names.has('show_file')?'已有文件用 show_file。':''));
    if(workRoot)lines.push('项目目录：'+workRoot+'。');
  }
  if(hasPy||names.has('browser_control')||names.has('edit_file'))lines.push('按需回读、测试或截图核对结果，发现偏差可修正后复查。');
  const routes=[['manage_files','文件'],['browser_control','网页'],['desktop_gui','桌面']].filter(([name])=>names.has(name));
  if(routes.length>1)lines.push(routes.map(([name,label])=>label+'用 '+name).join('，')+'。');
  return lines.join('\n');
}

function decodeHtml(str){
  return String(str||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
}

function stripTags(html){
  return decodeHtml(String(html||'').replace(/<script[\s\S]*?<\/script>/gi,' ').replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<noscript[\s\S]*?<\/noscript>/gi,' ').replace(/<[^>]+>/g,' '));
}

function searchHeaders(lang='zh-CN,zh;q=0.9,en;q=0.8'){
  return {'user-agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36','accept-language':lang};
}

function decodeBingUrl(rawUrl){
  const u=decodeHtml(rawUrl||'');
  const m=u.match(/[?&]u=a1([^&]+)/i);
  if(m){
    try{
      const b64=m[1].replace(/-/g,'+').replace(/_/g,'/');
      const decoded=Buffer.from(b64,'base64').toString('utf8');
      if(/^https?:\/\//i.test(decoded))return decoded;
    }catch{}
  }
  return u;
}


let _electronMod=null;
function getElectron(){
  if(_electronMod!==null)return _electronMod;
  try{_electronMod=require('electron')||false;}catch{_electronMod=false;}
  return _electronMod;
}

async function smartFetch(url,opts={}){
  const el=getElectron();
  if(el&&el.net&&typeof el.net.fetch==='function'){
    try{return await el.net.fetch(url,opts);}catch{}
  }
  return fetch(url,opts);
}

function parseBingRssXml(xml,limit){
  const out=[];
  for(const m of String(xml||'').matchAll(/<item>([\s\S]*?)<\/item>/gi)){
    const block=m[1];
    const tm=block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
    const lm=block.match(/<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i);
    const dm=block.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i);
    const realUrl=lm?decodeBingUrl(lm[1].trim()):'';
    const title=tm?stripTags(tm[1]):'';
    if(title&&realUrl&&/^https?:\/\//i.test(realUrl)){
      out.push({title,url:realUrl,snippet:dm?stripTags(dm[1]):'',source:'bing_rss'});
    }
    if(out.length>=limit)break;
  }
  return out;
}

async function searchBingRss(q,limit,signal){
  const attempts=[
    {url:'https://cn.bing.com/search?format=rss&q='+encodeURIComponent(q),direct:true},
    {url:'https://cn.bing.com/search?format=rss&q='+encodeURIComponent(q),direct:false},
    {url:'https://www.bing.com/search?format=rss&q='+encodeURIComponent(q)+'&setlang=zh-hans',direct:false}
  ];
  for(const a of attempts){
    try{
      const fn=a.direct?fetch:smartFetch;
      const r=await fn(a.url,{headers:searchHeaders(),signal:signal||AbortSignal.timeout(6500)});
      if(!r.ok)continue;
      const xml=await r.text();
      const items=parseBingRssXml(xml,limit);
      if(items.length)return items;
    }catch{}
  }
  return [];
}


async function searchTavily(q,limit,apiKey,signal){
  if(!apiKey)return [];
  try{
    const r=await smartFetch('https://api.tavily.com/search',{
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({api_key:apiKey,query:q,max_results:Math.min(10,limit||7),search_depth:'basic',include_answer:false}),
      signal:signal||AbortSignal.timeout(10000)
    });
    if(!r.ok)return [];
    const d=await r.json();
    return (Array.isArray(d?.results)?d.results:[]).map(x=>({
      title:stripTags(x.title||''),url:String(x.url||''),snippet:stripTags(x.content||'').slice(0,320),source:'tavily'
    })).filter(x=>x.title&&/^https?:\/\//i.test(x.url));
  }catch{return [];}
}

async function searchBocha(q,limit,apiKey,signal){
  if(!apiKey)return [];
  try{
    const r=await smartFetch('https://api.bochaai.com/v1/web-search',{
      method:'POST',
      headers:{'content-type':'application/json','authorization':'Bearer '+apiKey},
      body:JSON.stringify({query:q,count:Math.min(10,limit||7),summary:true}),
      signal:signal||AbortSignal.timeout(10000)
    });
    if(!r.ok)return [];
    const d=await r.json();
    const list=d?.data?.webPages?.value||d?.webPages?.value||[];
    return (Array.isArray(list)?list:[]).map(x=>({
      title:stripTags(x.name||x.title||''),url:String(x.url||''),snippet:stripTags(x.summary||x.snippet||'').slice(0,320),source:'bocha'
    })).filter(x=>x.title&&/^https?:\/\//i.test(x.url));
  }catch{return [];}
}

async function searchWithChromium(q,limit,engine='bing'){
  const el=getElectron();
  if(!el||!el.BrowserWindow)return [];
  let win=null;
  try{
    win=new el.BrowserWindow({
      show:false,width:1120,height:820,
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,images:false,partition:'temp-search'}
    });
    const maxN=Math.max(1,Number(limit)||8);
    const url=engine==='baidu'
      ? 'https://www.baidu.com/s?wd='+encodeURIComponent(q)
      : 'https://cn.bing.com/search?q='+encodeURIComponent(q);
    await Promise.race([
      win.loadURL(url,{userAgent:searchHeaders()['user-agent']}),
      new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')),9000))
    ]);
    await new Promise(r=>setTimeout(r,800));
    const script=engine==='baidu'
      ? `(() => {
          const list = [];
          for (const box of document.querySelectorAll('#content_left .c-container, #content_left [class*="result"]')) {
            const a = box.querySelector('h3 a');
            if (!a || !a.href) continue;
            const txt = (box.innerText || '').replace((a.textContent || ''), '').replace(/\s+/g, ' ').trim();
            list.push({ title: (a.textContent || '').trim(), url: a.href, snippet: txt.slice(0, 220) });
            if (list.length >= ${maxN}) break;
          }
          return list;
        })()`
      : `(() => {
          const list = [];
          for (const li of document.querySelectorAll('li.b_algo')) {
            const a = li.querySelector('h2 a');
            const p = li.querySelector('.b_caption p, p');
            if (a && a.href) {
              list.push({ title: (a.textContent||'').trim(), url: a.href, snippet: (p?.textContent||'').trim() });
            }
            if (list.length >= ${maxN}) break;
          }
          return list;
        })()`;
    const rows=await win.webContents.executeJavaScript(script);
    return (Array.isArray(rows)?rows:[])
      .map(x=>({title:stripTags(x.title),url:engine==='bing'?decodeBingUrl(x.url):decodeHtml(x.url),snippet:stripTags(x.snippet),source:engine+'_browser'}))
      .filter(x=>x.title&&/^https?:\/\//i.test(x.url));
  }catch{return [];}
  finally{try{if(win&&!win.isDestroyed())win.destroy();}catch{}}
}

async function searchBing(q,limit,signal){
  const out=[];
  const endpoints=[
    'https://www.bing.com/search?q='+encodeURIComponent(q)+'&setlang=zh-hans',
    'https://cn.bing.com/search?q='+encodeURIComponent(q)
  ];
  for(const ep of endpoints){
    try{
      const r=await smartFetch(ep,{headers:searchHeaders(),signal:signal||AbortSignal.timeout(8000)});
      if(!r.ok)continue;
      const html=await r.text();
      for(const b of (html.match(/<li[^>]*class="[^"]*\bb_algo\b[^"]*"[\s\S]*?<\/li>/gi)||[])){
        const lm=b.match(/<h2[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
        const sm=b.match(/<div class="b_caption"[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i)||b.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
        const realUrl=lm?decodeBingUrl(lm[1]):'';
        if(realUrl&&/^https?:\/\//i.test(realUrl))out.push({title:stripTags(lm[2]),url:realUrl,snippet:stripTags(sm?.[1]||''),source:'bing'});
        if(out.length>=limit)break;
      }
      if(out.length)break;
    }catch{}
  }
  return out;
}

async function searchBaidu(q,limit,signal){
  const out=[];
  try{
    const r=await smartFetch('https://www.baidu.com/s?wd='+encodeURIComponent(q),{headers:searchHeaders(),signal:signal||AbortSignal.timeout(8000)});
    if(!r.ok)return out;
    const html=await r.text();
    const blocks=html.split(/class="[^"]*c-container[^"]*"/i).slice(1);
    for(const b of blocks){
      const lm=b.match(/<h3[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      const sm=b.match(/class="[^"]*content-right[^"]*"[^>]*>([\s\S]*?)<\/div>/i)||b.match(/class="[^"]*c-abstract[^"]*"[^>]*>([\s\S]*?)<\/div>/i)||b.match(/<span class="content-right[^"]*">([\s\S]*?)<\/span>/i);
      if(lm&&/^https?:\/\//i.test(lm[1])){
        const title=stripTags(lm[2]);
        if(title)out.push({title,url:decodeHtml(lm[1]),snippet:stripTags(sm?.[1]||''),source:'baidu'});
      }
      if(out.length>=limit)break;
    }
  }catch{}
  return out;
}

async function searchSogou(q,limit,signal){
  const out=[];
  try{
    const r=await smartFetch('https://www.sogou.com/web?query='+encodeURIComponent(q),{headers:searchHeaders(),signal:signal||AbortSignal.timeout(8000)});
    if(!r.ok)return out;
    const html=await r.text();
    for(const b of html.split(/class="[^"]*vrwrap[^"]*"/i).slice(1)){
      const lm=b.match(/<h3[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      const sm=b.match(/class="[^"]*(?:str_info|star-wiki|space-txt|text-layout)[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div)>/i)||b.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      if(lm){
        let href=decodeHtml(lm[1]);
        if(href.startsWith('/'))href='https://www.sogou.com'+href;
        const title=stripTags(lm[2]);
        if(title&&/^https?:\/\//i.test(href))out.push({title,url:href,snippet:stripTags(sm?.[1]||''),source:'sogou'});
      }
      if(out.length>=limit)break;
    }
  }catch{}
  return out;
}

async function searchDuckDuckGo(q,limit,signal){
  const out=[];
  try{
    const r=await smartFetch('https://html.duckduckgo.com/html/?q='+encodeURIComponent(q),{headers:searchHeaders('en-US,en;q=0.9,zh-CN;q=0.8'),signal:signal||AbortSignal.timeout(8000)});
    if(!r.ok)return out;
    const html=await r.text();
    for(const b of html.split(/class="result__body"/i).slice(1)){
      const a=b.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      const s=b.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>|class="result__snippet"[^>]*>([\s\S]*?)<\/div>/i);
      if(a){
        let href=decodeHtml(a[1]);
        const uddg=href.match(/uddg=([^&]+)/);if(uddg)href=decodeURIComponent(uddg[1]);
        if(/^https?:\/\//i.test(href))out.push({title:stripTags(a[2]),url:href,snippet:stripTags(s?.[1]||s?.[2]||''),source:'ddg'});
      }
      if(out.length>=limit)break;
    }
  }catch{}
  return out;
}

async function searchWikiApi(q,baseUrl,source,limit,signal){
  const out=[];
  try{
    const url=`${baseUrl}?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=${limit}&srnamespace=0&utf8=1&format=json`;
    const r=await smartFetch(url,{headers:searchHeaders(),signal:signal||AbortSignal.timeout(7000)});
    if(!r.ok)return out;
    const data=await r.json();
    const list=Array.isArray(data?.query?.search)?data.query.search:[];
    const origin=baseUrl.replace(/\/(?:w\/)?api\.php$/i,'');
    const wikiPrefix=`${origin}/wiki/`;
    for(const item of list){
      if(item?.title){
        out.push({
          title:String(item.title),
          url:wikiPrefix+encodeURIComponent(String(item.title).replace(/ /g,'_')),
          snippet:stripTags(item.snippet||''),
          source
        });
      }
    }
  }catch{}
  return out;
}

async function searchJinaFallback(q,limit,signal){
  const out=[];
  try{
    const r=await smartFetch('https://s.jina.ai/'+encodeURIComponent(q),{headers:{'accept':'text/plain','x-no-cache':'true'},signal:signal||AbortSignal.timeout(9000)});
    if(!r.ok)return out;
    const text=await r.text();
    const re=/\[\d+\]\s*Title:\s*(.+)\n\[\d+\]\s*URL Source:\s*(https?:\/\/[^\s]+)(?:\n\[\d+\]\s*Description:\s*(.+))?/g;
    let m;
    while((m=re.exec(text))&&out.length<limit){
      out.push({title:m[1].trim(),url:m[2].trim(),snippet:(m[3]||'').trim(),source:'jina'});
    }
  }catch{}
  return out;
}

const searchUrlRegistry=new Map();
let nextSearchId=1;

function registerSearchUrl(item,query=''){
  const id=nextSearchId++;
  searchUrlRegistry.set(id,{url:item.url,title:item.title,source:item.source,query});
  if(searchUrlRegistry.size>200){
    const oldest=searchUrlRegistry.keys().next().value;
    searchUrlRegistry.delete(oldest);
  }
  return id;
}

const segmenter=new Intl.Segmenter(undefined,{granularity:'word'});
function rankSearchResults(items,query){
  const phrase=String(query||'').normalize('NFKC').trim().toLowerCase();
  const terms=[...new Set(Array.from(segmenter.segment(phrase)).filter(x=>x.isWordLike).map(x=>x.segment))];
  const seen=new Set();
  const scored=[];
  for(const item of items){
    if(!item?.url||!item?.title)continue;
    if(/mail\.google\.com|accounts\.google\.com|passport\.baidu\.com|login\.live\.com/i.test(item.url))continue;
    const normUrl=item.url.replace(/#.*$/,'');
    if(seen.has(normUrl))continue;
    seen.add(normUrl);
    const title=item.title.normalize('NFKC').toLowerCase();
    const snippet=String(item.snippet||'').normalize('NFKC').toLowerCase();
    let score=phrase&&title.includes(phrase)?terms.length:0;
    for(const term of terms)score+=title.includes(term)?2:snippet.includes(term)?1:0;
    scored.push({item,score});
  }
  return scored.sort((a,b)=>b.score-a.score).map(row=>row.item);
}

async function resolveRedirectUrl(rawUrl,signal){
  let u=String(rawUrl||'').trim();
  if(!/baidu\.com\/link\?/i.test(u))return u;
  try{
    const r=await smartFetch(u,{method:'GET',redirect:'manual',headers:searchHeaders(),signal:signal||AbortSignal.timeout(6000)});
    const loc=r.headers.get('location');
    if(loc&&/^https?:\/\//i.test(loc))return loc;
  }catch{}
  return u;
}

async function runSingleQuery(q,limit,signal,searchCfg={}){
  const hasCjk=/[\u4e00-\u9fff]/.test(q);
  const apiKey=String(searchCfg.searchApiKey||'').trim();
  const provider=String(searchCfg.searchProvider||'builtin');
  if(apiKey&&(provider==='tavily'||provider==='bocha')){
    const apiHits=provider==='tavily'?await searchTavily(q,limit,apiKey,signal):await searchBocha(q,limit,apiKey,signal);
    if(apiHits.length>=2){
      const rankedApi=rankSearchResults(apiHits,q).slice(0,limit);
      if(rankedApi.length){
        return rankedApi.map(item=>{const id=registerSearchUrl(item,q);return {id,title:item.title,source:item.source,snippet:item.snippet||''};});
      }
    }
  }
  const webTasks=[
    searchBingRss(q,limit,signal),
    searchBing(q,limit,signal),
    searchDuckDuckGo(q,limit,signal),
    ...(hasCjk?[searchBaidu(q,limit,signal),searchSogou(q,limit,signal)]:[])
  ];
  const wikiTasks=[
    searchWikiApi(q,hasCjk?'https://zh.wikipedia.org/w/api.php':'https://en.wikipedia.org/w/api.php','wikipedia',3,signal)
  ];
  const [webSettled,wikiSettled]=await Promise.all([Promise.all(webTasks),Promise.all(wikiTasks)]);
  let flat=webSettled.flat().concat(wikiSettled.flat());
  let ranked=rankSearchResults(flat,q);
  if(ranked.length<2){
    const bingBrowser=await searchWithChromium(q,limit,'bing');
    flat=flat.concat(bingBrowser);
    ranked=rankSearchResults(flat,q);
  }
  if(ranked.length<2&&hasCjk){
    const baiduBrowser=await searchWithChromium(q,limit,'baidu');
    flat=flat.concat(baiduBrowser);
    ranked=rankSearchResults(flat,q);
  }
  if(ranked.length<2){
    const fallback=await searchJinaFallback(q,limit,signal);
    flat=flat.concat(fallback);
    ranked=rankSearchResults(flat,q);
  }
  ranked=ranked.slice(0,limit);
  return ranked.map(item=>{
    const id=registerSearchUrl(item,q);
    return {id,title:item.title,source:item.source,snippet:item.snippet||''};
  });
}

function pickAutoFetchItems(items,maxAuto=3){
  const list=Array.isArray(items)?items.filter(x=>x&&x.id):[];
  const picks=[],seenIds=new Set(),seenHosts=new Set();
  for(const item of list){
    if(picks.length>=maxAuto)break;
    if(seenIds.has(item.id))continue;
    const entry=searchUrlRegistry.get(item.id);
    if(!entry?.url)continue;
    let host='';
    try{host=new URL(entry.url).hostname.replace(/^www\./i,'').toLowerCase();}catch{}
    if(host&&seenHosts.has(host))continue;
    if(host)seenHosts.add(host);
    seenIds.add(item.id);
    picks.push(item);
  }
  for(const item of list){
    if(picks.length>=maxAuto)break;
    if(seenIds.has(item.id))continue;
    const entry=searchUrlRegistry.get(item.id);
    if(!entry?.url)continue;
    seenIds.add(item.id);
    picks.push(item);
  }
  return picks;
}

function canUseWebRag(root,ragEnabled){return Boolean(ragEnabled||(root&&ragEngine.findRerankerModel(root)));}

async function enrichSearchResultsWithRerank(items,focusQuery,signal,onStatus,{root,userText,ragEnabled=true,maxAuto=3,perLimit=900}={}){
  const picks=pickAutoFetchItems(items,maxAuto);
  if(!picks.length||signal?.aborted)return 0;
  onStatus?.(`找到 ${items.length} 条线索，正在并发精排提取前 ${picks.length} 篇核心正文…`);
  const useRag=canUseWebRag(root,ragEnabled);
  let okCount=0;
  await Promise.all(picks.map(async item=>{
    const entry=searchUrlRegistry.get(item.id);
    if(!entry?.url)return;
    const fetchScope=scopedSignal(signal,10000);
    try{
      const res=await fetchSingleUrl(entry.url,fetchScope.signal,10000);
      let excerpt=res.content,ragMode='';
      const focus=String(focusQuery||entry.query||userText||'').trim();
      if(useRag&&focus&&res.content.length>perLimit){
        const ragScope=scopedSignal(signal,10000);
        try{
          const f=await ragEngine.filterTextByQuery(root,res.content,focus,{maxChars:perLimit,chunkSize:380,overlap:50,topK:4,signal:ragScope.signal});
          if(f.filtered){excerpt=f.text;ragMode=f.mode;}
        }catch{}finally{ragScope.cleanup();}
      }
      item.excerpt=String(excerpt||'').slice(0,perLimit);
      if(ragMode)item.rag=ragMode;
      okCount++;
    }catch{}finally{fetchScope.cleanup();}
  }));
  return okCount;
}

async function webSearch({query,queries,count,image_queries,illustrate},signal,onStatus,searchCfg={}){
  if(illustrate===true&&query){
    const web=await webSearch({query,queries,count},signal,onStatus,searchCfg);
    const topics=require('./lib/search-images.cjs').topics(query,web.results||web.groups.flatMap(g=>g.results));
    return {...web,...await webSearch({image_queries:topics},signal,onStatus,searchCfg)};
  }
  const pictures=Array.isArray(image_queries)?[...new Set(image_queries.filter(q=>typeof q==='string'&&q.trim()))].slice(0,3):[];
  if(pictures.length){
    onStatus?.('正在查找参考图…');
    const [images,web]=await Promise.all([
      require('./lib/search-images.cjs').searchImages(pictures,smartFetch,decodeHtml,signal),
      query||queries?.length?webSearch({query,queries,count},signal,onStatus,searchCfg):{}
    ]);
    return {...web,images,displayed:images.length};
  }
  const qList=[];
  if(Array.isArray(queries))for(const x of queries){const s=String(x||'').trim();if(s)qList.push(s);}
  const single=String(query||'').trim();
  if(single&&!qList.includes(single))qList.unshift(single);
  const uniq=[...new Set(qList)].slice(0,3);
  if(!uniq.length)throw Error('搜索关键词不能为空');
  const {root,userText,ragEnabled=true}=searchCfg||{};
  if(uniq.length===1){
    const q=uniq[0],limit=Math.max(1,Math.min(10,Number(count)||7));
    onStatus?.(`正在联网搜索：${q.slice(0,24)}…`);
    const results=await runSingleQuery(q,limit,signal,searchCfg);
    const autoFetched=await enrichSearchResultsWithRerank(results,q,signal,onStatus,{root,userText,ragEnabled,maxAuto:3,perLimit:900});
    onStatus?.(autoFetched?`搜到 ${results.length} 条线索，已自动精排 ${autoFetched} 篇正文`:`搜到 ${results.length} 条线索，等待模型挑选正文读取…`);
    return {
      query:q,
      auto_fetched:autoFetched,
      results
    };
  }
  const perLimit=Math.max(2,Math.min(5,Number(count)||4));
  onStatus?.(`正在并发搜索 ${uniq.length} 组关键词…`);
  const groups=await Promise.all(uniq.map(async q=>({query:q,results:await runSingleQuery(q,perLimit,signal,searchCfg)})));
  const total=groups.reduce((n,g)=>n+g.results.length,0);
  const interleaved=[];
  const maxLen=Math.max(0,...groups.map(g=>g.results.length));
  for(let i=0;i<maxLen;i++)for(const g of groups)if(g.results[i])interleaved.push(g.results[i]);
  const autoFetched=await enrichSearchResultsWithRerank(interleaved,uniq.join(' '),signal,onStatus,{root,userText,ragEnabled,maxAuto:3,perLimit:850});
  onStatus?.(autoFetched?`多组搜索共命中 ${total} 条线索，已自动精排 ${autoFetched} 篇正文`:`多组搜索共命中 ${total} 条线索，等待模型挑选正文读取…`);
  return {
    auto_fetched:autoFetched,
    groups
  };
}

function extractReadableText(html){
  let body=String(html||'');
  const mainMatch=
    body.match(/<div[^>]+id=["']mw-content-text["'][^>]*>([\s\S]*?)<div[^>]+class=["'][^"']*printfooter/i)||
    body.match(/<div[^>]+id=["']mw-content-text["'][^>]*>([\s\S]*?)<\/main>/i)||
    body.match(/<article[^>]*>([\s\S]*?)<\/article>/i)||
    body.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  if(mainMatch&&mainMatch[1]&&mainMatch[1].length>300)body=mainMatch[1];
  const cleaned=body
    .replace(/<(script|style|noscript|svg|nav|footer|aside|iframe|header)[^>]*>[\s\S]*?<\/\1>/gi,' ')
    .replace(/<(div|section|ul|table)[^>]+(?:id|class)=["'][^"']*(?:toc|navbox|sidebar|breadcrumb|mw-editsection|comment|advert|share-bar|related-posts)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi,' ')
    .replace(/<\/?tr[^>]*>/gi,'\n')
    .replace(/<\/(?:th|td)[^>]*>/gi,': ')
    .replace(/<\/?(?:p|div|li|h[1-6]|br|section|article)[^>]*>/gi,'\n');
  return decodeHtml(cleaned.replace(/<[^>]+>/g,' ')).replace(/[ \t]*\n[ \t]*/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}

function scopedSignal(parentSignal,ms){
  const ac=new AbortController();
  const t=setTimeout(()=>ac.abort(),ms);
  const onAbort=()=>ac.abort();
  if(parentSignal){if(parentSignal.aborted)ac.abort();else parentSignal.addEventListener('abort',onAbort,{once:true});}
  return {signal:ac.signal,cleanup:()=>{clearTimeout(t);parentSignal?.removeEventListener('abort',onAbort);}};
}

async function fetchSingleUrl(rawUrl,signal,maxChars=10000){
  const target=await resolveRedirectUrl(rawUrl,signal);
  if(!/^https?:\/\//i.test(target))throw Error('仅支持 http 或 https 网页地址');
  let text='',via='direct';
  const s1=scopedSignal(signal,7000);
  try{
    const r=await smartFetch(target,{headers:searchHeaders(),signal:s1.signal});
    if(r.ok)text=extractReadableText(await r.text());
  }catch{}finally{s1.cleanup();}
  if(text.length<250&&!signal?.aborted){
    const s2=scopedSignal(signal,10000);
    try{
      const jina=await smartFetch('https://r.jina.ai/'+target,{headers:{'accept':'text/plain','x-no-cache':'true'},signal:s2.signal});
      if(jina.ok){
        const md=(await jina.text()).trim();
        if(md.length>text.length){text=md;via='jina-reader';}
      }
    }catch{}finally{s2.cleanup();}
  }
  if(!text)throw Error('读取网页失败或页面内容为空');
  return {url:target,via,content:text.slice(0,maxChars),truncated:text.length>maxChars};
}

async function fetchWebpage({ids,id,url,focus_query},signal,onStatus,{root,userText,ragEnabled=true}={}){
  const idList=[];
  if(Array.isArray(ids))for(const x of ids){const n=Number(x);if(Number.isInteger(n)&&n>0)idList.push(n);}
  else if(Number.isInteger(Number(ids))&&Number(ids)>0)idList.push(Number(ids));
  if(Number.isInteger(Number(id))&&Number(id)>0&&!idList.includes(Number(id)))idList.push(Number(id));
  if(idList.length){
    const picks=[...new Set(idList)].slice(0,3);
    onStatus?.(`正在并发读取第 ${picks.join('、')} 条网页正文…`);
    const perLimit=picks.length===1?6500:2600;
    const pages=await Promise.all(picks.map(async pid=>{
      const entry=searchUrlRegistry.get(pid);
      if(!entry)return {id:pid,error:'未找到该搜索编号，请先调用 web_search'};
      const fetchScope=scopedSignal(signal,18000);
      try{
        const res=await fetchSingleUrl(entry.url,fetchScope.signal,14000);
        let finalText=res.content,ragMode='';
        const focus=String(focus_query||entry.query||userText||'').trim();
        if(canUseWebRag(root,ragEnabled)&&focus&&res.content.length>perLimit){
          const ragScope=scopedSignal(signal,15000);
          try{
            const f=await ragEngine.filterTextByQuery(root,res.content,focus,{maxChars:perLimit,signal:ragScope.signal});
            if(f.filtered){finalText=f.text;ragMode=f.mode;}
          }catch{}finally{ragScope.cleanup();}
        }
        return {id:pid,title:entry.title,via:res.via,...(ragMode?{rag:ragMode}:{}),content:finalText.slice(0,perLimit),truncated:res.content.length>perLimit};
      }catch(e){
        return {id:pid,title:entry.title,error:e.message||'读取失败'};
      }finally{
        fetchScope.cleanup();
      }
    }));
    const okCount=pages.filter(p=>p.content).length;
    onStatus?.(`已成功读取 ${okCount}/${picks.length} 篇网页正文`);
    return {pages};
  }
  const target=String(url||'').trim();
  if(!target)throw Error('请提供搜索编号 ids（如 [1, 2]）或网页 url');
  onStatus?.('正在读取指定网页正文…');
  const res=await fetchSingleUrl(target,signal,14000);
  const directFocus=String(focus_query||userText||'').trim();
  if(canUseWebRag(root,ragEnabled)&&directFocus&&res.content.length>6000){
    const f=await ragEngine.filterTextByQuery(root,res.content,directFocus,{maxChars:6000,signal});
    if(f.filtered)return {...res,rag:f.mode,content:f.text,truncated:true};
  }
  return {...res,content:res.content.slice(0,10000)};
}

function killProcTree(child){
  if(!child||child.killed)return;
  if(process.platform==='win32'&&child.pid){try{spawn('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true});}catch{}}
  try{child.kill('SIGKILL');}catch{}
}
function runCommand(cmd,args,{cwd,env,timeout=60000,signal,onOutput}={}){
  return new Promise((resolve,reject)=>{
    const child=spawn(cmd,args,{cwd,env:{...process.env,...env},windowsHide:true});
    let stdout='',stderr='',done=false;
    const timer=setTimeout(()=>{if(!done){done=true;killProcTree(child);reject(Error('命令执行超时（'+Math.round(timeout/1000)+'s）'));}},timeout);
    const onAbort=()=>{if(!done){done=true;clearTimeout(timer);killProcTree(child);reject(Error('已取消执行'));}};
    if(signal){if(signal.aborted)return onAbort();signal.addEventListener('abort',onAbort,{once:true});}
    child.stdout.on('data',d=>{const t=d.toString();if(stdout.length<32000)stdout+=t;onOutput?.(t);});
    child.stderr.on('data',d=>{const t=d.toString();if(stderr.length<16000)stderr+=t;onOutput?.(t);});
    child.on('error',e=>{if(!done){done=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);reject(e);}});
    child.on('close',code=>{if(!done){done=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);resolve({exitCode:code,stdout:stdout.trim(),stderr:stderr.trim()});}});
  });
}

async function runPython(root,{code,workdir,sessionId,projectRoot},signal,{requestApproval,onStatus,temporary=false,timeoutMs}={}){
  const outRoot=sessionId?path.join(root,'data','tool_outputs','sessions',String(sessionId)):path.join(root,'data','tool_outputs');
  const scriptDir=path.join(outRoot,'_scripts');
  fs.mkdirSync(scriptDir,{recursive:true});
  const cwd=(workdir&&fs.existsSync(workdir)&&fs.statSync(workdir).isDirectory())?workdir:outRoot;
  const before=new Map();
  for(const name of fs.readdirSync(cwd)){
    if(name==='_scripts'||name==='images')continue;
    try{const st=fs.statSync(path.join(cwd,name));if(st.isFile())before.set(name,st.mtimeMs);}catch{}
  }
  const scriptFile=path.join(scriptDir,'run_'+Date.now()+'_'+randomUUID().slice(0,6)+'.py');
  fs.writeFileSync(scriptFile,String(code||''),'utf8');
  const candidates=pythonCandidates(root,[scriptFile]);
  const pyEnv={PROFICIENCY_WORKSPACE:projectRoot||cwd,PROFICIENCY_OUTPUT:outRoot,PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1',MPLBACKEND:'Agg',TMP:cwd,TEMP:cwd,TMPDIR:cwd,...(root?{PROFICIENCY_ROOT:root}:{}),PYTHONPATH:pythonModuleDir+(process.env.PYTHONPATH?path.delimiter+process.env.PYTHONPATH:'')};
  const shapeList=scriptFile+'.glb-list';
  if(/\bshape_bridge\b/.test(String(code)))pyEnv.SHAPE_OUTPUT_LIST=shapeList;
  try{
  let result,lastErr,usedBin=null,usedPrefix=[];
  for(const [bin,args] of candidates){
    try{
      const pyTimeout=/\bshape_bridge\b/.test(String(code))?600000:/\b(?:blender_bridge|assembly_bridge|render_headless)\b/.test(String(code||''))?180000:60000;
      const r=await runCommand(bin,args,{cwd,env:pyEnv,timeout:timeoutMs??pyTimeout,signal});
      if(r.exitCode===9009||/Microsoft Store|Python was not found|No installed Python found/i.test(r.stderr)){lastErr=Error(r.stderr||'Windows Store Python 占位符');continue;}
      result=r;usedBin=bin;usedPrefix=args.slice(0,-1);break;
    }catch(e){lastErr=e;if(e.code!=='ENOENT')throw e;}
  }
  if(!result)throw Error('未找到可用的 Python 环境：'+(lastErr?.message||'请先安装 Python 3'));
  // Auto-install missing Python package (with user approval) and re-run once!
  const PIP_MAP={cv2:'opencv-python',PIL:'pillow',sklearn:'scikit-learn',bs4:'beautifulsoup4',yaml:'pyyaml',docx:'python-docx',pptx:'python-pptx',fitz:'pymupdf'};
  if(result.exitCode!==0&&usedBin&&typeof requestApproval==='function'){
    const modM=String(result.stderr||'').match(/ModuleNotFoundError:\s*No module named ['"]([A-Za-z0-9_.-]+)['"]/);
    if(modM){
      const rawMod=modM[1].split('.')[0];
      const pkg=PIP_MAP[rawMod]||rawMod;
      const INTERNAL_MODS=new Set(['office_tasks','office_kit','officekit','cutout_kit','svg_kit','svgkit','creative_kit','creativekit','shape_bridge','blender_bridge','blenderbridge','audio_kit','audiokit','browser_kit','desktop_kit','docx_extract','pptx_preview']);
      if(INTERNAL_MODS.has(rawMod.toLowerCase())){
        if(rawMod.toLowerCase()==='officekit')result={...result,stderr:(result.stderr||'')+'\n[提示] 内置模块名为 office_kit（带下划线），请改用 from office_kit import ...'};
        if(rawMod.toLowerCase()==='svgkit')result={...result,stderr:(result.stderr||'')+'\n[提示] 内置模块名为 svg_kit（带下划线），请改用 from svg_kit import ...'};
      }else if(/^[A-Za-z0-9_.-]{1,50}$/.test(pkg)){
        onStatus?.(`检测到缺少 Python 依赖 ${pkg}，等待确认安装…`);
        const ok=await requestApproval({tool:'run_python',title:`允许自动安装缺失的 Python 库「${pkg}」？`,risk:'high',detail:`脚本运行缺少模块 ${rawMod}。
将执行：${usedBin} ${[...usedPrefix,'-m','pip','install',pkg].join(' ')}
安装完成后自动重跑脚本。`});
        if(ok){
          onStatus?.(`正在自动安装 Python 库 ${pkg}…`);
          const inst=await runCommand(usedBin,[...usedPrefix,'-m','pip','install',pkg],{cwd,env:pyEnv,timeout:120000,signal});
          if(inst.exitCode===0){
            onStatus?.(`已安装 ${pkg}，正在重新执行脚本…`);
            result=await runCommand(usedBin,[...usedPrefix,scriptFile],{cwd,env:pyEnv,timeout:60000,signal});
          }else{
            result={...result,stderr:(result.stderr||'')+`\n[自动安装 ${pkg} 失败]: `+(inst.stderr||inst.stdout||'').slice(0,400)};
          }
        }
      }
    }
  }
  const files=[];
  for(const name of fs.readdirSync(cwd)){
    if(name==='_scripts'||name==='images')continue;
    try{
      const full=path.join(cwd,name),st=fs.statSync(full);
      if(st.isFile()&&(!before.has(name)||st.mtimeMs>before.get(name))){
        files.push({name,path:full,size:st.size,tag:`[tool-file:${encodeURIComponent(full)}|${name}]`});
      }
    }catch{}
  }
  if(pyEnv.SHAPE_OUTPUT_LIST&&fs.existsSync(shapeList)){
    try{
      const own=new Set(fs.readFileSync(shapeList,'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line)));
      for(let i=files.length-1;i>=0;i--){
        if(/\.glb$/i.test(files[i].name)&&!own.has(files[i].name)) files.splice(i,1);
      }
    }finally{fs.rmSync(shapeList,{force:true});}
  }
  let error_summary='';
  if(result.exitCode!==0&&result.stderr){
    const errLines=result.stderr.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    const lastLine=errLines[errLines.length-1]||'';
    const lineM=[...errLines].reverse().find(l=>/^File\s+".*",\s+line\s+\d+/i.test(l))?.match(/line\s+(\d+)/i);
    error_summary=lastLine+(lineM?` (line ${lineM[1]})`:'');
  }
  if(result.exitCode===0){
    for(const file of files.filter(f=>/\.obj$/i.test(f.name)&&f.size<16*1024*1024)){
      try{require('./lib/glb-preview.cjs').parseObj(fs.readFileSync(file.path,'utf8'));}
      catch(e){return {ok:false,error:file.name+' · '+e.message+'。检查 OBJ 面索引，正索引从 1 开始。',cwd,files:files.filter(f=>f!==file)};}
    }
  }
  const documents=files.filter(f=>/\.(docx|pptx|xlsx|pdf)$/i.test(f.name)&&f.size<32*1024*1024).slice(0,8);
  if(documents.length&&result.exitCode===0){
    try{
      const check=await runCommand(usedBin,[...usedPrefix,path.join(pythonModuleDir,'office_tasks.py'),...documents.map(f=>f.path)],
        {cwd,env:pyEnv,timeout:15000,signal});
      const rows=check.exitCode===0?check.stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)):[];
      const report=rows.length===documents.length?rows.map(r=>r.ok?
        r.file+' ✓'+(r.pages?' '+r.pages+'p':'')+(r.formulas?' 公式待重算':''):
        r.file+' '+(r.error||r.warnings?.slice(0,2).join(' / '))).join(' · ').slice(0,650):'incomplete';
      result.stdout='[Office check] '+report+'\n'+result.stdout;
    }catch(error){
      if(signal?.aborted)throw error;
      result.stdout='[Office check] incomplete\n'+result.stdout;
    }
  }
  const hasAutoRender=files.some(f=>/\.(png|jpe?g|webp|gif|svg|html?)$/i.test(f.name||''));
  return {ok:result.exitCode===0,exitCode:result.exitCode,stdout:(result.stdout||'').slice(0,6000),stderr:(result.stderr||'').slice(0,1800),...(error_summary?{error_summary}:{}),...(hasAutoRender?{note:'产物已自动在对话中渲染展示。'}:{}),cwd,files};
  }finally{
    if(temporary)fs.rmSync(scriptFile,{force:true});
    if(pyEnv.SHAPE_OUTPUT_LIST)fs.rmSync(shapeList,{force:true});
  }
}

function findSdBinary(root){
  const base=path.join(root,'apps','sd');
  if(!fs.existsSync(base))return '';
  const targets=new Set(['sd-cli.exe','sd.exe','sd-cli','sd']);
  const queue=[base];
  for(let depth=0;depth<3&&queue.length;depth++){
    const next=[];
    for(const dir of queue){
      for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
        const full=path.join(dir,entry.name);
        if(entry.isFile()&&targets.has(entry.name.toLowerCase()))return full;
        if(entry.isDirectory())next.push(full);
      }
    }
    queue.splice(0,queue.length,...next);
  }
  return '';
}

function parseSdProgress(chunk,state){
  const lines=String(chunk||'').split(/[\r\n]+/).filter(Boolean);
  let label='';
  for(const line of lines){
    if(/vae.*decod|decod.*latent|decode_first_stage|vae\s+tiling/i.test(line)){if(state)state.stage='vae';label='正在 VAE 解码生成图片…';continue;}
    if(/get_learned_conditioning|clip.*encod/i.test(line)){label='正在编码提示词…';continue;}
    if(/loading.*model|load.*tensors/i.test(line)){label='正在加载生图模型到显存…';continue;}
    const step=line.match(/\|\s*(\d+)\s*\/\s*(\d+)/)||line.match(/\b(\d+)\s*\/\s*(\d+)\b(?=.*(?:it\/s|s\/it|%))/i);
    if(step){
      const cur=Number(step[1]),tot=Number(step[2]);
      if(tot>=2&&tot<=200&&cur>=0&&cur<=tot){
        const pct=Math.round(cur*100/tot);
        const isVae=state&&(state.stage==='vae'||(state.denoiseDone&&tot!==state.expectedSteps)||(state.expectedSteps&&tot>state.expectedSteps+2));
        if(isVae){state.stage='vae';label=`正在 VAE 分块解码：第 ${cur}/${tot} 块 (${pct}%)…`;continue;}
        if(state&&state.expectedSteps&&cur===tot&&tot===state.expectedSteps)state.denoiseDone=true;
        label=`正在生图：第 ${cur}/${tot} 步 (${pct}%)…`;
        continue;
      }
    }
  }
  return label;
}
const kvTransfer=require('./lib/kv-transfer.cjs');
async function withToolMemory({runtime,preservePrompt,signal,onStatus,lockImage,unlockImage},requiredMiB,run){
  const status=runtime?.status?await runtime.status():null;
  if(!shouldUnloadLlmForImage(status,requiredMiB))return run();
  lockImage?.();
  let ticket;
  try{
    signal?.throwIfAborted();
    if(preservePrompt)ticket=await kvTransfer.save(runtime,signal);
    signal?.throwIfAborted();
    onStatus?.('暂时卸载语言模型，释放内存');
    await runtime.stop();
    try{
      signal?.throwIfAborted();
      return await run();
    }finally{
      onStatus?.('恢复语言模型');
      await runtime.start();
      if(!signal?.aborted)await runtime.ensureReady(signal);
      if(ticket)await kvTransfer.restore(runtime,ticket,signal);
    }
  }finally{kvTransfer.discard(ticket);unlockImage?.()}
}
function hasShape(root){
  return !!root&&['hyshape/worker.py','hyshape/project.py','hyshape/raster.dll','hyshape/config.yaml','hyshape/model.fp16.safetensors','hyshape/src/hy3dgen/shapegen/pipelines.py','spar3d/env/Scripts/python.exe','spar3d/foreground.py','spar3d/u2netp.onnx'].every(f=>fs.existsSync(path.join(root,'apps',f)));
}
function shouldUnloadLlmForImage(st,requiredMiB=12288){
  if(!st?.online||!st?.owned)return false;
  if(st.sleeping)return false;
  if(Number.isFinite(st.freeMiB))return st.freeMiB<requiredMiB;
  if(requiredMiB<4096)return false;
  const active=st.models?.find(m=>m.name===st.config?.model);
  if(!active||!Number.isFinite(active.size))return true;
  return active.size>=8*1024*1024*1024;
}
function resolveSdParams(args={},usedLoras=[],{sdSteps,sdCfgScale}={}){
  const hasDmd=usedLoras.some(n=>/dmd2|lcm/i.test(n));
  const hasHyper=usedLoras.some(n=>/hyper[-_]?(?:sd|unified)|lightning/i.test(n));
  const allowedSamplers=new Set(['euler_a','euler','heun','dpm2','dpm++2s_a','dpm++2m','dpm++2mv2','ipndm','ipndm_v','lcm','ddim_trailing','tcd']);
  const rawSampler=String(args.sampler||'').trim().toLowerCase();
  const sampler=allowedSamplers.has(rawSampler)?rawSampler:(hasDmd?'lcm':'euler_a');
  const defaultSteps=(hasDmd||hasHyper)?8:28;
  const defaultCfg=hasDmd?1:5;
  const maxSteps=(hasDmd||hasHyper)?10:50;
  const maxCfg=hasDmd?1.5:15;
  const manualSteps=Number(sdSteps);
  const steps=(Number.isFinite(manualSteps)&&manualSteps>=4)?Math.max(4,Math.min(50,Math.round(manualSteps))):Math.max(4,Math.min(maxSteps,Number(args.steps)||defaultSteps));
  const manualCfg=Number(sdCfgScale);
  const cfg=(Number.isFinite(manualCfg)&&manualCfg>0)?Math.round(Math.max(0.5,Math.min(15,manualCfg))*10)/10:Math.max(1,Math.min(maxCfg,Number(args.cfg_scale)||defaultCfg));
  return {steps,cfg,sampler};
}
function resolveSdLoraDetailed(availableLoras,rawName){
  const low=String(rawName||'').replace(/\s*\[有说明\.txt\]\s*/gi,' ').replace(/\.safetensors$/i,'').trim().toLowerCase();
  if(!low)return {hit:null,ambiguous:false,candidates:[]};
  const norm=s=>s.toLowerCase().replace(/[\s_-]+/g,'');
  const nLow=norm(low);
  const exact=availableLoras.find(l=>l.name.toLowerCase()===low)||availableLoras.find(l=>norm(l.name)===nLow);
  if(exact)return {hit:exact,ambiguous:false,candidates:[exact.name]};
  if(nLow.length>=4){
    const pref=availableLoras.filter(l=>l.name.toLowerCase().startsWith(low)||norm(l.name).startsWith(nLow));
    if(pref.length===1)return {hit:pref[0],ambiguous:false,candidates:[pref[0].name]};
    if(pref.length>1)return {hit:null,ambiguous:true,candidates:pref.slice(0,5).map(l=>l.name)};
  }
  if(nLow.length>=6){
    const subs=availableLoras.filter(l=>l.name.toLowerCase().includes(low)||norm(l.name).includes(nLow));
    if(subs.length===1)return {hit:subs[0],ambiguous:false,candidates:[subs[0].name]};
    if(subs.length>1)return {hit:null,ambiguous:true,candidates:subs.slice(0,5).map(l=>l.name)};
  }
  const near=nLow.length>=3?availableLoras.filter(l=>l.name.toLowerCase().includes(low)||norm(l.name).includes(nLow)).slice(0,5).map(l=>l.name):[];
  return {hit:null,ambiguous:near.length>1,candidates:near};
}
function resolveSdLora(availableLoras,rawName){
  return resolveSdLoraDetailed(availableLoras,rawName).hit;
}

function loadSharp(root){
  try{return require('sharp');}catch{}
  if(root){
    try{return require(path.join(root,'apps','熟练度系统','resources','app','node_modules','sharp'));}catch{}
  }
  return null;
}
function resolveHiresTarget(w,h,scale=1.5){
  if(![w,h,scale].every(v=>Number.isFinite(v)&&v>0))throw Error('无效的精修尺寸');
  const effectiveScale=Math.min(scale,2048/Math.max(w,h));
  const align64=v=>Math.max(64,Math.round(v/64)*64);
  return {width:align64(w*effectiveScale),height:align64(h*effectiveScale)};
}
function findSdModel(root,requestedName=''){
  const models=listSdModels(root);
  if(!models.length)return '';
  if(requestedName){
    const r=resolveSdModelDetailed(models,requestedName);
    return r.hit?r.hit.path:'';
  }
  return models[0].path;
}


const DEFAULT_HIRES_STRENGTH=0.28;
const DEFAULT_EXTERNAL_HIRES_STRENGTH=0.34;

function readImageRecord(imagePath){
  const sidecar=imagePath+'.json';
  try{
    const info=fs.lstatSync(sidecar);
    if(!info.isFile()||info.isSymbolicLink()||info.size>256*1024)return null;
    const value=JSON.parse(fs.readFileSync(sidecar,'utf8'));
    return value&&typeof value.model==='string'&&typeof value.prompt==='string'?value:null;
  }catch{return null;}
}

function validateRefinePath(root,imagePath){
  const base=fs.realpathSync(path.join(root,'data','tool_outputs'));
  if(typeof imagePath!=='string'||!path.isAbsolute(imagePath))throw Error('请选择工作台生成的 PNG');
  const file=fs.realpathSync(imagePath);
  const relative=path.relative(base,file);
  if(!relative||relative.startsWith('..'+path.sep)||relative==='..'||path.isAbsolute(relative)||!fs.statSync(file).isFile()||!/\.png$/i.test(file))throw Error('仅允许精修工作台生图目录内的 PNG');
  return file;
}

function inheritImageParams(args,meta){
  if(!meta)return {...args};
  const inherited={model:meta.model,prompt:meta.prompt,negative_prompt:meta.negativePrompt,loras:meta.loras,
    seed:meta.seed,steps:meta.steps,cfg_scale:meta.cfg,sampler:meta.sampler};
  return {...inherited,...Object.fromEntries(Object.entries(args).filter(([,v])=>v!==undefined&&v!==null&&v!==''))};
}

function resolveHiresSampling(root,prompt,loras,baseParams){
  const hit=speedMatch(listSdLoras(root),speedPresets.dmd2);
  const profile=hit?speedPresets.dmd2:null;
  const style=loras.filter(l=>!isSpeedLora(l.name));
  const cleaned=prompt.replace(/(?:,\s*)?<lora:([^:>]+):[^>]+>/gi,(tag,name)=>isSpeedLora(name)?'':tag).trim();
  const selected=hit?[...style,{name:hit.name,weight:profile.weight}]:style;
  const finalPrompt=hit?[cleaned,'<lora:'+hit.name+':'+profile.weight+'>'].filter(Boolean).join(', '):cleaned;
  const params=resolveSdParams(profile?{sampler:profile.sampler,cfg_scale:1}:{steps:Math.max(16,baseParams.steps||0),cfg_scale:baseParams.cfg,sampler:baseParams.sampler},selected.map(l=>l.name));
  return {...params,prompt:finalPrompt,loras:selected,sampleArgs:profile?.sampleArgs||[]};
}

async function resizeForHires(sharp,source,target,out,original){
  const scale=Math.min(target.width/original.width,target.height/original.height);
  const width=Math.max(1,Math.round(original.width*scale));
  const height=Math.max(1,Math.round(original.height*scale));
  const resized=await sharp(source).rotate().resize(width,height,{fit:'inside',kernel:'lanczos3'}).png().toBuffer({resolveWithObject:true});
  const dx=target.width-resized.info.width,dy=target.height-resized.info.height;
  const left=Math.floor(dx/2),top=Math.floor(dy/2);
  await sharp(resized.data).extend({top,bottom:dy-top,left,right:dx-left,extendWith:'copy'}).png().toFile(out);
}

async function generateImage(root,runtime,args,{preservePrompt,builtinTools,sdClipSkip,sdSteps,sdCfgScale,attachments,sessionAttachmentIds,sessionId,readLoraGuides,onStatus,onImageReady,signal,sourceImage,latestImage,outputDir}={}){
  let source=sourceImage?validateRefinePath(root,sourceImage):'';
  if(args.source_attachment&&!source){
    const sid=String(args.source_attachment).trim();
    const row=attachments?.store?.db?.prepare('SELECT * FROM attachment WHERE id=?').get(sid);
    if(!row||!row.mime.startsWith('image/')||!fs.existsSync(row.file)||!sessionAttachmentIds?.includes(sid))throw Error('未找到当前会话中的图片附件');
    source=row.file;
  }
  const useLatest=args.source_latest===true;
  if(useLatest&&!source){
    if(!latestImage)throw Error('当前会话没有可精修的成图');
    source=validateRefinePath(root,latestImage);
  }
  const inherited=source?readImageRecord(source):null;
  const externalNoPrompt=!!source&&!inherited;
  const submitted=args;
  args=inheritImageParams(args,inherited);
  const wantHires=args.upscale===true||useLatest||!!sourceImage;
  const refineSource=!!source&&wantHires;
  if(externalNoPrompt&&refineSource&&!String(args.prompt||'').trim())args.prompt='clean details, high quality, preserve composition';
  const bin=findSdBinary(root);
  if(!bin)throw Error('未检测到 stable-diffusion.cpp 可执行文件（请先运行 Illustrious-XL 一键部署脚本将 sd-cli.exe / sd.exe 放到 apps\\sd\\）');
  const availableModels=listSdModels(root);
  if(!availableModels.length)throw Error('未检测到生图基模（请先将 .safetensors 基模放到 models\\sd\\）');
  let selectedModel=availableModels[0];
  if(args.model&&String(args.model).trim()){
    const mr=resolveSdModelDetailed(availableModels,args.model);
    if(!mr.hit){
      const rawM=String(args.model).trim();
      const isGeneric=/^(?:default|auto|sd|sdxl|illustrious|stable[-_ ]?diffusion(?:[-_ ]?xl.*)?)$/i.test(rawM);
      if(!isGeneric){
        throw Error(mr.ambiguous
          ?`基模名称「${args.model}」存在歧义（匹配到：${mr.candidates.join('、')}），请传精确文件名。`
          :`未找到基模「${args.model}」，当前可用基模：${availableModels.map(m=>m.name).join('、')}`);
      }
    }else{
      selectedModel=mr.hit;
    }
  }
  // Check only new agent-authored text. Preserve saved settings on direct refinements.
  if(readLoraGuides){
    const fields=['prompt','negative_prompt'].filter(k=>/\p{Script=Han}/u.test(String(submitted[k]||'').replace(/<lora:[^>]+>/gi,'')));
    if(fields.length)return {ok:false,rewrite_tags:true,error:fields.join('、')+' 含中文。将中文描述译为英文标签，保留构图、参数与 LoRA，重新调用 sd_paint_png。'};
  }
  const model=selectedModel.path;
  const outDir=outputDir||(sessionId?path.join(root,'data','tool_outputs','sessions',String(sessionId),'images'):path.join(root,'data','tool_outputs','images'));
  fs.mkdirSync(outDir,{recursive:true});
  const outFile=path.join(outDir,'sd_'+Date.now()+'_'+randomUUID().slice(0,6)+'.png');
  let prompt=String(args.prompt||'').trim();if(!prompt)throw Error('生图提示词不能为空');
  const sdLoraDir=path.join(root,'models','sd_loras');
  const availableLoras=listSdLoras(root);
  const speedPreset=!refineSource&&builtinTools?.sd_fast_mode===true
    ? (builtinTools.sd_speed_lora==='hyper'?speedPresets.hyper:speedPresets.dmd2)
    : null;
  const speedHit=speedPreset&&speedMatch(availableLoras,speedPreset);
  if(speedPreset&&!speedHit)throw Error(`找不到设置中的加速 LoRA：${speedPreset.name}`);
  if(speedPreset)prompt=prompt.replace(/(?:,\s*)?<lora:([^:>]+):[^>]+>/gi,(tag,name)=>isSpeedLora(name)?'':tag).trim().replace(/^,\s*/,'');
  const resolvedItems=[];
  if(Array.isArray(args.loras)){
    const bad=[];
    for(const item of args.loras){
      const rawName=String(item?.name||'').replace(/\.safetensors$/i,'').trim();
      if(!rawName||((speedPreset||refineSource)&&isSpeedLora(rawName)))continue;
      const r=resolveSdLoraDetailed(availableLoras,rawName);
      if(!r.hit){
        bad.push(r.ambiguous?`「${rawName}」匹配到多个 LoRA（${r.candidates.join('、')}）`:`未找到「${rawName}」${r.candidates.length?`（相近：${r.candidates.join('、')}）`:''}`);
        continue;
      }
      if(speedPreset&&isSpeedLora(r.hit.name))continue;
      const weight=Number(item?.weight);
      resolvedItems.push({hit:r.hit,weight:Number.isFinite(weight)?(inherited?weight:Math.max(-1.5,Math.min(1.5,weight))):0.8});
    }
    if(bad.length)throw Error(`LoRA 名称校验失败，已中止生图：${bad.join('；')}。请使用清单中的精确文件名重新调用 sd_paint_png。`);
  }
  const defaultStyle=availableLoras.find(l=>l.name===builtinTools?.sd_style_lora&&!isSpeedLora(l.name));
  for(const [,name,value] of prompt.matchAll(/<lora:([^:>]+):([^>]+)>/gi)){
    const {hit}=resolveSdLoraDetailed(availableLoras,name);
    if(!hit||hit.name.toLowerCase()!==name.toLowerCase()||!Number.isFinite(Number(value)))throw Error('无效的内嵌 LoRA，请按目录填写精确名称及权重');
    if(!resolvedItems.some(x=>x.hit.name===hit.name))resolvedItems.push({hit,weight:Number(value)});
  }
  if(defaultStyle&&!refineSource&&!resolvedItems.some(({hit})=>!isSpeedLora(hit.name))&&!/<lora:[^:>]+:/i.test(prompt)){
    const configured=Number(builtinTools.sd_style_weight??0.8);
    if(Number.isFinite(configured)&&configured>0)resolvedItems.push({hit:defaultStyle,weight:Math.min(1.5,configured)});
  }
    if(readLoraGuides){
      const unread=resolvedItems.filter(({hit})=>hit.trigger&&!readLoraGuides.has('detail:'+hit.name.toLowerCase()));
      if(unread.length){
        for(const {hit} of unread)readLoraGuides.add(hit.name.toLowerCase());
        const guidesTxt=unread.map(({hit})=>`【${hit.name}.txt】\n${hit.trigger}`).join('\n\n');
        return {ok:false,need_lora_guide:true,next_call:{name:'get_tool_guide',arguments:{topic:'sd_paint',skills:unread.map(x=>x.hit.name)}},error:`尚未生图、未卸载模型。请先调用 next_call 读取所选 LoRA 明细，按说明整理触发词后重新调用 sd_paint_png；不能回复已画好：\n\n${guidesTxt}`};
      }
    }
  if(speedHit)resolvedItems.push({hit:speedHit,weight:speedPreset.weight});
  const rtStatus=runtime?await runtime.status():null;
  const wasRunning=shouldUnloadLlmForImage(rtStatus);
  const ticket=wasRunning&&preservePrompt?await kvTransfer.save(runtime,signal):null;
  if(wasRunning){
    onStatus?.('正在暂时卸载语言模型以腾出显存…');
    try{signal?.throwIfAborted();await runtime.stop()}catch(err){kvTransfer.discard(ticket);throw err}
  }
  let succeeded=false;
  try{
    onStatus?.(`正在调用 ${path.basename(model)} 生成图片…`);
    const usedLoras=[];
    for(const {hit,weight:w} of resolvedItems){
      usedLoras.push(hit.name);
      if(!new RegExp(`<lora:${hit.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}:`,'i').test(prompt)){
        prompt+=`, <lora:${hit.name}:${w}>`;
      }
    }
    const samplingArgs=speedPreset?{...args,sampler:speedPreset.sampler,cfg_scale:args.cfg_scale??1}:args;
    let params=resolveSdParams(samplingArgs,usedLoras,{sdSteps,sdCfgScale});
    let sampleArgs=speedPreset?.sampleArgs||[];
    const neg=String(args.negative_prompt||'').trim();
    const align64=v=>Math.max(512,Math.min(1536,Math.round(v/64)*64));
    let w=align64(Number(args.width)||832),h=align64(Number(args.height)||1216);
    const seed=Number.isFinite(Number(args.seed))&&Number(args.seed)>=0?Number(args.seed):Math.floor(Math.random()*0x7fffffff);
    const clipSkipUsed=Math.max(1,Math.min(12,Number(inherited?.clipSkip??sdClipSkip)||2));
    const taesd=(inherited?!!inherited.taesd:builtinTools?.sd_taesd===true)?findTaesd(root):null;
    let diffusionFaUsed=inherited&&typeof inherited.diffusionFa==='boolean'?inherited.diffusionFa:buildSdDiffusionArgs(builtinTools).includes('--diffusion-fa');
    const outArgs=(width,height,params,high)=>['-m',model,'-p',params.prompt||prompt,'-n',neg,'-W',String(width),'-H',String(height),'--steps',String(params.steps),'--cfg-scale',String(params.cfg),'--sampling-method',params.sampler,'--clip-skip',String(clipSkipUsed),'-s',String(seed),...(diffusionFaUsed?['--diffusion-fa']:[]),...buildSdVaeArgs(width,height,{useTaesd:!!taesd,taesdPath:taesd?.path,forceTiling:high}),...(availableLoras.length?['--lora-model-dir',sdLoraDir]:[])];
    let cacheMode=null;
    async function render(cliArgs,out,steps,label){
      let lastLabel='';
      const progState={stage:'denoise',expectedSteps:steps,denoiseDone:false};
      const onOutput=chunk=>{const lbl=parseSdProgress(chunk,progState);if(lbl&&lbl!==lastLabel){lastLabel=lbl;onStatus?.(label+lbl);}};
      const run=xs=>runCommand(bin,[...xs,'-o',out],{cwd:path.dirname(bin),timeout:600000,signal,onOutput});
      const idx=cliArgs.indexOf('--strength');
      const cacheArgs=buildSdCacheArgs(builtinTools,steps,idx<0?1:Number(cliArgs[idx+1]));
      cacheMode=cacheArgs.length?'ucache':null;
      let res=await run([...cliArgs,...cacheArgs]);
      if(cacheMode&&(res.exitCode!==0||!fs.existsSync(out))&&!signal?.aborted){
        cacheMode=null;lastLabel='';progState.denoiseDone=false;
        onStatus?.(label+'正在关闭 UCache 后重试…');
        res=await run(cliArgs);
      }
      if(diffusionFaUsed&&(res.exitCode!==0||!fs.existsSync(out))&&!signal?.aborted){
        diffusionFaUsed=false;lastLabel='';progState.denoiseDone=false;
        onStatus?.(label+'正在关闭 Flash Attention 后重试…');
        res=await run(cliArgs.filter(a=>a!=='--diffusion-fa'));
      }
      signal?.throwIfAborted();
      if(res.exitCode!==0||!fs.existsSync(out))throw Error(label+'失败：'+(res.stderr||res.stdout||'exit '+res.exitCode));
    }
    let lorasUsed=resolvedItems.map(({hit,weight})=>({name:hit.name,weight}));
    const loraTags=()=>[...prompt.matchAll(/<lora:([^:>]+):([^>]+)>/gi)].map(x=>({name:x[1],weight:Number(x[2])})).filter(x=>Number.isFinite(x.weight));
    lorasUsed=[...new Map([...lorasUsed,...loraTags()].map(x=>[x.name.toLowerCase(),x])).values()];
    if(!refineSource){
      const iArgs=source?['-i',source,'--strength',String(Math.max(0.1,Math.min(0.95,Number(args.strength)||0.55)))]:[];
      await render([...outArgs(w,h,params,false),...sampleArgs,...iArgs],outFile,params.steps,'生图：');
    }
    let outW=w,outH=h,hiresApplied=false,strength;
    if(wantHires){
      const sharp=loadSharp(root);
      if(!sharp)throw Error('高清精修需要图片缩放组件 sharp');
      const input=refineSource?source:outFile;
      const dimensions=await sharp(input).metadata();
      const rotated=[5,6,7,8].includes(dimensions.orientation);
      const original={width:rotated?dimensions.height:dimensions.width,height:rotated?dimensions.width:dimensions.height};
      w=original.width;h=original.height;
      const target=resolveHiresTarget(w,h);
      const hiresIn=outFile.replace(/\.png$/i,'_hires_in.png');
      const hiresOut=outFile.replace(/\.png$/i,'_hires.png');
      const hires=resolveHiresSampling(root,prompt,lorasUsed,params);
      strength=Math.max(0.1,Math.min(0.95,Number(args.strength)||(externalNoPrompt?DEFAULT_EXTERNAL_HIRES_STRENGTH:DEFAULT_HIRES_STRENGTH)));
      try{
        onStatus?.('正在进行高清重绘 '+target.width+'×'+target.height+'…');
        await resizeForHires(sharp,input,target,hiresIn,original);
        await render([...outArgs(target.width,target.height,hires,true),...hires.sampleArgs,'-i',hiresIn,'--strength',String(strength)],hiresOut,hires.steps,'精修：');
        fs.renameSync(hiresOut,outFile);
        outW=target.width;outH=target.height;hiresApplied=true;
        params=hires;sampleArgs=hires.sampleArgs;lorasUsed=hires.loras;prompt=hires.prompt;
      }finally{
        fs.rmSync(hiresIn,{force:true});fs.rmSync(hiresOut,{force:true});
      }
    }
    const {steps,cfg,sampler}=params;
    const metaRecord={
      model:selectedModel.name,
      width:outW,height:outH,baseWidth:w,baseHeight:h,
      hires:hiresApplied,upscaled:hiresApplied,...(hiresApplied?{strength}:{}),
      steps,cfg,sampler,clipSkip:clipSkipUsed,seed,cacheMode,diffusionFa:diffusionFaUsed,taesd:!hiresApplied&&taesd?taesd.name:'',
      ...(sampleArgs.length?{scheduler:'lcm',eta:0.3}:{}),
      loras:lorasUsed,prompt,negativePrompt:neg,
      createdAt:new Date().toISOString()
    };
    fs.writeFileSync(outFile+'.json',JSON.stringify(metaRecord,null,2),'utf8');
    succeeded=true;
    const fileUrl='local-file://'+encodeURIComponent(outFile);
    const payload={ok:true,path:outFile,model:selectedModel.name,width:outW,height:outH,baseWidth:w,baseHeight:h,hires:hiresApplied,upscaled:hiresApplied,steps,cfg,sampler,loras:lorasUsed.map(l=>l.name),prompt,markdown:`![生成图片](${fileUrl})`};
    try{onImageReady?.(payload);}catch{}
    return payload;
  }finally{
    if(!succeeded)fs.rmSync(outFile,{force:true});
    if(wasRunning){
      onStatus?.(succeeded?'生图完成，图片已展示，正在重新挂载语言模型继续回复…':'生图未成功，正在重新挂载语言模型…');
      try{
        await runtime.start();
        if(!signal?.aborted)await runtime.ensureReady(signal);
      if(ticket)await kvTransfer.restore(runtime,ticket,signal);
      }catch(e){onStatus?.('语言模型恢复失败：'+e.message);}finally{kvTransfer.discard(ticket)}
    }
  }
}

function sanitizeSvg(svg){
  return String(svg||'').replace(/<script[\s\S]*?<\/script>/gi,'').replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi,'').trim();
}


function auditAndRepairSvg(rawSvg){
  let svg=String(rawSvg||'').trim();
  const autoFixed=[];
  const warnings=[];

  // 0. Auto-fix capitalized SVG animation tags (<Animate> / <AnimateTransform> are ignored in case-sensitive SVG!)
  if(/<\/?Animate(?:Transform|Motion)?\b/.test(svg)){
    svg=svg.replace(/<(\/?)Animate(Transform|Motion)?\b/g,'<$1animate$2');
    autoFixed.push('修复大小写错误的 SVG 动画标签（Animate -> animate）');
  }
  // 1. Auto-fix broken repeatCount="ind=" or missing space before attribute
  if(/repeatCount="(?:ind=?|indinite|indefnite|indefinit)"/i.test(svg)){
    svg=svg.replace(/repeatCount="(?:ind=?|indinite|indefnite|indefinit)"/gi,'repeatCount="indefinite" ');
    autoFixed.push('修复拼写错误或断裂的 repeatCount 属性');
  }
  if(/\b(?:fill|stroke)="#[0-9a-f]{7}"/i.test(svg)){
    svg=svg.replace(/(\b(?:fill|stroke)="#[0-9a-f]{6})[0-9a-f]"/gi,'$1"');
    autoFixed.push('修复 7 位非法十六进制色号（防止渲染变黑）');
  }
  // 2. Auto-fix illegal rotate(...)/translate(...)/scale(...) wrappers inside <animateTransform values="...">
  svg=svg.replace(/(<animateTransform[^>]*\bvalues=")([^"]+)(")/gi,(m,p1,vals,p3)=>{
    if(/\b(?:rotate|translate|scale)\s*\(/i.test(vals)){
      const cleaned=vals.replace(/\b(?:rotate|translate|scale)\s*\(([^)]*)\)/gi,(_,inner)=>inner.replace(/,/g,' ').replace(/\s+/g,' ').trim());
      autoFixed.push('自动剥离 animateTransform values 中非法的函数名包装');
      return p1+cleaned+p3;
    }
    return m;
  });

  // 2c. Check malformed Q/C path commands (e.g., Q followed by only 2 coords instead of 4)
  if(/\bQ[\s,]*-?[\d.]+[\s,]+-?[\d.]+[\s,]*(?=[MLHVCSQTAZ])/i.test(svg)){
    warnings.push('检测到 SVG 路径中二次贝塞尔命令 Q 缺少终点坐标（Q 后必须跟 4 个数值），会导致图形或动画断裂');
  }
  // 2d. Check <animate attributeName="d"> keyframe command count mismatch
  for(const am of svg.matchAll(/<animate[^>]*attributeName="d"[^>]*values="([^"]+)"/gi)){
    const frames=am[1].split(';').map(s=>s.trim()).filter(Boolean);
    if(frames.length>=2){
      const sigs=frames.map(f=>(f.match(/[A-Za-z]/g)||[]).join(''));
      if(new Set(sigs).size>1){
        warnings.push(`检测到 <animate attributeName="d"> 关键帧命令结构不一致（${sigs.slice(0,3).join(' vs ')}），会导致路径变形动画失效`);
        break;
      }
    }
  }

  // 3. Check literal ellipsis truncation inside values="..." or d="..."
  if(/\b(?:values|d)="[^"]*\.\.\.[^"]*"/i.test(svg)){
    warnings.push('检测到路径或动画 values 中包含字面量省略号 "..."，会导致动画/图形失效，请补全完整帧坐标');
  }

  // 4. Parse viewBox for clipping & overlap checks
  const vbM=svg.match(/viewBox\s*=\s*"([^"]+)"/i);
  const vb=vbM?vbM[1].trim().split(/[\s,]+/).map(Number):[0,0,800,600];
  const [vx,vy,vw,vh]=(vb.length===4&&vb.every(Number.isFinite))?vb:[0,0,800,600];

  const gStack=[{tx:0,ty:0}];
  const smallCircles=[];
  const textBoxes=[];
  const pathBands=[];
  const bodySvg=svg.replace(/<defs[\s>][\s\S]*?<\/defs>/gi,'');
  let offLeftCount=0;
  const tagRe=/<(\/?)(g|text|circle|ellipse|rect|path)\b([^>]*)>/gi;
  let tm;
  while((tm=tagRe.exec(bodySvg))){
    const closing=tm[1]==='/',tag=tm[2].toLowerCase(),attrs=tm[3]||'';
    const selfClose=/\/\s*$/.test(attrs);
    if(tag==='g'){
      if(closing){if(gStack.length>1)gStack.pop();}
      else if(!selfClose){
        const tr=attrs.match(/transform\s*=\s*"[^"]*translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)/i);
        const cur=gStack[gStack.length-1];
        gStack.push({tx:cur.tx+(tr?Number(tr[1]):0),ty:cur.ty+(tr?Number(tr[2]):0)});
      }
      continue;
    }
    if(closing)continue;
    const {tx,ty}=gStack[gStack.length-1];
    const numAttr=(k)=>{const mm=attrs.match(new RegExp(`\\b${k}\\s*=\\s*"(-?[\\d.]+)"`,'i'));return mm?Number(mm[1]):null;};
    if(tag==='text'){
      const y=numAttr('y'),fs=numAttr('font-size')||16;
      if(y!==null){
        const ay=y+ty;
        textBoxes.push({y:ay,top:ay-fs,bottom:ay+fs*0.25});
        if(ay>vy+vh-2||ay-fs<vy-4)warnings.push(`文字 y=${Math.round(ay)} 超出 viewBox 纵向范围 [${vy}, ${vy+vh}]，会被裁切`);
      }
    }else if(tag==='circle'){
      const cx=numAttr('cx'),cy=numAttr('cy'),r=numAttr('r');
      if(cx!==null&&cy!==null&&r!==null){
        const acx=cx+tx,acy=cy+ty;
        if(acy-r<vy-2||acy+r>vy+vh+2||acx-r<vx-2||acx+r>vx+vw+2){
          warnings.push(`圆形 (${Math.round(acx)},${Math.round(acy)}, r=${r}) 超出 viewBox 边界会被裁切`);
        }
        if(acx+r<vx+5)offLeftCount++;
        if(r<=10)smallCircles.push({x:acx,y:acy,r});
      }
    }else if(tag==='ellipse'){
      const cx=numAttr('cx'),rx=numAttr('rx')||0;
      if(cx!==null&&cx+tx+rx<vx+5)offLeftCount++;
    }else if(tag==='path'){
      const dm=attrs.match(/\bd\s*=\s*"([^"]+)"/i);
      const fillM=attrs.match(/\bfill\s*=\s*"([^"]+)"/i);
      const fillVal=(fillM?fillM[1]:'').trim().toLowerCase();
      if(dm){
        const nums=(dm[1].match(/-?\d+(?:\.\d+)?/g)||[]).map(Number);
        const xs=[],ys=[];
        for(let i=0;i+1<nums.length;i+=2){xs.push(nums[i]+tx);ys.push(nums[i+1]+ty);}
        if(xs.length>=2){
          const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
          pathBands.push({minX,maxX,minY,maxY,filled:fillVal&&fillVal!=='none'});
          if(fillVal&&fillVal!=='none'&&(maxX-minX)>40&&(maxY-minY)>40){
            const covered=smallCircles.filter(c=>c.x>minX+6&&c.x<maxX-6&&c.y>minY+6&&c.y<maxY-6);
            if(covered.length>=2)warnings.push(`检测到后绘制的大面积实心路径覆盖了前面 ${covered.length} 个小圆（疑似遮挡五官/细节），请调整图层顺序或坐标`);
          }
        }
      }
    }
  }
  for(const tb of textBoxes){
    const hit=pathBands.some(pb=>(pb.maxY-pb.minY)>60&&tb.y>pb.minY+12&&tb.y<pb.maxY-12);
    if(hit){
      warnings.push(`文字（y=${Math.round(tb.y)}）与主体图形纵向重叠，建议将标题移到画布上方/下方留白区`);
      break;
    }
  }
  if(offLeftCount>=3)warnings.push(`检测到 ${offLeftCount} 个主体图形坐标完全落在 viewBox 左侧画布外（x < ${vx}），疑似遗漏外层 <g transform="translate(${Math.round(vx+vw/2)}, ${Math.round(vy+vh/2)})"> 居中分组`);
  return {svg,autoFixed,warnings:[...new Set(warnings)]};
}

async function rasterizeSvgPreview(svg,root){
  if(!root)return '';
  try{
    const sharp=loadSharp(root);if(!sharp)throw Error('sharp 未安装');
    const buf=await sharp(Buffer.from(String(svg||'')),{density:144}).resize(512,512,{fit:'inside',withoutEnlargement:false}).png({compressionLevel:6}).toBuffer();
    return 'data:image/png;base64,'+buf.toString('base64');
  }catch{return '';}
}

function renderSvg({title,svg},{root,sessionId}={}){
  let clean=sanitizeSvg(svg);
  if(!/<svg[\s>]/i.test(clean))throw Error('SVG 代码无效，必须包含 <svg> 标签');
  if(!/<\/svg>/i.test(clean))clean+='</svg>';
  if(!/\bviewBox\s*=/i.test(clean)){
    const wm=clean.match(/<svg[^>]*\bwidth\s*=\s*["']?(\d+(?:\.\d+)?)/i);
    const hm=clean.match(/<svg[^>]*\bheight\s*=\s*["']?(\d+(?:\.\d+)?)/i);
    const vw=wm?wm[1]:'800',vh=hm?hm[1]:'600';
    clean=clean.replace(/<svg\b/i,`<svg viewBox="0 0 ${vw} ${vh}"`);
  }
  const label=String(title||'SVG 矢量图').trim();
  let filePath='',fileTag='';
  if(root){
    const outDir=sessionId?path.join(root,'data','tool_outputs','sessions',String(sessionId),'svg'):path.join(root,'data','tool_outputs','svg');
    fs.mkdirSync(outDir,{recursive:true});
    const safeName=(label.replace(/[<>:"/\\|?*\s]+/g,'_').slice(0,32)||'graphic')+'_'+Date.now().toString(36)+'.svg';
    filePath=path.join(outDir,safeName);
    fs.writeFileSync(filePath,clean,'utf8');
    fileTag=`[tool-file:${encodeURIComponent(filePath)}|${safeName}]`;
  }
  const audit=auditAndRepairSvg(clean);
  clean=audit.svg;
  if(filePath&&audit.autoFixed.length)fs.writeFileSync(filePath,clean,'utf8');
  return {
    ok:true,title:label,svg:clean,path:filePath,fileTag,markdown:'```svg\n'+clean+'\n```'
  };
}


function validateHtmlInlineJs(html){
  const code=String(html||'');
  const scriptRe=/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
  let sm;
  while((sm=scriptRe.exec(code))){
    const attrs=String(sm[1]||'');
    if(/\btype\s*=\s*['"]?(?:module|importmap|application\/(?:json|ld\+json))/i.test(attrs))continue;
    const js=sm[2].trim();
    if(!js)continue;
    try{new Function(js);}catch(err){return err.message||'JS 语法错误';}
  }
  return '';
}

function renderHtml({title,html},{root,sessionId}={}){
  const code=String(html||'').trim();
  if(!code||(!/<html[\s>]/i.test(code)&&!/<!doctype\s+html/i.test(code)&&!/<(?:div|svg|canvas|main|section|style|body)[\s>]/i.test(code))){
    throw Error('HTML 代码无效，请提供完整的单文件 HTML');
  }
  const scriptRe=/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi;
  let sm;
  while((sm=scriptRe.exec(code))){
    const attrs=String(sm[1]||'');
    if(/\btype\s*=\s*['"]?(?:module|importmap|application\/(?:json|ld\+json))/i.test(attrs))continue;
    const js=sm[2].trim();
    if(!js)continue;
    try{new Function(js);}catch(err){
      throw Error(`HTML 内联脚本存在 JS 语法错误：${err.message}。请修复脚本语法后重新调用 render_html。`);
    }
  }
  const label=String(title||'交互预览').trim();
  const fullHtml=/<html[\s>]/i.test(code)||/<!doctype\s+html/i.test(code)?code:`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${label}</title></head><body>${code}</body></html>`;
  let filePath='',fileTag='';
  if(root){
    const outDir=sessionId?path.join(root,'data','tool_outputs','sessions',String(sessionId),'html'):path.join(root,'data','tool_outputs','html');
    fs.mkdirSync(outDir,{recursive:true});
    const safeName=(label.replace(/[<>:"/\\|?*\s]+/g,'_').slice(0,32)||'page')+'_'+Date.now().toString(36)+'.html';
    filePath=path.join(outDir,safeName);
    fs.writeFileSync(filePath,fullHtml,'utf8');
    fileTag=`[tool-file:${encodeURIComponent(filePath)}|${safeName}]`;
  }
  return {ok:true,title:label,html:fullHtml,path:filePath,fileTag,markdown:'```html-preview\n'+fullHtml+'\n```'};
}

function resolveSessionRows(attachments,sessionAttachmentIds,includeImages=false){
  if(!attachments||!Array.isArray(sessionAttachmentIds)||!sessionAttachmentIds.length)return [];
  const rows=[],seen=new Set();
  for(const item of sessionAttachmentIds){
    const id=typeof item==='string'?item:(item&&typeof item==='object'?String(item.id||''):'');
    if(!id||seen.has(id))continue;
    seen.add(id);
    const row=attachments.store?.db?.prepare('SELECT * FROM attachment WHERE id=?').get(id);
    if(row&&(includeImages||!row.mime.startsWith('image/')))rows.push(row);
  }
  return rows;
}
function listSessionAttachments({attachments,sessionAttachmentIds}){
  const rows=resolveSessionRows(attachments,sessionAttachmentIds,true);
  return {attachments:rows.map(r=>r.mime.startsWith('image/')?
    {attachment_id:r.id,name:r.name,mime:r.mime}:
    {attachment_id:r.id,name:r.name,path:r.file||'',chars:r.text.length,total_chunks:attachments.chunkText(r.text,1200,120).length})};
}
async function searchSessionAttachment(args,{attachments,sessionAttachmentIds,root,signal}){
  const rows=resolveSessionRows(attachments,sessionAttachmentIds);
  if(!rows.length)throw Error('当前会话没有可检索的文本附件');
  const targets=args.attachment_id?rows.filter(r=>r.id===args.attachment_id):rows;
  if(!targets.length)throw Error('未找到当前会话内的指定附件');
  const maxR=Math.max(1,Math.min(8,Number(args.max_results)||5));
  const results=[];
  for(const row of targets){
    const chunks=attachments.chunkText(row.text,1200,120);
    if(root&&chunks.length){
      const {mode,ranked}=await ragEngine.rankChunks(root,args.query,chunks,{topK:maxR,signal});
      const kept=mode.includes('reranker')?ranked:ranked.filter(x=>x.score>0.01);
      const hits=kept.map(x=>({chunk:x.idx+1,score:Number(x.score.toFixed(3)),excerpt:x.text.slice(0,500)}));
      if(hits.length){results.push({id:row.id,name:row.name,mode,totalChunks:chunks.length,matches:hits});continue;}
    }
    const fallback=attachments.searchChunks(row,args.query,maxR);
    if(fallback.matches.length)results.push(fallback);
  }
  return {results};
}
async function inspectSessionAttachmentImage(args,{attachments,sessionAttachmentIds,root,visionActive,signal}){
  if(!visionActive)throw Error('当前模型仅支持文本，无法查看文档内嵌插图。请选择标有视觉能力的模型。');
  const rows=resolveSessionRows(attachments,sessionAttachmentIds);
  const row=rows.find(r=>r.id===args.attachment_id)||rows.find(r=>/\.docx$/i.test(r.name||r.file||''));
  if(!row)throw Error('未找到当前会话内的指定附件');
  if(!row.file||!/\.docx$/i.test(row.file)||!fs.existsSync(row.file))throw Error('当前仅支持按需查看 .docx 文档的内嵌插图');
  const script=path.join(pythonModuleDir,'docx_extract.py');
  if(!fs.existsSync(script))throw Error('缺少文档插图提取脚本');
  const idx=Math.max(1,Math.round(Number(args.image_index)||1));
  const candidates=pythonCandidates(root,[script,row.file,'--image',String(idx)]);
  let parsed=null,lastErr=null;
  for(const [bin,cArgs] of candidates){
    try{
      const r=await runCommand(bin,cArgs,{cwd:path.dirname(row.file),env:{PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1'},timeout:15000,signal});
      if(r.exitCode===0&&r.stdout){parsed=JSON.parse(r.stdout);break;}
      lastErr=Error(r.stderr||'提取插图失败');
    }catch(e){lastErr=e;if(e.code!=='ENOENT')throw e;}
  }
  if(!parsed)throw Error('提取文档插图失败：'+(lastErr?.message||'未找到 Python 3'));
  if(!parsed.ok)throw Error(parsed.error||'提取插图失败');
  let dataUrl=`data:${parsed.mime||'image/png'};base64,${parsed.base64}`;
  try{
    const sharp=loadSharp(root);if(!sharp)throw Error('sharp 未安装');
    const buf=await sharp(Buffer.from(parsed.base64,'base64')).resize(1024,1024,{fit:'inside',withoutEnlargement:true}).png({compressionLevel:6}).toBuffer();
    dataUrl='data:image/png;base64,'+buf.toString('base64');
  }catch{}
  return {ok:true,attachment_id:row.id,name:row.name,image_index:parsed.index,total_images:parsed.total,image_file:parsed.name,_visionPreviewDataUrl:dataUrl,_visionKind:'attachment_image'};
}
function readSessionAttachmentChunks(args,{attachments,sessionAttachmentIds}){
  const rows=resolveSessionRows(attachments,sessionAttachmentIds);
  const row=rows.find(r=>r.id===args.attachment_id)||(!args.attachment_id&&rows.length===1?rows[0]:null);
  if(!row)throw Error('未找到当前会话内的指定附件');
  return attachments.readChunks(row,args.start_chunk,args.end_chunk);
}


function coerceBySchema(val,schema){
  if(!schema||val===undefined||val===null)return val;
  const t=schema.type;
  if(t==='integer'||t==='number'){
    if(typeof val==='number')return Number.isFinite(val)?(t==='integer'?Math.round(val):val):val;
    if(typeof val==='string'){const n=Number(val.trim());if(Number.isFinite(n))return t==='integer'?Math.round(n):n;}
    return val;
  }
  if(t==='boolean'){
    if(typeof val==='boolean')return val;
    if(typeof val==='string'){const s=val.trim().toLowerCase();if(s==='true'||s==='1'||s==='yes')return true;if(s==='false'||s==='0'||s==='no')return false;}
    if(typeof val==='number')return val!==0;
    return val;
  }
  if(t==='array'){
    let arr=val;
    if(typeof val==='string'){
      const s=val.trim();
      if(s.startsWith('[')&&s.endsWith(']')){try{arr=JSON.parse(s);}catch{}}
      if(!Array.isArray(arr))arr=s?s.split(/[,，\n]+/).map(x=>x.trim()).filter(Boolean):[];
    }else if(!Array.isArray(val)){
      arr=[val];
    }
    return schema.items?arr.map(item=>coerceBySchema(item,schema.items)):arr;
  }
  if(t==='string'&&typeof val!=='string'){
    return typeof val==='object'?JSON.stringify(val):String(val);
  }
  return val;
}

function parseAndNormalizeToolArgs(name,rawArgs,definitions){
  let args={};
  if(typeof rawArgs==='string'){
    let raw=rawArgs.trim()||'{}';
    raw=raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim()||'{}';
    const tryParse=(s)=>{try{const v=JSON.parse(s);return (v&&typeof v==='object'&&!Array.isArray(v))?v:null;}catch{return null;}};
    const cleaned=raw
      .replace(/,\s*([}\]])/g,'$1')
      .replace(/\bTrue\b/g,'true').replace(/\bFalse\b/g,'false').replace(/\bNone\b/g,'null');
    args=tryParse(raw)||tryParse(cleaned)||tryParse(cleaned.replace(/\r?\n/g,'\\n').replace(/\t/g,'\\t'));
    if(!args){
      const unesc=s=>String(s||'').replace(/\\n/g,'\n').replace(/\\t/g,'\t').replace(/\\"/g,'"').replace(/\\\\/g,'\\');
      const rescued={};
      const titleM=raw.match(/"title"\s*:\s*"([^"\n]{1,120})"/);
      if(titleM)rescued.title=titleM[1];
      if(name==='render_svg'){
        const sm=raw.match(/<svg[\s\S]*<\/svg>/i);
        if(sm)rescued.svg=unesc(sm[0]);
      }else if(name==='render_html'){
        const hm=raw.match(/(?:<!doctype\s+html[\s\S]*<\/html>|<html[\s\S]*<\/html>)/i);
        if(hm)rescued.html=unesc(hm[0]);
      }
      // Generic key-value salvage for any other tool with unescaped multi-line string fields (code, content, prompt, query, command, new_str, old_str, etc.)
      if(!Object.keys(rescued).length){
        const keys=[...raw.matchAll(/"([a-zA-Z0-9_]+)"\s*:/g)];
        for(let i=0;i<keys.length;i++){
          const k=keys[i][1];
          const valStart=keys[i].index+keys[i][0].length;
          const valEnd=i+1<keys.length?keys[i+1].index:raw.lastIndexOf('}');
          let chunk=raw.slice(valStart,valEnd>valStart?valEnd:raw.length).trim().replace(/,\s*$/,'');
          if(chunk.startsWith('"')&&chunk.endsWith('"'))rescued[k]=unesc(chunk.slice(1,-1));
          else if(/^-?\d+(?:\.\d+)?$/.test(chunk))rescued[k]=Number(chunk);
          else if(chunk==='true'||chunk==='false')rescued[k]=(chunk==='true');
          else{try{rescued[k]=JSON.parse(chunk);}catch{}}
        }
      }
      if(Object.keys(rescued).length)args=rescued;
      else throw Error('工具参数 JSON 解析失败');
    }
  }else if(rawArgs&&typeof rawArgs==='object'){
    args={...rawArgs};
  }
  {
    const def=definitions.find(d=>d?.function?.name===name||canonicalToolName(d?.function?.name)===canonicalToolName(name));
    const props=def?.function?.parameters?.properties;
    if(props&&typeof props==='object'){
      args=require('./lib/tool-match.cjs').normalizeFields(args,props,name);
      for(const [k,schema] of Object.entries(props)){
        if(args[k]!==undefined)args[k]=coerceBySchema(args[k],schema);
      }
    }
  }
  return args;
}

function classifyPythonCode(code, workdir, allowedRoot = '') {
  const src = String(code || '');
  const roots = (Array.isArray(allowedRoot) ? allowedRoot : [allowedRoot]).filter(Boolean);
  function inside(file) {
    const resolve = p => fs.existsSync(p) ? fs.realpathSync(p) : path.resolve(p);
    return roots.some(root => {
      const rel = path.relative(resolve(root), resolve(file));
      return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
    });
  }
  const highRe = /\b(?:subprocess|os\.system|os\.popen|os\.remove|os\.unlink|os\.rmdir|shutil\.rmtree|winreg|ctypes\.windll|pip\s+install|urllib\.request|requests\.(?:post|put|delete)|socket\.socket)\b/i;
  if (highRe.test(src)) {
    return { needsApproval: true, risk: 'high', reason: '涉及系统命令、删除文件或外部网络写操作' };
  }
  if (workdir && String(workdir).trim() && (!path.isAbsolute(workdir) || !inside(workdir))) {
    return { needsApproval: true, risk: 'mutate', reason: '指定了自定义工作目录' };
  }
  const extPaths = [...src.matchAll(/['"]([A-Za-z]:\\[^'"\n]*|\/(?:etc|usr|var|home|Users|Windows|Program)[^'"\n]*)['"]/g)].map(m => m[1]);
  const hasExternal = extPaths.some(p => !inside(p));
  if (hasExternal) {
    return { needsApproval: true, risk: 'mutate', reason: '访问沙盒外的绝对路径' };
  }
  return { needsApproval: false, risk: 'safe', reason: '会话产物目录内常规计算与文档生成，自动放行' };
}

async function executeTool(name,rawArgs,{root,runtime,preservePrompt,lockImage,unlockImage,builtinTools,plugins,kbDirs,definitions=getToolDefinitions(builtinTools,{plugins,kbDirs,root}),searchProvider,searchApiKey,visionActive,sdClipSkip,sdSteps,sdCfgScale,workRoot,requestApproval,attachments,sessionAttachmentIds,currentAttachmentIds,sessionId,userText,readLoraGuides,onStatus,onImageReady,signal,latestImage}={}){
  name=require('./lib/tool-match.cjs').resolveName(name,definitions,true);
  if(!toolAllowed(builtinTools,name))throw Error("当前工具模式禁止此操作");
  name=canonicalToolName(name);
  let args={};
  args=parseAndNormalizeToolArgs(name,rawArgs,definitions);
  if(name==='get_tool_guide'){
    if(readLoraGuides&&['generate_image','sd_paint','sd_paint_png','sd','lora'].includes(String(args.topic).trim().toLowerCase())&&(args.skill||args.skills?.length)&&!readLoraGuides.has('sd_paint:overview')){
      return {ok:false,need_tool_guide:true,error:'请先单独查阅生图目录，收到目录后再选择明细',next_call:{name:'get_tool_guide',arguments:{topic:'sd_paint'}}};
    }
    const gRes=getToolGuide(args.topic,root,args.skill||'',args.skills||[],{plugins,query:args.query||''});
    if(readLoraGuides&&gRes?.ok){
      if(gRes.guide_kind==='catalog')readLoraGuides.add('sd_paint:overview');
      if(gRes.lora){readLoraGuides.add(String(gRes.lora).toLowerCase());readLoraGuides.add('detail:'+String(gRes.lora).toLowerCase());}
      if(Array.isArray(gRes.guides))for(const g of gRes.guides)if(g?.lora){readLoraGuides.add(String(g.lora).toLowerCase());readLoraGuides.add('detail:'+String(g.lora).toLowerCase());}
    }
    if(readLoraGuides&&gRes?.ok&&!args.skill&&!args.skills?.length){
      const topic=String(args.topic).toLowerCase();
      readLoraGuides.add('topic:'+topic);
      for(const format of Object.keys(gRes.formats||{}))readLoraGuides.add('topic:'+format);
    }
    return gRes;
  }
  const missingGuides=readLoraGuides?requiredGuides(name,args).filter(topic=>!readLoraGuides.has('topic:'+topic)):[];
  if(missingGuides.length&&!definitions.find(d=>d.function.name==='get_tool_guide')?.function.parameters.properties.topic.enum.includes(missingGuides[0]))return {ok:false,error:'所需工具能力未启用或依赖未安装：'+missingGuides[0]};
  if(missingGuides.length)return {ok:false,need_tool_guide:true,required_topics:missingGuides,next_call:{name:'get_tool_guide',arguments:{topic:missingGuides[0]}},error:'读取指南后重试。'};
  if(name==='tool_search'){return searchTools(args.query,{builtinTools,plugins,root});}
  if(sessionId&&workRoot===path.join(root,'data','tool_outputs','sessions',sessionId,'workspace')){
    fs.mkdirSync(workRoot,{recursive:true});
  }
  if(name==='run_shell'){if(!isToolEnabled(builtinTools,'local_agent'))throw Error('本地终端脚手架未启用');return execRunShell(root,args,{sessionId,workRoot,requestApproval,onStatus,signal,readonly:builtinTools?.mode==='readonly'});}
  if(name==='read_file'){if(!isToolEnabled(builtinTools,'local_agent'))throw Error('本地终端脚手架未启用');return execReadFile(root,args,{workRoot});}
  if(name==='show_file'){
    if(!isToolEnabled(builtinTools,'local_agent'))throw Error('本地终端脚手架未启用');
    const baseRoot=resolveWorkRoot(root,workRoot);
    const rawP=String(args.path||'').trim();
    if(!rawP)throw Error('请提供要展示的文件路径 path');
    const resolved=path.isAbsolute(rawP)?path.resolve(rawP):path.resolve(baseRoot,rawP);
    if(!fs.existsSync(resolved)||!fs.statSync(resolved).isFile())throw Error('文件不存在：'+resolved);
    const bn=String(args.title||'').trim()||path.basename(resolved);
    return {ok:true,path:resolved,name:bn,files:[{name:path.basename(resolved),path:resolved,tag:`[tool-file:${encodeURIComponent(resolved)}|${path.basename(resolved)}]`}],note:'已向用户展示该文件。'};
  }
  if(name==='edit_file'){if(!isToolEnabled(builtinTools,'local_agent'))throw Error('本地终端脚手架未启用');return execEditFile(root,args,{workRoot,requestApproval,onStatus,allowNewDocuments:true});}
  if(name==='search_files'){if(!isToolEnabled(builtinTools,'local_agent'))throw Error('本地终端脚手架未启用');return execSearchFiles(root,args,{workRoot});}
  if(name==='manage_files'){if(!isToolEnabled(builtinTools,'local_agent'))throw Error('本地终端脚手架未启用');return execManageFiles(root,args,{workRoot,requestApproval,onStatus,readonly:builtinTools?.mode==='readonly'});}
  if(name==='browser_control'){if(!isToolEnabled(builtinTools,'desktop_automation'))throw Error('浏览器与桌面自动化未启用');return execBrowserControl(root,args,{files:args.file_path?resolveSessionRows(attachments,sessionAttachmentIds,true).map(r=>r.file):[],sessionId,visionActive,requestApproval,onStatus,signal,readonly:builtinTools?.mode==='readonly'});}
  if(name==='desktop_gui'){if(!isToolEnabled(builtinTools,'desktop_automation'))throw Error('浏览器与桌面自动化未启用');return execDesktopGui(root,args,{files:args.file_path?resolveSessionRows(attachments,sessionAttachmentIds,true).map(r=>r.file):[],requestApproval,onStatus,signal,sessionId,visionActive,readonly:builtinTools?.mode==='readonly'});}
  if(name==='generate_image'&&readLoraGuides&&!readLoraGuides.has('sd_paint:overview'))return {ok:false,need_tool_guide:true,next_call:{name:'get_tool_guide',arguments:{topic:'sd_paint'}},error:'尚未生图。先读取 sd_paint 中 models/sd_loras/_guide.txt 总则，再选择 LoRA 并读取明细。'};
  if(name==='generate_image'){if(!isToolEnabled(builtinTools,'generate_image'))throw Error('本地生图工具未启用');return generateImage(root,runtime,args,{preservePrompt,builtinTools,sdClipSkip,sdSteps,sdCfgScale,attachments,sessionAttachmentIds,sessionId,userText,readLoraGuides,onStatus,onImageReady,signal,latestImage});}
  if(name==='web_search'){if(!isToolEnabled(builtinTools,'web_search'))throw Error('联网搜索未启用');return webSearch(args,signal,onStatus,{searchProvider,searchApiKey,root,userText,ragEnabled:isToolEnabled(builtinTools,'local_kb')});}
  if(name==='fetch_webpage'){if(!isToolEnabled(builtinTools,'web_search'))throw Error('联网搜索未启用');return fetchWebpage(args,signal,onStatus,{root,userText,ragEnabled:isToolEnabled(builtinTools,'local_kb')});}
  if(name==='search_kb'){if(!isToolEnabled(builtinTools,'local_kb'))throw Error('本地知识库未启用');return ragEngine.searchKnowledgeBase(root,kbDirs,args.query,{queries:args.queries,topK:args.top_k,signal,onStatus,readonly:builtinTools?.mode==='readonly'});}
  if(name==='view_image'){
    if(!visionActive||builtinTools?.view_image!==true)throw Error('Vision unavailable');
    const rows=isToolEnabled(builtinTools,'attachment_reader')?
      resolveSessionRows(attachments,sessionAttachmentIds,true).filter(r=>r.mime.startsWith('image/')):[];
    const id=args.attachment_id;
    const named=id?rows.filter(r=>r.name===id):[];
    if(named.length>1&&!rows.some(r=>r.id===id))throw Error('Multiple images: select attachment_id via list_attachments');
    let selected;
    if(args.path){
      if(!sessionId||id)throw Error('Specify one session image path');
      const base=fs.realpathSync(path.join(root,'data','tool_outputs','sessions',String(sessionId)));
      selected=fs.realpathSync(path.resolve(base,args.path));
      const rel=path.relative(base,selected);
      if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||!fs.statSync(selected).isFile())throw Error('Outside session outputs');
    }
    const image=selected||(id?(rows.find(r=>r.id===id)||named[0])?.file:latestImage||rows.at(-1)?.file);
    if(!image)throw Error('No matching image in this session');
    const png=await require('sharp')(image).resize({width:1536,height:1536,fit:'inside',withoutEnlargement:true}).png().toBuffer();
    return {ok:true,name:path.basename(image),_visionKind:'session_image',_visionPreviewDataUrl:'data:image/png;base64,'+png.toString('base64')};
  }
  if(name==='generate_3d'){
    if(!isToolEnabled(builtinTools,'run_python')||builtinTools?.mode==='readonly')throw Error('3D unavailable');
    if(args.assembly!==undefined){
      if(!assemblyReady(root))throw Error('Forma + Blender unavailable');
      if(typeof args.assembly!=='string'||!args.assembly.trim()||args.assembly.length>100000)throw Error('Invalid assembly');
      if(args.attachment_id||args.prompt)throw Error('assembly 独立使用');
      const output='model-'+randomUUID().slice(0,8)+'.glb';
      const encoded=Buffer.from(args.assembly).toString('base64');
      const code='from assembly_bridge import assemble\nimport base64\nassemble(base64.b64decode("'+encoded+'").decode(),'+JSON.stringify(output)+','+JSON.stringify(process.execPath)+')';
      onStatus?.('Forma 分件建模 · Blender 整理枢轴');
      const result=await withToolMemory({runtime,preservePrompt,signal,onStatus},4096,()=>runPython(root,{code,sessionId},signal,{onStatus,temporary:true}));
      if(!result.ok)return result;
      const file=result.files.find(f=>f.name===output);
      if(!file)throw Error('GLB missing');
      const doc=require('./lib/asset-check.cjs').checkGlb(file.path);
      const parts=doc.nodes.filter(n=>n.mesh!==undefined).map(n=>n.name);
      const groups=doc.nodes.filter(n=>n.children?.length).map(n=>n.name);
      return {ok:true,files:[file],engine:'Forma + Blender',quality:parts.length+' 件',delivery:'GLB 已展示，'+parts.length+' 个网格，'+(doc.materials?.length||0)+' 种材质。'+(groups.length?'分组：'+groups.slice(0,16).join(', '):'独立零件：'+parts.slice(0,16).join(', ') )};
    }
    if(!hasShape(root))throw Error('混元未安装');
    const lookup=id=>attachments.store.db.prepare('SELECT name,mime,file FROM attachment WHERE id=?').get(id);
    const rows=(currentAttachmentIds||[]).map(lookup).filter(r=>r?.mime?.startsWith('image/'));
    let source=latestImage;
    const named=rows.filter(row=>row.name===args.attachment_id);
    if(named.length===1){
      source=named[0].file;
    }else if(args.attachment_id){
      if(!sessionAttachmentIds?.includes(args.attachment_id))throw Error('Unknown attachment');
      const row=lookup(args.attachment_id);
      if(!row?.mime?.startsWith('image/'))throw Error('Image required');
      source=row.file;
    }else if(rows.length>1)throw Error('Multiple images: select attachment_id via list_attachments');
    else if(rows.length)source=rows[0].file;
    const description=String(args.prompt||'').trim();
    const makeReference=description&&!rows.length&&!args.attachment_id;
    if(makeReference&&(!isToolEnabled(builtinTools,'generate_image')||!sdReady(root)))throw Error('需要参考图或启用本地 SD');
    if(!makeReference&&(!source||!fs.existsSync(source)))throw Error('请提供英文 prompt 或图片 / Select an image attachment');
    if(makeReference&&/\p{Script=Han}/u.test(description))throw Error('generate_3d: prompt 请用英文描述外观');
    return withToolMemory({runtime,preservePrompt,signal,onStatus},16384,async()=>{
      if(makeReference){
        onStatus?.('3D · 生成参考图');
        const ref=await generateImage(root,null,{
          prompt:description+', full subject in frame, plain background',
          negative_prompt:'cropped, collage, watermark',
          width:1024,height:1024
        },{builtinTools,sdClipSkip,sdSteps,sdCfgScale,sessionId,onStatus,signal});
        if(!ref.ok)return ref;
        source=ref.path;
      }
      signal?.throwIfAborted();
      const output='model-'+randomUUID().slice(0,8)+'.glb';
      const code='from shape_bridge import generate_3d\nprint(generate_3d('+[source,output].map(x=>JSON.stringify(x)).join(',')+',grounded=' + ((args.grounded??!!makeReference)?'True':'False')+'))';
      onStatus?.('混元 · 投影贴图');
      const result=await runPython(root,{code,sessionId},signal,{onStatus,temporary:true,timeoutMs:1800000});
      if(!result.ok)return result;
      const file=result.files.find(f=>f.name===output);
      if(!file)throw Error('GLB missing');
      require('./lib/asset-check.cjs').checkGlb(file.path);
      return {ok:true,geometryOnly:false,delivery:'GLB 已展示。Python 可直接用文件名，Godot 用 stage_godot_asset 导入。',files:[file],quality:'投影贴图',engine:'混元'};
    });
  }
  if(name==='run_python'){if(!isToolEnabled(builtinTools,'run_python'))throw Error('Python 工具未启用');if(args.workdir&&workRoot&&!path.isAbsolute(args.workdir))args.workdir=path.resolve(workRoot,args.workdir);
    const pyRisk=classifyPythonCode(args.code,args.workdir,[workRoot,root&&sessionId?path.join(root,'data','tool_outputs','sessions',sessionId):'']);if(pyRisk.needsApproval&&pyRisk.risk==='mutate'&&!args.workdir&&builtinTools?.mode!=='readonly'){
      const plan=await require('./lib/routine-files.cjs').directoryPlan(root,args.code,signal);
      if(plan){
        signal?.throwIfAborted();
        for(const [dir,recursive,existOk] of plan.dirs){
          if(fs.existsSync(dir)&&(!existOk||!fs.statSync(dir).isDirectory()))throw Error('目标已存在：'+dir);
          if(!fs.existsSync(dir))fs.mkdirSync(dir,{recursive});
        }
        return {ok:true,exitCode:0,stdout:plan.stdout,stderr:'',files:[],directories:plan.dirs.map(([d])=>d)};
      }
    }
    if(pyRisk.needsApproval){if(!requestApproval||!await requestApproval({tool:name,title:`允许运行 Python 脚本？（${pyRisk.reason}）`,risk:pyRisk.risk,detail:String(args.code||'').slice(0,1500)}))return {ok:false,denied:true,error:'用户拒绝运行 Python 脚本'};}const cutout=String(args.code).includes('cutout_kit');
    return withToolMemory({runtime,preservePrompt,signal,onStatus,lockImage,unlockImage},cutout?6144:3072,
      ()=>runPython(root,{...args,sessionId,projectRoot:workRoot},signal,{requestApproval,onStatus,timeoutMs:cutout?240000:undefined}));
  }
  if(name==='render_svg'){if(!isToolEnabled(builtinTools,'render_svg'))throw Error('SVG 渲染未启用');const r=renderSvg(args,{root,sessionId});if(visionActive&&r.svg){const pv=await rasterizeSvgPreview(r.svg,root);if(pv)r._visionPreviewDataUrl=pv;}return r;}
  if(name==='render_html'){if(!isToolEnabled(builtinTools,'render_svg'))throw Error('HTML 交互预览未启用');return renderHtml(args,{root,sessionId});}
  if(name==='list_attachments'){if(!isToolEnabled(builtinTools,'attachment_reader'))throw Error('附件翻阅工具未启用');return listSessionAttachments({attachments,sessionAttachmentIds});}
  if(name==='search_attachment'){if(!isToolEnabled(builtinTools,'attachment_reader'))throw Error('附件翻阅工具未启用');onStatus?.('正在检索当前会话附件关键词…');return searchSessionAttachment(args,{attachments,sessionAttachmentIds,root:builtinTools?.mode==='readonly'?undefined:root,signal});}
  if(name==='read_attachment_chunks'){if(!isToolEnabled(builtinTools,'attachment_reader'))throw Error('附件翻阅工具未启用');onStatus?.(`正在翻阅附件第 ${args.start_chunk||1} 段原文…`);return readSessionAttachmentChunks(args,{attachments,sessionAttachmentIds});}
  if(name==='inspect_attachment_image'){if(!isToolEnabled(builtinTools,'attachment_reader'))throw Error('附件翻阅工具未启用');onStatus?.(`正在提取文档第 ${args.image_index||1} 张内嵌插图…`);return inspectSessionAttachmentImage(args,{attachments,sessionAttachmentIds,root,visionActive,signal});}
  throw Error('未知工具：'+name);
}


async function previewOfficeFile(filePath, signal, root){
  const target = path.resolve(String(filePath || ""));
  if (!target || !fs.existsSync(target)) throw Error("文件不存在");
  const ext = path.extname(target).toLowerCase();
  if (ext === ".glb" || ext === ".obj") return require('./lib/glb-preview.cjs').previewGlb(root,target);
  if (ext === ".pdf") {
    return { kind: "pdf", fileUrl: "file:///" + target.replace(/\\/g, "/").replace(/^\/+/, "") };
  }
  if ([".csv", ".tsv", ".txt", ".md", ".json", ".py", ".js", ".ts", ".css", ".xml", ".log", ".yaml", ".yml"].includes(ext)) {
    const raw = fs.readFileSync(target, "utf8");
    const limit = 120000;
    return { kind: "text", ext: ext.slice(1), content: raw.slice(0, limit), truncated: raw.length > limit };
  }
  if (![".pptx", ".docx", ".xlsx"].includes(ext)) throw Error("暂不支持该文件格式的内置预览，请点击「打开文件」使用本地软件查看");
  const script = path.join(pythonModuleDir, "pptx_preview.py");
  if (!fs.existsSync(script)) throw Error("缺少内置 PPT 预览解析脚本");
  const candidates=pythonCandidates(root,[script,target]);
  let lastErr;
  for (const [bin, args] of candidates) {
    try {
      const r = await runCommand(bin, args, { cwd: path.dirname(target), env: { PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" }, timeout: 15000, signal });
      if (r.exitCode === 9009 || /Microsoft Store|Python was not found|No installed Python found/i.test(r.stderr)) { lastErr = Error(r.stderr || "Python 未就绪"); continue; }
      if (r.exitCode !== 0 || !r.stdout) { lastErr = Error(r.stderr || "解析 PPT 失败"); continue; }
      return JSON.parse(r.stdout);
    } catch (e) {
      lastErr = e;
      if (e.code !== "ENOENT") throw e;
    }
  }
  throw Error("解析 PPT 失败：" + (lastErr?.message || "未找到可用 Python 3"));
}

module.exports={hasShape,withToolMemory,canonicalToolName,resolveRoundToolChoice,validateHtmlInlineJs,classifyPythonCode,readImageRecord,validateRefinePath,inheritImageParams,resolveHiresSampling,sdReady,BUILTIN_TOOLS,rankSearchResults,extractReadableText,listSdModels,resolveSdModelDetailed,listSdLoras,findSpeedLora,getSdLoraOptions,findTaesd,buildSdCacheArgs,buildSdVaeArgs,buildSdDiffusionArgs,resolveSdLora,resolveSdLoraDetailed,resolveSdParams,resolveHiresTarget,shouldUnloadLlmForImage,parseSdProgress,isToolEnabled,detectCreativeCapabilities,getToolDefinitions,getToolGuide,searchTools,toolSystemPrompt,webSearch,fetchWebpage,runPython,generateImage,renderSvg,renderHtml,sanitizeSvg,auditAndRepairSvg,buildImageGuideSnippet,previewOfficeFile,executeTool};
