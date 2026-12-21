'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const supported=new Map();
async function prepare(bin,argv,execFile){
 if(argv.includes('--slot-save-path')||argv[argv.indexOf('--host')+1]!=='127.0.0.1'||argv[argv.indexOf('--parallel')+1]!=='1')return;
 try{
  const key=bin+':'+fs.statSync(bin).mtimeMs;
  if(!supported.has(key)){
   const ok=await new Promise(resolve=>execFile(bin,['--help'],{windowsHide:true,timeout:6000},(err,out,stderr)=>resolve(!err&&(out+stderr).includes('--slot-save-path'))));
   supported.set(key,ok);
  }
  if(!supported.get(key))return;
  const versions=argv.filter(v=>typeof v==='string'&&path.isAbsolute(v)&&fs.existsSync(v)).map(v=>{
   const st=fs.statSync(v);return [st.size,st.mtimeMs,st.ctimeMs];
  });
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'proficiency-slot-'));
  const launch=JSON.stringify([key,argv,versions]);
  argv.push('--slot-save-path',dir);
  return {dir,launch};
 }catch{return null}
}
function discard(ticket){
 if(!ticket)return;
 try{fs.unlinkSync(path.join(ticket.dir,ticket.filename))}catch{}
 if(!ticket.active)try{fs.rmdirSync(ticket.dir)}catch{}
}
function valid(r,b){
 return b?.slot&&b.child===r.child&&b.child?.pid&&!b.child.killed&&!r.sleeping&&
  b.settings.lora===r.config.lora&&b.settings.loraScale===r.config.loraScale;
}
async function post(b,endpoint,body,signal){
 const timeout=AbortSignal.timeout(15000);
 const res=await fetch('http://127.0.0.1:'+b.port+endpoint,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:signal?AbortSignal.any([signal,timeout]):timeout});
 if(!res.ok)throw Error('KV HTTP '+res.status);
 return res.json();
}
async function save(r,signal){
 const b=r?.loadedBase;
 if(!valid(r,b)||signal?.aborted)return;
 const ticket={...b.slot,filename:randomUUID()+'.bin',stamp:b.stamp};
 try{
  const disk=fs.statfsSync(ticket.dir);
  if(disk.bavail*disk.bsize<3*1024**3)return;
  const result=await post(b,'/slots/0?action=save',{filename:ticket.filename},signal);
  const stat=fs.statSync(path.join(ticket.dir,ticket.filename));
  if(!valid(r,b)||!(result.n_saved>0)||stat.size!==result.n_written)throw Error('KV incomplete');
  return {...ticket,count:result.n_saved,size:stat.size,time:stat.mtimeMs};
 }catch{discard({...ticket,active:true})}
}
async function restore(r,ticket,signal){
 if(!ticket)return false;
 const b=r.loadedBase;
 try{
  if(!valid(r,b)||ticket.launch!==b.slot.launch||ticket.stamp!==b.stamp||signal?.aborted)return false;
  const source=path.join(ticket.dir,ticket.filename),st=fs.lstatSync(source);
  if(!st.isFile()||st.size!==ticket.size||st.mtimeMs!==ticket.time)return false;
  fs.renameSync(source,path.join(b.slot.dir,ticket.filename));
  try{fs.rmdirSync(ticket.dir)}catch{}
  ticket.dir=b.slot.dir;ticket.active=true;
  // Saved slots omit adapter metadata. Initialize the same adapters before import.
  await post(b,'/v1/chat/completions',{model:'local-qwen3',messages:[{role:'user',content:'.'}],max_tokens:1,stream:false,cache_prompt:true},signal);
  if(!valid(r,b))return false;
  const result=await post(b,'/slots/0?action=restore',{filename:ticket.filename},signal);
  if(result.n_restored!==ticket.count)return false;
  b.restored=ticket.count;
  return true;
 }catch{return false}finally{discard(ticket)}
}
module.exports={prepare,save,restore,discard};
