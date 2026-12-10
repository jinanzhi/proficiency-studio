const {test}=require('node:test');const assert=require('node:assert/strict');
const {prepareContext,estimate,estimateText,createTokenCounter,cleanHistory,extractKeywords,emptyState}=require('./context-manager.cjs');
test('压缩保留最近消息和指令，不修改原始历史；下次使用已保存摘要',async()=>{
  // Weighted estimates no longer count ASCII bytes as tokens; use genuinely oversized CJK history.
  const messages=Array.from({length:14},(_,i)=>({id:String(i),role:i%2?'assistant':'user',content:'历史事实'+String(i)+'中'.repeat(240)}));const original=JSON.stringify(messages);let saved,calls=0;
  const result=await prepareContext({messages,system:'项目指令',limit:4096,maxTokens:1024,compress:true,complete:async input=>{calls++;assert.ok(estimate(input)<3072);return '用户目标与决策摘要';},onSummary:(through_id,summary)=>saved={through_id,summary}});
  assert.ok(calls>0);assert.equal(JSON.stringify(messages),original);assert.equal(result.messages.at(-1).content,messages.at(-1).content);assert.equal(result.messages[0].content,'项目指令');assert.ok(result.messages.some(m=>m.content.includes('用户目标与决策摘要')));assert.ok(result.tokens+result.maxTokens<4096);
  calls=0;await prepareContext({messages,previous:saved,limit:4096,maxTokens:1024,compress:true,complete:async()=>{calls++;return '摘要';},onSummary:()=>{}});assert.equal(calls,0);
});
test('关闭压缩或单条超大附件时明确报错，不静默丢弃内容',async()=>{
  const options={messages:[{id:'1',role:'user',content:'中'.repeat(6000)}],limit:4096,maxTokens:1024,system:'',complete:async()=>{throw Error('不应调用');},onSummary:()=>{}};
  await assert.rejects(prepareContext({...options,compress:false}),/上下文已满/);await assert.rejects(prepareContext({...options,compress:true}),/超出上下文容量/);
});

test('中文与 ASCII 使用加权估算；外部 API 不调用本地服务',async()=>{
  assert.equal(estimateText('中文测试'),4);assert.equal(estimateText('abcdefghij'),3);assert.equal(estimateText('中文abcdefghij'),5);
  const c=createTokenCounter({fetchImpl:()=>{throw Error('不应访问网络');}});
  assert.equal(await c.count([{role:'user',content:'中文abcdefghij'}]),17);
});

test('本地 tokenize 精确计数，缓存按 ID、内容和模型隔离',async()=>{
  let calls=0;const fetchImpl=async(url,options)=>{calls++;assert.ok(url.endsWith('/tokenize'));assert.equal(JSON.parse(options.body).add_special,false);return Response.json({tokens:[1,2]});};
  const c=createTokenCounter({local:true,model:'cache-test',fetchImpl});
  const message={id:'x',role:'user',content:'中文精确测试'};
  assert.equal(await c.count([message]),14);assert.equal(await c.count([message]),14);assert.equal(calls,1);
  await c.count([{...message,content:'内容改变'}]);assert.equal(calls,2);
  await createTokenCounter({local:true,model:'different-model',fetchImpl}).count([message]);assert.equal(calls,3);
});

test('tokenize 超时后本次请求只降级一次，不缓存失败结果',async()=>{
  let calls=0;const fetchImpl=async(url,{signal})=>{calls++;return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));};
  // Keep the test alive while AbortSignal.timeout (an unref timer) expires.
  const timer=setInterval(()=>{},20);
  try{
    const c=createTokenCounter({local:true,model:'timeout-test',timeoutMs:10,fetchImpl});
    assert.equal(await c.count([{id:'t',content:'中文'}]),14);await c.count([{content:'再次'}]);assert.equal(calls,1);
    const retry=createTokenCounter({local:true,model:'timeout-test',fetchImpl:async()=>Response.json({tokens:[1]})});
    assert.equal(await retry.count([{id:'t',content:'中文'}]),13);
  }finally{clearInterval(timer);}
});

