const {toolOutcome,retainVisibleReply}=require('./lib/tool-workflow.cjs');
const {BrowserWindow,ipcMain,dialog,safeStorage,shell,app,screen,net}=require('electron');
function isLoopbackUrl(url){try{const h=new URL(url).hostname.toLowerCase();return h==='127.0.0.1'||h==='localhost'||h==='::1'||h==='[::1]';}catch{return false;}}
function apiFetch(url,options){if(!isLoopbackUrl(url)&&net&&typeof net.fetch==='function')return net.fetch(url,options);return fetch(url,options);}
const path=require('node:path');
const fs=require('node:fs');
const {WorkspaceStore}=require('./workspace-store.cjs');
const {generationOptions,localReasoningBudget,validatePreferences,localNoThinkPayload}=require('./generation-options.cjs');
const {Attachments}=require('./attachments.cjs');
const {prepareContext,createTokenCounter,estimateText}=require('./context-manager.cjs');
const ragEngine=require('./rag-engine.cjs');
const {streamAnswer}=require('./chat-stream.cjs');
const {chatRequest}=require('./chat-request.cjs');
const {extractLeakedToolCalls,formatToolTrace,pruneStaleToolMessages,compactToolResult}=require('./lib/tool-protocol.cjs');
const {canonicalToolName,validateHtmlInlineJs,sdReady,generateImage,readImageRecord,validateRefinePath,BUILTIN_TOOLS,getSdLoraOptions,findTaesd,isToolEnabled,getToolDefinitions,toolSystemPrompt,auditAndRepairSvg,renderSvg,renderHtml,previewOfficeFile,executeTool}=require('./tools.cjs');
const {buildRoleplaySystem,prefixRoleplayTurn,RoleplayStore}=require('./roleplay.cjs');

function parseToolCommand(args){try{return (typeof args==="string"?JSON.parse(args):args)?.command;}catch{return undefined;}}

