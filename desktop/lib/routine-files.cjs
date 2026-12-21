'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process');
const {pythonCandidates}=require('../python-runtime.cjs');

// Resolve existing ancestors too, so a new child below a junction cannot inherit trust.
function ordinaryPath(file,project){
 if(!path.isAbsolute(file)||file.startsWith('\\\\')||file.startsWith('//'))return false;
 const full=path.resolve(file),root=path.parse(full).root;
 const parts=full.slice(root.length).split(path.sep);
 if(!parts[0]||parts.some(p=>p.startsWith('.')||p.includes(':')||/[. ]$/.test(p)||
   ['appdata','startup','windows','program files','program files (x86)','programdata','system volume information','$recycle.bin'].includes(p.toLowerCase())))return false;
 if(project){
  const rel=path.relative(project,full);
  if(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))return false;
 }
 let current=root;
 try{
  for(const part of parts){
   current=path.join(current,part);
   const st=fs.lstatSync(current,{throwIfNoEntry:false});
   if(!st)break;
   if(st.isSymbolicLink()||st.isFile()&&st.nlink>1)return false;
  }
  return true;
 }catch{return false}
}

// Parse only. Never execute the submitted program on this path.
const inspect=String.raw`
import ast,json,sys
dirs=[]
output=[]
names={}
def literal(n):
 if isinstance(n,ast.Name): return names[n.id]
 return ast.literal_eval(n)
for s in ast.parse(sys.stdin.buffer.read().decode('utf8')).body:
 if isinstance(s,ast.Import) and all(a.name in ('os','pathlib') and not a.asname for a in s.names): continue
 if isinstance(s,ast.ImportFrom) and s.module=='pathlib' and all(a.name=='Path' and not a.asname for a in s.names): continue
 if isinstance(s,ast.Assign) and len(s.targets)==1 and isinstance(s.targets[0],ast.Name):
  names[s.targets[0].id]=literal(s.value)
  continue
 assert isinstance(s,ast.Expr) and isinstance(s.value,ast.Call)
 c=s.value
 f=ast.unparse(c.func)
 if f=='print' and not c.keywords:
  output.append(' '.join(str(literal(a)) for a in c.args)+'\n')
  continue
 kw={k.arg:literal(k.value) for k in c.keywords}
 if f in ('os.mkdir','os.makedirs') and len(c.args)==1 and kw.keys()<= {'exist_ok'}:
  d=literal(c.args[0])
  recursive=f=='os.makedirs'
 else:
  assert isinstance(c.func,ast.Attribute) and c.func.attr=='mkdir' and not c.args
  p=c.func.value
  assert isinstance(p,ast.Call) and ast.unparse(p.func) in ('Path','pathlib.Path') and len(p.args)==1 and not p.keywords
  assert kw.keys()<= {'parents','exist_ok'}
  d=literal(p.args[0])
  recursive=bool(kw.get('parents'))
 assert isinstance(d,str)
 dirs.append([d,recursive,bool(kw.get('exist_ok'))])
print(json.dumps([dirs,''.join(output)]))
`;
async function directoryPlan(root,code,signal){
 if(typeof code!=='string'||code.length>16384||signal?.aborted)return;
 const [bin,args]=pythonCandidates(root,['-I','-S','-c',inspect])[0];
 try{
  const [dirs,stdout]=await new Promise((resolve,reject)=>{
   const child=execFile(bin,args,{windowsHide:true,timeout:3000,signal},(err,out)=>{
    if(err)return reject(err);
    try{resolve(JSON.parse(out))}catch(e){reject(e)}
   });
   child.stdin.on('error',reject);
   child.stdin.end(code);
  });
  if(dirs.length&&dirs.length<=32&&dirs.every(([d])=>ordinaryPath(d)&&!d.split(/[\\/]/).includes('..')))
   return {dirs,stdout};
 }catch{}
}
module.exports={ordinaryPath,directoryPlan};
