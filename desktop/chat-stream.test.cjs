const {test}=require('node:test');
const assert=require('node:assert/strict');
const {streamAnswer}=require('./chat-stream.cjs');
const sse=deltas=>new Response(deltas.map(delta=>'data: '+JSON.stringify({choices:[{delta}]})).join('\r\n')+'\r\ndata: [DONE]');
test('stop discards queued SSE events and does not attempt reasoning recovery',async()=>{
  const controller=new AbortController();
  let calls=0,updates=0;
  const post=async()=>{calls++;return sse([{reasoning_content:'thinking'},{content:'late'}]);};
  await assert.rejects(run(post,{signal:controller.signal,onDelta(){updates++;controller.abort();}}),{name:'AbortError'});
  assert.equal(updates,1);
  assert.equal(calls,1);
});
function run(post,extra={}){return streamAnswer({post,messages:[{role:'user',content:'23+19?'}],options:{max_tokens:2048,chat_template_kwargs:{enable_thinking:true}},local:true,onDelta:()=>{},...extra});}

test('DONE ends generation even when the server keeps the connection open',async()=>{
  let cancelled=false;
  const body=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content:'42'}}]})+'\n\ndata: [DONE]\n\n'));},cancel(){cancelled=true;}});
  const result=await run(async()=>new Response(body));
  assert.equal(result.content,'42');assert.equal(cancelled,true);
});
test('正常思考和正文分别保存，不重复请求',async()=>{
  let calls=0;const result=await run(async()=>{calls++;return sse([{reasoning_content:'计算'},{content:'42'}]);});
  assert.deepEqual(result,{content:'42',reasoning:'计算'});assert.equal(calls,1);
});
test('只有思考时关闭本地思考补答，并保留初次思考',async()=>{
  const requests=[];const result=await run(async body=>{requests.push(body);return requests.length===1?sse([{reasoning_content:'计算中'}]):sse([{content:'42'}]);});
  assert.equal(requests.length,2);assert.equal(requests[1].chat_template_kwargs.enable_thinking,false);assert.equal(requests[1].max_tokens,2048);assert.equal(result.content,'42');assert.equal(result.reasoning,'计算中');
});
test('跨分片 think 标签不混入正文',async()=>{
  const result=await run(async()=>sse([{content:'<thi'},{content:'nk>计算'},{content:'</th'},{content:'ink>42'}]));
  assert.deepEqual(result,{content:'42',reasoning:'计算'});
});
test('补答仍为空明确报错，只补答一次',async()=>{
  let count=0;await assert.rejects(run(async()=>{count++;return sse([{reasoning:'仍在思考'}]);}),/补答后仍未返回正文/);assert.equal(count,2);
});
test('中止和 HTTP 失败直接返回，不触发补答',async()=>{
  let count=0;await assert.rejects(run(async()=>{count++;throw new DOMException('Stopped','AbortError');}),{name:'AbortError'});assert.equal(count,1);
  await assert.rejects(run(async()=>new Response(JSON.stringify({error:{message:'模型离线'}}),{status:503})),/模型离线/);
});
test('空内容和空白内容不能视为成功',async()=>{
  await assert.rejects(run(async()=>sse([{content:'  \n'}])),/没有返回正文/);
});
test('云端补答使用低思考强度，不传本地模板选项',async()=>{
  const requests=[];await run(async body=>{requests.push(body);return requests.length===1?sse([{reasoning:'计算'}]):sse([{content:'42'}]);},{local:false,options:{max_tokens:2048,reasoning_effort:'high'}});
  assert.equal(requests[1].reasoning_effort,'low');assert.equal(requests[1].chat_template_kwargs,undefined);
});
test('正文出现长段落重复死循环时自动熔断并截断重复尾部',async()=>{
  const block='让我们换个角度仔细分析一下这个问题，会不会是某个二次元作品里的蓝色海洋系角色呢？再核对一下常见角色设定与外号特征，似乎还是不太对得上，接下来换一个思路继续排查。\n';
  const deltas=[{content:'先说初步结论：\n'},{content:block},{content:block},{content:block},{content:block}];
  const result=await run(async()=>sse(deltas));
  assert.match(result.content,/检测到重复循环，已自动停止生成/);
  assert.ok(result.content.length < ('先说初步结论：\n'+block.repeat(4)).length);
});