test('最终文本请求用 chat template 计数；旧服务缺少模板接口时仍可工作',async()=>{
  const c=createTokenCounter({local:true,model:'template-test',fetchImpl:async(url,{body})=>url.endsWith('/apply-template')?Response.json({prompt:'<chat>中文</chat>'}):Response.json({tokens:Array(JSON.parse(body).content.length).fill(1)})});
  assert.deepEqual(await c.countPrompt([{role:'user',content:'中文'}]),{tokens:15,mode:'exact-template'});
  const measured=await prepareContext({messages:[{id:'q',role:'user',content:'中文'}],system:'系统',limit:4096,maxTokens:1024,tokenCounter:c});
  assert.equal(Object.values(measured.debug.breakdown).reduce((n,b)=>n+b.tokens,0),15);
  assert.ok(Object.values(measured.debug.breakdown).every(b=>b.tokens>=0&&b.percent>=0));
  const fallback=createTokenCounter({local:true,model:'old-template',fetchImpl:async url=>url.endsWith('/apply-template')?new Response('',{status:404}):Response.json({tokens:[1,2]})});
  assert.equal((await fallback.countPrompt([{content:'文本'}])).mode,'exact-text+estimated-framing/vision');
});

test('think 清理不改原文、保留最近完整轮次日志、旧图片不占位',()=>{
  const log='```log\n'+'DEBUG output\n'.repeat(180)+'```';
  const messages=[{id:'u1',role:'user',content:log},{id:'a1',role:'assistant',content:'<think>秘密推理</think>正文'},
    {id:'t',role:'tool',content:'工具结果'.repeat(600)},{id:'u2',role:'user',content:log},
    {id:'a2',role:'assistant',content:'答复<think>未完成思考'},
    {id:'u3',role:'user',content:[{type:'text',text:'图片问题'},{type:'image_url',image_url:{url:'data:test'}}]}];
  const original=JSON.stringify(messages),clean=cleanHistory(messages,{visionEnabled:true});
  assert.match(clean[0].content,/日志已裁剪/);assert.equal(clean[1].content,'正文');assert.match(clean[2].content,/工具返回已清理/);
  assert.equal(clean[3].content,log);assert.equal(clean[4].content,'答复');assert.equal(JSON.stringify(messages),original);
  assert.equal(estimate([clean.at(-1)],{visionEnabled:true})-estimate([clean.at(-1)]),4096);
  const withOldImage=[{role:'user',content:messages.at(-1).content},{role:'assistant',content:'图片结论'},{role:'user',content:'下一问'}];
  assert.equal(cleanHistory(withOldImage,{visionEnabled:true})[0].content.length,1);
  assert.equal(cleanHistory(messages)[5].content.length,1);
});

test('零成本清理足够时不触发摘要',async()=>{
  const messages=[{id:'1',role:'user',content:'检查日志'},{id:'2',role:'assistant',content:'<think>'+'推'.repeat(6000)+'</think>已经检查'},
    {id:'3',role:'user',content:'下一步'},{id:'4',role:'assistant',content:'继续'},{id:'5',role:'user',content:'现在呢'}];
  const r=await prepareContext({messages,limit:4096,maxTokens:1024,complete:()=>{throw Error('不应压缩');}});
  assert.equal(r.compressed,false);assert.ok(!JSON.stringify(r.messages).includes('<think>'));
});

