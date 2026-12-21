function resolveRoundToolChoice(){
  return 'auto';
}

function extractLeakedToolCalls(raw,allowed){
  if(!raw||!Array.isArray(allowed)||!allowed.length)return null;
  const allowSet=new Set(allowed);
  const found=[];
  const tryObj=(obj)=>{
    if(!obj||typeof obj!=='object'||Array.isArray(obj))return false;
    const fn=obj.name||obj.action||obj.tool;
    if(typeof fn!=='string'||!allowSet.has(fn))return false;
    let args=obj.arguments??obj.parameters??obj.params??obj.args;
    if(typeof args==='string')args=JSON.parse(args);
    if(!args||typeof args!=='object'||Array.isArray(args))return false;
    const argStr=JSON.stringify(args);
    found.push({id:'rescued_'+found.length,type:'function',function:{name:fn,arguments:argStr}});
    return true;
  };
  // Recover only a standalone protocol message. Prose and code examples stay text.
  let body=raw.trim();
  if(body.startsWith('<tool_call>')&&body.endsWith('</tool_call>')){
    body=body.slice(11,-12).trim();
  }
  try{
    const parsed=JSON.parse(body);
    const calls=Array.isArray(parsed)?parsed:[parsed];
    if(!calls.every(tryObj))return null;
  }catch{return null;}
  if(!found.length)return null;
  return {toolCalls:found,cleaned:''};
}

function formatToolTrace(rawName,rawArgs,res,canonicalToolName){
  const name=canonicalToolName?canonicalToolName(rawName):rawName;
  let a={};try{a=typeof rawArgs==='string'?JSON.parse(rawArgs||'{}'):(rawArgs||{});}catch{}
  if(name==='generate_3d'&&res?.ok)return '• '+(res.engine||'混元')+' → GLB · '+res.quality;
  if(res?.rewrite_tags)return '• 生图提示词含中文 → 请改用英文标签';
  if(res?.need_lora_guide)return `• 补充 LoRA 触发词说明 → 准备重新生图`;
  if(res?.need_tool_guide)return '• 工具尚未执行 → 请读取说明后重试';
  if(res?.exitCode!==undefined&&res.exitCode!==0)return `• 调用 ${name} → 失败（退出码 ${res.exitCode}）`;
  if(res?.ok===false&&!res?.error&&!res?.denied)return `• 调用 ${name} → 未成功`;
  const err=res?.error?`失败（${String(res.error).slice(0,80)}）`:(res?.denied?'用户已拒绝':'');
  if(err)return `• 调用 ${name} → ${err}`;
  if(name==='web_search'){
    if(res?.images)return '• 联网搜索 · '+(res.results?.length?res.results.length+' 条资料 · ':'')+res.images.length+' 张参考图';
    const qs=Array.isArray(a.queries)&&a.queries.length?a.queries.join(' / '):(a.query||'');
    const n=Array.isArray(res?.results)?res.results.length:(Array.isArray(res?.groups)?res.groups.reduce((s,g)=>s+(g.results?.length||0),0):0);
    const af=Number(res?.auto_fetched||0);
    return `• 联网搜索「${String(qs).slice(0,50)}」 → 找到 ${n} 条线索${af?`，已自动精排 ${af} 篇正文`:''}`;
  }
  if(name==='fetch_webpage'){
    const ids=Array.isArray(a.ids)?a.ids.map(x=>'#'+x).join(', '):(a.url?'指定网址':'');
    const total=Array.isArray(res?.pages)?res.pages.length:(res?.content?1:0);
    const okN=Array.isArray(res?.pages)?res.pages.filter(p=>p&&p.content).length:(res?.content?1:0);
    return `• 读取网页正文（${ids||'目标页'}） → 提取 ${total>1?`${okN}/${total}`:okN} 篇内容`;
  }
  if(name==='search_kb'||name==='search_attachment'){
    const q=Array.isArray(a.queries)?a.queries.join(' / '):(a.query||'');
    const n=Array.isArray(res?.hits)?res.hits.length:(Array.isArray(res?.matches)?res.matches.length:(Array.isArray(res?.results)?res.results.reduce((s,r)=>s+(r?.matches?.length||0),0):0));
    return `• 检索${name==='search_kb'?'本地知识库':'会话附件'}「${String(q).slice(0,40)}」 → 命中 ${n} 段`;
  }
  if(name==='generate_image'){
    const modelInfo=res?.model?`${res.model} · `:'';
    const loraInfo=Array.isArray(res?.loras)&&res.loras.length?`，LoRA：${res.loras.join(', ')}`:'';
    return `• 调用本地 SD 生图（${modelInfo}${res?.width||a.width||832}×${res?.height||a.height||1216}${loraInfo}） → ${res?.ok?'已生成图片':'未产出'}`;
  }
  if(name==='render_svg'||name==='render_html')return `• 渲染${name==='render_svg'?'SVG 矢量图':'HTML 交互页'}${a.title?'「'+String(a.title).slice(0,30)+'」':''} → 已完成`;
  if(name==='run_python'){
    const failed=res?.ok===false||(Number.isInteger(res?.exitCode)&&res.exitCode!==0);
    const fc=Array.isArray(res?.files)?res.files.length:0;
    const brief=failed&&res?.error_summary?`（${String(res.error_summary).slice(0,70)}）`:'';
    return `• 执行本地 Python 脚本 → ${failed?'运行报错'+brief:'执行完成'}${!failed&&fc?`（产出 ${fc} 个文件）`:''}`;
  }
  if(name==='manage_files')return `• 文件管理 ${a.action||''}（${Array.isArray(a.items)?a.items.length+' 项':(a.path||'')}） → ${res?.ok===false?'失败':'完成'}`;
  if(name==='browser_control')return `• 浏览器操控 ${a.action||''}${a.url?'（'+String(a.url).slice(0,40)+'）':(a.ref?'（'+a.ref+'）':'')} → ${res?.ok===false?'失败':'完成'}`;
  if(name==='desktop_gui')return `• 桌面操控 ${a.action||''}${a.window_title?'（'+String(a.window_title).slice(0,30)+'）':''} → ${res?.ok===false?'失败':'完成'}`;
  if(name==='read_file'||name==='edit_file'||name==='search_files'||name==='run_shell'){
    const target=a.path||a.file_id||a.query||a.command||'';
    return `• 本地操作 ${name}${target?'（'+String(target).slice(0,40)+'）':''} → ${res?.ok===false?'失败':'完成'}`;
  }
  if(name==='get_tool_guide')return `• 查阅工具速查（${a.topic||''}${a.skill?' / '+a.skill:''}） → ${res?.ok===false||res?.error?'未找到':res?.guide_kind==='catalog'?'目录已加载（非 LoRA 明细）':'已加载'}`;
  if(name==='tool_search')return `• 检索扩展工具/技能（${String(a.query||'').slice(0,30)}） → 命中 ${Array.isArray(res?.matches)?res.matches.length:0} 项`;
  if(name==='inspect_attachment_image')return `• 查看文档内嵌插图（#${a.image_index||1}${res?.total_images?' / 共 '+res.total_images+' 张':''}） → 已送入视觉分析`;
  return `• 调用工具 ${name} → 已完成`;
}

