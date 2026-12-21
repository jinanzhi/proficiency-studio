'use strict';
function parseImages(html,decode){
  const rows=[];
  for(const m of html.matchAll(/\sm="([^"]+)"/gi)){
    try{
      const item=JSON.parse(decode(m[1])),thumb=new URL(item.turl),page=new URL(item.purl);
      if(thumb.protocol!=='https:'||!/^ts\d+\.mm\.bing\.net$/.test(thumb.hostname)||!['http:','https:'].includes(page.protocol)||page.username||page.password)continue;
      const id=thumb.searchParams.get('id');
      if(!id?.startsWith('OIP.'))continue;
      rows.push({thumb:'https://'+thumb.hostname+'/th?id='+encodeURIComponent(id)+'&w=480&h=360&c=0',url:page.href,title:String(item.t||page.hostname).slice(0,100)});
    }catch{}
  }
  return rows;
}
function topics(query,results){
  // Prefer subject names shared by independent search hits.
  const hits=new Map(),titles=results.map(x=>String(x.title||''));
  for(const r of results){
    const words=(r.title+' '+(r.snippet||'')).match(/[a-z][a-z0-9.-]{2,}/ig)||[];
    for(const word of new Set(words.map(w=>w.toLowerCase()))){
      if(!titles.some(t=>t.toLowerCase().includes(word)))continue;
      hits.set(word,(hits.get(word)||0)+1);
    }
  }
  const anchor=[...hits].sort((a,b)=>b[1]-a[1]).find(([w,n])=>n>=2&&!query.toLowerCase().includes(w))?.[0];
  if(!anchor)return [query];
  const related=titles.filter(t=>t.toLowerCase().includes(anchor));
  const name=related[0].match(/[a-z][a-z0-9.-]{2,}/ig).find(w=>w.toLowerCase()===anchor);
  const label=related.find(t=>t.includes(query))?.split(/[|｜：:【_]/)[0].trim();
  const other=titles.join(' ').match(/logo/i)?.[0];
  return [...new Set([label||name+' '+query,other?name+' '+other:name+' '+query])];
}
function rankImages(rows,q){
  const text=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu,'');
  const grams=s=>new Set(Array.from(s,(_,i)=>s.slice(i,i+2)).filter(w=>w.length===2));
  const target=text(q),terms=grams(target);
  return rows.map(row=>{
    const title=text(row.title);
    const score=title.includes(target)?1:[...terms].filter(t=>title.includes(t)).length/Math.max(1,terms.size);
    return {row,score};
  }).filter(x=>x.score>=0.45).sort((a,b)=>b.score-a.score).map(x=>x.row);
}
async function searchImages(queries,get,decode,signal){
  const groups=await Promise.all(queries.map(async q=>{
    try{
      const timeout=AbortSignal.timeout(5500);
      const r=await get('https://cn.bing.com/images/search?adlt=strict&q='+encodeURIComponent(q.slice(0,140)),{credentials:'omit',signal:signal?AbortSignal.any([signal,timeout]):timeout,headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'}});
      return r.ok?rankImages(parseImages(await r.text(),decode),q):[];
    }catch{return [];}
  }));
  signal?.throwIfAborted();
  const seen=new Set(),out=[];
  for(let i=0;i<12;i++)for(const group of groups){
    const row=group[i],key=row?.thumb.split('?')[1];
    if(!row||seen.has(key)||seen.has(row.url))continue;
    seen.add(key);seen.add(row.url);out.push(row);
    if(out.length>=Math.max(2,groups.length))return out;
  }
  return out;
}
module.exports={rankImages,topics,searchImages,parseImages};
