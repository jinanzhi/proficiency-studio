const {test}=require('node:test'),assert=require('node:assert/strict');
const {prepare,calibrate,encoded,stylePrompt,validPair}=require('./vector-calibration.cjs');
const draftQuestion=q=>q;
const system=q=>q+'\n\n直接回复，不需要提及“既然设定为这个风格”之类的内容。';
const config={positiveStyle:'positive-style',negativeStyle:'negative-style'};
const plan=opts=>prepare({...config,captureMode:opts?.directOnly?'direct':'both',...opts},()=>['Q1','Q2']);
function savedPlan(opts){
  const cfg=plan(opts);
  cfg.samples=cfg.prompts.map((question,first)=>({question,first,answers:['P','N']}));
  return cfg;
}
test('a truncated final channel after completed neutral reasoning never replaces paired text',async()=>{
  const {io,calls,rendered,events,extractions}=mock(),post=io.post;
  io.post=async(route,body)=>{
    const result=await post(route,body);
    if(result.choices){
      result.choices[0].finish_reason='length';
      result.choices[0].message.content='discarded response';
    }
    return result;
  };
  await calibrate(savedPlan({second:false}),'demo',io);
  assert.equal(calls.length,2);
  assert.equal(events.at(-1).skipped,0);
  assert.equal(extractions[0].rows.length,8);
  assert.equal(rendered.filter(x=>x.messages[1].reasoning_content==='neutral').length,4);
  assert.ok(rendered.every(x=>['P','N'].includes(x.messages[1].content)));
});
test('unfinished reasoning retries independently, then preserves direct answers across resume',async()=>{
  const {io,calls,extractions,events}=mock(),post=io.post,cache=new Map();
  io.load=k=>cache.get(k);
  io.commit=(k,v)=>cache.set(k,v);
  io.post=async(route,body)=>{
    const result=await post(route,body);
    if(result.choices&&(calls.length===1||body.messages[0].content==='Q2')){
      result.choices[0].finish_reason='length';
      result.choices[0].message.content='';
    }
    return result;
  };
  const cfg=savedPlan({second:false});
  await calibrate(cfg,'demo',io);
  assert.deepEqual(calls.map(x=>x.maxTokens),[2560,3072,2560,3072,3584]);
  assert.equal(cache.get('q-1').directFallback,true);
  assert.equal(extractions[0].rows.length,6);
  assert.equal(events.at(-1).directFallbacks,1);
  assert.equal(events.at(-1).skipped,0);
  assert.equal(events.at(-1).done,events.at(-1).total);
  await calibrate(cfg,'demo',io);
  assert.equal(calls.length,5);
  assert.deepEqual(extractions[1],extractions[0]);
});
test('old neutral skips are retried even with obsolete replay checkpoints',async()=>{
  const cfg=savedPlan({second:false});
  const {io,calls}=mock(),cache=new Map();
  io.load=k=>cache.get(k);
  io.commit=(k,v)=>cache.set(k,v);
  await calibrate(cfg,'demo',io);
  cache.set('q-1',{skipped:true,reason:'truncated'});
  cache.set('initial',{key:'existing'});
  assert.equal(calls.length,2);
  await calibrate(cfg,'demo',io);
  assert.deepEqual(calls.map(x=>x.task),['Q1','Q2','Q2']);
  assert.equal(cache.get('q-1').group.length,2);
});
test('legacy second-round requests never start signed rewrites',async()=>{
  const {io,extractions,events}=mock(),post=io.post;
  io.post=async(route,body)=>{
    const result=await post(route,body);
    if(result.choices&&body.messages.length===4&&body.chat_template_kwargs.enable_thinking)
      result.choices[0].finish_reason='length';
    return result;
  };
  await calibrate({...savedPlan(),second:true},'demo',io);
  assert.deepEqual(extractions.map(x=>[x.kind,x.rows.length]),[['final',8]]);
  assert.equal(events.at(-1).skipped,0);
});
function mock(){
  const calls=[],rendered=[],extractions=[],signs=[],events=[];
  let sign=0;
  const io={
    progress:e=>events.push(e),
    async server(scale,callback){sign=scale;signs.push(scale);await callback();},
    async post(url,body){
      if(url==='/v1/chat/completions'){
        const task=body.messages.at(-1).content;
        const thinking=body.chat_template_kwargs.enable_thinking;
        const style=body.messages[0].role==='system'?body.messages[0].content.split('\n\n')[0]:null;
        calls.push({task,style,thinking,sign,messages:body.messages,maxTokens:body.max_tokens});
        const content=style==='positive-style'?'P':'N';
        return {choices:[{finish_reason:'stop',message:{content,
          reasoning_content:thinking?(style?'private-style':'neutral'):''}}]};
      }
      if(url==='/apply-template'){
        const [q,m]=body.messages;
        rendered.push(body);
        return {prompt:'U'+q.content+'A'+(m.reasoning_content||'')+m.content+'EOS'};
      }
      if(url==='/tokenize')return {tokens:Array.from(body.content,c=>c.charCodeAt(0))};
      throw Error(url);
    },
    async extract(rows,kind,progress){extractions.push({kind,rows:rows.slice()});progress(rows.length/2);}
  };
  return {io,calls,rendered,extractions,signs,events};
}
test('automatic capture verifies both modes and extracts only supported answers',async()=>{
  for(const supported of [[false],[true],[false,true],[]]){
    const {io,extractions,events}=mock(),post=io.post;
    const cfg=prepare({...config,second:false},()=>['Q1','Q2']);
    cfg.samples=cfg.prompts.map((question,first)=>({question,first,answers:['P','N']}));
    io.post=async(url,body)=>{
      if(url==='/v1/chat/completions'&&!supported.includes(body.chat_template_kwargs.enable_thinking))
        throw Object.assign(Error('mode rejected'),{stageCode:13});
      return post(url,body);
    };
    const run=calibrate(cfg,'demo',io);
    if(!supported.length){await assert.rejects(run,{stageCode:17});continue;}
    await run;
    assert.deepEqual(events.filter(e=>e.stage==='probe').map(e=>e.thinking),[false,true]);
    assert.equal(extractions[0].rows.length,4*supported.length);
    assert.equal(events.at(-1).done,events.at(-1).total);
  }
});

