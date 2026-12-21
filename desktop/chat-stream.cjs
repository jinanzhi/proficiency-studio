const {resolveName}=require('./lib/tool-match.cjs');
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

const {safePrefix,openPrompt,repeatedImageArgs}=require('./lib/image-arguments.cjs');
const IMAGE_ARG_LIMIT=2000;
const isImage=name=>name==='sd_paint_png'||name==='generate_image';
function imageFailure(){
  return Object.assign(Error('生图参数不完整或超过 '+IMAGE_ARG_LIMIT+' 字符，无法安全闭合，本次绘图已停止。'),{code:'IMAGE_ARGUMENTS'});
}
function parseImageObject(text){
  try{
    const obj=JSON.parse(text);
    if(obj&&typeof obj==='object'&&!Array.isArray(obj))return obj;
  }catch{}
}
// Commit only fully parsed top-level fields. A partial numeric value
// must never be treated as a completed dimension, seed or sampling weight.
function recoverImagePrefix(prefix){
  for(let i=prefix.lastIndexOf(',');i>0;i=prefix.lastIndexOf(',',i-1)){
    const saved=parseImageObject(prefix.slice(0,i)+'}');
    if(!saved)continue;
    const tail=prefix.slice(i+1).trimStart();
    if(/"(?:source_attachment|source_latest|model|upscale|strength)"\s*:/.test(tail))return;
    if(!/^"(?:width|height|steps|cfg_scale|sampler|seed|negative_prompt|loras)"\s*:/.test(tail))return;
    if(/^"loras"\s*:/.test(tail)){
      // Keep whole LoRA entries, never a partial name or weight.
      const list=tail.slice(tail.indexOf(':')+1).trimStart();
      for(let j=list.lastIndexOf('}');j>=0;j=list.lastIndexOf('}',j-1)){
        try{
          const items=JSON.parse(list.slice(0,j+1)+']');
          if(items.every(x=>typeof x?.name==='string'&&x.name.trim()))saved.loras=items;
          break;
        }catch{}
        if(j===0)break;
      }
    }
    return saved;
  }
}
function closeImageArgs(fn,onClosed){
  if(!isImage(fn.name))return;
  const raw=fn.arguments;
  let obj=parseImageObject(raw);
  if(obj&&raw.length<=IMAGE_ARG_LIMIT&&(!obj.negative_prompt||obj.prompt?.trim?.()||obj.source_latest||obj.source_attachment||obj.upscale))return;
  if(!obj){
    const prefix=raw.slice(0,IMAGE_ARG_LIMIT).trimEnd();
    // A cut number could be the first digits of a different width, seed or weight.
    const end=prefix.replace(/,\s*$/,'').trimEnd();
    if(!/\d$/.test(end)||end!==prefix){
      for(const suffix of ['','}',']}','}]}']){
        obj=parseImageObject(end+suffix);
        if(obj)break;
      }
    }
    if(!obj){
      const field=openPrompt(prefix);
      if(field){
        obj=field.obj;
        obj[field.key]=safePrefix(obj[field.key],raw.length>IMAGE_ARG_LIMIT);
      }else obj=recoverImagePrefix(prefix);
    }
  }
  if(obj?.negative_prompt&&!obj.prompt?.trim?.()&&!obj.source_attachment&&!obj.source_latest&&!obj.upscale)
    throw Object.assign(imageFailure(),{missingPositive:fn.name});
  if(!obj||typeof obj.prompt!=='string'||!obj.prompt.trim())throw imageFailure();
  let json=JSON.stringify(obj);
  if(json.length>IMAGE_ARG_LIMIT&&typeof obj.negative_prompt==='string'&&json.length-obj.negative_prompt.length>=IMAGE_ARG_LIMIT){
    delete obj.negative_prompt;
    json=JSON.stringify(obj);
  }
  for(const key of ['negative_prompt','prompt']){
    if(json.length<=IMAGE_ARG_LIMIT)break;
    if(typeof obj[key]!=='string')continue;
    const keep=Math.max(key==='prompt'?1:0,obj[key].length-(json.length-IMAGE_ARG_LIMIT));
    obj[key]=safePrefix(obj[key].slice(0,keep));
    json=JSON.stringify(obj);
  }
  if(json.length>IMAGE_ARG_LIMIT||!obj.prompt.trim())throw imageFailure();
  fn.arguments=json;
  onClosed?.(json.length);
}