test('Inkling 等仅使用 reasoning_effort 的本地模型补答时不注入 reasoning_budget_tokens:0',async()=>{
  const requests=[];
  const result=await run(async body=>{requests.push(body);return requests.length===1?sse([{reasoning:'思考中'}]):sse([{content:'连接成功'}]);},{
    local:true,
    options:{max_tokens:2048,reasoning_effort:'medium',chat_template_kwargs:{enable_thinking:true,reasoning_effort:'medium'}}
  });
  assert.equal(requests.length,2);
  assert.equal(requests[1].reasoning_effort,'none');
  assert.equal(requests[1].chat_template_kwargs.reasoning_effort,'none');
  assert.equal(requests[1].chat_template_kwargs.enable_thinking,false);
  assert.ok(!('reasoning_budget_tokens' in requests[1]));
  assert.equal(result.content,'连接成功');
});

test('缺少开头 <think> 仅输出 </think> 时自动将前半段归入思考并清理标签（支持跨分片）',async()=>{
  const result=await run(async()=>sse([
    {content:'先拟一版草稿。'},
    {content:'</th'},
    {content:'ink>\n正式回复正文。'}
  ]));
  assert.deepEqual(result,{content:'正式回复正文。',reasoning:'先拟一版草稿。'});
});

test('Qwen4 仅有思考时补答将 reasoning_effort 置为 off 而非保留高档位',async()=>{
  const requests=[];
  const result=await run(async body=>{requests.push(body);return requests.length===1?sse([{reasoning:'推演中'}]):sse([{content:'最终正文'}]);},{
    local:true,
    options:{max_tokens:2048,reasoning_effort:'high',reasoning_budget_tokens:512,chat_template_kwargs:{enable_thinking:true,reasoning_effort:'high'}}
  });
  assert.equal(requests.length,2);
  assert.equal(requests[1].reasoning_effort,'off');
  assert.equal(requests[1].chat_template_kwargs.reasoning_effort,'off');
  assert.equal(requests[1].chat_template_kwargs.enable_thinking,false);
  assert.equal(requests[1].reasoning_budget_tokens,0);
  assert.equal(result.content,'最终正文');
});

const busy=()=>Response.json([{error:{message:'busy'}}],{status:503,headers:{'Retry-After':'0'}});
test('cloud 503 retries only the current request and retains tool metadata',async()=>{
  const calls=[],extra_content={google:{thought_signature:'opaque'}};
  const result=await run(async body=>{
    calls.push(body);
    return calls.length===1?busy():sse([{tool_calls:[{index:0,id:'x',extra_content,function:{name:'tool',arguments:'{}'}}]}]);
  },{local:false});
  assert.equal(calls.length,2);assert.equal(calls[0],calls[1]);
  assert.deepEqual(result.toolCalls[0].extra_content,extra_content);
});
test('503 retry limit, cancellation and provider errors',async()=>{
  let count=0;
  await assert.rejects(run(async()=>{count++;return busy()},{local:false}),/503.*busy/);
  assert.equal(count,3);
  const c=new AbortController();
  await assert.rejects(run(async()=>{count++;return busy()},{local:false,signal:c.signal,onRetry:()=>c.abort()}),{name:'AbortError'});
  assert.equal(count,4);
});
test('empty cloud stream after blocked tool keeps guide context and accepts JSON',async()=>{
  const messages=[{role:'tool',content:'need_tool_guide'}];
  const calls=[];
  const result=await run(async body=>{
    calls.push(body);
    return calls.length===1?sse([]):Response.json({choices:[{message:{tool_calls:[{id:'g',function:{name:'get_tool_guide',arguments:'{}'}}]}}]});
  },{messages,local:false,pendingGuide:true});
  assert.equal(calls.length,2);assert.deepEqual(calls[1].messages[0],messages[0]);
  assert.match(calls[1].messages[1].content,/next_call/);
  assert.equal(result.toolCalls[0].function.name,'get_tool_guide');
});
test('cloud empty recovery bounded, no retry for filtered responses',async()=>{
  let count=0;
  await assert.rejects(run(async()=>{count++;return sse([])},{local:false}),/没有返回正文/);
  assert.equal(count,2);
  await assert.rejects(run(async()=>{count++;return Response.json({choices:[{finish_reason:'content_filter'}]})},{local:false}),/拒绝/);
  assert.equal(count,3);
});