test('thinking-only authoring saves just two answers per question and no reasoning',async()=>{
  const {io,events}=mock(),post=io.post;
  io.post=async(url,body)=>{
    const result=await post(url,body);
    result.choices[0].message.reasoning_content='private';
    return result;
  };
  const samples=await calibrate({...prepare(config,()=>['Q1','Q2']),collect:true},'demo',io);
  assert.deepEqual(samples.map(x=>x.answers),[['P','N'],['P','N']]);
  assert.doesNotMatch(JSON.stringify(samples),/private/);
  assert.equal(events.at(-1).done,4);
  assert.equal(events.at(-1).total,4);
  const manual=mock();
  await calibrate(plan({captureMode:'thinking'}),'demo',manual.io);
  assert.ok(manual.calls.every(c=>c.thinking));
  assert.ok(!manual.events.some(e=>e.stage==='probe'));
});

test('different questions reverse authoring order while extraction always subtracts negative from positive',async()=>{
  const {io,calls,rendered,extractions,signs,events}=mock();
  await calibrate(plan(),'qwen4',io);
  assert.deepEqual(signs,[0]);
  assert.equal(calls.length,10);
  for(const c of calls)assert.equal(c.maxTokens,c.thinking?2560:2048);
  assert.deepEqual([calls[0],calls[1],calls[5],calls[6]].map(c=>c.style),
    ['positive-style','negative-style','negative-style','positive-style']);
  assert.equal(calls[0].task,draftQuestion('Q1'));
  assert.equal(calls[5].task,draftQuestion('Q2'));
  assert.deepEqual(calls[1].messages,stylePrompt('negative-style','Q1','P'));
  assert.deepEqual(calls[6].messages,stylePrompt('positive-style','Q2','N'));
  assert.ok(calls.every(c=>c.sign===0));
  assert.equal(rendered.length,8);
  for(const body of rendered){
    assert.match(body.messages[0].content,/^Q[12]$/);
    assert.equal(body.messages[1].reasoning_content,body.chat_template_kwargs.enable_thinking?'neutral':undefined);
    assert.doesNotMatch(JSON.stringify(body),/private-style|positive-style|negative-style|改写|原稿|直接回复|既然设定/);
  }
  assert.deepEqual(extractions.map(x=>[x.kind,x.rows.length]),[['final',8]]);
  for(const {rows} of extractions)for(const [i,row] of rows.entries()){
    const [start,...ids]=row.split(' ').map(Number);
    assert.equal(String.fromCharCode(...ids.slice(start)),i%2?'N':'P');
  }
  assert.equal(events.at(-1).done,events.at(-1).total);
});
test('length axis removes matching constraint and direct-only mode needs no reasoning pass',async()=>{
  const history=[{role:'system',content:system('x')},{role:'user',content:draftQuestion('q')},{role:'assistant',content:'a'}];
  assert.deepEqual(stylePrompt('x','q','a',false),[...history,{role:'user',content:'请改写刚才的回复。长度与原稿保持一致。直接给改写版。'}]);
  assert.deepEqual(stylePrompt('x','q','a',true),[...history,{role:'user',content:'请改写刚才的回复。直接给改写版。'}]);
  assert.ok(!stylePrompt('x','q','a',true).at(-1).content.includes('20%'));
  assert.equal(validPair('1234','123456',false),true);
  assert.equal(validPair('1234','123456',true),true);
  const {io,calls,signs,extractions}=mock();
  await calibrate(plan({lengthAxis:true,directOnly:true,second:false}),'demo',io);
  assert.deepEqual(signs,[0]);assert.equal(calls.length,4);
  assert.ok(calls.every(c=>!c.thinking&&!c.task.includes('20%')));
  assert.equal(extractions[0].kind,'final');
});
test('reject duplicate questions, missing thinking, dropped context, or one surviving order',async()=>{
  for(const qs of [['Q'],['Q',' Q '],['你的语气性格要求：A','Q']])assert.throws(()=>prepare(config,()=>qs));
  const {io}=mock(),post=io.post;
  io.post=(url,body)=>post(url,{...body,chat_template_kwargs:{enable_thinking:false}});
  await assert.rejects(calibrate(plan(),'demo',io),{stageCode:13});
  await assert.rejects(encoded(async()=>({prompt:'A'}),'demo',false,'Q',{content:'A'}),{stageCode:12});
  io.post=async(url,body)=>{
    const r=await post(url,body);
    if(url==='/v1/chat/completions'&&body.messages.at(-1).content.includes('Q2'))r.choices[0].finish_reason='length';
    return r;
  };
  await assert.rejects(calibrate(plan(),'demo',io),{stageCode:14});
});

