const fs = require('node:fs');
const path = require('node:path');
const {spawn,execFile} = require('node:child_process');
const {EventEmitter} = require('node:events');
const {Readable,Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');

function modelSignature(name){
  const s=String(name||'').toLowerCase();
  let family='';
  if(/qwen[-_]?3[._]8/.test(s))family='qwen3.8';
  else if(/qwen[-_]?3[._]6/.test(s))family='qwen3.6';
  else if(/qwen[-_]?3[._]5/.test(s))family='qwen3.5';
  else if(/qwen[-_]?4/.test(s))family='qwen4';
  else if(/qwen[-_]?3/.test(s))family='qwen3';
  else if(/gemma[-_]?4/.test(s))family='gemma4';
  else if(/gpt[-_]?oss/.test(s))family='gpt-oss';
  else if(/ornith[-_]?1[._]5/.test(s))family='ornith1.5';
  else if(/glm[-_]?4[._]7/.test(s))family='glm4.7';
  else if(/inkling[-_]?2[-_]?mini/.test(s))family='inkling2-mini';
  else if(/minimax/.test(s))family='minimax';
  const size=(s.match(/(?:^|[^a-z0-9])(\d+(?:\.\d+)?b)(?:[^a-z0-9]|$)/)||[])[1]||'';
  const moe=(s.match(/(?:^|[^a-z0-9])(a\d+b)(?:[^a-z0-9]|$)/)||[])[1]||'';
  return {family,size,moe};
}
function isLoraCompatible(modelName,loraName){
  if(!loraName)return true;
  const m=modelSignature(modelName),l=modelSignature(loraName);
  if(m.family&&l.family&&m.family!==l.family)return false;
  if(m.size&&l.size&&m.size!==l.size)return false;
  if(m.moe&&l.moe&&m.moe!==l.moe)return false;
  return true;
}
function isControlVectorCompatible(modelName,cvecName){
  if(!cvecName)return true;
  const m=modelSignature(modelName),c=modelSignature(cvecName);
  if(m.family&&c.family&&m.family!==c.family)return false;
  if(m.size&&c.size&&m.size!==c.size)return false;
  if(m.moe&&c.moe&&m.moe!==c.moe)return false;
  return true;
}

const kvModes = ['auto','q8_0','k8v4','q4_0'];
function kvSettings({kvCacheMode,flashAttention}) {
  return {
    kvCacheMode:kvModes.includes(kvCacheMode)?kvCacheMode:'auto',
    flashAttention:![false,'off',0].includes(flashAttention)
  };
}

function kvLaunchArgs(model,ctxSize,config) {
  const {kvCacheMode,flashAttention}=kvSettings(config);
  if(!flashAttention)return ['--flash-attn','off'];
  let mode=kvCacheMode;
  if(mode==='auto'){
    const qwen4=modelSignature(path.basename(model)).family==='qwen4';
    mode=ctxSize<=32768?'q8_0':qwen4?'q4_0':'k8v4';
  }
  return ['--flash-attn','on','--cache-type-k',mode==='q4_0'?'q4_0':'q8_0',
    '--cache-type-v',mode==='q8_0'?'q8_0':'q4_0'];
}

const isRaonModel=name=>/^raon[-_ ]1[-_ ]mini(?:[-_ .]|$)/i.test(String(name||''));
const isSplitNonFirstShard=name=>/-(?!00001)\d{5}-of-\d{5}\.gguf$/i.test(String(name||''));
const isVisionProjectorFile=name=>/(?:^|[-_.])mmproj(?:[-_.]|$)/i.test(String(name||''));

class Runtime extends EventEmitter {
  constructor(root) {
    super(); this.root=root; this.child=null; this.log=''; this.jobs=new Map();
    this.configFile=path.join(root,'data','runtime.json');
    this.lorasDir=path.join(root,'loras');
    this.controlVectorsDir=path.join(root,'control_vectors');
    fs.mkdirSync(path.dirname(this.configFile),{recursive:true});
    fs.mkdirSync(this.lorasDir,{recursive:true});
    fs.mkdirSync(this.controlVectorsDir,{recursive:true});
    const fallback={model:'Qwen3-0.6B-Q8_0.gguf',context:16384,gpuLayers:99,gpuPercent:100,port:1234,autoStart:false,visionEnabled:false,lora:'',loraAdapters:{},loraScale:1,loraScales:{},controlVector:'',controlVectorEnabled:false,controlVectorScale:1,controlVectors:{},controlVectorMode:'add',controlVectorModes:{},controlVectorScales:{},controlVectorEnabledModels:{},mtpEnabled:false,mtpModels:{},mtpDraftMaxModels:{},mtpDraftMax:1,softAcceptGamma:0.35,ubatchSize:512};
    let parsed=null;
    if(fs.existsSync(this.configFile)){
      const raw=fs.readFileSync(this.configFile,'utf8');
      try{parsed=JSON.parse(raw.replace(/(?:\\n)+\s*$/,''));this.config={...fallback,...parsed};}
      catch(error){this.config=fallback;this.log='本地模型配置文件无法读取，已跳过自动启动。打开模型管理检查配置。\n'+error.message;}
    }else this.config=fallback;
    // Old NHT presets were created for a different vector operation. Keep the
    // selected file and strength, but require an explicit opt-in on this engine.
    const cfg=this.config;
    Object.assign(cfg,kvSettings(cfg));
    for(const [model,file] of Object.entries(cfg.controlVectors||{})){
      if(cfg.controlVectorModes?.[model]==='project'||!/qwen4-35b-a3b-cvec-nht\.gguf$/i.test(file)||cfg.nhtConfirmed?.[model]||Math.abs(cfg.controlVectorScales?.[model]??1)<0.5)continue;
      cfg.controlVectorEnabledModels[model]=false;
      if(model===cfg.model)cfg.controlVectorEnabled=false;
    }
    const gamma=this.config.softAcceptGamma;
    this.config.softAcceptGamma=Number.isFinite(gamma)&&gamma>=0&&gamma<=0.5?Math.round(gamma*100)/100:0.35;
    const initCap=this.mtpCapability(this.config.model);
    if(!initCap.supported)this.config.mtpEnabled=false;
    else if(this.config.mtpModels?.[this.config.model]===undefined){
      this.config.mtpEnabled=true;
      if((parsed?.mtpDraftMax===undefined||initCap.mode==='dflash2')&&initCap.defaultDraftMax)this.config.mtpDraftMax=initCap.defaultDraftMax;
    }
  }
  resolveVisionProjector(model=this.config.model,config=this.config){
    const mapped=config.visionProjectors?.[model];
    const candidate=mapped||config.mmproj;
    if(!candidate||path.basename(candidate)!==candidate||!/\.gguf$/i.test(candidate))return '';
    const family=name=>String(name).toLowerCase().match(/gemma|qwen|raon|inkling/)?.[0];
    const target=family(model), source=family(candidate);
    if((target&&source&&target!==source)||(!mapped&&!(target&&source===target&&candidate.toLowerCase().includes(model.replace(/\.gguf$/i,'').toLowerCase()))))return '';
    return fs.existsSync(path.join(this.root,'models',candidate))?candidate:'';
  }
  saveKvSettings({kvCacheMode,flashAttention}) {
    if(!kvModes.includes(kvCacheMode)||typeof flashAttention!=='boolean')throw Error('Invalid KV cache settings');
    this.persistConfig({...this.config,kvCacheMode,flashAttention});
    return {kvCacheMode,flashAttention};
  }
  save(value) {
    const modelChanged=value.model!==undefined&&value.model!==this.config.model;
    const next={...this.config,...value,loraAdapters:{...(this.config.loraAdapters||{}),...(value.loraAdapters||{})},loraScales:{...(this.config.loraScales||{}),...(value.loraScales||{})},controlVectors:{...(this.config.controlVectors||{}),...(value.controlVectors||{})},controlVectorScales:{...(this.config.controlVectorScales||{}),...(value.controlVectorScales||{})},controlVectorEnabledModels:{...(this.config.controlVectorEnabledModels||{}),...(value.controlVectorEnabledModels||{})},mtpDraftMaxModels:{...(this.config.mtpDraftMaxModels||{}),...(value.mtpDraftMaxModels||{})}};
    if(!Number.isInteger(+next.port)||+next.port<1024||+next.port>65535)throw Error('端口应在 1024–65535 之间');
    if(!Number.isInteger(+next.context)||+next.context<512||+next.context>262144)throw Error('上下文应在 512–262144 之间');
    if(next.gpuPercent!==undefined){const pct=Number(next.gpuPercent);if(!Number.isFinite(pct)||pct<0||pct>100)throw Error('GPU 加速比例应在 0–100% 之间');next.gpuPercent=Math.round(pct);}
    if(!Number.isInteger(+next.gpuLayers)||+next.gpuLayers<0||+next.gpuLayers>999)throw Error('GPU 层数应在 0–999 之间');
    if(next.reasoningBudget!==undefined&&(!Number.isInteger(+next.reasoningBudget)||+next.reasoningBudget<0||+next.reasoningBudget>32768))throw Error('思考预算应在 0–32768 之间');
    if(next.mmproj&&(path.basename(next.mmproj)!==next.mmproj||!next.mmproj.endsWith('.gguf')))throw Error('请选择模型库中的视觉投影 GGUF 文件');
    if(next.mmproj&&!fs.existsSync(path.join(this.root,'models',next.mmproj)))throw Error('视觉投影文件不存在');
    for(const [model,projector] of Object.entries(next.visionProjectors||{}))if(path.basename(model)!==model||!model.endsWith('.gguf')||path.basename(projector)!==projector||!projector.endsWith('.gguf'))throw Error('视觉投影配置无效');
    if(path.basename(next.model)!==next.model||!next.model.endsWith('.gguf'))throw Error('请选择模型库中的 GGUF 文件');
    if(value.mmproj&&value.mmproj!==this.config.mmproj&&value.visionEnabled!==undefined){
      next.visionProjectors={...next.visionProjectors,[next.model]:value.mmproj};
    }
    if(modelChanged||value.mmproj!==undefined)next.mmproj=this.resolveVisionProjector(next.model,next);
    if(modelChanged&&value.lora===undefined){
      const remembered=next.loraAdapters?.[next.model];
      if(remembered!==undefined)next.lora=remembered&&fs.existsSync(path.join(this.lorasDir,remembered))&&isLoraCompatible(next.model,remembered)?remembered:'';
      else if(next.lora&&!isLoraCompatible(next.model,next.lora))next.lora='';
    }
    if(next.lora){
      if(path.basename(next.lora)!==next.lora||!next.lora.endsWith('.gguf'))throw Error('请选择 loras 目录中的 GGUF 格式 LoRA 文件');
      if(!fs.existsSync(path.join(this.lorasDir,next.lora)))throw Error('LoRA 文件不存在：'+next.lora);
      if(!isLoraCompatible(next.model,next.lora))throw Error(`LoRA「${next.lora}」与当前底座「${next.model}」不匹配，请更换同源 LoRA 或先取消挂载`);
    }else next.lora='';
    if(value.lora!==undefined||modelChanged)next.loraAdapters[next.model]=next.lora;
    if(modelChanged&&value.loraScale===undefined&&next.loraScales[next.model]!==undefined)next.loraScale=next.loraScales[next.model];
    const rawScale=next.loraScale===undefined?1:Number(next.loraScale);
    if(!Number.isFinite(rawScale)||rawScale<0.1||rawScale>1.5)throw Error('LoRA 权重应在 0.1–1.5 之间');
    next.loraScale=Math.round(rawScale*100)/100;
    if(value.loraScale!==undefined||modelChanged)next.loraScales[next.model]=next.loraScale;
    if(modelChanged&&value.controlVector===undefined){
      const rememberedCvec=next.controlVectors?.[next.model];
      if(rememberedCvec!==undefined)next.controlVector=rememberedCvec&&fs.existsSync(path.join(this.controlVectorsDir,rememberedCvec))&&isControlVectorCompatible(next.model,rememberedCvec)?rememberedCvec:'';
      else if(next.controlVector&&!isControlVectorCompatible(next.model,next.controlVector))next.controlVector='';
    }
    if(next.controlVector){
      if(path.basename(next.controlVector)!==next.controlVector||!next.controlVector.endsWith('.gguf'))throw Error('请选择 control_vectors 目录中的 GGUF 格式控制向量文件');
      if(!fs.existsSync(path.join(this.controlVectorsDir,next.controlVector)))throw Error('控制向量文件不存在：'+next.controlVector);
      if(!isControlVectorCompatible(next.model,next.controlVector))throw Error(`控制向量「${next.controlVector}」与当前底座「${next.model}」不匹配，请更换同源控制向量或先取消挂载`);
    }else next.controlVector='';
    if(value.controlVector!==undefined||modelChanged)next.controlVectors[next.model]=next.controlVector;
    if(modelChanged&&value.controlVectorScale===undefined&&next.controlVectorScales[next.model]!==undefined)next.controlVectorScale=next.controlVectorScales[next.model];
    next.controlVectorModes={...this.config.controlVectorModes};
    next.controlVectorMode=value.controlVectorMode??(modelChanged?(next.controlVectorModes[next.model]||'add'):this.config.controlVectorMode);
    if(!['add','project'].includes(next.controlVectorMode))throw Error('未知控制向量模式');
    next.controlVectorModes[next.model]=next.controlVectorMode;
    const rawCvecScale=next.controlVectorScale===undefined?1:Number(next.controlVectorScale);
    if(!Number.isFinite(rawCvecScale)||rawCvecScale<-2||rawCvecScale>2)throw Error('控制向量强度应在 -2.0–2.0 之间');
    if(next.controlVectorMode==='project'&&(rawCvecScale<0||rawCvecScale>1))throw Error('正交投影强度应在 0–1 之间');
    next.controlVectorScale=Math.round(rawCvecScale*100)/100;
    if(value.controlVectorScale!==undefined||modelChanged)next.controlVectorScales[next.model]=next.controlVectorScale;
    if(modelChanged&&value.controlVectorEnabled===undefined){
      next.controlVectorEnabled=next.controlVectorEnabledModels[next.model]!==undefined?!!next.controlVectorEnabledModels[next.model]:false;
    }else{
      next.controlVectorEnabled=!!next.controlVectorEnabled;
    }
    if(!next.controlVector)next.controlVectorEnabled=false;
    if(value.controlVectorEnabled!==undefined&&/qwen4-35b-a3b-cvec-nht\.gguf$/i.test(next.controlVector)){
      next.nhtConfirmed={...next.nhtConfirmed,[next.model]:!!value.controlVectorEnabled};
    }
    if(value.controlVectorEnabled!==undefined||value.controlVector!==undefined||modelChanged)next.controlVectorEnabledModels[next.model]=next.controlVectorEnabled;
    next.visionEnabled=!!next.visionEnabled;
    next.mtpEnabled=!!next.mtpEnabled;
    if(!Number.isFinite(next.softAcceptGamma)||next.softAcceptGamma<0||next.softAcceptGamma>0.50)throw Error('软接受 gamma 应在 0–0.50 之间');
    next.softAcceptGamma=Math.round(next.softAcceptGamma*100)/100;
    if(next.mtpDraftMax!==undefined){if(!Number.isInteger(+next.mtpDraftMax)||+next.mtpDraftMax<1||+next.mtpDraftMax>8)throw Error('MTP 预测深度应在 1–8 之间');next.mtpDraftMax=+next.mtpDraftMax;}
    if(next.ubatchSize!==undefined){if(!Number.isInteger(+next.ubatchSize)||+next.ubatchSize<128||+next.ubatchSize>4096)throw Error('微批大小应在 128–4096 之间');next.ubatchSize=+next.ubatchSize;}
    next.mtpModels={...(this.config.mtpModels||{})};
    const mtpCap=this.mtpCapability(next.model);
    if(!mtpCap.supported){
      next.mtpEnabled=false;
    }else if(modelChanged&&value.mtpEnabled===undefined){
      next.mtpEnabled=next.mtpModels[next.model]!==undefined?!!next.mtpModels[next.model]:true;
    }else if(value.mtpEnabled!==undefined){
      next.mtpEnabled=!!value.mtpEnabled;
      next.mtpModels[next.model]=next.mtpEnabled;
    }else if(next.mtpModels[next.model]===undefined){
      next.mtpEnabled=true;
      next.mtpModels[next.model]=true;
    }
    if(value.mtpDraftMax!==undefined){
      next.mtpDraftMaxModels[next.model]=next.mtpDraftMax;
    }else if(modelChanged&&mtpCap.supported){
      next.mtpDraftMax=next.mtpDraftMaxModels[next.model]||mtpCap.defaultDraftMax||1;
    }
    Object.assign(next,kvSettings(next));
    return this.persistConfig(next);
  }
  persistConfig(next) {
    fs.writeFileSync(this.configFile,JSON.stringify(next,null,2));this.config=next;this.inventory=null;return next;
  }
  models() {
    const dir=path.join(this.root,'models');
    if(!fs.existsSync(dir))return [];
    return fs.readdirSync(dir).filter(n=>n.endsWith('.gguf')&&!isSplitNonFirstShard(n)&&!isVisionProjectorFile(n)).map(name=>({name,size:this.resolveModelShardPaths(name).reduce((sum,file)=>sum+fs.statSync(file).size,0)}));
  }
  visionModels() {
    const dir=path.join(this.root,'models');
    if(!fs.existsSync(dir))return [];
    return fs.readdirSync(dir).filter(n=>n.endsWith('.gguf')&&isVisionProjectorFile(n)).map(name=>({name,size:fs.statSync(path.join(dir,name)).size}));
  }
  loras() {
    if(!fs.existsSync(this.lorasDir))return [];
    return fs.readdirSync(this.lorasDir).filter(n=>n.endsWith('.gguf')).map(name=>({name,size:fs.statSync(path.join(this.lorasDir,name)).size,compatible:isLoraCompatible(this.config.model,name)}));
  }
  controlVectors() {
    if(!fs.existsSync(this.controlVectorsDir))return [];
    return fs.readdirSync(this.controlVectorsDir).filter(n=>n.endsWith('.gguf')).map(name=>({name,size:fs.statSync(path.join(this.controlVectorsDir,name)).size,compatible:isControlVectorCompatible(this.config.model,name)}));
  }
  async health() {
    let online=false;try {const r=await fetch(`http://127.0.0.1:${this.config.port}/health`,{signal:AbortSignal.timeout(1000)});online=r.ok;}catch{}
    return {online,owned:!!this.child};
  }
  async status() {
    const {online}=await this.health();
    const now=Date.now();
    if(!this.inventory||now-this.inventory.time>2000){
      this.inventory={time:now,data:this.scanInventory()};
    }
    return {...this.inventory.data,online,owned:!!this.child,log:(this.kvNotice?this.kvNotice+'\n':'')+this.log.slice(-14000),jobs:[...this.jobs.values()].map(({controller,...job})=>job)};
  }
  scanInventory(){
    const models=this.models();const allLoras=this.loras();const modelLoraMap=Object.fromEntries(models.map(m=>[m.name,allLoras.map(l=>({...l,compatible:isLoraCompatible(m.name,l.name)}))]));const allCvecs=this.controlVectors();const modelControlVectorMap=Object.fromEntries(models.map(m=>[m.name,allCvecs.map(c=>({...c,compatible:isControlVectorCompatible(m.name,c.name)}))]));return {config:{...this.config,mmproj:this.resolveVisionProjector(),visionProjectors:Object.fromEntries(models.map(m=>[m.name,this.resolveVisionProjector(m.name)]).filter(([,p])=>p))},models,visionModels:this.visionModels(),loras:allLoras,modelLoraMap,controlVectors:allCvecs,modelControlVectorMap,mtp:this.mtpCapability(this.config.model),modelMtpMap:Object.fromEntries(models.map(m=>[m.name,this.mtpCapability(m.name)]))};
  }
  hasNativeMtp(modelName){
    const keyName=String(modelName||'');
    const full=path.join(this.root,'models',keyName);
    return this._scanModelShards(keyName,this._mtpCache||(this._mtpCache=new Map()),view=>view.includes('mtp.')||view.includes('.nextn.')||view.includes('nextn_predict_layers'));
  }
  resolveModelShardPaths(modelName){
    const keyName=String(modelName||'');
    const full=path.join(this.root,'models',keyName);
    if(!keyName||!fs.existsSync(full))return [];
    const shardM=keyName.match(/^(.*)-00001-of-(\d{5})\.gguf$/i);
    if(!shardM)return [full];
    const total=Number(shardM[2]),out=[full];
    for(let i=2;i<=total;i++){
      const sib=path.join(this.root,'models',`${shardM[1]}-${String(i).padStart(5,'0')}-of-${shardM[2]}.gguf`);
      if(fs.existsSync(sib))out.push(sib);
    }
    return out;
  }
  _scanModelShards(modelName,cache,matcher){
    const files=this.resolveModelShardPaths(modelName);
    if(!files.length)return false;
    const parts=[];
    for(const f of files){
      try{const st=fs.statSync(f);parts.push(`${path.basename(f)}:${st.size}:${st.mtimeMs}`);}catch{return false;}
    }
    const cacheKey=parts.join('|');
    if(cache.has(cacheKey))return cache.get(cacheKey);
    const chunk=Buffer.alloc(1048576),maxScan=12*1048576;
    let found=false;
    for(const f of files){
      let fd;
      try{
        fd=fs.openSync(f,'r');
        let pos=0;
        while(pos<maxScan){
          const n=fs.readSync(fd,chunk,0,chunk.length,pos);
          if(n<=0)break;
          if(matcher(chunk.subarray(0,n))){found=true;break;}
          pos+=n-32;
          if(n<chunk.length)break;
        }
      }catch{}
      finally{try{if(fd!==undefined)fs.closeSync(fd);}catch{}}
      if(found)break;
    }
    cache.set(cacheKey,found);
    return found;
  }
  hasLazyEmbeddingTable(modelName){
    return this._scanModelShards(String(modelName||''),this._pleCache||(this._pleCache=new Map()),view=>view.includes('per_layer_token_embd')||view.includes('ple_ngram_embd'));
  }
  resolveServerBinary(model=this.config.model){
    if(isRaonModel(model)){
      const server=path.join(this.root,'apps','llama_raon',(process.platform==='win32'?'llama-server.exe':'llama-server'));
      if(!fs.existsSync(server))throw Error('Raon-1 mini 需要兼容正式版权重的 Vulkan 引擎，未找到 apps/llama_raon/llama-server.exe。');
      return server;
    }
    if(/inkling[-_]?2[-_]?mini/i.test(String(model||''))){
      const inkBin=path.join(this.root,'apps','llama_inkling',(process.platform==='win32'?'llama-server.exe':'llama-server'));
      if(fs.existsSync(inkBin))return inkBin;
    }
    return process.env.LLAMA_BIN||path.join(this.root,'apps','llama',(process.platform==='win32'?'llama-server.exe':'llama-server'));
  }
  mtpCapability(modelName){
    const name=String(modelName||'');
    const drafterPath=this.findDrafter(name);
    if(isRaonModel(name)){
      try{this.resolveServerBinary(name);}catch(error){return {supported:false,mode:'none',specType:'',drafterPath,reason:error.message};}
      if(drafterPath)return {supported:true,mode:'dflash2',specType:'draft-dflash',defaultDraftMax:3,drafterPath,reason:'已检测到配套 DFlash2 草稿头（'+path.basename(drafterPath)+'）'};
      return {supported:false,mode:'none',specType:'',drafterPath:'',reason:'未在 models/drafters 中找到配套的 Raon-1 mini DFlash2 草稿头'};
    }
    if(drafterPath){
      const isDspark=/dspark/i.test(path.basename(drafterPath));
      const specType=isDspark?'draft-dspark':'draft-mtp';
      const defaultDraftMax=isDspark?3:2;
      return {
        supported:true,
        mode:isDspark?'dspark':'drafter',
        specType,
        defaultDraftMax,
        drafterPath,
        reason:isDspark
          ?('已检测到配套外挂 DSpark Drafter（'+path.basename(drafterPath)+'，推荐预测深度 3，已启用高熵软接受加速）')
          :('已检测到配套外挂 MTP Drafter（'+path.basename(drafterPath)+'，已启用高熵软接受加速）')
      };
    }
    if(/(gemma-?4|g4-?meromero|orion|pantheon|styletune|moonlight)/i.test(name)){
      return {supported:false,mode:'none',specType:'',drafterPath:'',reason:'Gemma 4 系列需先将配套 MTP Drafter 放入 models\\drafters\\ 后才可开启'};
    }
    if(/(inkling[-_]?2[-_]?mini|minimax)/i.test(name)){
      return {supported:false,mode:'none',specType:'',drafterPath:'',reason:'Inkling-2-Mini / MiniMax 系列需先将配套 DSpark Drafter 放入 models\\drafters\\ 后才可开启'};
    }
    if(this.hasNativeMtp(name)){
      const defaultDraftMax=/qwen[-_]?(?:3[._]6|4)/i.test(name)?2:1;
      return {supported:true,mode:'native',specType:'draft-mtp',defaultDraftMax,drafterPath:'',reason:`已检测到模型内置 MTP 投机解码权重（推荐预测深度 ${defaultDraftMax}，已启用高熵软接受加速）`};
    }
    return {supported:false,mode:'none',specType:'',drafterPath:'',reason:'当前 GGUF 文件不含内置 MTP 权重且无外挂 Drafter'};
  }
  findDrafter(modelName){
    const dir=path.join(this.root,'models','drafters');
    if(!fs.existsSync(dir))return '';
    const lower=String(modelName||'').toLowerCase();
    const files=fs.readdirSync(dir).filter(f=>/\.gguf$/i.test(f));
    if(/(gemma-?4|g4-?meromero|orion|pantheon|styletune|moonlight).*26b.*a4b/i.test(lower)){
      const hit=files.find(f=>/26b.*a4b/i.test(f)&&/mtp|assistant/i.test(f));
      if(hit)return path.join(dir,hit);
    }
    if(/gemma[-_]?4.*12b/i.test(lower)){
      const hit=files.find(f=>/gemma[-_]?4.*12b|12b.*gemma[-_]?4/i.test(f)&&/mtp|assistant|draft/i.test(f))
        ||files.find(f=>/12b/i.test(f)&&/mtp|assistant/i.test(f));
      if(hit)return path.join(dir,hit);
    }
    if(isRaonModel(lower)){
      const hit=files.find(f=>/^raon[-_ ]1[-_ ]mini[-_ ]dflash2[-_ ].*\.gguf$/i.test(f));
      return hit?path.join(dir,hit):'';
    }
    if(/inkling[-_]?2[-_]?mini/i.test(lower)){
      const hit=files.find(f=>/dspark/i.test(f)&&/inkling[-_]?2[-_]?mini/i.test(f))
        ||files.find(f=>/inkling[-_]?2[-_]?mini/i.test(f)&&/draft|mtp/i.test(f));
      if(hit)return path.join(dir,hit);
    }
    if(/qwen[-_]?4.*35b/i.test(lower)){
      const hit=files.find(f=>/qwen[-_]?4/i.test(f)&&/mtp|draft/i.test(f));
      if(hit)return path.join(dir,hit);
    }
    if(/minimax/i.test(lower)){
      const hit=files.find(f=>/dspark/i.test(f)&&/minimax/i.test(f))
        ||files.find(f=>/minimax/i.test(f)&&/draft|mtp/i.test(f));
      if(hit)return path.join(dir,hit);
    }
    return '';
  }
  buildServerArgs(model,projector='',loraFile='',cvecFile=''){
    const cap=this.mtpCapability(this.config.model);
    const specArgs=[];
    if(this.config.mtpEnabled&&cap.supported&&!(projector&&cap.mode==='native')){
      if(cap.drafterPath){
        specArgs.push('--model-draft',cap.drafterPath);
        if(['dspark','dflash2'].includes(cap.mode))specArgs.push('-ngld',String(this.config.gpuLayers??99));
        if(cap.mode==='dflash2')specArgs.push('--spec-draft-sampling','probabilistic');
      }
      const draftMax=this.config.mtpDraftMax||cap.defaultDraftMax||1;
      specArgs.push('--spec-type',cap.specType||'draft-mtp','--spec-draft-n-max',String(draftMax));
    }
    const project=this.config.controlVectorEnabled&&cvecFile&&this.config.controlVectorMode==='project';
    const projectionArgs=project?['--cvec-mode','project']:[];
    if(project&&/qwen4-35b-a3b-cvec-nht\.gguf$/i.test(cvecFile))projectionArgs.push('--control-vector-layer-range','1','39');
    const ctxSize=Number(this.config.context)||16384;
    return ['-m',model,...projectionArgs,'--host','127.0.0.1','--port',String(this.config.port),'--parallel','1','--cont-batching','-c',String(ctxSize),'-ngl',String(this.config.gpuLayers??99),...(this.hasLazyEmbeddingTable(this.config.model)?['--load-mode','none','--lazy-mode','on','-ot','(per_layer_token_embd|ple_ngram_embd)=CPU']:[]),'-b',String(Math.max(2048,(Number(this.config.ubatchSize)||512)*2)),'-ub',String(this.config.ubatchSize||512),'--cache-reuse','256',...kvLaunchArgs(model,ctxSize,this.config),...specArgs,'--min-p','0.05',...(projector?['--mmproj',path.join(this.root,'models',projector)]:[]),...(loraFile?(Math.abs((Number(this.config.loraScale)||1)-1)>0.001?['--lora-scaled',loraFile,String(Number(this.config.loraScale)||1)]:['--lora',loraFile]):[]),...(this.config.controlVectorEnabled&&cvecFile?(Math.abs((Number(this.config.controlVectorScale??1))-1)>0.001?['--control-vector-scaled',cvecFile,String(Number(this.config.controlVectorScale??1))]:['--control-vector',cvecFile]):[]),'--no-warmup','--alias','local-qwen3','--jinja','--reasoning-format','auto','--reasoning','auto','--reasoning-budget','-1','--no-reasoning-preserve'];
  }
  buildServerEnv(){
    return {
      ...process.env,
      LLAMA_SPEC_SOFT_GAMMA:String(this.config.softAcceptGamma),
      LLAMA_SPEC_SOFT_PMAX:'0.75',
      LLAMA_SPEC_SOFT_MINP:'0.05'
    };
  }
  // Keep logical args portable. Resolve the engine-specific CLI only before spawn.
  async launchArgs(bin,args,readHelp=execFile){
    if(!args.some(x=>x==='--control-vector-scaled'||x==='--lora-scaled'||x==='--cvec-mode'))return args;
    const help=await new Promise((resolve,reject)=>readHelp(bin,['--help'],{windowsHide:true,timeout:10000},(err,out,stderr)=>err?reject(err):resolve(out+'\n'+stderr)));
    if(args.includes('--cvec-mode')&&!/--cvec-mode\b[^\n]*project/i.test(help))throw Error('引擎不支持正交投影，请安装支持 --cvec-mode project 的 llama-server，或切回加法。');
    const argv=[...args];
    for(const flag of ['--control-vector-scaled','--lora-scaled']){
      const i=argv.indexOf(flag);
      if(i<0)continue;
      const usage=help.split(/\r?\n/).find(line=>line.includes(flag));
      if(!usage)throw Error('引擎不支持 '+flag);
      if(!/(?:FNAME|FILE|PATH):SCALE/i.test(usage))continue;
      const file=path.relative(this.root,argv[i+1]);
      if(/[,:]/.test(file))throw Error('缩放参数的文件名不能含逗号或冒号');
      argv.splice(i+1,2,file+':'+argv[i+2]);
    }
    return argv;
  }
  async start(){
    if(this.starting)return this.starting;
    this.starting=this.startOnce();
    try{return await this.starting;}finally{this.starting=null;}
  }
  async startOnce() {
    if(this.child)return {starting:true};
    const state=await this.health();
    if(state.online)throw Error('端口已有推理服务。请先停止原服务，或选择其他端口。');
    const model=path.join(this.root,'models',this.config.model);
    if(!fs.existsSync(model))throw Error('模型文件不存在，请先导入或下载');
    const shardM=String(this.config.model||'').match(/^(.*)-00001-of-(\d{5})\.gguf$/i);
    if(shardM){
      const totalShards=Number(shardM[2]);
      for(let si=2;si<=totalShards;si++){
        const sib=`${shardM[1]}-${String(si).padStart(5,'0')}-of-${shardM[2]}.gguf`;
        if(!fs.existsSync(path.join(this.root,'models',sib)))throw Error(`分片模型不完整，缺少配套文件：${sib}`);
      }
    }
    this.log='';
    const projector=this.config.visionEnabled?this.resolveVisionProjector():'';
    const visionNotice=this.config.visionEnabled&&!projector?'当前模型无匹配视觉投影，已按纯文本启动':'';
    if(visionNotice)this.log=visionNotice+'\n';
    const loraFile=this.config.lora?path.join(this.lorasDir,this.config.lora):'';
    if(loraFile&&!fs.existsSync(loraFile))throw Error('LoRA 文件不存在：'+this.config.lora);
    const cvecFile=(this.config.controlVectorEnabled&&this.config.controlVector)?path.join(this.controlVectorsDir,this.config.controlVector):'';
    if(cvecFile&&!fs.existsSync(cvecFile))throw Error('控制向量文件不存在：'+this.config.controlVector);
    const llamaBin=this.resolveServerBinary();
    const argv=await this.launchArgs(llamaBin,this.buildServerArgs(model,projector,loraFile,cvecFile));
    const arg=flag=>argv[argv.indexOf(flag)+1];
    this.kvNotice=arg('--flash-attn')==='off'
      ? 'Flash Attention 已关闭，跳过 KV 量化，使用引擎默认缓存格式。'
      : 'KV Cache K='+arg('--cache-type-k')+' V='+arg('--cache-type-v')+' ctx='+arg('-c');
    const child=spawn(llamaBin,argv,{windowsHide:true,cwd:this.root,env:this.buildServerEnv()});
    this.child=child;
    const log=data=>{this.log=(this.log+data.toString()).slice(-24000);};
    child.stdout.on('data',log);child.stderr.on('data',log);
    child.on('error',e=>{log(e.message);this.child=null;});child.on('exit',()=>{if(this.child===child)this.child=null;});
    this.scheduleBackgroundWarmup(child);
    return {starting:true,visionNotice};
  }
  scheduleBackgroundWarmup(child){
    const port=this.config.port;
    (async()=>{
      const end=Date.now()+300000;
      while(Date.now()<end&&this.child===child){
        try{
          const r=await fetch(`http://127.0.0.1:${port}/health`,{signal:AbortSignal.timeout(800)});
          if(r.ok){
            if(this.child!==child)return;
            // Compile Vulkan compute pipeline in background while user is typing (1-token micro-ping)
            await fetch(`http://127.0.0.1:${port}/v1/chat/completions`,{
              method:'POST',
              headers:{'content-type':'application/json'},
              body:JSON.stringify({model:'local-qwen3',messages:[{role:'user',content:'.'}],max_tokens:1,stream:false,cache_prompt:true,...require('./generation-options.cjs').localNoThinkPayload(this.config.model)}),
              signal:AbortSignal.timeout(15000)
            }).catch(()=>{});
            return;
          }
        }catch{}
        await new Promise(r=>setTimeout(r,500));
      }
    })().catch(()=>{});
  }
  async stop() {
    if(this.starting)await this.starting.catch(()=>{});
    const child=this.child;if(!child)return {stopped:true};
    const pid=child.pid;
    await new Promise(resolve=>{
      let settled=false;
      const done=()=>{if(settled)return;settled=true;clearTimeout(timer);clearTimeout(hardTimer);resolve();};
      const timer=setTimeout(()=>{
        try{child.kill('SIGKILL');}catch{}
        if(process.platform==='win32'&&pid){
          try{spawn('taskkill',['/PID',String(pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});}catch{}
        }
      },800);
      const hardTimer=setTimeout(done,3000);
      child.once('exit',done);
      try{child.kill();}catch{done();}
    });
    if(this.child===child)this.child=null;
    return {stopped:true};
  }
  async ensureReady(signal){
    const end=Date.now()+300000;
    while(Date.now()<end){
      if(signal?.aborted)throw Error('已停止');
      const s=await this.health();
      if(s.online)return;
      if(!s.owned){
        const tail=String(this.log||'').trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' | ').slice(0,220);
        throw Error('本地模型启动失败或已退出'+(tail?'：'+tail:'，请打开模型管理查看运行日志'));
      }
      await new Promise(r=>setTimeout(r,300));
    }
    throw Error('模型加载超时（超过 300 秒），请打开模型管理查看运行日志');
  }
  async download(raw) {
    const url=new URL(raw);
    if(url.protocol!=='https:')throw Error('请输入 HTTPS 模型下载地址');
    const filename=decodeURIComponent(url.pathname.split('/').pop());
    if(!filename.endsWith('.gguf')||path.basename(filename)!==filename)throw Error('链接必须指向一个 .gguf 文件');
    fs.mkdirSync(path.join(this.root,'models'),{recursive:true});
    const target=path.join(this.root,'models',filename);
    if(fs.existsSync(target))throw Error('同名模型已存在');
    if([...this.jobs.values()].some(j=>j.name===filename&&j.status==='downloading'))throw Error('该模型正在下载');
    const id=require('node:crypto').randomUUID(),controller=new AbortController();
    const job={id,name:filename,status:'downloading',received:0,total:0,controller};this.jobs.set(id,job);
    this.transfer(url,target,job).catch(e=>{job.status=controller.signal.aborted?'cancelled':'failed';job.error=e.message;fs.rmSync(target+'.part',{force:true});});
    return {id};
  }
  async transfer(url,target,job) {
    let netFetch=null;try{const el=require('electron');if(el&&el.net&&typeof el.net.fetch==='function')netFetch=el.net.fetch.bind(el.net);}catch{}
    const r=await (netFetch?netFetch(url,{signal:job.controller.signal}):fetch(url,{signal:job.controller.signal}));if(!r.ok)throw Error(`下载失败：HTTP ${r.status}`);
    job.total=Number(r.headers.get('content-length')||0);
    const output=fs.createWriteStream(target+'.part');
    try {
      const counter=new Transform({transform(chunk,encoding,callback){job.received+=chunk.length;callback(null,chunk);}});
      await pipeline(Readable.fromWeb(r.body),counter,output,{signal:job.controller.signal});
      if(job.total&&!r.headers.get('content-encoding')&&job.received!==job.total)throw Error('模型下载长度不符');
      const handle=fs.openSync(target+'.part','r');const magic=Buffer.alloc(4);fs.readSync(handle,magic,0,4,0);fs.closeSync(handle);
      if(magic.toString()!=='GGUF')throw Error('下载内容不是有效的 GGUF 文件');
      fs.renameSync(target+'.part',target);this.inventory=null;job.status='completed';
    } catch(e){output.destroy();throw e;}
  }
  dispose(){for(const job of this.jobs.values())if(job.status==='downloading')job.controller.abort();const child=this.child;this.child=null;if(child){const pid=child.pid;try{child.kill();}catch{}if(process.platform==='win32'&&pid){try{spawn('taskkill',['/PID',String(pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});}catch{}}}}
}
module.exports={Runtime,modelSignature,isLoraCompatible,isControlVectorCompatible,isSplitNonFirstShard,isVisionProjectorFile};
