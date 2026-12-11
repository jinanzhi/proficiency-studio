const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chatRequest}=require('./chat-request.cjs');

test('connection timeout cancels fetch with a visible error',async()=>{
  const fetchImpl=(_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  await assert.rejects(chatRequest(fetchImpl,'http://unit.test',{}, {timeoutMs:20}),/未响应/);
});

test('timeout also settles transports which fail to reject on abort',async()=>{
  await assert.rejects(chatRequest(()=>new Promise(()=>{}),'http://unit.test',{}, {timeoutMs:20}),/未响应/);
  const response=await chatRequest(async()=>new Response(new ReadableStream({})),'http://unit.test',{}, {timeoutMs:20});
  await assert.rejects(response.text(),/未响应/);
});

test('stalled body cancels the request instead of waiting forever',async()=>{
  const fetchImpl=async(_url,{signal})=>new Response(new ReadableStream({start(target){signal.addEventListener('abort',()=>target.error(signal.reason),{once:true});}}));
  const response=await chatRequest(fetchImpl,'http://unit.test',{}, {timeoutMs:20});
  await assert.rejects(response.text(),/未响应/);
});

test('normal response and HTTP errors preserve status and body',async()=>{
  for(const status of [200,429]){
    const response=await chatRequest(async()=>new Response('reply',{status}),'http://unit.test',{}, {timeoutMs:100});
    assert.equal(response.status,status);assert.equal(await response.text(),'reply');
  }
});

test('user stop propagates without being converted into a timeout',async()=>{
  const controller=new AbortController();
  const fetchImpl=(_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  const result=chatRequest(fetchImpl,'http://unit.test',{signal:controller.signal},{timeoutMs:100});
  controller.abort(new DOMException('Stopped','AbortError'));
  await assert.rejects(result,{name:'AbortError'});
});