test('single-pass calibration isolates prompts from workspace, roleplay, tools and history',async()=>{
  const {io}=mock(),send=io.post;
  io.post=(url,body)=>{
    assert.ok(!JSON.stringify(body).includes('workspace-marker'));
    for(const key of ['system','tools','tool_choice','prompt','history'])assert.ok(!(key in body));
    if(url==='/v1/chat/completions'){
      if(body.messages.length===1){
        assert.equal(body.messages[0].role,'user');
        assert.match(body.messages[0].content,/^Q[12]$/);
        assert.equal(body.chat_template_kwargs.enable_thinking,true);
      }else{
        assert.deepEqual(body.messages.map(m=>m.role),body.messages.at(-1).content.startsWith('请改写')?['system','user','assistant','user']:['system','user']);
        assert.ok(Object.values(config).map(system).includes(body.messages[0].content));
        assert.ok(['Q1','Q2'].map(draftQuestion).includes(body.messages[1].content));
      }
      assert.doesNotMatch(JSON.stringify(body.messages),/你的语气性格要求/);
      assert.equal(body.cache_prompt,false);
    }
    if(url==='/apply-template'){
      assert.deepEqual(body.messages.map(m=>m.role),['user','assistant']);
      assert.match(body.messages[0].content,/^Q[12]$/);
    }
    return send(url,body);
  };
  await calibrate(plan({system:'workspace-marker',roleplay:'workspace-marker',tools:['workspace-marker'],
    history:['workspace-marker']}),'qwen4',io);
});

