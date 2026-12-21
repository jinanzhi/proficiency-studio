'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createTurn,toolOutcome}=require('./lib/tool-workflow.cjs');
const {generationOptions}=require('./generation-options.cjs');
const {inputAllowance,estimateText,estimate}=require('./context-manager.cjs');
const {closeImageArgs}=require('./chat-stream.cjs');
const {extractLeakedToolCalls,formatToolTrace,pruneStaleToolMessages,compactToolResult}=require('./lib/tool-protocol.cjs');
const {validateHtmlInlineJs,isToolEnabled,auditAndRepairSvg,renderSvg,renderHtml}=require('./tools.cjs');

function parseToolCommand(args){try{return (typeof args==="string"?JSON.parse(args):args)?.command;}catch{return undefined;}}
module.exports=async function runSession({
  core,store,controller,context,config,task,session,root,runtime,attachments,connection,providerId,
  requestedLocal,localProfile,activeWorkRoot,effectiveTools,attachmentIds,sessionAttachmentIds,
  text,id,userId,answerId,visionEnabled,limit,maxTokens,resultLimit,requestApproval,canonicalToolName,
  lastGeneratedImage,lockImage,unlockImage,publish,saveProgress
}){
  const {registry}=core;
  let toolDefs=registry.definitions();
  let content='',reasoning='',failure,paused=false;
  const checkpoint=()=>saveProgress({answerId,content,reasoning});
  let loopMessages=context.messages.map(m=>({...m})),finalContent="",finalReasoning="";
  const references=new Map();
  const producedFiles=[],producedImages=[],producedSvgs=[],producedHtmls=[],calledTools=new Set(),readLoraGuides=new Set(),guideCallIds=new Set(),roundContents=[];
  let lastErrorSig='',sameErrorCount=0,pendingImageGuide=0;
  const turn=createTurn(activeWorkRoot);
  const {pending:pendingToolGuides,failures:failedTools}=turn;
  const baseOptions={...generationOptions(config,providerId,providerId==='local'?localProfile(requestedLocal):connection.model,{hasTools:toolDefs.length>0}),max_tokens:context.maxTokens,...(toolDefs.length?{tools:toolDefs,tool_choice:"auto"}:{})};


  const onImageClosed=(n,reason)=>publish({sessionId:id,type:'tool-status',label:reason==='retry'?'正在调整生图参数…':(reason==='loop'?'已收束重复或密集枚举':'生图参数已自动收尾')+'（'+n+' 字符）'});
  let resumeImage=false;
  let lastChild,lastTools;
  const {promptStats}=require('./lib/kv-round.cjs');
  await core.run(async({index:round,final:isFinalRound,remaining})=>{
    if(round&&!isFinalRound){
      const steering=store.queue(id).filter(q=>q.kind==='steer'&&q.seq>controller.queueStart);
      if(steering.length){
        const extra=steering.map(q=>q.content).join('\n');
        const label=providerId==='local'?requestedLocal.replace(/\.gguf$/i,''):connection.model;
        const previousAnswer=answerId;
        ({userId,answerId}=store.db.transaction(()=>{
          const saved=roundContents.join('\n\n')||content;
          store.finishMessage(previousAnswer,saved,reasoning,'done');
          for(const q of steering)store.dequeue(id,q.seq);
          return {userId:store.addMessage(id,'user',extra),answerId:store.addMessage(id,'assistant','','streaming',label)};
        })());
        loopMessages.push({role:'user',content:extra});
        roundContents.length=0;
        content=reasoning=finalReasoning='';
        resumeImage=false;
        checkpoint();
        publish({sessionId:id,type:'begin',userId,answerId,queued:true});
      }
    }
    registry.advance?.(providerId==='local' && (core.prefix?.total??(estimate(loopMessages,{visionEnabled})+estimateText(JSON.stringify(toolDefs)))) < .65*limit);
    toolDefs=registry.definitions();
    if(toolDefs.length)baseOptions.tools=toolDefs;
    const roundBudget=inputAllowance(limit,maxTokens,toolDefs.length?estimateText(JSON.stringify(toolDefs)):0);
    let step;
    let prefixContent=roundContents.join("\n\n");
    const retryImage=resumeImage&&!isFinalRound;
    resumeImage=false;
    const roundOptions=retryImage?{...baseOptions,tools:toolDefs.filter(t=>canonicalToolName(t.function.name)==='generate_image'),tool_choice:'required'}:isFinalRound?(()=>{const o={...baseOptions};delete o.tools;delete o.tool_choice;return o;})():baseOptions;
    const activeToolNames=(roundOptions.tools||[]).map(t=>t.function?.name).filter(Boolean);
    const roundMsgs=isFinalRound?[...loopMessages,{role:"user",content:"请基于已有工具结果直接给出完整回答。"}]:loopMessages;
    let stage='',writingTool=false,compacted=false;
    const localRound=providerId==='local';
    const toolsKey=localRound?JSON.stringify(roundOptions.tools||[]):'';
    const restarted=lastChild&&lastChild!==runtime?.child;
    const restored=restarted&&runtime?.loadedBase?.restored;
    const changed=lastTools!==undefined&&lastTools!==toolsKey;
    lastChild=runtime?.child;lastTools=toolsKey;
    let lastStats,lastTotal=0;
    const onPromptProgress=progress=>{
      const stats=promptStats(progress);
      if(!stats)return;
      const {cache,total,fresh,done}=stats;
      const note=restored&&cache?'重载后复用':restarted?'服务已重启':changed?'工具清单变化':compacted?'本轮精简了工具结果':round&&!cache?'前缀未命中':'';
      if(localRound&&runtime&&lastStats!==cache+'/'+total){
        lastStats=cache+'/'+total;lastTotal=total;
        runtime.kvTrace=((runtime.kvTrace||'')+'[KV] '+new Date().toLocaleTimeString()+' 第'+(round+1)+'轮 复用 '+cache+' / '+total+'，需处理 '+fresh+' '+note+'\n').split('\n').slice(-21).join('\n');
      }
      status('处理上下文…',' '+done+' / '+fresh+' · KV 复用 '+cache+(note?' · '+note:''),total);
    };
    const status=(label,detail='',tokens)=>{
      if(stage===label+detail)return;
      stage=label+detail;
      publish({sessionId:id,type:'tool-status',label,detail,tokens});
    };
    if(round)status(providerId==='local'?'处理上下文…':'等待模型响应…');
    try{
      step=await core.sample({budget:roundBudget,promptLimit:inputAllowance(limit,maxTokens),onPrepared:value=>{compacted=value},onPromptProgress,guideIds:guideCallIds,vision:visionEnabled,onImageClosed,messages:roundMsgs,pendingGuide:!isFinalRound&&!!(pendingImageGuide||pendingToolGuides.size),onRetry:n=>publish({sessionId:id,type:'tool-status',label:`服务暂不可用，正在重试（${n}/2）…`}),options:roundOptions,local:providerId==="local",onDelta:delta=>{if(!writingTool&&delta.content)status('正在回复…');else if(!writingTool&&delta.reasoning)status(round?'继续思考…':'正在思考…');content=prefixContent+(prefixContent&&delta.content?"\n\n":"")+delta.content;reasoning=finalReasoning+(finalReasoning&&delta.reasoning?"\n\n":"")+delta.reasoning;checkpoint();publish({sessionId:id,type:"delta",answerId,content,reasoning});},onRecover:()=>publish({sessionId:id,type:"answer-recovery",answerId}),onToolProgress:(tname,chars)=>{writingTool=true;status(`正在编写工具参数：${tname}（已输出 ${chars.toLocaleString()} 字）…`)}});
    }catch(stepErr){
      if(stepErr.code==='IMAGE_ARGUMENTS')throw stepErr;
      if(!controller.signal.aborted&&content&&content!==prefixContent){
        const partial=prefixContent&&content.startsWith(prefixContent)?content.slice(prefixContent.length).trim():content;
        if(partial)roundContents.push(partial.trim());
        prefixContent=roundContents.join('\n\n');
      }
      if((producedImages.length||producedFiles.length||producedSvgs.length||producedHtmls.length)&&!controller.signal.aborted){
        finalContent=prefixContent||"已完成生成：";
        return true;
      }
      if(calledTools.size>0&&!controller.signal.aborted&&!stepErr.filtered&&stepErr.status!==503&&!pendingImageGuide&&!pendingToolGuides.size){
        publish({sessionId:id,type:"tool-status",label:"输出中断，正在依据工具结果整理回答…"});
        const toolDigest=loopMessages.filter(m=>m.role==="tool").map((m,i)=>`[工具结果${i+1}] ${String(m.content||"").slice(0,2200)}`).join("\n\n");
        const fallbackMsgs=[
          ...loopMessages.filter(m=>m.role==="system"||m.role==="user"),
          {role:"user",content:`请基于以下工具结果直接回答：\n\n${toolDigest}`}
        ];
        const plainOpts={...baseOptions};delete plainOpts.tools;delete plainOpts.tool_choice;
        step=await core.sample({budget:roundBudget,guideIds:guideCallIds,vision:visionEnabled,messages:fallbackMsgs,options:plainOpts,local:providerId==="local",onDelta:delta=>{content=prefixContent+(prefixContent&&delta.content?"\n\n":"")+delta.content;reasoning=finalReasoning+(finalReasoning&&delta.reasoning?"\n\n":"")+delta.reasoning;checkpoint();publish({sessionId:id,type:"delta",answerId,content,reasoning});},onRecover:()=>publish({sessionId:id,type:"answer-recovery",answerId}),onToolProgress:(tname,chars)=>publish({sessionId:id,type:"tool-status",label:`正在编写工具参数：${tname}（已输出 ${chars.toLocaleString()} 字）…`})});
      }else{
        throw stepErr;
      }
    }
    finalReasoning=step.reasoning?((finalReasoning?finalReasoning+"\n\n":"")+step.reasoning):finalReasoning;
    if(Array.isArray(step.toolCalls)&&step.toolCalls.length>=2){
      const _allEmptyArgs=step.toolCalls.every(tc=>{const raw=String(tc?.function?.arguments||'').trim();return !raw||raw==='{}'||raw==='null';});
      if(_allEmptyArgs)step.toolCalls=[];
    }
    if(!step.toolCalls?.length&&activeToolNames.length){
      const rescued=extractLeakedToolCalls(String(step.content||''),activeToolNames);
      if(rescued){
        for(const call of rescued.toolCalls)closeImageArgs(call.function,onImageClosed);
        step.toolCalls=rescued.toolCalls;
        step.content=rescued.cleaned;
        content=prefixContent+(prefixContent&&rescued.cleaned?"\n\n":"")+rescued.cleaned;
        checkpoint();publish({sessionId:id,type:"delta",answerId,content,reasoning});
      }
    }
    if(!step.toolCalls?.length){
      let nudge='',nudgeLabel='';
      const rawOut=String(step.content||'');
      if(!isFinalRound&&activeToolNames.length){
        const proseOnly=rawOut.replace(/```[\s\S]*?```/g,'');
        const leakedTool=!calledTools.size&&rawOut.trimStart().startsWith('<tool_call>');
        const checkedProse=(step.nativeImages||[]).reduce((s,url)=>s.replace('![Gemini]('+url+')',''),proseOnly);
        const fakedImg=/!\[[^\]]*\]\(local-file:\/\//i.test(checkedProse)&&!calledTools.has('generate_image')&&!calledTools.has('sd_paint_png')&&!calledTools.has('show_file')&&!calledTools.has('edit_file');
        const fakedFile=/\[tool-file:[^\]]+\]/i.test(proseOnly)&&!calledTools.has('generate_3d')&&!calledTools.has('run_python')&&!calledTools.has('edit_file')&&!calledTools.has('show_file');
        let htmlJsErr='';
        if(isToolEnabled(effectiveTools,'render_svg')&&/```html\s*\n[\s\S]*?```/i.test(rawOut)){
          for(const hm of rawOut.matchAll(/```html\s*\n([\s\S]*?)```/gi)){
            const err=validateHtmlInlineJs(hm[1]);
            if(err){htmlJsErr=err;break;}
          }
        }
        if((leakedTool||fakedImg||fakedFile)&&turn.retry('format',1)){
          nudge='请通过工具调用接口执行刚才的操作。';
          nudgeLabel='正在重试…';
        }else if(htmlJsErr&&turn.retry('html',1)){
          nudge=`HTML 内联脚本存在语法错误（${htmlJsErr}），请修复后重新输出完整 HTML。`;
          nudgeLabel='修复页面脚本…';
        }
      }
      if(pendingImageGuide){
        const ready=readLoraGuides.has('sd_paint:overview');
        const canRetry=remaining>2&&turn.retry('image',2);
        resumeImage=canRetry&&ready&&providerId==='local'&&pendingImageGuide===1&&
          !pendingToolGuides.size&&!producedImages.length&&toolDefs.some(t=>canonicalToolName(t.function.name)==='generate_image');
        nudge=!canRetry?'':resumeImage?'生图目录已读，请调用 sd_paint_png。':'按 next_call 补齐说明后生图。';
        nudgeLabel=resumeImage?'正在绘制…':'读取生图说明…';
        if(!nudge) step.content=ready?'尚未出图：读取目录后，模型未提交有效的绘图调用。':'尚未出图：未完成生图目录读取。';
      }
      if(!pendingImageGuide&&pendingToolGuides.size){
        nudge=!isFinalRound&&turn.retry('guide',3)?'工具尚未执行：'+[...pendingToolGuides.values()].map(entry=>entry.name).join('、')+'。按 next_call 读指南后重试。':'';
        if(!nudge) step.content='任务未完成：以下工具仍在等待读取说明后执行：'+[...pendingToolGuides.values()].map(entry=>entry.name).join('、');
      }
      if(!nudge&&failedTools.size){
        const failureNotice=config.language==='en'?'Some operations did not complete.':'部分操作未完成。';
        step.content=rawOut.trim()?rawOut+'\n\n> '+failureNotice:failureNotice;
      }
      if(nudge){

        publish({sessionId:id,type:"tool-status",label:nudgeLabel||'正在重试…'});
        if(resumeImage){
          // Do not reinforce a narrated tool call or replay the blocked arguments.
          loopMessages=[...loopMessages,{role:'user',content:nudge}];
          content=prefixContent;
          checkpoint();publish({sessionId:id,type:'delta',answerId,content,reasoning});
          return false;
        }
        loopMessages=[...loopMessages,{role:"assistant",content:step.content||""},{role:"user",content:nudge}];
        const retained=pendingImageGuide
          ?(config.language==='en'?'> Image pending on the first attempt. Retrying.':'> 首次请求时生图尚未执行，已重试。')
          :String(step.content||'').trim();
        if(retained&&!roundContents.includes(retained))roundContents.push(retained);
        content=roundContents.join("\n\n");
        checkpoint();publish({sessionId:id,type:"delta",answerId,content,reasoning});
        return false;
      }
      if(isFinalRound)paused=true;
      finalContent=prefixContent+(prefixContent&&(step.content||"").trim()?"\n\n":"")+(step.content||"");return true;
    }
    if(step.content?.trim())roundContents.push(step.content.trim());
    loopMessages=[...loopMessages,{role:"assistant",content:step.content||null,tool_calls:step.toolCalls}];
    task.rounds=(task.rounds||0)+1;
    // A guide returned by another call in this batch has not reached the model yet.
    const seenAtGeneration=new Set(readLoraGuides);
    // Only a later round can answer a guide request. Keep parallel image jobs distinct.
    let imageRetriesLeft=pendingImageGuide;
    const normalizeCall=tc=>{
        const matcher=require('./lib/tool-match.cjs');
        const supplied=tc.function;
        supplied.name=matcher.resolveName(supplied.name,roundOptions.tools,true);
        const schema=roundOptions.tools?.find(d=>d.function.name===supplied.name)?.function.parameters;
        if(schema){
          let obj;
          try{obj=JSON.parse(supplied.arguments);}catch{}
          if(obj){
            const fixed=matcher.normalizeFields(obj,schema.properties,supplied.name);
            if(JSON.stringify(fixed)!==JSON.stringify(obj))supplied.arguments=JSON.stringify(fixed);
          }
        }
    };
    const invoke=(tc,stagedGuides,onImageReady)=>{
      const _canonName=canonicalToolName(tc.function.name);
      return registry.execute(tc.function.name,tc.function.arguments,{root,runtime,lockImage,unlockImage,builtinTools:effectiveTools,plugins:config.plugins,kbDirs:config.kbDirs,searchProvider:config.searchProvider,searchApiKey:_canonName==="web_search"?store.searchSecret():undefined,preservePrompt:localRound&&lastTotal>=1024,localVision:providerId==="local"&&visionEnabled,visionActive:visionEnabled,currentAttachmentIds:attachmentIds,latestImage:["generate_image","generate_3d","view_image"].includes(canonicalToolName(tc.function.name))?(producedImages.at(-1)?.path||lastGeneratedImage(session)):undefined,sdClipSkip:config.sdClipSkip,sdSteps:config.sdSteps,sdCfgScale:config.sdCfgScale,workRoot:activeWorkRoot,requestApproval,attachments,sessionAttachmentIds,sessionId:id,userText:text,readLoraGuides:stagedGuides,signal:controller.signal,onStatus:label=>publish({sessionId:id,type:"tool-status",label}),onImageReady});
    };
    const prefetch=tc=>{
      normalizeCall(tc);
      return invoke(tc,new Set(seenAtGeneration),()=>{});
    };
    for await(const {tc,prefetched} of core.schedule(step.toolCalls,prefetch)){
      const stagedGuides=new Set(seenAtGeneration);
      controller.signal.throwIfAborted();
      calledTools.add(tc.function.name);
      task.current=tc.function.name;
      store.taskProgress(id,task);
      const _tLbl={run_python:"运行 Python 脚本",sd_paint_png:"绘制本地位图",run_powershell:"执行 PowerShell 命令",run_readonly_powershell:"执行只读 PowerShell 查询",search_knowledge_base:"检索本地知识库",update_multistep_todo:"更新多步任务待办",get_tool_guide:"查阅工具指南",generate_image:"生成本地图片",web_search:"联网搜索",fetch_webpage:"读取网页正文",read_file:"读取本地文件",show_file:"展示本地文件预览",edit_file:"修改本地文件",search_files:"检索本地文件",manage_files:"整理本地文件",browser_control:"操控本机浏览器",desktop_gui:"操控桌面窗口",run_shell:"执行本地命令",search_kb:"检索本地知识库",list_attachments:"查看附件目录",search_attachment:"检索附件关键词",read_attachment_chunks:"翻阅附件原文",inspect_attachment_image:"查看文档插图",update_task_plan:"更新任务计划",tool_search:"检索扩展工具"}[tc.function.name]||tc.function.name;publish({sessionId:id,type:"tool-status",label:`正在${_tLbl}…`});
      let result;
      try{
        if(!prefetched)normalizeCall(tc);
        const onImageReady=(imgPayload)=>{
          if(!imgPayload?.markdown)return;
          if(!roundContents.includes(imgPayload.markdown))roundContents.push(imgPayload.markdown);
          content=roundContents.join("\n\n");
          checkpoint();publish({sessionId:id,type:"delta",answerId,content,reasoning});
        };
        const _canonName=canonicalToolName(tc.function.name);
        if(_canonName==='update_task_plan'){
          if(!toolDefs.some(def=>canonicalToolName(def.function.name)==='update_task_plan'))throw Error('当前工具模式禁止更新计划');
          const pendingItems=JSON.parse(tc.function.arguments||'{}').pending;
          if(!Array.isArray(pendingItems)||pendingItems.length>10||pendingItems.some(item=>typeof item!=='string'||!item.trim()||item.length>200))throw Error('待办须为至多 10 条简短文本');
          task.planned=true;
          task.pending=pendingItems;
          result={ok:true,pending:task.pending};
        }else {
          const image=_canonName==='generate_image';
          const usesGpu=image||_canonName==='generate_3d';
          if(usesGpu){
            lockImage();
          }
          try{
            if(prefetched?.status==='rejected')throw prefetched.reason;
            result=prefetched?prefetched.value:await invoke(tc,stagedGuides,onImageReady);
          }finally{if(usesGpu)unlockImage();}
          if(result==null)throw Error('工具未返回结果');
          if(image&&toolOutcome(result)==='success'&&(!result.path||!result.markdown||!fs.statSync(result.path).size))throw Error('未找到有效的生图文件');
          if(_canonName==='get_tool_guide'&&JSON.stringify(compactToolResult(tc.function.name,result,canonicalToolName)).length>resultLimit){
            result={ok:false,error:'说明过长，未登记为已读，请一次只读取一项。'};
          }
        }
        const name=canonicalToolName(tc.function.name);
        const ok=toolOutcome(result)==='success';
        if(ok&&Array.isArray(result.files)){
          for(const file of result.files)if(file.path&&path.isAbsolute(file.path)&&!fs.existsSync(file.path))throw Error('工具产物未落盘：'+path.basename(file.path));
        }
        task.steps=[...task.steps,{tool:name,callId:tc.id,ok}].slice(-24);
        if(ok){
          const paths=[...((result?.files||[]).map(f=>f.path)),...(['edit_file','generate_image','render_svg','render_html'].includes(name)?[result?.path]:[])].filter(Boolean);
          task.files=[...new Set([...task.files,...paths])].slice(-100);
        }
        if(name==='run_shell'){
          const command=parseToolCommand(tc.function.arguments);
          if(typeof command==='string'&&/\b(test|pytest|unittest|vitest|jest|check)\b/i.test(command))task.tests=[...task.tests,{command:command.slice(0,400),exitCode:result?.exitCode??null}].slice(-20);
        }
        delete task.current;
        store.taskProgress(id,task);
        const _allFiles=[...(Array.isArray(result?.files)?result.files:[])];
        if(name==='edit_file'&&result?.ok!==false&&result?.path&&fs.statSync(result.path,{throwIfNoEntry:false})?.isFile()&&(result.created||result.reused||/\.(json|html?|svg|png|jpe?g|webp|gif|pdf|docx|pptx|xlsx|csv|wav|mp3|ogg|m4a|flac|mid|midi|glb|stl|3mf|obj|step)$/i.test(result.path))){
          const _bn=path.basename(result.path);
          if(!_allFiles.some(x=>x?.path===result.path))_allFiles.push({name:_bn,path:result.path,tag:`[tool-file:${encodeURIComponent(result.path)}|${_bn}]`});
        }
        if(ok&&_allFiles.length)for(const f of _allFiles)if(f?.tag){
          if(/\.(png|jpe?g|webp|gif)$/i.test(f.name||"")){
            const imgItem={ok:true,path:f.path,name:f.name,markdown:`![${f.name}](local-file://${encodeURIComponent(f.path)})`};
            const iIdx=producedImages.findIndex(x=>x.path===f.path);
            if(iIdx>=0)producedImages[iIdx]=imgItem;else producedImages.push(imgItem);
            continue;
          }
          if(/\.svg$/i.test(f.name||"")&&f.path&&fs.existsSync(f.path)){
            try{
              const rawSvg=fs.readFileSync(f.path,"utf8");
              if(/<svg[\s>]/i.test(rawSvg)){
                const repaired=auditAndRepairSvg(rawSvg);
                const finalSvg=repaired.svg||rawSvg;
                // Preview repairs must never change the original file.
                const svgItem={ok:true,title:f.name,path:f.path,fileTag:f.tag,svg:finalSvg,markdown:"```svg\n"+finalSvg+"\n```"};
                const sIdx=producedSvgs.findIndex(x=>x.path===f.path);
                if(sIdx>=0)producedSvgs[sIdx]=svgItem;else producedSvgs.push(svgItem);
                continue;
              }
            }catch{}
          }
          if(/\.html?$/i.test(f.name||"")&&f.path&&fs.existsSync(f.path)){
            try{
              const rawHtml=fs.readFileSync(f.path,"utf8").trim();
              if(/<!doctype\s+html|<html[\s>]|<(?:div|svg|canvas|body)[\s>]/i.test(rawHtml)){
                const htmlItem={ok:true,title:f.name,path:f.path,fileTag:f.tag,html:rawHtml,markdown:"```html-preview\n"+rawHtml+"\n```"};
                const hIdx=producedHtmls.findIndex(x=>x.path===f.path);
                if(hIdx>=0)producedHtmls[hIdx]=htmlItem;else producedHtmls.push(htmlItem);
                continue;
              }
            }catch{}
          }
          const idx=producedFiles.findIndex(x=>x.path===f.path);
          if(idx>=0)producedFiles[idx]=f;else producedFiles.push(f);
        }
        if(canonicalToolName(tc.function.name)==="generate_image"&&result?.ok&&result?.path&&result?.markdown)producedImages.push(result);
        if(result?.ok&&result?.markdown&&tc.function.name==="render_svg"){const idx=producedSvgs.findIndex(x=>x.title===result.title);if(idx>=0)producedSvgs[idx]=result;else producedSvgs.push(result);}
        if(result?.ok&&result?.markdown&&tc.function.name==="render_html"){const idx=producedHtmls.findIndex(x=>x.title===result.title);if(idx>=0)producedHtmls[idx]=result;else producedHtmls.push(result);}
      }catch(err){
        if(task.current&&!controller.signal.aborted){task.steps=[...task.steps,{tool:task.current,ok:false}].slice(-24);delete task.current;store.taskProgress(id,task);}
        result={error:err.message};
      }
      const stderrTail=result?.stderr?String(result.stderr).trim().split(/\r?\n/).filter(Boolean).pop()||'':'';
      const errText=result?.error||result?.error_summary||(result?.ok===false?stderrTail:'');
      if(errText&&toolOutcome(result)==='failed'){
        const sig=tc.function.name+':'+String(errText).replace(/\s*\(line \d+\)\s*$/i,'').replace(/\bSyntaxError:.*$/i,'SyntaxError').slice(0,120);
        sameErrorCount=(sig===lastErrorSig)?sameErrorCount+1:1;
        lastErrorSig=sig;
      }else if(!result?.denied){lastErrorSig='';sameErrorCount=0;}
      const canonicalName=canonicalToolName(tc.function.name);
      if(canonicalName==='web_search'&&result?.images?.length){
        for(const row of result.images)references.set(row.thumb,row);
        const rows=[...references.values()].slice(-4);
        store.webImages(answerId,rows);
        publish({sessionId:id,type:'web-images',answerId,rows});
      }
      const traceLine=formatToolTrace(tc.function.name,tc.function.arguments,result,canonicalToolName);
      finalReasoning=finalReasoning?(finalReasoning+"\n"+traceLine):traceLine;
      reasoning=finalReasoning;
      checkpoint();publish({sessionId:id,type:"delta",answerId,content,reasoning});
      let pendingVisionUrl='',pendingVisionKind='';
      if(result&&typeof result==='object'&&result._visionPreviewDataUrl){
        pendingVisionUrl=result._visionPreviewDataUrl;
        pendingVisionKind=result._visionKind||'svg_critique';
        const cleanRes={...result};delete cleanRes._visionPreviewDataUrl;delete cleanRes._visionKind;result=cleanRes;
      }
      status("读取工具结果…");
      const outcome=toolOutcome(result);
      const op=turn.record(canonicalName,tc.function.arguments,result);
      const compactResult=compactToolResult(tc.function.name,result,canonicalToolName);
      core.result(canonicalName,tc.function.arguments,compactResult);
      if(canonicalName==='generate_image'){
        // Reading the overview and then LoRA details can change every argument.
        // Track this chain once, outside the argument-keyed generic guide map.
        if(imageRetriesLeft>0){imageRetriesLeft--;pendingImageGuide--;}
        if(outcome==='guide')pendingImageGuide++;
        if(outcome==='success')turn.reset('image');
      }else turn.guide(canonicalName,tc.function.arguments,op,result,seenAtGeneration);
      if(providerId!=='local')pruneStaleToolMessages(loopMessages,canonicalToolName(tc.function.name),result);
      const toolStr=JSON.stringify(compactResult);
      if(canonicalName==='get_tool_guide'&&tc.id)guideCallIds.add(tc.id);
      const guideOverflow=toolStr.length>resultLimit&&(canonicalToolName(tc.function.name)==='get_tool_guide'||result?.need_lora_guide);
      if(!guideOverflow&&canonicalName==='get_tool_guide'&&outcome==='success'){
        for(const key of stagedGuides)readLoraGuides.add(key);
        registry.acceptGuides(readLoraGuides);
      }
      loopMessages.push({role:"tool",tool_call_id:tc.id,content:guideOverflow?JSON.stringify({ok:false,truncated:true,need_tool_guide:true,error:'说明超出本轮长度上限，未登记为已读。请一次只读取一个相关技能或 LoRA；仍过长时用 read_file 分页读取对应说明。',preview:toolStr.slice(0,Math.floor(resultLimit/2))}):toolStr.length>resultLimit?JSON.stringify({ok:outcome==='success',truncated:true,preview:toolStr.slice(0,resultLimit-200)}):toolStr});
      if(pendingVisionUrl&&pendingVisionKind==='session_image'&&!isFinalRound){
        await runtime.prepareStemTurn?.(true,controller.signal);
        loopMessages.push({role:"user",content:[{type:"text",text:"这是刚才调取的图片，请继续。"}, {type:"image_url",image_url:{url:pendingVisionUrl}}]});
      }else if(pendingVisionUrl&&pendingVisionKind==='attachment_image'&&!isFinalRound){
        publish({sessionId:id,type:"tool-status",label:`正在用视觉模型查看文档插图 #${result?.image_index||1}…`});
        loopMessages.push({role:"user",content:[{type:"text",text:`这是你刚调取的文档《${result?.name||'附件'}》内嵌插图 #${result?.image_index||1}（共 ${result?.total_images||'?'} 张）。请仔细观察图中的坐标轴、曲线走势、数值与图例，并结合正文继续完成分析。`},{type:"image_url",image_url:{url:pendingVisionUrl}}]});
      }else if(pendingVisionUrl&&['desktop_screenshot','browser_screenshot'].includes(pendingVisionKind)&&!isFinalRound){
        publish({sessionId:id,type:"tool-status",label:"正在查看截图…"});
        loopMessages.push({role:"user",content:[{type:"text",text:`当前画面（${result?.width||'?'}×${result?.height||'?'}）。请根据画面位置与文字继续下一步操作。`},{type:"image_url",image_url:{url:pendingVisionUrl}}]});
      }
    }

    if(sameErrorCount>=3&&failedTools.size){
      paused=true;
      finalContent=(roundContents.join("\n\n")?roundContents.join("\n\n")+"\n\n":"")+`> ⚠️ 检测到工具连续 3 次报相同错误（\`${lastErrorSig}\`），已自动熔断暂停，避免无效空转。你可以查看报错后补充指示继续。`;
      return true;
    }
  });
  if(!finalContent.trim()){
    paused=calledTools.size>0;
    if(roundContents.length){
      finalContent=roundContents.join("\n\n")+"\n\n> ⚠️ 本次执行已暂停，进度已保存。";
    }else if(calledTools.size>0){
      finalContent="> ⚠️ 工具已有返回，但模型未返回正文；操作是否成功请查看工具结果。请重新发送或切换模型重试。";
    }
  }
  for(const f of producedFiles){
    if(!finalContent.includes(f.tag))finalContent+=`\n\n${f.tag}`;
  }
  for(const img of producedImages){
    if(!finalContent.includes(img.markdown))finalContent+=`\n\n${img.markdown}`;
  }
  for(const svgItem of producedSvgs){
    const hasFullSvg=finalContent.includes(svgItem.svg||svgItem.markdown);
    if(!hasFullSvg)finalContent+=`\n\n${svgItem.markdown}`;
    if(svgItem.fileTag&&!finalContent.includes(svgItem.fileTag))finalContent+=`\n\n${svgItem.fileTag}`;
  }
  for(const htmlItem of producedHtmls){
    if(!finalContent.includes(htmlItem.html||htmlItem.markdown))finalContent+=`\n\n${htmlItem.markdown}`;
    if(htmlItem.fileTag&&!finalContent.includes(htmlItem.fileTag))finalContent+=`\n\n${htmlItem.fileTag}`;
  }
  if(isToolEnabled(effectiveTools,'render_svg')&&finalContent){
    finalContent=finalContent.replace(/```svg\s+([a-zA-Z_:][\s\S]*?>)/gi,'```svg\n<svg $1');
    if(!producedSvgs.length&&/<svg[\s>][\s\S]*?<\/svg>/i.test(finalContent)){
      const htmlStash=[];
      const masked=finalContent.replace(/```html\s*\n[\s\S]*?```/gi,block=>{const tok=`__HTML_FENCE_${htmlStash.length}__`;htmlStash.push(block);return tok;});
      if(/<svg[\s>][\s\S]*?<\/svg>/i.test(masked)){
        const savedSvgTags=[];
        let updated=masked.replace(/<svg[\s>][\s\S]*?<\/svg>/gi,(rawSvg)=>{
          try{
            const repaired=auditAndRepairSvg(rawSvg);
            const finalSvg=repaired.svg||rawSvg;
            const saved=renderSvg({title:'矢量图',svg:finalSvg},{root,sessionId:id});
            if(saved?.fileTag)savedSvgTags.push(saved.fileTag);
            return saved?.svg||finalSvg;
          }catch{return rawSvg;}
        });
        for(let hi=0;hi<htmlStash.length;hi++)updated=updated.replace(`__HTML_FENCE_${hi}__`,()=>htmlStash[hi]);
        finalContent=updated;
        for(const tag of savedSvgTags){
          if(!finalContent.includes(tag))finalContent+=`\n\n${tag}`;
        }
      }
    }
    if(!producedHtmls.length&&/```html\s*\n[\s\S]*?(?:<!doctype\s+html|<html[\s>]|<style[\s>]|<script[\s>]|<canvas[\s>])[\s\S]*?```/i.test(finalContent)){
      finalContent=finalContent.replace(/```html\s*\n([\s\S]*?)```/gi,(fullMatch,body)=>{
        const src=(body||'').trim();
        if(!/<!doctype\s+html|<html[\s>]|<style[\s>]|<script[\s>]|<canvas[\s>]/i.test(src))return fullMatch;
        try{
          const tm=src.match(/<title[^>]*>([^<]{1,40})<\/title>/i);
          const saved=renderHtml({title:tm?tm[1].trim():'交互预览',html:src},{root,sessionId:id});
          if(saved?.fileTag&&!finalContent.includes(saved.fileTag))return `${fullMatch}\n\n${saved.fileTag}`;
        }catch{}
        return fullMatch;
      });
    }
  }
  content=require('./markdown-renderer.js').normalizeLocalCards(finalContent,fp=>{
    try{return fs.statSync(fp).isFile();}catch{return false;}
  }).trimEnd();
  reasoning=finalReasoning;
  if(failedTools.size)failure=[...new Set([...failedTools].map(([key,error])=>key.split('\n')[0]+'：'+error))].join('\n');
  else if(pendingToolGuides.size||pendingImageGuide)failure=config.language==='en'?'Tool pending':'工具尚未执行';
  return {answerId,content,reasoning,failure,paused};
};
