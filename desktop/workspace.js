let mountPending=false;
let sessionSequence=0,pendingRpSave=null;
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state={projects:[],sections:[],sessions:[],providers:[],preferences:{},active:[]},current=null,projectId=null,showArchive=false,settingsTab=null,searchIds=null;
let modelProvider='local',modelName='',dialogSubmit,contextId,refreshTimer,settingsSequence=0;
const drafts=JSON.parse(localStorage.getItem('proficiency.drafts')||'{}');
async function api(action,value){const r=await workspace.call(action,value);if(!r.ok)throw Error(r.error);return r.data;}
function notify(text){$('#toast').textContent=translateDynamic(text);$('#toast').hidden=false;clearTimeout(window.toastTimeout);window.toastTimeout=setTimeout(()=>$('#toast').hidden=true,4000);}
function guarded(fn){return async(...args)=>{try{return await fn(...args);}catch(e){notify(e.message);}};}
async function showChat(){++settingsSequence;settingsTab=null;$('#settingsView').hidden=true;if($('#roleplayView'))$('#roleplayView').hidden=true;$('#chatView').hidden=false;renderHeader();renderMessages();renderSidebar();updateSend();}
function saveDraft(){if(current){drafts[current.id]=$('#prompt').value;localStorage.setItem('proficiency.drafts',JSON.stringify(drafts));}}
async function refresh(){state=await api('snapshot');renderSidebar();renderModels();}
function shortModelLabel(raw){const s=String(raw||'').replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'').replace(/-(?:abliterated|uncensored|heretic|instruct|merged|ultra|native-mtp-preserved)/gi,'').replace(/\.(?:Q\d_K_[MSL]|IQ\d_[A-Z]+|Q8_0)$/i,'').replace(/-{2,}/g,'-').replace(/^-|-$/g,'');return s.length>28?s.slice(0,27)+'…':s||raw;}
async function setupGemini(always){
  const info=await api('gemini.setup',{});
  if(info.connected&&!always)return;
  form('Gemini Web · Chrome','<p>'+esc(info.connected?tr('已连接','Connected'):tr('在 Chrome 打开 chrome://extensions，开启开发者模式，点「加载已解压的扩展程序」，选择下方目录。已安装时点扩展图标连接，显示 ON 即可。','Open chrome://extensions, enable Developer mode and load the unpacked folder below. If installed, click the extension icon to reconnect. Look for ON.'))+'</p><code>'+esc(info.dir)+'</code><p>'+esc(tr('使用当前 Chrome 账号。工作台会把对话上下文和工具结果发给 Gemini，每轮使用临时对话，无法开启时停止发送。','Uses your Chrome account. Each round sends conversation context and tool results to a temporary Gemini chat only.'))+'</p>',()=>api('gemini.setup',{open:true}),tr('打开扩展目录','Open folder'));
}
$('#geminiConnect').onclick=guarded(()=>setupGemini(true));
function renderModels(){const localModels=window.runtimeState?.models?.filter(m=>!/(?:mmproj|projector)/i.test(m.name))||[];const list=[...(localModels.length?localModels.map(m=>({id:'local',model:m.name,full:m.name.replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,''),label:shortModelLabel(m.name)})):[{id:'local',model:'local-qwen3',full:window.runtimeModel||t('本地模型'),label:shortModelLabel(window.runtimeModel||t('本地模型'))}]),{id:'gemini-web',model:'Gemini Web',label:tr('Gemini 网页版','Gemini Web'),full:'Gemini Web · Chrome'},...state.providers.flatMap(p=>[...new Set([p.model,...(state.preferences.providerModels?.[p.id]||[]),...(p.id===modelProvider?[modelName]:[])].filter(Boolean))].map(model=>({id:p.id,model,full:p.name+' · '+model,label:p.name+' · '+shortModelLabel(model)})))];if(!list.some(p=>p.id===modelProvider))modelProvider='local';if(!list.some(p=>p.id===modelProvider&&p.model===modelName))modelName=(modelProvider==='local'?list.find(p=>p.id==='local'&&p.model===window.runtimeState?.config.model):null)?.model||list.find(p=>p.id===modelProvider)?.model||'';$('#geminiConnect').hidden=modelProvider!=='gemini-web';const sel=$('#modelSelect');sel.innerHTML=list.map(p=>`<option value="${esc(JSON.stringify([p.id,p.model]))}" title="${esc(p.full)}">${esc(p.label)}</option>`).join('');sel.value=JSON.stringify([modelProvider,modelName]);const cur=list.find(p=>p.id===modelProvider&&p.model===modelName);sel.title=cur?.full||t('选择模型');$('#caption').textContent='';}
function renderHeader(){const project=state.projects.find(p=>p.id===(current?.project_id||projectId));$('#modelSelect').hidden=!!settingsTab;$('#attachFiles').hidden=!!settingsTab;$('#refreshComposerModels').hidden=!!settingsTab;$('#breadcrumb').innerHTML=settingsTab?esc({general:tr('生成设置','Generation'),appearance:t('外观'),models:t('模型管理'),providers:t('模型管理'),plugins:t('工具与生图'),roleplay:t('角色卡库'),attachments:tr('附件管理','Attachments'),recycle:t('回收仓')}[settingsTab]):current?`${project?'<span class="breadcrumb-project">'+esc(project.name)+' /</span>':''}${esc(current.title)}`:project?esc(project.name):esc(t('新对话'));$('#conversationMenu').disabled=!current||!!settingsTab;const btc=$('#backToChat');if(btc)btc.hidden=!(settingsTab);const hb=$('#handoffBtn');if(hb){hb.hidden=!current||!!settingsTab;hb.disabled=!current||state.active.includes(current.id);}updateWebSearchToggle();renderLoraSelect();updateMountButton();updateRuntimeLoadBar(window.runtimeState);$('#projectContext').innerHTML=project?`${projectSymbol(project,14)}<span>${esc(project.name)}</span>${project.folder?'<button class="icon" id="openProjectFolder" title="'+esc(tr('打开项目文件夹','Open project folder'))+'">'+icon('external-link',12)+'</button>':''}`:'';$('#openProjectFolder')?.addEventListener('click',guarded(()=>api('folder.open',project.id)));}
function renderContextStatus({tokens=0,limit=0,compressed=false,compacting=false}={}){
  const el=$('#contextStatus');if(!el)return;
  if(!current||settingsTab){el.hidden=true;el.innerHTML='';return;}
  if(compacting){
    el.innerHTML=`<span class="context-ring is-compacting"><svg viewBox="0 0 20 20" aria-hidden="true"><circle class="ring-track" cx="10" cy="10" r="7.5"/><circle class="ring-fill" cx="10" cy="10" r="7.5" stroke-dasharray="47.12" stroke-dashoffset="16"/></svg></span><span>${esc(t('正在压缩较早对话…'))}</span>`;
    el.hidden=false;return;
  }
  if(limit>0&&tokens>0){
    const ratio=Math.max(0,Math.min(1,tokens/limit)),pct=Math.min(100,Math.round(ratio*100));
    const offset=(47.12*(1-ratio)).toFixed(2);
    const tone=pct>=90||compressed?'is-crit':pct>=75?'is-high':'';
    el.innerHTML=`<span class="context-ring ${tone}" title="${esc(tr(`上下文已用 ${pct}%（${tokens.toLocaleString()} / ${limit.toLocaleString()} tokens）`,`Context used ${pct}% (${tokens.toLocaleString()} / ${limit.toLocaleString()} tokens)`))}"><svg viewBox="0 0 20 20" aria-hidden="true"><circle class="ring-track" cx="10" cy="10" r="7.5"/><circle class="ring-fill" cx="10" cy="10" r="7.5" stroke-dasharray="47.12" stroke-dashoffset="${offset}"/></svg></span><span>${pct}% · ${tokens.toLocaleString()} / ${limit.toLocaleString()}${compressed?esc(tr(' · 已压缩历史',' · Compacted')):''}</span>`;
    el.hidden=false;return;
  }
  if(compressed){
    el.innerHTML=`<span class="context-ring is-crit" title="${esc(tr('已压缩较早对话','Earlier conversation compacted'))}"><svg viewBox="0 0 20 20" aria-hidden="true"><circle class="ring-track" cx="10" cy="10" r="7.5"/><circle class="ring-fill" cx="10" cy="10" r="7.5" stroke-dasharray="47.12" stroke-dashoffset="9.42"/></svg></span><span>${esc(t('已压缩较早对话 · 原始消息完整保留'))}</span>`;
    el.hidden=false;return;
  }
  el.hidden=true;el.innerHTML='';
}
function renderToolActivity(label){
  window._toolActivityLabel=String(label||'');
  const el=$('#toolActivity');if(!el)return;
  if(!label){el.hidden=true;el.innerHTML='';return;}
  el.innerHTML=`<span class="context-ring is-compacting"><svg viewBox="0 0 20 20" aria-hidden="true"><circle class="ring-track" cx="10" cy="10" r="7.5"/><circle class="ring-fill" cx="10" cy="10" r="7.5" stroke-dasharray="47.12" stroke-dashoffset="16"/></svg></span><span>${esc(label)}</span>`;
  el.hidden=false;
}
async function openSession(id){renderToolActivity('');const seq=++sessionSequence;++settingsSequence;saveDraft();closeQuickPanel();const loaded=await api('session.get',id);if(seq!==sessionSequence)return;current=loaded;modelProvider=current.provider_id||'local';modelName=current.model||'';renderModels();loadAttachments();renderContextStatus({tokens:current.last_tokens||0,limit:current.last_limit||0,compressed:!!current.context});projectId=current.project_id;expandProject(projectId);settingsTab=null;$('#settingsView').hidden=true;if($('#roleplayView'))$('#roleplayView').hidden=true;$('#chatView').hidden=false;$('#prompt').value=drafts[id]||'';resizePrompt();renderHeader();renderMessages(true);renderSidebar();updateSend();await renderRoleplayBar(id);renderApprovalInline();api('preferences.save',{lastSession:id}).catch(()=>{});}
async function newChat(options={}){const selection=[modelProvider,modelName];const id=await api('session.create',{projectId:options.projectId||null,sectionId:options.sectionId||null});await api('session.model',{id,providerId:selection[0],model:selection[1]});showArchive=false;await refresh();await openSession(id);$('#prompt').focus();}
// Markdown/TeX/card renderer extracted to markdown-renderer.js
const thinkingMeta=new Map();
function thinkingLabel(m){
  const meta=thinkingMeta.get(m.id);
  const isThinking=m.status==='streaming'&&!m.content;
  if(isThinking){
    const sec=meta?((Date.now()-meta.start)/1000).toFixed(1):'0.0';
    return `<span class="think-dot"></span>${esc(tr(`正在思考… ${sec}s`,`Thinking… ${sec}s`))}`;
  }
  if(meta?.duration)return esc(tr(`已思考 ${meta.duration}s`,`Thought for ${meta.duration}s`));
  return esc(t('思考过程'));
}
function isThinkOpen(m){
  const meta=thinkingMeta.get(m.id);
  if(meta&&meta.userToggled!==undefined)return meta.userToggled;
  return m.status==='streaming'&&!m.content;
}
function welcomeHtml(){
  const project=state.projects.find(p=>p.id===current?.project_id);
  const h=new Date().getHours();
  const greet=h<6?tr('夜深了，慢慢写','Working late'):h<12?t('早上好'):h<18?t('下午好'):t('晚上好');
  if(project){
    const pColor=/^#[0-9a-f]{6}$/i.test(project.color)?project.color:'#d97757';
    const starters=[tr('帮我梳理这一步的思路','Help me think through this step'),tr('检索本地资料或附件并总结','Search local files or attachments and summarize'),tr('直接开始起草内容','Start drafting right away')];
    return `<div class="welcome"><div class="welcome-project-badge" style="--p-color:${pColor}">${projectSymbol(project,26)}</div><div class="welcome-eyebrow">${esc(t('项目工作区'))}</div><h1>${esc(project.name)}</h1><p>${esc(project.instructions?t('已挂载项目指令，直接输入即可开始。'):t('属于此项目的新对话，所有记录自动归档。'))}</p><div class="welcome-prompts">${starters.map((s,i)=>`<button type="button" data-starter="${esc(s)}">${icon(['message-square','file-text','folder'][i],16)}${esc(s)}${icon('chevron-right',13)}</button>`).join('')}</div></div>`;
  }
  const starters=[t('联网深挖一个最新话题'),t('拖入长文档并提炼要点'),t('帮我润色一段文字')];
  return `<div class="welcome"><div class="welcome-symbol">${brandIcon}</div><div class="welcome-eyebrow">${esc(t('熟练度系统 · 本地工作台'))}</div><h1>${esc(greet)}</h1><p>${esc(tr('今天想从哪里开始？','What would you like to work on?'))}</p><div class="welcome-prompts">${starters.map((s,i)=>`<button type="button" data-starter="${esc(s)}">${icon(['globe','file-text','message-square'][i],16)}${esc(s)}${icon('chevron-right',13)}</button>`).join('')}</div></div>`;
}
function updateLiveDrawingCard(card,sourceCard){
  const kind=sourceCard.dataset.liveKind||card.dataset.liveKind||'html';
  const len=sourceCard.dataset.liveLen||'0';
  const b64=sourceCard.dataset.liveB64||'';
  const hasBody=sourceCard.querySelector('.live-stage')?.dataset.hasBody==='1';
  const metaEl=card.querySelector('.live-meta');
  if(metaEl)metaEl.textContent=tr(`实时绘制中（${len} 字）`,`Drawing live (${len} chars)`);
  const titleSrc=sourceCard.querySelector('.html-artifact-title')?.textContent;
  const codeEl=card.querySelector('.html-artifact-code code');
  const raw=b64?decodeURIComponent(escape(atob(b64))):'';
  if(codeEl&&raw)codeEl.textContent=raw;
  if(!hasBody)return;
  const now=Date.now();
  const last=Number(card.dataset.lastPaint||0);
  if(last&&now-last<650)return;
  card.dataset.lastPaint=String(now);
  const ph=card.querySelector('.live-canvas-placeholder');
  const frame=card.querySelector('.html-artifact-frame');
  const svgBox=card.querySelector('.svg-canvas');
  if(kind==='svg'&&svgBox){
    const m=raw.match(/<svg[\s>][\s\S]*/i);
    if(m){
      const safeSvg=sanitizeSvgClient(m[0].replace(/<[^>]*$/,'')+(m[0].includes('</svg>')?'':'</svg>'));
      svgBox.innerHTML=safeSvg;
      svgBox.hidden=false;
      if(ph)ph.hidden=true;
    }
  }else if(frame){
    frame.setAttribute('srcdoc',buildLiveHtmlPreview(raw));
    frame.hidden=false;
    if(ph)ph.hidden=true;
  }
}
function bindModelPreview(button){
  const file=button.dataset.previewFile;
  const card=button.closest('.tool-file-card');
  if(!card||!/\.(glb|obj)$/i.test(file)||card.querySelector('.model-stage'))return;
  card.classList.add('model-card');
  const stage=document.createElement('div');
  stage.className='model-stage';
  stage.textContent=tr('加载模型…','Loading model…');
  card.prepend(stage);
  button.textContent=tr('放大','Expand');
  const observer=new IntersectionObserver(async entries=>{
    if(!entries.some(e=>e.isIntersecting))return;
    observer.disconnect();
    try{
      const data=await api('tool.previewFile',file);
      if(!stage.isConnected)return;
      if(data?.kind!=='glb'||!data.html)throw Error();
      const frame=document.createElement('iframe');
      frame.title=button.dataset.previewName||'3D';
      frame.setAttribute('sandbox','allow-scripts');
      frame.srcdoc=data.html;
      stage.replaceChildren(frame);
    }catch{
      stage.textContent=tr('无法加载模型，请检查文件','Model unavailable');
    }
  });
  observer.observe(stage);
}
function bindContentActions(scope){
  if(!scope)return;
  scope.querySelectorAll('[data-preview-local]').forEach(img=>{img.onerror=()=>img.closest('.tool-image-card')?.remove();img.onclick=()=>form(tr('图片预览','Image Preview'),'<img class="image-preview" src="'+esc(img.src)+'" alt="'+esc(t('生成图片'))+'">',async()=>{},t('关闭'));});
  scope.querySelectorAll('[data-preview-file]').forEach(bindModelPreview);
  scope.querySelectorAll('[data-preview-file]').forEach(b=>b.onclick=guarded(()=>openFilePreview(b.dataset.previewFile,b.dataset.previewName)));
  scope.querySelectorAll('[data-open-file]').forEach(b=>b.onclick=guarded(()=>/\.(obj|glb)$/i.test(b.dataset.openFile)?openFilePreview(b.dataset.openFile,b.dataset.openFile.split(/[\\/]/).pop()):api('tool.openFile',b.dataset.openFile)));
  scope.querySelectorAll('[data-save-file]').forEach(b=>b.onclick=guarded(()=>api('tool.saveFile',b.dataset.saveFile)));
  scope.querySelectorAll('[data-open-folder]').forEach(b=>b.onclick=guarded(()=>api('tool.showInFolder',b.dataset.openFolder)));
  scope.querySelectorAll('[data-refine-image]').forEach(b=>b.onclick=guarded(async()=>{
    const id=current?.id;if(!id)return;
    b.disabled=true;renderToolActivity(tr('正在准备高清精修…','Preparing Hi-Res Fix…'));
    try{
      await api('tool.refineImage',{imagePath:b.dataset.refineImage,sessionId:id});
      const updated=await api('session.get',id);
      if(current?.id===id){current=updated;renderMessages(true);}
    }finally{b.disabled=false;if(current?.id===id)renderToolActivity('');}
  }));
  scope.querySelectorAll('[data-image-meta]').forEach(b=>b.onclick=guarded(async()=>{
    const meta=await api('tool.imageMeta',b.dataset.imageMeta);
    if(!meta||meta.missing){notify(tr('该图片未记录生成参数','No generation metadata recorded for this image'));return;}
    const lorasHtml=Array.isArray(meta.loras)&&meta.loras.length?meta.loras.map(l=>`${esc(l.name)} (${l.weight})`).join(isEn()?', ':'、'):tr('无','None');
    const resText=meta.hires?`${meta.baseWidth}×${meta.baseHeight} → ${meta.width}×${meta.height}${tr('（放大+重绘）',' (Hi-Res Fix)')}`:(meta.upscaled?`${meta.width}×${meta.height}${tr('（超分放大）',' (Upscaled)')}`:`${meta.width}×${meta.height}`);
    const body=`<div class="image-meta-grid" style="display:grid;gap:8px;font-size:12.5px">
      <div><strong>${esc(tr('基模：','Checkpoint: '))}</strong>${esc(meta.model||t('默认'))}</div>
      <div><strong>${esc(tr('分辨率：','Resolution: '))}</strong>${esc(resText)}</div>
      <div><strong>${esc(tr('采样参数：','Sampling: '))}</strong>${esc(meta.sampler||'-')} · ${esc(meta.steps)} ${esc(tr('步','steps'))} · CFG ${esc(meta.cfg)} · Clip Skip ${esc(meta.clipSkip||2)} · Seed ${esc(meta.seed??-1)}</div>
      <div><strong>LoRA${tr('：',': ')}</strong>${lorasHtml}</div>
      <div><strong>${esc(tr('正向 Prompt：','Prompt: '))}</strong><pre class="approval-detail" style="margin-top:4px">${esc(meta.prompt||'')}</pre></div>
      <div><strong>${esc(tr('反向 Negative：','Negative: '))}</strong><pre class="approval-detail" style="margin-top:4px">${esc(meta.negativePrompt||'')}</pre></div>
    </div>`;
    form(t('生图参数记录'),body,async()=>{
      if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(meta.prompt||'');notify(tr('已复制正向 Prompt','Prompt copied'));}
    },tr('复制 Prompt','Copy Prompt'));
  }));
  scope.querySelectorAll('[data-full-svg]').forEach(b=>b.onclick=()=>{
    const svg=decodeURIComponent(escape(atob(b.dataset.fullSvg)));
    let dlg=document.getElementById('svgFullDialog');
    if(!dlg){dlg=document.createElement('dialog');dlg.id='svgFullDialog';dlg.className='html-full-dialog';document.body.appendChild(dlg);}
    dlg.innerHTML=`<div class="html-full-head"><span>${esc(t("矢量图全屏预览"))}</span><button type="button" id="closeSvgFull">${esc(t("关闭"))}</button></div><div class="svg-full-body"><img alt="SVG" style="max-width:100%;height:auto" src="data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(sanitizeSvgClient(svg))))}"></div>`;
    dlg.querySelector('#closeSvgFull').onclick=()=>dlg.close();
    if(!dlg.open)dlg.showModal();
  });
  scope.querySelectorAll('[data-copy-svg]').forEach(b=>b.onclick=guarded(async()=>{await navigator.clipboard.writeText(decodeURIComponent(escape(atob(b.dataset.copySvg))));notify(t('已复制 SVG 源码'));}));
  scope.querySelectorAll('[data-save-svg]').forEach(b=>b.onclick=()=>{const svg=decodeURIComponent(escape(atob(b.dataset.saveSvg)));const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));a.download='vector-'+Date.now()+'.svg';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);});
  scope.querySelectorAll('.html-artifact-card').forEach(card=>{
    const stage=card.querySelector('.live-stage')||card.querySelector('.html-artifact-frame'),codeEl=card.querySelector('.html-artifact-code');
    card.querySelectorAll('[data-html-mode]').forEach(btn=>btn.onclick=()=>{
      const isCode=btn.dataset.htmlMode==='code';
      card.querySelectorAll('[data-html-mode]').forEach(x=>x.classList.toggle('is-active',x===btn));
      if(stage)stage.hidden=isCode;if(codeEl)codeEl.hidden=!isCode;
    });
    if(card.classList.contains('is-live-drawing'))updateLiveDrawingCard(card,card);
  });
  scope.querySelectorAll('[data-html-save]').forEach(b=>b.onclick=()=>{
    const html=decodeURIComponent(escape(atob(b.dataset.htmlSave)));
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));a.download='preview-'+Date.now()+'.html';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);notify(tr('已导出 .html 文件','Exported .html file'));
  });
  scope.querySelectorAll('[data-html-full]').forEach(b=>b.onclick=()=>{
    const card=b.closest('.html-artifact-card');if(!card)return;
    const entering=!card.classList.contains('is-fullscreen');
    document.querySelectorAll('.html-artifact-card.is-fullscreen').forEach(c=>{
      if(c!==card){c.classList.remove('is-fullscreen');const ob=c.querySelector('[data-html-full]');if(ob)ob.textContent=t('全屏');}
    });
    card.classList.toggle('is-fullscreen',entering);
    b.textContent=entering?tr('退出全屏','Exit Fullscreen'):t('全屏');
    if(entering){
      const prevBtn=card.querySelector('[data-html-mode="preview"]');
      const stage=card.querySelector('.live-stage')||card.querySelector('.html-artifact-frame');
      const codeEl=card.querySelector('.html-artifact-code');
      if(prevBtn&&stage&&stage.hidden){
        card.querySelectorAll('[data-html-mode]').forEach(x=>x.classList.toggle('is-active',x===prevBtn));
        stage.hidden=false;if(codeEl)codeEl.hidden=true;
      }
      card.querySelector('.html-artifact-frame')?.focus();
    }
  });  paintIcons(scope);
}
function showWebImages(m){
  const host=document.querySelector('[data-message="'+CSS.escape(m.id)+'"]');
  if(!host||!m.web_images||m.web_images==='[]')return;
  let rows;
  try{rows=JSON.parse(m.web_images);}catch{return;}
  if(!Array.isArray(rows))return;
  host.querySelector('.web-images')?.remove();
  const grid=document.createElement('div');
  grid.className='web-images';
  grid.setAttribute('aria-label',tr('网络参考图','Web references'));
  for(const row of rows.slice(0,4)){
    try{
      const source=new URL(row.url);
      if(!['https:','http:'].includes(source.protocol)||!/^https:\/\/ts\d+\.mm\.bing\.net\/th\?/.test(row.thumb))continue;
      const b=document.createElement('button'),img=new Image(),caption=document.createElement('span');
      b.type='button';b.title=row.title;img.alt=row.title;img.referrerPolicy='no-referrer';img.loading='lazy';
      img.onerror=()=>b.remove();
      img.onload=()=>{
        const short=Math.min(img.naturalWidth,img.naturalHeight);
        if(short<96||Math.max(img.naturalWidth,img.naturalHeight)>short*4)b.remove();
      };
      img.src=row.thumb;
      caption.textContent=tr('参考图 · ','Web · ')+source.hostname.replace(/^www\./,'')+' ↗';
      b.append(img,caption);b.onclick=guarded(()=>api('reference.open',source.href));
      grid.append(b);
    }catch{}
  }
  host.querySelector('.content')?.before(grid);
}
let gameRender=0;
async function attachGames(session,version){
 const replies=session.messages.filter(m=>m.role==='assistant');
 if(!replies.length)return;
 const games=await api('game.list',session.id);
 if(version!==gameRender||current?.id!==session.id)return;
 const scroll=$('#messageScroll'),bottom=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<100;
 for(const game of games){
  const reply=replies.findLast(m=>m.created<=game.created)||replies[0];
  const article=document.querySelector(`article[data-message="${reply.id}"]`);
  if(!article)continue;
  const card=document.createElement('div');
  card.className='tool-file-card';
  card.innerHTML=`<span class="tool-file-name">${esc(game.name)} <small class="model-badge">Godot</small></span><div class="tool-file-actions"><button type="button" class="primary-mini">${tr('启动游戏','Play')}</button><button type="button">${tr('所在文件夹','Show in folder')}</button></div>`;
  const [play,folder]=card.querySelectorAll('button');
  play.onclick=guarded(async()=>{
   play.disabled=true;
   try{await api('game.launch',{id:session.id,file:game.file})}finally{play.disabled=false}
  });
  folder.onclick=guarded(()=>api('tool.showInFolder',game.file));
  article.querySelector('.content').after(card);
 }
 if(bottom)scroll.scrollTop=scroll.scrollHeight;
}
function renderMessages(forceBottom=false){
  const version=++gameRender;
  const scroll=$('#messageScroll'),bottom=forceBottom||scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<100;
  if(!current&&projectId){$('#messages').innerHTML=projectLandingHtml();bindProjectLanding();return;}const messages=current?.messages||[];
  $('#messages').innerHTML=messages.length?messages.map(m=>`<article class="message ${m.role}" data-message="${m.id}">${m.role==='assistant'?`<div class="assistant-heading"><span>${esc(t("熟练度系统"))}</span>${m.model?`<span class="message-model" title="${esc(tr("生成该回复时使用的模型","Model used for this reply"))}">${esc(m.model)}</span>`:''}</div>`:''}${m.reasoning?`<details class="think-block ${m.status==='streaming'&&!m.content?'is-thinking':''}" data-think-id="${m.id}" ${isThinkOpen(m)?'open':''}><summary><span class="think-chevron">${icon('chevron-right',13)}</span><span class="think-label">${thinkingLabel(m)}</span></summary><div class="think-body">${esc(m.reasoning)}</div></details>`:""}${messageAttachments(m)}<div class="content">${m.role==='user'?esc(m.content):(m.content&&!(m.status==='error'&&String(m.content).startsWith('[error] ')))?markdown(m.content):m.status==='done'&&m.reasoning?`<span class="missing-answer">${esc(t("模型只返回了思考过程，未提供正文。请关闭思考后重试。"))}</span>`:m.status==='streaming'?`<span class="pending">${esc(pendingLabel(m))}</span>`:''}</div>${m.status==='error'?`<div class="error-message">${esc(m.error||(String(m.content||'').startsWith('[error] ')?String(m.content).slice(8):t('生成失败，请打开「模型管理 → 运行日志」查看原因，或重新发送消息。')))}</div>`:''}${m.status==='interrupted'?`<div class="item-sub">${esc(t("已停止生成"))}</div>`:''}${(m.content||m.status==='error'||m.status==='interrupted')?`<div class="message-tools">${(m.content&&!(m.status==='error'&&String(m.content).startsWith('[error] ')))?`<button data-copy="${m.id}">${icon('copy',12)}${esc(t("复制"))}</button>`:''}${m.role==='assistant'&&m.status!=='streaming'&&!state.active.includes(current.id)?`<button data-fork="${m.id}">${esc(tr('从此分支','Branch here'))}</button>`:''}${(m.role==='assistant'&&m.id===messages.at(-1)?.id&&m.status!=='streaming')?`<button data-retry="${m.id}">${icon('rotate-ccw',12)}${esc(t("重试"))}</button>`:''}</div>`:""}</article>`).join(''):welcomeHtml();
  if(messages.length)attachGames(current,version).catch(e=>console.warn(e));
  for(const m of messages)if(m.web_images)showWebImages(m);
  document.querySelectorAll('[data-starter]').forEach(b=>b.onclick=()=>{$('#prompt').value=b.dataset.starter+(isEn()?': ':'：');resizePrompt();saveDraft();updateSend();$('#prompt').focus();});
  document.querySelectorAll('[data-think-id]').forEach(d=>{
    d.ontoggle=()=>{const meta=thinkingMeta.get(d.dataset.thinkId)||{};meta.userToggled=d.open;thinkingMeta.set(d.dataset.thinkId,meta);};
    if(d.open&&d.classList.contains('is-thinking')){const b=d.querySelector('.think-body');if(b)b.scrollTop=b.scrollHeight;}
  });
  document.querySelectorAll('[data-fork]').forEach(b=>b.onclick=guarded(async()=>{
    const id=current.id;
    b.disabled=true;
    try{
      const child=await api('session.fork',{id,messageId:b.dataset.fork});
      await refresh();
      if(current?.id===id)await openSession(child);
    }finally{b.disabled=false;}
  }));
  document.querySelectorAll('[data-copy]').forEach(b=>b.onclick=guarded(async()=>{await navigator.clipboard.writeText(current.messages.find(m=>m.id===b.dataset.copy).content);notify(t('已复制'));}));document.querySelectorAll('[data-retry]').forEach(b=>b.onclick=guarded(async()=>{if(!current||state.active.includes(current.id))return;const idx=(current.messages||[]).findIndex(x=>x.id===b.dataset.retry);const prevUser=[...(current.messages||[]).slice(0,idx)].reverse().find(x=>x.role==='user');if(!prevUser)return;const text=String(prevUser.content||'').trim();const atts=(prevUser.attachments||[]).map(a=>typeof a==='string'?a:a?.id).filter(Boolean);if(!text&&!atts.length)return;await api('chat.send',{sessionId:current.id,text,attachments:atts,providerId:modelProvider,model:modelName,webSearchForced});}));document.querySelectorAll('[data-preview-image]').forEach(b=>b.onclick=guarded(async()=>{const image=await api('attachment.preview',b.dataset.previewImage);form(tr('图片预览','Image Preview'),'<img class="image-preview" src="'+esc(image)+'" alt="'+esc(tr('图片附件','Image attachment'))+'">',async()=>{},t('关闭'));}));
  bindContentActions($('#messages'));if(bottom)scroll.scrollTop=scroll.scrollHeight;if($('#scrollBottomBtn')&&(!current||settingsTab))$('#scrollBottomBtn').hidden=true;
}
function pendingLabel(m){
  if(!m.waitStarted)m.waitStarted=m.created||Date.now();
  const seconds=Math.max(0,Math.floor((Date.now()-m.waitStarted)/1000));
  return tr('正在等待模型回复…','Waiting for the model…')+' ('+seconds+tr(' 秒','s')+')';
}
setInterval(()=>{
  if(!current||!state.active.length)return;
  for(const m of current.messages||[]){
    if(m.status==='streaming'&&!m.content&&!m.reasoning){
      const el=document.querySelector('[data-message="'+m.id+'"] .pending');
      const label=pendingLabel(m);if(el&&el.textContent!==label)el.textContent=label;
    }
    if(m.status==='streaming'&&m.reasoning&&!m.content){
      const el=document.querySelector(`[data-think-id="${m.id}"] .think-label`);
      if(el)el.innerHTML=thinkingLabel(m);
    }
  }
},200);
function resizePrompt(){const el=$('#prompt');el.style.height='auto';el.style.height=Math.min(150,Math.max(62,el.scrollHeight))+'px';positionQuickPanel();}
const stoppingSessions=new Set(),preparingSends=new Set();
async function stopGeneration(id){
  if(stoppingSessions.has(id))return;
  stoppingSessions.add(id);
  updateSend();
  if(preparingSends.has(id))return;
  try{
    const stopped=await api('chat.stop',id);
    if(stopped===false){
      stoppingSessions.delete(id);
      await refresh();
      updateSend();
    }
  }catch(error){
    stoppingSessions.delete(id);
    updateSend();
    throw error;
  }
}
function updateSend(){
const permission=$('#toolPermission');
const readonly=state.preferences.builtinTools?.mode==='readonly';
permission.textContent=readonly?t('只读'):t('执行');
permission.setAttribute('aria-pressed',String(readonly));
permission.classList.toggle('active',readonly);
permission.title=readonly?tr('当前为只读模式（仅允许查询与读取，点击切回执行）','Read-only mode (query & read only; click to switch to Execute)'):tr('当前为执行模式（允许运行脚本与工具，点击切为只读）','Execute mode (scripts & tools allowed; click to switch to Read-only)');
permission.disabled=state.active.includes(current?.id);const busy=state.active.includes(current?.id);const sendButton=$('#send'),stopping=stoppingSessions.has(current?.id);
const mode=busy?'square':'arrow-up';
if(sendButton.dataset.mode!==mode){
  sendButton.dataset.mode=mode;
  sendButton.innerHTML=icon(mode,busy?13:18);
  sendButton.classList.toggle('stop',busy);
}
sendButton.setAttribute('aria-label',stopping?tr('正在停止…','Stopping…'):busy?t('停止生成'):t('发送消息'));
sendButton.disabled=stopping||!busy&&((!$('#prompt').value.trim()&&!draftAttachments.length)||uploadingAttachments>0);$('#modelSelect').disabled=busy;$('#refreshComposerModels').disabled=busy;if($('#loraSelect'))$('#loraSelect').disabled=busy;if($('#mountModelBtn'))$('#mountModelBtn').disabled=busy||mountPending;const status=$('#composerStatus');
  status.textContent=stopping?tr('正在停止…','Stopping…'):'';
  renderTurnControls(busy,stopping);
  const saved=current?.task;
  const hasRealTask=saved&&(saved.pending?.length||(saved.files?.length>0)||['interrupted','paused','error'].includes(saved.status));const task=hasRealTask&&(saved.visible??(saved.steps?.length>=2||['interrupted','paused','error'].includes(saved.status)))?saved:null;
  const progress=$('#taskProgress');
  if(!progress)return;
  progress.hidden=!task||busy;
  if(progress.task===task)return;
  progress.task=task;
  progress.replaceChildren();
  if(task){
    const label=document.createElement('strong');
    label.textContent=({running:tr('进行中','Running'),interrupted:tr('已中断','Interrupted'),paused:tr('待继续','Paused'),error:tr('出错','Error'),done:t('已完成')})[task.status]||tr('任务进度','Task Progress');
    const count=document.createElement('span');
    count.textContent=tr('改动文件 '+task.files.length+' 个',task.files.length+' files modified');
    const list=document.createElement('ul');
    for(const item of task.pending||[]){const li=document.createElement('li');li.textContent=item;list.append(li);}
    const clear=document.createElement('button');
    clear.type='button';clear.textContent=tr('清空进度','Clear Progress');
    clear.onclick=guarded(async()=>{const id=current.id;await api('task.clear',id);if(current?.id===id){current.task=null;updateSend();}});
    progress.replaceChildren(label,count,list,clear);
    if(task.status!=='done'){
      const resume=document.createElement('button');
      resume.type='button';
      resume.textContent=tr('继续任务','Resume Task');
      resume.onclick=guarded(()=>send(true));
      progress.append(resume);
    }
  }
}
$('#toolPermission').onclick=guarded(async()=>{const toReadonly=state.preferences.builtinTools?.mode!=='readonly';const next={...state.preferences.builtinTools,mode:toReadonly?'readonly':'execute'};await api('preferences.save',{builtinTools:next});state.preferences.builtinTools=next;updateSend();notify(toReadonly?tr('已切换为只读模式（禁止写删与修改）','Switched to Read-only mode (writes disabled)'):tr('已切换为执行模式','Switched to Execute mode'));});
async function send(resume=false){resume=resume===true;if(state.active.includes(current?.id))return stopGeneration(current.id);if(uploadingAttachments)return;const text=$('#prompt').value.trim(),files=[...draftAttachments],selection=[modelProvider,modelName];if(!resume&&!text&&!files.length)return;if(!current){await newChat({projectId});[modelProvider,modelName]=selection;renderModels();}const id=current.id;state.active.push(id);preparingSends.add(id);updateSend();try{
  if(typeof flushRoleplayBarSave==='function')await flushRoleplayBarSave();
  preparingSends.delete(id);
  if(stoppingSessions.delete(id)){state.active=state.active.filter(x=>x!==id);return;}
  await api('chat.send',{sessionId:id,text,resume,attachments:resume?[]:files.map(a=>a.id),providerId:modelProvider,model:modelName,webSearchForced});if(!resume){$('#prompt').value='';drafts[id]='';draftAttachments=[];saveAttachments();renderAttachments();localStorage.setItem('proficiency.drafts',JSON.stringify(drafts));resizePrompt();}if(current?.id===id){
  const prevMsgs=new Map((current.messages||[]).map(m=>[m.id,m]));
  const fresh=await api('session.get',id);
  if(current?.id===id){
    for(const fm of (fresh.messages||[])){
      const pm=prevMsgs.get(fm.id);
      if(pm&&fm.status==='streaming'){
        if((pm.content||'').length>(fm.content||'').length)fm.content=pm.content;
        if((pm.reasoning||'').length>(fm.reasoning||'').length)fm.reasoning=pm.reasoning;
      }
    }
    current=fresh;
    renderMessages(true);
  }
}await refresh();renderHeader();}catch(e){preparingSends.delete(id);stoppingSessions.delete(id);$('#prompt').value=text;draftAttachments=files;saveAttachments();renderAttachments();state.active=state.active.filter(x=>x!==id);saveDraft();throw e;}finally{updateSend();}}
workspace.onStream(guarded(async e=>{
  if(e.type==='window-state'){document.body.classList.toggle('is-maximized',e.maximized);return;}
  if(e.type==='web-images'){
    const m=current?.messages.find(x=>x.id===e.answerId);
    if(m){m.web_images=JSON.stringify(e.rows);showWebImages(m);}
    return;
  }
  if(e.type==='digesting'&&current?.id===e.sessionId){const fileTag=e.fileTotal>1?`（文件 ${e.fileIndex}/${e.fileTotal}）`:'';const label=e.phase==='reading'?`正在读取并解析附件${fileTag}…`:`正在整理附件内容${fileTag}…`;renderToolActivity(label);return;}
  if(e.type==='notice'){if(current?.id===e.sessionId)notify(e.label);return;}
  if(e.type==='tool-approval'){showToolApproval(e);return;}
  if(e.type==='tool-status'&&current?.id===e.sessionId){if(e.tokens>0&&current.last_limit&&current.last_tokens!==e.tokens){current.last_tokens=e.tokens;renderContextStatus({tokens:e.tokens,limit:current.last_limit,compressed:!!current.context});}renderToolActivity(t(e.label||'')+(e.detail||''));return;}
  if(e.type==='compacting'&&current?.id===e.sessionId){renderContextStatus({compacting:true});}
  if(e.type==='context'&&current?.id===e.sessionId){if(current){current.last_tokens=e.tokens;current.last_limit=e.limit;}renderContextStatus({tokens:e.tokens,limit:e.limit,compressed:e.compressed});}
  if(e.type==='queue-error'){notify(e.error);return;}
  if(e.type==='begin'&&!state.active.includes(e.sessionId))state.active.push(e.sessionId);
  if(e.type==='begin'&&e.queued&&current?.id===e.sessionId){
    const fresh=await api('session.get',e.sessionId);
    if(current?.id!==e.sessionId||!state.active.includes(e.sessionId))return;
    const live=current.messages.find(m=>m.id===e.answerId);
    if(live&&live.content)fresh.messages=fresh.messages.map(m=>m.id===e.answerId?live:m);
    current=fresh;renderMessages(true);updateSend();return;
  }
  if(e.type==='delta'&&stoppingSessions.has(e.sessionId))return;
  if(e.type==='delta'&&current?.id===e.sessionId){
    let m=current.messages.find(m=>m.id===e.answerId);
    if(!m){m={id:e.answerId,role:'assistant',status:'streaming',model:(modelName||'').replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'')};current.messages.push(m);}
    const meta=thinkingMeta.get(e.answerId)||{};
    if(e.reasoning&&!meta.start)meta.start=Date.now();
    const justFinishedThink=!!(e.content&&meta.start&&!meta.duration);
    if(justFinishedThink){meta.duration=((Date.now()-meta.start)/1000).toFixed(1);if(meta.userToggled===undefined)meta.userToggled=false;}
    thinkingMeta.set(e.answerId,meta);
    Object.assign(m,{content:e.content,reasoning:e.reasoning});
    const article=document.querySelector(`article[data-message="${e.answerId}"]`);
    if(!article){renderMessages();}
    else{
      if(justFinishedThink)m._justFinishedThink=true;
      if(!window._streamPaintQueue)window._streamPaintQueue=new Map();
      window._streamPaintQueue.set(e.answerId,{m,meta,sessionId:e.sessionId});
      if(!window._streamPaintRaf){
        window._streamPaintRaf=requestAnimationFrame(()=>{
          window._streamPaintRaf=0;
          const batch=[...window._streamPaintQueue.values()];
          window._streamPaintQueue.clear();
          for(const item of batch){
            if(current?.id!==item.sessionId)continue;
            const bm=item.m,bmeta=item.meta,bArt=document.querySelector(`article[data-message="${bm.id}"]`);
            if(!bArt)continue;
            const scroll=$('#messageScroll'),nearBottom=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<100;
            if(bm.reasoning){
              let d=bArt.querySelector(`[data-think-id="${bm.id}"]`);
              if(!d){renderMessages();continue;}
              d.classList.toggle('is-thinking',!bm.content);
              if(bm._justFinishedThink&&bmeta.userToggled===false){d.open=false;bm._justFinishedThink=false;}
              const lbl=d.querySelector('.think-label');if(lbl)lbl.innerHTML=thinkingLabel(bm);
              const body=d.querySelector('.think-body');
              if(body){
                const sel=window.getSelection();
                const selInThink=!!(sel&&!sel.isCollapsed&&body.contains(sel.anchorNode));
                const stick=!selInThink&&(body.scrollHeight-body.scrollTop-body.clientHeight<48);
                const cur=body.firstChild?.nodeType===3?body.firstChild.data:'';
                if(body.childNodes.length===1&&body.firstChild.nodeType===3&&bm.reasoning.startsWith(cur)){
                  const extra=bm.reasoning.slice(cur.length);
                  if(extra)body.firstChild.appendData(extra);
                }else if(!selInThink){
                  body.textContent=bm.reasoning;
                }
                if(stick&&!bm.content)body.scrollTop=body.scrollHeight;
              }
            }
            if(bm.content&&window._toolActivityLabel&&/整理回答|整理附件/.test(window._toolActivityLabel))renderToolActivity('');
            const cEl=bArt.querySelector('.content');
            const selAll=window.getSelection();
            const hasSel=!!(selAll&&!selAll.isCollapsed);
            const selInContent=!!(cEl&&(window._selectingMsg||(hasSel&&(cEl.contains(selAll.anchorNode)||cEl.contains(selAll.focusNode)))));
            const nextHtml=bm.content?markdown(bm.content):'<span class="pending">正在生成…</span>';
            if(cEl&&cEl.dataset.lastHtml!==nextHtml){
              patchStreamingBlocks(cEl,nextHtml,selInContent?selAll:null);
            }
            if(nearBottom&&!selInContent&&!window._selectingMsg&&!(hasSel&&bArt.contains(selAll.anchorNode)))scroll.scrollTop=scroll.scrollHeight;
          }
        });
      }
    }
  }
  if(e.type==='delta')return;
  if(e.type==='answer-recovery'&&current?.id===e.sessionId)notify(tr('模型未返回正文，正在自动补答…','Model returned thinking only — auto-recovering answer…'));
  if(e.type==='done'){stoppingSessions.delete(e.sessionId);window._streamPaintQueue?.delete(e.answerId);clearSessionApprovals(e.sessionId);if(current?.id===e.sessionId)renderToolActivity('');if(current?.id===e.sessionId)renderContextStatus({tokens:current?.last_tokens||0,limit:current?.last_limit||0,compressed:!!current?.context});const meta=thinkingMeta.get(e.answerId);if(meta?.start&&!meta.duration){meta.duration=((Date.now()-meta.start)/1000).toFixed(1);if(meta.userToggled===undefined)meta.userToggled=false;thinkingMeta.set(e.answerId,meta);}state.active=state.active.filter(x=>x!==e.sessionId);if(current?.id===e.sessionId){const doneSession=await api('session.get',e.sessionId);if(current?.id===e.sessionId){current=doneSession;renderMessages();}}if(e.error)notify(e.error);await refresh();renderHeader();}updateSend();
}));
function form(title,fields,onSubmit,submit=t('保存')){dialogSubmit=onSubmit;$('#dialogTitle').textContent=title;$('#dialogFields').innerHTML=fields;$('#confirmDialog').textContent=submit;$('#formDialog').showModal();$('#dialogFields input, #dialogFields textarea')?.focus();}
const input=(name,label,value='',type='text')=>`<div class="field"><label for="field-${name}">${label}</label><input id="field-${name}" name="${name}" type="${type}" value="${esc(value)}" ${['name','title'].includes(name)?'required maxlength="120"':''}></div>`;
function confirmAction(title,text,fn){form(title,`<p class="settings-muted">${esc(text)}</p>`,fn,t('确认'));}
$('#dialogForm').onsubmit=guarded(async e=>{e.preventDefault();$('#confirmDialog').disabled=true;try{await dialogSubmit(Object.fromEntries(new FormData(e.target)));$('#formDialog').close();await refresh();renderHeader();}finally{$('#confirmDialog').disabled=false;}});
$('#closeDialog').onclick=$('#cancelDialog').onclick=()=>$('#formDialog').close();
async function projectForm(project){
  const [rpList,rpCur]=await Promise.all([api('roleplay.list').catch(()=>({cards:[]})),project?.id?api('roleplay.projectGet',project.id).catch(()=>null):Promise.resolve(null)]);
  const cards=rpList.cards||[],curLewd=Math.max(0,Math.min(5,Math.round(Number(rpCur?.lewdness??0)||0)));
  const rpTierOpts=(sel)=>[{v:0,l:tr('0 · 日常','0 · Casual')},{v:1,l:tr('1 · 阶段一','1 · Stage 1')},{v:2,l:tr('2 · 阶段二','2 · Stage 2')},{v:3,l:tr('3 · 阶段三','3 · Stage 3')},{v:4,l:tr('4 · 阶段四','4 · Stage 4')},{v:5,l:tr('5 · 阶段五','5 · Stage 5')}].map(tier=>`<option value="${tier.v}" ${sel===tier.v?'selected':''}>${esc(tier.l)}</option>`).join('');
  const cardOpts=(selId)=>`<option value="">${esc(t('不使用角色卡（普通项目）'))}</option>`+cards.map(c=>`<option value="${esc(c.id)}" ${selId===c.id?'selected':''}>${esc(c.name)}</option>`).join('');
  form(project?t('编辑项目'):t('新建项目'),
    input('name',t('项目名称'),project?.name)+projectIconFields(project)+
    `<div class="field"><label>${esc(t('关联文件夹'))}</label><div class="download-row"><input id="field-folder" name="folder" value="${esc(project?.folder||'')}" placeholder="${esc(tr('可选','Optional'))}"><button type="button" id="chooseFolder">${esc(t('选择'))}</button></div></div>`+
    `<div class="field"><label for="projectInstructions">${esc(t('项目指令'))}</label><textarea id="projectInstructions" name="instructions" placeholder="${esc(tr('为这个项目设置共同的背景和回答要求','Shared background and instructions for all chats in this project'))}">${esc(project?.instructions||'')}</textarea></div>`+
    `<div class="field" style="border-top:1px solid var(--border);padding-top:12px;margin-top:8px"><label>${esc(t('角色卡（支持拖入 SillyTavern PNG / JSON，精简人设无冗余背景）'))}</label><div id="rpDropzone" class="rp-dropzone" style="padding:12px;margin-bottom:8px">${esc(t('拖入 .png / .json 角色卡到此，或点击导入'))}</div><div class="download-row"><select id="rpProjectCard" name="rpCardId">${cardOpts(rpCur?.cardId||'')}</select><button type="button" id="rpDeleteCard">${esc(t('删卡'))}</button></div></div>`+
    `<div class="runtime-grid"><div class="field"><label for="rpUser">${esc(t('你的称呼 ({{user}})'))}</label><input id="rpUser" name="rpUserName" value="${esc(rpCur?.userName||t('你'))}"></div><div class="field"><label for="rpLewd">${esc(t('混乱度'))}</label><select id="rpLewd" name="rpLewdness">${rpTierOpts(curLewd)}</select></div></div><div class="field"><label for="rpPreset">${esc(t('社区预设提示词（可选，可粘贴 FF5 / FF6 Micro 等预设，支持 {{char}} {{user}} {{tension}}；留空用默认极简沉浸规则）'))}</label><textarea id="rpPreset" name="rpCustomPreset" rows="2" placeholder="${esc(tr('留空使用社区默认极简感官互动规则（无破甲）','Leave blank for default immersive preset'))}">${esc(rpCur?.customPreset||'')}</textarea></div>`,
    async values=>{
      const id=await api('project.save',{name:values.name,icon:values.icon,color:values.color,folder:values.folder,instructions:values.instructions,id:project?.id});
      await api('roleplay.projectSave',{projectId:id,cardId:values.rpCardId||'',userName:values.rpUserName||'你',lewdness:Number(values.rpLewdness??0),customPreset:values.rpCustomPreset||''});
      if(current?.project_id===id)await renderRoleplayBar(current.id);
      if(!project){await refresh();await openProject(id);}
    });
  bindProjectIconPicker();
  $('#chooseFolder').onclick=guarded(async()=>{const folder=await api('folder.choose');if(folder)$('#field-folder').value=folder;});
  const dz=$('#rpDropzone');
  const refreshCardSelect=async(pickId)=>{const d=await api('roleplay.list');cards.splice(0,cards.length,...(d.cards||[]));$('#rpProjectCard').innerHTML=cardOpts(pickId||$('#rpProjectCard').value);};
  dz.onclick=guarded(async()=>{const added=await api('roleplay.import',null);if(added?.length){await refreshCardSelect(added[0].id);notify(tr(`已导入角色卡：${added[0].name}`,`Imported character card: ${added[0].name}`));}});
  dz.ondragover=e=>{e.preventDefault();dz.classList.add('is-dragover');};
  dz.ondragleave=()=>dz.classList.remove('is-dragover');
  dz.ondrop=guarded(async e=>{
    e.preventDefault();dz.classList.remove('is-dragover');
    const f=e.dataTransfer?.files?.[0];if(!f)return;
    const buf=await f.arrayBuffer();let bin='';const bytes=new Uint8Array(buf);
    for(let i=0;i<bytes.length;i+=8192)bin+=String.fromCharCode(...bytes.subarray(i,i+8192));
    const added=await api('roleplay.import',{filename:f.name,base64:btoa(bin)});
    if(added?.length){await refreshCardSelect(added[0].id);notify(tr(`已导入角色卡：${added[0].name}`,`Imported character card: ${added[0].name}`));}
  });
  $('#rpDeleteCard').onclick=guarded(async()=>{const cid=$('#rpProjectCard').value;if(!cid)return;await api('roleplay.delete',cid);await refreshCardSelect('');notify(tr('已删除该角色卡','Character card deleted'));});
}
function menu(anchor,items){
  const el=$('#menu');
  el.innerHTML=items.map((i,n)=>{
    if(i==='-')return '<hr>';
    if(Array.isArray(i.children)){
      const sub=i.children.map((c,cn)=>`<button data-sub="${n}:${cn}" class="${c.active?'is-active':''}${c.danger?' danger':''}">${c.active?'✓ ':''}${esc(c.label)}</button>`).join('');
      return `<div class="menu-sub-wrap" data-index="${n}"><button class="menu-sub-trigger" type="button"><span>${esc(i.label)}</span><span class="menu-arrow">▸</span></button><div class="menu-sub" hidden>${sub||`<div class="menu-empty">${esc(t('暂无可选项'))}</div>`}</div></div>`;
    }
    return `<button data-index="${n}" class="${i.danger?'danger':''}">${esc(i.label)}</button>`;
  }).join('');
  el.hidden=false;
  const r=anchor.getBoundingClientRect();
  el.style.top=Math.max(8,Math.min(r.bottom+3,innerHeight-el.offsetHeight-8))+'px';
  el.style.left=Math.max(8,Math.min(r.left,innerWidth-el.offsetWidth-8))+'px';
  el.querySelectorAll(':scope > button[data-index]').forEach(b=>b.onclick=guarded(async()=>{el.hidden=true;await items[b.dataset.index].run();}));
  let closeSubTimer=null;
  const cancelCloseSub=()=>{if(closeSubTimer){clearTimeout(closeSubTimer);closeSubTimer=null;}};
  el.querySelectorAll('.menu-sub-wrap').forEach(wrap=>{
    const sub=wrap.querySelector('.menu-sub');
    const trigger=wrap.querySelector('.menu-sub-trigger');
    const showSub=()=>{
      cancelCloseSub();
      el.querySelectorAll('.menu-sub').forEach(s=>{if(s!==sub)s.hidden=true;});
      sub.hidden=false;
      sub.style.maxHeight=Math.max(120,Math.min(innerHeight-16,Math.floor(innerHeight*0.65)))+'px';
      const wr=wrap.getBoundingClientRect(),sr=sub.getBoundingClientRect();
      const targetLeft=(wr.right+sr.width>innerWidth-8)?Math.max(8,wr.left-sr.width+2):wr.right-2;
      const targetTop=Math.max(8,Math.min(wr.top-4,innerHeight-sr.height-8));
      sub.style.left=Math.round(targetLeft-wr.left)+'px';
      sub.style.top=Math.round(targetTop-wr.top)+'px';
    };
    const scheduleCloseSub=()=>{
      cancelCloseSub();
      closeSubTimer=setTimeout(()=>{sub.hidden=true;},240);
    };
    wrap.addEventListener('mouseenter',showSub);
    wrap.addEventListener('mouseleave',scheduleCloseSub);
    sub.addEventListener('mouseenter',cancelCloseSub);
    sub.addEventListener('mouseleave',scheduleCloseSub);
    trigger?.addEventListener('click',e=>{e.stopPropagation();if(sub.hidden)showSub();else{cancelCloseSub();sub.hidden=true;}});
    sub.querySelectorAll('button[data-sub]').forEach(sb=>sb.onclick=guarded(async()=>{
      cancelCloseSub();
      const [pi,ci]=sb.dataset.sub.split(':').map(Number);
      el.hidden=true;
      await items[pi].children[ci].run();
    }));
  });
}
document.addEventListener('pointerdown',e=>{if(!$('#menu').contains(e.target)&&!e.target.closest('[data-session-menu],[data-project-menu],[data-section-menu],#conversationMenu,#projectLandingMenu,#sidebarMenu,#toolsDockBtn'))$('#menu').hidden=true;});
window.addEventListener('resize',()=>{if($('#menu')&&!$('#menu').hidden)$('#menu').hidden=true;});
document.querySelector('.sidebar-scroll')?.addEventListener('scroll',()=>{if($('#menu')&&!$('#menu').hidden)$('#menu').hidden=true;},{passive:true});
function settingsFrame(tab,content){const title={vectors:tr('模型管理','Model management'),models:t('模型管理'),plugins:t('工具与生图'),roleplay:t('角色卡库'),general:tr('生成设置','Generation'),appearance:t('外观')}[tab]||tr('设置','Settings');return `<div class="settings-shell"><div class="settings-header"><div><span class="settings-eyebrow">${esc(t('工作区 / 设置'))}</span><h1>${esc(title)}</h1></div><div style="display:flex;align-items:center;gap:8px"><button type="button" data-lang-toggle style="padding:4px 10px;font-size:12px" title="${esc(t('界面语言'))}">${isEn()?'中文':'EN'}</button><span class="save-status" id="saveStatus">${icon('check',13)} ${esc(tab==='vectors'?tr('下次加载生效','Next model load'):tab==='models'?t('保存后应用'):t('自动保存'))}</span></div></div><nav class="settings-tabs">${[['models',t('模型')],['plugins',t('工具与生图')],['roleplay',t('角色卡')],['general',t('生成')],['appearance',t('外观')]].map(([id,label])=>`<button data-settings="${id}" class="${(tab==='vectors'?'models':tab)===id?'active':''}">${esc(label)}</button>`).join('')}</nav>${['models','vectors'].includes(tab)?`<nav class="model-pages"><button data-settings="models" class="${tab==='models'?'active':''}">${tr('模型配置','Configuration')}</button><button data-settings="vectors" class="${tab==='vectors'?'active':''}">${tr('控制向量','Control vectors')}</button></nav>`:''}${content}</div>`;}
async function settings(tab='models'){
  const selectedModel=settingsTab==='vectors'?$('#vfModel')?.value:tab==='vectors'?$('#runtimeModel')?.value:null;
  const sequence=++settingsSequence;
  if(tab==='providers')tab='models';
  saveDraft();closeQuickPanel();settingsTab=tab;$('#chatView').hidden=true;if($('#roleplayView'))$('#roleplayView').hidden=true;$('#settingsView').hidden=false;renderHeader();renderSidebar();
  if(tab==='general'){renderGenerationSettings();}else if(tab==='appearance'){renderAppearance();}else if(tab==='roleplay'){
    await renderRoleplaySettings(sequence);
    if(sequence!==settingsSequence)return;
  }else if(tab==='vectors'){
    await renderVectors(sequence,selectedModel);
    if(sequence!==settingsSequence)return;
  }else if(tab==='models'){
    const s=await api('runtime.status');if(sequence!==settingsSequence)return;window.runtimeState=s;
    $('#settingsView').innerHTML=settingsFrame(tab,`
      <div class="setting-panel">
        <div class="panel-head-row"><h3>${esc(t('当前本地模型'))}</h3><span id="runtimeStatus" class="status-label">${esc(runtimeStatusLabel(s))}</span></div>
        <div class="field"><label for="runtimeModel">${esc(t('模型'))}</label><select id="runtimeModel">${s.models.map(m=>`<option value="${esc(m.name)}" ${m.name===s.config.model?'selected':''}>${esc(m.name.replace(/-00001-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,''))}</option>`).join('')}</select></div>
        <div class="setting-row">
          <div><label for="visionSwitch">${esc(tr('视觉识别','Vision'))}</label>
            <div class="settings-muted" id="visionCapability"></div></div>
          <div id="visionToggle"><select id="visionSwitch" aria-label="${esc(tr('视觉识别','Vision'))}">
            <option value="off">${tr('关闭','Off')}</option>
            <option value="auto">${tr('按需','On demand')}</option>
            <option value="on">${tr('常驻','Always on')}</option>
          </select></div>
        </div>
        <div id="stemSettings" class="setting-row" hidden>
          <div><label for="stemScale">${esc(tr('Qwen4 理工增强','Qwen4'))} · STEM RFT v4</label>
            <div class="settings-muted">${esc(tr('本轮带图片时自动归零，纯文本时恢复。','Image turns use zero. Text turns restore this scale.'))}</div></div>
          <select id="stemScale">${[0.1,0.2,0.3,0.4,0.5,0.6,0.7,0.8,0.9,1].map(n=>`<option value="${n}">${n.toFixed(1)}</option>`).join('')}</select>
          <label class="toggle"><input id="stemEnabled" aria-label="STEM RFT v4" type="checkbox"><span></span></label>
        </div>
        <div class="field"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><label for="runtimeLora" style="margin:0">${esc(t('LoRA 适配器'))}</label><button id="importLoraInline" type="button" style="padding:3px 10px;font-size:12px">${esc(t('导入 LoRA'))}</button></div><div style="display:flex;gap:8px;align-items:center;margin-top:6px"><select id="runtimeLora" style="flex:1"><option value="">${esc(t('不使用 LoRA'))}</option></select><select id="runtimeLoraScale" title="${esc(tr('LoRA 权重系数（--lora-scaled）','LoRA scale factor (--lora-scaled)'))}" style="width:116px">${[0.4,0.5,0.6,0.7,0.8,0.9,1.0,1.2].map(v=>`<option value="${v}" ${Math.abs((s.config.loraScale??1)-v)<0.01?'selected':''}>${esc(tr('权重 '+v.toFixed(1),'Weight '+v.toFixed(1)))}</option>`).join('')}</select></div></div>

        <div class="field">
          <label for="runtimeKv">KV Cache</label>
          <select id="runtimeKv">${[['auto',tr('自动','Auto')],['q8_0','K q8_0 / V q8_0'],['k8v4','K q8_0 / V q4_0'],['q4_0','K q4_0 / V q4_0']].map(([id,label])=>`<option value="${id}" ${id===s.config.kvCacheMode?'selected':''}>${esc(label)}</option>`).join('')}</select>
          <label><input type="checkbox" id="runtimeFlash" ${s.config.flashAttention!==false?'checked':''}> Flash Attention</label>
          <small id="kvHint"></small>
        </div>
        <div style="margin-top:10px">${rangeControl({id:'field-context',label:t('上下文长度'),value:s.config.context,min:512,max:262144,scale:[512,1024,2048,4096,8192,16384,32768,65536,131072,262144],unit:'tokens'})}</div>

        <div class="setting-actions" style="margin-top:14px"><button class="primary" id="runtimeApply">${esc(t('保存并应用'))}</button><button id="runtimeStop">${esc(t('停止服务'))}</button><button id="runtimeTest">${esc(t('测试连接'))}</button></div>
      </div>
      <details class="setting-panel settings-fold">
        <summary>${esc(t('高级引擎与加速参数（MTP · 软接受 · GPU · 端口）'))}</summary>
        <div class="fold-body">
          <div class="setting-row" style="margin:0 0 12px"><div><label for="mtpEnabled" style="color:var(--fg);font-weight:500">${esc(t('投机解码加速（自适应）'))}</label><div id="mtpHint" class="settings-muted">${esc(translateDynamic(s.mtp?.reason||'支持的模型会自动匹配投机解码模式。'))}</div></div><label class="toggle"><input id="mtpEnabled" type="checkbox" ${s.mtp?.supported&&s.config.mtpEnabled?'checked':''} ${s.mtp?.supported?'':'disabled'}><span></span></label></div>
          <div class="runtime-grid">
            <div class="field"><label for="mtpDraftMax">${esc(t('草稿预测深度'))}</label><select id="mtpDraftMax">${[1,2,3,4,5,6,7,8].map(n=>`<option value="${n}" ${(s.config.mtpDraftMax||1)===n?'selected':''}>${n} ${n===1?'token':'tokens'}</option>`).join('')}</select></div>
            <div class="field"><label for="ubatchSize">${esc(t('预填充微批（-ub）'))}</label><select id="ubatchSize">${[[128,'128'],[256,'256'],[512,t('512（省内存）')],[1024,t('1024（长文提速）')],[2048,t('2048（高吞吐）')],[4096,'4096']].map(([n,lbl])=>`<option value="${n}" ${(s.config.ubatchSize||512)===n?'selected':''}>${esc(lbl)}</option>`).join('')}</select></div>
          </div>
          <div class="setting-row">
            <div><label for="memorySaver">${esc(tr('省内存模式','Memory saver'))}</label>
              <div class="settings-muted">${esc(tr('微批上限 256，保留 4 个检查点，关闭额外的提示缓存。切换会话或处理长文时可能变慢。','Caps micro-batches at 256, keeps four checkpoints and disables extra prompt caching. Long prompts and session switches may be slower.'))}</div></div>
            <label class="toggle"><input id="memorySaver" type="checkbox" ${s.config.memorySaver!==false?'checked':''}><span></span></label>
          </div>
          <div class="field">
            <div id="memoryHint" class="settings-muted"></div>
            <div id="memoryAvailable" class="settings-muted"></div>
            <label for="idleMinutes">${esc(tr('闲置后释放模型内存','Release model memory when idle'))}</label>
            <select id="idleMinutes">${[0,5,10,15,30,60].map(n=>`<option value="${n}" ${(s.config.idleMinutes??15)===n?'selected':''}>${n?n+tr(' 分钟',' min'):tr('从不','Never')}</option>`).join('')}</select>
            <small>${esc(tr('生成过程中不会休眠。下一次发送消息会自动重新加载模型。','The model stays awake during generation and reloads automatically on the next message.'))}</small>
          </div>
          <fieldset id="softAcceptSettings" class="soft-accept">
            <legend>${esc(t('软接受 gamma'))}</legend>
            <div class="soft-accept-input"><input id="softAcceptGamma" aria-label="${esc(t('软接受 gamma'))}" type="range" min="0" max="0.50" step="0.05"><output id="softAcceptValue" for="softAcceptGamma"></output></div>
            <div class="soft-accept-ticks"><span>${esc(t('0（关闭）'))}</span><button id="softAcceptReset" type="button">${esc(t('0.35（推荐）'))}</button><span>${esc(t('0.50（偏原味）'))}</span></div>
            <div id="softAcceptDescription" class="settings-muted"></div>
          </fieldset>
          <div class="runtime-grid" style="margin-top:12px">
            ${rangeControl({id:'field-gpuPercent',label:t('GPU 加速比例'),value:s.config.gpuPercent??(s.config.gpuLayers>=41?100:s.config.gpuLayers<=0?0:Math.round(s.config.gpuLayers/41*100)),min:0,max:100,step:5,unit:'%'})}
            ${input('port',t('端口'),s.config.port,'number')}
            <div class="field"><label>${esc(t('开机行为'))}</label><label style="display:flex;align-items:center;gap:8px;margin-top:6px"><input id="autoStart" style="width:auto" type="checkbox" ${s.config.autoStart?'checked':''}>${esc(t('随软件启动本地模型'))}</label></div>
          </div>
        </div>
      </details>
      <div class="setting-panel">
        <div class="panel-head-row"><h3>${esc(t('本地模型库'))}</h3><div class="setting-actions"><button id="openResourceFolder" type="button">${esc(tr('打开资源目录','Open resource folder'))}</button><button id="importModel" type="button">${esc(t('导入 GGUF'))}</button></div></div>
        <div id="runtimeModels">${modelRows(s)}</div>
        <div class="download-row" style="margin-top:14px"><input id="downloadUrl" placeholder="${esc(tr('粘贴 GGUF 下载链接直接下载到 models 目录','Paste a direct GGUF URL to download into models/'))}"><button id="downloadModel" type="button">${esc(t('下载'))}</button></div>
        <div id="downloadJobs"></div>
      </div>
      <div class="setting-panel">
        <div class="panel-head-row"><h3>${esc(t('云端模型服务（OpenAI 兼容）'))}</h3><button id="addProvider" type="button">${esc(t('添加服务'))}</button></div>
        ${state.providers.length?state.providers.map(p=>`<div class="provider-row"><div><div class="item-title">${esc(p.name)}</div><div class="item-sub">${esc(p.model||t('尚未选择模型'))}</div></div><button data-edit-provider="${p.id}">${esc(t('编辑'))}</button></div>`).join(''):`<div class="empty-state">${esc(t('暂未配置云端 API 服务（仅使用本地模型时无需配置）'))}</div>`}
      </div>
      <details class="setting-panel settings-fold"><summary>${esc(t('运行日志'))}</summary><div class="fold-body"><pre id="runtimeLog" class="runtime-log">${esc(s.log||t('暂无日志'))}</pre></div></details>`);
    const kv=$('#runtimeKv'),flash=$('#runtimeFlash');
    function showKvSettings(){
      kv.value=s.config.kvCacheMode||'auto';
      flash.checked=s.config.flashAttention!==false;
      kv.disabled=!flash.checked;
      flash.disabled=false;
      $('#kvHint').textContent=tr('这两项自动保存，下次启动模型时生效。','Both settings save automatically for the next model launch. ')+
        (flash.checked?tr('自动档在 32K 以内用 K8/V8，超过后 Qwen4 用 K4/V4，其他模型用 K8/V4。','Auto uses K8/V8 up to 32K, then K4/V4 for Qwen4 or K8/V4 for other models.'):
          tr('Flash Attention 已关闭，将跳过 KV 量化，使用引擎默认格式。','Flash Attention is off. KV quantization will be omitted and engine defaults used.'));
    }
    showKvSettings();
    kv.onchange=flash.onchange=guarded(async()=>{
      kv.disabled=flash.disabled=true;
      try{
        Object.assign(s.config,await api('runtime.kvSettings',{kvCacheMode:kv.value,flashAttention:flash.checked}));
      }finally{showKvSettings();}
    });
    $('#runtimeApply').onclick=guarded(async()=>{const button=$('#runtimeApply');
      button.disabled=true;try{const applied=await api('runtime.apply',{model:$('#runtimeModel').value,...($('#visionToggle').hidden?{}:{vision:$('#visionSwitch').value==='auto'?'auto':$('#visionSwitch').value==='on'}),...($('#stemSettings').hidden?{}:{stem:{enabled:$('#stemEnabled').checked,scale:+$('#stemScale').value}}),lora:$('#runtimeLora').value,loraScale:+$('#runtimeLoraScale').value,context:+$('#field-context').value,gpuPercent:+$('#field-gpuPercent').value,gpuLayers:(+$('#field-gpuPercent').value>=100?99:+$('#field-gpuPercent').value<=0?0:Math.max(1,Math.round(+$('#field-gpuPercent').value/100*41))),port:+$('#field-port').value,autoStart:$('#autoStart').checked,mtpEnabled:$('#mtpEnabled').checked,mtpDraftMax:+$('#mtpDraftMax').value,softAcceptGamma:+$('#softAcceptGamma').value,memorySaver:$('#memorySaver').checked,idleMinutes:+$('#idleMinutes').value,ubatchSize:+$('#ubatchSize').value});await pollRuntime();Object.assign(s,window.runtimeState);window.runtimeModel=$('#runtimeModel').value.replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'');renderModels();notify(t(applied?.visionNotice||'')||tr('设置已应用','Settings applied'));}finally{button.disabled=false;}});
    $('#runtimeStop').onclick=guarded(async()=>{await api('runtime.stop');await pollRuntime();});$('#runtimeTest').onclick=guarded(async()=>{const r=await api('runtime.test');notify(r||t('连接成功'));});$('#openResourceFolder').onclick=guarded(()=>api('runtime.openResources'));
    $('#importModel').onclick=guarded(async()=>{await api('runtime.import');await settings('models');});$('#addProvider')?.addEventListener('click',()=>providerForm());document.querySelectorAll('[data-edit-provider]').forEach(b=>b.onclick=()=>providerForm(state.providers.find(p=>p.id===b.dataset.editProvider)));$('#downloadModel').onclick=guarded(async()=>{await api('runtime.download',$('#downloadUrl').value.trim());$('#downloadUrl').value='';notify(tr('下载已开始','Download started'));await pollRuntime();});const syncMtpUi=(modelName)=>{
      const cap=s.modelMtpMap?.[modelName]||{supported:false,reason:tr('当前模型不支持 MTP 投机解码','This model does not support MTP speculative decoding')};
      const chk=$('#mtpEnabled'),depth=$('#mtpDraftMax'),hint=$('#mtpHint');
      if(hint)hint.textContent=cap.reason||'';
      if(chk){
        chk.disabled=!cap.supported;
        chk.checked=cap.supported?(s.config.mtpModels?.[modelName]!==undefined?!!s.config.mtpModels[modelName]:true):false;
      }
      if(depth){
        depth.disabled=!cap.supported;
        depth.value=String(s.config.mtpDraftMaxModels?.[modelName]??(modelName===s.config.model?s.config.mtpDraftMax:null)??cap.defaultDraftMax??1);
      }
    };
    function memoryHint(){
      const selected=$('#runtimeModel').value,saver=$('#memorySaver').checked;
      const ub=Number($('#ubatchSize').value);
      const {skipDraft:skip,ubatch}=launchPolicy({memorySaver:saver,context:$('#field-context').value,ubatchSize:ub},s.qwen4MemoryModels?.includes(selected),window.runtimeState?.freeMiB??s.freeMiB);
      $('#memoryHint').textContent=tr('预计启动微批 ','Estimated launch micro-batch ')+ubatch
        +(skip?tr(' · 此模型超过 64K，省内存模式会暂停 MTP，保留开关偏好。',' · Above 64K, memory saver pauses MTP for this model and keeps your preference.'):'');
    }
    $('#memoryHint').refresh=memoryHint;
    $('#memorySaver').onchange=memoryHint;
    $('#ubatchSize').onchange=memoryHint;
    $('#field-context').addEventListener('input',memoryHint);
    const gamma=$('#softAcceptGamma');
    gamma.value=String(s.config.softAcceptGamma??0.35);
    function refreshSoftAccept(){
      const value=Number(gamma.value);
      $('#softAcceptValue').textContent=value.toFixed(2);
      $('#softAcceptSettings').disabled=$('#mtpEnabled').disabled||!$('#mtpEnabled').checked;
      $('#softAcceptDescription').textContent=value===0?tr('已关闭软接受，使用引擎原有的严格草稿校验。','Soft-accept off: uses strict draft verification.')
        :value<=0.25?tr('偏激进提速，写作和思考更容易受草稿头用词影响。','Aggressive speedup; output wording may lean toward the drafter.')
        :value<=0.40?tr('推荐均衡档（0.35 为推荐值），兼顾速度和主模型的用词习惯。','Balanced (0.35 recommended): strong speedup while preserving main model style.')
        :tr('偏原味档，只在主模型也比较认可时放行草稿词。','Conservative: accepts draft tokens only when closely aligned with the main model.');
    }
    gamma.oninput=()=>{refreshSoftAccept();$('#saveStatus').textContent=tr('待应用','Pending');};
    $('#softAcceptReset').onclick=()=>{gamma.value='0.35';gamma.oninput();};
    $('#mtpEnabled').onchange=refreshSoftAccept;
    $('#stemEnabled').onchange=()=>{$('#stemScale').disabled=!$('#stemEnabled').checked;};
    const syncLoraUi=(modelName)=>{
      const stem=s.stemMap?.[modelName];
      $('#stemSettings').hidden=!stem;
      $('#stemEnabled').checked=!!stem?.enabled;
      $('#stemScale').disabled=!stem?.enabled;
      $('#stemScale').value=String(stem?.scale??0.5);
      const list=(s.modelLoraMap?.[modelName]||s.loras||[]);
      const remembered=s.config.loraAdapters?.[modelName];
      const targetLora=remembered!==undefined?remembered:(modelName===s.config.model?(s.config.lora||''):'');
      const sel=$('#runtimeLora');
      if(sel){
        sel.innerHTML=`<option value="">${esc(t('不使用 LoRA'))}</option>`+list.map(l=>`<option value="${esc(l.name)}" ${l.compatible===false?'disabled':''}>${esc(l.name)}${l.compatible===false?esc(tr('（与当前模型不匹配）',' (incompatible)')):''}</option>`).join('');
        sel.value=list.some(l=>l.name===targetLora&&l.compatible!==false)?targetLora:'';
      }
      const scaleSel=$('#runtimeLoraScale');
      if(scaleSel){
        const sc=s.config.loraScales?.[modelName]??s.config.loraScale??1;
        scaleSel.value=String(Number(sc));
        scaleSel.disabled=!sel?.value;
      }
    };
    $('#importLoraInline')?.addEventListener('click',guarded(async()=>{await api('runtime.importLora');await settings('models');}));
    $('#runtimeLora')?.addEventListener('change',()=>{if($('#runtimeLoraScale'))$('#runtimeLoraScale').disabled=!$('#runtimeLora').value;$('#saveStatus').textContent=tr('待应用','Pending');});
    $('#runtimeLoraScale')?.addEventListener('change',()=>{$('#saveStatus').textContent=tr('待应用','Pending');});
    syncMtpUi($('#runtimeModel').value);
    syncLoraUi($('#runtimeModel').value);
    refreshSoftAccept();
    const vision=$('#visionSwitch');
    function showVision(model){
      const matched=!!s.visionMatches?.[model];
      $('#visionToggle').hidden=!matched;
      vision.disabled=!matched;
      vision.value=s.visionModes?.[model]||'off';
      vision.onchange=()=>{
        $('#visionCapability').textContent=!matched?tr('未找到匹配的视觉文件','No matching vision file'):
          vision.value==='auto'?tr('看图时读取视觉权重，无需重新挂载','Read vision weights when needed without reloading'):vision.value==='on'?tr('使用 CPU 识别图片','Process images on CPU'):tr('仅文本，不加载视觉文件','Text only. Vision file will not load.');
        if(matched&&vision.value!=='off'&&s.modelMtpMap?.[model]?.mode==='native'&&!s.modelMtpMap[model].withVision)
          $('#visionCapability').textContent+=tr(' · 暂停原生 MTP',' · Native MTP paused');
      };
      vision.onchange();
    }
    showVision($('#runtimeModel').value);
    $('#runtimeModel').onchange=()=>{const model=$('#runtimeModel').value;syncMtpUi(model);syncLoraUi(model);refreshSoftAccept();showVision(model);memoryHint();};
    if(selectedModel&&s.models.some(m=>m.name===selectedModel)){
      $('#runtimeModel').value=selectedModel;
      $('#runtimeModel').onchange();
    }
    bindRanges($('#settingsView'),()=>{$('#saveStatus').textContent=tr('待应用','Pending');memoryHint();},memoryHint);memoryHint();bindModelRows();await pollRuntime();
  }else if(tab==='plugins'){
    await renderPluginsSettings(sequence);
    if(sequence!==settingsSequence)return;
  }
  bindSettingTabs();renderNavigation();
}
function modelRows(s){return s.models.map(m=>{const cap=s.modelMtpMap?.[m.name];const badge=cap?.supported?`<span class="model-badge">${esc(cap.mode==='native'?t('内置 MTP'):cap.mode==='dspark'?'DSpark':cap.mode==='dflash2'?'DFlash2':t('外挂 MTP'))}</span>`:'';const shard=m.name.match(/-00001-of-(\d{5})\.gguf$/i);const shardBadge=shard?`<span class="model-badge">${esc(tr(`${Number(shard[1])} 分片`,`${Number(shard[1])} shards`))}</span>`:'';return `<div class="model-row"><div><div class="item-title">${esc(m.name.replace(/-00001-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,''))}${badge}${shardBadge}</div><div class="item-sub">${(m.size/1073741824).toFixed(2)} GB</div></div><button data-use-model="${esc(m.name)}">${esc(t('选择'))}</button></div>`;}).join('')||`<div class="empty-state">${esc(t('暂无模型'))}</div>`;}
function runtimeStatusLabel(s){
  if(s.sleeping)return tr('已休眠 · 发送时唤醒','Asleep · wakes on send');
  if(!s.online)return s.owned?t('正在加载'):t('未启动');
  const a=s.activeLaunch;
  if(!a)return t('服务在线');
  const spec={'draft-mtp':'MTP','draft-dspark':'DSpark','draft-dflash':'DFlash2'}[a.spec]||a.spec;
  return [t('服务在线'),spec,a.accelerated?'Vulkan':'',a.k?'KV '+a.k+(a.k===a.v?'':'/'+a.v):'',
    tr('微批 ','Batch ')+a.ubatch,a.vision==='auto'?tr('按需视觉','Vision on demand'):a.vision==='on'?tr('视觉','Vision'):''].filter(Boolean).join(' · ');
}
function bindModelRows(){document.querySelectorAll('[data-use-model]').forEach(b=>b.onclick=()=>{$('#runtimeModel').value=b.dataset.useModel;$('#runtimeModel').dispatchEvent(new Event('change'));$('#runtimeModel').scrollIntoView({block:'center',behavior:'smooth'});});}
async function pollRuntime(){const s=await api('runtime.status');const prevLoading=!!window.wasRuntimeLoading;window.runtimeState=s;window.wasRuntimeLoading=!!(s.owned&&!s.online);if(prevLoading&&s.online)notify(t('已就绪'));$('#onlineDot')?.classList.toggle('online',s.online);document.querySelector('.nav-status')?.classList.toggle('online',s.online);window.runtimeModel=s.config.model.replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'');renderLoraSelect();updateMountButton();updateRuntimeLoadBar(s);clearTimeout(window.fastRuntimePoll);if(s.owned&&!s.online)window.fastRuntimePoll=setTimeout(()=>pollRuntime().catch(()=>{}),600);if(settingsTab==='vectors')await $('#vfModel')?.syncInventory?.(s);if(settingsTab!=='models')return;if($('#memoryAvailable')&&Number.isFinite(s.freeMiB))$('#memoryAvailable').textContent=tr('系统可用内存 ','Available system memory ')+(s.freeMiB/1024).toFixed(1)+' GiB';$('#memoryHint')?.refresh?.();$('#runtimeStatus').textContent=runtimeStatusLabel(s);$('#runtimeStatus').classList.toggle('online',s.online);$('#runtimeStop').disabled=!s.owned;$('#runtimeTest').disabled=!s.online;$('#runtimeLog').textContent=s.log||t('暂无日志');$('#downloadJobs').innerHTML=s.jobs.map(j=>`<div class="model-row" style="display:block"><div class="item-title">${esc(j.name)}</div><div class="item-sub">${esc(({downloading:t('下载中'),completed:t('已完成'),failed:t('下载失败'),cancelled:t('已取消')})[j.status])} · ${(j.received/1048576).toFixed(1)} MB${j.total?' / '+(j.total/1048576).toFixed(1)+' MB':''}</div><div class="progress"><i style="width:${j.total?Math.min(100,j.received/j.total*100):0}%"></i></div>${j.error?`<div class="error-message">${esc(j.error)}</div>`:''}${j.status==='downloading'?`<button data-cancel-job="${j.id}">${esc(t('取消'))}</button>`:''}</div>`).join('');$('#downloadJobs').querySelectorAll('[data-cancel-job]').forEach(b=>b.onclick=guarded(()=>api('runtime.cancel',b.dataset.cancelJob)));if(s.models.length!==$('#runtimeModel').options.length||s.models.some((m,i)=>m.name!==$('#runtimeModel').options[i]?.value)){const old=$('#runtimeModel').value;$('#runtimeModel').innerHTML=s.models.map(m=>`<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('');$('#runtimeModel').value=old||s.config.model;$('#runtimeModels').innerHTML=modelRows(s);bindModelRows();}}
function providerForm(p){form(p?t('编辑模型服务'):t('添加模型服务'),input('name',t('名称'),p?.name)+input('base',t('API 地址'),p?.base||'https://api.example.com/v1')+input('key',p?.hasKey?tr('API 密钥（留空保留现有密钥）','API Key (leave blank to keep existing)'):t('API 密钥'),'','password')+input('model',tr('模型 ID','Model ID'),p?.model)+input('contextWindow',tr('上下文窗口（tokens）','Context Window (tokens)'),state.preferences.providerContexts?.[p?.id]||8192,'number')+`<div class="field"><label class="check-line"><input type="checkbox" id="supportsReasoning" ${state.preferences.reasoningProviders?.[p?.id]?'checked':''}> ${esc(t('支持思考强度'))}</label></div><div class="setting-actions"><button type="button" id="fetchModels">${esc(t('获取模型列表'))}</button>${p?`<button type="button" id="deleteProvider" class="danger">${esc(t('删除服务'))}</button>`:''}</div><div id="providerModels" class="item-sub"></div>`,async v=>{const providerId=await api('provider.save',{...v,id:p?.id,supportsReasoning:$('#supportsReasoning').checked});await api('preferences.save',{providerContexts:{...state.preferences.providerContexts,[providerId]:Number(v.contextWindow)||8192}});await refresh();await settings('providers');});$('#fetchModels').onclick=guarded(async()=>{const button=$('#fetchModels');button.disabled=true;try{const values=Object.fromEntries(new FormData($('#dialogForm')));const models=await api('provider.models',{...values,id:p?.id});if(p){state.preferences.providerModels={...state.preferences.providerModels,[p.id]:models};await api('preferences.save',{providerModels:state.preferences.providerModels});renderModels();}$('#providerModels').innerHTML=models.length?`<select id="chooseProviderModel"><option value="">${esc(t('选择模型…'))}</option>${models.map(m=>`<option>${esc(m)}</option>`).join('')}</select>`:esc(t('未返回可用模型'));$('#chooseProviderModel')?.addEventListener('change',e=>$('#field-model').value=e.target.value);}finally{button.disabled=false;}});if(p)$('#deleteProvider').onclick=guarded(async()=>{if(!await askSettings(tr('删除这个模型服务？','Delete this model provider?')))return;await api('provider.delete',p.id);$('#formDialog').close();await refresh();await settings('providers');});}
$('#newChat').onclick=guarded(()=>newChat());$('#newProject').onclick=()=>projectForm();$('#settingsBtn').onclick=guarded(()=>settings('general'));$('#archiveView').onclick=()=>{showArchive=!showArchive;projectId=null;renderSidebar();};$('#conversationMenu').onclick=e=>current&&sessionMenu(current.id,e.currentTarget);$('#collapse').onclick=()=>document.body.classList.add('collapsed');$('#expand').onclick=()=>document.body.classList.remove('collapsed');$('#prompt').oninput=()=>{resizePrompt();saveDraft();updateSend();};$('#send').onclick=guarded(send);$('#prompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();if(!state.active.includes(current?.id))guarded(send)();else if(e.ctrlKey||e.metaKey)guarded(()=>queueText('steer'))();}};$('#modelSelect').onchange=guarded(async e=>{[modelProvider,modelName]=JSON.parse(e.target.value);closeQuickPanel();renderModels();renderLoraSelect();updateMountButton();updateRuntimeLoadBar(window.runtimeState);updateQuickSummary();await api('preferences.save',{selectedProvider:modelProvider});if(current){await api('session.model',{id:current.id,providerId:modelProvider,model:modelName});current.provider_id=modelProvider;current.model=modelName;}updateMountButton();if(modelProvider==='gemini-web')await setupGemini(false);});$('#search').oninput=()=>{clearTimeout(window.searchTimer);window.searchTimer=setTimeout(guarded(async()=>{const query=$('#search').value.trim();searchIds=query?await api('session.search',query):null;renderSidebar();}),180);};document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='n'){e.preventDefault();guarded(newChat)();}if((e.ctrlKey||e.metaKey)&&e.key===','){e.preventDefault();guarded(()=>settings('general'))();}if(e.key==='Escape'&&document.querySelector('dialog[open]'))return;if(e.key==='Escape'){const fullCard=document.querySelector('.html-artifact-card.is-fullscreen');if(fullCard){fullCard.classList.remove('is-fullscreen');const fb=fullCard.querySelector('[data-html-full]');if(fb)fb.textContent=t('全屏');return;}const hadPopup=!$('#menu').hidden||!$('#quickPanel').hidden;$('#menu').hidden=true;closeQuickPanel();if(!hadPopup&&!$('#formDialog')?.open&&current&&state.active.includes(current.id)){api('chat.stop',current.id).catch(()=>{});notify(t('已停止生成'));}}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('#search').focus();$('#search').select();}});
$('#appearanceBtn').onclick=guarded(()=>settings('appearance'));$('#quickSettings').onclick=openQuickPanel;
document.querySelectorAll('[data-route]').forEach(b=>b.onclick=guarded(async()=>{if(b.dataset.route==='chat')await showChat();else await settings(b.dataset.route);}));
document.addEventListener('pointerdown',e=>{if(!$('#quickPanel').hidden&&!$('#quickPanel').contains(e.target)&&!$('#quickSettings').contains(e.target))closeQuickPanel();});
$('#projectsToggle').onclick=()=>{sidebarPreference('projectsCollapsed',!state.preferences.projectsCollapsed);renderSidebar();};$('#chatsToggle').onclick=()=>{sidebarPreference('chatsCollapsed',!state.preferences.chatsCollapsed);renderSidebar();};$('#sidebarMenu').onclick=e=>menu(e.currentTarget,[{label:t('新建聊天分区'),run:()=>sectionForm()},{label:tr('查看归档聊天','View Archived Chats'),run:()=>{showArchive=true;renderSidebar();}}]);
async function switchLanguage(nextLang){
  const lang=setLang(nextLang);
  state.preferences.language=lang;
  try{await api('preferences.save',{language:lang});}catch{}
  applyPreferences();renderSidebar();renderHeader();renderModels();renderLoraSelect();updateSend();updateMountButton();updateWebSearchToggle();updateRuntimeLoadBar(window.runtimeState);
  if(settingsTab==='recycle')await openRecycle();
  else if(settingsTab==='attachments')await openAttachmentManager();
  else if(settingsTab)await settings(settingsTab);
  else{renderMessages();if(current?.id)await renderRoleplayBar(current.id);renderApprovalInline();}
}
applyI18nToDom();paintIcons();bindComposer();
guarded(async()=>{await refresh();if(state.preferences.language)setLang(state.preferences.language);else applyI18nToDom();modelProvider=state.preferences.selectedProvider||'local';applyPreferences();await pollRuntime();renderModels();const id=state.preferences.lastSession;if(!settingsSequence&&id&&state.sessions.some(s=>s.id===id))await openSession(id);else if(!settingsSequence){renderMessages();renderHeader();updateSend();}setInterval(()=>{if(!document.hidden)pollRuntime().catch(()=>{});},8000);})();


function updateMountButton(){
  const btn=$('#mountModelBtn');if(!btn)return;
  const s=window.runtimeState;
  const isLocal=!settingsTab&&modelProvider==='local'&&modelName&&modelName!=='local-qwen3';
  const sameModel=s?.config?.model===modelName;
  const isLoading=!!(s?.owned&&!s?.online);
  const alreadyOnline=!!(s?.online&&sameModel);
  if(!isLocal||isLoading){btn.hidden=true;return;}
  btn.hidden=false;
  btn.disabled=mountPending||!!state.active.length;
  if(alreadyOnline&&s.sleeping){
    btn.dataset.mode='wake';
    btn.textContent=tr('唤醒','Wake');
    btn.title=tr('模型已休眠，下一条消息会自动唤醒','Model asleep. Your next message wakes it automatically.');
    btn.classList.remove('is-unload');
  }else if(alreadyOnline&&s?.owned){
    btn.dataset.mode='unload';
    btn.textContent=t('卸载');
    btn.title=tr('卸载后台本地模型以立即释放内存','Unload local model to free RAM immediately');
    btn.classList.add('is-unload');
  }else if(alreadyOnline){
    btn.hidden=true;
  }else{
    btn.dataset.mode='mount';
    btn.textContent=t('挂载');
    btn.title=t('提前在后台挂载当前所选模型');
    btn.classList.remove('is-unload');
  }
}
$('#mountModelBtn')?.addEventListener('click',guarded(async()=>{
  const btn=$('#mountModelBtn');if(!btn||!modelName)return;
  if(mountPending)return;
  mountPending=true;
  const mode=btn.dataset.mode||'mount';
  btn.disabled=true;
  try{
    if(mode==='wake'){
      notify(tr('正在唤醒模型…','Waking model…'));
      await api('runtime.wake');
      await pollRuntime();
    }else if(mode==='unload'){
      notify(tr('正在卸载后台本地模型并释放内存…','Unloading local model and freeing RAM…'));
      await api('runtime.stop');
      await pollRuntime();
      notify(tr('已卸载后台模型，内存已释放','Local model unloaded, RAM freed'));
    }else{
      notify(tr(`正在挂载 ${modelName.replace(/-00001-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'')}…`,`Mounting ${modelName.replace(/-00001-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'')}…`));
      await api('runtime.apply',{model:modelName});
      await pollRuntime();
    }
  }finally{mountPending=false;updateMountButton();}
}));

function shortLoraLabel(raw,baseModel=''){
  let s=String(raw||'').replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'');
  const baseTokens=String(baseModel||'').replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'').split(/[-_.\s]+/).filter(t=>t.length>=2).slice(0,3);
  for(const tok of baseTokens){s=s.replace(new RegExp('^'+tok.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'[-_.\s]*','i'),'');}
  s=s.replace(/[-_.\s]*lora$/i,'').replace(/^[-_.\s]+|[-_.\s]+$/g,'');
  if(!s)s=String(raw||'').replace(/\.gguf$/i,'');
  return s.length>14?s.slice(0,13)+'…':s;
}
async function applyLoraChoice(next){
  const btn=$('#loraSelect');if(btn)btn.disabled=true;
  const targetModel=(modelProvider==='local'&&modelName&&modelName!=='local-qwen3')?modelName:(window.runtimeState?.config?.model||'');
  try{
    const mShort=targetModel.replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'');
    const lShort=next.replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'');
    notify(next?tr(`正在为 ${mShort} 挂载 LoRA：${lShort}…`,`Mounting LoRA ${lShort} for ${mShort}…`):tr('正在卸载 LoRA…','Unloading LoRA…'));
    await api('runtime.apply',{...(targetModel?{model:targetModel}:{}),lora:next});
    await pollRuntime();
  }finally{if(btn)btn.disabled=state.active.includes(current?.id);renderLoraSelect();}
}
function renderLoraSelect(){
  const btn=$('#loraSelect');if(!btn)return;
  const targetModel=(modelProvider==='local'&&modelName&&modelName!=='local-qwen3')?modelName:(window.runtimeState?.config?.model||'');
  const rawList=window.runtimeState?.modelLoraMap?.[targetModel]||window.runtimeState?.loras||[];
  const loras=rawList.filter(l=>l.compatible!==false);
  const hide=!!settingsTab||modelProvider!=='local'||!loras.length;
  btn.hidden=hide;if(hide)return;
  const remembered=window.runtimeState?.config?.loraAdapters?.[targetModel];
  const active=remembered!==undefined?remembered:(targetModel===window.runtimeState?.config?.model?(window.runtimeState?.config?.lora||''):'');
  const desiredVal=loras.some(l=>l.name===active)?active:'';
  btn.dataset.value=desiredVal;
  btn.textContent=desiredVal?shortLoraLabel(desiredVal,targetModel):'LoRA';
  btn.title=desiredVal?tr(`已挂载 LoRA：${desiredVal.replace(/\.gguf$/i,'')}（点击切换或卸载）`,`Mounted LoRA: ${desiredVal.replace(/\.gguf$/i,'')} (click to switch or unload)`):tr('点击选择 LoRA 适配器','Click to select LoRA adapter');
  btn.classList.toggle('active',!!desiredVal);
  btn.disabled=state.active.includes(current?.id);
}
$('#loraSelect')?.addEventListener('click',e=>{
  const btn=e.currentTarget;if(btn.disabled)return;
  const targetModel=(modelProvider==='local'&&modelName&&modelName!=='local-qwen3')?modelName:(window.runtimeState?.config?.model||'');
  const rawList=window.runtimeState?.modelLoraMap?.[targetModel]||window.runtimeState?.loras||[];
  const loras=rawList.filter(l=>l.compatible!==false);
  const cur=btn.dataset.value||'';
  menu(btn,[
    {label:`${!cur?'✓ ':''}${t('不使用 LoRA')}`,run:()=>{if(cur)return applyLoraChoice('');}},
    '-',
    ...loras.map(l=>({
      label:`${cur===l.name?'✓ ':''}${l.name.replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'')}`,
      run:()=>{if(cur!==l.name)return applyLoraChoice(l.name);}
    }))
  ]);
});
function updateRuntimeLoadBar(s){
  const bar=$('#runtimeLoadBar');if(!bar)return;
  if(!!settingsTab||modelProvider!=='local'||!s||s.online){bar.hidden=true;bar.innerHTML='';return;}
  const modelLabel=(s.config?.model||t('本地模型')).replace(/-(?:00001)-of-\d{5}\.gguf$/i,'').replace(/\.gguf$/i,'');
  if(s.owned){
    const log=s.log||'';
    const layerMatches=[...log.matchAll(/offloaded\s+(\d+)\/(\d+)\s+layers/gi)];
    const lastLayer=layerMatches.length?layerMatches[layerMatches.length-1]:null;
    let pct=null,stage=esc(tr(`正在挂载本地模型（${modelLabel}），请稍候…`,`Mounting local model (${modelLabel}), please wait…`));
    if(/llama_context|kv_cache|init:\s*server|slots/i.test(log)){pct=88;stage=esc(tr(`正在初始化上下文与 KV 缓存（${modelLabel}）…`,`Initializing context & KV cache (${modelLabel})…`));}
    else if(lastLayer){const a=+lastLayer[1],b=Math.max(1,+lastLayer[2]);pct=Math.min(86,Math.max(15,Math.round(a/b*70+15)));stage=esc(tr(`正在挂载本地模型（${modelLabel}）· 已加载 ${a}/${b} 层…`,`Mounting local model (${modelLabel}) · ${a}/${b} layers loaded…`));}
    let btn=$('#cancelMountNow');
    if(!btn){
      bar.innerHTML=`<div class="runtime-load-info"><span class="context-ring is-compacting"><svg viewBox="0 0 20 20" aria-hidden="true"><circle class="ring-track" cx="10" cy="10" r="7.5"/><circle class="ring-fill" cx="10" cy="10" r="7.5" stroke-dasharray="47.12" stroke-dashoffset="16"/></svg></span><span class="runtime-load-text"></span><button type="button" id="cancelMountNow" class="runtime-load-btn" style="margin-left:auto">${esc(t("取消挂载"))}</button></div><div class="runtime-load-track"><div class="runtime-load-fill"></div></div>`;
      btn=$('#cancelMountNow');
      btn?.addEventListener('click',guarded(async e=>{
        const b=e.currentTarget;b.disabled=true;b.textContent=tr('正在取消…','Cancelling…');
        try{await api('runtime.stop',{force:true});await pollRuntime();notify(tr('已取消挂载','Mount cancelled'));}
        catch(err){b.disabled=false;b.textContent=t('取消挂载');throw err;}
      }));
    }
    const textEl=bar.querySelector('.runtime-load-text');
    if(textEl)textEl.innerHTML=stage;
    const fillEl=bar.querySelector('.runtime-load-fill');
    if(fillEl){fillEl.classList.toggle('is-indeterminate',pct===null);fillEl.style.width=pct!==null?(pct+'%'):'';}
    bar.hidden=false;
    return;
  }
  bar.hidden=true;bar.innerHTML='';
}

async function renderRoleplaySettings(sequence){
  const rpData=await api('roleplay.list').catch(()=>({cards:[]}));
  if(sequence!==undefined&&sequence!==settingsSequence)return;
  const rpCards=rpData.cards||[];
  $('#settingsView').innerHTML=settingsFrame('roleplay',`
    <div class="setting-panel">
      <div class="panel-head-row"><h3>${esc(t('角色卡库（SillyTavern V2 / V3）'))}</h3><span class="settings-muted">${esc(tr(`${rpCards.length} 张`,`${rpCards.length} cards`))}</span></div>
      <p class="settings-muted" style="margin-bottom:10px">${esc(t('导入的 .png / .json 角色卡会保存在全局后台，在任意项目里可直接选用。'))}</p>
      <div id="rpSettingsDrop" class="rp-dropzone" style="padding:16px;margin:10px 0 14px">${esc(t('拖入 .png / .json 角色卡到此处，或点击导入'))}</div>
      <div>${rpCards.length?rpCards.map(c=>`
        <div class="provider-row">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;padding-right:12px">
            ${c.avatarPath?`<img src="file:///${esc(c.avatarPath.replace(/\\/g,'/').replace(/^\/+/, ''))}" style="width:36px;height:48px;border-radius:6px;object-fit:cover;flex-shrink:0">`:``}
            <div style="min-width:0"><div class="item-title">${esc(c.name)}</div><div class="item-sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.personality||c.description||t('暂无简介'))}</div></div>
          </div>
          <button type="button" class="danger" data-del-rp-card="${esc(c.id)}">${esc(t('删除'))}</button>
        </div>`).join(''):`<div class="empty-state">${esc(t('暂无已导入的角色卡'))}</div>`}</div>
    </div>`);
  const rpd=$('#rpSettingsDrop');
  if(rpd){
    rpd.onclick=guarded(async()=>{const added=await api('roleplay.import',null);if(added?.length){notify(tr(`已导入 ${added.length} 张角色卡`,`Imported ${added.length} character card(s)`));await renderRoleplaySettings();}});
    rpd.ondragover=e=>{e.preventDefault();rpd.classList.add('is-dragover');};
    rpd.ondragleave=()=>rpd.classList.remove('is-dragover');
    rpd.ondrop=guarded(async e=>{
      e.preventDefault();rpd.classList.remove('is-dragover');
      const files=[...(e.dataTransfer?.files||[])];if(!files.length)return;
      for(const f of files){
        const buf=await f.arrayBuffer();let bin='';const bytes=new Uint8Array(buf);
        for(let i=0;i<bytes.length;i+=8192)bin+=String.fromCharCode(...bytes.subarray(i,i+8192));
        await api('roleplay.import',{filename:f.name,base64:btoa(bin)});
      }
      notify(tr(`已导入 ${files.length} 张角色卡`,`Imported ${files.length} character card(s)`));await renderRoleplaySettings();
    });
  }
  $('#settingsView').querySelectorAll('[data-del-rp-card]').forEach(b=>b.onclick=guarded(async()=>{
    await api('roleplay.delete',b.dataset.delRpCard);notify(tr('已删除角色卡','Character card deleted'));await renderRoleplaySettings();
  }));
}

async function renderPluginsSettings(sequence){
  const list=state.preferences.plugins||[];
  const toolState=await api('tool.status').catch(()=>({tools:[],sdReady:false}));
  if(sequence!==undefined&&sequence!==settingsSequence)return;
  const toggles=state.preferences.builtinTools||{};
  const clipSkip=Number(state.preferences.sdClipSkip||2);
  const sdSteps=Number(state.preferences.sdSteps||0);
  const sdCfgScale=Number(state.preferences.sdCfgScale||0);
  $('#settingsView').innerHTML=settingsFrame('plugins',`
    <div class="status-pills">
      <span class="status-pill ${toolState.sdReady?'is-ok':''}">${esc(tr('本地生图','Local Image Gen'))} · ${toolState.sdReady?esc(toolState.sdModel):esc(t('未就绪'))}</span>
      <span class="status-pill ${toolState.embReady?'is-ok':''}">${esc(tr('RAG 向量','RAG Vectors'))} · ${esc(toolState.embReady?t('已就绪'):t('BM25 轻量模式'))}</span>
      <span class="status-pill ${toolState.rerankReady?'is-ok':''}">${esc(tr('重排','Reranker'))} · ${esc(toolState.rerankReady?t('已就绪'):t('未安装'))}</span>
    </div>
    <div class="setting-panel">
      <div class="panel-head-row"><h3>${esc(t('核心工具开关'))}</h3></div>
      ${(toolState.tools||[]).map(tool=>`
        <div class="provider-row">
          <div style="min-width:0;flex:1;padding-right:12px">
            <div class="item-title">${esc(translateDynamic(tool.name))}</div>
            <div class="item-sub tool-description">${esc(translateDynamic(tool.desc))}</div>
          </div>
          <label class="toggle" title="${esc(tr('启用/停用','Enable / Disable'))}"><input type="checkbox" data-toggle-builtin="${esc(tool.id)}" ${toggles[tool.id]!==false?'checked':''}><span></span></label>
        </div>`).join('')}
    </div>
    <details class="setting-panel settings-fold">
      <summary>${esc(t('本地生图（SD）调参 · 加速 LoRA / 画风 / 步数 / CFG'))}</summary>
      <div class="fold-body">
        <div class="provider-row">
          <div style="min-width:0;flex:1;padding-right:12px"><div class="item-title">${esc(t('后台加速 LoRA（DMD2 / Hyper-SD）'))}</div></div>
          <select id="sdSpeedPreset" style="width:auto">
            <option value="" ${toggles.sd_fast_mode!==true?'selected':''}>${esc(t('关闭'))}</option>
            <option value="dmd2" ${toggles.sd_fast_mode===true&&toggles.sd_speed_lora!=='hyper'?'selected':''} ${toolState.sdLoraOptions?.accelerators?.dmd2?'':'disabled'}>DMD2 · 0.9</option>
            <option value="hyper" ${toggles.sd_fast_mode===true&&toggles.sd_speed_lora==='hyper'?'selected':''} ${toolState.sdLoraOptions?.accelerators?.hyper?'':'disabled'}>Hyper · 1.0</option>
          </select>
        </div>
        <div class="provider-row">
          <div><div class="item-title">${esc(t('默认画风 LoRA'))}</div></div>
          <select id="sdStylePreset" style="width:auto;max-width:45%">
            <option value="">${esc(t('不挂载'))}</option>
            ${(toolState.sdLoraOptions?.styles||[]).map(name=>`<option value="${esc(name)}" ${toggles.sd_style_lora===name?'selected':''}>${esc(name)}</option>`).join('')}
          </select>
        </div>
        <div class="provider-row">
          <div style="min-width:0;flex:1;padding-right:12px"><div class="item-title">${esc(t('轻量解码器（TAESDXL）'))}${controlHelp('sd_taesd')}</div><div class="item-sub">${toolState.sdTaesd?esc(toolState.sdTaesd):esc(tr('未检测到 models/sd_vae/taesdxl','models/sd_vae/taesdxl not found'))}</div></div>
          <label class="toggle"><input type="checkbox" data-toggle-builtin="sd_taesd" ${toggles.sd_taesd===true?'checked':''} ${!toolState.sdTaesd&&toggles.sd_taesd!==true?'disabled':''}><span></span></label>
        </div>
        <div class="provider-row">
          <div style="min-width:0;flex:1;padding-right:12px"><div class="item-title">${esc(tr('跨步缓存（UCache）','Step caching (UCache)'))}</div><div class="item-sub">${esc(tr('有效采样至少 8 步时复用去噪结果，8–11 步缩短复用区间。细节可能变化，复现原图时可关闭。','Reuses denoising results for 8+ effective steps. Disable to reproduce uncached details.'))}</div></div>
          <label class="toggle"><input type="checkbox" data-toggle-builtin="sd_ucache" ${toggles.sd_ucache!==false?'checked':''}><span></span></label>
        </div>
        <div class="provider-row">
          <div style="min-width:0;flex:1;padding-right:12px"><div class="item-title">${esc(t('注意力加速（--diffusion-fa）'))}${controlHelp('sd_diffusion_fa')}</div></div>
          <label class="toggle"><input type="checkbox" data-toggle-builtin="sd_diffusion_fa" ${toggles.sd_diffusion_fa!==false?'checked':''}><span></span></label>
        </div>
        <div class="runtime-grid" style="margin-top:10px">
          <div class="field"><label for="sdClipSkip">${esc(t('CLIP 跳过层数'))}</label><select id="sdClipSkip">${[1,2,3,4].map(n=>`<option value="${n}" ${clipSkip===n?'selected':''}>${n}${n===2?esc(tr('（推荐）',' (Rec)')):''}</option>`).join('')}</select></div>
          <div class="field"><label for="sdSteps">${esc(t('采样步数（0=自动）'))}</label><input id="sdSteps" type="number" min="0" max="50" step="1" value="${sdSteps}"></div>
        </div>
        <div style="margin-top:10px">${rangeControl({id:'sdCfgScale',key:'sdCfgScale',label:t('引导系数（CFG · 0=自动）'),value:sdCfgScale,min:0,max:12,step:0.1})}</div>
      </div>
    </details>
    <div class="setting-panel provider-row">
      <div><div class="item-title">${esc(tr('始终展开全部工具','Always expose all tools'))}</div>
      <div class="item-sub">${esc(tr('默认按需加载。模型不会查找工具时可开启。','Tools load on demand. Enable for models that struggle with discovery.'))}</div></div>
      <label class="toggle"><input type="checkbox" data-toggle-builtin="fullCatalog" ${toggles.fullCatalog?'checked':''}><span></span></label>
    </div>
    <div class="setting-panel">
      <div class="panel-head-row"><h3>${esc(t('联网搜索与本地知识库'))}</h3></div>
      <div class="runtime-grid">
        <div class="field"><label for="searchProvider">${esc(t('搜索通道'))}</label><select id="searchProvider"><option value="builtin" ${(state.preferences.searchProvider||'builtin')==='builtin'?'selected':''}>${esc(t('免费内置（必应 + 兜底）'))}</option><option value="tavily" ${state.preferences.searchProvider==='tavily'?'selected':''}>Tavily AI Search</option><option value="bocha" ${state.preferences.searchProvider==='bocha'?'selected':''}>${esc(t('博查 AI 搜索'))}</option></select></div>
        <div class="field"><label for="searchApiKey">${esc(t('搜索 API Key（选填）'))}</label><div class="field-action"><input id="searchApiKey" type="password" placeholder="${esc(state.preferences.hasSearchApiKey?tr('已加密保存，留空保存可清除','Saved securely. Save blank to clear'):tr('tvly-... 或 sk-...','tvly-... or sk-...'))}" value="" autocomplete="new-password" style="flex:1"><button type="button" id="saveSearchApi">${esc(t('保存'))}</button></div></div>
      </div>
      <div class="field" style="margin-top:10px">
        <label for="kbDirsInput">${esc(t('本地知识库目录（多目录用分号分隔）'))}</label>
        <div class="field-action"><input id="kbDirsInput" type="text" value="${esc(state.preferences.kbDirs||'')}" placeholder="${esc(tr('例如：E:\\参考资料;D:\\网文素材','e.g. /Users/you/Docs;/Users/you/Notes'))}" style="flex:1"><button type="button" id="saveKbDirs">${esc(t('保存'))}</button></div>
      </div>
    </div>
    <details class="setting-panel settings-fold">
      <summary>${esc(tr(`系统服务与外部 MCP 插件（${list.length} 项）`,`System Services & External MCP Plugins (${list.length})`))}</summary>
      <div class="fold-body">
        <div class="provider-row" style="margin-bottom:10px">
          <div style="min-width:0;flex:1;padding-right:12px"><div class="item-title">${esc(t('局域网手机访问服务（端口 8766）'))}</div><div class="item-sub tool-description">${esc(t('关闭后停止局域网 HTTP 监听。'))}</div></div>
          <label class="toggle"><input id="mobileServerToggle" type="checkbox" ${state.preferences.mobileServerEnabled===true?'checked':''}><span></span></label>
        </div>
        ${list.length?list.map(item=>`
          <div class="provider-row">
            <div style="min-width:0;flex:1;padding-right:12px">
              <div class="item-title">${esc(item.name)} <span class="message-model">${item.type==='stdio'?'stdio':'http'}</span></div>
              <div class="item-sub" style="word-break:break-all">${esc(item.target)}${item.args?' '+esc(item.args):''}</div>
            </div>
            <div class="setting-actions" style="flex-shrink:0;align-items:center">
              <label class="toggle"><input type="checkbox" data-toggle-plugin="${esc(item.id)}" ${item.enabled!==false?'checked':''}><span></span></label>
              <button type="button" data-edit-plugin="${esc(item.id)}">${esc(t('编辑'))}</button>
            </div>
          </div>`).join(''):`<div class="empty-state">${esc(t('暂无外部插件或 MCP 配置'))}</div>`}
        <div class="setting-actions" style="margin-top:12px"><button class="primary" id="addPluginBtn">${esc(t('添加插件 / MCP'))}</button></div>
      </div>
    </details>`);
  $('#addPluginBtn').onclick=()=>pluginForm();
  $('#settingsView').querySelectorAll('[data-edit-plugin]').forEach(b=>b.onclick=()=>pluginForm(list.find(x=>x.id===b.dataset.editPlugin)));
  $('#settingsView').querySelectorAll('[data-toggle-plugin]').forEach(el=>el.onchange=guarded(async()=>{
    const next=(state.preferences.plugins||[]).map(x=>x.id===el.dataset.togglePlugin?{...x,enabled:el.checked}:x);
    await api('preferences.save',{plugins:next});state.preferences.plugins=next;notify(el.checked?tr('已启用插件','Plugin enabled'):tr('已停用插件','Plugin disabled'));
  }));
  $('#settingsView').querySelectorAll('[data-toggle-builtin]').forEach(el=>el.onchange=guarded(async()=>{
    const next={...(state.preferences.builtinTools||{}),[el.dataset.toggleBuiltin]:el.checked};
    await api('preferences.save',{builtinTools:next});state.preferences.builtinTools=next;notify(el.checked?tr('已启用工具','Tool enabled'):tr('已停用工具','Tool disabled'));
  }));
  for(const [id,update] of Object.entries({
    sdSpeedPreset:value=>({sd_fast_mode:!!value,...(value?{sd_speed_lora:value}:{})}),
    sdStylePreset:value=>({sd_style_lora:value})
  })){
    $('#'+id)?.addEventListener('change',guarded(async e=>{
      const next={...(state.preferences.builtinTools||{}),...update(e.target.value)};
      await api('preferences.save',{builtinTools:next});
      state.preferences.builtinTools=next;
      notify(tr('已保存生图 LoRA 设置','Saved image LoRA settings'));
    }));
  }
  $('#sdClipSkip')?.addEventListener('change',guarded(async e=>{
    const val=Number(e.target.value)||2;
    await api('preferences.save',{sdClipSkip:val});state.preferences.sdClipSkip=val;notify(tr(`CLIP 跳过层数已设为 ${val}`,`CLIP Skip set to ${val}`));
  }));
  $('#sdSteps')?.addEventListener('change',guarded(async e=>{
    let val=Math.round(Number(e.target.value)||0);
    if(val>0&&val<4)val=4;if(val>50)val=50;if(val<0)val=0;
    e.target.value=String(val);
    await api('preferences.save',{sdSteps:val});state.preferences.sdSteps=val;notify(val?tr(`生图步数已固定为 ${val} 步`,`Image steps set to ${val}`):tr('生图步数已恢复自动','Image steps reset to Auto'));
  }));
  $('#saveKbDirs')?.addEventListener('click',guarded(async()=>{
    const kbDirs=String($('#kbDirsInput')?.value||'').trim();
    await api('preferences.save',{kbDirs});state.preferences.kbDirs=kbDirs;
    notify(kbDirs?tr('本地知识库目录已保存','Knowledge base folders saved'):tr('已清空本地知识库目录','Knowledge base folders cleared'));
  }));
  $('#saveSearchApi')?.addEventListener('click',guarded(async()=>{
    const sp=$('#searchProvider').value,sk=$('#searchApiKey').value.trim();
    if(!sk&&state.preferences.hasSearchApiKey&&!await askSettings(tr('清除已保存的搜索密钥？取消可保留密钥并切换搜索服务。','Clear the saved search key? Cancel to keep it and switch providers.'))){
      await api('preferences.save',{searchProvider:sp});state.preferences.searchProvider=sp;notify(tr('已保留密钥','Saved key retained'));return;
    }
    await api('preferences.save',{searchProvider:sp,searchApiKey:sk});
    state.preferences.searchProvider=sp;state.preferences.hasSearchApiKey=!!sk;$('#searchApiKey').value='';$('#searchApiKey').placeholder=sk?tr('已加密保存，留空保存可清除','Saved securely. Save blank to clear'):'';
    notify(sp==='builtin'?tr('已切换为免费内置联网引擎','Switched to built-in free search'):sk?tr('高速联网搜索 API 已保存','Search API key saved'):tr('已保存（未填 Key 将回退内置）','Saved (will fall back to built-in without key)'));
  }));
  $('#mobileServerToggle')?.addEventListener('change',guarded(async e=>{
    const enabled=!!e.target.checked;
    await api('preferences.save',{mobileServerEnabled:enabled});state.preferences.mobileServerEnabled=enabled;
    notify(enabled?tr('已开启局域网手机访问服务','LAN mobile server enabled'):tr('已关闭局域网手机访问服务','LAN mobile server disabled'));
  }));
  bindRanges($('#settingsView'),guarded(async(key,value)=>{
    if(key==='sdCfgScale'){
      const val=value>0&&value<0.5?0.5:Math.round(value*10)/10;
      if(val!==value){const num=$('#sdCfgScale'),sl=$('#sdCfgScaleSlider');if(num)num.value=String(val);if(sl){sl.value=String(val);sl.style.setProperty('--range-fill',(val/12*100)+'%');}}
      await api('preferences.save',{sdCfgScale:val});state.preferences.sdCfgScale=val;
      notify(val?tr(`生图 CFG 已设为 ${val}`,`Image CFG set to ${val}`):tr('生图 CFG 已恢复自动','Image CFG reset to Auto'));
    }
  }));
}
function pluginForm(item){
  form(item?t('编辑插件 / MCP'):t('添加插件 / MCP'),
    input('name',tr('插件名称','Plugin Name'),item?.name)+
    `<div class="field"><label for="field-type">${esc(t('接入方式'))}</label><select id="field-type" name="type"><option value="stdio" ${(item?.type||'stdio')==='stdio'?'selected':''}>${esc(t('本地命令 (stdio)'))}</option><option value="http" ${item?.type==='http'?'selected':''}>${esc(t('HTTP / SSE 服务 (http)'))}</option></select></div>`+
    input('target',t('启动命令或服务 URL'),item?.target||'')+
    input('args',tr('启动参数（可选，stdio 适用）','Arguments (optional, for stdio)'),item?.args||'')+
    input('note',tr('备注说明（可选）','Notes (optional)'),item?.note||'')+
    (item?`<div class="setting-actions"><button type="button" id="deletePluginBtn" class="danger">${esc(t('删除插件'))}</button></div>`:''),
    async values=>{
      const list=[...(state.preferences.plugins||[])];
      const entry={id:item?.id||'plugin-'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),name:values.name.trim(),type:values.type,target:values.target.trim(),args:(values.args||'').trim(),note:(values.note||'').trim(),enabled:item?item.enabled!==false:true};
      const next=item?list.map(x=>x.id===item.id?entry:x):[...list,entry];
      await api('preferences.save',{plugins:next});state.preferences.plugins=next;
      await settings('plugins');
    });
  if(item)$('#deletePluginBtn').onclick=guarded(async()=>{
    const next=(state.preferences.plugins||[]).filter(x=>x.id!==item.id);
    await api('preferences.save',{plugins:next});state.preferences.plugins=next;
    $('#formDialog').close();await settings('plugins');
  });
}

let webSearchForced=localStorage.getItem('proficiency.webSearch')==='1';
function updateWebSearchToggle(){
  const btn=$('#webSearchToggle'),txt=$('#webSearchToggleText');
  if(!btn||!txt)return;
  btn.classList.toggle('is-active',webSearchForced);
  txt.textContent=t('联网');btn.title=webSearchForced?tr('联网搜索已开启（点击关闭）','Web search ON (click to disable)'):t('开启后每次提问自动联网检索最新资料');
}
$('#webSearchToggle')?.addEventListener('click',()=>{
  webSearchForced=!webSearchForced;
  localStorage.setItem('proficiency.webSearch',webSearchForced?'1':'0');
  updateWebSearchToggle();
  notify(webSearchForced?tr('已开启联网搜索','Web search enabled'):tr('已关闭联网搜索','Web search disabled'));
});
updateWebSearchToggle();

let rpBarTimer=null;
async function flushRoleplayBarSave(){
  if(rpBarTimer){clearTimeout(rpBarTimer);rpBarTimer=null;}
  if(pendingRpSave){const fn=pendingRpSave;pendingRpSave=null;await fn();}
}
async function renderRoleplayBar(sessionId){
  const bar=$('#roleplayBar');if(!bar)return;
  const s=current?.id===sessionId?current:null;
  if(!s?.project_id){bar.hidden=true;bar.innerHTML='';pendingRpSave=null;return;}
  const rp=await api('roleplay.projectGet',s.project_id).catch(()=>null);
  if(current?.id!==sessionId)return;
  if(!rp){bar.hidden=true;bar.innerHTML='';pendingRpSave=null;return;}
  const lw=Math.max(0,Math.min(5,Math.round(Number(rp.lewdness??0)||0)));
  const tierOpts=[{v:0,l:tr('0 · 日常','0 · Casual')},{v:1,l:tr('1 · 阶段一','1 · Stage 1')},{v:2,l:tr('2 · 阶段二','2 · Stage 2')},{v:3,l:tr('3 · 阶段三','3 · Stage 3')},{v:4,l:tr('4 · 阶段四','4 · Stage 4')},{v:5,l:tr('5 · 阶段五','5 · Stage 5')}].map(tier=>`<option value="${tier.v}" ${lw===tier.v?'selected':''}>${esc(tier.l)}</option>`).join('');
  bar.innerHTML=`<strong>${esc(tr('扮演：','Roleplay: '))}${esc(rp.card.name)}</strong><span>${esc(tr('称呼','You'))} <input id="rpBarUser" value="${esc(rp.userName||t('你'))}" style="width:74px"></span><span style="display:inline-flex;align-items:center;gap:6px">${esc(t('混乱度'))} <select id="rpBarLewd" style="width:auto">${tierOpts}</select></span>`;
  bar.hidden=false;
  const doSave=async(showToast=true)=>{
    if(current?.id!==sessionId)return;
    const latest=await api('roleplay.projectGet',s.project_id).catch(()=>rp);
    if(!latest?.cardId)return;
    await api('roleplay.projectSave',{projectId:s.project_id,cardId:latest.cardId,userName:$('#rpBarUser')?.value??latest.userName,lewdness:Number($('#rpBarLewd')?.value??latest.lewdness),customPreset:latest.customPreset||''});
    if(showToast)notify(tr('已更新本项目混乱度','Updated project chaos level'));
  };
  const scheduleSave=()=>{
    pendingRpSave=()=>doSave(false);
    clearTimeout(rpBarTimer);
    rpBarTimer=setTimeout(()=>guarded(()=>flushRoleplayBarSave())(),120);
  };
  $('#rpBarUser').oninput=scheduleSave;
  const saveImmediate=guarded(async()=>{if(rpBarTimer){clearTimeout(rpBarTimer);rpBarTimer=null;}pendingRpSave=null;await doSave(true);});
  $('#rpBarUser').onchange=saveImmediate;$('#rpBarLewd').onchange=saveImmediate;
}

const approvalQueue=[];
function renderApprovalInline(){
  const host=document.getElementById('approvalInline');
  if(!host)return;
  const curId=current?.id||'';
  const matching=approvalQueue.filter(r=>!r.sessionId||r.sessionId===curId);
  if(!matching.length||settingsTab){
    host.hidden=true;host.innerHTML='';return;
  }
  const req=matching[0];
  const isHigh=req.risk==='high';
  const more=matching.length>1?tr(`（另有 ${matching.length-1} 项待确认）`,` (+${matching.length-1} pending)`):'';
  host.innerHTML=`<div class="approval-inline-card ${isHigh?'is-high':''}" data-approval-id="${esc(req.approvalId)}"><div class="approval-inline-head"><h3>${esc(req.title||t('确认执行本地操作'))}${esc(more)}</h3><span class="approval-badge ${isHigh?'is-high':'is-mutate'}">${esc(isHigh?t('高风险 · 需确认'):t('本地修改'))}</span></div><div class="approval-tool">${esc(tr('工具：','Tool: '))}<code>${esc(req.tool||'')}</code></div><pre class="approval-detail">${esc(req.detail||'')}</pre><div class="approval-inline-actions"><button type="button" id="aprDeny">${esc(t('拒绝'))}</button>${isHigh||!req.sessionAllowed?'':`<button type="button" id="aprSession">${esc(t('本会话放行'))}</button>`}<button type="button" class="primary" id="aprOnce">${esc(t('允许本次'))}</button></div></div>`;
  host.hidden=false;
  let settled=false;
  const reply=async decision=>{
    if(settled)return;settled=true;
    const idx=approvalQueue.findIndex(x=>x.approvalId===req.approvalId);
    if(idx>=0)approvalQueue.splice(idx,1);
    renderApprovalInline();
    await api('tool.approve',{approvalId:req.approvalId,decision}).catch(()=>{});
  };
  host.querySelector('#aprDeny').onclick=()=>reply('deny');
  host.querySelector('#aprOnce').onclick=()=>reply('once');
  host.querySelector('#aprSession')?.addEventListener('click',()=>reply('session'));
  const scroll=$('#messageScroll');
  if(scroll)scroll.scrollTop=scroll.scrollHeight;
}
function clearSessionApprovals(sessionId){
  for(let i=approvalQueue.length-1;i>=0;i--){
    if(approvalQueue[i].sessionId===sessionId)approvalQueue.splice(i,1);
  }
  renderApprovalInline();
}
function showToolApproval(req){
  approvalQueue.push(req);
  if(settingsTab||(req.sessionId&&current?.id!==req.sessionId)){
    notify(tr('有待确认的本地操作，请切回对应对话处理','A local action needs confirmation — return to its chat'));
  }
  renderApprovalInline();
}

$('#handoffBtn')?.addEventListener('click',guarded(async()=>{
  if(!current)return;
  const btn=$('#handoffBtn');
  const prevText=btn.textContent;
  btn.disabled=true;btn.textContent=tr('提炼中…','Summarizing…');
  try{
    const res=await api('session.handoff',current.id);
    const summary=res?.summary||'';
    if(navigator.clipboard?.writeText)navigator.clipboard.writeText(summary).catch(()=>{});
    form(tr('新对话交接摘要（已复制到剪贴板）','Handoff Summary (Copied to Clipboard)'),`<div class="field"><label>${esc(t('可直接修改，或点击下方一键带入新对话'))}</label><textarea id="handoffText" name="summary" style="min-height:240px;font-family:inherit;line-height:1.6">${esc(summary)}</textarea></div>`,async vals=>{
      const text=String(vals.summary||summary).trim();
      if(navigator.clipboard?.writeText)navigator.clipboard.writeText(text).catch(()=>{});
      await newChat({projectId:current?.project_id||null});
      $('#prompt').value=tr(`【接续上一对话的任务交接单】\n${text}\n\n请基于以上交接单继续推进：`,`[Handoff Summary from Previous Chat]\n${text}\n\nPlease continue from the handoff above:`);
      resizePrompt();updateSend();$('#prompt').focus();
      notify(tr('已带入新对话，可直接发送或补充指示','Loaded into new chat — send or add instructions'));
    },t('带入新对话'));
  }finally{
    btn.textContent=prevText;btn.disabled=!current||state.active.includes(current?.id);
  }
}));


$('#brandHome')?.addEventListener('click',guarded(()=>showChat()));
$('#backToChat')?.addEventListener('click',guarded(()=>showChat()));
$('#toolsDockBtn')?.addEventListener('click',e=>{
  menu(e.currentTarget,[
    {label:tr('模型服务（云端 API）','Cloud Model Providers'),run:()=>settings('providers')},
    {label:tr('插件 · RAG 知识库与角色卡','Tools, RAG & Character Cards'),run:()=>settings('plugins')}
  ]);
});
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key==='\\'){e.preventDefault();document.body.classList.toggle('collapsed');}
});


window._selectingMsg=false;
$('#messages')?.addEventListener('pointerdown',e=>{
  if(!e.target.closest('button,a,input,textarea,select,summary'))window._selectingMsg=true;
});
const flushDeferredStreamHtml=()=>{
  window._selectingMsg=false;
  const sel=window.getSelection();
  if(sel&&!sel.isCollapsed)return;
  document.querySelectorAll('#messages .content[data-pending-html]').forEach(el=>{
    const h=el.dataset.pendingHtml;
    if(h&&el.dataset.lastHtml!==h){el.innerHTML=h;el.dataset.lastHtml=h;}
    delete el.dataset.pendingHtml;
  });
};
window.addEventListener('pointerup',flushDeferredStreamHtml);
window.addEventListener('pointercancel',flushDeferredStreamHtml);
document.addEventListener('selectionchange',()=>{if(!window._selectingMsg)flushDeferredStreamHtml();});


function patchStreamingBlocks(cEl,nextHtml,sel){
  const tmp=document.createElement('div');
  tmp.innerHTML=nextHtml;
  const newKids=[...tmp.children];
  if(!newKids.length){
    if(sel){cEl.dataset.pendingHtml=nextHtml;return;}
    cEl.innerHTML=nextHtml;cEl.dataset.lastHtml=nextHtml;delete cEl.dataset.pendingHtml;
    bindContentActions(cEl);
    return;
  }
  let deferred=false;
  const isNodeSelected=(node)=>!!(sel&&node&&(window._selectingMsg||(!sel.isCollapsed&&(node.contains(sel.anchorNode)||node.contains(sel.focusNode)))));
  const sameStableCard=(a,b)=>{
    if(!a||!b||a.tagName!==b.tagName)return false;
    if(a.classList.contains('html-artifact-card')&&b.classList.contains('html-artifact-card')){
      return a.dataset.htmlB64&&a.dataset.htmlB64===b.dataset.htmlB64;
    }
    if(a.classList.contains('tool-image-card')&&b.classList.contains('tool-image-card')){
      const ia=a.querySelector('img'),ib=b.querySelector('img');
      return ia&&ib&&ia.getAttribute('src')===ib.getAttribute('src');
    }
    if(a.classList.contains('svg-card')&&b.classList.contains('svg-card')){
      return a.outerHTML===b.outerHTML;
    }
    return a.outerHTML===b.outerHTML;
  };
  for(let i=0;i<newKids.length;i++){
    const cur=cEl.children[i];
    if(!cur){
      const cloned=newKids[i].cloneNode(true);
      cEl.appendChild(cloned);
      bindContentActions(cloned);
    }else if(cur.classList.contains('is-live-drawing')&&newKids[i].classList.contains('is-live-drawing')){
      updateLiveDrawingCard(cur,newKids[i]);
    }else if(cur.classList.contains('code-block')&&cur.classList.contains('is-streaming')&&newKids[i].classList.contains('code-block')&&newKids[i].classList.contains('is-streaming')){
      const curCode=cur.querySelector('pre code'),nextCode=newKids[i].querySelector('pre code');
      if(curCode&&nextCode){
        const curTxt=curCode.textContent||'',nextTxt=nextCode.textContent||'';
        if(nextTxt!==curTxt){
          if(curCode.firstChild?.nodeType===3&&nextTxt.startsWith(curTxt)){
            curCode.firstChild.appendData(nextTxt.slice(curTxt.length));
          }else{
            curCode.textContent=nextTxt;
          }
        }
      }
    }else if(!sameStableCard(cur,newKids[i])){
      if(isNodeSelected(cur)){deferred=true;}
      else{
        const cloned=newKids[i].cloneNode(true);
        cur.replaceWith(cloned);
        bindContentActions(cloned);
      }
    }
  }
  while(cEl.children.length>newKids.length){
    const last=cEl.lastElementChild;
    if(isNodeSelected(last)){deferred=true;break;}
    last.remove();
  }
  if(deferred){cEl.dataset.pendingHtml=nextHtml;}
  else{cEl.dataset.lastHtml=nextHtml;delete cEl.dataset.pendingHtml;}
}


// v43 UX Polish: Custom Window Controls, Code Copy, Scroll-to-Bottom, Esc Back-to-Chat
$('#winMin')?.addEventListener('click',()=>api('window.minimize').catch(()=>{}));
const toggleMax=async()=>{
  await api('window.maximize').catch(()=>null);
};
$('#winMax')?.addEventListener('click',toggleMax);
$('#winClose')?.addEventListener('click',()=>api('window.close').catch(()=>{}));
document.querySelector('.topbar')?.addEventListener('dblclick',e=>{
  if(!e.target.closest('button,input,select,a'))toggleMax();
});

$('#messages')?.addEventListener('click',async e=>{
  const btn=e.target.closest('.code-copy-btn');
  if(!btn)return;
  const code=btn.closest('.code-block')?.querySelector('pre code')?.textContent||'';
  if(!code)return;
  try{
    await navigator.clipboard.writeText(code);
    const old=btn.textContent;
    btn.textContent='已复制 ✓';
    setTimeout(()=>{btn.textContent=old;},1400);
  }catch{notify('复制失败');}
});

const msgScrollEl=$('#messageScroll'),scrollBtn=$('#scrollBottomBtn');
if(msgScrollEl&&scrollBtn){
  let scrollBtnRaf=0;
  const updateScrollBtn=()=>{
    if(scrollBtnRaf)return;
    scrollBtnRaf=requestAnimationFrame(()=>{
      scrollBtnRaf=0;
      const gap=msgScrollEl.scrollHeight-msgScrollEl.scrollTop-msgScrollEl.clientHeight;
      scrollBtn.hidden=!current||!!settingsTab||gap<220;
    });
  };
  msgScrollEl.addEventListener('scroll',updateScrollBtn,{passive:true});
  scrollBtn.addEventListener('click',()=>{msgScrollEl.scrollTo({top:msgScrollEl.scrollHeight,behavior:'smooth'});});
}

document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!document.querySelector('dialog[open]')&&$('#menu')?.hidden&&$('#quickPanel')?.hidden&&(settingsTab)){
    guarded(showChat)();
  }
});


function renderPptSlideHtml(slide, scale=1){
  const bg = slide?.bg || "#FFFFFF";
  const parts = [];
  const alignMap = { l: "left", ctr: "center", r: "right", just: "justify" };
  for (const sh of (slide?.shapes || [])) {
    const pos = `left:${sh.x}%;top:${sh.y}%;width:${sh.w}%;height:${sh.h}%;`;
    if (sh.kind === "image" && sh.src) {
      parts.push(`<img class="ppt-el ppt-img" style="${pos}" src="${esc(sh.src)}" alt="">`);
    } else if (sh.kind === "table" && Array.isArray(sh.rows)) {
      const trs = sh.rows.map(row => "<tr>" + row.map(cell => {
        const cbg = cell.fill ? `background:${cell.fill};` : "";
        const ps = (cell.paragraphs || []).map(p => {
          const al = alignMap[p.align] || "left";
          const runs = (p.runs || []).map(r => `<span style="font-size:${(r.size * scale).toFixed(2)}px;font-weight:${r.bold?700:400};color:${r.color||"#1e293b"}">${esc(r.text)}</span>`).join("");
          return `<div style="text-align:${al};line-height:1.3">${runs}</div>`;
        }).join("");
        return `<td style="${cbg}">${ps}</td>`;
      }).join("") + "</tr>").join("");
      parts.push(`<div class="ppt-el ppt-table-wrap" style="${pos}"><table class="ppt-table">${trs}</table></div>`);
    } else {
      const radius = sh.geom === "ellipse" ? "50%" : (sh.geom === "roundRect" ? `${(10 * scale).toFixed(1)}px` : "0");
      const fill = sh.fill ? `background:${sh.fill};` : "";
      const border = sh.border ? `border:${Math.max(0.75, 1 * scale).toFixed(2)}px solid ${sh.border};` : "";
      const isCenterShape = sh.geom === "ellipse";
      const ps = (sh.paragraphs || []).map(p => {
        const al = alignMap[p.align] || (isCenterShape ? "center" : "left");
        const runs = (p.runs || []).map(r => `<span style="font-size:${(r.size * scale).toFixed(2)}px;font-weight:${r.bold?700:400};color:${r.color||"#1e293b"}">${esc(r.text)}</span>`).join("");
        return `<div style="text-align:${al};line-height:1.32;margin-bottom:${(3 * scale).toFixed(1)}px">${runs}</div>`;
      }).join("");
      parts.push(`<div class="ppt-el ppt-shape${isCenterShape?" is-oval":""}" style="${pos}${fill}${border}border-radius:${radius};">${ps}</div>`);
    }
  }
  return `<div class="ppt-slide-canvas" style="background:${bg};">${parts.join("")}</div>`;
}

