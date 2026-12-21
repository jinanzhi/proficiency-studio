'use strict';
async function queueText(kind){
  const id=current?.id,input=$('#prompt'),text=input.value;
  if(!id||!text.trim())return;
  if(draftAttachments.length||uploadingAttachments)return notify(tr('补充和排队仅支持文字，附件请在本轮结束后发送。','Send attachments after this turn. Queued messages support text only.'));
  if(input.dataset.queueing)return;
  input.dataset.queueing='1';
  try{
    const queue=await api('chat.queue',{id,text,kind});
    if(current?.id!==id)return;
    current.queue=queue;
    if(input.value===text){input.value='';saveDraft();resizePrompt();}
    updateSend();
  }finally{delete input.dataset.queueing;}
}
function renderTurnControls(busy,stopping){
  const bar=$('#turnControls');
  if(!bar)return;
  const id=current?.id,queue=current?.queue||[],branches=current?.branches||[];
  bar.hidden=!id||(!busy&&!queue.length&&!branches.length);
  if(bar.hidden)return;
  const canSend=!!$('#prompt').value.trim()&&!stopping;
  const signature=JSON.stringify([id,queue,branches,busy,canSend,isEn()]);
  if(bar.dataset.signature===signature)return;
  bar.dataset.signature=signature;
  bar.replaceChildren();
  function chip(label,fn,title,disabled=false){
    const b=document.createElement('button');
    b.type='button';b.textContent=label;b.title=title||label;b.disabled=disabled;
    b.onclick=guarded(fn);bar.append(b);
  }
  if(busy){
    chip(tr('补充要求','Steer'),()=>queueText('steer'),tr('下一步生效，若已结束则接着发送 · Ctrl+Enter','Apply at the next step or send after this reply · Ctrl+Enter'),!canSend);
    chip(tr('排队发送','Queue'),()=>queueText('follow'),tr('本轮完成后发送','Send after this reply'),!canSend);
  }else if(queue.length)chip(tr('继续队列','Resume queue'),()=>api('chat.resumeQueue',id));
  for(const q of queue)chip((q.kind==='steer'?tr('补充','Steer'):tr('排队','Queued'))+' · '+q.content.slice(0,18)+' ×',async()=>{
    const items=await api('chat.unqueue',{id,seq:q.seq});
    if(current?.id===id){current.queue=items;updateSend();}
  },tr('移出队列 · ','Remove · ')+q.content);
  for(const b of branches)chip((b.parent===id?'↳ ':'↰ ')+b.title,()=>openSession(b.id));
}