function pruneStaleToolMessages(loopMessages,canonicalName,result){
  if(canonicalName!=='generate_image'||!result?.ok||!Array.isArray(loopMessages))return;
  for(let i=0;i<loopMessages.length;i++){
    const m=loopMessages[i];
    if(m?.role==='tool'&&typeof m.content==='string'&&m.content.includes('"need_lora_guide":true')){
      loopMessages[i]={...m,content:JSON.stringify({ok:true,note:'已应用所选 LoRA 说明'})};
    }
  }
}

function compactToolResult(rawName,result,canonicalToolName){
  if(!result||typeof result!=='object')return result;
  if(rawName==='render_svg'||rawName==='render_html'){
    const c={...result};delete c.svg;delete c.html;delete c.markdown;return c;
  }
  const canon=canonicalToolName?canonicalToolName(rawName):rawName;
  if(canon==='search_files'&&result.ok&&Array.isArray(result.matches)&&result.matches.length>1){
    const {matches,...meta}=result,files=[];
    for(const m of matches){
      if(!m||typeof m.path!=='string'||!Number.isInteger(m.line)||typeof m.snippet!=='string'||
         Object.keys(m).some(k=>!['file_id','path','line','snippet'].includes(k)))return result;
      let file=files.at(-1);
      if(!file||file.path!==m.path||file.file_id!==m.file_id){
        file={path:m.path,file_id:m.file_id,lines:''};files.push(file);
      }
      file.lines+=(file.lines?'\n':'')+m.line+': '+m.snippet;
    }
    const packed={...meta,files};
    return JSON.stringify(packed).length<JSON.stringify(result).length?packed:result;
  }
  if(canon==='web_search'){
    const {images,...web}=result;
    return images?{...web,displayed:images.map(x=>x.title)}:{...web,next:'如需展示参考图，用 web_search 的 image_queries 按查到的对象搜图。'};
  }
  if(canon==='generate_3d'&&result.ok)return {ok:true,displayed:true,delivery:result.delivery,file:result.files[0].name};
  if(canon==='generate_image'&&result.ok){
    return {
      ok:true,
      status:'completed',
      displayed:true,
      ...(result.path?{path:result.path}:{}),
      model:result.model,
      width:result.width,
      height:result.height,
      hires:!!result.hires,
      loras:result.loras,
      note:'图片已自动展示在当前对话中，直接简短回复用户即可。'
    };
  }
  return result;
}

module.exports={resolveRoundToolChoice,extractLeakedToolCalls,formatToolTrace,pruneStaleToolMessages,compactToolResult};
