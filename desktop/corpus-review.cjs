'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const {Worker,parentPort,workerData}=require('node:worker_threads');

function counts(text){
  const map=new Map();
  function add(word){map.set(word,(map.get(word)||0)+1);}
  for(const part of text.normalize('NFKC').toLowerCase().match(/\p{Script=Han}+|[[\p{L}\p{M}]--\p{Script=Han}]+/gv)||[]){
    if(!/^\p{Script=Han}/u.test(part)){if(part.length<=48)add(part);continue;}
    const chars=Array.from(part);
    for(let i=0;i<chars.length;i++)for(let j=1;j<=4&&i+j<=chars.length;j++)add(chars.slice(i,i+j).join(''));
  }
  return map;
}
const size=s=>Array.from(s.replace(/\s/g,'')).length;
function assess(samples,{limit,ignore=[],length=true}={}){
  const n=samples.length;
  if(!n||n>512)throw Error('需要 1–512 对 / Expected 1–512 pairs');
  const cap=Math.min(Math.floor(n/2),Math.max(0,n-2));
  const budget=Math.max(0,Math.min(cap,Math.floor(limit??Math.ceil(n*.1))));
  const stats=new Map(),excluded=new Set(ignore);
  const rows=samples.map(({answers:[a,b],question},i)=>{
    const after=counts(a),before=counts(b);
    for(const word of new Set([...after.keys(),...before.keys()])){
      const x=after.get(word)||0,y=before.get(word)||0;
      if(x===y)continue;
      let term=stats.get(word);
      if(!term){
        if(stats.size>=700000)throw Error('语料过大，请拆分 / Split this corpus');
        stats.set(word,term={word,up:[],down:[],weight:0});
      }
      (x>y?term.up:term.down).push(i);
      term.weight+=Math.sign(x-y)*Math.log1p(Math.abs(x-y));
    }
    return {i,q:question.slice(0,70),a:size(a),b:size(b)};
  });
  const threshold=k=>Math.max(3,Math.ceil(k*.15));
  // A paired sign count caps each answer's vote at one. Collapse overlapping
  // substrings with identical evidence into the longest phrase.
  const groups=new Map();
  for(const term of stats.values()){
    term.net=term.up.length-term.down.length;
    if(term.net<threshold(n))continue;
    // Discard windows extending into unchanged text on either side.
    if(/^\p{Script=Han}/u.test(term.word)&&Array.from(term.word).some(c=>{
      const single=stats.get(c);
      return !single||single.up.length-single.down.length<term.net;
    }))continue;
    const key=term.up.join(',')+'/'+term.down.join(',');
    const group=groups.get(key)||[];
    if(group.some(t=>t.word.includes(term.word)))continue;
    groups.set(key,[...group.filter(t=>!term.word.includes(t.word)),term]);
  }
  const terms=[...groups.values()].flat().sort((x,y)=>y.net-x.net||y.weight-x.weight);
  const active=terms.filter(t=>!excluded.has(t.word));
  const effects=rows.map(()=>[]);
  for(const t of active){
    t.current=t.net;
    for(const i of t.up)effects[i].push([t,1]);
    for(const i of t.down)effects[i].push([t,-1]);
  }
  let a=rows.reduce((s,r)=>s+r.a,0),b=rows.reduce((s,r)=>s+r.b,0);
  const ratio=(x,y)=>x/Math.max(1,y),initial=ratio(a,b);
  const loss=(x,y)=>length?Math.max(0,Math.abs(ratio(x,y)-1)-.2):0;
  const removed=[],gone=new Set();
  while(removed.length<budget){
    const k=n-gone.size,base=loss(a,b);
    const excess=v=>Math.max(0,v-threshold(k-1)+1);
    if(!base&&!active.some(t=>t.current>=threshold(k)))break;
    let best,score=0;
    for(const row of rows){
      if(gone.has(row.i))continue;
      const drift=loss(a-row.a,b-row.b);
      if(drift>base+1e-9)continue;
      let gain=k*(base-drift);
      for(const [term,sign] of effects[row.i]){
        if(term.current===k)continue; // Removing a pair cannot reduce 100% prevalence.
        gain+=(excess(term.current)-excess(term.current-sign))*term.net/n;
      }
      if(gain>score){best=row;score=gain;}
    }
    if(!best)break;
    for(const [term,sign] of effects[best.i])term.current-=sign;
    a-=best.a;b-=best.b;gone.add(best.i);removed.push(best);
  }
  return {n,cap,initial,final:ratio(a,b),removed,terms:terms.map(t=>({
    word:t.word,net:t.net,up:t.up.length,down:t.down.length,
    remaining:t.up.filter(i=>!gone.has(i)).length-t.down.filter(i=>!gone.has(i)).length
  }))};
}
function evaluate(file,options){
  if(!fs.lstatSync(file).isFile())throw Error('Invalid corpus');
  const raw=fs.readFileSync(file);
  const hash=crypto.createHash('sha256').update(raw).digest('hex');
  if(options.hash&&hash!==options.hash)throw Error('语料已变动，请重新评估 / Reopen the review');
  const batch=JSON.parse(raw);
  const result=assess(batch.samples,options);
  if(options.save){
    if(hash!==options.hash||!result.removed.length)throw Error('请重新评估 / Review again');
    const skip=new Set(result.removed.map(r=>r.i));
    batch.samples=batch.samples.filter((_,i)=>!skip.has(i));
    delete batch.partialRun;
    result.copy=JSON.stringify(batch,null,2);
  }
  return {...result,hash};
}
function review(file,options){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(__filename,{workerData:{file,options,review:true}});
    worker.once('error',reject);worker.once('message',resolve);
    worker.once('exit',code=>reject(Error('Review stopped '+code)));
  });
}
if(workerData?.review)parentPort.postMessage(evaluate(workerData.file,workerData.options));
module.exports={review,assess};
