'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

module.exports=async function importGguf(file,dir,english=false){
  const target=path.join(dir,path.basename(file));
  if(path.relative(file,target)==='')return;
  const handle=await fs.promises.open(file,'r');
  try{
    const magic=Buffer.alloc(4);
    await handle.read(magic,0,4,0);
    if(magic.toString()!=='GGUF')throw Error(english?'Invalid GGUF file':'文件不是有效的 GGUF 文件');
  }finally{await handle.close();}
  await fs.promises.mkdir(dir,{recursive:true});
  const exists=()=>new Error((english?'File already exists: ':'同名文件已存在：')+path.basename(file));
  if(fs.existsSync(target))throw exists();
  const part=target+'.'+randomUUID()+'.part';
  try{
    await fs.promises.copyFile(file,part,fs.constants.COPYFILE_EXCL);
    try{await fs.promises.link(part,target);}
    catch(e){
      if(e.code==='EEXIST')throw exists();
      if(!['ENOTSUP','EPERM','ENOSYS'].includes(e.code))throw e;
      await fs.promises.copyFile(part,target,fs.constants.COPYFILE_EXCL);
    }
  }finally{await fs.promises.rm(part,{force:true});}
};