function renderDocxHtml(data){
  const renderRuns = (runs) => (runs || []).map(r => {
    const st = [
      r.size ? `font-size:${Math.max(12, Math.min(28, Math.round(r.size * 1.28)))}px` : "",
      r.bold ? "font-weight:700" : "",
      r.italic ? "font-style:italic" : "",
      r.color ? `color:${r.color}` : ""
    ].filter(Boolean).join(";");
    return `<span style="${st}">${esc(r.text).replace(/\n/g, "<br>")}</span>`;
  }).join("");
  const parts = (data.blocks || []).map(b => {
    if (b.kind === "p") {
      const cls = /heading\s*1|title/i.test(b.style || "") ? "doc-h1" : (/heading\s*2/i.test(b.style || "") ? "doc-h2" : "doc-p");
      return `<p class="${cls}" style="text-align:${b.align || "left"}">${renderRuns(b.runs)}</p>`;
    }
    if (b.kind === "table") {
      const isCallout = b.rows.length === 1 && b.rows[0].length === 1 && b.rows[0][0].leftAccent;
      if (isCallout) {
        const cell = b.rows[0][0];
        const inner = (cell.paragraphs || []).map(p => `<p>${renderRuns(p.runs)}</p>`).join("");
        return `<div class="doc-callout" style="background:${cell.fill || "var(--soft)"};border-left:4px solid ${cell.leftAccent}">${inner}</div>`;
      }
      const trs = b.rows.map((row, ri) => "<tr>" + row.map(cell => {
        const inner = (cell.paragraphs || []).map(p => `<div>${renderRuns(p.runs)}</div>`).join("");
        const tag = ri === 0 ? "th" : "td";
        return `<${tag} style="${cell.fill ? `background:${cell.fill};` : ""}">${inner}</${tag}>`;
      }).join("") + "</tr>").join("");
      return `<div class="doc-table-wrap"><table class="doc-table">${trs}</table></div>`;
    }
    return "";
  });
  return `<div class="doc-paper">${parts.join("") || `<p class=doc-p>${esc(tr("（空文档）","(Empty document)"))}</p>`}</div>`;
}

