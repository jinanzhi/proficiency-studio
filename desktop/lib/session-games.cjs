'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {spawn}=require('node:child_process');
async function games(root,id){
 if(typeof id!=='string'||!id||path.basename(id)!==id||id==='.'||id==='..'||id.includes(':'))return [];
 const base=path.join(await fs.realpath(root),'data','tool_outputs','sessions',id);
 const queue=[base],found=[];
 while(queue.length){
  const dir=queue.pop();
  if(await fs.realpath(dir).catch(()=>null)!==dir)continue;
  const items=await fs.readdir(dir,{withFileTypes:true}).catch(()=>[]);
  const manifest=items.find(x=>x.isFile()&&x.name==='project.godot');
  if(manifest){
   const file=path.join(dir,manifest.name);
   const stat=await fs.stat(file).catch(()=>null);
   if(!stat||stat.size>2097152)continue;
   const text=await fs.readFile(file,'utf8').catch(()=>'');
   if(!/^run\/main_scene\s*=\s*"[^"]+"/m.test(text))continue;
   const name=text.match(/^config\/name\s*=\s*"([^"]+)"/m)?.[1]||path.basename(dir);
   found.push({name,file,created:stat.birthtimeMs});
  }else for(const item of items)if(item.isDirectory()&&!item.name.startsWith('.')&&!['node_modules','_scripts'].includes(item.name))queue.push(path.join(dir,item.name));
 }
 return found;
}
async function launch(root,{id,file}){
 if(!(await games(root,id)).some(g=>g.file===file))throw Error('游戏工程已移除或不可用');
 const cwd=path.dirname(file);
 const child=spawn(path.join(root,'apps','tools','godot.exe'),['--path',cwd],{cwd,windowsHide:true,stdio:'ignore',detached:true});
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(resolve,900);
  child.once('error',err=>{clearTimeout(timer);reject(err)});
  child.once('exit',()=>{clearTimeout(timer);reject(Error('游戏启动后立即退出，请检查工程'))});
 });
 child.unref();
 return true;
}
module.exports={games,launch};