const imageDelta=(args,name='sd_paint_png')=>({tool_calls:[{index:0,function:{name,arguments:args}}]});
test('image cap cancels the open upstream stream and returns a single closed prompt',async()=>{
  let cancelled=false,closed=0;
  const frames=[imageDelta('{"width":768,"prompt":"daylight, '),imageDelta('海'.repeat(2200),''),{content:'late'}];
  const body=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(frames.map(delta=>'data: '+JSON.stringify({choices:[{delta}]})+'\n').join('')));},cancel(){cancelled=true;}});
  const r=await run(async()=>new Response(body),{onImageClosed(){closed++;}});
  const raw=r.toolCalls[0].function.arguments;
  assert.equal(raw.length,2000);
  assert.equal(JSON.parse(raw).width,768);
  assert.equal(r.content,'');assert.equal(cancelled,true);assert.equal(closed,1);
});
test('2000 characters pass unchanged, cap does not apply to unrelated tools or guides',async()=>{
  for(const [name,n] of [['sd_paint_png',1501],['sd_paint_png',2000],['get_tool_guide',2100],['run_python',2200]]){
    const raw=JSON.stringify({prompt:'x'.repeat(n-13)});
    assert.equal(raw.length,n);
    const r=await run(async()=>sse([imageDelta(raw,name)]));
    assert.equal(r.toolCalls[0].function.arguments,raw);
  }
});
test('natural cutoff repairs prompts, incomplete escapes and closed LoRA strings',async()=>{
  for(const [raw,expected] of [
    ['{"prompt":"a \\"tree\\"','a "tree"'],
    ['{"prompt":"rain\\u12','rain'],
    ['{"prompt":"night\\','night'],
    ['{"prompt":"day","negative_prompt":"bad','day'],
    ['{"prompt":"sky","loras":[{"name":"blue"','sky']
  ]){
    const r=await run(async()=>sse([imageDelta(raw,'generate_image')]));
    assert.equal(JSON.parse(r.toolCalls[0].function.arguments).prompt,expected);
  }
});
test('unsafe incomplete fields fail without recovery',async()=>{
  for(const tail of ['"model":"mod','"source_attachment":"att','"source_latest":tr','"strength":0.']){
    await assert.rejects(run(async()=>sse([imageDelta('{"prompt":"sky",'+tail)])),{code:'IMAGE_ARGUMENTS'});
  }
});
test('complete long non-stream response retains metadata and shortens the prompt',async()=>{
  const raw=JSON.stringify({prompt:'sea '.repeat(500),height:768});
  const r=await run(async()=>Response.json({choices:[{message:imageDelta(raw)}]}));
  const args=r.toolCalls[0].function.arguments;
  assert.ok(args.length<=2000);assert.equal(JSON.parse(args).height,768);
});
test('repeating image tags stop at a full group, preserving options and one copy',async()=>{
  for(const tail of ['mist, '.repeat(6),'ridge, lake, '.repeat(5),'(mist, cloud:1.2), lake, blue sky, '.repeat(4),'morning light on hills '.repeat(5)]){
    let reason;
    const r=await run(async()=>sse([imageDelta('{"width":768,"prompt":"scene, '+tail),{content:'late'}]),{onImageClosed:(n,why)=>reason=why});
    const a=JSON.parse(r.toolCalls[0].function.arguments);
    assert.equal(a.width,768);assert.equal(reason,'loop');assert.equal(r.content,'');
    assert.ok(a.prompt.startsWith('scene, '));assert.ok(a.prompt.length<tail.length);
    if(tail.includes('1.2'))assert.equal(a.prompt,'scene, (mist, cloud:1.2), lake, blue sky');
  }
});
test('repeating negatives leave positive prompt intact and different calls are isolated',async()=>{
  const a=await run(async()=>sse([imageDelta('{"prompt":"river","negative_prompt":"'+ 'blur, '.repeat(6))]));
  assert.deepEqual(JSON.parse(a.toolCalls[0].function.arguments),{prompt:'river',negative_prompt:'blur'});
  const raw='{"prompt":"red, green, red, green, red, green, mountain, (sky, sky, sky, sky, sky, blue:1.2), lake"}';
  const b=await run(async()=>sse([...raw].map((c,i)=>imageDelta(c,i?'':'sd_paint_png'))));
  assert.equal(b.toolCalls[0].function.arguments,raw);
});
test('hard cap rewinds before unfinished weights or LoRA tags',async()=>{
  for(const start of ['(mist, cloud:','<lora:']){
    const r=await run(async()=>sse([imageDelta('{"prompt":"forest, '+start+'x'.repeat(2100))]));
    assert.deepEqual(JSON.parse(r.toolCalls[0].function.arguments),{prompt:'forest'});
  }
});
test('negative-only loop regenerates only prompt once, never dispatches the broken call',async()=>{
 const bad=imageDelta('{"negative_prompt":"'+ 'bad light, '.repeat(10));
 const options={tools:[{type:'function',function:{name:'sd_paint_png'}}]};
 let n=0;
 const result=await run(async b=>{
   if(++n===1)return sse([bad]);
   assert.deepEqual(Object.keys(b.tools[0].function.parameters.properties),['prompt']);
   return sse([imageDelta('{"prompt":"lighthouse"}')]);
 },{options});
 assert.equal(n,2);assert.equal(result.toolCalls[0].function.arguments,'{"prompt":"lighthouse"}');
 n=0;
 await assert.rejects(run(async()=>{n++;return sse([bad]);},{options}),{code:'IMAGE_ARGUMENTS'});
 assert.equal(n,2);
});
test('negative-first quality drift needs multiple signals and no existing prompt',()=>{
 const {repeatedImageArgs}=require('./lib/image-arguments.cjs');
 const start='{"negative_prompt":"'+Array.from({length:32},(_,i)=>'defect type '+i+', ').join('');
 const tags='highres, masterpiece, best quality, 8k, highly detailed, ';
 assert.equal(repeatedImageArgs(start+tags),undefined);
 assert.equal(repeatedImageArgs(start+tags+'masterpiece, '),null);
 assert.equal(repeatedImageArgs(start.replace('{','{"prompt":"lake",')+tags+'masterpiece, '),undefined);
});
test('short tags require a change from descriptive phrases',()=>{
 const {repeatedImageArgs}=require('./lib/image-arguments.cjs');
 const words=Array.from({length:60},(_,i)=>'tone'+String.fromCharCode(97+i%26)+'shade, ').join('');
 const phrases=Array.from({length:40},(_,i)=>'landscape detail '+i+', ').join('');
 assert.equal(repeatedImageArgs('{"prompt":"'+words),undefined);
 const raw=repeatedImageArgs('{"prompt":"'+phrases+words);
 assert.ok(JSON.parse(raw).prompt.startsWith(phrases));
});
test('keep complete image fields and discard only unfinished optional settings',async()=>{
 for(const tail of ['"width":10','"steps":','"loras":[{"name":"partial','"negative_prompt":']){
   const result=await run(async()=>sse([imageDelta('{"prompt":"sky","seed":123,'+tail)]));
   assert.deepEqual(JSON.parse(result.toolCalls[0].function.arguments),{prompt:'sky',seed:123});
 }
 const result=await run(async()=>sse([imageDelta('{"prompt":"sea","loras":[{"name":"sky","weight":0.7},{"name":"'+ 'x'.repeat(2050))]));
 assert.deepEqual(JSON.parse(result.toolCalls[0].function.arguments),{prompt:'sea',loras:[{name:'sky',weight:0.7}]});
});
test('negative-only natural end recovers the positive prompt once',async()=>{
 let calls=0;
 const result=await run(async()=>sse([imageDelta(++calls===1?'{"negative_prompt":"blur':'{"prompt":"forest"}')]),{options:{tools:[{function:{name:'sd_paint_png'}}]}});
 assert.equal(calls,2);assert.equal(JSON.parse(result.toolCalls[0].function.arguments).prompt,'forest');
});
