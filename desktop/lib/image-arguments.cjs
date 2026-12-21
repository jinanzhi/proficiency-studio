// Keep SD weighting groups and embedded LoRA declarations indivisible.
function boundaries(text){
  const stack=[],tags=[];
  let start=0,escaped=false;
  const pairs={'(':')','[':']','{':'}','<':'>'};
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(escaped){escaped=false;continue;}
    if(c==='\\'){escaped=true;continue;}
    if(pairs[c]){stack.push(pairs[c]);continue;}
    if(c===stack.at(-1)){stack.pop();continue;}
    if(stack.length||!',，;；\n。'.includes(c))continue;
    const label=text.slice(start,i).trim().toLowerCase().replace(/[_\s]+/g,' ');
    if(label)tags.push({label,end:i});
    start=i+1;
  }
  return {tags,open:stack.length>0||escaped,start};
}

function safePrefix(text,limited=true){
  const {tags,open}=boundaries(text);
  const end=tags.at(-1)?.end;
  if(end!==undefined&&(open||limited&&end>=text.length*.7))return text.slice(0,end).trimEnd();
  if(open)return '';
  return text.replace(/[\uD800-\uDBFF]$/,'').trimEnd();
}

function loopPrefix(text){
  const {tags,start,open}=boundaries(text);
  // Unpunctuated prose needs four identical phrases spanning at least 48 characters.
  const tail=text.slice(start).trimStart();
  if(!open&&tail.length>=48&&!/[()<>\[\]{}\\]/.test(tail)){
    for(let size=3;size<=Math.min(120,tail.length/4);size++){
      const cycles=Math.max(4,Math.ceil(48/size));
      const at=tail.length-size*cycles;
      if(at<0||at>0&&/[a-z0-9]/i.test(tail[at-1])&&/[a-z0-9]/i.test(tail[at]))continue;
      const phrase=tail.slice(-size);
      if(phrase.trim()&&tail.endsWith(phrase.repeat(cycles))){
        const keep=text.slice(0,text.length-size*(cycles-1)).trimEnd();
        if(keep)return keep;
      }
    }
  }
  const n=tags.length;
  if(n<5||text.length-start>48)return;
  // One label needs five consecutive occurrences, a pair four cycles,
  // a longer sequence three. Ignore occasional emphasis and shared words.
  for(let period=1;period*3<=n;period++){
    const cycles=period===1?5:period===2?4:3;
    const first=n-period*cycles;
    if(first<0)continue;
    let i=n-1;
    while(i>=first+period&&tags[i].label===tags[i-period].label)i--;
    if(i>=first+period)continue;
    const next=text.slice(start).trim().toLowerCase().replace(/[_\s]+/g,' ');
    if(next&&!tags[first].label.startsWith(next))continue;
    let keep=first+period;
    while(keep>period&&tags[keep-1].label===tags[keep-1-period].label)keep--;
    return text.slice(0,tags[keep-1].end).trimEnd();
  }
}

function openPrompt(prefix){
  // Verify the damaged value is a top-level prompt string, not a path or LoRA.
  for(let n=0;n<=5;n++){
    if(n&&!/^\\(?:u[\da-f]{0,3})?$/i.test(prefix.slice(-n)))continue;
    const part=n?prefix.slice(0,-n):prefix;
    try{
      const obj=JSON.parse(part+'"}');
      const probe=JSON.parse(part+'x"}');
      for(const key of ['prompt','negative_prompt']){
        if(typeof obj[key]==='string'&&probe[key]===obj[key]+'x')return {obj,key};
      }
    }catch{}
  }
}

function enumerationPrefix(text){
  if(text.length<700)return;
  const {tags}=boundaries(text);
  if(tags.length<56)return;
  const single=t=>/^[a-z]{1,13}$/.test(t.label);
  const count=list=>list.filter(single).length;
  // A shift from descriptive phrases into a sustained stream of isolated nouns.
  const initial=count(tags.slice(0,24));
  const abrupt=initial<=8&&count(tags.slice(-16))>=12&&count(tags.slice(-24))>=14;
  if(!abrupt&&(tags.length<64||initial>10||count(tags.slice(-24))<18))return;
  return text.slice(0,tags.at(-13).end).trimEnd();
}

// Before a positive prompt exists, a repeated long block warrants a fresh call.
function stalledNegative(text){
  if(text.length<360)return false;
  const {tags}=boundaries(text);
  // Negative-first generation sometimes switches to positive quality tags without closing.
  const recent=tags.slice(-16).map(t=>t.label);
  const quality=['masterpiece','best quality','highres','8k','ultra high resolution','highly detailed','extremely detailed'];
  if(tags.length>=36&&recent.includes('best quality')&&recent.filter(x=>x==='masterpiece').length>=2&&
      quality.filter(x=>recent.includes(x)).length>=5)return true;
  if(text.length<700)return false;
  const tail=tags.slice(-7).map(t=>t.label);
  if(new Set(tail).size<6||tail.join('').length<45)return false;
  for(let start=Math.max(0,tags.length-32);start<=tags.length-14;start++){
    if(tail.every((label,j)=>tags[start+j].label===label))return true;
  }
  return false;
}

function repeatedImageArgs(raw){
  const field=openPrompt(raw);
  if(!field)return;
  const {obj,key}=field;
  if(key==='negative_prompt'&&!obj.prompt&&stalledNegative(obj[key]))return null;
  const reduced=loopPrefix(obj[key])||(key==='prompt'&&enumerationPrefix(obj[key]));
  if(!reduced)return;
  obj[key]=reduced;
  if(typeof obj.prompt!=='string'||!obj.prompt.trim())return key==='negative_prompt'?null:undefined;
  return JSON.stringify(obj);
}

module.exports={safePrefix,openPrompt,repeatedImageArgs};
