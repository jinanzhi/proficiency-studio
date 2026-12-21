'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID}=require('node:crypto');

// Snapshot one prefix. Attachments retain their shared IDs. Only managed outputs
// referenced by that prefix are copied, never an external project directory.
module.exports=async function fork(store,root,{id,messageId}){
  const session=store.session(id);
  const end=session.messages.findIndex(m=>m.id===messageId);
  if(end<0||session.messages[end].status==='streaming')throw Error('无效分支节点 / Invalid branch point');
  const prefix=session.messages.slice(0,end+1);
  const child=randomUUID();
  const base=path.resolve(root,'data','tool_outputs','sessions');
  const from=path.resolve(base,id),to=path.join(base,child);
  if(path.dirname(from)!==base)throw Error('Invalid session path');
  const source=prefix.map(m=>m.content+'\n'+m.reasoning).join('\n');
  const forms=p=>[p,p.split(path.sep).join('/'),encodeURIComponent(p),p.replaceAll('\\','\\\\')];
  const rebase=text=>forms(from).reduce((s,old,i)=>s.replaceAll(old,forms(to)[i]),text);
  let created=false;
  async function copy(dir){
    for(const entry of await fs.readdir(dir,{withFileTypes:true})){
      const file=path.join(dir,entry.name);
      if(entry.isSymbolicLink())continue;
      if(entry.isDirectory()){await copy(file);continue;}
      if(!entry.isFile()||!forms(file).some(x=>source.includes(x)))continue;
      if(!created){await fs.mkdir(to);created=true;}
      const target=path.join(to,path.relative(from,file));
      await fs.mkdir(path.dirname(target),{recursive:true});
      await fs.copyFile(file,target,fs.constants.COPYFILE_EXCL);
    }
  }
  try{
    const stat=await fs.lstat(from).catch(e=>{if(e.code!=='ENOENT')throw e;});
    if(stat?.isDirectory()&&forms(from).some(x=>source.includes(x)))await copy(from);
    return store.db.transaction(()=>{
      const now=Date.now();
      const title=(store.getPreferences().language==='en'?'Branch · ':'分支 · ')+session.title.slice(0,106);
      store.db.prepare('INSERT INTO session(id,title,project_id,section_id,created,updated,provider_id,model) VALUES(?,?,?,?,?,?,?,?)')
        .run(child,title,session.project_id,session.section_id,now,now,session.provider_id,session.model);
      store.db.prepare('INSERT INTO session_branch(child,parent,origin) VALUES(?,?,?)').run(child,id,messageId);
      const insert=store.db.prepare('INSERT INTO message(id,session_id,role,content,reasoning,status,created,model,attachments,web_images) VALUES(?,?,?,?,?,?,?,?,?,?)');
      for(const m of prefix)insert.run(randomUUID(),child,m.role,rebase(m.content),rebase(m.reasoning),m.status,m.created,m.model,JSON.stringify(m.attachments.map(a=>a.id)),m.web_images||'[]');
      return child;
    })();
  }catch(e){
    if(created&&path.dirname(to)===base)await fs.rm(to,{recursive:true,force:true});
    throw e;
  }
};