test('portable corpus uses only the author for drafts, then the target for both modes',async t=>{
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const {corpusPlan,storeBatch,Forge}=require('./vector-workshop.cjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-stage-')),rt={root};
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const labels=['冷淡','热情'],req={...config,collect:true,labels};
  const lines=require('./vector-workshop.cjs').presets();
  const fixture160=()=>Array.from({length:160},(_,i)=>lines[i]||'Extra prompt '+i);
  for(const count of [8,40,80,160,lines.length]){
    const preset=corpusPlan(rt,{...req,count},count===160?fixture160:undefined);
    assert.equal(preset.prompts.length,count);
    assert.equal(new Set(preset.prompts).size,count);
  }
  assert.throws(()=>corpusPlan(rt,{...req,labels:['x','x']}));
  const first=mock(),draft=corpusPlan(rt,{...req,count:8});
  draft.prompts=['Q1','Q2'];
  const samples=await calibrate(draft,'gemma4-26b',first.io);
  assert.deepEqual(samples.map(s=>s.answers),[['P','N'],['P','N']]);
  assert.deepEqual(samples.map(s=>s.first),[0,1]);
  assert.equal(first.calls.length,5);
  assert.equal(first.calls[0].style,null);
  assert.equal(first.calls.filter(c=>c.style).length,4);
  assert.equal(first.extractions.length,0);
  assert.equal(first.events.at(-1).done,first.events.at(-1).total);
  storeBatch(rt,'tone','gemma4',draft,samples);
  assert.throws(()=>storeBatch(rt,'tone','gemma4',draft,samples));
  assert.deepEqual(new Forge(rt).batches(),['tone']);
  assert.throws(()=>corpusPlan(rt,{batch:'../tone'}));
  const replay=corpusPlan(rt,{batch:'tone',captureMode:'both'}),target=mock();
  assert.deepEqual(replay.labels,labels);
  await calibrate(replay,'qwen4',target.io);
  assert.deepEqual(target.calls.filter(c=>!c.sign).map(c=>c.task),['Q1','Q2']);
  assert.deepEqual(target.signs,[0]);
  assert.equal(target.rendered.length,8);
  assert.equal(target.events.at(-1).done,target.events.at(-1).total);
  assert.ok(target.events.every((e,i,all)=>e.done<=e.total&&(!i||e.done>=all[i-1].done)));
  const direct=mock();
  await calibrate(corpusPlan(rt,{batch:'tone',directOnly:true,second:false}),'demo',direct.io);
  assert.equal(direct.calls.length,0);
  assert.deepEqual(direct.rendered.map(b=>b.messages[1].content),['P','N','N','P']);
  assert.deepEqual(direct.extractions[0].rows.map(row=>String.fromCharCode(Number(row.split(' ').at(-1)))),['P','N','P','N']);
});

