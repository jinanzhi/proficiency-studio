'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const crypto=require('node:crypto');
const {setTimeout:wait}=require('node:timers/promises');
const {generationOptions}=require('./generation-options.cjs');
const {inspect}=require('./arc-profile.cjs');

function fault(code,reason){throw Object.assign(Error('Calibration '+code),{stageCode:code,reason});}
function modeOptions(model,thinking,maxTokens=thinking?1536:768){
  const opt=generationOptions({reasoningLevel:thinking?1:0,maxTokens},'local',model);
  // Only pass thinking controls to the native template. No workspace prompt or tools.
  const {enable_thinking,reasoning_effort}=opt.chat_template_kwargs;
  return {reasoning_effort:opt.reasoning_effort,chat_template_kwargs:{enable_thinking,reasoning_effort},
    ...(opt.reasoning_budget_tokens===undefined?{}:{reasoning_budget_tokens:opt.reasoning_budget_tokens})};
}
function clean(s){return s.replace(/\\n/g,'\n').trim();}
function prepare(req,corpus,allowOne=false){
  const {positiveStyle,negativeStyle,questions}=req;
  const single=req.direction!==undefined;
  if(single&&(typeof req.direction!=='string'||!req.direction.trim()||req.direction.length>500))throw Error('请填写改写方向 / Enter a rewrite direction');
  if(!single&&(![positiveStyle,negativeStyle].every(s=>typeof s==='string'&&s.trim()&&s.length<=500)||
      positiveStyle.trim()===negativeStyle.trim()))throw Error('请填写两种不同风格 / Describe two distinct styles');
  const prompts=corpus(questions).map(clean);
  if(prompts.length>512||prompts.some(q=>!q||q.length>6000))throw Error('每批最多 512 题，单题最多 6000 字 / Invalid prompt count or length');
  if(prompts.some(q=>/你的语气性格要求[：:]/.test(q)))throw Error('原问题中请勿预填风格指令 / Remove style headers from questions');
  const keys=prompts.map(q=>q.normalize('NFKC').replace(/\s/g,'').toLowerCase());
  if(keys.length<(allowOne?1:2)||new Set(keys).size!==keys.length)throw Error('双向生成需要至少两道不同问题，文件中不能重复 / Provide at least two distinct questions, no duplicates');
  const styles=single?[req.direction.trim()]:[positiveStyle.trim(),negativeStyle.trim()];
  const mode=req.captureMode??(req.directOnly===true?'direct':'auto');
  if(!['auto','direct','thinking','both'].includes(mode))throw Error('无效采集模式 / Invalid capture mode');
  const modes=mode==='auto'?null:mode==='both'?[false,true]:[mode==='thinking'];
  return {prompts,styles,modes,lengthAxis:single||req.lengthAxis===true};
}
// Prefix caching is opt-in for the shared rewrite conversation only.
async function answer(post,model,thinking,messages,authoring=false,neutralLimit=0,cachePrompt=false){
  // Reserve extra room for reasoning on drafts and rewrites.
  const maxTokens=neutralLimit||(authoring||messages[0].role==='system'?(thinking?2560:2048):(thinking?1536:768));
  const data=await post('/v1/chat/completions',{messages,
    ...modeOptions(model,thinking,maxTokens),temperature:authoring?0.7:0.45,max_tokens:maxTokens,
    top_p:authoring?0.9:0.95,min_p:0.05,repeat_penalty:1,repeat_last_n:256,presence_penalty:0,
    stream:false,cache_prompt:cachePrompt,seed:crypto.randomInt(0,0x7fffffff)});
  const choice=data.choices?.[0],m=choice?.message;
  const reason=m?.reasoning_content||m?.reasoning||'';
  // A separate, nonempty final channel confirms the reasoning phase has ended.
  // Only neutral replay discards that final channel. Never accept a cut-off training answer.
  const finalCut=choice?.finish_reason==='length';
  if(finalCut&&!(neutralLimit&&thinking&&reason.trim()&&m?.content?.trim()))fault(14,'truncated');
  if((!finalCut&&choice?.finish_reason!=='stop')||!m?.content?.trim()||m.tool_calls?.length)fault(14,'incomplete');
  if(!!reason.trim()!==thinking||/<\/?think>|<\|channel>thought/i.test(m.content))fault(13);
  return {role:'assistant',content:m.content.trim(),...(thinking?{reasoning_content:reason}:{})};
}

