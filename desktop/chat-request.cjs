// Bound both connection setup and stalled response bodies; retain the user's stop signal.
function abortable(promise,signal){
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(signal.reason);
    signal.addEventListener('abort',stop,{once:true});
    if(signal.aborted)stop();
    Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop));
  });
}
async function chatRequest(fetchImpl,url,options,{timeoutMs=120000}={}){
  const controller=new AbortController();
  const signal=AbortSignal.any([options.signal,controller.signal].filter(Boolean));
  signal.throwIfAborted();
  const error=()=>new Error(`模型服务连续 ${Math.round(timeoutMs/1000)} 秒未响应，请检查网络或切换模型后重试。`);
  let timer;
  const arm=()=>{clearTimeout(timer);timer=setTimeout(()=>controller.abort(error()),timeoutMs);};
  arm();
  let response;
  try{response=await abortable(fetchImpl(url,{...options,signal}),signal);}
  catch(e){clearTimeout(timer);if(controller.signal.aborted)throw controller.signal.reason;throw e;}
  if(!response.body){clearTimeout(timer);return response;}
  const reader=response.body.getReader();
  const cancelReader=()=>{void reader.cancel(signal.reason).catch(()=>{});};
  const finish=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancelReader);};
  signal.addEventListener('abort',cancelReader,{once:true});
  if(signal.aborted)cancelReader();
  const body=new ReadableStream({
    async pull(target){
      try{
        signal.throwIfAborted();
        const {done,value}=await abortable(reader.read(),signal);
        signal.throwIfAborted();
        if(done){finish();target.close();return;}
        arm();target.enqueue(value);
      }catch(e){finish();target.error(signal.aborted?signal.reason:e);}
    },
    cancel(reason){controller.abort(reason);finish();}
  });
  return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
}
module.exports={chatRequest};
