'use strict';
const {EventEmitter}=require('node:events');
const {createHash}=require('node:crypto');
const {compactRound,estimate,estimateText}=require('../context-manager.cjs');

class AgentCore extends EventEmitter{
  constructor({signal,provider,registry,now=Date.now,hardLimit=64,timeout=30*60*1000}){
    super();
    Object.assign(this,{signal,provider,registry,now,hardLimit,timeout});
    this.seen=new Set();
    this.limit=Math.min(12,hardLimit);
    this.stalled=0;
    this.reason='';
  }
  result(name,args,result){
    const digest=createHash('sha256').update(JSON.stringify([name,args,result])).digest('hex');
    if(!this.seen.has(digest)&&result?.ok!==false&&!result?.error&&!result?.denied){
      this.seen.add(digest);
      this.progress=true;
    }
    this.emit('tool_end',{name,ok:result?.ok!==false&&!result?.error&&!result?.denied});
  }
  async run(next){
    const start=this.now();
    this.emit('start');
    try{
      for(let index=0;index<this.hardLimit;index++){
        this.signal.throwIfAborted();
        if(this.now()-start>=this.timeout)this.reason='time';
        else if(this.stalled>=5)this.reason='stall';
        else if(index+1>=this.limit)this.reason='budget';
        const final=Boolean(this.reason);
        this.progress=false;
        this.emit('round',{index,final});
        const done=await next({index,final,remaining:this.limit-index,reason:this.reason});
        if(done||final)return;
        if(this.progress){
          this.limit=Math.min(this.hardLimit,this.limit+2);
          this.stalled=0;
        }else this.stalled++;
      }
    }finally{this.emit('end',{reason:this.reason});}
  }
  async sample({messages,budget,guideIds,vision,options,...events}){
    this.signal.throwIfAborted();
    const {onPrepared,promptLimit,...callbacks}=events;
    const {reuseReads,promptStats}=require('./kv-round.cjs');
    const previous=this.prefix;
    this.prefix=null;
    const tools=events.local?JSON.stringify(options?.tools||[]):'';
    const extendsPrefix=events.local&&previous&&previous.tools===tools&&previous.vision===vision&&
      previous.source.length<=messages.length&&previous.source.every((m,i)=>messages[i]===m);
    // Keep the exact earlier summaries. Only estimate the unseen suffix, including images and calls.
    const start=extendsPrefix?previous.source.length:0;
    const raw=extendsPrefix?[...previous.base,...messages.slice(start)]:messages;
    const shortened=events.local?reuseReads(raw):raw;
    const tail=shortened.slice(start);
    const extra=estimate(tail,{visionEnabled:vision})+tail.reduce((n,m)=>n+(m.tool_calls?estimateText(JSON.stringify(m.tool_calls)):0),0);
    const fits=extendsPrefix&&previous.total+Math.ceil(extra*1.15)+128<=promptLimit;
    let base=raw,input=shortened;
    if(!fits){
      input=compactRound(shortened,budget,guideIds,vision);
      if(input!==shortened){
        base=shortened===raw?input:compactRound(raw,budget,guideIds,vision);
        input=events.local?reuseReads(base):base;
      }
    }
    onPrepared?.(base.some((m,i)=>m!==raw[i]));
    if(events.local&&promptLimit){
      const source=messages.slice(),prepared=base.slice();
      callbacks.onPromptProgress=p=>{
        const stats=promptStats(p);
        if(stats)this.prefix={source,base:prepared,total:stats.total,tools,vision};
        events.onPromptProgress?.(p);
      };
    }
    return this.provider.stream({messages:input,options,signal:this.signal,...callbacks});
  }
  async *schedule(calls,execute){
    // All concurrent work settles before crossing a write/approval barrier.
    for(let i=0;i<calls.length;){
      this.signal.throwIfAborted();
      if(!this.registry.canParallel(calls[i])){
        yield {tc:calls[i++]};
        continue;
      }
      const batch=[];
      while(i<calls.length&&batch.length<3&&this.registry.canParallel(calls[i]))batch.push(calls[i++]);
      const results=await Promise.allSettled(batch.map(async tc=>execute(tc)));
      this.signal.throwIfAborted();
      for(let k=0;k<batch.length;k++)yield {tc:batch[k],prefetched:results[k]};
    }
  }
}
module.exports={AgentCore};