test('分段只追加、锚点增量更新、保留完整问答轮次及稳定前缀',async()=>{
  const old={start_msg_id:'old-u',end_msg_id:'old-a',summary:'不可改写的旧分段'};
  const state={...emptyState(),'硬性约束':['只改 desktop'],'未完成事项':['实现测试']};let saved=[];
  const messages=[{id:'old-u',role:'user',content:'旧问题'},{id:'old-a',role:'assistant',content:'旧回答'},
    ...Array.from({length:16},(_,i)=>({id:'m'+i,role:i%2?'assistant':'user',content:'新历史'.repeat(120)})),{id:'q',role:'user',content:'继续实现'}];
  let sequence=0;
  const r=await prepareContext({messages,system:'指令',previous:{chunks:[old],state},limit:4096,maxTokens:1024,
    complete:async input=>{assert.ok(!JSON.stringify(input).includes(old.summary));assert.match(input[0].content,/只改 desktop/);return JSON.stringify({summary:'新增独立分段'+(++sequence),state:{'当前目标':['架构升级'],'未完成事项':['实际部署']}});},
    onChunk:(chunk,state)=>saved.push({chunk,state})});
  assert.deepEqual(r.chunks[0],old);assert.ok(saved.length);assert.deepEqual(r.state['硬性约束'],['只改 desktop']);assert.deepEqual(r.state['未完成事项'],['实际部署']);
  for(const {chunk}of saved){assert.equal(messages.find(m=>m.id===chunk.start_msg_id).role,'user');assert.equal(messages.find(m=>m.id===chunk.end_msg_id).role,'assistant');}
  const recent=r.messages.filter(m=>m.role!=='system');assert.equal(recent[0].role,'user');assert.equal(recent.at(-1).content,'继续实现');
  const again=await prepareContext({messages,system:'指令',previous:{chunks:r.chunks,state:r.state},limit:4096,maxTokens:1024,complete:()=>{throw Error('不应重复摘要');}});
  assert.deepEqual(again.messages.slice(0,r.chunks.length+1),r.messages.slice(0,r.chunks.length+1));
});

test('原文召回限制 1–3 条和总预算，调试各区块合计等于总 token',async()=>{
  let debug,request;
  const r=await prepareContext({messages:[{id:'old',role:'user',content:'旧消息'},{id:'q',role:'user',content:'context-manager.cjs 中文检索'}],
    previous:{through_id:'old',summary:'旧摘要'},system:'系统',limit:4096,maxTokens:1024,
    recall:async value=>{request=value;return Array.from({length:4},(_,i)=>({id:'old'+i,role:'assistant',content:'中文检索'.repeat(900)}));},onDebug:value=>debug=value});
  assert.equal(request.through_id,'old');assert.ok(request.keywords.includes('context-manager.cjs'));
  assert.ok(r.messages.filter(m=>m.content.includes('[历史原文召回]')).length<=3);
  assert.ok(debug.breakdown.recall.tokens>0&&debug.breakdown.recall.tokens<=1000);
  assert.equal(Object.values(debug.breakdown).reduce((n,b)=>n+b.tokens,0),r.tokens);
  assert.equal(r.messages.at(-1).content,'context-manager.cjs 中文检索');
});

test('失败摘要不前移边界，持久化失败不继续正式请求',async()=>{
  const messages=Array.from({length:10},(_,i)=>({id:String(i),role:i%2?'assistant':'user',content:'中'.repeat(400)}));
  let saved=0;
  await assert.rejects(prepareContext({messages,limit:4096,maxTokens:1024,complete:async()=>'',onChunk:()=>saved++}),/未返回摘要/);assert.equal(saved,0);
  await assert.rejects(prepareContext({messages,limit:4096,maxTokens:1024,complete:async()=>'{"summary":"摘要","state":{}}',onChunk:()=>{throw Error('数据库失败');}}),/数据库失败/);
  assert.ok(extractKeywords('如何召回中文历史 context-manager.cjs').includes('中文'));
});

test('toolTokens reduces input budget and is included in reported context tokens', async () => {
  const res = await prepareContext({
    messages: [{ id: 'u1', role: 'user', content: '你好' }],
    system: '系统提示',
    limit: 4096,
    maxTokens: 512,
    compress: false,
    toolTokens: 800
  });
  assert.ok(res.tokens >= 800);
  assert.equal(res.debug.toolTokens, 800);
  assert.ok(res.maxTokens <= 512);
});
