function localReasoningBudget(config){const level=Number(config.reasoningLevel||0),maximum=Number(config.maxTokens||2048);return Math.max(0,Math.min([0,512,2048,8192][level]||0,Math.floor(maximum*.75)));}
const {profile}=require('./model-profile.cjs');
function usesEffortOnlyThinking(modelName=''){return profile(modelName).thinking==='effort';}
function usesExtendedEffort(modelName=''){return profile(modelName).thinking==='extended';}
const isQwen4Model=usesExtendedEffort; // Existing consumers
function templateEffort(model,level){
  const levels=profile(model).efforts;
  if(!levels)return;
  const effort=levels[level]||levels[0];
  if(['none','off'].includes(levels[0]))return {
    chat_template_kwargs:{enable_thinking:effort!==levels[0],reasoning_effort:effort},
    reasoning_effort:effort,...(levels[0]==='off'?{reasoning_budget_tokens:0}:{})
  };
  return {chat_template_kwargs:{reasoning_effort:effort}};
}
function localNoThinkPayload(modelName=''){
  const declared=templateEffort(modelName,0);
  if(declared)return declared;
  if(usesEffortOnlyThinking(modelName))return {chat_template_kwargs:{enable_thinking:false,reasoning_effort:'none'},reasoning_effort:'none'};
  if(usesExtendedEffort(modelName))return {chat_template_kwargs:{enable_thinking:false,reasoning_effort:'off'},reasoning_effort:'off',reasoning_budget_tokens:0};
  return {chat_template_kwargs:{enable_thinking:false},reasoning_budget_tokens:0};
}
function defaultPresencePenalty(){
  return 0;
}
function generationOptions(config,providerId,modelName='',opts={}){
  const local=providerId==='local',level=Number(config.reasoningLevel||0),reasoning=!!config.reasoningProviders?.[providerId];
  const result={max_tokens:Number(config.maxTokens||2048)};
  if(local||!reasoning){result.temperature=Number(config.temperature??.7);result.top_p=Number(config.topP??.95);}
  if(local){
    result.min_p=Number(config.minP??.05);
    result.repeat_penalty=Number(config.repeatPenalty??1.0);
    result.repeat_last_n=256;
    result.xtc_probability=Number(config.xtcProbability??0);
    result.xtc_threshold=Number(config.xtcThreshold??.1);
    result.presence_penalty=Number.isFinite(Number(config.presencePenalty))?Number(config.presencePenalty):defaultPresencePenalty(modelName,!!opts?.hasTools);
    const declared=templateEffort(modelName,level);
    if(declared){
      if(level>0&&declared.reasoning_budget_tokens===0)declared.reasoning_budget_tokens=localReasoningBudget(config);
      return Object.assign(result,declared);
    }
    const budget=localReasoningBudget(config);
    const effortOnly=usesEffortOnlyThinking(modelName);
    const extended=usesExtendedEffort(modelName);
    const offEffort=effortOnly?'none':'off';
    const effortLevels=extended?[offEffort,'low','high','xhigh']:[offEffort,'low','medium','high'];
    const effort=effortLevels[level]||offEffort;
    result.chat_template_kwargs={enable_thinking:level>0,reasoning_effort:effort};
    result.reasoning_effort=effort;
    if(!effortOnly)result.reasoning_budget_tokens=budget;
  }
  else if(/^gemini-/i.test(modelName)){
    // Omitting effort restores Gemini's default thinking, even when our UI says off.
    result.reasoning_effort=level>0?['','low','medium','high'][level]:/^gemini-2\.5-/i.test(modelName)?'none':'low';
  }
  else if(reasoning&&level>0)result.reasoning_effort=['','low','medium','high'][level];
  return result;
}
function validatePreferences(value){
  if(value.autoCompact!==undefined&&typeof value.autoCompact!=='boolean')throw Error('无效的自动压缩设置');
  if(value.mobileServerEnabled!==undefined&&typeof value.mobileServerEnabled!=='boolean')throw Error('无效的手机访问开关');
  if(value.kbDirs!==undefined&&typeof value.kbDirs!=='string')throw Error('无效的知识库目录配置');
  if(value.providerContexts!==undefined)for(const limit of Object.values(value.providerContexts))if(!Number.isInteger(limit)||limit<512||limit>2097152)throw Error('模型服务上下文窗口应为 512–2097152 tokens');
  const bounds={temperature:[0,2],maxTokens:[1,131072],topP:[0,1],minP:[0,1],repeatPenalty:[1,2],presencePenalty:[0,2],xtcProbability:[0,1],xtcThreshold:[0,.5],reasoningLevel:[0,3],fontSize:[12,20],uiFontSize:[12,18],chatWidth:[640,1200],cornerRadius:[4,20],sdClipSkip:[1,12],sdSteps:[0,50],sdCfgScale:[0,15]};
  for(const [key,[min,max]]of Object.entries(bounds))if(value[key]!==undefined&&(!Number.isFinite(+value[key])||+value[key]<min||+value[key]>max))throw Error('参数超出范围：'+key);
  for(const key of ['maxTokens','reasoningLevel','fontSize','uiFontSize','chatWidth','cornerRadius','sdClipSkip','sdSteps'])if(value[key]!==undefined&&!Number.isInteger(+value[key]))throw Error('参数应为整数：'+key);
  for(const key of ['accentColor','backgroundColor'])if(value[key]!==undefined&&!/^#[0-9a-f]{6}$/i.test(value[key]))throw Error('请选择有效的颜色');
  if(value.themeMode!==undefined&&!['dark','light','system'].includes(value.themeMode))throw Error('无效的界面模式');
  if(value.language!==undefined&&!['zh-CN','en'].includes(value.language))throw Error('无效的界面语言');
  if(value.density!==undefined&&!['comfortable','compact'].includes(value.density))throw Error('无效的侧栏密度');
  if(value.themePreset!==undefined&&!['','claude-cream','claude-warm','claude-dark','atelier-paper','atelier-obsidian','studio-dark','sakura-mist','jade-bamboo','sunset-amber','cyber-neon'].includes(value.themePreset))throw Error('无效的配色预设');
  if(value.activeGenerationPreset!==undefined&&typeof value.activeGenerationPreset!=='string')throw Error('无效的预设标识');
  if(value.generationPresets!==undefined){
    if(!Array.isArray(value.generationPresets)||value.generationPresets.length>50)throw Error('预设数量不能超过 50 个');
    for(const preset of value.generationPresets){
      if(!preset||typeof preset!=='object'||typeof preset.id!=='string'||!preset.id)throw Error('预设格式无效');
      const name=String(preset.name||'').trim();if(!name||name.length>40)throw Error('预设名称应为 1–40 个字符');
      for(const [key,[min,max]]of Object.entries({temperature:[0,2],maxTokens:[1,131072],topP:[0,1],minP:[0,1],repeatPenalty:[1,2],presencePenalty:[0,2],xtcProbability:[0,1],xtcThreshold:[0,.5],reasoningLevel:[0,3]})){
        if(preset[key]!==undefined&&(!Number.isFinite(+preset[key])||+preset[key]<min||+preset[key]>max))throw Error('预设参数超出范围：'+key);
      }
      for(const key of ['maxTokens','reasoningLevel'])if(preset[key]!==undefined&&!Number.isInteger(+preset[key]))throw Error('预设参数应为整数：'+key);
    }
  }
  if(value.searchProvider!==undefined&&!['builtin','tavily','bocha'].includes(value.searchProvider))throw Error('无效的搜索引擎选项');
  if(value.searchApiKey!==undefined&&typeof value.searchApiKey!=='string')throw Error('搜索 API Key 格式无效');
  if(value.builtinTools!==undefined){
    if(!value.builtinTools||typeof value.builtinTools!=="object"||Array.isArray(value.builtinTools))throw Error("内置工具配置无效");
    for(const [key,v] of Object.entries(value.builtinTools)){
      if(key==='mode'){
        if(!['execute','readonly'].includes(v))throw Error('工具模式无效');
      }else if(key==='sd_speed_lora'){
        if(!['dmd2','hyper'].includes(v))throw Error('加速 LoRA 无效');
      }else if(key==='sd_style_lora'){
        if(typeof v!=='string'||v.length>256)throw Error('画风 LoRA 无效');
      }else if(key==='sd_style_weight'){
        if(!Number.isFinite(v))throw Error('画风 LoRA 权重无效');
      }else if(typeof v!=='boolean')throw Error('内置工具开关必须为布尔值');
    }
  }
  if(value.plugins!==undefined){
    if(!Array.isArray(value.plugins)||value.plugins.length>100)throw Error('插件数量不能超过 100 个');
    for(const item of value.plugins){
      if(!item||typeof item!=='object'||typeof item.id!=='string'||!item.id)throw Error('插件配置格式无效');
      const name=String(item.name||'').trim();if(!name||name.length>60)throw Error('插件名称应为 1–60 个字符');
      if(!['stdio','http'].includes(item.type))throw Error('插件接入方式无效');
      const target=String(item.target||'').trim();if(!target||target.length>500)throw Error('请填写有效的命令或服务地址');
    }
  }
}
module.exports={generationOptions,localReasoningBudget,validatePreferences,defaultPresencePenalty,usesEffortOnlyThinking,isQwen4Model,localNoThinkPayload};
