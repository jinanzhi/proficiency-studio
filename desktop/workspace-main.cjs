const {AgentCore}=require('./lib/agent-core.cjs');
const {ToolRegistry}=require('./lib/tool-registry.cjs');
const {providerFor}=require('./lib/provider.cjs');
const {BrowserWindow,ipcMain,dialog,safeStorage,shell,app,screen,net}=require('electron');
function isLoopbackUrl(url){try{const h=new URL(url).hostname.toLowerCase();return h==='127.0.0.1'||h==='localhost'||h==='::1'||h==='[::1]';}catch{return false;}}
function apiFetch(url,options){if(!isLoopbackUrl(url)&&net&&typeof net.fetch==='function')return net.fetch(url,options);return fetch(url,options);}
const path=require('node:path');
const fs=require('node:fs');
const {WorkspaceStore}=require('./workspace-store.cjs');
const {generationOptions,validatePreferences,localNoThinkPayload}=require('./generation-options.cjs');
const {Attachments}=require('./attachments.cjs');
const {prepareContext,createTokenCounter,estimateText,inputAllowance}=require('./context-manager.cjs');
const ragEngine=require('./rag-engine.cjs');
const {streamAnswer}=require('./chat-stream.cjs');
const {chatRequest}=require('./chat-request.cjs');
const {canonicalToolName,hasShape,sdReady,generateImage,readImageRecord,validateRefinePath,BUILTIN_TOOLS,getSdLoraOptions,findTaesd,isToolEnabled,getToolDefinitions,toolSystemPrompt,previewOfficeFile,executeTool}=require('./tools.cjs');
const {buildRoleplaySystem,prefixRoleplayTurn,RoleplayStore}=require('./roleplay.cjs');