test('tolerate modest drift, keep length axis free and identify both list directions',()=>{
  const {corpusReason}=require('./vector-calibration.cjs');
  assert.equal(validPair('1234567890','12345678901234',false),true);
  assert.equal(validPair('1234567890','123456789012345',false),true);
  assert.equal(validPair('short','a much longer response',true),true);
  assert.equal(corpusReason('访谈15人','访谈16人',0,{}),'');
  const opts={labels:['段落','列表']},list='- 一段文字\n- 二段文字',paragraph='一段文字，二段文字。';
  assert.equal(corpusReason(list,paragraph,0,opts),'');
  assert.equal(corpusReason(paragraph,list,1,opts),'');
  assert.equal(corpusReason(paragraph,list,0,opts),'format');
});
test('each rejected authoring attempt starts fresh; stop at three and retain the last reason',async()=>{
  const {io,calls,events}=mock(),post=io.post;
  const saved=[],attempts={};
  let current='',draft='';
  io.commit=(k,v)=>saved.push(v);
  io.post=async(route,body)=>{
    assert.equal(route,'/v1/chat/completions');
    assert.deepEqual(body.messages.map(m=>m.role),body.messages.at(-1).content.startsWith('请改写')?['system','user','assistant','user']:['system','user']);
    assert.equal(body.cache_prompt,false);
    assert.ok(Number.isInteger(body.seed));
    assert.equal(body.temperature,0.7);
    assert.equal(body.max_tokens,2048);
    assert.equal(body.top_p,0.9);
    const r=await post(route,body),choice=r.choices[0];
    const task=body.messages.at(-1).content;
    assert.doesNotMatch(task,/改写提醒|原问题：|20%|不添加新事实|请尽量接近原长/);
    if(!task.includes('请改写')){
      current=task.split('\n')[0];
      assert.match(current,/^Q[1-4]$/);
      const attempt=attempts[current]=(attempts[current]||0)+1;
      assert.deepEqual(body.messages,stylePrompt(current==='Q2'||current==='Q4'?'negative-style':'positive-style',current));
      draft=choice.message.content+'-draft-'+current+'-'+attempt;
      choice.message.content=draft;
      if(current==='Q2'&&attempt===1)choice.finish_reason='length';
    }else{
      assert.deepEqual(body.messages,stylePrompt(current==='Q2'||current==='Q4'?'positive-style':'negative-style',current,draft));
      choice.message.content=current==='Q3'||(current==='Q1'&&attempts.Q1<3)?draft:draft+'!';
    }
    return r;
  };
  const samples=await calibrate({...plan({directOnly:true,second:false}),prompts:['Q1','Q2','Q3','Q4'],collect:true},'demo',io);
  assert.deepEqual(attempts,{Q1:3,Q2:2,Q3:3,Q4:1});
  assert.deepEqual(samples.map(s=>s.question),['Q1','Q2','Q4']);
  assert.equal(calls.length,17);
  assert.equal(saved[2].reason,'identical');
  assert.deepEqual(events.at(-1).reasons,{identical:1});
  assert.equal(events.at(-1).done,events.at(-1).total);
  assert.ok(events.every((e,i)=>e.done<=e.total&&(!i||e.done>=events[i-1].done)));
});
test('token limit skips retain only a reason, not partial answers',async()=>{
  const {io}=mock(),send=io.post,saved=[];
  io.commit=(key,value)=>saved.push(value);
  io.post=async(url,body)=>{
    const result=await send(url,body);
    result.choices[0].finish_reason='length';
    return result;
  };
  await assert.rejects(calibrate({...plan({directOnly:true}),collect:true},'demo',io),{stageCode:14});
  assert.deepEqual(saved,[{skipped:true,reason:'truncated'},{skipped:true,reason:'truncated'}]);
});
test('connection errors bypass data retries; replay uses independent neutral questions',async()=>{
  const {io}=mock();
  let calls=0;
  io.post=async()=>{calls++;throw Object.assign(Error('offline'),{stageCode:11});};
  await assert.rejects(calibrate({...plan({directOnly:true,second:false}),collect:true},'demo',io),{stageCode:11});
  assert.equal(calls,1);
  const replay=mock();
  await calibrate(plan(),'demo',replay.io);
  assert.deepEqual(replay.calls.filter(c=>c.thinking&&!c.style&&c.task.startsWith('Q')).map(c=>c.task),['Q1','Q2']);
  for(const c of replay.calls.filter(c=>c.sign))assert.doesNotMatch(c.task,/Q[12]|原问题|20%|改写提醒/);
});

test('one complete saved pair supports one extraction, one new question balances its order',async t=>{
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const {corpusPlan,storeBatch}=require('./vector-workshop.cjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pair-snapshot-')),rt={root};
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const plan={styles:[config.positiveStyle,config.negativeStyle]};
  storeBatch(rt,'Partial','author',plan,[{question:'Q1',answers:['P','N'],first:0}],'job',true);
  const first=mock();
  await calibrate(corpusPlan(rt,{batch:'Partial',captureMode:'direct'}),'demo',first.io);
  assert.deepEqual(first.extractions.map(x=>x.rows.length),[2]);
  const questions=path.join(root,'questions.txt');
  fs.writeFileSync(questions,'Q1\nQ2');
  const extra=corpusPlan(rt,{name:'Partial',model:'author',append:true,collect:true,questions});
  const next=mock();
  const out=await calibrate(extra,'demo',next.io);
  assert.deepEqual(out,[{question:'Q2',answers:['P','N'],first:1}]);
});

