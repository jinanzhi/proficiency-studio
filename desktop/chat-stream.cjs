// Keep reasoning separate from the answer, including servers that send raw think tags or tool_calls.
function detectContentLoop(text){
  if(!text||text.length<240)return -1;
  const winLen=Math.min(text.length,2400);
  const winStart=text.length-winLen;
  const win=text.slice(winStart);
  const probe=win.slice(-50);
  if(probe.trim().length<30)return -1;
  if(new Set(probe.replace(/\s+/g,'')).size<14)return -1;
  const positions=[];
  let pos=0;
  while((pos=win.indexOf(probe,pos))>=0){
    positions.push(pos);
    pos+=probe.length;
  }
  if(positions.length<3)return -1;
  const period=positions[positions.length-1]-positions[positions.length-2];
  if(period<=0)return -1;
  const cut=winStart+positions[1]-Math.max(0,period-probe.length);
  return Math.max(0,cut);
}

async function streamAnswer({post,messages,options,local,onDelta,onRecover,onToolProgress,signal}){
  let content='',reasoning='',toolCalls=[],lastToolTick=0;
  async function attempt(body){
    signal?.throwIfAborted();
    toolCalls=[];
    const response=await post(body);
    if(!response.ok){const text=await response.text();let reason;try{const error=JSON.parse(text);reason=error.error?.message||error.message;}catch{}throw Error(reason||'请求失败：HTTP '+response.status);}
    const decoder=new TextDecoder();let buffer='',raw='',separate='',loopBroken=false,lastLoopCheck=0,finished=false;
    function publish(final=false){
      if(signal?.aborted)return separate;
      if(loopBroken)return separate;
      let answer='',thought='',rest=raw,inside=false,seenOpenThink=false;
      const openTag='<think>',closeTag='</think>';
      while(rest){
        if(inside){
          const index=rest.indexOf(closeTag);
          if(index<0){
            let held=0;
            if(!final)for(let n=1;n<closeTag.length;n++)if(rest.endsWith(closeTag.slice(0,n)))held=n;
            thought+=held?rest.slice(0,-held):rest;
            break;
          }
          thought+=rest.slice(0,index);
          rest=rest.slice(index+closeTag.length);
          inside=false;
        }else{
          const openIdx=rest.indexOf(openTag);
          const closeIdx=rest.indexOf(closeTag);
          if(openIdx<0&&closeIdx<0){
            let held=0;
            if(!final){
              for(const t of [openTag,closeTag]){
                for(let n=1;n<t.length;n++)if(rest.endsWith(t.slice(0,n))&&n>held)held=n;
              }
            }
            answer+=held?rest.slice(0,-held):rest;
            break;
          }
          if(closeIdx>=0&&(openIdx<0||closeIdx<openIdx)){
            if(!seenOpenThink){
              thought+=answer+rest.slice(0,closeIdx);
              answer='';
              rest=rest.slice(closeIdx+closeTag.length).replace(/^\r?\n+/,'');
            }else{
              answer+=rest.slice(0,closeIdx);
              rest=rest.slice(closeIdx+closeTag.length);
            }
          }else{
            answer+=rest.slice(0,openIdx);
            rest=rest.slice(openIdx+openTag.length);
            inside=true;
            seenOpenThink=true;
          }
        }
      }
      if(!final&&answer.length>=240&&answer.length-lastLoopCheck>=40){
        lastLoopCheck=answer.length;
        const cutAt=detectContentLoop(answer);
        if(cutAt>0){
          loopBroken=true;
          content=answer.slice(0,cutAt).trimEnd()+'\n\n（检测到重复循环，已自动停止生成）';
          onDelta({content,reasoning:reasoning+separate+thought});
          return separate+thought;
        }
      }
      content=answer;onDelta({content,reasoning:reasoning+separate+thought});
      return separate+thought;
    }
    function consume(line){
      if(loopBroken)return;
      if(!line.startsWith('data:'))return;const value=line.slice(5).trim();if(!value)return;if(value==='[DONE]'){finished=true;return;}
      const chunk=JSON.parse(value);if(chunk.error)throw Error(chunk.error.message||'模型服务返回错误');
      const delta=chunk.choices?.[0]?.delta;if(!delta)return;
      if(Array.isArray(delta.tool_calls)){
        for(const tc of delta.tool_calls){
          const idx=Number.isInteger(tc.index)?tc.index:0;
          if(!toolCalls[idx])toolCalls[idx]={id:tc.id||('call_'+idx),type:'function',function:{name:'',arguments:''}};
          if(tc.id)toolCalls[idx].id=tc.id;
          if(tc.function?.name)toolCalls[idx].function.name+=tc.function.name;
          if(tc.function?.arguments)toolCalls[idx].function.arguments+=tc.function.arguments;
          const argStr=toolCalls[idx].function.arguments;
          const nowTs=Date.now();
          if(onToolProgress&&toolCalls[idx].function.name&&(nowTs-lastToolTick>280)){
            lastToolTick=nowTs;
            onToolProgress(toolCalls[idx].function.name,argStr.length);
          }
          if(argStr.length>36000){
            throw Error(`工具 ${toolCalls[idx].function.name||'tool'} 参数过长（已超 36,000 字，疑似陷入无限循环），已自动熔断`);
          }
          if(argStr.length>=1400&&argStr.length%250<25){
            const tail=argStr.slice(-140);
            if(tail.trim().length>=50){
              const windowStr=argStr.slice(-900);
              let hits=0,pos=0;
              while((pos=windowStr.indexOf(tail,pos))>=0){hits++;pos+=tail.length;}
              if(hits>=5)throw Error(`检测到模型在编写 ${toolCalls[idx].function.name||'tool'} 参数时陷入复读死循环，已自动熔断`);
            }
          }
        }
      }
      raw+=delta.content||'';separate+=delta.reasoning_content||delta.reasoning||'';publish();
    }
    let lastYield=Date.now();
    try{
      for await(const chunk of response.body){
        signal?.throwIfAborted();
        buffer+=decoder.decode(chunk,{stream:true});
        let newline;
        while((newline=buffer.indexOf('\n'))>=0){
          // Give the IPC stop handler a turn even during a burst of buffered SSE.
          if(Date.now()-lastYield>=16){
            await new Promise(resolve=>setImmediate(resolve));
            lastYield=Date.now();
          }
          signal?.throwIfAborted();
          consume(buffer.slice(0,newline).replace(/\r$/,''));
          buffer=buffer.slice(newline+1);
          if(loopBroken||finished)break;
        }
        if(loopBroken||finished)break;
      }
      if(!loopBroken&&!finished){
        buffer+=decoder.decode();
        if(buffer.trim())consume(buffer.trim());
      }
    }finally{reasoning+=publish(true);}
  }
  await attempt({messages,stream:true,...options});
  signal?.throwIfAborted();
  toolCalls=toolCalls.filter(tc=>tc&&tc.function?.name);
  if(toolCalls.length>=2&&toolCalls.every(tc=>{const a=String(tc.function.arguments||'').trim();return !a||a==='{}'||a==='null';}))toolCalls=[];
  if(toolCalls.length)return {content,reasoning,toolCalls};
  if(!content.trim()&&reasoning.trim()){
    onRecover?.();
    const effortOnly=local&&!('reasoning_budget_tokens' in options)&&options.reasoning_effort!==undefined;
    const hasEffort=options.reasoning_effort!==undefined;
    const offEffort=effortOnly?'none':'off';
    const retry={...options,...(local?(effortOnly?{chat_template_kwargs:{...options.chat_template_kwargs,enable_thinking:false,reasoning_effort:'none'},reasoning_effort:'none'}:{chat_template_kwargs:{...options.chat_template_kwargs,enable_thinking:false,...(hasEffort?{reasoning_effort:offEffort}:{})},...(hasEffort?{reasoning_effort:offEffort}:{}),reasoning_budget_tokens:0}):{reasoning_effort:options.reasoning_effort?'low':undefined})};
    const recoverMsg=Array.isArray(options?.tools)&&options.tools.length?'请直接继续完成上一条请求（如需调用工具请立即发起真实工具调用，否则直接给出最终回答），不要重复思考过程。':'请直接给出上一条问题的最终回答，不输出思考过程。';
    await attempt({messages:[...messages,{role:'user',content:recoverMsg}],stream:true,...retry});
    toolCalls=toolCalls.filter(tc=>tc&&tc.function?.name);
    if(toolCalls.length)return {content,reasoning,toolCalls};
  }
  if(!content.trim())throw Error(reasoning.trim()?'模型仅返回思考过程，补答后仍未返回正文。请关闭思考或增加最大生成长度后重试。':'模型没有返回正文，请重试。');
  return {content,reasoning};
}
module.exports={streamAnswer,detectContentLoop};
