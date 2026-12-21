const fs=require('node:fs');
const path=require('node:path');

const pythonModuleDir=__dirname.replace(/app\.asar(?=[\\/]|$)/,'app.asar.unpacked');

function pythonCandidates(root,args){
  const installed=path.join(root||path.resolve(__dirname,'..'),'apps','python','tools','python.exe');
  const bundled=process.env.PROFICIENCY_PYTHON||(fs.existsSync(installed)?installed:null);
  const candidates=bundled?[[bundled,args]]:[];
  if(process.platform!=='win32')return [...candidates,['python3',args],['python',args]];
  candidates.push(['py',['-3',...args]],['python',args]);
  for(const base of [path.join(process.env.LOCALAPPDATA||'','Programs','Python'),'C:\\',process.env.USERPROFILE]){
    if(!base||!fs.existsSync(base))continue;
    try{
      for(const dir of fs.readdirSync(base)){
        if(!/^(Python3\d+|anaconda3|miniconda3)$/i.test(dir))continue;
        const exe=path.join(base,dir,'python.exe');
        if(fs.existsSync(exe))candidates.push([exe,args]);
      }
    }catch{}
  }
  return candidates;
}

module.exports={pythonCandidates,pythonModuleDir};
