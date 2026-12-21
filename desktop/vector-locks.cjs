'use strict';
const crypto=require('node:crypto');
const id=(q,text)=>crypto.createHash('sha256').update(JSON.stringify([q,text])).digest('hex');
function validate(text,ranges){
  let end=0;
  if(!Array.isArray(ranges)||ranges.length>128)throw Error('最多保留 128 段 / Too many protected sections');
  for(const pair of ranges){
    if(!Array.isArray(pair)||pair.length!==2)throw Error('Invalid range');
    const [i,j]=pair;
    if(!Number.isInteger(i)||!Number.isInteger(j)||i<end||i>=j||j>text.length||
       [i,j].some(k=>/[\uDC00-\uDFFF]/.test(text[k]||'')))throw Error('保留范围已失效 / Invalid range');
    end=j;
  }
  return ranges;
}
function detect(text){
  const trimmed=text.trim();
  if(/^[\[{]/.test(trimmed)){
    try{JSON.parse(trimmed);return [[0,text.length]];}catch{}
  }
  const ranges=[];
  // Preserve complete Markdown fences, inline code and displayed math.
  const re=/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[\t ]*\r?$|(?![\s\S]))|(`+)([^`\n]+?)\2|\$\$[\s\S]+?\$\$|(?<![\\$])\$(?=[^\s$])[^$\r\n]{1,256}(?<!\s)\$(?![\d$])|\\\[[\s\S]+?\\\]|\\\([^\n]+?\\\)/gm;
  for(const m of text.matchAll(re)){
    let start=m.index,end=start+m[0].length;
    if(m[1]||m[0].startsWith('$$')){
      while(start>0&&/[\r\n]/.test(text[start-1]))start--;
      while(end<text.length&&/[\r\n]/.test(text[end]))end++;
    }
    if(ranges.length&&start<=ranges.at(-1)[1])ranges.at(-1)[1]=end;
    else ranges.push([start,end]);
  }
  return ranges.length>128?[[0,text.length]]:ranges;
}
function outside(text,ranges=[]){
  let start=0,out='';
  for(const [i,j] of validate(text,ranges)){
    out+=text.slice(start,i)+'\n';start=j;
  }
  return out+text.slice(start);
}
function pair(answers,locks){
  if(locks==null)return answers;
  if(!Array.isArray(locks)||locks.length!==2)throw Error('Invalid locked pair');
  const parts=answers.map((s,k)=>validate(s,locks[k]).map(([i,j])=>s.slice(i,j)));
  if(JSON.stringify(parts[0])!==JSON.stringify(parts[1]))throw Error('保留内容不一致 / Protected text changed');
  return answers.map((text,k)=>outside(text,locks[k]));
}
function template(original,ranges){
  const key='KEEP'+crypto.randomBytes(3).toString('hex')+'_';
  let masked='',start=0;
  const markers=validate(original,ranges).map(([i,j],n)=>{
    const token='[['+key+(n+1)+']]';
    masked+=original.slice(start,i)+token;start=j;return token;
  });
  masked+=original.slice(start);
  return {masked,restore(reply){
    const bad=()=>{throw Object.assign(Error('保留标记缺失或错序 / Invalid placeholders'),{stageCode:14,reason:'format'});};
    let out='',pos=0;
    const restored=[];
    for(const [n,mark] of markers.entries()){
      const k=reply.indexOf(mark,pos);
      if(k<0||reply.slice(pos,k).includes(key)||reply.indexOf(mark,k+mark.length)!==-1)bad();
      const [i,j]=ranges[n],part=original.slice(i,j);
      const editable=original.slice(n?ranges[n-1][1]:0,i);
      const gap=reply.slice(pos,k);
      if(!editable.trim())out+=editable;
      else out+=/^\s*[`~]{3}/.test(part)?gap.trimEnd():gap;
      const offset=out.length;
      out+=part;
      restored.push([offset,out.length]);
      pos=k+mark.length;
      if(/\n$/.test(part))while(/[\r\n]/.test(reply[pos]||''))pos++;
    }
    const tail=original.slice(ranges.at(-1)?.[1]??0);
    out+=tail.trim()?reply.slice(pos):tail;
    if(out.includes(key)||out.length>50000||!outside(out,restored).trim()||
       outside(out,restored).trim()===outside(original,ranges).trim())bad();
    return {content:out,locks:[restored,ranges]};
  }};
}
// Match exact protected fragments one-to-one, even after edits or reordering.
function shared(answers){
  const spans=answers.map(text=>detect(text).map(([i,j])=>{
    const part=text.slice(i,j),key=part.trim();
    const start=i+part.indexOf(key);
    return {key,range:[start,start+key.length]};
  }));
  const available=new Map();
  for(const {key,range} of spans[1]){
    if(!available.has(key))available.set(key,[]);
    available.get(key).push(range);
  }
  const left=[],right=[];
  for(const {key,range} of spans[0]){
    const match=available.get(key)?.shift();
    if(match){left.push(range);right.push(match);}
  }
  return left.length?[left,right.sort((a,b)=>a[0]-b[0])]:undefined;
}
module.exports={shared,id,validate,detect,outside,pair,template};
