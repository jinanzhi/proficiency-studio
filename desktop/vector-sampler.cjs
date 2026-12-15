'use strict';
const {randomInt}=require('node:crypto');
const topics=require('./vector-topics.json');
const weights={日常:15,人际:20,扮演:25,创作:15,知识:15,决策:10};

// Match text instead of line numbers so editing or reordering the TXT is safe.
// In the catalogue an array groups alternative prompts for the same scene.
const index=[];
for(const [topic,groups] of Object.entries(topics)){
  for(const group of groups){
    const prefixes=[group].flat();
    for(const prefix of prefixes)index.push({prefix,topic,scene:prefixes[0]});
  }
}
function describe(text){
  const clean=text.trim().replace(/^(情景设定：|Roleplay scenario: )/,'');
  const known=index.find(x=>clean.startsWith(x.prefix));
  const language=/[ぁ-んァ-ン]/.test(text)?'ja':/[\u3400-\u9fff]/.test(text)?'zh':'en';
  if(known){
    // A topic can recur in another pool (e.g. travel advice vs a technical explanation).
    const scene=/eSIM/i.test(text)?'eSIM':/锂电池|手机电池/.test(text)?'电池':known.scene;
    return {topic:known.topic,scene,language,text};
  }
  // New entries can be used before adding them to the curated catalogue.
  const topic=/情景设定|扮演|你是|roleplay/i.test(text)?'扮演':
    /创作|写一|构思|故事|改写|翻译/.test(text)?'创作':
    /关系|朋友|感情|情绪|父母/.test(text)?'人际':
    /决策|推理|计划|规划|预算|利弊/.test(text)?'决策':
    /原理|解释|什么是|为什么|如何实现/.test(text)?'知识':'日常';
  return {topic,scene:clean.normalize('NFKC').replace(/[\s\p{P}]/gu,'').slice(0,16),language,text};
}
function shuffle(items,random){
  for(let i=items.length-1;i>0;i--){
    const j=random(i+1);
    [items[i],items[j]]=[items[j],items[i]];
  }
  return items;
}
function sample(lines,count,random=randomInt,previous=[]){
  if(!Number.isInteger(count)||count<(previous.length?1:2)||count>lines.length)throw Error('Invalid preset size');
  if(count===lines.length)return shuffle([...lines],random);
  const prior=previous.map(describe),entries=shuffle(lines.map(describe),random);
  const pools=shuffle(Object.keys(weights),random).map(topic=>({
    items:entries.filter(x=>x.topic===topic),target:weights[topic]*(count+prior.length)/100-prior.filter(x=>x.topic===topic).length,taken:0
  }));
  // Largest remaining deficit also redistributes places if a pool is exhausted.
  const slots=[];
  while(slots.length<count){
    const pool=pools.filter(p=>p.taken<p.items.length)
      .sort((a,b)=>(b.target-b.taken)-(a.target-a.taken))[0];
    pool.taken++;
    slots.push(pool);
  }
  const scenes=new Set(prior.map(x=>x.scene)),chosen=[];
  const foreign=entries.filter(x=>x.language!=='zh');
  const places=Math.round(count*foreign.length/entries.length);
  // Stochastic rounding lets even the eight-question trial include Japanese.
  const jaCount=foreign.filter(x=>x.language==='ja').length;
  const japanese=places?Math.floor((places*jaCount+random(foreign.length))/foreign.length):0;
  const languages=[...Array(japanese).fill('ja'),...Array(places-japanese).fill('en')];
  // Reserve multilingual examples within their own topic, then fill from any language.
  const take=(pool,item)=>{
    pool.items.splice(pool.items.indexOf(item),1);
    slots.splice(slots.indexOf(pool),1);
    scenes.add(item.scene);
    chosen.push(item.text);
  };
  for(const lang of shuffle(languages,random)){
    const item=entries.find(x=>x.language===lang&&!scenes.has(x.scene)&&slots.some(p=>p.items.includes(x)));
    if(item)take(slots.find(p=>p.items.includes(item)),item);
  }
  for(const pool of [...slots]){
    const fresh=pool.items.filter(x=>!scenes.has(x.scene));
    const candidates=fresh.length?fresh:pool.items;
    take(pool,candidates.find(x=>x.language==='zh')||candidates[0]);
  }
  // Generation alternates positive-first and negative-first by index.
  return shuffle(chosen,random);
}
module.exports={sample,describe};