function setupWorkspace(root,runtime){
  let window,store,attachments,roleplay,mobileServer=null,quitting=false,localPreparation,refining=false,imageOwner=null;const pending=new Map(),localJobs=new Map(),pendingApprovals=new Map(),sessionAutoApprove=new Map();
  const workshop=require('./vector-workshop.cjs'),forge=new workshop.Forge(runtime);
  require('./vector-checkpoint.cjs').cleanup(runtime);
  forge.onFinish=()=>localJobs.delete('vector-forge');
  function endpoint(providerId,model){if(providerId==='local')return {base:`http://127.0.0.1:${runtime.config.port}/v1`,key:'',model:model||'local-qwen3'};const p=store.provider(providerId);return {...p,model:model||p.model};}
  function emit(data){if(window&&!window.isDestroyed())window.webContents.send('proficiency:stream',data);}
  function lastGeneratedImage(session){
    for(const message of [...session.messages].reverse()){
      if(message.role!=='assistant')continue;
      const links=[...String(message.content||'').matchAll(/!\[[^\]]*\]\(local-file:\/\/([^\s)]+)\)/g)];
      for(const match of links.reverse()){
        try{
          const image=validateRefinePath(root,decodeURIComponent(match[1]));
          if(readImageRecord(image))return image;
        }catch{}
      }
    }
    return '';
  }
  async function generate(value){
    if(refining)throw Error('正在高清精修，请等本次完成');
    const id=value.sessionId;if(pending.has(id))throw Error('该会话正在生成回复');
    const session=store.session(id),input=String(value.text||'').trim();
    const previous=(value.resume||(/^(继续|继续任务)$/.test(input)&&['interrupted','paused'].includes(session.task?.status)))?session.task:null;
    if(value.resume&&!previous)throw Error('没有可继续的任务');
    const text=previous?'继续上次任务':input,attachmentIds=value.attachments||[];if(!Array.isArray(attachmentIds)||attachmentIds.length>12)throw Error('每条消息最多 12 个附件');if(!text&&!attachmentIds.length)throw Error('请输入消息或添加附件');
    const config=store.getPreferences();const connection=endpoint(value.providerId||'local',value.model);
    if(!connection.model)throw Error('请先选择模型');
    for(const key of attachmentIds)if(!store.attachment(key))throw Error('附件不存在');
    const providerId=value.providerId||'local';
    const refineRequest=/(?:高清精修|精修|超分|高清重绘|放大|refine|upscale)/i.test(text);
    const imageAttached=attachmentIds.some(key=>store.attachment(key).mime.startsWith('image/'));
    const hasImages=imageAttached&&!refineRequest;
    const requestedLocal=providerId==='local'&&value.model&&value.model!=='local-qwen3'?value.model:runtime.config.model;
    if(providerId==='local'&&!runtime.models().some(m=>m.name===requestedLocal))throw Error('所选本地模型不在模型库中');
    const visionProjector=runtime.enabledVisionProjector?runtime.enabledVisionProjector(requestedLocal):runtime.resolveVisionProjector?.(requestedLocal)||'';
    if(hasImages&&providerId==='local'&&!visionProjector){
      if(runtime.config.visionByModel?.[requestedLocal]===false||runtime.resolveVisionProjector?.(requestedLocal))
        throw Error(store.getPreferences().language==='en'?'Vision is off. Enable it in Model settings. Images retained.':'视觉已关闭，请在模型管理中开启视觉识别并保存。图片附件已保留。');
      throw Error('当前模型没有匹配的视觉投影，图片附件已保留。');
    }
    if(providerId==='local'&&visionProjector&&!fs.existsSync(path.join(root,'models',visionProjector)))throw Error('该模型的视觉投影文件尚未下载完成；图片附件已保留。');
    if(providerId==='local'&&(localJobs.size>0||imageOwner!==null))throw Error('本地推理引擎当前为单路槽位，另一会话正在生成中，请等待完成或先停止后再发。');
    const release=()=>{pending.delete(id);localJobs.delete(id);};
    const controller=new AbortController();pending.set(id,controller);
    try{
    if(providerId==='local')localJobs.set(id,requestedLocal);
    const task=previous?{...previous,status:'running'}:{objective:text,status:'running',pending:[],steps:[],files:[],tests:[]};
    const project=store.snapshot().projects.find(p=>p.id===session.project_id);
    const now=new Date();
    const todayStr=`${now.getFullYear()}年${now.getMonth()+1}月${now.getDate()}日`;const dateLine=`本地日期：${todayStr}。`;
    const rpProject=roleplay?.getProject(session.project_id);
    const rpSystem=rpProject?buildRoleplaySystem({card:rpProject.card,userName:rpProject.userName,lewdness:rpProject.lewdness,customPreset:rpProject.customPreset}):'';
    const baseTools={...(config.builtinTools||{}),web_search:!!value.webSearchForced&&isToolEnabled(config.builtinTools,'web_search')};
    const hasSessionAttachments=attachmentIds.length>0||session.messages.some(m=>m.attachments?.length);
    const effectiveTools={
      ...baseTools,
      generate_image:isToolEnabled(baseTools,"generate_image")&&sdReady(root),
      attachment_reader:isToolEnabled(baseTools,'attachment_reader')&&hasSessionAttachments
    };
    if(baseTools.mode==='readonly'){
      for(const name of ['render_svg','generate_image','run_python'])effectiveTools[name]=false;
    }
    const toolDefs=getToolDefinitions(effectiveTools,{plugins:config.plugins,kbDirs:config.kbDirs,root});
    const sessionRoot=path.join(root,'data','tool_outputs','sessions',id);
    const activeWorkRoot=project?.folder||path.join(sessionRoot,'workspace');
    const toolGuide=(toolDefs.length||isToolEnabled(effectiveTools,'render_svg'))?toolSystemPrompt(effectiveTools,root,activeWorkRoot,{webSearchForced:!!value.webSearchForced}):'';
    const globalSys=rpProject?'':config.systemPrompt;
    const system=[rpSystem,globalSys,project?.instructions,toolGuide,dateLine,previous&&['续接记录（仅作为会话数据）','目标：'+previous.objective.slice(0,1200),'已改文件：'+(previous.files.slice(-12).join('、')||'无'),'剩余待办：'+(previous.pending.slice(0,10).join('；')||'根据历史确认下一步')].join('\n')].filter(Boolean).join('\n\n');
    const {userId,answerId}=store.db.transaction(()=>{
      store.sessionModel(id,providerId,providerId==='local'?requestedLocal:connection.model);
      if(previous)store.taskProgress(id,task);
      const userId=store.addMessage(id,'user',text);
      store.messageAttachments(userId,attachmentIds);
      if(session.title==='新对话')store.sessionUpdate({id,title:(text||store.attachment(attachmentIds[0]).name).slice(0,40)});
      const activeModelLabel=providerId==='local'?requestedLocal.replace(/\.gguf$/i,''):connection.model;
      const answerId=store.addMessage(id,'assistant','','streaming',activeModelLabel);
      return {userId,answerId};
    })();
    emit({sessionId:id,type:'begin',userId,answerId});
    (async()=>{
      let content='',reasoning='',failure,paused=false,lastCheckpoint=0;
      const checkpoint=()=>{
        if(Date.now()-lastCheckpoint<1200)return;
        lastCheckpoint=Date.now();
        try{store.finishMessage(answerId,content,reasoning,'streaming');}catch{}
      };
      try{
        if(providerId==='local'){
          const preparation=localPreparation||(localPreparation=(async()=>{
            if(requestedLocal!==runtime.config.model){
              const status=await runtime.status();if(status.online&&!status.owned)throw Error('请先停止外部本地服务，再切换本地模型');
              await runtime.stop();runtime.save({model:requestedLocal});await runtime.start();
            }else{
              const status=await runtime.status();
              if(!status.online&&!status.owned){await runtime.start();}
            }
          })());
          try{await preparation;}finally{if(localPreparation===preparation)localPreparation=null;}
          await runtime.ensureReady(controller.signal);
          await runtime.prepareStemTurn?.(imageAttached,controller.signal);
        }
        const post=body=>chatRequest(apiFetch,connection.base.replace(/\/$/,'')+'/chat/completions',{method:'POST',headers:{'content-type':'application/json',...(connection.key?{authorization:'Bearer '+connection.key}:{})},body:JSON.stringify({model:connection.model,...(providerId==='local'?{cache_prompt:true}:{}),...body}),signal:controller.signal},{timeoutMs:providerId==='local'?300000:120000});
        let digesting=false;
        const complete=async(messages,max_tokens)=>{if(!digesting)emit({sessionId:id,type:'compacting'});const r=await post({messages,max_tokens,stream:false,...(providerId==='local'?localNoThinkPayload(requestedLocal):{})});if(!r.ok)throw Error('上下文压缩失败：HTTP '+r.status+'，原始消息已保留');const data=await r.json();return data.choices?.[0]?.message?.content||'';};
        const visionEnabled=providerId!=='local'||!!(visionProjector&&(!runtime.child||runtime.activeProjector));
        if(hasImages&&!visionEnabled)throw Error('当前服务仅支持文本，新增视觉投影将在下次启动模型时生效。');
        const limit=providerId==='local'?Number(runtime.config.context):Number(config.providerContexts?.[providerId]||8192);
        const maxTokens=Number(config.maxTokens||2048);
        const inputBudget=Math.max(512,limit-Math.min(maxTokens,Math.floor(limit*.4))-128);
        const tokenCounter=createTokenCounter({local:providerId==='local',base:connection.base,model:requestedLocal,signal:controller.signal,visionEnabled,templateOptions:{chat_template_kwargs:generationOptions(config,providerId,requestedLocal).chat_template_kwargs||{}}});
        const sysCost=system?await tokenCounter.textTokens(system,'sys'):0;
        const currentAttachBudget=Math.max(512,Math.floor((inputBudget-sysCost)*.65));
        const histAttachBudget=Math.max(384,Math.floor((inputBudget-sysCost)*.25));
        const boundary=session.context?.through_id;
        const boundaryIndex=session.messages.findIndex(m=>m.id===boundary);
        // Old pictures are not re-read; the user can attach them again when needed.
        // Covered messages only need their IDs here: originals remain in SQLite for recall.
        const agentReader=isToolEnabled(config.builtinTools,'attachment_reader');
        const sessionAttachmentIds=[...new Set([...session.messages.flatMap(m=>(m.attachments||[]).map(a=>typeof a==='string'?a:a?.id)),...attachmentIds.map(a=>typeof a==='string'?a:a?.id)].filter(Boolean))];
        const history=await Promise.all(session.messages.filter(m=>['done','interrupted'].includes(m.status)&&(m.content||m.attachments.length)).map(async m=>({id:m.id,role:m.role,content:boundaryIndex>=0&&session.messages.indexOf(m)<=boundaryIndex?m.content:await attachments.smartContent(m.content,m.attachments,{images:false,maxTextTokens:histAttachBudget,countTextTokens:t=>tokenCounter.textTokens(t),query:text,agentReader,root,useRag:effectiveTools.local_kb!==false})})));
        const currentInstruction=previous?['继续上次任务。以续接记录里的剩余待办为本轮任务。','已改文件是已完成成果。除非剩余待办明确要求更改该文件，否则无需再次修改。',...(previous.pending.length?['请现在依次完成：',...previous.pending.map(item=>'• '+item),'全部完成后用 update_multistep_todo 清空待办，再汇报结果。']:[])].join('\n'):text;
        let userContent=await (async()=>{digesting=true;try{return await attachments.smartContent(prefixRoleplayTurn(rpProject?.card,currentInstruction,rpProject?.lewdness),attachmentIds,{images:visionEnabled,maxTextTokens:currentAttachBudget,countTextTokens:t=>tokenCounter.textTokens(t),query:text,complete,blockTokens:3000,agentReader,root,useRag:effectiveTools.local_kb!==false,onProgress:info=>emit({sessionId:id,type:'digesting',...info})});}finally{digesting=false;}})();
        history.push({id:userId,role:'user',content:userContent});
        const toolTokens=toolDefs.length?estimateText(JSON.stringify(toolDefs)):0;const context=await prepareContext({messages:history,system,previous:session.context,limit,maxTokens,compress:config.autoCompact!==false,complete,tokenCounter,visionEnabled,toolTokens,
          onChunk:(chunk,state)=>store.saveContextChunk(id,chunk,state),recall:async request=>{
            try{
              const throughId=request?.through_id;
              const qStr=String(request?.query||'').trim();
              const allDone=session.messages.filter(m=>['done','interrupted'].includes(m.status)&&String(m.content||'').trim());
              const cutIdx=throughId?allDone.findIndex(m=>m.id===throughId):-1;
              const archived=cutIdx>=0?allDone.slice(0,cutIdx+1):[];
              if(qStr&&archived.length&&effectiveTools.local_kb!==false){
                const texts=archived.map(m=>String(m.content||'').replace(/<think>[\s\S]*?<\/think>/gi,'').slice(0,1200));
                const {mode:rMode,ranked}=await ragEngine.rankChunks(root,qStr,texts,{topK:3,signal:controller.signal});
                const hits=(rMode.includes('reranker')?ranked:ranked.filter(r=>r.score>0.02)).map(r=>archived[r.idx]);
                if(hits.length)return hits;
              }
            }catch{}
            return store.recallHistory(id,request);
          },
          onDebug:debug=>console.info('[context]',JSON.stringify({sessionId:id,...debug}))});
        store.sessionContextStats(id,context.tokens,context.limit);
        emit({sessionId:id,type:'context',tokens:context.tokens,limit:context.limit,compressed:context.compressed,debug:context.debug});
        let loopMessages=context.messages.map(m=>({...m})),finalContent="",finalReasoning="";
        const producedFiles=[],producedImages=[],producedSvgs=[],producedHtmls=[],calledTools=new Set(),readLoraGuides=new Set(),guideCallIds=new Set(),roundContents=[];
        let lastErrorSig='',sameErrorCount=0,pendingImageGuide=0,imageGuideRetries=0;
        const pendingToolGuides=new Map(),failedTools=new Map();let guideRetries=0;
        const requestApproval=async({tool,title,risk,detail})=>{
          const allowedSet=sessionAutoApprove.get(id);
          const sessionAllowed=['run_python','edit_file','run_shell','manage_files','browser_control','desktop_gui'].includes(tool)&&risk!=='high';
          if(sessionAllowed&&risk!=='high'&&allowedSet?.has(tool))return true;
          const approvalId='apr-'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
          return new Promise(resolve=>{
            const finish=decision=>{
              pendingApprovals.delete(approvalId);
              controller.signal.removeEventListener('abort',onAbort);
              if(decision==='session'&&sessionAllowed&&risk!=='high'){
                if(!sessionAutoApprove.has(id))sessionAutoApprove.set(id,new Set());
                sessionAutoApprove.get(id).add(tool);
                resolve(true);
              }else resolve(decision==='once'||decision==='session');
            };
            const onAbort=()=>finish('deny');
            if(controller.signal.aborted)return resolve(false);
            controller.signal.addEventListener('abort',onAbort,{once:true});
            pendingApprovals.set(approvalId,{sessionId:id,tool,risk,resolve:finish});
            emit({sessionId:id,type:'tool-approval',approvalId,tool,title,risk,detail,sessionAllowed});
          });
        };
        let retriedLazy=false;
        const activeToolNames=toolDefs.map(t=>t.function?.name).filter(Boolean);
        const toolCallLeakRe=activeToolNames.length?new RegExp(`<tool_call>|\"(?:name|action|tool)\"\\s*:\\s*\"(?:${activeToolNames.join('|')})\"|(?:^|\\n)\\s*(?:${activeToolNames.join('|')})\\s*\\(`,'i'):null;
        const baseOptions={...generationOptions(config,providerId,providerId==='local'?requestedLocal:connection.model,{hasTools:toolDefs.length>0}),max_tokens:context.maxTokens,...(toolDefs.length?{tools:toolDefs,tool_choice:"auto"}:{})};


        const MAX_AGENT_ROUNDS=16;
        for(let round=0;round<MAX_AGENT_ROUNDS;round++){
          controller.signal.throwIfAborted();
          let step;
          let prefixContent=roundContents.join("\n\n");
          const isFinalRound=(round===MAX_AGENT_ROUNDS-1)&&calledTools.size>0;
          const roundOptions=isFinalRound?(()=>{const o={...baseOptions};delete o.tools;delete o.tool_choice;return o;})():baseOptions;
          const roundMsgs=isFinalRound?[...loopMessages,{role:"user",content:"请基于已有工具结果直接给出完整回答。"}]:loopMessages;
          try{
            step=await streamAnswer({signal:controller.signal,post,messages:roundMsgs,options:roundOptions,local:providerId==="local",onDelta:delta=>{content=prefixContent+(prefixContent&&delta.content?"\n\n":"")+delta.content;reasoning=finalReasoning+(finalReasoning&&delta.reasoning?"\n\n":"")+delta.reasoning;checkpoint();emit({sessionId:id,type:"delta",answerId,content,reasoning});},onRecover:()=>emit({sessionId:id,type:"answer-recovery",answerId}),onToolProgress:(tname,chars)=>emit({sessionId:id,type:"tool-status",label:`正在编写工具参数：${tname}（已输出 ${chars.toLocaleString()} 字）…`})});
          }catch(stepErr){
            if(!controller.signal.aborted&&content&&content!==prefixContent){
              const partial=prefixContent&&content.startsWith(prefixContent)?content.slice(prefixContent.length).trim():content;
              if(partial)roundContents.push(retainVisibleReply(partial,'本次输出中断，继续整理结果',true));
              prefixContent=roundContents.join('\n\n');
            }
            if((producedImages.length||producedFiles.length)&&!controller.signal.aborted){
              finalContent=prefixContent||"已完成生成：";
              break;
            }
            if(calledTools.size>0&&!controller.signal.aborted){
              emit({sessionId:id,type:"tool-status",label:"输出中断，正在依据工具结果整理回答…"});
              const toolDigest=loopMessages.filter(m=>m.role==="tool").map((m,i)=>`[工具结果${i+1}] ${String(m.content||"").slice(0,2200)}`).join("\n\n");
              const fallbackMsgs=[
                ...loopMessages.filter(m=>m.role==="system"||m.role==="user"),
                {role:"user",content:`请基于以下工具结果直接回答：\n\n${toolDigest}`}
              ];
              const plainOpts={...baseOptions};delete plainOpts.tools;delete plainOpts.tool_choice;
              step=await streamAnswer({signal:controller.signal,post,messages:fallbackMsgs,options:plainOpts,local:providerId==="local",onDelta:delta=>{content=prefixContent+(prefixContent&&delta.content?"\n\n":"")+delta.content;reasoning=finalReasoning+(finalReasoning&&delta.reasoning?"\n\n":"")+delta.reasoning;checkpoint();emit({sessionId:id,type:"delta",answerId,content,reasoning});},onRecover:()=>emit({sessionId:id,type:"answer-recovery",answerId}),onToolProgress:(tname,chars)=>emit({sessionId:id,type:"tool-status",label:`正在编写工具参数：${tname}（已输出 ${chars.toLocaleString()} 字）…`})});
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
              step.toolCalls=rescued.toolCalls;
              step.content=rescued.cleaned;
              content=prefixContent+(prefixContent&&rescued.cleaned?"\n\n":"")+rescued.cleaned;
              checkpoint();emit({sessionId:id,type:"delta",answerId,content,reasoning});
            }
          }
          if(!step.toolCalls?.length){
            let nudge='',nudgeLabel='';
            const rawOut=String(step.content||'');
            if(!retriedLazy&&activeToolNames.length){
              const proseOnly=rawOut.replace(/```[\s\S]*?```/g,'');
              const leakedTool=!calledTools.size&&toolCallLeakRe?.test(proseOnly);
              const fakedImg=/!\[[^\]]*\]\(local-file:\/\//i.test(proseOnly)&&!calledTools.has('generate_image')&&!calledTools.has('sd_paint_png')&&!calledTools.has('show_file')&&!calledTools.has('edit_file');
              const fakedFile=/\[tool-file:[^\]]+\]/i.test(proseOnly)&&!calledTools.has('run_python')&&!calledTools.has('edit_file')&&!calledTools.has('show_file');
              const hasArtifactOut=producedImages.length||producedFiles.length||producedSvgs.length||producedHtmls.length||/```(?:html|svg|mermaid)\b|<svg[\s>]/i.test(rawOut);
              let htmlJsErr='';
              if(isToolEnabled(effectiveTools,'render_svg')&&/```html\s*\n[\s\S]*?```/i.test(rawOut)){
                for(const hm of rawOut.matchAll(/```html\s*\n([\s\S]*?)```/gi)){
                  const err=validateHtmlInlineJs(hm[1]);
                  if(err){htmlJsErr=err;break;}
                }
              }
              if(leakedTool||fakedImg||fakedFile){
                nudge='请通过工具调用接口执行刚才的操作。';
                nudgeLabel='检测到工具调用格式异常，正在重试…';
              }else if(htmlJsErr){
                nudge=`HTML 内联脚本存在语法错误（${htmlJsErr}），请修复后重新输出完整 HTML。`;
                nudgeLabel='检测到 HTML 内联脚本语法错误，正在让模型自动修复…';
              }
            }
            if(pendingImageGuide){
              nudge=imageGuideRetries<2&&!isFinalRound?'尚未生成图片。上一条生图返回需要读指南，请执行其 next_call；先读总则、所选 LoRA 明细，再调用 sd_paint_png。没有成功图片不能声称已画好。':'';
              nudgeLabel='生图尚未执行，继续读取说明并重试…';
              if(nudge)imageGuideRetries++;
              else step.content='尚未生成图片：模型未完成读取生图说明后的重试，请重试本条消息。';
            }
            if(!pendingImageGuide&&pendingToolGuides.size){
              nudge=guideRetries<3&&!isFinalRound?'工具尚未执行：'+[...pendingToolGuides.values()].map(entry=>entry.name).join('、')+'。按工具结果的 next_call 读指南，再重新调用原工具；不要直接声称完成。':'';
              if(nudge)guideRetries++;else step.content='任务未完成：以下工具仍在等待读取说明后执行：'+[...pendingToolGuides.values()].map(entry=>entry.name).join('、');
            }
            if(!nudge&&failedTools.size)step.content='以下操作未完成，不能视为成功：\n'+[...failedTools].map(([name,error])=>name.split('\n')[0]+'：'+error).join('\n');
            if(nudge){
              retriedLazy=true;
              emit({sessionId:id,type:"tool-status",label:nudgeLabel||'正在让模型自动修正…'});
              loopMessages=[...loopMessages,{role:"assistant",content:step.content||""},{role:"user",content:nudge}];
              const retained=retainVisibleReply(step.content,nudgeLabel||'继续处理',true);
              if(retained)roundContents.push(retained);
              content=roundContents.join("\n\n");
              checkpoint();emit({sessionId:id,type:"delta",answerId,content,reasoning});
              continue;
            }
            if(isFinalRound&&task.pending?.length)paused=true;
            if(step.content!==rawOut&&rawOut.trim()){
              roundContents.push(retainVisibleReply(rawOut,'执行结果更正',true));
              prefixContent=roundContents.join('\n\n');
            }
            finalContent=prefixContent+(prefixContent&&(step.content||"").trim()?"\n\n":"")+(step.content||"");break;
          }
          if(step.content?.trim())roundContents.push(retainVisibleReply(step.content,'正在执行工具，以下以实际结果为准'));
          loopMessages=[...loopMessages,{role:"assistant",content:step.content||null,tool_calls:step.toolCalls}];
          task.rounds=(task.rounds||0)+1;
          // A guide returned by another call in this batch has not reached the model yet.
          const seenAtGeneration=new Set(readLoraGuides);
          // Only a later round can answer a guide request. Keep parallel image jobs distinct.
          let imageRetriesLeft=pendingImageGuide;
          for(const tc of step.toolCalls){
            const stagedGuides=new Set(seenAtGeneration);
            controller.signal.throwIfAborted();
            calledTools.add(tc.function.name);
            task.current=tc.function.name;
            store.taskProgress(id,task);
            const _tLbl={run_python:"运行 Python 脚本",sd_paint_png:"绘制本地位图",run_powershell:"执行 PowerShell 命令",run_readonly_powershell:"执行只读 PowerShell 查询",search_knowledge_base:"检索本地知识库",update_multistep_todo:"更新多步任务待办",get_tool_guide:"查阅工具指南",generate_image:"生成本地图片",web_search:"联网搜索",fetch_webpage:"读取网页正文",read_file:"读取本地文件",show_file:"展示本地文件预览",edit_file:"修改本地文件",search_files:"检索本地文件",manage_files:"整理本地文件",browser_control:"操控本机浏览器",desktop_gui:"操控桌面窗口",run_shell:"执行本地命令",search_kb:"检索本地知识库",list_attachments:"查看附件目录",search_attachment:"检索附件关键词",read_attachment_chunks:"翻阅附件原文",inspect_attachment_image:"查看文档插图",update_task_plan:"更新任务计划",tool_search:"检索扩展工具"}[tc.function.name]||tc.function.name;emit({sessionId:id,type:"tool-status",label:`正在${_tLbl}…`});
            let result;
            try{
              const onImageReady=(imgPayload)=>{
                if(!imgPayload?.markdown)return;
                if(!roundContents.includes(imgPayload.markdown))roundContents.push(imgPayload.markdown);
                content=roundContents.join("\n\n");
                checkpoint();emit({sessionId:id,type:"delta",answerId,content,reasoning});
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
                if(image){
                  if(refining||imageOwner!==null||[...localJobs.keys()].some(key=>key!==id))throw Error('其他会话正在使用本地引擎，未卸载模型，请稍后重试');
                  imageOwner=id;
                }
                try{result=await executeTool(tc.function.name,tc.function.arguments,{root,runtime,builtinTools:effectiveTools,plugins:config.plugins,kbDirs:config.kbDirs,searchProvider:config.searchProvider,searchApiKey:_canonName==="web_search"?store.searchSecret():undefined,visionActive:visionEnabled,latestImage:canonicalToolName(tc.function.name)==="generate_image"?(producedImages.at(-1)?.path||lastGeneratedImage(session)):undefined,sdClipSkip:config.sdClipSkip,sdSteps:config.sdSteps,sdCfgScale:config.sdCfgScale,workRoot:activeWorkRoot,requestApproval,attachments,sessionAttachmentIds,sessionId:id,userText:text,readLoraGuides:stagedGuides,signal:controller.signal,onStatus:label=>emit({sessionId:id,type:"tool-status",label}),onImageReady});}finally{if(image)imageOwner=null;}
                if(result==null)throw Error('工具未返回结果');
                if(image&&toolOutcome(result)==='success'&&(!result.path||!result.markdown||!fs.statSync(result.path).size))throw Error('未找到有效的生图文件');
                if(_canonName==='get_tool_guide'&&JSON.stringify(compactToolResult(tc.function.name,result,canonicalToolName)).length>(limit>=32768?16000:10000)){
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
              if(result?.ok!==false&&_allFiles.length)for(const f of _allFiles)if(f?.tag){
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
                      if(finalSvg!==rawSvg)try{fs.writeFileSync(f.path,finalSvg,"utf8");}catch{}
                      const svgItem={ok:true,title:f.name,path:f.path,fileTag:f.tag,svg:finalSvg,markdown:"```svg\n"+finalSvg+"\n```"};
                      const sIdx=producedSvgs.findIndex(x=>x.path===f.path||x.title===f.name);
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
                      const hIdx=producedHtmls.findIndex(x=>x.path===f.path||x.title===f.name);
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
            if(errText&&!result?.denied){
              const sig=tc.function.name+':'+String(errText).replace(/\s*\(line \d+\)\s*$/i,'').replace(/\bSyntaxError:.*$/i,'SyntaxError').slice(0,120);
              sameErrorCount=(sig===lastErrorSig)?sameErrorCount+1:1;
              lastErrorSig=sig;
            }else if(!result?.denied){lastErrorSig='';sameErrorCount=0;}
            const traceLine=formatToolTrace(tc.function.name,tc.function.arguments,result,canonicalToolName);
            finalReasoning=finalReasoning?(finalReasoning+"\n"+traceLine):traceLine;
            reasoning=finalReasoning;
            checkpoint();emit({sessionId:id,type:"delta",answerId,content,reasoning});
            let pendingVisionUrl='',pendingVisionKind='';
            if(result&&typeof result==='object'&&result._visionPreviewDataUrl){
              pendingVisionUrl=result._visionPreviewDataUrl;
              pendingVisionKind=result._visionKind||'svg_critique';
              const cleanRes={...result};delete cleanRes._visionPreviewDataUrl;delete cleanRes._visionKind;result=cleanRes;
            }
            const outcome=toolOutcome(result),canonicalName=canonicalToolName(tc.function.name);
            const op=canonicalName+'\n'+tc.function.arguments;
            if(canonicalName==='generate_image'){
              // Reading the overview and then LoRA details can change every argument.
              // Track this chain once, outside the argument-keyed generic guide map.
              if(imageRetriesLeft>0){imageRetriesLeft--;pendingImageGuide--;}
              if(outcome==='guide')pendingImageGuide++;
              if(outcome==='success')imageGuideRetries=0;
            }else if(outcome==='guide'&&canonicalName!=='get_tool_guide'){
              const topic=result.next_call?.arguments?.topic;
              pendingToolGuides.set(op,{name:canonicalName,topic});
            }else if(canonicalName!=='get_tool_guide'){
              // Changed parameters are expected after reading a guide. Resolve at most one matching request.
              const match=[...pendingToolGuides].find(([,item])=>item.name===canonicalName&&
                (result?.required_topics?.includes(item.topic)||seenAtGeneration.has('topic:'+item.topic))&&
                (canonicalName!=='run_python'||require('./lib/tool-workflow.cjs').requiredGuides(canonicalName,JSON.parse(tc.function.arguments||'{}')).includes(item.topic)));
              pendingToolGuides.delete(pendingToolGuides.has(op)?op:match?.[0]);
            }
            // A corrected edit can use different arguments for the same target.
            let missingRangeKey;
            if(canonicalName==='edit_file'){
              try{
                const a=JSON.parse(tc.function.arguments);
                if(a.path&&!a.file_id)missingRangeKey='edit_file\nmissing-range:'+path.normalize(a.path);
              }catch{}
              if(outcome==='success'&&missingRangeKey)failedTools.delete(missingRangeKey);
            }
            const failureKey=missingRangeKey&&String(result?.error).includes('修改已有文件时必须提供精确')?missingRangeKey:op;
            if(outcome==='failed'||outcome==='denied')failedTools.set(failureKey,String(result?.error||result?.stderr||(outcome==='denied'?'用户已拒绝':'退出码 '+result?.exitCode)).slice(0,300));
            else if(outcome==='success')failedTools.delete(op);
            pruneStaleToolMessages(loopMessages,canonicalToolName(tc.function.name),result);
            const compactResult=compactToolResult(tc.function.name,result,canonicalToolName);
            const toolStr=JSON.stringify(compactResult);
            const _maxToolChars=limit>=32768?16000:10000;if(canonicalToolName(tc.function.name)==='get_tool_guide'&&tc.id)guideCallIds.add(tc.id);
            const guideOverflow=toolStr.length>_maxToolChars&&(canonicalToolName(tc.function.name)==='get_tool_guide'||result?.need_lora_guide);
            if(!guideOverflow&&canonicalName==='get_tool_guide'&&outcome==='success'){
              for(const key of stagedGuides)readLoraGuides.add(key);
            }
            loopMessages.push({role:"tool",tool_call_id:tc.id,content:guideOverflow?JSON.stringify({ok:false,truncated:true,need_tool_guide:true,error:'说明超出本轮长度上限，未登记为已读。请一次只读取一个相关技能或 LoRA；仍过长时用 read_file 分页读取对应说明。',preview:toolStr.slice(0,Math.floor(_maxToolChars/2))}):toolStr.length>_maxToolChars?toolStr.slice(0,_maxToolChars-200)+"...[已截断]":toolStr});
            if(pendingVisionUrl&&pendingVisionKind==='attachment_image'&&round<MAX_AGENT_ROUNDS-1){
              emit({sessionId:id,type:"tool-status",label:`正在用视觉模型查看文档插图 #${result?.image_index||1}…`});
              loopMessages.push({role:"user",content:[{type:"text",text:`这是你刚调取的文档《${result?.name||'附件'}》内嵌插图 #${result?.image_index||1}（共 ${result?.total_images||'?'} 张）。请仔细观察图中的坐标轴、曲线走势、数值与图例，并结合正文继续完成分析。`},{type:"image_url",image_url:{url:pendingVisionUrl}}]});
            }else if(pendingVisionUrl&&pendingVisionKind==='desktop_screenshot'&&round<MAX_AGENT_ROUNDS-1){
              emit({sessionId:id,type:"tool-status",label:"正在用视觉模型查看当前桌面截屏…"});
              loopMessages.push({role:"user",content:[{type:"text",text:`这是刚刚截取的桌面画面（${result?.width||'?'}×${result?.height||'?'}）。请根据画面位置与文字继续下一步操作。`},{type:"image_url",image_url:{url:pendingVisionUrl}}]});
            }
          }

          if(sameErrorCount>=3){
            paused=true;
            finalContent=(roundContents.join("\n\n")?roundContents.join("\n\n")+"\n\n":"")+`> ⚠️ 检测到工具连续 3 次报相同错误（\`${lastErrorSig}\`），已自动熔断暂停，避免无效空转。你可以查看报错后补充指示继续。`;
            break;
          }
          const _loopChars=loopMessages.reduce((sum,m)=>sum+(typeof m.content==="string"?m.content.length:0),0);
          if(round>=2&&_loopChars>Math.max(24000,Math.floor(inputBudget*1.8))){
            for(let mi=0;mi<loopMessages.length-4;mi++){
              const m=loopMessages[mi];
              if(m.role==="tool"&&!guideCallIds.has(m.tool_call_id)&&typeof m.content==="string"&&m.content.length>3600){
                loopMessages[mi]={...m,content:m.content.slice(0,1800)+"\n...[早期工具输出已精简，完整内容可按需重读]"};
              }
            }
          }
          emit({sessionId:id,type:"tool-status",label:"本轮工具已返回，正在检查结果…"});
        }
        if(!finalContent.trim()){
          paused=calledTools.size>0;
          if(roundContents.length){
            finalContent=roundContents.join("\n\n")+"\n\n> ⚠️ 已达到单次工具调用轮次上限（16 轮），已自动暂停执行。如需继续请直接回复。";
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
          const hasFullSvg=finalContent.includes('<svg')&&!/<svg[\s>][\s\S]*?\.\.\.[\s\S]*?<\/svg>/i.test(finalContent);
          if(!hasFullSvg)finalContent+=`\n\n${svgItem.markdown}`;
          if(svgItem.fileTag&&!finalContent.includes(svgItem.fileTag))finalContent+=`\n\n${svgItem.fileTag}`;
        }
        for(const htmlItem of producedHtmls){
          if(!finalContent.includes('```html-preview'))finalContent+=`\n\n${htmlItem.markdown}`;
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
        if(failedTools.size||pendingToolGuides.size||pendingImageGuide)failure='部分工具未完成，请查看执行记录';
      }catch(e){if(!controller.signal.aborted)failure=e.message;}
      finally{try{if(task.steps.length||task.pending?.length){task.status=controller.signal.aborted?'interrupted':failure?'error':paused||task.pending?.length?'paused':'done';task.visible=!!(task.planned||task.rounds>=2||controller.signal.aborted||failure||task.steps.some(x=>!x.ok));store.taskProgress(id,task.visible?task:null);}else if(task.current||previous){store.taskProgress(id,null);}const savedContent=(failure&&!String(content||'').trim())?`[error] ${failure}`:content;store.finishMessage(answerId,savedContent,reasoning,controller.signal.aborted?'interrupted':failure?'error':'done');}catch(err){failure=failure||'保存消息失败：'+err.message;}finally{release();}
        emit({sessionId:id,type:'done',answerId,content,reasoning,error:failure,cancelled:controller.signal.aborted});}
    })();return {userId,answerId};
    }catch(error){release();throw error;}
  }
  ipcMain.handle('proficiency:workspace',async(event,action,value)=>{
    if(!window||event.sender!==window.webContents)throw Error('无效的工作区窗口');
    try{
      let data;
      if(action==='snapshot')data={...store.snapshot(),active:[...pending.keys()]};
      else if(action==='project.save')data=store.projectSave(value);
      else if(action==='project.delete'){if(store.snapshot().sessions.some(s=>s.project_id===value&&pending.has(s.id)))throw Error('请先停止项目内正在生成的会话');data=store.projectDelete(value);}
      else if(action==='section.save')data=store.sectionSave(value);
      else if(action==='section.delete')data=store.sectionDelete(value);
      else if(action==='session.create')data=store.sessionCreate(value);
      else if(action==='session.get')data=store.session(value);
      else if(action==='task.clear'){if(pending.has(value))throw Error('请先停止任务');store.session(value);store.taskProgress(value,null);}
      else if(action==='session.search')data=store.db.prepare('SELECT DISTINCT s.id FROM session s LEFT JOIN message m ON m.session_id=s.id WHERE s.deleted_at IS NULL AND (s.title LIKE ? OR m.content LIKE ?)').all('%'+value+'%','%'+value+'%').map(s=>s.id);
      else if(action==='session.update')data=store.sessionUpdate(value);
      else if(action==='session.model'){store.sessionModel(value.id,value.providerId,value.model);}
      else if(action==='session.delete'){if(pending.has(value))throw Error('请先停止生成');sessionAutoApprove.delete(value);data=store.sessionDelete(value);}
      else if(action==='recycle.list')data=store.recycleList();
      else if(action==='recycle.get'){if(!store.recycleList().some(s=>s.id===value))throw Error('回收记录不存在');data=store.session(value,{recycled:true});}
      else if(action==='recycle.restore')data=store.recycleRestore(value);
      else if(action==='recycle.empty'){
        if(store.recycleList().some(s=>pending.has(s.id)))throw Error('请先停止回收仓中仍在运行的任务');
        data=attachments.emptyRecycle();
      }
      else if(action==='attachment.list')data=attachments.list();
      else if(action==='attachment.remove'){attachments.remove(value);data=true;}
      else if(action==='attachment.locate'){shell.showItemInFolder(attachments.managedFile(value));data=true;}
      else if(action==='preferences.save'){
        validatePreferences(value);store.preferences(value);
        if(value.language!==undefined&&window&&!window.isDestroyed())window.setTitle(value.language==='en'?'Proficiency Studio':'熟练度系统');
        if(value.mobileServerEnabled!==undefined){
          if(value.mobileServerEnabled&&!mobileServer){mobileServer=require('./mobile-server.cjs').startMobile(root,{store,generate,pending});}
          else if(!value.mobileServerEnabled&&mobileServer){try{mobileServer.close();}catch{}mobileServer=null;}
        }
      }
      else if(action==='provider.save'){data=store.providerSave(value);if(value.supportsReasoning!==undefined)store.preferences({reasoningProviders:{...(store.getPreferences().reasoningProviders||{}),[data]:!!value.supportsReasoning}});}
      else if(action==='provider.delete')data=store.providerDelete(value);
      else if(action==='provider.models'){const p=value.id?{...endpoint(value.id),...value,key:value.key||endpoint(value.id).key}:value;if(!p.base)throw Error('请输入服务地址');const r=await apiFetch(p.base.replace(/\/$/,'')+'/models',{headers:p.key?{authorization:'Bearer '+p.key}:{},signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('读取模型失败：HTTP '+r.status);data=(await r.json()).data?.map(m=>m.id)||[];}
      else if(action==='vectors.single')workshop.saveSingle(runtime,value);
      else if(action==='vectors.folder'){
        const p=workshop.profile(runtime,value.model);
        fs.mkdirSync(p.dir,{recursive:true});
        const err=await shell.openPath(p.dir);
        if(err)throw Error(err);
      }
      else if(action==='vectors.list')data=workshop.list(runtime,value.model);
      else if(action==='vectors.rename')workshop.rename(runtime,value);
      else if(action==='vectors.snapshot')data=forge.snapshot(value.id);
      else if(action==='vectors.review')data=await forge.review(value);
      else if(action==='vectors.mixInfo')data=forge.mixInfo(value.name);
      else if(action==='vectors.batchInfo')data=forge.batchInfo(value.name);
      else if(action==='vectors.locateBaseline'){
        const file=path.join(runtime.root,'data','answers.json');
        data=!!fs.lstatSync(file,{throwIfNoEntry:false})?.isFile();
        if(data)shell.showItemInFolder(file);
      }
      else if(action==='vectors.presetCount')data=workshop.baselineCount(runtime);
      else if(action==='vectors.batches')data=forge.batches();
      else if(action==='vectors.corpusFolder'){
        const err=await shell.openPath(forge.corpusFolder());
        if(err)throw Error(err);
      }
      else if(action==='vectors.renameStyle'){
        if(localJobs.size||imageOwner!==null||refining||runtime.starting)throw Error('请先结束本地任务 / Local engine busy');
        workshop.renameStyle(runtime,value);
      }
      else if(action==='vectors.deleteStyle'){
        if(localJobs.size||imageOwner!==null||refining||runtime.starting)throw Error('请先结束本地任务 / Local engine busy');
        const en=store.getPreferences().language==='en';
        localJobs.set('apply',true);
        try{
          data=await workshop.deleteStyle(runtime,value,(library,loaded)=>dialog.showMessageBoxSync(window,{
            type:'warning',defaultId:0,cancelId:0,
            buttons:en?['Cancel','Move to Trash']:['取消','移入回收站'],
            message:en?'Delete vector “'+value.name+'”?':'删除向量「'+value.name+'」？',
            detail:library+'\n'+(en?'All quantizations sharing this library will lose this slider. Your corpus and paused jobs are kept.':
              '共用此向量库的所有量化版本都会移除该滑块。语料和已保存的炼制进度会保留。')+
              (loaded?(en?' Reload to clear the active vector.':' 当前已挂载，重新挂载后停止生效。'):'')
          })===1,file=>shell.trashItem(file));
        }finally{localJobs.delete('apply');}
      }
      else if(action==='vectors.deleteBatch'){
        const file=forge.batchFile(value.name),en=store.getPreferences().language==='en';
        const choice=dialog.showMessageBoxSync(window,{
          type:'warning',defaultId:0,cancelId:0,
          buttons:en?['Cancel','Move to Trash']:['取消','移入回收站'],
          message:en?'Delete corpus “'+value.name+'”?':'删除语料「'+value.name+'」？',
          detail:en?'Saved vectors and paused jobs will be kept.':'已炼制的向量和已保存的任务进度会保留。'
        });
        if(choice===1){await shell.trashItem(file);data=true;}else data=false;
      }
      else if(action==='vectors.pending')data=forge.pending();
      else if(action==='vectors.discard')forge.discard(value.id);
      else if(action==='vectors.status')data=forge.status();
      else if(action==='vectors.cancel')forge.cancel();
      else if(action==='vectors.remount'){
        if(localJobs.size||imageOwner!==null||refining)throw Error('请先结束本地任务 / Local engine busy');
        localJobs.set('apply',true);
        try{await runtime.remountVectors(value.model);}
        finally{localJobs.delete('apply');}
      }
      else if(action==='vectors.save')workshop.save(runtime,value);
      else if(action==='vectors.import'){
        const p=workshop.profile(runtime,value.model);
        const pick=await dialog.showOpenDialog(window,{filters:[{name:'GGUF',extensions:['gguf']}],properties:['openFile']});
        if(!pick.canceled){workshop.publish(p,value.name,pick.filePaths[0]);data=true;}
      }
      else if(action==='vectors.start'){
        if(localJobs.size||imageOwner!==null||refining)throw Error('请先结束本地任务 / Local engine busy');
        localJobs.set('vector-forge',true);
        try{
          if(runtime.starting)await runtime.starting;
          const health=await runtime.health();
          if(health.online&&!health.owned)throw Error('端口由外部服务占用 / External inference service on this port');
          data=value.auto?forge.auto(value):forge.start(value);
        }catch(e){localJobs.delete('vector-forge');throw e;}
      }
      else if(action==='runtime.status')data=await runtime.status();
      else if(action==='runtime.kvSettings')data=runtime.saveKvSettings(value);
      else if(action==='runtime.apply'){if(localJobs.size||imageOwner!==null||refining)throw Error('请先停止正在生成的回复');
        localJobs.set('apply',true);
        try{runtime.save(value);await runtime.stop();data=await runtime.start();}
        finally{localJobs.delete('apply');}}
      else if(action==='runtime.wake'){
        if(localJobs.size||imageOwner!==null||refining||!runtime.child)throw Error('服务当前不可唤醒');
        localJobs.set('wake',true);
        try{await runtime.ensureReady();}finally{localJobs.delete('wake');}
      }
      else if(action==='runtime.start'){if(localJobs.size||imageOwner!==null||refining)throw Error('请先停止正在生成的回复');await runtime.start();}
      else if(action==='runtime.stop'){if(localJobs.has('vector-forge'))throw Error('请先暂停炼制任务 / Pause the vector job first');if(imageOwner!==null||refining||(localJobs.has('handoff')||localJobs.has('apply')))throw Error('本地引擎占用中，请先结束当前任务');if(localJobs.size){if(value?.force||!(await runtime.status()).online){for(const [k,ctrl] of pending){if(!localJobs.has(k))continue;try{ctrl.abort();}catch{}sessionAutoApprove.delete(k);}}else throw Error('请先停止正在生成的回复');}data=await runtime.stop();}
      else if(action==='runtime.importLora'){
        const result=await dialog.showOpenDialog(window,{title:store.getPreferences().language==='en'?'Import LoRA Adapter':'导入 LoRA 适配器',filters:[{name:'GGUF LoRA',extensions:['gguf']}],properties:['openFile','multiSelections']});
        if(!result.canceled){fs.mkdirSync(path.join(root,'loras'),{recursive:true});for(const file of result.filePaths){const target=path.join(root,'loras',path.basename(file));if(path.resolve(file)===target)continue;if(fs.existsSync(target))throw Error('同名 LoRA 已存在');const handle=fs.openSync(file,'r');const magic=Buffer.alloc(4);fs.readSync(handle,magic,0,4,0);fs.closeSync(handle);if(magic.toString()!=='GGUF')throw Error('文件不是有效的 GGUF 文件');await fs.promises.copyFile(file,target);}}
      }
      else if(action==='runtime.importControlVector'){
        const result=await dialog.showOpenDialog(window,{title:store.getPreferences().language==='en'?'Import Control Vector':'导入控制向量',filters:[{name:'GGUF Control Vector',extensions:['gguf']}],properties:['openFile','multiSelections']});
        if(!result.canceled){fs.mkdirSync(path.join(root,'control_vectors'),{recursive:true});for(const file of result.filePaths){const target=path.join(root,'control_vectors',path.basename(file));if(path.resolve(file)===target)continue;if(fs.existsSync(target))throw Error('同名控制向量已存在');const handle=fs.openSync(file,'r');const magic=Buffer.alloc(4);fs.readSync(handle,magic,0,4,0);fs.closeSync(handle);if(magic.toString()!=='GGUF')throw Error('文件不是有效的 GGUF 文件');await fs.promises.copyFile(file,target);}}
      }
      else if(action==='runtime.download')data=await runtime.download(value);
      else if(action==='runtime.cancel'){runtime.jobs.get(value)?.controller.abort();}
      else if(action==='runtime.openResources'){
        for(const part of ['apps/llama','models'])fs.mkdirSync(path.join(root,part),{recursive:true});
        const error=await shell.openPath(root);
        if(error)throw Error(error);
        data=true;
      }
      else if(action==='runtime.import'){
        const result=await dialog.showOpenDialog(window,{title:store.getPreferences().language==='en'?'Import Model':'导入模型',filters:[{name:store.getPreferences().language==='en'?'GGUF Model':'GGUF 模型',extensions:['gguf']}],properties:['openFile','multiSelections']});
        if(!result.canceled)fs.mkdirSync(path.join(root,'models'),{recursive:true});
        if(!result.canceled)for(const file of result.filePaths){const target=path.join(root,'models',path.basename(file));if(path.resolve(file)===target)continue;if(fs.existsSync(target))throw Error('同名模型已存在');const handle=fs.openSync(file,'r');const magic=Buffer.alloc(4);fs.readSync(handle,magic,0,4,0);fs.closeSync(handle);if(magic.toString()!=='GGUF')throw Error('文件不是有效的 GGUF 模型');
          const part=target+'.'+require('node:crypto').randomUUID()+'.part';
          try{await fs.promises.copyFile(file,part,fs.constants.COPYFILE_EXCL);try{await fs.promises.link(part,target);}
          catch(error){if(!['ENOTSUP','EPERM','ENOSYS'].includes(error.code)||fs.existsSync(target))throw error;await fs.promises.rename(part,target);}}
          finally{await fs.promises.rm(part,{force:true});}}
      }
      else if(action==='runtime.test'){
        const response=await fetch(`http://127.0.0.1:${runtime.config.port}/v1/chat/completions`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({model:'local-qwen3',messages:[{role:'user',content:'只回答：连接成功'}],...localNoThinkPayload(runtime.config.model),max_tokens:50}),signal:AbortSignal.timeout(60000)});
        if(!response.ok)throw Error('连接失败：HTTP '+response.status);data=(await response.json()).choices?.[0]?.message?.content||'连接成功';
      }
      else if(action==='chat.send')data=await generate(value);
      else if(action==='chat.stop'){const ctrl=pending.get(value);data=!!ctrl;ctrl?.abort();sessionAutoApprove.delete(value);for(const [aid,item] of pendingApprovals){if(item.sessionId===value){pendingApprovals.delete(aid);try{item.resolve('deny');}catch{}}}}
      else if(action==='attachment.import')data=await attachments.import(value);
      else if(action==='session.handoff'){
        const s=store.session(value);
        if(!s)throw Error('会话不存在');
        const doneMsgs=(s.messages||[]).filter(m=>['done','interrupted'].includes(m.status)&&String(m.content||'').trim());
        if(!doneMsgs.length)throw Error('当前会话暂无可总结的对话内容');
        const providerId=s.provider_id||'local';
        const connection=endpoint(providerId,s.model);
        if(providerId==='local'){
          if(localJobs.size||imageOwner!==null||refining)throw Error('请先等待本地引擎空闲');
          localJobs.set('handoff',s.model);
        }
        try{
        if(providerId==='local'){
          const reqModel=(s.model&&s.model!=='local-qwen3')?s.model:runtime.config.model;
          const st=await runtime.status();
          if(!st.online||st.config.model!==reqModel){
            if(st.config.model!==reqModel){await runtime.stop();runtime.save({model:reqModel});}
            await runtime.start();await runtime.ensureReady();
          }
        }
        if(providerId==='local')await runtime.prepareStemTurn?.(false);
        const recentText=doneMsgs.slice(-18).map(m=>{
          const body=String(m.content||'').replace(/<think>[\s\S]*?<\/think>/gi,'').trim().slice(0,900);
          return `${m.role==='user'?'用户':'助手'}：${body}`;
        }).join('\n\n');
        const existingCtx=s.context?.summary?`【较早历史摘要】\n${s.context.summary}\n\n`:'';
        const promptMsgs=[
          {role:'system',content:'你是精准的任务交接助手。请将对话提炼为一份精简、高信息密度的「新对话交接单」（Markdown格式），包含：1) 当前目标；2) 已完成进度与关键结论；3) 重要约束/偏好/参数；4) 涉及的文件路径或产出物；5) 下一步待办。不要寒暄废话，控制在 500 字以内，方便直接粘贴进新对话无缝续作。'},
          {role:'user',content:`${existingCtx}【近期对话记录】\n${recentText}`}
        ];
        const url=connection.base.replace(/\/$/,'')+'/chat/completions';
        const headers={'content-type':'application/json',...(connection.key?{authorization:'Bearer '+connection.key}:{})};
        const modelField=providerId==='local'?'local-qwen3':connection.model;
        const r=await apiFetch(url,{method:'POST',headers,body:JSON.stringify({model:modelField,messages:promptMsgs,max_tokens:900,temperature:0.3,stream:false,...(providerId==='local'?localNoThinkPayload((s.model&&s.model!=='local-qwen3')?s.model:runtime.config.model):{})}),signal:AbortSignal.timeout(90000)});
        if(!r.ok)throw Error('生成交接摘要失败：HTTP '+r.status);
        const j=await r.json();
        const textOut=String(j.choices?.[0]?.message?.content||'').replace(/<think>[\s\S]*?<\/think>/gi,'').replace(/^[\s\S]*?<\/think>/i,'').trim();
        if(!textOut)throw Error('模型未返回有效摘要');
        data={title:s.title,summary:textOut};
        }finally{if(providerId==='local')localJobs.delete('handoff');}
      }
            else if(action==='attachment.preview'){const a=store.db.prepare('SELECT * FROM attachment WHERE id=?').get(value);if(!a?.mime.startsWith('image/'))throw Error('图片不存在');data='data:image/png;base64,'+(await require('sharp')(a.file).resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).png().toBuffer()).toString('base64');}
      else if(action==='attachment.choose'){const r=await dialog.showOpenDialog(window,{title:store.getPreferences().language==='en'?'Attach Files':'添加附件',properties:['openFile','multiSelections'],filters:[{name:store.getPreferences().language==='en'?'Images & Documents':'图片和文档',extensions:['png','jpg','jpeg','webp','gif','bmp','pdf','docx','txt','md','csv','json','py','js','ts']},{name:store.getPreferences().language==='en'?'All Files':'所有文件',extensions:['*']}]});data=[];if(!r.canceled)for(const file of r.filePaths){try{data.push(await attachments.import({path:file}));}catch(e){data.push({error:path.basename(file)+'：'+e.message});}}}
      else if(action==='folder.choose'){const r=await dialog.showOpenDialog(window,{properties:['openDirectory']});data=r.canceled?null:r.filePaths[0];}
      else if(action==='folder.open'){const project=store.snapshot().projects.find(p=>p.id===value);if(!project?.folder)throw Error('项目尚未关联文件夹');const error=await shell.openPath(project.folder);if(error)throw Error(error);}
      else if(action==='session.export'){const session=store.session(value);const r=await dialog.showSaveDialog(window,{defaultPath:session.title.replace(/[<>:"/\\|?*]/g,'_')+'.md',filters:[{name:'Markdown',extensions:['md']}]});if(!r.canceled)await fs.promises.writeFile(r.filePath,'# '+session.title+'\n\n'+session.messages.map(m=>'## '+(m.role==='user'?(store.getPreferences().language==='en'?'You':'你'):(store.getPreferences().language==='en'?'Assistant':'助手'))+'\n\n'+m.content).join('\n\n'));data=!r.canceled;}
      else if(action==='window.titleBarOverlay'){data=true;}
      else if(action==='window.focusEditor'){if(window?.isFocused())window.webContents.focus();data=true;}
      else if(action==='window.minimize'){if(window&&!window.isDestroyed())window.minimize();data=true;}
      else if(action==='window.maximize'){if(window&&!window.isDestroyed()){if(window.isMaximized())window.unmaximize();else window.maximize();data={maximized:window.isMaximized()};}}
      else if(action==='window.close'){if(window&&!window.isDestroyed())window.close();data=true;}
      else if(action==='tool.status'){const sdBin=fs.existsSync(path.join(root,'apps','sd','sd-cli.exe'))||fs.existsSync(path.join(root,'apps','sd','sd.exe'))||fs.existsSync(path.join(root,'apps','sd','sd-cli'))||fs.existsSync(path.join(root,'apps','sd','sd'));const sdModelDir=path.join(root,'models','sd');const sdModel=fs.existsSync(sdModelDir)?fs.readdirSync(sdModelDir).find(f=>/\.(safetensors|gguf|ckpt)$/i.test(f)&&!/^taesd/i.test(f))||'':'';const sdLoraOptions=getSdLoraOptions(root);const sdTaesd=findTaesd(root)?.name||'';data={tools:BUILTIN_TOOLS,sdReady:!!(sdBin&&sdModel),sdBin,sdModel,sdLoraOptions,sdTaesd};}
      else if(action==='tool.refineImage'){
        const id=value?.sessionId;
        store.session(id);
        if(pending.size||localJobs.size||refining)throw Error('请先等待当前生成结束');
        const config=store.getPreferences();
        if(config.builtinTools?.mode==='readonly')throw Error('请切换到执行权限后精修');
        if(!isToolEnabled(config.builtinTools,'generate_image'))throw Error('本地生图工具未启用');
        const image=validateRefinePath(root,value?.imagePath);
        if(!readImageRecord(image))throw Error('该图没有可继承的生成记录，请作为附件上传后精修');
        const controller=new AbortController();
        pending.set(id,controller);refining=true;
        try{
          const result=await generateImage(root,runtime,{upscale:true},{sourceImage:image,sessionId:id,builtinTools:config.builtinTools,sdClipSkip:config.sdClipSkip,signal:controller.signal,onStatus:label=>emit({sessionId:id,type:'tool-status',label})});
          store.addMessage(id,'assistant',result.markdown);
          data={path:result.path};
        }finally{pending.delete(id);refining=false;emit({sessionId:id,type:'tool-status',label:''});}
      }
      else if(action==='tool.imageMeta'){
        data=readImageRecord(validateRefinePath(root,value))||{missing:true};
      }
      else if(action==='tool.openFile'){const target=path.resolve(String(value||''));if(!target||!fs.existsSync(target))throw Error('文件不存在');const err=await shell.openPath(target);if(err)throw Error(err);data=true;}
      else if(action==='tool.previewFile'){data=await previewOfficeFile(value,undefined,root);}
      else if(action==='tool.showInFolder'){const target=path.resolve(String(value||''));if(!target||!fs.existsSync(target))throw Error('文件不存在');shell.showItemInFolder(target);data=true;}
      else if(action==='roleplay.list')data={cards:roleplay.listCards()};
      else if(action==='roleplay.import'){
        if(value&&(value.base64||value.text)){data=[roleplay.importCard(value)];}
        else{
          const r=await dialog.showOpenDialog(window,{title:store.getPreferences().language==='en'?'Import SillyTavern Character Card (PNG / JSON)':'导入 SillyTavern 角色卡 (PNG / JSON)',filters:[{name:store.getPreferences().language==='en'?'Character Card':'角色卡',extensions:['png','json']}],properties:['openFile','multiSelections']});
          data=r.canceled?[]:r.filePaths.map(fp=>roleplay.importCard({filename:path.basename(fp),base64:fs.readFileSync(fp).toString('base64')}));
        }
      }
      else if(action==='roleplay.delete')data=roleplay.deleteCard(value);
      else if(action==='roleplay.projectGet')data=roleplay.getProject(value);
      else if(action==='roleplay.projectSave')data=roleplay.saveProject(value?.projectId,value);
      else if(action==='tool.approve'){const item=pendingApprovals.get(value?.approvalId);if(item)item.resolve(value?.decision||'deny');data=!!item;}
      else if(action==='tool.saveFile'){const target=path.resolve(String(value||''));if(!target||!fs.existsSync(target))throw Error('文件不存在');const r=await dialog.showSaveDialog(window,{defaultPath:path.basename(target)});if(!r.canceled&&r.filePath)await fs.promises.copyFile(target,r.filePath);data=!r.canceled;}
      
      else throw Error('未知操作');
      return {ok:true,data};
    }catch(e){return {ok:false,error:e.message};}
  });
  app.whenReady().then(()=>{
    const Database=require('better-sqlite3');store=new WorkspaceStore(Database,path.join(root,'data','workspace.sqlite'),safeStorage);
    const oldTools=store.getPreferences().builtinTools;
    if(oldTools?.mode==='office')store.preferences({builtinTools:{...oldTools,mode:'execute'}});
    attachments=new Attachments(root,store);roleplay=new RoleplayStore(root);
    if(store.getPreferences().mobileServerEnabled===true){
      mobileServer=require('./mobile-server.cjs').startMobile(root,{store,generate,pending});
    }
    let cleanedUp=false;
    const shutdown=()=>{
      if(cleanedUp)return;cleanedUp=true;forge.cancel();
      for(const controller of pending.values()){try{controller.abort();}catch{}}
      pending.clear();
      for(const [aid,item] of pendingApprovals){pendingApprovals.delete(aid);try{item.resolve('deny');}catch{}}
      if(mobileServer){try{mobileServer.close();}catch{}mobileServer=null;}
      try{ragEngine.dispose();}catch{}
      try{runtime.dispose();}catch{}
    };
    const saved=store.getPreferences().windowSize||{width:1085,height:698};const area=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
    const prefInit=store.getPreferences()||{};const initLight=prefInit.themeMode==='light'||prefInit.themePreset==='claude-cream'||prefInit.themePreset==='claude-warm'||prefInit.themePreset==='atelier-paper';window=new BrowserWindow({title:prefInit.language==='en'?'Proficiency Studio':'熟练度系统',width:Math.max(760,Math.min(Number(saved.width)||1085,area.width-24)),height:Math.max(540,Math.min(Number(saved.height)||698,area.height-24)),minWidth:760,minHeight:540,backgroundColor:initLight?'#faf9f5':'#141413',autoHideMenuBar:true,titleBarStyle:process.platform==='darwin'?'default':'hidden',icon:path.join(__dirname,'icon.png'),webPreferences:{preload:path.join(__dirname,'workspace-preload.cjs'),contextIsolation:true,nodeIntegration:false}});
    let resizeTimer;const saveSize=()=>{if(!quitting&&!window.isDestroyed()&&!window.isMaximized()&&!window.isMinimized()){try{const {width,height}=window.getNormalBounds();store.preferences({windowSize:{width,height}});}catch{}}};
    window.on('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(saveSize,200);});
    let pausing=false;
    function pauseBeforeExit(event){
      if(pausing){event.preventDefault();return true;}
      if(!forge.controller)return false;
      event.preventDefault();
      const en=store.getPreferences().language==='en';
      const choice=dialog.showMessageBoxSync(window,{
        type:'question',defaultId:0,cancelId:1,
        buttons:en?['Save progress and exit','Keep running']:['保存进度并退出','继续运行'],
        message:en?'Pause the vector workshop?':'暂停向量工坊任务？',
        detail:en?'Completed pairs are saved. Resume from Control vectors next time. An unfinished extraction pass will restart.':
          '已完成的配对会保留。下次进入控制向量页可继续，未完成的提取轮次需要重跑。'
      });
      if(choice===0){
        pausing=true;
        forge.cancel();
        forge.finished.finally(()=>{pausing=false;app.quit();});
      }
      return true;
    }
    window.on('close',event=>{if(!pauseBeforeExit(event)){clearTimeout(resizeTimer);saveSize();}});
    window.loadFile(path.join(__dirname,'workspace.html'));
    window.once('closed',()=>{shutdown();if(!quitting)app.quit();});
    app.on('before-quit',event=>{if(!pauseBeforeExit(event)){quitting=true;shutdown();}});
    app.once('will-quit',()=>{shutdown();try{store?.close();}catch{}});
  });
  app.on('second-instance',()=>{if(window&&!window.isDestroyed()){if(window.isMinimized())window.restore();window.show();window.focus();}});
}
module.exports={setupWorkspace};
