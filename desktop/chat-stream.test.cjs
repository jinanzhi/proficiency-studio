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
