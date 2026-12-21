'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const {Worker,parentPort,workerData}=require('node:worker_threads');

const size=s=>Array.from(s.replace(/\s/g,'')).length;
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const segmenter=new Intl.Segmenter('zh',{granularity:'word'});
const blocks=s=>s.normalize('NFKC').toLowerCase().split(/[。！？!?；;，,\n]+/u).map(x=>x.trim()).filter(Boolean);
const cleanLine=s=>s.replace(/^[\p{P}\p{S}\s\d]+/u,'').replace(/[\p{P}\p{S}\s]+$/u,'').replace(/\s+/gu,' ');
function features(text){
  const map=new Map(),seen=new Map();
  let loop=false;
  function add(word){
    if((word.length>=2||/^\p{Script=Han}$/u.test(word))&&word.length<=60)map.set(word,(map.get(word)||0)+1);
  }
  for(const part of blocks(text)){
    const line=cleanLine(part),raw=normalize(line);
    if(!line)continue;
    if(raw.length>=8){
      seen.set(raw,(seen.get(raw)||0)+1);
      if(seen.get(raw)>=3||raw.length>=24&&seen.get(raw)>=2)loop=true;
    }
    // Discover frames from the actual clause edges, independent of the requested style.
    const pieces=Array.from(segmenter.segment(line));
    const tokens=pieces.filter(w=>w.isWordLike);
    if(tokens.length>=4){
      for(const count of [1,2,3]){
        const left=line.slice(0,tokens[count-1].index+tokens[count-1].segment.length);
        const right=line.slice(tokens.at(-count).index);
        if(left.length>=4&&left.length<=14)add(left+'…');
        if(right.length>=4&&right.length<=14)add('…'+right);
        if(tokens.length>2*count+1&&Math.min(left.length,right.length)>=2&&left.length+right.length>=6&&left.length+right.length<=22)add(left+'…'+right);
      }
    }
    if(raw.length>=9&&line.length<=56)add('「'+line+'」');
    let group=[];
    for(const token of pieces){
      if(!token.isWordLike){
        if(token.segment.trim())group=[];
        continue;
      }
      if(token.segment.length===1)add(token.segment);
      group.push(token);
      if(group.length>4)group.shift();
      for(let i=group.length-1;i>=0;i--){
        const w=line.slice(group[i].index,token.index+token.segment.length);
        if(w.length>16)break;
        if(w.length>=2&&/\p{L}/u.test(w)&&!(i===group.length-1&&/^\p{Script=Han}$/u.test(w)))add(w);
      }
    }
  }
  return {map,loop};
}
function grams(text){
  const out=new Set();
  for(let i=0;i+4<=text.length;i++)out.add(text.slice(i,i+4));
  return out;
}
function near(a,b){
  if(Math.min(a.size,b.size)<24||Math.min(a.size,b.size)/Math.max(a.size,b.size)<.8)return false;
  const needed=Math.ceil(.9*(a.size+b.size)/2);
  let hits=0,left=a.size;
  for(const word of a){
    if(b.has(word)&&++hits>=needed)return true;
    left--;
    if(hits+left<needed)return false;
  }
  return false;
}
function assess(samples,{limit,ignore=[],protect=[],length=true,single=false}={}){
  const n=samples.length;
  if(!n||n>512)throw Error('需要 1–512 对 / Expected 1–512 pairs');
  const cap=Math.min(Math.floor(n/2),Math.max(0,n-2));
  const sections=require('./vector-locks.cjs');
  const stats=new Map(),excluded=new Set(ignore),pinned=new Set(protect);
  const protectedRanges=samples.map(x=>sections.shared(x.answers));
  const rows=samples.map(({answers,question},i)=>{
    const [a,b]=answers.map((text,k)=>sections.outside(text,protectedRanges[i]?.[k]));
    const after=features(a),before=features(b),x=size(a),y=size(b);
    const na=normalize(a),nb=normalize(b),issues=[];
    if(!x||!y)issues.push('empty');
    else if(a.trim()===b.trim())issues.push('identical');
    if(na&&na===nb&&na.length>=8&&!issues.length)issues.push('cosmetic');
    if(x&&!na&&nb.length>=12&&!issues.length)issues.push('empty');
    if(after.loop&&!before.loop)issues.push('loop');
    // A one-off mention in a longer draft is not an increase if its density fell.
    for(const word of new Set([...after.map.keys(),...before.map.keys()])){
      const u=after.map.get(word)||0,v=before.map.get(word)||0;
      const left=u*Math.max(1,y),right=v*Math.max(1,x);
      let term=stats.get(word);
      if(!term){
        if(stats.size>=900000)throw Error('语料过大，请拆分 / Split this corpus');
        stats.set(word,term={word,up:[],down:[],weight:0,totalAfter:0,totalBefore:0,frame:word.includes('…')||word.startsWith('「')});
      }
      term.totalAfter+=u;term.totalBefore+=v;
      if(Math.abs(left-right)<=.2*Math.max(left,right))continue;
      (left>right?term.up:term.down).push(i);
      term.weight+=Math.sign(left-right)*Math.log1p(Math.abs(left-right)/Math.max(1,x,y));
    }
    return {i,q:question.slice(0,70),a:x,b:y,issues,na,nb,grams:grams(na),question:normalize(question)};
  });
  // Keep the cleanest representative of each duplicate group.
  const deviation=r=>Math.abs(Math.log((r.a+1)/(r.b+1)));
  const keep=[];
  for(const row of [...rows].sort((a,b)=>Number(pinned.has(b.i))-Number(pinned.has(a.i))||a.issues.length-b.issues.length||deviation(a)-deviation(b)||a.i-b.i)){
    const match=keep.find(p=>(row.question&&p.question===row.question)||
      (row.na&&p.na===row.na&&(row.na.length>=8||row.nb===p.nb))||near(row.grams,p.grams));
    if(match){row.issues.push('duplicate');row.duplicate=match.i;}
    else keep.push(row);
  }
  const threshold=(k,t)=>t.word.length===1?Math.max(4,Math.ceil(k*.35)):Math.max(3,Math.ceil(k*(t.frame ? .05 : .15)));
  let a=rows.reduce((s,r)=>s+r.a,0),b=rows.reduce((s,r)=>s+r.b,0);
  const candidates=[];
  for(const term of stats.values()){
    term.net=term.up.length-term.down.length;
    if(term.net<threshold(n,term)||term.weight<=0||term.totalAfter*b<=1.2*term.totalBefore*a)continue;
    if(term.word.length===1&&(term.totalAfter<2*term.net||term.totalAfter*b<=1.6*term.totalBefore*a))continue;
    // Ignore phrase extensions made from unchanged context surrounding a changed word.
    const parts=Array.from(segmenter.segment(term.word)).filter(x=>x.isWordLike);
    if(parts.length>1&&parts.some(x=>x.segment.length>1&&stats.has(x.segment)&&stats.get(x.segment).up.length===stats.get(x.segment).down.length)&&
       parts.some(x=>{const sub=stats.get(x.segment);return sub&&sub.up.length-sub.down.length===term.net;}))continue;
    term.core=normalize(term.word);
    term.rank=term.net*(term.frame?2:1)*Math.min(2,Math.sqrt(term.core.length/2));
    candidates.push(term);
  }
  candidates.sort((a,b)=>b.rank-a.rank||b.weight-a.weight||b.word.length-a.word.length);
  const terms=[];
  for(const t of candidates){
    const parent=terms.find(p=>{
      if(t.word.length===1||p.word.length===1)return false;
      const overlaps=p.core.includes(t.core)||t.core.includes(p.core)||
        [p,t].some((frame,j)=>frame.frame&&frame.word.split('…').some(part=>
          normalize(part).length>=3&&[t,p][j].core.includes(normalize(part))));
      if(!overlaps)return false;
      const common=t.up.filter(i=>p.up.includes(i)).length;
      return common>=.75*Math.max(t.up.length,p.up.length);
    });
    if(parent){parent.aliases.push(t.word);continue;}
    t.aliases=[];terms.push(t);
  }
  // Reserve two of the first eight slots for frames; keep every exemption accessible.
  const firstFrames=terms.filter(t=>t.frame).slice(0,2);
  for(const t of firstFrames)terms.splice(terms.indexOf(t),1);
  terms.splice(Math.min(6,terms.length),0,...firstFrames);
  const active=terms.filter(t=>!excluded.has(t.word)&&!t.aliases.some(w=>excluded.has(w)));
  const effects=rows.map(()=>[]);
  for(const t of active){
    t.current=t.net;
    for(const i of t.up)effects[i].push([t,1]);
    for(const i of t.down)effects[i].push([t,-1]);
  }
  const ratio=(x,y)=>x/Math.max(1,y),initial=ratio(a,b);
  const loss=(x,y)=>length?Math.max(0,Math.abs(ratio(x,y)-1)-.2):0;
  const extreme=r=>length&&Math.max(r.a,r.b)>=48&&Math.max(r.a,r.b)>2.5*Math.max(1,Math.min(r.a,r.b));
  const flagged=rows.filter(r=>!pinned.has(r.i)&&(r.issues.length||extreme(r))).length;
  const extra=Math.min(Math.ceil(n*.1),active.filter(t=>t.frame&&t.net<n).length);
  const suggested=Math.min(cap,Math.max(flagged+extra,Math.ceil(n*(loss(a,b)>.2 ? .2 : .1))));
  const budget=Math.max(0,Math.min(cap,Math.floor(limit??suggested)));
  const removed=[],gone=new Set();
  while(removed.length<budget){
    const k=n-gone.size,base=loss(a,b);
    let best,score=0,why;
    for(const r of rows){
      if(gone.has(r.i)||pinned.has(r.i))continue;
      const drift=loss(a-r.a,b-r.b);
      const reasons=r.issues.slice();
      const bad=reasons.length>0;
      if(!bad&&drift>base+1e-9&&!extreme(r))continue;
      const hits=[];
      let penalty=0,frames=0;
      for(const [t,sign] of effects[r.i]){
        if(t.current<threshold(k,t)||t.current===k)continue;
        if(t.frame)frames+=sign;
        if(sign===1)hits.push(t);else penalty+=t.rank/n;
      }
      hits.sort((a,b)=>Number(b.frame)-Number(a.frame)||b.rank-a.rank);
      // A repeated frame is stronger evidence than many related topic words.
      const freq=3*Math.min(2,frames)+hits.slice(0,4).reduce((s,t)=>s+t.rank/n,0)-penalty;
      const lengthGain=k*(base-drift);
      if(extreme(r))reasons.push('extreme');
      else if(lengthGain>1e-8)reasons.push('length');
      const gain=bad?100+r.issues.length:(extreme(r)?8+deviation(r):0)+lengthGain+Math.max(-1,freq);
      if(gain>score+1e-9){
        best=r;score=gain;why={reasons,words:hits.slice(0,3).map(t=>t.word)};
      }
    }
    if(!best)break;
    for(const [t,sign] of effects[best.i])t.current-=sign;
    const {i,q,duplicate}=best;
    a-=best.a;b-=best.b;gone.add(i);
    removed.push({i,q,a:best.a,b:best.b,duplicate,...why});
  }
  const cuts=[];
  if(single&&active.length){
    const blocked=terms.filter(t=>!active.includes(t)).flatMap(t=>[t.word,...t.aliases])
      .flatMap(w=>w.split('…').map(normalize)).filter(Boolean);
    for(const r of rows){
      if(protectedRanges[r.i]||gone.has(r.i)||pinned.has(r.i)||r.issues.length||r.a<=r.b)continue;
      const [text,original]=samples[r.i].answers;
      if(/[`{}]|^\s*(?:[-*#>]|\d+[.)、])/mu.test(text))continue;
      const candidates=effects[r.i].filter(([t,sign])=>sign>0&&t.current>=threshold(n-gone.size,t)).map(([t])=>t);
      if(!candidates.length)continue;
      let best;
      for(const m of text.matchAll(/[^。！？!?\n]+(?:[。！？!?]+|(?=\n|$))/gu)){
        const sentence=m[0],len=size(sentence),key=normalize(sentence);
        if(len<4||len>Math.min(r.a-r.b,r.a*.25)||/[0-9「」“”《》：:]/u.test(sentence)||blocked.some(x=>key.includes(x)))continue;
        const map=features(sentence).map;
        const hits=candidates.filter(t=>map.has(t.word)&&!r.nb.includes(t.core)&&t.core.length>=2);
        if(!hits.length)continue;
        const score=hits.reduce((v,t)=>v+(t.frame?2:1)*map.get(t.word),0);
        if(score<2||score*24<len)continue;
        const after=(text.slice(0,m.index)+text.slice(m.index+sentence.length)).trim();
        if(!normalize(after)||normalize(after)===normalize(original))continue;
        if(!best||score/len>best.score/best.len)best={i:r.i,sentence,after,len,score};
      }
      if(best){cuts.push(best);a-=best.len;}
    }
  }
  return {n,cap,suggested,initial,final:ratio(a,b),cuts,removed,terms:terms.map(t=>({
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
  const single=batch.styles?.length===1;
  const result=assess(batch.samples,{...options,single});
  const pinned=new Set(options.protect);
  result.reset=single&&batch.samples.some((x,i)=>x.counterPrefix&&!pinned.has(i));
  if(options.save){
    if(hash!==options.hash||(!result.removed.length&&!result.cuts.length&&!result.reset))throw Error('请重新评估 / Review again');
    const skip=new Set(result.removed.map(r=>r.i));
    if(single){
      batch.samples.forEach((sample,i)=>{if(!pinned.has(i))delete sample.counterPrefix;});
      for(const {i,after} of result.cuts)batch.samples[i].answers[0]=after;
    }
    batch.samples=batch.samples.filter((_,i)=>!skip.has(i));
    delete batch.partialRun;
    result.copy=JSON.stringify(batch,null,2);
  }
  for(const cut of result.cuts)delete cut.after;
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