async function streamAnswer({post,messages,options,local,onDelta,onPromptProgress,onRecover,onRetry,pendingGuide,onImageClosed,onToolProgress,signal}){
  let content='',reasoning='',toolCalls=[],lastToolTick=0;
  let retries=0;
  async function request(body){
    for(;;){
      signal?.throwIfAborted();
      const response=await post(body);
      if(response.ok)return response;
      const text=await response.text();
      let reason;
      try{
        const parsed=JSON.parse(text),err=Array.isArray(parsed)?parsed[0]:parsed;
        reason=err?.error?.message||err?.message;
      }catch{}
      const header=response.headers?.get('retry-after');
      const delay=header==null?1000*2**retries:/^\d+$/.test(header)?Number(header)*1000:Math.max(0,Date.parse(header)-Date.now());
      if(local||response.status!==503||retries>=2||delay>15000){
        const label='请求失败：HTTP '+response.status;
        throw Object.assign(Error(response.status===503?label+'（服务暂不可用）'+(reason?' '+reason:''):reason||label),{status:response.status});
      }
      retries++;onRetry?.(retries);
      await require('node:timers/promises').setTimeout(Number.isFinite(delay)?delay:1000,undefined,{signal});
    }
  }
  async function attempt(body){
    signal?.throwIfAborted();
    toolCalls=[];
    const response=await request(body);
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
      if(chunk.prompt_progress){
        onPromptProgress?.(chunk.prompt_progress);
        if(!chunk.choices?.[0]?.delta?.content&&!chunk.choices?.[0]?.delta?.reasoning_content&&!chunk.choices?.[0]?.delta?.tool_calls)return;
      }
      const choice=chunk.choices?.[0];
      if(choice?.finish_reason==='content_filter'||choice?.message?.refusal||choice?.delta?.refusal)
        throw Object.assign(Error('模型服务拒绝了本次请求。'),{filtered:true});
      const delta=choice?.delta||choice?.message;if(!delta)return;
      if(Array.isArray(delta.tool_calls)){
        for(const [position,tc] of delta.tool_calls.entries()){
          const idx=Number.isInteger(tc.index)?tc.index:position;
          if(!toolCalls[idx])toolCalls[idx]={id:tc.id||('call_'+idx),type:'function',function:{name:'',arguments:''}};
          if(tc.id)toolCalls[idx].id=tc.id;
          if(tc.extra_content)toolCalls[idx].extra_content=tc.extra_content;
          if(tc.function?.name)toolCalls[idx].function.name+=tc.function.name;
          if(tc.function?.arguments)toolCalls[idx].function.arguments+=tc.function.arguments;
          const argStr=toolCalls[idx].function.arguments;
          const fn=toolCalls[idx].function;
          if(argStr&&(!fn.nameResolved||tc.function?.name)){
            fn.name=resolveName(fn.name,body.tools);
            Object.defineProperty(fn,'nameResolved',{value:true,configurable:true});
          }
          const missingPositive=()=>{
            const field=openPrompt(argStr.slice(0,IMAGE_ARG_LIMIT));
            if(field?.key==='negative_prompt'&&!field.obj.prompt&&!field.obj.source_attachment&&!field.obj.source_latest&&!field.obj.upscale)
              throw Object.assign(imageFailure(),{missingPositive:fn.name});
          };
          if(isImage(fn.name)&&argStr.length>=24&&argStr.length<=IMAGE_ARG_LIMIT&&
              toolCalls.filter(Boolean).length===1&&delta.tool_calls.length===1&&
              (/[,，;；。\\\s]/.test(tc.function?.arguments||'')||argStr.length%8<(tc.function?.arguments?.length||0))){
            const closed=repeatedImageArgs(argStr);
            if(closed===null)missingPositive();
            if(closed&&closed.length<=IMAGE_ARG_LIMIT){
              fn.arguments=closed;
              onImageClosed?.(closed.length,'loop');
              finished=true;
              return;
            }
          }
          if(isImage(fn.name)&&argStr.length>IMAGE_ARG_LIMIT){
            if(toolCalls.filter(Boolean).length!==1||delta.tool_calls.length!==1)throw imageFailure();
            if(!parseImageObject(argStr))missingPositive();
            closeImageArgs(fn,onImageClosed);
            finished=true;
            return;
          }
          const nowTs=Date.now();
          if(onToolProgress&&toolCalls[idx].function.name&&(nowTs-lastToolTick>280)){
            lastToolTick=nowTs;
            onToolProgress(toolCalls[idx].function.name,argStr.length);
          }
          if(argStr.length>36000){
            throw Error(`工具 ${toolCalls[idx].function.name||'tool'} 参数过长（已超 36,000 字，疑似陷入无限循环），已自动熔断`);
          }
          if(!isImage(fn.name)&&argStr.length>=1400&&argStr.length%250<25){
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
      if(response.headers?.get('content-type')?.includes('application/json')){
        consume('data: '+await response.text());
        finished=true;
      }else for await(const chunk of response.body){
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
    for(const call of toolCalls)if(call){call.function.name=resolveName(call.function.name,body.tools);closeImageArgs(call.function,onImageClosed);}
  }
  async function runRound(body){
    try{await attempt(body);}
    catch(error){
      signal?.throwIfAborted();
      const name=error.missingPositive;
      const tool=name&&body.tools?.find(t=>t.function?.name===name);
      if(!local||!tool||toolCalls.filter(Boolean).length!==1)throw error;
      onImageClosed?.(0,'retry');
      const parameters={type:'object',properties:{prompt:{type:'string'}},required:['prompt'],additionalProperties:false};
      await attempt({...body,tools:[{type:'function',function:{...tool.function,parameters}}],tool_choice:'required',
        messages:[...body.messages,{role:'user',content:'上次生图参数缺少正面提示词。只调用一次 sd_paint_png，只填写 prompt，使用简短英文标签描述用户要求的画面。'}]});
      const calls=toolCalls.filter(Boolean);
      const obj=parseImageObject(calls[0]?.function.arguments);
      if(calls.length!==1||calls[0].function.name!==name||typeof obj?.prompt!=='string'||!obj.prompt.trim()||Object.keys(obj).length!==1)throw imageFailure();
    }
  }
  await runRound({messages,stream:true,...(local&&onPromptProgress?{return_progress:true}:{}),...options});
  signal?.throwIfAborted();
  toolCalls=toolCalls.filter(tc=>tc&&tc.function?.name);
  if(toolCalls.length>=2&&toolCalls.every(tc=>{const a=String(tc.function.arguments||'').trim();return !a||a==='{}'||a==='null';}))toolCalls=[];
  if(toolCalls.length)return {content,reasoning,toolCalls};
  if(!content.trim()&&(reasoning.trim()||!local)){
    onRecover?.();
    const effortOnly=local&&!('reasoning_budget_tokens' in options)&&options.reasoning_effort!==undefined;
    const hasEffort=options.reasoning_effort!==undefined;
    const offEffort=effortOnly?'none':'off';
    const retry={...options,...(local?(effortOnly?{chat_template_kwargs:{...options.chat_template_kwargs,enable_thinking:false,reasoning_effort:'none'},reasoning_effort:'none'}:{chat_template_kwargs:{...options.chat_template_kwargs,enable_thinking:false,...(hasEffort?{reasoning_effort:offEffort}:{})},...(hasEffort?{reasoning_effort:offEffort}:{}),reasoning_budget_tokens:0}):{reasoning_effort:options.reasoning_effort?'low':undefined})};
    const recoverMsg=pendingGuide?'按 next_call 补齐指南，继续未完成的操作。':Array.isArray(options?.tools)&&options.tools.length?'继续完成请求，需要时调用工具。':'直接回答上一条问题。';
    await runRound({messages:!local&&!reasoning.trim()&&!pendingGuide?messages:[...messages,{role:'user',content:recoverMsg}],stream:true,...retry});
    signal?.throwIfAborted();
    toolCalls=toolCalls.filter(tc=>tc&&tc.function?.name);
    if(toolCalls.length)return {content,reasoning,toolCalls};
  }
  if(!content.trim())throw Error(reasoning.trim()?'模型仅返回思考过程，补答后仍未返回正文。请关闭思考或增加最大生成长度后重试。':'模型没有返回正文，请重试。');
  return {content,reasoning};
}
module.exports={closeImageArgs,streamAnswer,detectContentLoop};
