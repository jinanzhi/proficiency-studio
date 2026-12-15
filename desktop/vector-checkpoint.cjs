'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const base=rt=>path.join(rt.root,'data','vector-runs');
const validId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
const isDir=p=>fs.lstatSync(p,{throwIfNoEntry:false})?.isDirectory();
function fail(message){throw Object.assign(Error(message),{stageCode:16});}
function atomic(file,data){
  const tmp=file+'.part';
  try{
    fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(tmp,file);
  }catch(e){fail('保存进度失败 / Cannot write checkpoint: '+e.message);}
}
function read(file){
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.size>64*1024*1024)fail('Invalid checkpoint');
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
function location(rt,id){
  if(!validId(id)||!isDir(base(rt)))fail('Invalid run');
  const dir=path.join(base(rt),id);
  if(!isDir(dir))fail('Missing run');
  return dir;
}
function metadata(dir){
  const m=read(path.join(dir,'run.json'));
  if(m.version!==1||!Array.isArray(m.plan?.prompts)||!m.plan.prompts.length||m.plan.prompts.length>512)fail('Invalid checkpoint');
  return m;
}
function signature(rt,model){
  return rt.resolveModelShardPaths(model).map(f=>{
    const st=fs.statSync(f);
    return [path.basename(f),st.size,st.mtimeMs];
  });
}
function open(rt,id){
  const dir=location(rt,id),m=metadata(dir);
  if(!rt.models().some(x=>x.name===m.model)||
    JSON.stringify(signature(rt,m.model))!==JSON.stringify(m.signature))
    fail('原模型缺失或已更换，无法继续 / Original model missing or changed');
  return {...m,id,dir};
}
function create(rt,model,name,plan){
  const id=crypto.randomBytes(16).toString('hex');
  fs.mkdirSync(base(rt),{recursive:true});
  if(!isDir(base(rt)))fail('Invalid checkpoint root');
  const dir=path.join(base(rt),id);
  const m={version:1,name,model,plan,signature:signature(rt,model)};
  fs.mkdirSync(dir);
  atomic(path.join(dir,'run.json'),JSON.stringify(m));
  return {...m,id,dir};
}
function pending(rt){
  if(!isDir(base(rt)))return [];
  const jobs=[];
  for(const id of fs.readdirSync(base(rt)).filter(validId)){
    try{
      const dir=location(rt,id),{name,model,plan}=metadata(dir);
      const files=fs.readdirSync(dir);
      const done=files.filter(f=>/^q-\d+\.json$/.test(f)).length;
      const replay=files.filter(f=>/^s[01]-\d+\.json$/.test(f)).length;
      jobs.push({id,name,model,collect:!!plan.collect,append:!!plan.append,done,total:plan.prompts.length,replay});
    }catch{/* Preserve unreadable user data. */}
  }
  return jobs;
}
const owned=/^(?:run\.json|modes\.json|(?:q|s[01])-\d+\.json|initial\.gguf|initial\.json)(?:\.part)?$/;
function discard(rt,id){
  const dir=location(rt,id);
  metadata(dir);
  const entries=fs.readdirSync(dir,{withFileTypes:true});
  if(entries.some(e=>!e.isFile()||!owned.test(e.name)))fail('Unexpected checkpoint contents');
  for(const e of entries.sort((a,b)=>Number(a.name==='run.json')-Number(b.name==='run.json')))
    fs.unlinkSync(path.join(dir,e.name));
  fs.rmdirSync(dir);
}
function attach(run,io,cwd){
  const file=k=>path.join(run.dir,k+'.json');
  io.load=k=>fs.existsSync(file(k))?read(file(k)):null;
  io.commit=(k,v)=>atomic(file(k),JSON.stringify(v));
  const extract=io.extract;
  io.extract=async(lines,kind,progress)=>{
    if(kind!=='initial')return extract(lines,kind,progress);
    const src=path.join(cwd,'initial.gguf'),dest=path.join(run.dir,'initial.gguf');
    const hash=crypto.createHash('sha256');
    for(const line of lines)hash.update(line+'\n');
    const key=hash.digest('hex');
    const digest=data=>crypto.createHash('sha256').update(data).digest('hex');
    const cached=io.load('initial');
    if(cached?.key===key&&fs.lstatSync(dest,{throwIfNoEntry:false})?.isFile()){
      const bytes=fs.readFileSync(dest);
      if(digest(bytes)===cached.digest){
        fs.writeFileSync(src,bytes,{flag:'wx'});progress(lines.length/2);return;
      }
    }
    await extract(lines,kind,progress);
    const bytes=fs.readFileSync(src);
    atomic(dest,bytes);
    io.commit('initial',{key,digest:digest(bytes)});
  };
}
// Called after the app's single-instance lock and before any forge jobs.
function cleanup(rt){
  const scan=dir=>{
    if(!isDir(dir))return;
    for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      if(!e.isDirectory())continue;
      const child=path.join(dir,e.name);
      try{
        if(!/^\.job-[A-Za-z0-9]{6}$/.test(e.name)){scan(child);continue;}
        const entries=fs.readdirSync(child,{withFileTypes:true});
        if(entries.some(x=>!x.isFile()||!/^(initial|result|final)\.gguf$/.test(x.name)))continue;
        for(const x of entries)fs.unlinkSync(path.join(child,x.name));
        fs.rmdirSync(child);
      }catch{/* Locked files are retried next launch. */}
    }
  };
  try{
    if(isDir(rt.controlVectorsDir))scan(path.join(rt.controlVectorsDir,'workshop'));
    const corpus=path.join(rt.root,'data','vector-corpora');
    if(isDir(corpus))for(const f of fs.readdirSync(corpus,{withFileTypes:true})){
      if(f.isFile()&&/^\.corpus-[0-9a-f]{32}\.part$/.test(f.name))fs.unlinkSync(path.join(corpus,f.name));
    }
    if(!isDir(base(rt)))return;
    for(const id of fs.readdirSync(base(rt)).filter(validId)){
      const dir=path.join(base(rt),id);
      if(!isDir(dir))continue;
      for(const e of fs.readdirSync(dir,{withFileTypes:true}))
        if(e.isFile()&&owned.test(e.name)&&e.name.endsWith('.part'))fs.unlinkSync(path.join(dir,e.name));
      if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);
    }
  }catch{/* Startup must not depend on cleanup. */}
}
module.exports={create,open,pending,attach,cleanup,discard};
