'use strict';
// Transport adapters return the same stream event and completion contracts.
const protocols=new Map();
function register(protocol,factory){
  if(protocols.has(protocol))throw Error('Duplicate provider: '+protocol);
  protocols.set(protocol,factory);
}
register('openai-compatible',({connection,local,fetch,request,stream,signal})=>{
  const post=body=>request(fetch,connection.base.replace(/\/$/,'')+'/chat/completions',{
    method:'POST',headers:{'content-type':'application/json',...(connection.key?{authorization:'Bearer '+connection.key}:{})},
    body:JSON.stringify({model:connection.model,...(local?{cache_prompt:true}:{}),...body}),signal
  },{timeoutMs:local?300000:120000});
  const models=()=>fetch(connection.base.replace(/\/$/,'')+'/models',{
    headers:connection.key?{authorization:'Bearer '+connection.key}:{},signal
  });
  return {post,models,stream:options=>stream({...options,post,local,signal})};
});
register('gemini-web',require('./gemini-web.cjs').adapter);
function providerFor(options){
  const protocol=options.connection.protocol||'openai-compatible';
  const factory=protocols.get(protocol);
  if(!factory)throw Error('Unknown provider protocol: '+protocol);
  return factory(options);
}
module.exports={register,providerFor};