function renderXlsxSheetHtml(sheet){
  const rows = sheet?.rows || [];
  if (!rows.length) return `<div class="doc-paper"><p class="doc-p">${esc(t("（当前工作表为空）"))}</p></div>`;
  const trs = rows.map((row, ri) => "<tr>" + row.map(v => ri === 0 ? `<th>${esc(v)}</th>` : `<td>${esc(v)}</td>`).join("") + "</tr>").join("");
  const note = sheet.truncated ? `<div class="xlsx-trunc-note">${esc(t("已预览前 200 行数据，完整内容请点击右上角「用本地软件打开」。"))}</div>` : "";
  return `<div class="xlsx-table-wrap"><table class="xlsx-table">${trs}</table></div>${note}`;
}

async function openFilePreview(filePath, fileName){
  const data = await api("tool.previewFile", filePath);
  if (!data?.kind) throw Error(tr("无法预览该文件","Cannot preview this file"));
  let dlg = document.getElementById("pptxPreviewDialog");
  if (!dlg) {
    dlg = document.createElement("dialog");
    dlg.id = "pptxPreviewDialog";
    dlg.className = "html-full-dialog ppt-preview-dialog";
    document.body.appendChild(dlg);
  }
  if (data.kind === "pptx") {
    if (!data.slides?.length) throw Error(tr("该 PPT 暂无可预览的幻灯片","No previewable slides in this presentation"));
    let idx = 0;
    const total = data.slides.length;
    dlg.innerHTML = `
      <div class="html-full-head">
        <span class="ppt-preview-title">${esc(fileName || tr("PPT 预览","PPT Preview"))} <em id="pptCounter">1 / ${total}</em></span>
        <div class="ppt-preview-ops">
          <button type="button" id="pptPrev">${esc(t("上一页"))}</button>
          <button type="button" id="pptNext">${esc(t("下一页"))}</button>
          <button type="button" id="pptOpenSys">${esc(t("用本地软件打开"))}</button>
          <button type="button" id="closePptPreview">${esc(t("关闭"))}</button>
        </div>
      </div>
      <div class="ppt-preview-stage-wrap"><div class="ppt-preview-stage" id="pptStage"></div></div>
      <div class="ppt-preview-thumbs" id="pptThumbs"></div>`;
    const stage = dlg.querySelector("#pptStage");
    const counter = dlg.querySelector("#pptCounter");
    const thumbs = dlg.querySelector("#pptThumbs");
    const renderCurrent = () => {
      const stageW = Math.max(320, stage.clientWidth || 960);
      const scale = stageW / 960;
      stage.innerHTML = renderPptSlideHtml(data.slides[idx], scale);
      counter.textContent = `${idx + 1} / ${total}`;
      dlg.querySelector("#pptPrev").disabled = idx <= 0;
      dlg.querySelector("#pptNext").disabled = idx >= total - 1;
      thumbs.querySelectorAll(".ppt-thumb").forEach((el, ti) => el.classList.toggle("is-active", ti === idx));
    };
    thumbs.innerHTML = data.slides.map((s, ti) => `<button type="button" class="ppt-thumb${ti===0?" is-active":""}" data-slide-idx="${ti}"><div class="ppt-thumb-box">${renderPptSlideHtml(s, 144 / 960)}</div><span>${ti + 1}</span></button>`).join("");
    thumbs.querySelectorAll(".ppt-thumb").forEach(btn => btn.onclick = () => { idx = Number(btn.dataset.slideIdx) || 0; renderCurrent(); });
    dlg.querySelector("#pptPrev").onclick = () => { if (idx > 0) { idx--; renderCurrent(); } };
    dlg.querySelector("#pptNext").onclick = () => { if (idx < total - 1) { idx++; renderCurrent(); } };
    dlg.querySelector("#pptOpenSys").onclick = guarded(() => api("tool.openFile", filePath));
    const onKey = (ev) => {
      if (!dlg.open) return;
      if (ev.key === "ArrowLeft" && idx > 0) { ev.preventDefault(); idx--; renderCurrent(); }
      else if ((ev.key === "ArrowRight" || ev.key === " ") && idx < total - 1) { ev.preventDefault(); idx++; renderCurrent(); }
    };
    const onResize = () => { if (dlg.open) renderCurrent(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    dlg.onclose = () => { window.removeEventListener("keydown", onKey); window.removeEventListener("resize", onResize); };
    dlg.querySelector("#closePptPreview").onclick = () => dlg.close();
    if (!dlg.open) dlg.showModal();
    requestAnimationFrame(renderCurrent);
    return;
  }
  let bodyHtml = "";
  let badgeText = "";
  if (data.kind === "glb") {
    badgeText=tr("拖动旋转 · 滚轮缩放","Drag to orbit · Scroll to zoom");
    bodyHtml='<iframe title="GLB" sandbox="allow-scripts" class="office-pdf-frame"></iframe>';
  } else if (data.kind === "docx") {
    badgeText = tr("Word 文档","Word Doc");
    bodyHtml = `<div class="office-scroll-body">${renderDocxHtml(data)}</div>`;
  } else if (data.kind === "xlsx") {
    const sheets = data.sheets || [];
    badgeText = tr(`${sheets.length} 个工作表`,`${sheets.length} sheets`);
    const tabs = sheets.map((s, i) => `<button type="button" class="xlsx-tab${i===0?" is-active":""}" data-sheet-idx="${i}">${esc(s.name)}</button>`).join("");
    bodyHtml = `<div class="xlsx-tabs" id="xlsxTabs">${tabs}</div><div class="office-scroll-body" id="xlsxBody">${renderXlsxSheetHtml(sheets[0])}</div>`;
  } else if (data.kind === "pdf") {
    badgeText = tr("PDF 文档","PDF");
    bodyHtml = `<iframe class="office-pdf-frame" src="${esc(data.fileUrl)}"></iframe>`;
  } else {
    badgeText = (data.ext || tr("文本","TEXT")).toUpperCase();
    bodyHtml = `<div class="office-scroll-body"><pre class="office-text-pre"><code>${esc(data.content || "")}</code></pre>${data.truncated ? `<div class="xlsx-trunc-note">${esc(t("文件较大，仅展示前 120 KB。"))}</div>` : ""}</div>`;
  }
  dlg.innerHTML = `
    <div class="html-full-head">
      <span class="ppt-preview-title">${esc(fileName || tr("文件预览","File Preview"))} <em>${esc(badgeText)}</em></span>
      <div class="ppt-preview-ops">
        <button type="button" id="pptOpenSys">${esc(t("用本地软件打开"))}</button>
        <button type="button" id="closePptPreview">${esc(t("关闭"))}</button>
      </div>
    </div>
    ${bodyHtml}`;
  dlg.onclose = null;
  if(data.kind==="glb"){
    const frame=dlg.querySelector("iframe");
    dlg.querySelector("#pptOpenSys").hidden=true;
    frame.srcdoc=data.html;
    dlg.onclose=()=>frame.remove();
  }
  dlg.querySelector("#pptOpenSys").onclick = guarded(() => api("tool.openFile", filePath));
  dlg.querySelector("#closePptPreview").onclick = () => dlg.close();
  if (data.kind === "xlsx") {
    const bodyEl = dlg.querySelector("#xlsxBody");
    dlg.querySelectorAll("[data-sheet-idx]").forEach(btn => btn.onclick = () => {
      const si = Number(btn.dataset.sheetIdx) || 0;
      dlg.querySelectorAll("[data-sheet-idx]").forEach(x => x.classList.toggle("is-active", x === btn));
      bodyEl.innerHTML = renderXlsxSheetHtml((data.sheets || [])[si]);
    });
  }
  if (!dlg.open) dlg.showModal();
}

$('#breadcrumb')?.addEventListener('dblclick',()=>{if(!current||settingsTab)return;form(t('重命名对话'),input('title',t('对话标题'),current.title),async v=>{if(!v.title.trim())return;await api('session.update',{id:current.id,title:v.title.trim()});await refresh();},t('保存'));});