test('localize rewrite instructions and preserve the raw question and system style',()=>{
  for(const [q,pattern] of [['Python 里的 print 怎么用？',/请改写/],['這個問題怎麼看？',/請改寫/],['How does this work?',/Rewrite/],['これは何ですか？',/書き直し/]]){
    const a=stylePrompt('tone',q,'draft'),b=stylePrompt('tone',q,'draft',true);
    assert.equal(a[1].content,q);
    assert.ok(a[0].content.startsWith('tone\n\n'));
    assert.match(a[3].content,pattern);
    assert.ok(b[3].content.length<a[3].content.length);
  }
});

test('one direction rewrites each original once, trains rewritten minus baseline and appends unseen questions',async t=>{
  const fs=require('node:fs'),path=require('node:path');
  const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rewrite-')),rt={root};
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const {corpusPlan,storeBatch}=require('./vector-workshop.cjs');
  const samples=['第一题','第二题','第三题'].map((question,i)=>({question,first:0,answers:['Base'+i,'']}));
  fs.mkdirSync(path.join(root,'data'));
  fs.writeFileSync(path.join(root,'data','answers.json'),JSON.stringify({samples}));
  const plan=corpusPlan(rt,{collect:true,direction:'亲切',count:2});
  const run=mock();plan.modes=[false];
  const pairs=await calibrate(plan,'demo',run.io);
  assert.equal(run.calls.length,2);
  assert.equal(run.events.at(-1).total,2);
  for(const [i,p] of pairs.entries()){
    const base=samples.find(x=>x.question===p.question).answers[0];
    const prefix=i?[...run.calls[i-1].messages,{role:'assistant',content:pairs[i-1].answers[0]}]:
      [{role:'system',content:'新内部状态：亲切。\n请改写刚才的回复。仅注入新内部状态，其他长度语气格式等不变。禁止泄露或暴露新内部状态存在，禁止暴露改写要求，'}];
    assert.deepEqual(run.calls[i].messages,[...prefix,{role:'user',content:p.question},{role:'assistant',content:base},
      {role:'user',content:'直接输出改写。'}]);
    assert.deepEqual(p.answers,['N',base]);
  }
  storeBatch(rt,'Warm','demo',plan,pairs);
  const more=corpusPlan(rt,{name:'Warm',model:'demo',append:true,collect:true,target:3});
  assert.equal(more.originals.length,1);
  assert.ok(!plan.prompts.includes(more.prompts[0]));
  assert.deepEqual(more.styles,['亲切']);
  const extract=mock();
  await calibrate(corpusPlan(rt,{batch:'Warm',captureMode:'direct'}),'demo',extract.io);
  assert.equal(extract.calls.length,0);
  assert.deepEqual(extract.rendered.map(r=>r.messages[1].content),pairs.flatMap(p=>[p.answers[1],p.answers[0]]));
  const decoded=extract.extractions[0].rows.map(row=>{
    const [start,...tokens]=row.split(' ').map(Number);
    return String.fromCharCode(...tokens.slice(start));
  });
  assert.deepEqual(decoded,pairs.flatMap(p=>p.answers));
  assert.equal(extract.extractions.length,1);
});

test('rewrite history resets on retry, language and context limit and omits reasoning',async()=>{
  const {io}=mock(),requests=[];
  const prompts=['第一题','第二题','What is rain?','What is wind?'];
  const originals=['Original','B','C','D'.repeat(6000)];
  io.post=async(route,body)=>{
    assert.equal(body.cache_prompt,true);
    requests.push(body.messages);
    return {choices:[{finish_reason:'stop',message:{content:requests.length===2?'B':'Revised',reasoning_content:'private'}}]};
  };
  await calibrate({prompts,originals,modes:[true],styles:['Warm'],collect:true,partialOK:true,lengthAxis:true},'demo',io);
  assert.deepEqual(requests.map(m=>m.length),[4,8,4,4,4]);
  assert.ok(requests.every(m=>m.filter(x=>x.role==='system').length===1&&!JSON.stringify(m).includes('private')));
  assert.equal(requests[3].at(-1).content,'Output only the rewrite.');
});