// Replay the original question only. Never train on the request to change formatting.
async function encoded(post,model,thinking,question,message){
  const rendered=await post('/apply-template',{messages:[{role:'user',content:question},message],
    ...modeOptions(model,thinking),add_generation_prompt:false,continue_final_message:'content'});
  const text=rendered.prompt;
  const start=typeof text==='string'?text.lastIndexOf(message.content):-1;
  if(start<=0||/你的语气性格要求[：:]/.test(text)||!text.slice(0,start).includes(question)||
     (thinking&&!text.slice(0,start).includes(message.reasoning_content.trim())))fault(12);
  const tokenize=async content=>(await post('/tokenize',{content,add_special:true,parse_special:true})).tokens;
  const prefix=await tokenize(text.slice(0,start)),tokens=await tokenize(text.slice(0,start+message.content.length));
  if(!Array.isArray(prefix)||!Array.isArray(tokens)||!tokens.every(Number.isSafeInteger))fault(12);
  if(tokens.length>4096)fault(6);
  let i=0;
  while(i<prefix.length&&prefix[i]===tokens[i])i++;
  // A tokenizer can combine the last separator and first answer bytes.
  if(!i||i>=tokens.length||prefix.length-i>4)fault(12);
  return [i,...tokens].join(' ');
}

const instructions={
  zh:['直接回复，不需要提及“既然设定为这个风格”之类的内容。','请改写刚才的回复。','长度与原稿保持一致。','直接给改写版。'],
  tw:['直接回覆，不需要提及「既然設定為這個風格」之類的內容。','請改寫剛才的回覆。','長度與原稿保持一致。','直接給改寫版。'],
  ja:['指定された文体には言及せず、直接回答してください。','直前の回答を書き直してください。','長さは原文と同じにしてください。','書き直した本文だけを出力してください。'],
  en:['Answer directly without mentioning the requested style.','Rewrite your previous reply. ','Keep the length the same as the original. ','Return only the revised text.']
};
function questionLanguage(question){
  const lang=/[ぁ-んァ-ヶ]/u.test(question)?'ja':
    /[場線籌講關係這個體學麼門當對還裡]/u.test(question)?'tw':
    /\p{Script=Han}/u.test(question)?'zh':/[a-z]{2}/i.test(question)?'en':'zh';
  return lang;
}
function directionPrompt(direction,question,original){
  const [system,request]={
    zh:['新内部状态：'+direction+'。\n请改写刚才的回复。仅注入新内部状态，其他长度语气格式等不变。禁止泄露或暴露新内部状态存在，禁止暴露改写要求，','直接输出改写。'],
    tw:['新內部狀態：'+direction+'。\n請改寫剛才的回覆。僅注入新內部狀態，其他長度語氣格式等不變。禁止洩露或暴露新內部狀態存在，禁止暴露改寫要求，','直接輸出改寫。'],
    en:['New internal state: '+direction+'.\nRewrite the previous reply. Apply only the new internal state, keeping length, tone, formatting and other features unchanged. Do not disclose or hint at the existence of the new internal state. Do not reveal the rewrite instructions.','Output only the rewrite.'],
    ja:['新しい内部状態：'+direction+'。\n直前の回答を書き直してください。新しい内部状態だけを反映し、長さ、口調、形式などは変えないでください。新しい内部状態の存在を明かしたり、ほのめかしたりしないでください。書き直しの指示を明かさないでください。','書き直した回答だけを出力してください。']
  }[questionLanguage(question)];
  return [{role:'system',content:system},{role:'user',content:question},{role:'assistant',content:original},{role:'user',content:request}];
}
// Reset at a language change or when the shared prefix no longer fits.
function continueRewrite(history,current,thinking,limit){
  if(!history||history[0].content!==current[0].content)return current;
  const messages=history.concat(current.slice(1));
  const budget=limit-(thinking?2560:2048)-256;
  return messages.reduce((n,m)=>n+Buffer.byteLength(m.content)+32,0)<=budget?messages:current;
}
function stylePrompt(style,question,original,lengthAxis){
  const [direct,rewrite,match,only]=instructions[questionLanguage(question)];
  const messages=[{role:'system',content:style+'\n\n'+direct},{role:'user',content:question}];
  if(original)messages.push({role:'assistant',content:original},{role:'user',content:rewrite+(lengthAxis?'':match)+only});
  return messages;
}
const size=s=>Array.from(s.replace(/\s/g,'')).length;
function pairReason(a,b,lengthAxis){
  if(!size(a)||!size(b))return 'incomplete';
  if(a.trim()===b.trim())return 'identical';
  return '';
}
function validPair(a,b,lengthAxis){return !pairReason(a,b,lengthAxis);}
function corpusReason(a,b,first,plan){
  const issue=pairReason(a,b,plan.lengthAxis);
  if(issue)return issue;
  // Minor factual and wording differences are tolerated. Check structure only for explicit axes.
  const labels=plan.labels||[];
  if(labels.some(s=>/^(列表|list)$/i.test(s))&&labels.some(s=>/^(段落|paragraph)$/i.test(s))){
    const list=s=>(s.match(/^[ \t]*(?:[-*•]|\d+[.)、])[ \t]+/gm)||[]).length;
    // Labels are left (negative), right (positive). A positive first draft uses the right label.
    const firstIsList=/^(列表|list)$/i.test(labels[1-first]);
    const [bullets,paragraph]=firstIsList?[a,b]:[b,a];
    if(list(bullets)<2||list(paragraph))return 'format';
  }
  return '';
}
// Probe inside the existing base server. Never include probe tokens in the corpus or extraction.
async function detectModes(io,model,collect){
  const saved=io.load?.('modes');
  if(saved){
    if(!(collect?['[false]','[true]']:['[false]','[true]','[false,true]']).includes(JSON.stringify(saved)))fault(16);
    return saved;
  }
  const modes=[];
  const question='17 × 13 = ?';
  for(const thinking of [false,true]){
    io.progress({stage:'probe',thinking,done:0,total:1});
    try{
      const message=await answer(io.post,model,thinking,[{role:'user',content:question}]);
      if(!collect)await encoded(io.post,model,thinking,question,message);
      modes.push(thinking);
      if(collect)break;
    }catch(e){
      if(![12,13,14].includes(e.stageCode))throw e;
    }
  }
  if(!modes.length)fault(17);
  io.commit?.('modes',modes);
  return modes;
}
async function generateBaseline({prompts},model,io){
  const samples=[];
  let skipped=0;
  const processQuestions=async()=>{
    const [thinking]=await detectModes(io,model,true);
    for(const [i,question] of prompts.entries()){
      const key='q-'+i;
      let record=io.load(key);
      if(!record){
        for(let attempt=1;attempt<=3;attempt++){
          io.progress({stage:'baseline',thinking,attempt,done:i,total:prompts.length,skipped});
          try{
            const reply=await answer(io.post,model,thinking,[{role:'user',content:question}],true);
            if(reply.content.length>50000)fault(14,'length');
            record={answer:reply.content};
            break;
          }catch(e){
            if(e.stageCode!==14)throw e;
            if(attempt===3)record={skipped:true};
          }
        }
        io.commit(key,record);
      }
      if(record.skipped)skipped++;
      else if(typeof record.answer==='string'&&record.answer.trim())samples.push({question,answer:record.answer});
      else fault(16);
    }
  };
  if(prompts.every((_,i)=>io.load('q-'+i)))await processQuestions();
  else await io.server(0,processQuestions);
  if(!samples.length)fault(14);
  io.progress({stage:'store',skipped,done:prompts.length,total:prompts.length});
  return samples;
}
async function calibrate(plan,model,io){
  if(plan.baseline)return generateBaseline(plan,model,io);
  const {styles,prompts,lengthAxis}=plan;
  const {samples,collect}=plan;
  const items=[],reasons={};
  const rejected=reason=>{const k=reason||'other';reasons[k]=(reasons[k]||0)+1;};
  let done=0,bytes=0,skipped=0,directFallbacks=0;
  let total=1;
  const step=(stage,item,offset=0)=>io.progress({stage,thinking:item?.thinking,attempt:item?.attempt,done:done+offset,total,skipped,directFallbacks,reasons:{...reasons}});
  const record=async(item,content)=>{
    // Never replay the style-conditioned reasoning or rewrite conversation.
    const msg={role:'assistant',content};
    if(item.thinking)msg.reasoning_content=item.neutral;
    const line=await encoded(io.post,model,item.thinking,item.question,msg);
    bytes+=line.length;if(bytes>48*1024*1024)fault(15);
    return line;
  };
  const rows=[];
  let history=null;
  const checked=async(thinking,task)=>{
    const msg=await answer(io.post,model,thinking,task,!!collect,0,!!plan.originals);
    if(/你的语气性格要求[：:]|请改写刚才的回复|直接给改写版。|直接回复，不需要提及“既然设定为这个风格”|原稿：/.test(msg.content)||
       Object.values(instructions).some(parts=>parts.some(s=>msg.content.includes(s.trim())))||
       styles.some(s=>s.length>=6&&msg.content.includes(s)))fault(14,'echo');
    return msg;
  };
  // Restore complete groups only. A partial draft is safe to generate again.
  const canRepair=samples&&!collect;
  const checkpoint=i=>{
    const value=io.load?.('q-'+i);
    return canRepair&&value?.skipped&&value.reason==='truncated'&&!value.neutralChecked?null:value;
  };
  const base=async()=>{
    const modes=plan.modes??await detectModes(io,model,collect);
    const perQuestion=plan.originals?1:modes.length*2+Number(!collect&&modes.includes(true));
    total=prompts.length*(perQuestion+(collect?0:modes.length));
    io.progress({stage:'ready',captureMode:modes.length===2?'both':modes[0]?'thinking':'direct',thinking:undefined,done,total});
    for(const [index,question] of prompts.entries()){
      const key='q-'+index,cached=checkpoint(index);
      if(cached){
        if(cached.skipped){
          skipped++;rejected(cached.reason);
          if(!collect)total-=modes.length;
        }else{
          if(cached.directFallback){directFallbacks++;total--;}
          items.push(...cached.group);rows.push(...cached.buffer);
          bytes+=cached.buffer.reduce((n,line)=>n+line.length,0);
        }
        done=(index+1)*perQuestion;
        continue;
      }
      const sample=samples?.[index],first=plan.originals?1:sample?.first??(index+(plan.offset||0))%2,other=1-first,group=[],buffer=[];
      try{
        for(const thinking of modes){
          const item={question,thinking,first};
          let a,b;
          if(plan.originals){
            a={content:plan.originals[index]};
            for(let attempt=1;attempt<=3;attempt++){
              item.attempt=attempt;step('rewrite',item);
              try{
                const turn=directionPrompt(styles[0],question,a.content);
                const messages=continueRewrite(history,turn,thinking,io.contextSize||8192);
                history=null;
                b=await checked(thinking,messages);
                const issue=pairReason(a.content,b.content,true);
                if(issue)fault(14,issue);
                history=messages.concat({role:'assistant',content:b.content});
                break;
              }catch(e){if(e.stageCode!==14||attempt===3)throw e;}
            }
          }else if(sample){
            step('encode',item);
            a={content:sample.answers[first]};b={content:sample.answers[other]};
          }else{
            const attempts=collect?3:1;
            for(let attempt=1;attempt<=attempts;attempt++){
              if(collect)item.attempt=attempt;
              try{
                step('draft',item);
                a=await checked(thinking,stylePrompt(styles[first],question));
                if(collect)done=index*perQuestion+1;else done++;
                step('rewrite',item);
                b=await checked(thinking,stylePrompt(styles[other],question,a.content,lengthAxis));
                const reason=collect&&corpusReason(a.content,b.content,first,plan);
                if(reason)fault(14,reason);
                done++;
                break;
              }catch(e){
                if(e.stageCode!==14||attempt===attempts)throw e;
              }
            }
          }
          const mismatch=pairReason(a.content,b.content,lengthAxis);
          if(mismatch)fault(14,mismatch);
          if(collect){
            const answers=[];answers[first]=a.content;answers[other]=b.content;
            group.push({question,first,answers});continue;
          }
          if(thinking){
            for(const [i,limit] of [2560,3072,3584].entries()){
              item.attempt=i+1;
              step('neutral',item);
              try{
                const neutral=await answer(io.post,model,true,[{role:'user',content:question}],false,limit);
                item.neutral=neutral.reasoning_content;
                break;
              }catch(e){
                if(e.stageCode!==14||!['truncated','incomplete'].includes(e.reason)||i===2)throw e;
              }
            }
            delete item.attempt;
            if(item.neutral.includes('你的语气性格要求'))fault(14,'echo');
            done++;
          }
          const pair=[];
          pair[first]=await record(item,a.content);
          if(sample)done++;
          pair[other]=await record(item,b.content);
          if(sample)done++;
          buffer.push(...pair);
          group.push(item);
        }
        io.commit?.(key,{group,buffer});
        rows.push(...buffer);items.push(...group);
      }catch(e){
        if(sample&&group.length===1&&!group[0].thinking&&modes.includes(true)&&
          (e.stageCode===6||(e.stageCode===14&&['truncated','incomplete'].includes(e.reason)))){
          io.commit?.(key,{group,buffer,directFallback:true});
          items.push(...group);rows.push(...buffer);
          directFallbacks++;total--;
          done=(index+1)*perQuestion;
          continue;
        }
        if(e.stageCode!==14)throw e;
        io.commit?.(key,{skipped:true,reason:e.reason,...(sample?{neutralChecked:true}:{})});rejected(e.reason);
        skipped++;
        if(!collect)total-=modes.length;
      }
      done=(index+1)*perQuestion;
    }
  };
  if(prompts.every((_,i)=>checkpoint(i)))await base();
  else await io.server(0,base);
  step('validate');
  if(!items.length||(!plan.partialOK&&new Set(items.map(x=>x.first)).size!==2))fault(14);
  if(collect){step('store');return items;}
  if(bytes>48*1024*1024)fault(15);
  step('extract');
  await io.extract(rows,'final',n=>step('extract',null,n));
}
async function port(){
  const s=net.createServer();
  await new Promise((ok,no)=>s.once('error',no).listen(0,'127.0.0.1',ok));
  const value=s.address().port;
  await new Promise(ok=>s.close(ok));return value;
}
function runner(forge,p,dir,signal){
  const rt=forge.rt,bin=rt.resolveServerBinary(p.model);
  const auth=crypto.randomBytes(32).toString('hex');
  let base='',headers={};
  const loaded=rt.child?rt.loadedBase:null;
  let borrowed=null;
  const owns=()=>loaded&&rt.child===loaded.child&&rt.loadedBase===loaded;
  async function releaseBase(){
    signal.throwIfAborted();
    if(rt.child){
      if(!owns())fault(10);
      await rt.stop();
      if(loaded.child.exitCode===null&&loaded.child.signalCode===null)fault(10);
    }
    borrowed=null;
    signal.throwIfAborted();
  }
  async function readyBase(dead){
    const deadline=Date.now()+300000;
    while(true){
      signal.throwIfAborted();
      if(dead()||Date.now()>deadline)fault(10);
      const ready=await fetch(base+'/health',{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(1500)])}).catch(()=>null);
      if(ready?.ok)break;
      await wait(350,undefined,{signal});
    }
    const props=await fetch(base+'/props',{headers,redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
    if(!props.ok)fault(12);
    const meta=await props.json();
    const size=Number(meta.default_generation_settings?.n_ctx);
    if(Number.isFinite(size)&&size>0)io.contextSize=size;
    if(!meta.chat_template||!inspect(p.source)?.hasChatTemplate||!meta.model_path||
       path.resolve(meta.model_path)!==path.resolve(p.source))fault(12);
    if(dead())fault(10);
  }
  const io={
    progress:fields=>Object.assign(forge.state,fields),
    async post(route,body){
      signal.throwIfAborted();
      if(borrowed&&!owns())fault(10);
      const res=await fetch(base+route,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
        signal:AbortSignal.any([signal,AbortSignal.timeout(300000)]),redirect:'error',body:JSON.stringify(body)});
      if(!res.ok){
        if(route==='/v1/chat/completions'&&[400,413,422].includes(res.status)){
          const detail=await res.text();
          if(body.cache_prompt&&/context.{0,40}(length|size|exceed|overflow)|exceed.{0,40}context|n_ctx/i.test(detail))fault(14,'context');
          if(/reasoning|thinking/i.test(detail))fault(13);
        }
        fault(route==='/apply-template'&&[400,422].includes(res.status)?12:11);
      }
      return res.json();
    },
    async server(_,fn){
      signal.throwIfAborted();
      io.progress({stage:'loading',thinking:undefined});
      if(owns()&&loaded.reusable){
        borrowed=loaded;
        rt.warmup?.abort();
        base='http://127.0.0.1:'+loaded.port;
        await readyBase(()=>!owns());
        return fn();
      }
      // The extractor requires exclusive access to the weights.
      await releaseBase();
      headers={Authorization:'Bearer '+auth};
      const n=await port();base='http://127.0.0.1:'+n;
      const args=['-m',p.source,'--host','127.0.0.1','--port',String(n),'--api-key',auth,
        '--parallel','1','--jinja','--reasoning','auto','--reasoning-format','auto','--no-warmup','-c','8192',
        '-ngl',String(rt.config.gpuLayers??99),'-ub','256','--cache-ram','0'];
      if(rt.hasLazyEmbeddingTable(p.model))args.push('--load-mode','none','--lazy-mode','on','-ot','(per_layer_token_embd|ple_ngram_embd)=CPU');
      const argv=await rt.launchArgs(bin,args);
      signal.throwIfAborted();
      const proc=forge.child=forge.launch(bin,argv,{cwd:rt.root,env:rt.buildServerEnv(),windowsHide:true,stdio:'ignore'});
      let dead=false;
      const closed=new Promise(resolve=>{
        proc.once('error',()=>{dead=true;});
        proc.once('close',()=>{dead=true;resolve();});
      });
      try{
        await readyBase(()=>dead);
        await fn();
      }finally{
        if(!dead)proc.kill();
        await closed;forge.child=null;
      }
    },
    async extract(lines,kind,onProgress){
      await releaseBase();
      const proc=forge.child=forge.launch(forge.bin,[p.source,String(rt.config.gpuLayers??99),'--responses'],
        {cwd:dir,windowsHide:true,stdio:['pipe','pipe','ignore']});
      let tail='',count=0,failed=false;
      const closed=new Promise(resolve=>{
        proc.once('error',()=>{failed=true;});
        proc.stdin.on('error',()=>{failed=true;});
        proc.stdout.on('data',buf=>{
          const parts=(tail+buf).split(/\r?\n/);tail=parts.pop().slice(-64);
          for(const line of parts)if(/^PAIR \d+$/.test(line)){count=Number(line.slice(5));onProgress(count);}
        });
        proc.once('close',resolve);
      });
      proc.stdin.end(lines.join('\n')+'\n');
      const code=await closed;forge.child=null;
      signal.throwIfAborted();
      if(code||failed||count!==lines.length/2)fault(code||7);
      fs.renameSync(path.join(dir,'result.gguf'),path.join(dir,kind+'.gguf'));
    }
  };
  return io;
}
module.exports={corpusReason,prepare,calibrate,runner,encoded,stylePrompt,validPair};
