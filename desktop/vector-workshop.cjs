'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const checkpoints=require('./vector-checkpoint.cjs');
const {inspect}=require('./arc-profile.cjs');
const {TextDecoder}=require('node:util');

// Only remove known terminal quantization and sharding tags. Preserve tune names,
// revisions, merge names, QAT and unrecognized suffixes.
const quantSuffix=/[._ -]+(?:(?:UD|i1|imat|imatrix)[._ -]+)*(?:(?:I?Q[1-8]|TQ[12])(?:[_-](?:[01]|K|KS|KL|S|M|L|XS|XXS|XL|XXL|NL|BN|B|R4|4_4|4_8|8_8))*|BF16|FP?(?:16|32)|MXFP4|APEX-I-(?:Mini|Small|Medium|Large))(?:[._-](?:hb16|imatrix|imat|i1))?$/i;
function safeFolder(value){
  let s=value.normalize('NFC').replace(/[<>:"/\\|?*,\x00-\x1f]/g,'-').trim().replace(/^[.\s-]+|[.\s-]+$/g,'');
  if(!s||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s))s='Model-'+(s||'Base');
  return s;
}
function libraryParts(model,meta){
  const raw=model.replace(/(?:-\d{1,5}-of-\d{1,5})?\.gguf$/i,'');
  const stem=raw.replace(quantSuffix,'')||raw;
  const arch=meta['general.architecture'];
  const family=stem.match(/(?:^|[-_. ])((?:qwen|gemma)[-_. ]?\d+(?:\.\d+)?|inkling[-_ ]?2[-_ ]?mini|raon[-_ ]?1[-_ ]?mini)(?=$|[-_. ])/i);
  const size=stem.match(/(?:^|[-_ ])(\d+(?:\.\d+)?B(?:[-_ ]A\d+(?:\.\d+)?B)?)(?=$|[-_. ])/i);
  const base=family?.[1]||({gemma4:'Gemma4',qwen4exp:'Qwen4',qwen35moe:'Qwen3.5'}[arch]);
  if(!base)return [safeFolder(arch),safeFolder(stem)];
  const canonical=base.replace(/^(qwen|gemma)[-_. ]?/i,(_,f)=>f[0].toUpperCase()+f.slice(1).toLowerCase());
  const group=[canonical,size?.[1].toUpperCase().replace(/[_ ]/g,'-')].filter(Boolean).join('-');
  let variant=stem;
  for(const part of [family?.[1],size?.[1]])if(part)variant=variant.replace(part,'-');
  variant=variant.replace(/[-_ ]+/g,'-').replace(/^[-.]+|[-.]+$/g,'');
  // QUASAR is the original storage location, independent of author or quantizer.
  if(group==='Qwen4-35B-A3B'&&variant.toUpperCase()==='QUASAR'&&arch&&arch!=='qwen4exp')return [group,safeFolder('Isolated-'+arch+'-'+stem)];
  if(arch==='qwen4exp'){
    const width=meta[arch+'.embedding_length'];
    const layers=meta[arch+'.block_count']-(meta[arch+'.nextn_predict_layers']||0);
    const experts=meta[arch+'.expert_count'],used=meta[arch+'.expert_used_count'];
    const explicit=group==='Qwen4-35B-A3B';
    const compatible=width===2048&&layers===40&&
      (experts===256||(explicit&&experts==null))&&(used===8||(explicit&&used==null));
    if(compatible&&(explicit||group==='Qwen4'||group==='Qwen4-35B'))
      return ['Qwen4-35B-A3B','QUASAR'];
    if(explicit&&variant.toUpperCase()==='QUASAR')
      return [group,safeFolder('Isolated-'+stem+'-'+width+'-'+layers+'-'+experts+'-'+used)];
  }
  return [safeFolder(group),safeFolder(variant||meta['general.finetune']||'Base')];
}
function directory(rt,parts){
  let dir=rt.controlVectorsDir;
  for(const part of ['workshop',...parts]){
    dir=path.join(dir,part);
    const st=fs.lstatSync(dir,{throwIfNoEntry:false});
    if(st&&(!st.isDirectory()||st.isSymbolicLink()))throw Error('向量库目录无效 / Invalid vector directory');
  }
  return dir;
}
function migrate(rt,p,model){
  const hash=crypto.createHash('sha256').update(model).digest('hex').slice(0,20);
  const old=directory(rt,[hash]);
  if(!fs.existsSync(old))return;
  const changes=new Map(),verified=[];
  for(const file of fs.readdirSync(old).filter(n=>n.endsWith('.gguf'))){
    const source=path.join(old,file),original=label(file.slice(0,-5));
    checkVector(p,source);
    const bytes=fs.readFileSync(source);
    let name=original;
    for(let i=2;;i++){
      const dest=path.join(p.dir,name+'.gguf');
      if(!fs.existsSync(dest))publish(p,name,source);
      if(fs.lstatSync(dest).isFile()&&fs.statSync(dest).size===bytes.length&&fs.readFileSync(dest).equals(bytes))break;
      const suffix=' - '+i;
      name=original.slice(0,64-suffix.length).replace(/[\uD800-\uDBFF]$/,"").trimEnd()+suffix;
    }
    if(name!==original)changes.set(original,name);
    verified.push(source);
  }
  const saved=rt.config.styleVectors?.[model];
  if(saved&&changes.size){
    const items=saved.map(row=>({...row,name:changes.get(row.name)||row.name}));
    rt.persistConfig({...rt.config,styleVectors:{...rt.config.styleVectors,[model]:items}});
  }
  // Original files are retired only after byte verification and preference remapping.
  for(const source of verified)fs.unlinkSync(source);
  if(!fs.readdirSync(old).length)fs.rmdirSync(old);
}
// Inventory refreshes are also triggered by completed imports/downloads.
// Discovery never changes a model's saved preferences or activates a new vector.
function discover(rt,models){
  const names=[];
  for(const {name} of models){
    try{
      const paths=rt.resolveModelShardPaths(name);
      const count=require('./model-profile.cjs').shard(name)?.total??1;
      if(!paths.length||paths.length!==count)continue;
      const parts=paths.map(inspect),meta=parts[0]?.meta,arch=meta?.['general.architecture'];
      if(!arch||['controlvector','clip','adapter'].includes(arch)||
        (meta['general.type']&&meta['general.type']!=='model')||
        !(meta[arch+'.embedding_length']>0)||!(meta[arch+'.block_count']-(meta[arch+'.nextn_predict_layers']||0)>1))continue;
      if(parts.some((part,i)=>!part||(part.meta['split.count']??count)!==count||(part.meta['split.no']??i)!==i))continue;
      const dir=directory(rt,libraryParts(name,meta));
      if(!fs.existsSync(dir))fs.mkdirSync(dir,{recursive:true});
      names.push(name);
    }catch{ /* A file may have been removed while scanning. Retry on the next inventory. */ }
  }
  return names;
}
function profile(rt,model){
  const models=rt.models();
  if(!models.some(m=>m.name===model))throw Error('找不到本地模型 / Model unavailable');
  const source=path.join(rt.root,'models',model),meta=inspect(source)?.meta;
  const arch=meta?.['general.architecture'],width=meta?.[arch+'.embedding_length'];
  const layers=meta?.[arch+'.block_count']-(meta?.[arch+'.nextn_predict_layers']||0);
  if(!arch||!width||!(layers>1))throw Error('无法识别模型结构 / Unsupported model metadata');
  const parts=libraryParts(model,meta),dir=directory(rt,parts);
  const p={model,source,arch,width,layers,dir,parts};
  const root=directory(rt,[]);
  if(fs.existsSync(root)&&fs.readdirSync(root).some(f=>/^[a-f0-9]{20}$/.test(f))){
    for(const {name} of models){
      const other=inspect(path.join(rt.root,'models',name))?.meta;
      if(other?.['general.architecture']===arch&&directory(rt,libraryParts(name,other))===dir)migrate(rt,p,name);
    }
  }
  return p;
}
function label(name){
  if(typeof name!=='string'||!name.trim()||name.length>96||!name.isWellFormed())
    throw Error('名称不能为空，最长 96 个字符 / Enter a name up to 96 characters');
  if(/[<>:"/\\|?*\x00-\x1f]/u.test(name)||name!==name.trim()||name.endsWith('.'))
    throw Error('名称不能含 Windows 文件名禁用字符（< > : " / \\ | ? *）、首尾空格或末尾英文句点 / Invalid filename');
  if(/^(?:con|prn|aux|nul|conin\$|conout\$|com[\d¹²³]|lpt[\d¹²³]) *(?:\.|$)/i.test(name))
    throw Error('名称属于 Windows 系统保留名，请换一个 / Reserved filename');
  return name;
}
function checkVector(p,file,range,measureNorm=false){
  let squared=0;
  const st=fs.lstatSync(file);
  if(!st.isFile()||st.size>64*1024*1024)throw Error('无效向量文件 / Invalid vector file');
  const info=inspect(file);
  if(info?.meta['general.architecture']!=='controlvector'||info.meta['controlvector.model_hint']!==p.arch||!info.directions.length)
    throw Error('架构不匹配 / Vector architecture mismatch');
  const seen=new Set(),fd=fs.openSync(file,'r');
  try{
    for(const {key,dims,type,offset} of info.directions){
      const index=Number(/^direction\.([1-9]\d*)$/.exec(key)?.[1]);
      if(!(index>0&&index<p.layers)||seen.has(index)||dims.length!==1||dims[0]!==p.width||type!==0||
          offset%4||info.dataStart+offset+p.width*4>st.size)throw Error('向量层号、维度或类型异常 / Invalid vector layout');
      seen.add(index);
      const data=Buffer.alloc(p.width*4);
      if(fs.readSync(fd,data,0,data.length,info.dataStart+offset)!==data.length||
          !new Float32Array(data.buffer,data.byteOffset,p.width).every(Number.isFinite))
        throw Error('向量数据损坏 / Invalid vector data');
      if(measureNorm)for(const v of new Float32Array(data.buffer,data.byteOffset,p.width))squared+=v*v;
      if(range&&new Float32Array(data.buffer,data.byteOffset,p.width).some(v=>v!==0))range.push(index);
    }
  }finally{fs.closeSync(fd);}
  return measureNorm?Math.sqrt(squared):seen.size;
}
// Project independently in each layer. Never amplify a nearly cancelled residual.
// Two passes of modified Gram-Schmidt keep overlapping reference directions orthogonal.
function rejectStyle(p,base,axis,risk){
  checkVector(p,base);
  const refs=(Array.isArray(axis)?axis:[axis]).map(file=>{
    checkVector(p,file);
    const info=inspect(file),bytes=fs.readFileSync(file);
    return new Map(info.directions.map(d=>[d.key,new Float32Array(bytes.buffer,bytes.byteOffset+info.dataStart+d.offset,p.width)]));
  });
  const x=inspect(base),out=fs.readFileSync(base);
  let energy=0,originalEnergy=0;
  for(const d of x.directions){
    const v=new Float32Array(out.buffer,out.byteOffset+x.dataStart+d.offset,p.width);
    const basis=[];
    let hard=0;
    const norm2=w=>w.reduce((s,t)=>s+t*t,0);
    function remove(w){
      for(let pass=0;pass<2;pass++)for(const q of basis){
        let dot=0;
        for(let i=0;i<w.length;i++)dot+=q[i]*w[i];
        for(let i=0;i<w.length;i++)w[i]-=dot*q[i];
      }
    }
    for(const ref of refs){
      if(risk&&ref===refs[refs.length-risk.count])hard=basis.length;
      if(!ref.has(d.key))throw Error('解耦方向缺少对应层 / Missing projection layer');
      const w=Float64Array.from(ref.get(d.key)),raw=norm2(w);
      if(raw<1e-12)throw Error('无效的解耦方向 / Empty direction');
      remove(w);
      const n=norm2(w);
      if(n<=raw*1e-12)continue;
      const scale=1/Math.sqrt(n);
      for(let i=0;i<w.length;i++)w[i]*=scale;
      basis.push(w);
    }
    originalEnergy+=norm2(v);
    const residual=Float64Array.from(v);
    remove(residual);
    if(risk){
      // The user axes stay orthogonal. Only soften the remaining guard subspace.
      const component=new Float64Array(v.length);
      for(const q of basis.slice(hard)){
        const dot=q.reduce((s,x,i)=>s+x*v[i],0);
        for(let i=0;i<v.length;i++)component[i]+=dot*q[i];
      }
      const overlap=Math.min(1,Math.sqrt(norm2(component)/Math.max(norm2(v),1e-15))*3);
      risk.set(d.key,overlap);
      for(let i=0;i<v.length;i++)residual[i]+=component[i]*.35*(1-overlap);
    }
    v.set(residual);energy+=norm2(v);
  }
  if(energy<1e-8)throw Error('参照方向覆盖了整个目标向量 / Collinear directions');
  const scale=Math.sqrt(originalEnergy/energy);
  for(const d of x.directions){
    const v=new Float32Array(out.buffer,out.byteOffset+x.dataStart+d.offset,p.width);
    for(let i=0;i<v.length;i++)v[i]*=scale;
  }
  return out;
}
function publish(p,name,file){
  const target=path.join(p.dir,label(name)+'.gguf');
  fs.mkdirSync(p.dir,{recursive:true});
  checkVector(p,file);
  fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);
  return target;
}

function singleState(rt,model){
  const c=rt.config,current=model===c.model;
  const file=current?c.controlVector:c.controlVectors?.[model];
  const enabled=current?c.controlVectorEnabled:c.controlVectorEnabledModels?.[model];
  const scale=current?c.controlVectorScale:c.controlVectorScales?.[model];
  const mode=current?c.controlVectorMode:c.controlVectorModes?.[model];
  const {isControlVectorCompatible}=require('./runtime.cjs');
  return {file:file||'',blend:!!c.blendVectors?.[model],enabled:!!enabled,scale:scale??1,mode:mode||'add',
    files:rt.controlVectors().map(({name})=>({name,labels:c.vectorLabels?.[JSON.stringify(['shared',name])],compatible:rt.vectorFits?.(model,name)??isControlVectorCompatible(model,name)}))};
}
function singleConfig(rt,{model,file,enabled,scale,mode}){
  if(!rt.models().some(m=>m.name===model))throw Error('找不到模型 / Missing model');
  const state=singleState(rt,model);
  if(typeof file!=='string'||(file&&!state.files.some(f=>f.name===file&&f.compatible))||
     typeof enabled!=='boolean'||(enabled&&!file))throw Error('向量不可用或不匹配 / Incompatible vector');
  if(!['add','project'].includes(mode)||!Number.isFinite(scale)||Math.abs(scale)>2||
    (mode==='project'&&(scale<0||scale>1)))throw Error('向量模式或强度无效 / Invalid vector settings');
  scale=Math.round(scale*100)/100;
  enabled=enabled&&scale!==0;
  const c=rt.config,next={...c,
    controlVectors:{...c.controlVectors,[model]:file},
    controlVectorModes:{...c.controlVectorModes,[model]:mode},
    controlVectorScales:{...c.controlVectorScales,[model]:scale},
    controlVectorEnabledModels:{...c.controlVectorEnabledModels,[model]:enabled},
    nhtConfirmed:{...c.nhtConfirmed,[model]:enabled&&/qwen4-35b-a3b-cvec-nht\.gguf$/i.test(file)}};
  if(model===c.model)Object.assign(next,{controlVector:file,controlVectorMode:mode,controlVectorScale:scale,controlVectorEnabled:enabled});
  return next;
}
function saveSingle(rt,settings){rt.persistConfig(singleConfig(rt,settings));}
function endpoints(values){
  if(values===undefined)return;
  if(!Array.isArray(values)||values.length!==2||values.some(v=>typeof v!=='string'||v.length>16||/[\x00-\x1f]/.test(v)))throw Error('滑块标签每端最多 16 个字符，不能包含控制字符');
  const pair=values.map(v=>v.trim());
  if(!pair.some(Boolean))return;
  if(!pair.every(Boolean)||pair[0]===pair[1])throw Error('请填写两个不同的短标签');
  return pair;
}
function rename(rt,{model,name,shared,labels}){
  const p=profile(rt,model),pair=endpoints(labels);
  if(!pair)throw Error('请填写两个不同的短标签');
  if(shared){
    if(!singleState(rt,model).files.some(x=>x.name===name&&x.compatible))throw Error('Invalid shared vector');
  }else checkVector(p,path.join(p.dir,label(name)+'.gguf'));
  const key=JSON.stringify([shared?'shared':p.parts,name]);
  rt.persistConfig({...rt.config,vectorLabels:{...rt.config.vectorLabels,[key]:pair}});
}
function styleFile(rt,model,name){
  if(fs.lstatSync(rt.controlVectorsDir).isSymbolicLink())throw Error('Invalid vector directory');
  const p=profile(rt,model),filename=label(name)+'.gguf';
  if(!fs.readdirSync(p.dir).includes(filename))
    throw Error('找不到向量 / Vector unavailable');
  const file=path.join(p.dir,filename);
  checkVector(p,file);
  return {p,file};
}
function updatedStyles(rt,p,name,newName){
  const styleVectors={...rt.config.styleVectors},vectorLabels={...rt.config.vectorLabels};
  // Only installed variants whose model metadata resolves to this library share the file.
  for(const {name:variant} of rt.models()){
    const rows=styleVectors[variant];
    if(!rows?.some(x=>x.name===name))continue;
    const meta=inspect(path.join(rt.root,'models',variant))?.meta;
    if(!meta||directory(rt,libraryParts(variant,meta))!==p.dir)continue;
    styleVectors[variant]=newName?normalize(rows.map(x=>x.name===name?{...x,name:newName}:x)):rows.filter(x=>x.name!==name);
  }
  const key=JSON.stringify([p.parts,name]);
  if(newName){
    const nextKey=JSON.stringify([p.parts,newName]);
    if(vectorLabels[key])vectorLabels[nextKey]=vectorLabels[key];
    else delete vectorLabels[nextKey];
  }
  delete vectorLabels[key];
  return {...rt.config,styleVectors,vectorLabels};
}
function renameStyle(rt,{model,name,newName}){
  const {p,file}=styleFile(rt,model,name);
  if(/\.gguf$/i.test(newName))throw Error('请省略 .gguf 扩展名 / Omit .gguf');
  const filename=label(newName)+'.gguf',target=path.join(p.dir,filename);
  if(file===target)return;
  const fold=s=>s.normalize('NFC').toLowerCase();
  if(fs.readdirSync(p.dir).some(f=>f!==path.basename(file)&&fold(f)===fold(filename)))
    throw Error('向量名称已存在 / Vector name already exists');
  const next=updatedStyles(rt,p,name,newName);
  fs.renameSync(file,target);
  try{rt.persistConfig(next);}
  catch(error){fs.renameSync(target,file);throw error;}
  const loaded=rt.loadedBase;
  if(loaded?.vectorFiles)loaded.vectorFiles=loaded.vectorFiles.map(x=>x===file?target:x);
}
async function deleteStyle(rt,{model,name},confirm,trash){
  const {p,file}=styleFile(rt,model,name);
  const loaded=!!rt.child&&rt.loadedBase?.child===rt.child&&rt.loadedBase.vectorFiles?.includes(file);
  if(!confirm(p.parts.join(' / '),loaded))return false;
  const before=rt.config;
  rt.persistConfig(updatedStyles(rt,p,name));
  try{await trash(file);}
  catch(error){
    rt.persistConfig({...rt.config,styleVectors:before.styleVectors,vectorLabels:before.vectorLabels});
    throw error;
  }
  return {loaded:!!loaded};
}
function list(rt,model){
  const p=profile(rt,model);
  const files=fs.existsSync(p.dir)?fs.readdirSync(p.dir).filter(f=>f.endsWith('.gguf')):[];
  const rows=files.map(file=>{
    const name=file.slice(0,-5);
    const saved=rt.config.styleVectors?.[model]?.find(x=>x.name===name);
    let layers=0;const range=[];
    try{label(name);layers=checkVector(p,path.join(p.dir,file),range);}catch{}
    const span=range.length?[Math.min(...range),Math.max(...range)]:null;
    return {name,span,full:range.length===p.layers-1,labels:rt.config.vectorLabels?.[JSON.stringify([p.parts,name])],layers,enabled:!!layers&&!!saved?.enabled,scale:saved?.scale??0.5};
  });
  return {rows,single:singleState(rt,model),library:p.parts.join(' / ')==='Qwen4-35B-A3B / QUASAR'?'Qwen4-35B-A3B / 共享':p.parts.join(' / '),arch:p.arch,width:p.width,layers:p.layers,legacy:model===rt.config.model?
    !!rt.config.controlVectorEnabled:!!rt.config.controlVectorEnabledModels?.[model]};
}
function normalize(rows){
  if(!Array.isArray(rows))throw Error('Invalid vector list');
  const names=new Set();
  return rows.map(({name,scale,enabled})=>{
    const key=label(name).toLowerCase();
    if(names.has(key)||typeof enabled!=='boolean'||!Number.isFinite(scale)||Math.abs(scale)>2)
      throw Error('向量重复或强度超出范围 / Duplicate vector or invalid scale');
    names.add(key);
    return {name,scale:Math.round(scale*100)/100,enabled};
  });
}
function active(rows){return rows.filter(x=>x.enabled&&x.scale!==0);}
function save(rt,{model,rows,single}){
  const p=profile(rt,model),items=normalize(rows),cfg=rt.config;
  for(const x of items)checkVector(p,path.join(p.dir,x.name+'.gguf'));
  const next={...(single?singleConfig(rt,{...single,model}):cfg),styleVectors:{...cfg.styleVectors,[model]:items}};
  if(single){
    for(const row of items)row.enabled=row.scale!==0;
    next.blendVectors={...cfg.blendVectors,[model]:single.blend===true||single.mode==='project'};
    if(!next.blendVectors[model]&&next.controlVectorEnabledModels[model]&&active(items).length)throw Error('请先归零互斥的向量 / Reset conflicting sliders first');
  }
  if(!single&&active(items).length&&!cfg.blendVectors?.[model]&&
     (model===cfg.model?cfg.controlVectorMode:cfg.controlVectorModes?.[model])!=='project'){
    if(model===cfg.model)next.controlVectorEnabled=false;
    next.controlVectorEnabledModels={...cfg.controlVectorEnabledModels,[model]:false};
  }
  if(!single&&(model===cfg.model?cfg.controlVectorMode:cfg.controlVectorModes?.[model])==='project')
    next.blendVectors={...cfg.blendVectors,[model]:true};
  rt.persistConfig(next);
}
function mixArgs(rt,model){
  if(!rt.config.styleVectors?.[model]?.length||(rt.config.controlVectorEnabled&&!rt.config.blendVectors?.[model]))return [];
  const p=profile(rt,model);
  const items=rt.config.styleVectors[model];
  const rows=active(normalize(items));
  if(!rows.length)return [];
  return rows.flatMap(x=>{
    const file=path.join(p.dir,x.name+'.gguf');
    // One global factor preserves the layer profile, including capability protection.
    const norm=checkVector(p,file,null,true);
    if(!norm)return [];
    const factor=x.scale*(7/norm);
    if(!Number.isFinite(Math.fround(factor)))throw Error('向量模长过小 / Vector norm too small');
    return ['--control-vector-scaled',file,String(factor)];
  });
}
function corpus(file){
  if(path.extname(file).toLowerCase()!=='.txt'||!fs.lstatSync(file).isFile())throw Error('请选择 TXT 文件 / Select a text file');
  if(fs.statSync(file).size>8*1024*1024)throw Error('语料过大 / Corpus exceeds 8 MiB');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file));
  const lines=text.split(/\r\n?|\n/);
  if(lines.at(-1)==='')lines.pop();
  if(!lines.length||lines.some(x=>!x.trim()||/[\x00\x1a]/.test(x)))
    throw Error('请使用 UTF-8 文本，每行一条，不能有空行 / Use UTF-8 and one nonempty sample per line');
  return lines;
}
function pairs(pos,neg){
  const a=corpus(pos),b=corpus(neg);
  if(a.length!==b.length||a.some((x,i)=>x===b[i]))throw Error('两份文件须等行且每对不同 / Match line counts and remove identical pairs');
  return a.flatMap((x,i)=>[x,b[i]]);
}
const corpusDir=rt=>path.join(rt.root,'data','vector-corpora');
const locks=require('./vector-locks.cjs');
function readBatch(rt,name){
  const file=path.join(corpusDir(rt),label(name)+'.json');
  const st=fs.lstatSync(file);
  if(!fs.lstatSync(corpusDir(rt)).isDirectory()||!st.isFile()||st.size>48*1024*1024)throw Error('Invalid corpus');
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!Array.isArray(data.styles)||!Array.isArray(data.samples)||data.samples.some(x=>
    typeof x.question!=='string'||![0,1].includes(x.first)||!Array.isArray(x.answers)||
    x.answers.length!==2||x.answers.some(a=>typeof a!=='string'||!a.trim()||a.length>50000)))throw Error('Invalid pairs');
  for(const sample of data.samples)delete sample.locks;
  return data;
}
const questionKey=q=>q.normalize('NFKC').replace(/\s/g,'').replace(/[?!.。]+$/u,'').toLowerCase()||q.trim();
const presets=()=>corpus(path.join(__dirname,'prompts.txt'));
function baselineRows(file,previous=[]){
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat?.isFile()||stat.size>48*1024*1024||path.extname(file).toLowerCase()!=='.json')
    throw Error('请选择含问题和原回复的 JSON / Select a JSON file with original answers');
  let samples;
  try{samples=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')).samples;}catch{}
  if(!Array.isArray(samples)||!samples.length||samples.length>512)throw Error('底稿需要 1–512 题 / Expected 1–512 samples');
  const seen=new Set(previous.map(questionKey)),originals=new Map();
  for(const x of samples){
    const q=x?.question,a=x?.answers?.[0]??x?.answer;
    if(typeof q!=='string'||!q.trim()||typeof a!=='string'||!a.trim()||a.length>50000||(x.answers?.[1]!=null&&String(x.answers[1]).trim()))
      throw Error('每题需要一个问题和一份原回复 / Expected one question and one original answer');
    if(seen.has(questionKey(q)))continue;
    seen.add(questionKey(q));originals.set(q,a);
  }
  return originals;
}
function baselinePlan(rt){
  if(fs.lstatSync(path.join(rt.root,'data','answers.json'),{throwIfNoEntry:false}))
    throw Error('底稿已存在，请先移走原文件 / Move the existing answers.json first');
  const prompts=[...new Map(presets().map(q=>[questionKey(q),q])).values()];
  if(!prompts.length||prompts.length>512)throw Error('底稿需要 1–512 题 / Expected 1–512 questions');
  return {collect:true,baseline:true,prompts};
}
function publishBaseline(rt,model,samples){
  const file=path.join(rt.root,'data','answers.json');
  const body=JSON.stringify({model,samples},null,2);
  if(Buffer.byteLength(body)>48*1024*1024)throw Error('Baseline too large');
  // Reserve the name exclusively even if another file appeared during generation.
  const fd=fs.openSync(file,'wx',0o600);
  let complete=false;
  try{
    fs.writeFileSync(fd,body);
    fs.fsyncSync(fd);
    complete=true;
  }finally{
    fs.closeSync(fd);
    if(!complete)fs.rmSync(file,{force:true});
  }
}
function baselineCount(rt){
  try{return baselineRows(path.join(rt.root,'data','answers.json')).size;}catch{return 0;}
}
function rewritePlan(rt,req,prior){
  const previous=prior?.samples.map(x=>x.question)||[];
  const originals=baselineRows(req.questions||path.join(rt.root,'data','answers.json'),previous);
  const lockMap=new Map(),overrides=new Map(Object.entries(req.keepRanges||{}));
  for(const [q,a] of originals){
    const key=locks.id(q,a);
    const ranges=overrides.has(key)?locks.validate(a,overrides.get(key)):locks.detect(a);
    overrides.delete(key);
    if(!/[\p{L}\p{N}]/u.test(locks.outside(a,ranges))&&ranges.length)originals.delete(q);
    else lockMap.set(q,ranges);
  }
  if(overrides.size)throw Error('底稿已变动，请重新选择保留范围 / Recheck protected sections');
  const fresh=[...originals.keys()],count=req.questions?fresh.length:prior?req.target-previous.length:Math.min(req.count??fresh.length,fresh.length);
  if(!Number.isInteger(count)||count<1||count>fresh.length||count+previous.length>512)throw Error('新题不足 / Not enough new questions');
  const sampler=require('./vector-sampler.cjs');
  const answers=new Map(originals);
  for(const x of prior?.samples||[])answers.set(x.question,x.answers[1]);
  const prompts=count===1?sampler.priority(fresh,previous,answers).slice(0,1):sampler.sample(fresh,count,undefined,previous,answers);
  const direction=prior?.styles[0]??req.direction;
  const plan=require('./vector-calibration.cjs').prepare({direction,captureMode:'auto'},()=>prompts,true);
  return {...plan,originalLocks:prompts.map(q=>lockMap.get(q)),originals:prompts.map(q=>originals.get(q)),partialOK:true,collect:true,append:!!prior};
}
function corpusPlan(rt,req,loadPresets=presets){
  const {prepare}=require('./vector-calibration.cjs');
  if(req.collect&&req.mixFrom){
    const {model,samples,labels,styles}=readBatch(rt,req.mixFrom);
    if(model!==req.model||!samples.length)throw Error('请选择原模型 / Use original model');
    // Snapshot the source in the checkpoint. Resume never needs to write back to it.
    let plan;
    if(req.rework){
      const count=req.rework;
      if(!Number.isInteger(count)||count<1||count>samples.length)throw Error('Invalid count');
      const prompts=samples.map(x=>x.question);
      const sampler=require('./vector-sampler.cjs'),answers=new Map(samples.map(x=>[x.question,x.answers[1]]));
      const chosen=count===1?sampler.priority(prompts,[],answers).slice(0,1):
        sampler.sample(prompts,count,undefined,[],answers);
      plan=prepare({direction:req.direction},()=>chosen,true);
      const source=chosen.map(q=>samples.find(x=>x.question===q));
      plan.originals=source.map(x=>x.answers[1]);
      plan.originalLocks=source.map(x=>locks.detect(x.answers[1]));
    }else plan=rewritePlan(rt,req,{samples,styles:[req.direction]});
    return {...plan,collect:true,partialOK:true,append:false,labels,seed:samples,
      origin:{name:req.mixFrom,styles}};
  }
  if(req.collect&&!req.append&&req.direction!==undefined)return rewritePlan(rt,req);
  if(req.append||req.batch){
    const {model,styles,samples,lengthAxis,labels}=readBatch(rt,req.append?req.name:req.batch);
    if(styles.length===1&&req.append){
      if(model!==req.model)throw Error('请使用原语料模型 / Use the original corpus model');
      return rewritePlan(rt,req,{samples,styles});
    }
    const options=styles.length===1?{...req,direction:styles[0]}:{...req,positiveStyle:styles[0],negativeStyle:styles[1],lengthAxis};
    const previous=samples.map(x=>x.question);
    if(!req.append){
      const originals=new Map(samples.map(x=>[x.question,x.answers[1]]));
      const order=styles.length===1?require('./vector-sampler.cjs').priority(previous,[],originals):previous;
      // Imported corpora may contain multiple different pairs for one question.
      const byQuestion=new Map();
      for(const x of samples){
        if(!byQuestion.has(x.question))byQuestion.set(x.question,[]);
        byQuestion.get(x.question).push(x);
      }
      const plan=prepare(options,()=>order,true);
      return {...plan,samples:order.map(q=>byQuestion.get(q).shift()),labels:endpoints(labels),partialOK:new Set(samples.map(x=>x.first)).size===1};
    }
    if(model!==req.model)throw Error('请使用原语料模型 / Use the original corpus model');
    const seen=new Set(previous.map(questionKey));
    const fresh=(req.questions?corpus(req.questions):loadPresets()).filter(q=>{
      const key=questionKey(q);
      if(seen.has(key))return false;
      seen.add(key);return true;
    });
    const count=req.questions?fresh.length:req.target-samples.length;
    if(!Number.isInteger(count)||count<1||!fresh.length)throw Error('没有可追加的新题 / No new questions');
    if(count>fresh.length||count+samples.length>512)throw Error('剩余题目不足或超过 512 题 / Not enough new prompts or over 512 questions');
    const prompts=req.questions?fresh:
      require('./vector-sampler.cjs').sample(fresh,count,undefined,previous);
    const plan=prepare({...options,captureMode:'auto'},()=>prompts,true);
    const offset=Number(samples.filter(x=>x.first===0).length>samples.length/2);
    return {...plan,labels:endpoints(labels),collect:true,append:true,offset,partialOK:true};
  }
  if(!req.collect)return prepare(req,corpus);
  const load=file=>{
    if(file)return corpus(file);
    const lines=loadPresets();
    const count=req.count??lines.length;
    return require('./vector-sampler.cjs').sample(lines,count);
  };
  return {...prepare({...req,captureMode:'auto'},load),labels:endpoints(req.labels),collect:true};
}
function storeBatch(rt,name,model,plan,samples,runId='',partial=false){
  const dir=corpusDir(rt);
  fs.mkdirSync(dir,{recursive:true});
  if(!fs.lstatSync(dir).isDirectory())throw Error('Invalid corpus directory');
  const file=path.join(dir,label(name)+'.json');
  const exists=fs.lstatSync(file,{throwIfNoEntry:false});
  let data={model,labels:plan.labels,styles:plan.styles,lengthAxis:plan.lengthAxis,samples:[]};
  if(exists){
    data=readBatch(rt,name);
    if(!runId||(!plan.append&&data.partialRun!==runId))throw Error('名称已存在 / Name already exists');
    if(data.model!==model||JSON.stringify(data.styles)!==JSON.stringify(plan.styles)||!!data.lengthAxis!==!!plan.lengthAxis)
      throw Error('语料风格已更改 / Corpus styles changed');
  }else if(plan.append)throw Error('原语料已移除 / Original corpus removed');
  if(plan.seed){
    const merged=new Map(plan.seed.map(x=>[questionKey(x.question),x]));
    if(exists)for(const item of data.samples)merged.set(questionKey(item.question),item);
    for(const item of samples)merged.set(questionKey(item.question),item);
    data.samples=[...merged.values()];
    data.origin=plan.origin;
    samples=[];
  }
  const seen=new Set(data.samples.map(x=>questionKey(x.question)));
  for(const item of samples){
    const key=questionKey(item.question);
    if(!exists||!seen.has(key)){data.samples.push(item);seen.add(key);}
  }
  if(partial)data.partialRun=runId;else delete data.partialRun;
  const body=JSON.stringify(data,(key,value)=>key==="locks"?undefined:value,2);
  if(data.samples.length>512||Buffer.byteLength(body)>48*1024*1024)throw Error('Corpus too large');
  const tmp=path.join(dir,'.corpus-'+crypto.randomBytes(16).toString('hex')+'.part');
  try{
    fs.writeFileSync(tmp,body,{flag:'wx',mode:0o600,flush:true});
    const now=fs.lstatSync(file,{throwIfNoEntry:false});
    if(now?.ino!==exists?.ino||now?.mtimeMs!==exists?.mtimeMs||now?.size!==exists?.size)throw Error('Corpus changed');
    fs.renameSync(tmp,file);
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
  return data.samples.length;
}
function saveProgress(rt,run,io){
  const samples=run.plan.prompts.flatMap((_,i)=>io.load('q-'+i)?.group||[]);
  if(!samples.length)return 0;
  return storeBatch(rt,run.name,run.model,run.plan,samples,run.id,true);
}
// Read only complete pairs. A saved positive rewrite by itself is not a pair.
function previewRows(run){
  const io={},rows=[];
  checkpoints.attach(run,io);
  function include(lines){
    if(!Array.isArray(lines)||lines.length%2||lines.some(x=>typeof x!=='string'||!/^\d+(?: -?\d+)+$/.test(x)))
      throw Error('配对记录损坏 / Invalid pair data');
    rows.push(...lines);
  }
  for(let i=0;i<run.plan.prompts.length;i++){
    const record=io.load('q-'+i);
    if(!record||record.skipped)continue;
    include(record.buffer);
  }
  if(!rows.length)throw Error('尚无完整配对 / No completed pairs yet');
  if(rows.reduce((sum,line)=>sum+line.length,0)>48*1024*1024)throw Error('Batch too large');
  return rows;
}
// Keep all layers and the original total energy. Reduce steering near both boundaries.
function balanceLayers(buffer,info,width,risk){
  const rows=info.directions.slice().sort((a,b)=>Number(a.key.split('.').pop())-Number(b.key.split('.').pop()));
  let total=0,after=0;
  // Use relative depth to keep early routing and the final output layers lightly weighted.
  // Keep a nonzero floor and restore the original global norm below.
  const smooth=x=>x>=1?1:x*x*(3-2*x);
  const layerViews=rows.map((d,i)=>{
    const v=new Float32Array(buffer.buffer,buffer.byteOffset+info.dataStart+d.offset,width);
    const depth=(i+.5)/rows.length;
    let weight=(.01+.99*smooth(depth/.86))**3*(.03+.97*smooth((1-depth)/.26));
    if(risk){
      const restore=.35-.2*risk.get(d.key);
      const old=x=>.2+.8*smooth(x);
      weight=weight*(1-restore)+restore*.58*old(depth/.32)*old((1-depth)/.18);
    }
    for(let j=0;j<v.length;j++){total+=v[j]*v[j];v[j]*=weight;after+=v[j]*v[j];}
    return v;
  });
  if(!(after>0))throw Error('Empty protected vector');
  // Remove float32 drift from unit-per-layer inputs without rescaling arbitrary imports.
  const energy=Math.abs(total-rows.length)<1e-7*rows.length?rows.length:total;
  const norm=Math.sqrt(energy/after);
  for(const v of layerViews)for(let i=0;i<v.length;i++)v[i]*=norm;
  return buffer;
}
// Spherical interpolation inside the space orthogonal to all user references.
// Only the ten internal protection axes are softened. Keep the calibrated layer norms.
function preserveStyle(p,base,refs,limit,rebalance=false,depthBias=0){
  const envelope=protectedStyle(p,base,refs,4);
  const source=rejectStyle(p,base,refs.slice(0,-10));
  const result=rejectStyle(p,base,refs);
  const info=inspect(base);
  for(const d of info.directions){
    const view=b=>new Float32Array(b.buffer,b.byteOffset+info.dataStart+d.offset,p.width);
    const norm=v=>Math.sqrt(v.reduce((s,x)=>s+x*x,0));
    const a=view(source),b=view(result),na=norm(a),nb=norm(b);
    if(!na||nb<1e-7*na){b.set(view(envelope));continue;}
    const c=Math.min(1,Math.max(0,b.reduce((s,x,i)=>s+x*a[i],0)/(na*nb)));
    const angle=Math.acos(c);
    const t=Math.min(angle,limit);
    const k=angle<1e-6?1:Math.sin(t)/Math.sin(angle);
    const h=Math.cos(t)-k*c;
    const depth=(Number(d.key.split('.')[1])-.5)/(p.layers-1);
    const ratio=norm(view(envelope))/na;
    // Relative-depth fit for the norm-8 profile. Preserve manual exclusions.
    const gain=rebalance?ratio**1.65*(.6+depth**4*2):ratio;
    for(let i=0;i<b.length;i++)b[i]=(h*a[i]+k*(na/nb)*b[i])*gain;
  }
  if(rebalance){
    let a2=0,b2=0;
    for(const d of info.directions)for(let j=info.dataStart+d.offset;j<info.dataStart+d.offset+p.width*4;j+=4){
      a2+=source.readFloatLE(j)**2;b2+=result.readFloatLE(j)**2;
    }
    if(!(b2>0&&Number.isFinite(b2)))throw Error('Invalid protected vector norm');
    const scale=Math.sqrt(a2/b2);
    for(const d of info.directions)for(let j=info.dataStart+d.offset;j<info.dataStart+d.offset+p.width*4;j+=4)
      result.writeFloatLE(result.readFloatLE(j)*scale,j);
    // Redistribute energy toward deeper layers without rotating the vectors
    // away from the user's projection or changing the global slider strength.
    if(depthBias){
      // Compute the cosine from layer energies. Different layers occupy
      // disjoint coordinates, so no extra model passes or vector copies.
      const profile=info.directions.map(d=>{
        const v=new Float32Array(result.buffer,result.byteOffset+info.dataStart+d.offset,p.width);
        return {depth:(Number(d.key.split('.')[1])-.5)/(p.layers-1),
          squared:v.reduce((s,x)=>s+x*x,0)};
      });
      function similarity(bias){
        let total=0,weighted=0,shifted=0;
        for(const {depth,squared} of profile){
          const g=Math.exp(bias*(depth-.8));
          total+=squared;weighted+=squared*g;shifted+=squared*g*g;
        }
        return weighted/Math.sqrt(total*shifted);
      }
      // Relative to the previous protection, not to the unprotected style.
      const cosineFloor=.94;
      if(similarity(depthBias)<cosineFloor){
        let lo=0,hi=depthBias;
        for(let i=0;i<20;i++){
          const mid=(lo+hi)/2;
          if(similarity(mid)>=cosineFloor)lo=mid;else hi=mid;
        }
        depthBias=lo;
      }
      let energy=0;
      for(const d of info.directions){
        const v=new Float32Array(result.buffer,result.byteOffset+info.dataStart+d.offset,p.width);
        const depth=(Number(d.key.split('.')[1])-.5)/(p.layers-1);
        const gain=Math.exp(depthBias*(depth-.8));
        for(let i=0;i<v.length;i++){v[i]*=gain;energy+=v[i]*v[i];}
      }
      if(!(energy>0&&Number.isFinite(energy)))throw Error('Invalid protected vector norm');
      const restore=Math.sqrt(a2)/Math.sqrt(energy);
      for(const d of info.directions)for(let j=info.dataStart+d.offset;j<info.dataStart+d.offset+p.width*4;j+=4)
        result.writeFloatLE(result.readFloatLE(j)*restore,j);
    }
  }
  return result;
}
function protectedStyle(p,base,refs,version=3){
  if(version===7)return preserveStyle(p,base,refs,.32,true,5);
  if(version===6)return preserveStyle(p,base,refs,.32,true);
  if(version===5)return preserveStyle(p,base,refs,.12);
  if(version===4){
    // Keep the tested layer norms, never add a component along a rejected direction.
    const profile=protectedStyle(p,base,refs.slice(0,-3),3);
    const result=rejectStyle(p,base,refs);
    const info=inspect(base);
    for(const d of info.directions){
      const view=b=>new Float32Array(b.buffer,b.byteOffset+info.dataStart+d.offset,p.width);
      const norm=v=>Math.sqrt(v.reduce((s,x)=>s+x*x,0));
      const v=view(result),size=norm(v),target=norm(view(profile));
      if(size<1e-8*target){v.fill(0);continue;}
      const factor=size?target/size:0;
      for(let i=0;i<v.length;i++)v[i]*=factor;
    }
    return result;
  }
  if(version===2)return balanceLayers(rejectStyle(p,base,refs),inspect(base),p.width);
  const risk=new Map();
  risk.count=Math.min(refs.length,require('./vector-guards.cjs').length);
  return balanceLayers(rejectStyle(p,base,refs,risk),inspect(base),p.width,risk);
}
function guardGroups(version,rt){
  const groups=require('./vector-guards.cjs');
  if(version===4||version===5||version===6||version===7){
    const extra=JSON.parse(fs.readFileSync(path.join(rt.root,'data','vector-guards','closure.json'),'utf8'));
    if(!Array.isArray(extra)||extra.length!==3||extra.some(g=>!Array.isArray(g)||g.length!==4||
      g.some(x=>!x.question||x.answers?.length!==2||!x.answers.every(a=>typeof a==='string'&&a.length)||!Number.isInteger(x.focus))))
      throw Error('能力保护校准数据不完整');
    return groups.concat(extra);
  }
  return version===2?groups.map(group=>group.map(({focus,...sample})=>sample)):groups;
}
function guardFiles(rt,p,version){
  const groups=guardGroups(version,rt);
  const shards=rt.resolveModelShardPaths(p.model).map(file=>{
    const st=fs.statSync(file);
    return [path.basename(file),st.size,st.mtimeMs];
  });
  const key=crypto.createHash('sha256').update(JSON.stringify([1,shards,groups])).digest('hex');
  return groups.map((_,i)=>path.join(rt.root,'data','vector-guards',key,i+'.gguf'));
}
function cacheGuards(rt,p,refs,version){
  const files=guardFiles(rt,p,version);
  if(refs.length!==files.length)throw Error('Incomplete protection group');
  refs.forEach(file=>checkVector(p,file));
  for(const [i,file] of files.entries()){
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const tmp=file+'.'+crypto.randomUUID()+'.part';
    try{fs.copyFileSync(refs[i],tmp,fs.constants.COPYFILE_EXCL);fs.renameSync(tmp,file);}
    finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
  }
}
function addGuards(rt,p,plan){
  if(plan.collect||plan.baseline||!plan.samples?.length)throw Error('保护能力需要已保存的语料');
  plan.protectSkills=true;
  try{
    for(const file of guardFiles(rt,p,plan.guardVersion))checkVector(p,file);
    return;
  }catch{/* Missing or stale cache. Extract all reference directions together. */}
  plan.guardStart=plan.splitAts?.length||0;
  for(const group of guardGroups(plan.guardVersion,rt)){
    (plan.splitAts??=[]).push(plan.samples.length);
    plan.splitAt=plan.splitAts[0];
    plan.samples=plan.samples.concat(group);
    plan.prompts=plan.prompts.concat(group.map(x=>x.question));
  }
}
class Forge {
  constructor(rt,launch=spawn){
    this.rt=rt;this.launch=launch;this.state={phase:'idle'};
  }
  get bin(){return path.join(this.rt.root,'apps','tools','vector-forge',process.platform==='win32'?'vector-forge.exe':'vector-forge');}
  status(){return {...this.state,available:fs.existsSync(this.bin)};}
  snapshot(id){
    if(this.controller||this.child)throw Error('任务正在运行 / Job running');
    const run=checkpoints.open(this.rt,id);
    if(!run.plan.collect||run.plan.baseline)throw Error('Invalid corpus job');
    const io={};
    checkpoints.attach(run,io);
    return saveProgress(this.rt,run,io);
  }
  async review({name,limit,ignore,protect,length,save,hash,output}){
    const file=this.batchFile(name);
    const result=await require('./corpus-review.cjs').review(file,{limit,ignore,protect,length,save,hash});
    if(save){
      const dest=label(output);
      if(this.controller||this.pending().some(j=>j.collect&&j.name===dest))throw Error('任务占用 / Job running');
      if(crypto.createHash('sha256').update(fs.readFileSync(this.batchFile(name))).digest('hex')!==hash)
        throw Error('语料已变动，请重新评估 / Reopen the review');
      const out=path.join(corpusDir(this.rt),dest+'.json');
      if(fs.existsSync(out))throw Error('名称已存在 / Name already exists');
      const tmp=out+'.'+crypto.randomUUID()+'.part';
      try{
        fs.writeFileSync(tmp,result.copy,{flag:'wx',mode:0o600,flush:true});
        fs.copyFileSync(tmp,out,fs.constants.COPYFILE_EXCL);
      }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
      return dest;
    }
    return result;
  }
  originalSections(file){
    const originals=baselineRows(file||path.join(this.rt.root,'data','answers.json'));
    return Array.from(originals,([question,text])=>({
      question,text,key:locks.id(question,text),ranges:locks.detect(text)
    }));
  }
  mixInfo(name){
    const {model,samples,styles}=readBatch(this.rt,name);
    let fresh=0;
    try{
      for(const a of baselineRows(path.join(this.rt.root,'data','answers.json'),samples.map(x=>x.question)).values()){
        const ranges=locks.detect(a);
        if(!ranges.length||/[\p{L}\p{N}]/u.test(locks.outside(a,ranges)))fresh++;
      }
    }catch{}
    return {model,count:samples.length,direction:styles[0],fresh:Math.min(fresh,512-samples.length)};
  }
  batchInfo(name){
    const {model,samples}=readBatch(this.rt,name);
    return {model,count:samples.length};
  }
  batchFile(name){
    const dir=corpusDir(this.rt);
    if(!fs.lstatSync(dir).isDirectory()||!this.batches().includes(label(name)))
      throw Error('找不到语料 / Corpus not found');
    const file=path.join(dir,name+'.json');
    if(!fs.lstatSync(file).isFile())throw Error('Invalid corpus');
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!Array.isArray(data.samples)||!Array.isArray(data.styles))throw Error('Invalid corpus');
    return file;
  }
  corpusFolder(){
    const dir=corpusDir(this.rt);
    fs.mkdirSync(dir,{recursive:true});
    return dir;
  }
  batches(){
    const dir=corpusDir(this.rt);
    return fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}).filter(x=>x.isFile()&&x.name.endsWith('.json')).map(x=>x.name.slice(0,-5)):[];
  }
  pending(){return checkpoints.pending(this.rt).filter(x=>x.id!==this.activeId);}
  discard(id){
    if(id===this.activeId)throw Error('任务正在运行 / Job running');
    checkpoints.discard(this.rt,id);
  }
  cancel(){this.controller?.abort();if(this.child){this.cancelled=true;this.child.kill();}}
  auto(req){
    if(this.controller||this.child||this.rt.starting)throw Error('本地任务正在运行 / Local engine busy');
    let run=req.resume?checkpoints.open(this.rt,req.resume):null;
    const p=profile(this.rt,run?.model??req.model);
    const loaded=this.rt.loadedBase;
    if(this.rt.child&&(loaded?.child!==this.rt.child||loaded.source!==p.source))
      throw Error('已挂载其他模型，请先卸载 / Unload the other model first');
    let name=label(run?.name??(req.baseline?'answers':req.name));
    const preview=req.preview===true;
    let rows;
    if(preview){
      if(!run||run.plan.collect)throw Error('Invalid vector checkpoint');
      rows=previewRows(run);
      const prefix=name.slice(0,40).replace(/[\uD800-\uDBFF]$/,"").trimEnd()+' - 试用 '+rows.length/2+'对';
      name=prefix;
      for(let i=2;fs.existsSync(path.join(p.dir,name+'.gguf'));i++)name=prefix+' '+i;
    }
    const {calibrate,runner}=require('./vector-calibration.cjs');
    const plan=run?.plan??(req.baseline?baselinePlan(this.rt):corpusPlan(this.rt,req));
    if(req.selectFrom||plan.selectFrom)throw Error('已有向量仅支持风格解耦 / Only style removal is available for existing vectors');
    if(!run&&!plan.collect&&req.subtractFrom)plan.subtractFrom=label(req.subtractFrom);
    if(!run){
      const axes=req.axisBatches??(req.axisBatch?[req.axisBatch]:[]);
      if(!Array.isArray(axes)||new Set(axes).size!==axes.length)throw Error('解耦参照重复或无效');
      for(const name of axes){
        if(!req.batch||plan.collect||plan.baseline||!plan.samples?.length||name===req.batch)
          throw Error('主语料与参照语料不能重复 / Choose distinct corpora');
        const ref=corpusPlan(this.rt,{batch:label(name)});
        if(!ref.samples?.length)throw Error('语料为空 / Empty corpus');
        (plan.splitAts??=[]).push(plan.samples.length);
        plan.splitAt=plan.splitAts[0];
        plan.samples=plan.samples.concat(ref.samples);
        plan.prompts=plan.prompts.concat(ref.prompts);
        if(plan.prompts.length>512)throw Error('所选语料合计最多 512 对 / Maximum 512 pairs combined');
      }
      if(axes.length)plan.axisBatches=axes;
      if(req.protectSkills===true){plan.guardVersion=7;addGuards(this.rt,p,plan);}
    }
    if(preview&&plan.splitAt)throw Error('组合炼制请继续完整任务 / Resume the combined job');
    if(plan.subtractFrom)checkVector(p,path.join(p.dir,label(plan.subtractFrom)+'.gguf'));
    if(!run&&this.pending().some(j=>!!j.baseline===!!plan.baseline&&j.name===name&&j.collect===!!plan.collect&&(j.collect||j.model===p.model)))
      throw Error('有同名进度，请继续或删除进度 / Resume or discard the existing job');
    const exists=plan.collect&&!plan.baseline&&fs.existsSync(path.join(corpusDir(this.rt),name+'.json'));
    if(plan.append&&!exists)throw Error('原语料已移除 / Original corpus removed');
    if(plan.collect?exists&&!plan.append&&(!run||readBatch(this.rt,name).partialRun!==run.id):fs.existsSync(path.join(p.dir,name+'.gguf')))
      throw Error('名称已存在 / Name already exists');
    if(!inspect(p.source)?.hasChatTemplate)throw Error('模型没有内置对话模板 / Missing embedded chat template');
    fs.mkdirSync(p.dir,{recursive:true});
    const cwd=fs.mkdtempSync(path.join(p.dir,'.job-'));
    const controller=new AbortController();
    let io;
    try{
      io=runner(this,p,cwd,controller.signal);
      run??=checkpoints.create(this.rt,p.model,name,plan);
      checkpoints.attach(run,io,cwd);
      this.activeId=run.id;
    }catch(e){fs.rmdirSync(cwd);throw e;}
    this.controller=controller;
    this.state={phase:'running',model:p.model,library:p.parts.join(' / '),name,baseline:!!plan.baseline,collect:!!plan.collect,append:!!plan.append,total:1,done:0,stage:'loading'};
    if(preview)Object.assign(this.state,{preview:true,stage:'extract',total:rows.length/2});
    const task=preview?io.extract(rows,'final',done=>{this.state.done=done;}):calibrate(plan,p.source||p.model,io);
    this.finished=task.then(samples=>{
      controller.signal.throwIfAborted();
      if(plan.baseline){
        try{publishBaseline(this.rt,p.model,samples);}catch{throw Object.assign(Error('Baseline save failed'),{stageCode:16});}
        this.state.answers=samples.length;
      }else if(plan.collect){
        this.state.pairs=storeBatch(this.rt,name,p.model,plan,samples,run.id);
      }else{
        const final=path.join(cwd,'final.gguf');
        const refs=(plan.splitAts??(plan.splitAt?[plan.splitAt]:[])).map((_,i)=>path.join(cwd,i?'axis-'+(i+1)+'.gguf':'initial.gguf'));
        if(plan.protectSkills){
          if(plan.guardStart!=null){
            try{cacheGuards(this.rt,p,refs.slice(plan.guardStart),plan.guardVersion??2);}catch{this.state.cacheMiss=true;}
          }else refs.push(...guardFiles(this.rt,p,plan.guardVersion??2));
        }
        const base=plan.subtractFrom?path.join(p.dir,label(plan.subtractFrom)+'.gguf'):final;
        if(plan.subtractFrom)refs.unshift(final);
        if(refs.length){
          fs.writeFileSync(final,plan.protectSkills?protectedStyle(p,base,refs,plan.guardVersion??2):rejectStyle(p,base,refs));
          delete this.state.layerStats;
        }
        publish(p,name,final);
        if(!plan.subtractFrom&&plan.labels)rename(this.rt,{model:p.model,name,labels:plan.labels});
      }
      if(!preview)try{checkpoints.discard(this.rt,run.id);}catch{this.state.cleanupPending=true;}
      this.state.done=this.state.total;
      this.state.phase='complete';
    }).catch(e=>{
      this.state.phase=controller.signal.aborted?'cancelled':'failed';
      this.state.code=e.stageCode||11;
      if(plan.collect&&!plan.baseline){
        try{this.state.pairs=saveProgress(this.rt,run,io);}
        catch{this.state.phase='failed';this.state.code=16;}
      }
    }).finally(()=>{
      this.child=null;this.controller=null;this.activeId=null;
      try{fs.rmSync(cwd,{recursive:true,force:true,maxRetries:3});}catch{}
      this.onFinish?.();
    });
    return this.status();
  }
  start({model,name,positive,negative}){
    if(this.controller||this.child||this.rt.child||this.rt.starting)throw Error('请先卸载模型 / Unload the inference model first');
    const p=profile(this.rt,model);
    if(fs.existsSync(path.join(p.dir,label(name)+'.gguf')))throw Error('名称已存在 / Name already exists');
    const lines=pairs(positive,negative);
    fs.mkdirSync(p.dir,{recursive:true});
    const cwd=fs.mkdtempSync(path.join(p.dir,'.job-'));
    this.cancelled=false;
    const clean=()=>fs.rmSync(cwd,{recursive:true,force:true,maxRetries:3});
    try{
      this.child=this.launch(this.bin,[p.source,String(this.rt.config.gpuLayers??99)],{cwd,windowsHide:true,stdio:['pipe','pipe','ignore']});
    }catch(e){clean();throw e;}
    this.state={phase:'running',model,name,total:lines.length/2,done:0};
    const child=this.child;
    let pending='',failed=false;
    child.on('error',()=>{failed=true;});
    child.stdin.on('error',()=>{failed=true;});
    child.stdout.on('data',chunk=>{
      const records=(pending+chunk).split(/\r?\n/);pending=records.pop().slice(-64);
      for(const line of records)if(/^PAIR \d+$/.test(line))this.state.done=Number(line.slice(5));
    });
    child.once('close',code=>{
      try{
        if(this.cancelled)this.state.phase='cancelled';
        else if(failed||code!==0||this.state.done!==this.state.total){
          this.state.phase='failed';this.state.code=code;
        }else{
          publish(p,name,path.join(cwd,'result.gguf'));
          this.state.phase='complete';
        }
      }catch{this.state.phase='failed';this.state.code=9;}
      finally{this.child=null;try{clean();}catch{}this.onFinish?.();}
    });
    child.stdin.end(lines.join('\n')+'\n','utf8');
    return this.status();
  }
}
module.exports={balanceLayers,protectedStyle,guardFiles,cacheGuards,addGuards,rejectStyle,baselineCount,presets,renameStyle,deleteStyle,rename,corpusPlan,storeBatch,discover,saveSingle,libraryParts,profile,publish,list,save,mixArgs,Forge,pairs};
