'use strict';
importScripts('pair.js');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function post(route,data={}){
  const r=await fetch(BASE+route,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+KEY,'content-type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(5000)});
  if(!r.ok)throw Error('工作台已断开');
  return r.json();
}
// Chrome pauses animation frames in minimized windows. Keep streaming text rendering.
function renderHidden(){
  if(window.__workbenchFrames)return;
  window.__workbenchFrames=true;
  const frame=window.requestAnimationFrame.bind(window);
  const cancel=window.cancelAnimationFrame.bind(window);
  let seq=0;
  const jobs=new Map();
  let timer;
  function tick(){
    timer=null;
    const batch=[...jobs];
    const now=performance.now();
    for(const [id,fn] of batch)if(jobs.delete(id)){
      try{fn(now);}catch(e){console.error(e);}
    }
  }
  window.requestAnimationFrame=fn=>{
    if(!document.hidden)return frame(fn);
    const id=--seq;
    jobs.set(id,fn);
    if(!timer)timer=setTimeout(tick,40);
    return id;
  };
  window.cancelAnimationFrame=id=>id<0?jobs.delete(id):cancel(id);
}
// Runs only in the tab created for this job.
function page(action,input,key,previous=0){
  if(location.origin!=='https://gemini.google.com')return {};
  const visible=e=>!!e?.getClientRects().length;
  const find=s=>[...document.querySelectorAll(s)].find(visible);
  const count=document.querySelectorAll('model-response').length;
  const own=!!key&&globalThis.__psTemp===key;
  const prior=[...document.querySelectorAll('model-response')].at(-1);
  const continuing=own&&count>0&&prior===globalThis.__psLast&&
    [...document.querySelectorAll('span,div,h1,h2,p,button')].some(e=>
      !e.childElementCount&&/^(临时对话|臨時對話|Temporary chat)$/i.test(e.textContent.trim())&&visible(e)&&
      !e.closest('model-response,user-query,nav,aside,[contenteditable],a'));
  if(action==='owned')return {owned:own,continuing,count,draft:!!document.querySelector('[contenteditable=true]')?.innerText?.trim()};
  if(action!=='read'){
    const buttons=[...document.querySelectorAll('button[aria-label],button[title]')].filter(visible);
    const label=b=>(b.getAttribute('aria-label')||b.getAttribute('title')||'').trim();
    const active=buttons.some(b=>/^(关闭临时对话|關閉臨時對話|(?:turn off|end|exit|close) temporary chat)$/i.test(label(b)));
    if(!active&&!continuing){
      if(action==='fill')return {error:'临时对话已失效，未发送。'};
      if(action==='send')return {error:'临时对话已关闭，未发送。'};
      if(action==='prepare'){
        const start=buttons.find(b=>/^(开启临时对话|開啟臨時對話|(?:turn on|start|open)(?: a)? temporary chat)$/i.test(label(b)));
        if(start&&!start.disabled){start.click();return {switching:true};}
      }
      return {};
    }
    if(action==='prepare'||action==='verify'){if(key)globalThis.__psTemp=key;return {ready:true};}
  }
  const box=find('rich-textarea [contenteditable="true"],.ql-editor[contenteditable="true"],[role=textbox][contenteditable=true]');
  if(action==='fill'){
    if(!box)return {};
    if(box.innerText.trim())throw Error('Gemini 网页有未发送的草稿');
    box.focus({preventScroll:true});document.execCommand('insertText',false,input);
    const normalize=s=>s.replace(/\s+/g,'');
    if(normalize(box.innerText)!==normalize(input))throw Error('网页未完整接收输入');
    return {filled:true};
  }
  if(action==='send'){
    const send=find('button.send-button,button[aria-label*="发送"],button[aria-label*="Send"]');
    if(!send||send.disabled||send.getAttribute('aria-disabled')==='true')return {};
    send.click();return {sent:true};
  }
  if(count<=previous)return {};
  const answer=prior;
  if(answer)globalThis.__psLast=answer;
  const body=answer?.querySelector('message-content,.markdown,.model-response-text');
  const busy=!!find('button.stop,button[aria-label*="Stop"],button[aria-label*="停止"],.response-container.streaming');
  const pictures=[...answer.querySelectorAll?.('img')||[]].filter(i=>i.closest('generated-image,generated-image-container,image-generation-result')||i.naturalWidth>=256&&i.naturalHeight>=256);
  const images=pictures.map(i=>i.currentSrc||i.src).filter(Boolean).slice(0,4);
  if(action==='capture'){
    const img=pictures.find(i=>(i.currentSrc||i.src)===input);
    if(!img?.naturalWidth||img.naturalWidth*img.naturalHeight>25000000)return {};
    const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    try{
      canvas.getContext('2d').drawImage(img,0,0);
      const data=canvas.toDataURL('image/png').split(',')[1];
      return data?.length<=16777216?{data}:{};
    }catch{return {};}
  }
  const waiting=pictures.some(i=>!i.complete||!i.naturalWidth);
  return {count,images,text:body?.innerText?.trim()|| (images.length?'Gemini': ''),busy:busy||waiting,complete:!!answer?.querySelector('message-actions,button[aria-label*="Copy"],button[aria-label*="复制"]')};
}
async function imageData(src){
  const url=new URL(src);
  if(url.protocol!=='https:'||!/^lh\d+\.googleusercontent\.com$/.test(url.hostname))throw Error('网页图片来源不支持：'+url.hostname);
  const response=await fetch(src,{credentials:'include',signal:AbortSignal.timeout(30000)});
  if(!response.ok||!response.headers.get('content-type')?.startsWith('image/'))throw Error('Gemini 图片下载失败 HTTP '+response.status);
  const blob=await response.blob();
  if(blob.size>12*1024*1024)throw Error('Gemini 图片超过 12 MB');
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error('图片读取失败'));
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(blob);
  });
}
let currentPage;
async function inspect(p){
  if(!p)return;
  try{
    if((await chrome.tabs.get(p.id)).windowId!==p.windowId)return false;
    const [frame]=await chrome.scripting.executeScript({target:{tabId:p.id},func:page,args:['owned','',p.token]});
    if(frame.result?.owned&&!frame.result.draft&&frame.result.count===p.count)return frame.result.continuing?'ready':'owned';
  }catch{}
}
async function release(){
  const p=currentPage;currentPage=null;
  if(await inspect(p))await chrome.tabs.remove(p.id).catch(()=>{});
}
async function run(job){
  const reuse=!!job.resume&&currentPage?.key===job.resume&&(await inspect(currentPage))==='ready';
  if(!reuse){
    await release();
    const host=await chrome.windows.create({url:'about:blank',state:'minimized',focused:false,type:'normal'});
    const [t]=host.tabs||await chrome.tabs.query({windowId:host.id});
    if(!t)throw Error('无法创建 Gemini 后台窗口');
    try{
      await chrome.windows.update(host.id,{state:'minimized'});
      const state=await chrome.windows.get(host.id);
      if(state.state!=='minimized')throw Error('Chrome 后台窗口无法最小化');
      await chrome.tabs.update(t.id,{url:'https://gemini.google.com/app'});
    }catch(e){await chrome.tabs.remove(t.id).catch(()=>{});throw e;}
    currentPage={id:t.id,windowId:host.id,count:0,token:job.id};
  }
  const tab=currentPage;
  const input=reuse?job.delta:job.input;
  let done=false;
  let action=reuse?'fill':'prepare',last='',since=0,sent=false;
  try{
    for(let n=0;n<280;n++){
      await sleep(1000);
      await post('/check',{id:job.id});
      const current=await chrome.tabs.get(tab.id);
      if(!sent&&n>45)throw Error('未确认 Gemini 临时对话或输入框不可用，未发送。');
      if(current.status!=='complete'&&!sent)continue;
      if(!current.url?.startsWith('https://gemini.google.com/'))continue;
      if(current.windowId!==tab.windowId)throw Error('Gemini 标签页已移出专用窗口，请重试');
      const [frame]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:page,args:[action,action==='fill'?input:'',tab.token,tab.count]});
      const r=frame.result;
      if(!r)throw Error('Gemini 网页结构已变化，请检查浏览器');
      if(r.error)throw Error(r.error);
      if(r.switching)action='verify';
      if(r.ready){
        await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:renderHidden});
        action='fill';
      }
      if(r.filled)action='send';
      if(r.sent){sent=true;action='read';}
      if(r.count)tab.seen=r.count;
      if(!r.text||r.busy){since=0;continue;}
      if(!since||last!==r.text||tab.imageCount!==r.images.length){tab.imageCount=r.images.length;since=Date.now();last=r.text;continue;}
      if(/^\s*\{\s*"tool"\s*:/.test(last)){
        try{JSON.parse(last);}catch{
          if(Date.now()-since>30000)throw Error('Gemini 工具指令不完整，请重试。');
          continue;
        }
      }
      if(Date.now()-since>(r.complete?2000:12000)){
        for(const src of new Set(r.images)){
          const [copy]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:page,args:['capture',src,tab.token,tab.count]});
          const data=copy.result?.data||await imageData(src);
          await post('/image',{id:job.id,data});
        }
        tab.count=r.count;tab.key=job.key;tab.until=Date.now()+300000;
        await post('/done',{id:job.id,text:last});
        done=true;
        return;
      }
    }
    throw Error('未收到完整回复');
  }catch(e){
    await post('/done',{id:job.id,error:e.message}).catch(()=>{});
  }finally{
    if(!done){if(tab.seen)tab.count=tab.seen;await release();}
  }
}
let polling=false;
async function connect(){
  if(polling)return;
  polling=true;
  try{
    for(;;){
      const job=await post('/take-temporary');
      await chrome.action.setBadgeText({text:job.id?'…':'ON'});
      if(job.id)await run(job).catch(e=>post('/done',{id:job.id,error:e.message}));
      else {
        if(currentPage&&Date.now()>currentPage.until)await release();
        await sleep(1800);
      }
    }
  }catch{}finally{await release();polling=false;await chrome.action.setBadgeText({text:'OFF'});}
}
chrome.alarms?.onAlarm.addListener(a=>{if(a.name==='connect')connect();});
chrome.alarms?.create('connect',{periodInMinutes:0.5});
chrome.action.onClicked.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.runtime.onStartup?.addListener(connect);