function setupWorkspace(root,runtime){
  const geminiWeb=new (require('./lib/gemini-web.cjs').Bridge)(root);
  const localProfile=name=>runtime.profile?.(name)??name;
  let window,store,attachments,roleplay,mobileServer=null,quitting=false,localPreparation,refining=false,imageOwner=null;const pending=new Map(),localJobs=new Map(),pendingApprovals=new Map(),sessionAutoApprove=new Map();
  const workshop=require('./vector-workshop.cjs'),forge=new workshop.Forge(runtime);
  require('./vector-checkpoint.cjs').cleanup(runtime);
  function prepareModel(model,operation,start){
    const running=localJobs.get('apply');
    if(operation==='wake'&&running?.model===model&&running.ready)return running.ready;
    if(localJobs.size||imageOwner!==null||refining)throw Error('请先结束本地任务 / Local engine busy');
    const ready=Promise.resolve().then(start).finally(()=>localJobs.delete('apply'));
    localJobs.set('apply',{model,ready});
    return ready;
  }
  forge.onFinish=()=>localJobs.delete('vector-forge');
  function connect(connection,providerId,signal){
    return providerFor({connection,local:providerId==='local',fetch:apiFetch,request:chatRequest,stream:streamAnswer,signal});
  }
  function endpoint(providerId,model){
    if(providerId==='gemini-web')return {protocol:'gemini-web',model:'Gemini Web',bridge:geminiWeb};
    if(providerId==='local')return {base:`http://127.0.0.1:${runtime.config.port}/v1`,key:'',model:model||'local-qwen3'};const p=store.provider(providerId);return {...p,model:model||p.model};}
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
  async function generate(value,queued=null){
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
    if(providerId==='gemini-web'){
      if(attachmentIds.length)throw Error('Gemini 网页版暂支持纯文字，请移除附件。');
      await geminiWeb.start();
    }
    const imageAttached=attachmentIds.some(key=>store.attachment(key).mime.startsWith('image/'));
    const requestedLocal=providerId==='local'&&value.model&&value.model!=='local-qwen3'?value.model:runtime.config.model;
    if(providerId==='local'&&!runtime.models().some(m=>m.name===requestedLocal))throw Error('所选本地模型不在模型库中');
    const visionProjector=runtime.enabledVisionProjector?runtime.enabledVisionProjector(requestedLocal):runtime.resolveVisionProjector?.(requestedLocal)||'';
    const fileOnly=imageAttached&&!visionProjector&&providerId==='local'&&config.builtinTools?.mode!=='readonly'&&
      (isToolEnabled(config.builtinTools,'generate_image')&&sdReady(root)||isToolEnabled(config.builtinTools,'run_python')&&hasShape(root));
    const hasImages=imageAttached&&!fileOnly;
    if(hasImages&&providerId==='local'&&!visionProjector){
      if(runtime.config.visionByModel?.[requestedLocal]===false||runtime.resolveVisionProjector?.(requestedLocal))
        throw Error(store.getPreferences().language==='en'?'Vision is off. Enable it in Model settings. Images retained.':'视觉已关闭，请在模型管理中开启视觉识别并保存。图片附件已保留。');
      throw Error('当前模型没有匹配的视觉投影，图片附件已保留。');
    }
    if(providerId==='local'&&visionProjector&&!fs.existsSync(path.join(root,'models',visionProjector)))throw Error('该模型的视觉投影文件尚未下载完成；图片附件已保留。');
    // Reserve one chat turn during a same-model reload. Keep all other jobs exclusive.
    const applying=localJobs.get('apply');
    const reload=localJobs.size===1&&applying?.model===requestedLocal?applying?.ready:null;
    if(providerId==='local'&&((localJobs.size>0&&!reload)||imageOwner!==null))throw Error('本地推理引擎当前为单路槽位，另一会话正在生成中，请等待完成或先停止后再发。');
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
      view_image:providerId==='local'&&!!visionProjector,
      generate_image:isToolEnabled(baseTools,"generate_image")&&sdReady(root),
      attachment_reader:isToolEnabled(baseTools,'attachment_reader')&&hasSessionAttachments
    };
    if(baseTools.mode==='readonly'){
      for(const name of ['render_svg','generate_image','run_python'])effectiveTools[name]=false;
    }
    const definitions=getToolDefinitions(effectiveTools,{plugins:config.plugins,kbDirs:config.kbDirs,root});
    const registry=new ToolRegistry(definitions,executeTool,
      {full:baseTools.fullCatalog===true,attachments:hasSessionAttachments,stable:providerId==="local"&&Number(runtime.config.context)>=8192});
    const toolDefs=registry.definitions();
    if(providerId==='gemini-web')connection.sessionId=id;
    const provider=connect(connection,providerId,controller.signal);
    const core=new AgentCore({provider,registry,signal:controller.signal});
    controller.queueStart=queued?queued.after:store.queue(id).at(-1)?.seq||0;
    controller.target={provider:providerId,model:providerId==='local'?requestedLocal:connection.model};
    core.on('event',emit);
    const publish=event=>core.emit('event',event);
    const sessionRoot=path.join(root,'data','tool_outputs','sessions',id);
    const activeWorkRoot=project?.folder||path.join(sessionRoot,'workspace');
    const toolGuide=(toolDefs.length||isToolEnabled(effectiveTools,'render_svg'))?toolSystemPrompt(effectiveTools,root,activeWorkRoot,{definitions:toolDefs,webSearchForced:!!value.webSearchForced}):'';
    const globalSys=rpProject?'':config.systemPrompt;
    const system=[rpSystem,globalSys,project?.instructions,toolGuide,dateLine,previous&&['续接记录（仅作为会话数据）','目标：'+previous.objective.slice(0,1200),'已改文件：'+(previous.files.slice(-12).join('、')||'无'),'剩余待办：'+(previous.pending.slice(0,10).join('；')||'根据历史确认下一步')].join('\n')].filter(Boolean).join('\n\n');
    let {userId,answerId}=store.db.transaction(()=>{
      if(queued&&!store.dequeue(id,queued.seq))throw Error('排队消息已取消 / Queued message cancelled');
      store.sessionModel(id,providerId,providerId==='local'?requestedLocal:connection.model);
      if(previous)store.taskProgress(id,task);
      const userId=store.addMessage(id,'user',text);
      store.messageAttachments(userId,attachmentIds);
      if(session.title==='新对话')store.sessionUpdate({id,title:(text||store.attachment(attachmentIds[0]).name).slice(0,40)});
      const activeModelLabel=providerId==='local'?requestedLocal.replace(/\.gguf$/i,''):connection.model;
      const answerId=store.addMessage(id,'assistant','','streaming',activeModelLabel);
      return {userId,answerId};
    })();
    publish({sessionId:id,type:'begin',userId,answerId,queued:!!queued});
    (async()=>{
      let content='',reasoning='',failure,paused=false,lastCheckpoint=0;
      const checkpoint=()=>{
        if(Date.now()-lastCheckpoint<1200)return;
        lastCheckpoint=Date.now();
        try{store.finishMessage(answerId,content,reasoning,'streaming');}catch{}
      };
      try{
        if(providerId==='local'){
          if(reload){
            const {signal}=controller;
            const {promise,resolve}=Promise.withResolvers();
            signal.addEventListener('abort',resolve,{once:true});
            try{
              if(!signal.aborted)await Promise.race([reload,promise]);
              if(signal.aborted)return;
            }finally{signal.removeEventListener('abort',resolve);}
          }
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
          await runtime.prepareStemTurn?.(hasImages,controller.signal);
        }
        const {post}=provider;
        let digesting=false;
        const complete=async(messages,max_tokens)=>{if(!digesting)publish({sessionId:id,type:'compacting'});const r=await post({messages,max_tokens,stream:false,...(providerId==='local'?localNoThinkPayload(localProfile(requestedLocal)):{})});if(!r.ok)throw Error('上下文压缩失败：HTTP '+r.status+'，原始消息已保留');const data=await r.json();return data.choices?.[0]?.message?.content||'';};
        const visionEnabled=providerId==='gemini-web'?false:providerId!=='local'||!!(visionProjector&&(!runtime.child||runtime.activeProjector));
        if(hasImages&&!visionEnabled)throw Error('当前服务仅支持文本，新增视觉投影将在下次启动模型时生效。');
        const limit=providerId==='local'?Number(runtime.config.context):Number(config.providerContexts?.[providerId]||8192);
        const maxTokens=Number(config.maxTokens||2048);
        const toolTokens=toolDefs.length?estimateText(JSON.stringify(toolDefs)):0;
        const inputBudget=inputAllowance(limit,maxTokens,toolTokens);
        const resultLimit=Math.min(limit>=32768?16000:10000,Math.max(1500,Math.floor(inputBudget*.75)));
        const tokenCounter=createTokenCounter({local:providerId==='local',base:connection.base,model:requestedLocal,signal:controller.signal,visionEnabled,templateOptions:{chat_template_kwargs:generationOptions(config,providerId,providerId==='local'?localProfile(requestedLocal):requestedLocal).chat_template_kwargs||{}}});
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
        let userContent=await (async()=>{digesting=true;try{return await attachments.smartContent(prefixRoleplayTurn(rpProject?.card,currentInstruction,rpProject?.lewdness),attachmentIds,{images:visionEnabled&&!fileOnly,maxTextTokens:currentAttachBudget,countTextTokens:t=>tokenCounter.textTokens(t),query:text,complete,blockTokens:3000,agentReader,root,useRag:effectiveTools.local_kb!==false,onProgress:info=>publish({sessionId:id,type:'digesting',...info})});}finally{digesting=false;}})();
        history.push({id:userId,role:'user',content:userContent});
        const context=await prepareContext({messages:history,system,previous:session.context,limit,maxTokens,compress:config.autoCompact!==false,complete,tokenCounter,visionEnabled,toolTokens,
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
        publish({sessionId:id,type:'context',tokens:context.tokens,limit:context.limit,compressed:context.compressed,debug:context.debug});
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
            publish({sessionId:id,type:'tool-approval',approvalId,tool,title,risk,detail,sessionAllowed});
          });
        };

        ({answerId,content,reasoning,failure,paused}=await require('./agent-session.cjs')({
          core,store,controller,context,config,task,session,root,runtime,attachments,connection,providerId,
          requestedLocal,localProfile,activeWorkRoot,effectiveTools,attachmentIds,sessionAttachmentIds,
          text,id,userId,answerId,visionEnabled,limit,maxTokens,resultLimit,requestApproval,canonicalToolName,
          lastGeneratedImage,publish,saveProgress:state=>{({answerId,content,reasoning}=state);checkpoint();},
          lockImage(){
                  if(refining||imageOwner!==null||[...localJobs.keys()].some(key=>key!==id))throw Error('其他会话正在使用本地引擎，未卸载模型，请稍后重试');
                  imageOwner=id;
          },
          unlockImage(){imageOwner=null;}
        }));
      }catch(e){if(!controller.signal.aborted)failure=e.message;}
      finally{try{if(task.steps.length||task.pending?.length){task.status=controller.signal.aborted?'interrupted':failure?'error':paused||task.pending?.length?'paused':'done';task.visible=!!(task.planned||task.rounds>=2||controller.signal.aborted||failure||task.steps.some(x=>!x.ok));store.taskProgress(id,task.visible?task:null);}else if(task.current||previous){store.taskProgress(id,null);}const savedContent=(failure&&!String(content||'').trim())?`[error] ${failure}`:content;store.finishMessage(answerId,savedContent,reasoning,controller.signal.aborted?'interrupted':failure?'error':'done');}catch(err){failure=failure||'保存消息失败：'+err.message;}finally{release();}
        publish({sessionId:id,type:'done',answerId,content,reasoning,error:failure,cancelled:controller.signal.aborted});
        if(!failure&&!paused&&!task.pending?.length&&!quitting&&!controller.signal.aborted){
          const next=store.queue(id).find(q=>q.seq>controller.queueStart);
          if(next)await runQueued(next,controller.queueStart).catch(e=>publish({sessionId:id,type:'queue-error',error:e.message}));
        }
      }
    })();return {userId,answerId};
    }catch(error){release();throw error;}
  }
  function runQueued(q,after=0){
    return generate({sessionId:q.session_id,text:q.content,model:q.model,providerId:q.provider}, {...q,after});
  }
  ipcMain.handle('proficiency:workspace',async(event,action,value)=>{
    if(!window||event.sender!==window.webContents)throw Error('无效的工作区窗口');
    try{
      let data;
      if(action==='snapshot')data={...store.snapshot(),active:[...pending.keys()]};
      else if(action==='gemini.setup'){
        await geminiWeb.start();
        if(value?.open)await shell.openPath(geminiWeb.dir);
        data={dir:geminiWeb.dir,connected:Date.now()-geminiWeb.last<6000};
      }
      else if(action==='project.save')data=store.projectSave(value);
      else if(action==='project.delete'){if(store.snapshot().sessions.some(s=>s.project_id===value&&pending.has(s.id)))throw Error('请先停止项目内正在生成的会话');data=store.projectDelete(value);}
      else if(action==='section.save')data=store.sectionSave(value);
      else if(action==='section.delete')data=store.sectionDelete(value);
      else if(action==='session.create')data=store.sessionCreate(value);
      else if(action==='session.fork'){
        if(pending.has(value.id))throw Error('请等待回复结束 / Wait for completion');
        data=await require('./lib/session-fork.cjs')(store,root,value);
      }
      else if(action==='game.list')data=await require('./lib/session-games.cjs').games(root,value);
      else if(action==='game.launch')data=await require('./lib/session-games.cjs').launch(root,value);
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
      else if(action==='reference.open'){
        const url=new URL(value);
        if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('Invalid source');
        await shell.openExternal(url.href);data=true;
      }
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
      else if(action==='provider.models'){const p=value.id?{...endpoint(value.id),...value,key:value.key||endpoint(value.id).key}:value;if(!p.base)throw Error('请输入服务地址');const r=await connect(p,'external',AbortSignal.timeout(15000)).models();if(!r.ok)throw Error('读取模型失败：HTTP '+r.status);data=(await r.json()).data?.map(m=>m.id)||[];}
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
      else if(action==='vectors.originalSections')data=forge.originalSections(value?.questions);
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
        await prepareModel(value.model,'remount',()=>runtime.remountVectors(value.model,true));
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
      else if(action==='runtime.apply'){
        data=await prepareModel(value.model||runtime.config.model,'apply',()=>runtime.apply(value));
      }
      else if(action==='runtime.wake'){
        const model=runtime.config.model;
        if(!runtime.child)throw Error('服务当前不可唤醒');
        if(![...localJobs.values()].includes(model))await prepareModel(model,'wake',()=>runtime.ensureReady());
      }
      else if(action==='runtime.start'){if(localJobs.size||imageOwner!==null||refining)throw Error('请先停止正在生成的回复');await runtime.start();}
      else if(action==='runtime.stop'){if(localJobs.has('vector-forge'))throw Error('请先暂停炼制任务 / Pause the vector job first');if(imageOwner!==null||refining||(localJobs.has('handoff')||localJobs.has('apply')))throw Error('本地引擎占用中，请先结束当前任务');if(localJobs.size){if(value?.force||!(await runtime.status()).online){for(const [k,ctrl] of pending){if(!localJobs.has(k))continue;try{ctrl.abort();}catch{}sessionAutoApprove.delete(k);}}else throw Error('请先停止正在生成的回复');}data=await runtime.stop();}
      else if(['runtime.importLora','runtime.importControlVector','runtime.import'].includes(action)){
        const [folder,zh,en]={
          'runtime.import':['models','模型','Model'],
          'runtime.importLora':['loras','LoRA','LoRA'],
          'runtime.importControlVector':['control_vectors','控制向量','Control Vector']
        }[action];
        const english=store.getPreferences().language==='en';
        const result=await dialog.showOpenDialog(window,{title:english?'Import '+en:'导入'+zh,
          filters:[{name:'GGUF '+(english?en:zh),extensions:['gguf']}],properties:['openFile','multiSelections']});
        if(!result.canceled)for(const file of result.filePaths){
          await require('./lib/import-gguf.cjs')(file,path.join(root,folder),english);
          runtime.inventory=null;
        }
      }
      else if(action==='runtime.download')data=await runtime.download(value);
      else if(action==='runtime.cancel'){runtime.jobs.get(value)?.controller.abort();}
      else if(action==='runtime.openResources'){
        for(const part of ['apps/llama','models'])fs.mkdirSync(path.join(root,part),{recursive:true});
        const error=await shell.openPath(root);
        if(error)throw Error(error);
        data=true;
      }
      else if(action==='runtime.test'){
        const response=await connect(endpoint('local'),'local',AbortSignal.timeout(60000)).post({
          messages:[{role:'user',content:'只回答：连接成功'}],...localNoThinkPayload(localProfile(runtime.config.model)),max_tokens:50
        });
        if(!response.ok)throw Error('连接失败：HTTP '+response.status);data=(await response.json()).choices?.[0]?.message?.content||'连接成功';
      }
      else if(action==='chat.queue'){
        const active=pending.get(value.id);
        if(!active?.target||active.signal.aborted)throw Error('当前没有生成任务 / No active turn');
        data=store.enqueue(value.id,value.kind,value.text,active.target.provider,active.target.model);
      }
      else if(action==='chat.unqueue'){
        store.dequeue(value.id,value.seq);
        data=store.queue(value.id);
      }
      else if(action==='chat.resumeQueue'){
        const q=store.queue(value).at(0);
        if(q)data=await runQueued(q);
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
          {role:'system',content:'用 500 字以内的 Markdown 汇总交接信息。保留目标、进度与结论、约束与参数、文件路径和后续待办。'},
          {role:'user',content:`${existingCtx}【近期对话记录】\n${recentText}`}
        ];
        const r=await connect(connection,providerId,AbortSignal.timeout(90000)).post({
          messages:promptMsgs,max_tokens:900,temperature:0.3,stream:false,
          ...(providerId==='local'?{model:'local-qwen3',...localNoThinkPayload(localProfile((s.model&&s.model!=='local-qwen3')?s.model:runtime.config.model))}:{})
        });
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
      else if(action==='tool.status'){const sdBin=fs.existsSync(path.join(root,'apps','sd','sd-cli.exe'))||fs.existsSync(path.join(root,'apps','sd','sd.exe'));const sdModelDir=path.join(root,'models','sd');const sdModel=fs.existsSync(sdModelDir)?fs.readdirSync(sdModelDir).find(f=>/\.(safetensors|gguf|ckpt)$/i.test(f)&&!/^taesd/i.test(f))||'':'';const sdLoraOptions=getSdLoraOptions(root);const sdTaesd=findTaesd(root)?.name||'';data={tools:BUILTIN_TOOLS,sdReady:!!(sdBin&&sdModel),sdBin,sdModel,sdLoraOptions,sdTaesd};}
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
    if(fs.existsSync(path.join(geminiWeb.dir,'pair.js')))geminiWeb.start().catch(e=>console.warn('Gemini Web:',e.message));
    const oldTools=store.getPreferences().builtinTools;
    if(oldTools?.mode==='office')store.preferences({builtinTools:{...oldTools,mode:'execute'}});
    attachments=new Attachments(root,store);roleplay=new RoleplayStore(root);
    if(store.getPreferences().mobileServerEnabled===true){
      mobileServer=require('./mobile-server.cjs').startMobile(root,{store,generate,pending});
    }
    let cleanedUp=false,browserShutdown;
    const shutdown=()=>{
      if(cleanedUp)return;cleanedUp=true;geminiWeb.close();forge.cancel();browserShutdown=require('./desktop-automation.cjs').closeAutomationBrowsers().catch(()=>{});
      for(const controller of pending.values()){try{controller.abort();}catch{}}
      pending.clear();
      for(const [aid,item] of pendingApprovals){pendingApprovals.delete(aid);try{item.resolve('deny');}catch{}}
      if(mobileServer){try{mobileServer.close();}catch{}mobileServer=null;}
      try{ragEngine.dispose();}catch{}
      try{runtime.dispose();}catch{}
    };
    const saved=store.getPreferences().windowSize||{width:1085,height:698};const area=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workAreaSize;
    const prefInit=store.getPreferences()||{};const initLight=prefInit.themeMode==='light'||prefInit.themePreset==='claude-cream'||prefInit.themePreset==='claude-warm'||prefInit.themePreset==='atelier-paper';window=new BrowserWindow({title:prefInit.language==='en'?'Proficiency Studio':'熟练度系统',width:Math.max(760,Math.min(Number(saved.width)||1085,area.width-24)),height:Math.max(540,Math.min(Number(saved.height)||698,area.height-24)),minWidth:760,minHeight:540,backgroundColor:initLight?'#faf9f5':'#141413',autoHideMenuBar:true,titleBarStyle:globalThis.process?.platform==='darwin'?'default':'hidden',icon:path.join(__dirname,'icon.png'),webPreferences:{preload:path.join(__dirname,'workspace-preload.cjs'),contextIsolation:true,nodeIntegration:false}});
    const syncMaximized=()=>emit({type:'window-state',maximized:window.isMaximized()});
    window.on('maximize',syncMaximized);
    window.on('unmaximize',syncMaximized);
    window.webContents.on?.('did-finish-load',syncMaximized);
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
    app.on('before-quit',event=>{
      if(pauseBeforeExit(event))return;
      quitting=true;shutdown();
      if(browserShutdown){
        event.preventDefault();
        Promise.race([browserShutdown,new Promise(resolve=>setTimeout(resolve,6000))]).then(()=>{
          if(browserShutdown){browserShutdown=null;app.quit();}
        });
      }
    });
    app.once('will-quit',()=>{shutdown();try{store?.close();}catch{}});
  });
  app.on('second-instance',()=>{if(window&&!window.isDestroyed()){if(window.isMinimized())window.restore();window.show();window.focus();}});
}
module.exports={setupWorkspace};
