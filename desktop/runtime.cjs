const arc=require('./arc-profile.cjs');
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
  else if(/gemma[-_]?4|dark-craving-26b-a4b-v3\.0/.test(s))family='gemma4';
  else if(/gpt[-_]?oss/.test(s))family='gpt-oss';
  else if(/ornith[-_]?1[._]5/.test(s))family='ornith1.5';
  else if(/glm[-_]?4[._]7/.test(s))family='glm4.7';
  else if(/inkling[-_]?2[-_]?mini/.test(s))family='inkling2-mini';
  else if(/minimax/.test(s))family='minimax';
  const size=(s.match(/(?:^|[^a-z0-9])(\d+(?:\.\d+)?b)(?:[^a-z0-9]|$)/)||[])[1]||'';
  const moe=(s.match(/(?:^|[^a-z0-9])(a\d+b)(?:[^a-z0-9]|$)/)||[])[1]||'';
  return {family,size,moe};
}
const STEM_FILE='qwen4_stem_rft_v4.gguf';
function isQwen4A3B(model){
  const {size,moe}=modelSignature(model);
  return /qwen[-_ ]?4(?![0-9]|\.\d)/i.test(model)&&(!size||size==='35b')&&(!moe||moe==='a3b');
}
function isLoraCompatible(modelName,loraName){
  if(loraName===STEM_FILE)return isQwen4A3B(modelName);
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

const idleChoices=[0,5,10,15,30,60];
function memorySettings(config){
  return {
    memorySaver:config.memorySaver!==false,
    idleMinutes:idleChoices.includes(config.idleMinutes)?config.idleMinutes:15
  };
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
    const fallback={model:'Qwen3-0.6B-Q8_0.gguf',context:16384,gpuLayers:99,gpuPercent:100,port:1234,autoStart:false,lora:'',loraAdapters:{},loraScale:1,loraScales:{},controlVector:'',controlVectorEnabled:false,controlVectorScale:1,controlVectors:{},controlVectorMode:'add',controlVectorModes:{},controlVectorScales:{},controlVectorEnabledModels:{},mtpEnabled:false,mtpModels:{},mtpDraftMaxModels:{},mtpDraftMax:1,softAcceptGamma:0.35,ubatchSize:512};
    let parsed=null;
    if(fs.existsSync(this.configFile)){
      const raw=fs.readFileSync(this.configFile,'utf8');
      try{parsed=JSON.parse(raw.replace(/(?:\\n)+\s*$/,''));this.config={...fallback,...parsed};}
      catch(error){this.config=fallback;this.log='本地模型配置文件无法读取，已跳过自动启动。打开模型管理检查配置。\n'+error.message;}
    }else this.config=fallback;
    // Old NHT presets were created for a different vector operation. Keep the
    // selected file and strength, but require an explicit opt-in on this engine.
    const cfg=this.config;
    Object.assign(cfg,kvSettings(cfg),memorySettings(cfg));
    for(const [model,file] of Object.entries(cfg.controlVectors||{})){
      // Old mixed sliders stored positive NHT as negative addition.
      const oldScale=cfg.controlVectorScales?.[model];
      if(cfg.blendVectors?.[model]&&cfg.nhtConfirmed?.[model]&&cfg.controlVectorModes?.[model]==='add'&&
         /qwen4-35b-a3b-cvec-nht\.gguf$/i.test(file)&&oldScale<0&&oldScale>=-1){
        cfg.controlVectorModes[model]='project';
        cfg.controlVectorScales[model]=-oldScale;
        if(model===cfg.model)Object.assign(cfg,{controlVectorMode:'project',controlVectorScale:-oldScale});
      }
      if(cfg.controlVectorModes?.[model]==='project'||!/qwen4-35b-a3b-cvec-nht\.gguf$/i.test(file)||cfg.nhtConfirmed?.[model]||Math.abs(cfg.controlVectorScales?.[model]??1)<0.5)continue;
      cfg.controlVectorEnabledModels[model]=false;
      if(model===cfg.model)cfg.controlVectorEnabled=false;
    }
    if(this.config.lora===STEM_FILE)this.config.lora='';
    const gamma=this.config.softAcceptGamma;
    this.config.softAcceptGamma=Number.isFinite(gamma)&&gamma>=0&&gamma<=0.5?Math.round(gamma*100)/100:0.35;
    const initCap=this.mtpCapability(this.config.model);
    if(!initCap.supported)this.config.mtpEnabled=false;
    else if(this.config.mtpModels?.[this.config.model]===undefined){
      this.config.mtpEnabled=true;
      if((parsed?.mtpDraftMax===undefined||initCap.mode==='dflash2')&&initCap.defaultDraftMax)this.config.mtpDraftMax=initCap.defaultDraftMax;
    }
  }
  enabledVisionProjector(model=this.config.model){
    return this.config.visionByModel?.[model]===true?this.resolveVisionProjector(model):'';
  }
  resolveVisionProjector(model=this.config.model,config=this.config,files=this.visionModels()){
    if(config.visionByModel?.[model]===false)return '';
    return this.matchVisionProjector(model,config,files);
  }
  matchVisionProjector(model,config,files){
    if(!model)return '';
    const signature=name=>{
      const {size,moe}=modelSignature(name);
      const family=name.toLowerCase().match(/(?:qwen|gemma)[-_ ]?\d+(?:[._]\d+)?|inkling[-_ ]?2[-_ ]?mini|raon[-_ ]?1[-_ ]?mini/)?.[0]
        .replace(/(\d)_(\d)/g,'$1.$2').replace(/[-_ ]/g,'');
      return {family,size,moe};
    };
    const stem=model.replace(/(?:-00001-of-\d+)?\.gguf$/i,'').toLowerCase();
    const target=signature(model);
    const mapped=config.visionProjectors?.[model];
    let best='',score=0;
    for(const {name,size} of files){
      if(!size)continue;
      const other=signature(name);
      const darkVision=/^dark-craving-26b-a4b-v3\.0[.-]/i.test(model)
        &&/^mmproj-dark-craving-26b-v3\.0-bf16\.gguf$/i.test(name);
      const exact=name.toLowerCase().replace(/^mmproj[-_.]/,'').replace(/\.gguf$/,'')===stem;
      if(target.family&&other.family&&target.family!==other.family)continue;
      if(target.size&&other.size&&target.size!==other.size)continue;
      if(target.moe&&other.moe&&target.moe!==other.moe)continue;
      const same=target.family&&target.family===other.family&&target.size===other.size&&target.moe===other.moe
        &&(target.size||target.family.endsWith('mini'));
      const rank=exact||darkVision?4:name===mapped?3:same?2:0;
      if(rank>score){best=name;score=rank;}
    }
    return best;
  }
  stemSettings(model=this.config.model){
    if(!isQwen4A3B(model)||!fs.existsSync(path.join(this.lorasDir,STEM_FILE)))return null;
    const pref=this.config.stemModels?.[model];
    return {enabled:pref?.enabled!==false,scale:Number.isFinite(pref?.scale)&&pref.scale>0&&pref.scale<=1?pref.scale:0.5};
  }
  stemPreferences(model,{enabled,scale}){
    if(!this.stemSettings(model)||typeof enabled!=='boolean'||!Number.isFinite(scale)||scale<=0||scale>1)throw Error('Invalid STEM settings');
    return {...this.config.stemModels,[model]:{enabled,scale}};
  }
  saveStem(model,stem){
    if(!this.models().some(m=>m.name===model))throw Error('Unknown STEM model');
    this.persistConfig({...this.config,stemModels:this.stemPreferences(model,stem)});
  }
  async prepareStemTurn(hasImage,signal){
    const child=this.child,stem=this.activeStem;
    if(!child||!stem||stem.child!==child)return;
    const url='http://127.0.0.1:'+stem.port+'/lora-adapters';
    // The server queues adapter changes behind the first Vulkan warmup.
    const timeout=AbortSignal.timeout(300000);
    const options={signal:signal?AbortSignal.any([signal,timeout]):timeout};
    // A POST implicitly disables omitted adapters. Preserve any manually mounted LoRA.
    let adapters=[{id:0,scale:stem.scale,path:STEM_FILE}];
    if(stem.multiple){
      const current=await fetch(url,options);
      if(!current.ok)throw Error('STEM LoRA GET HTTP '+current.status);
      adapters=await current.json();
    }
    const target=adapters.find(a=>path.basename(a.path)===STEM_FILE);
    if(!target||child!==this.child)throw Error('STEM LoRA adapter unavailable');
    const body=adapters.map(({id,scale})=>({id,scale:id===target.id?(hasImage?0:stem.scale):scale}));
    const res=await fetch(url,{...options,method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    if(!res.ok)throw Error('STEM LoRA POST HTTP '+res.status);
    await res.text();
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
    if(path.basename(next.model)!==next.model||!/\.gguf$/i.test(next.model))throw Error('请选择模型库中的 GGUF 文件');
    if(value.vision!==undefined){
      if(typeof value.vision!=='boolean')throw Error('Invalid vision setting');
      next.visionByModel={...this.config.visionByModel,[next.model]:value.vision};
      delete next.vision;
    }
    delete next.visionEnabled;
    delete next.mmproj;
    if(modelChanged&&value.lora===undefined){
      const remembered=next.loraAdapters?.[next.model];
      if(remembered!==undefined)next.lora=remembered&&fs.existsSync(path.join(this.lorasDir,remembered))&&isLoraCompatible(next.model,remembered)?remembered:'';
      else if(next.lora&&!isLoraCompatible(next.model,next.lora))next.lora='';
    }
    if(value.stem!==undefined){
      next.stemModels=this.stemPreferences(next.model,value.stem);
      delete next.stem;
    }
    if(next.lora===STEM_FILE)next.lora='';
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
      else next.controlVector='';
    }
    if(next.controlVector){
      if(path.basename(next.controlVector)!==next.controlVector||!next.controlVector.endsWith('.gguf'))throw Error('请选择 control_vectors 目录中的 GGUF 格式控制向量文件');
      if(!fs.existsSync(path.join(this.controlVectorsDir,next.controlVector)))throw Error('控制向量文件不存在：'+next.controlVector);
      if(!isControlVectorCompatible(next.model,next.controlVector))throw Error(`控制向量「${next.controlVector}」与当前底座「${next.model}」不匹配，请更换同源控制向量或先取消挂载`);
    }else next.controlVector='';
    if(value.controlVector!==undefined||modelChanged)next.controlVectors[next.model]=next.controlVector;
    if(modelChanged&&value.controlVectorScale===undefined)next.controlVectorScale=next.controlVectorScales[next.model]??1;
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
    if(!idleChoices.includes(next.idleMinutes)||typeof next.memorySaver!=='boolean')throw Error('Invalid memory settings');
    Object.assign(next,kvSettings(next));
    return this.persistConfig(next);
  }
  persistConfig(next) {
    fs.writeFileSync(this.configFile,JSON.stringify(next,null,2));this.config=next;this.inventory=null;return next;
  }
  models() {
    const dir=path.join(this.root,'models');
    if(!fs.existsSync(dir))return [];
    return fs.readdirSync(dir).filter(n=>/\.gguf$/i.test(n)&&!isSplitNonFirstShard(n)&&!isVisionProjectorFile(n)).map(name=>({name,size:this.resolveModelShardPaths(name).reduce((sum,file)=>sum+fs.statSync(file).size,0)}));
  }
  visionModels() {
    const dir=path.join(this.root,'models');
    if(!fs.existsSync(dir))return [];
    return fs.readdirSync(dir).filter(n=>n.endsWith('.gguf')&&isVisionProjectorFile(n)).map(name=>({name,size:fs.statSync(path.join(dir,name)).size}));
  }
  loras() {
    if(!fs.existsSync(this.lorasDir))return [];
    return fs.readdirSync(this.lorasDir).filter(n=>n.endsWith('.gguf')&&n!==STEM_FILE).map(name=>({name,size:fs.statSync(path.join(this.lorasDir,name)).size,compatible:isLoraCompatible(this.config.model,name)}));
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
    if(online&&this.child&&now>=this.nextSleepCheck){
      const child=this.child;
      this.nextSleepCheck=now+15000;
      try{
        // /props is served from cached metadata while asleep. /slots would wake the model.
        const res=await fetch(`http://127.0.0.1:${this.config.port}/props`,{signal:AbortSignal.timeout(1500)});
        const props=await res.json();
        if(this.child===child&&res.ok)this.sleeping=props.is_sleeping===true;
      }catch{}
    }
    if(!this.inventory||now-this.inventory.time>2000){
      this.inventory={time:now,data:this.scanInventory()};
    }
    return {...this.inventory.data,online,loadedModel:this.child&&this.loadedBase?.child===this.child?path.basename(this.loadedBase.source):'',freeMiB:Math.floor(require('node:os').freemem()/1048576),sleeping:!!(online&&this.child&&this.sleeping),owned:!!this.child,log:(this.kvNotice?this.kvNotice+'\n':'')+this.log.slice(-14000),jobs:[...this.jobs.values()].map(({controller,...job})=>job)};
  }
  scanInventory(){
    const models=this.models(),visionModels=this.visionModels();
    const vectorModels=require('./vector-workshop.cjs').discover(this,models);
    const visionMatches=Object.fromEntries(models.map(({name})=>[name,this.matchVisionProjector(name,this.config,visionModels)]).filter(([,file])=>file));
    const visionProjectors=Object.fromEntries(Object.entries(visionMatches).filter(([name])=>this.config.visionByModel?.[name]!==false));
    const mountedVision=this.config.visionByModel?.[this.config.model]===true?visionProjectors[this.config.model]||'':'';
    const allLoras=this.loras();const modelLoraMap=Object.fromEntries(models.map(m=>[m.name,allLoras.map(l=>({...l,compatible:isLoraCompatible(m.name,l.name)}))]));const allCvecs=this.controlVectors();const modelControlVectorMap=Object.fromEntries(models.map(m=>[m.name,allCvecs.map(c=>({...c,compatible:isControlVectorCompatible(m.name,c.name)}))]));return {vectorModels,visionMatches,qwen4MemoryModels:models.map(m=>m.name).filter(isQwen4A3B),stemMap:Object.fromEntries(models.map(({name})=>[name,this.stemSettings(name)]).filter(([,v])=>v)),config:{...this.config,mmproj:mountedVision,visionProjectors,visionEnabled:!!mountedVision},models,visionModels,loras:allLoras,modelLoraMap,controlVectors:allCvecs,modelControlVectorMap,mtp:this.mtpCapability(this.config.model),modelMtpMap:Object.fromEntries(models.map(m=>[m.name,this.mtpCapability(m.name)]))};
  }
  hasNativeMtp(modelName){
    const keyName=String(modelName||'');
    const full=path.join(this.root,'models',keyName);
    return this._scanModelShards(keyName,'nativeMtp',this._mtpCache||(this._mtpCache=new Map()),view=>view.includes('mtp.')||view.includes('.nextn.')||view.includes('nextn_predict_layers'));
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
  _scanModelShards(modelName,feature,cache,matcher){
    const files=this.resolveModelShardPaths(modelName);
    if(!files.length)return false;
    const headers=files.map(arc.inspect);
    if(headers.every(Boolean))return headers.some(h=>h[feature]);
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
    return this._scanModelShards(String(modelName||''),'lazy',this._pleCache||(this._pleCache=new Map()),view=>view.includes('per_layer_token_embd')||view.includes('ple_ngram_embd'));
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
      const head=isDspark?null:arc.inspect(drafterPath);
      const defaultDraftMax=isDspark?3:(arc.compatibleHead(head)&&head.output===2?1:2);
      return {
        supported:true,
        mode:isDspark?'dspark':'drafter',
        specType,
        defaultDraftMax,
        drafterPath,
        reason:isDspark
          ?('已检测到配套外挂 DSpark Drafter（'+path.basename(drafterPath)+'，推荐预测深度 3，已启用高熵软接受加速）')
          :('已检测到配套外挂 MTP Drafter（'+path.basename(drafterPath)+'，推荐预测深度 '+defaultDraftMax+'，已启用高熵软接受加速）')
      };
    }
    if(/(gemma-?4|g4-?meromero|orion|pantheon|styletune|moonlight|dark-craving-26b-a4b-v3\.0)/i.test(name)){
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
    if(/(gemma-?4|g4-?meromero|orion|pantheon|styletune|moonlight|dark-craving).*26b.*a4b/i.test(lower)){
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
      const hit=files.find(f=>/^dspark-Inkling-2-Mini-BF16-mainline\.gguf$/i.test(f))
        ||files.find(f=>/dspark/i.test(f)&&/inkling[-_]?2[-_]?mini/i.test(f))
        ||files.find(f=>/inkling[-_]?2[-_]?mini/i.test(f)&&/draft|mtp/i.test(f));
      if(hit)return path.join(dir,hit);
    }
    const header=arc.inspect(path.join(this.root,'models',modelName||''));
    if(arc.standardQwen(header)){
      let other='';
      // Prefer known draft names for discovery speed, never as proof of compatibility.
      files.sort((a,b)=>Number(/qwen[-_]?4/i.test(b))-Number(/qwen[-_]?4/i.test(a)));
      for(const file of files){
        const full=path.join(dir,file),d=arc.inspect(full);
        if(!arc.compatibleHead(d))continue;
        if(d.output===2)return full;
        if(!other)other=full;
      }
      return other;
    }
    // Keep legacy discovery for models without readable metadata.
    if(!header&&/qwen[-_]?4.*35b/i.test(lower)){
      const hit=files.find(f=>/qwen[-_]?4.*35b.*full-vocab-Q4_0-tables/i.test(f)&&/mtp/i.test(f))
        ||files.find(f=>/qwen[-_]?4/i.test(f)&&/mtp|draft/i.test(f));
      if(hit)return path.join(dir,hit);
    }
    if(/minimax/i.test(lower)){
      const hit=files.find(f=>/dspark/i.test(f)&&/minimax/i.test(f))
        ||files.find(f=>/minimax/i.test(f)&&/draft|mtp/i.test(f));
      if(hit)return path.join(dir,hit);
    }
    return '';
  }
  buildServerArgs(model,projector=this.enabledVisionProjector(path.basename(model)),loraFile='',cvecFile=''){
    if(this.config.visionByModel?.[path.basename(model)]!==true)projector='';
    const cap=this.mtpCapability(this.config.model);
    const specArgs=[];
    const skipDraft=memorySettings(this.config).memorySaver&&this.config.context>65536&&(isQwen4A3B(path.basename(model))||arc.standardQwen(arc.inspect(model)));
    if(!skipDraft&&this.config.mtpEnabled&&cap.supported&&!(projector&&cap.mode==='native')){
      if(cap.drafterPath){
        specArgs.push('--model-draft',cap.drafterPath);
        if(['dspark','dflash2'].includes(cap.mode))specArgs.push('-ngld',String(this.config.gpuLayers??99));
        if(cap.mode==='dflash2')specArgs.push('--spec-draft-sampling','probabilistic');
      }
      const draftMax=this.config.mtpDraftMax||cap.defaultDraftMax||1;
      specArgs.push('--spec-type',cap.specType||'draft-mtp','--spec-draft-n-max',String(draftMax));
    }
    const project=this.config.controlVectorEnabled&&cvecFile&&this.config.controlVectorMode==='project';
    const styles=require('./vector-workshop.cjs').mixArgs(this,path.basename(model));
    const projectionArgs=project?['--cvec-mode',styles.length?'project-style':'project']:styles;
    if(project&&/qwen4-35b-a3b-cvec-nht\.gguf$/i.test(cvecFile))projectionArgs.push('--control-vector-layer-range','1','39');
    const ctxSize=Number(this.config.context)||16384;
    const {memorySaver,idleMinutes}=memorySettings(this.config);
    const requested=Number(this.config.ubatchSize)||512;
    const ubatch=memorySaver?Math.min(requested,256):requested;
    // The active slot can still reuse its prefix. Do not keep additional sessions in RAM.
    const memoryArgs=['-b',String(Math.max(2048,ubatch*2)),'-ub',String(ubatch)];
    if(memorySaver)memoryArgs.push('--cache-ram','0','--ctx-checkpoints','4');
    if(idleMinutes)memoryArgs.push('--sleep-idle-seconds',String(idleMinutes*60));
    const stem=this.stemSettings(path.basename(model));
    const stemArgs=stem?.enabled?['--lora-scaled',path.join(this.lorasDir,STEM_FILE),String(stem.scale)]:[];
    return ['-m',model,...projectionArgs,'--host','127.0.0.1','--port',String(this.config.port),'--parallel','1','--cont-batching','-c',String(ctxSize),'-ngl',String(this.config.gpuLayers??99),...(this.hasLazyEmbeddingTable(this.config.model)?['--load-mode','none','--lazy-mode','on','-ot','(per_layer_token_embd|ple_ngram_embd)=CPU']:[]),...memoryArgs,'--cache-reuse','256',...kvLaunchArgs(model,ctxSize,this.config),...specArgs,...stemArgs,'--min-p','0.05',...(projector?['--no-mmproj-offload','--mmproj',path.join(this.root,'models',projector)]:[]),...(loraFile?(Math.abs((Number(this.config.loraScale)||1)-1)>0.001?['--lora-scaled',loraFile,String(Number(this.config.loraScale)||1)]:['--lora',loraFile]):[]),...(this.config.controlVectorEnabled&&cvecFile?((project&&styles.length)||Math.abs((Number(this.config.controlVectorScale??1))-1)>0.001?['--control-vector-scaled',cvecFile,String(Number(this.config.controlVectorScale??1))]:['--control-vector',cvecFile]):[]),...(project?styles:[]),'--no-warmup','--alias','local-qwen3','--jinja','--reasoning-format','auto','--reasoning','auto','--reasoning-budget','-1','--no-reasoning-preserve'];
  }
  selectLaunch(args){
    const original=this.resolveServerBinary();
    const env={...this.buildServerEnv()};
    for(const key of Object.keys(env))if(/^PS_(ARC_EXPERT|ARC_OUTPUT|MTP_SHORT|IQ3_DOT)$/i.test(key))delete env[key];
    const arg=key=>args.includes(key)?args[args.indexOf(key)+1]:'';
    const normal={bin:original,env,accelerated:false};
    if(process.platform!=='win32'||env.LLAMA_BIN||env.PS_DISABLE_ARC==='1'||
       original!==path.join(this.root,'apps','llama','llama-server.exe')||
       !(Number(arg('-ngl'))>0)||!arg('-m')||(arg('--spec-type')&&arg('--spec-type')!=='draft-mtp'))return normal;
    const filesForModel=this.resolveModelShardPaths(path.basename(arg('-m')));
    if(!filesForModel.length||path.resolve(arg('-m'))!==path.resolve(filesForModel[0]))return normal;
    const draft=arg('--spec-type')==='draft-mtp'&&arg('--spec-draft-n-max')==='1'?arg('--model-draft'):'';
    const flags=arc.flagsFor(filesForModel,draft);
    if(!Object.keys(flags).length)return normal;
    const dir=path.join(this.root,'apps','llama_arc_qwen4');
    const files=['llama-server.exe','llama-server-impl.dll','ggml.dll','ggml-base.dll','ggml-cpu.dll',
      'ggml-vulkan.dll','llama-common.dll','llama.dll','mtmd.dll'];
    if(!files.every(f=>fs.statSync(path.join(dir,f),{throwIfNoEntry:false})?.size>0))return normal;
    // Intel Vulkan: reduce command submissions. Respect an explicit driver tuning override.
    if(!Object.keys(env).some(k=>k.toUpperCase()==='GGML_VK_MAX_NODES_PER_SUBMIT'))
      env.GGML_VK_MAX_NODES_PER_SUBMIT='256';
    return {bin:path.join(dir,files[0]),accelerated:true,
      env:{...env,...flags}};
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
    if(args.includes('--cvec-mode')&&args[args.indexOf('--cvec-mode')+1]==='project-style'&&!/--cvec-mode\b[^\n]*project-style/i.test(help))
      throw Error('引擎不支持同时使用投影和风格向量，请更新引擎 / Update the engine for combined projection and styles.');
    if(args.includes('--cvec-mode')&&!/--cvec-mode\b[^\n]*project/i.test(help))throw Error('引擎不支持正交投影，请安装支持 --cvec-mode project 的 llama-server，或切回加法。');
    const argv=[...args];
    for(const flag of ['--control-vector-scaled','--lora-scaled']){
      const i=argv.indexOf(flag);
      if(i<0)continue;
      const usage=help.split(/\r?\n/).find(line=>line.includes(flag));
      if(!usage)throw Error('引擎不支持 '+flag);
      if(!/(?:FNAME|FILE|PATH):SCALE/i.test(usage))continue;
      for(let pos=argv.lastIndexOf(flag);pos>=0;pos=pos>0?argv.lastIndexOf(flag,pos-1):-1){
        const file=path.relative(this.root,argv[pos+1]);
        if(/[,:]/.test(file))throw Error('缩放参数的文件名不能含逗号或冒号');
        argv.splice(pos+1,2,file+':'+argv[pos+2]);
      }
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
    const projector=this.enabledVisionProjector();
    const visionNotice=projector?'视觉可用（CPU）':'仅文本';
    if(visionNotice)this.log=visionNotice+'\n';
    const loraFile=this.config.lora?path.join(this.lorasDir,this.config.lora):'';
    if(loraFile&&!fs.existsSync(loraFile))throw Error('LoRA 文件不存在：'+this.config.lora);
    const cvecFile=(this.config.controlVectorEnabled&&this.config.controlVector)?path.join(this.controlVectorsDir,this.config.controlVector):'';
    if(cvecFile&&!fs.existsSync(cvecFile))throw Error('控制向量文件不存在：'+this.config.controlVector);
    const launchArgs=this.buildServerArgs(model,projector,loraFile,cvecFile);
    const {bin:llamaBin,env,accelerated}=this.selectLaunch(launchArgs);
    const argv=await this.launchArgs(llamaBin,launchArgs);
    const arg=flag=>argv[argv.indexOf(flag)+1];
    this.kvNotice=arg('--flash-attn')==='off'
      ? 'Flash Attention 已关闭，跳过 KV 量化，使用引擎默认缓存格式。'
      : 'KV Cache K='+arg('--cache-type-k')+' V='+arg('--cache-type-v')+' ctx='+arg('-c');
    this.kvNotice+=' | ub='+arg('-ub')+' | MTP/spec='+(argv.includes('--spec-type')?arg('--spec-type'):'off')+' | idle='+this.config.idleMinutes+' min';
    const mixes=launchArgs.filter(x=>x==='--control-vector-scaled').length;
    if(launchArgs.includes('project-style'))this.kvNotice+=' | Projection + Style vectors × '+(mixes-1);
    if(mixes&&!this.config.controlVectorEnabled)this.kvNotice+=' | Style vectors × '+mixes;
    if(accelerated)this.kvNotice+=' | Arc '+[env.PS_ARC_EXPERT&&'MoE',env.PS_IQ3_DOT&&'IQ3_S',env.PS_MTP_SHORT&&'MTP shortlist'].filter(Boolean).join(' + ');
    const child=spawn(llamaBin,argv,{windowsHide:true,cwd:this.root,env});
    this.child=child;
    // Snapshot the actual launch. Settings can change while this process is alive.
    this.loadedBase={child,source:model,vectorFiles:launchArgs.flatMap((arg,i)=>arg==='--control-vector-scaled'?[launchArgs[i+1]]:[]),port:Number(argv[argv.indexOf('--port')+1]),
      reusable:Number(argv[argv.indexOf('-c')+1])>=8192&&
        !argv.some(x=>/^--(?:lora|control-vector)(?:-|$)/.test(x))};
    this.sleeping=false;
    this.nextSleepCheck=this.config.idleMinutes?Date.now()+this.config.idleMinutes*60000:Infinity;
    this.activeProjector=projector;
    const stem=this.stemSettings();
    this.activeStem=stem?.enabled?{child,port:this.config.port,scale:stem.scale,multiple:!!loraFile}:null;
    const log=data=>{this.log=(this.log+data.toString()).slice(-24000);};
    child.stdout.on('data',log);child.stderr.on('data',log);
    const clear=()=>{
      if(this.child===child)this.child=null;
      if(this.loadedBase?.child===child)this.loadedBase=null;
    };
    child.on('error',e=>{log(e.message);clear();});child.on('exit',clear);
    this.scheduleBackgroundWarmup(child,argv.includes('--spec-type'));
    return {starting:true,visionNotice};
  }
  scheduleBackgroundWarmup(child,speculative=false){
    this.warmup?.abort();
    const controller=this.warmup=new AbortController();
    const {signal}=controller;
    const port=this.config.port;
    return (async()=>{
      const end=Date.now()+300000;
      while(!signal.aborted&&Date.now()<end&&this.child===child){
        try{
          const r=await fetch(`http://127.0.0.1:${port}/health`,{signal:AbortSignal.any([signal,AbortSignal.timeout(800)])});
          if(r.ok){
            if(signal.aborted||this.child!==child)return;
            // A single token never exercises draft verification. Yield to a real request.
            const response=await fetch(`http://127.0.0.1:${port}/v1/chat/completions`,{
              method:'POST',
              headers:{'content-type':'application/json'},
              body:JSON.stringify({model:'local-qwen3',messages:[{role:'user',content:speculative?'请按序号依次列出中国的所有省份，每行只写一个省名，直接输出列表，不加说明。':'.'}],max_tokens:speculative?6:1,stream:false,cache_prompt:false,...require('./generation-options.cjs').localNoThinkPayload(this.config.model)}),
              signal:AbortSignal.any([signal,AbortSignal.timeout(120000)])
            }).catch(()=>null);
            await response?.text().catch(()=>{});
            return;
          }
        }catch{}
        await new Promise(r=>setTimeout(r,500));
      }
    })().finally(()=>{if(this.warmup===controller)this.warmup=null;});
  }
  async remountVectors(model) {
    if(!this.child||this.loadedBase?.child!==this.child||this.config.model!==model||
       this.loadedBase.source!==path.join(this.root,'models',model))
      throw Error('当前挂载的模型已变化 / The loaded model has changed');
    const previous=this.child;
    await this.stop();
    if(previous.exitCode===null&&previous.signalCode===null)throw Error('模型尚未卸载 / Model still unloading');
    await this.start();
    await this.ensureReady();
  }
  async stop() {
    if(this.starting)await this.starting.catch(()=>{});
    this.warmup?.abort();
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
    if(!signal?.aborted)this.warmup?.abort();
    const end=Date.now()+300000;
    while(Date.now()<end){
      if(signal?.aborted)throw Error('已停止');
      const s=await this.health();
      if(s.online){
        if(this.child&&this.sleeping){
          const wake=AbortSignal.timeout(300000);
          const r=await fetch(`http://127.0.0.1:${this.config.port}/lora-adapters`,{signal:signal?AbortSignal.any([wake,signal]):wake});
          if(!r.ok)throw Error('模型唤醒失败 HTTP '+r.status);
          await r.text();
          this.sleeping=false;
        }
        return;
      }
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
    if(!/\.gguf$/i.test(filename)||path.basename(filename)!==filename)throw Error('链接必须指向一个 .gguf 文件');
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
