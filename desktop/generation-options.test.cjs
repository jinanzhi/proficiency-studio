const {test}=require('node:test');const assert=require('node:assert/strict');
const {generationOptions,localReasoningBudget,validatePreferences,localNoThinkPayload}=require('./generation-options.cjs');

test('Gemini off sends an explicit compatible thinking effort instead of server defaults',()=>{
  assert.equal(generationOptions({reasoningLevel:0},'cloud','gemini-flash-latest').reasoning_effort,'low');
  assert.equal(generationOptions({reasoningLevel:0},'cloud','gemini-2.5-flash').reasoning_effort,'none');
  assert.equal(generationOptions({reasoningLevel:3},'cloud','gemini-flash-latest').reasoning_effort,'high');
  assert.equal(generationOptions({reasoningLevel:0},'cloud','other-model').reasoning_effort,undefined);
});
test('云端只对明确启用思考支持的服务发送正确的推理档位',()=>{
  const p={reasoningLevel:3,reasoningProviders:{reasoner:true},temperature:.55,maxTokens:4096};
  assert.deepEqual(generationOptions(p,'reasoner'),{max_tokens:4096,reasoning_effort:'high'});
  const plain=generationOptions(p,'plain');assert.equal(plain.temperature,.55);assert.ok(!('reasoning_effort'in plain));assert.ok(!('min_p'in plain));
});
test('本地预算受总生成长度约束，关闭思考不会保留旧预算',()=>{
  assert.equal(localReasoningBudget({reasoningLevel:3,maxTokens:2048}),1536);
  assert.equal(localReasoningBudget({reasoningLevel:0,maxTokens:32768}),0);
  const options=generationOptions({reasoningLevel:0,minP:.12,repeatPenalty:1.2,topP:.8},'local');assert.equal(options.chat_template_kwargs.enable_thinking,false);assert.equal(options.min_p,.12);assert.equal(options.repeat_penalty,1.2);assert.equal(options.top_p,.8);
  assert.equal(options.reasoning_budget_tokens,0);assert.equal(generationOptions({reasoningLevel:1,maxTokens:2048},'local').reasoning_budget_tokens,512);
});
test('拒绝不合法的颜色和数值，避免保存无法显示或无法请求的设置',()=>{
  assert.throws(()=>validatePreferences({reasoningLevel:4}));assert.throws(()=>validatePreferences({accentColor:'red;display:none'}));assert.throws(()=>validatePreferences({temperature:NaN}));assert.throws(()=>validatePreferences({fontSize:99}));assert.doesNotThrow(()=>validatePreferences({themeMode:'light',accentColor:'#aabbcc',temperature:.55,fontSize:14}));
});

test('校验自定义生成参数预设的名称与数值边界',()=>{
  assert.doesNotThrow(()=>validatePreferences({activeGenerationPreset:'p1',generationPresets:[{id:'p1',name:'9B-RP直出',temperature:.85,maxTokens:2048,topP:.95,minP:.05,repeatPenalty:1.05,reasoningLevel:0}]}));
  assert.throws(()=>validatePreferences({generationPresets:[{id:'p1',name:'',temperature:.7}]}));
  assert.throws(()=>validatePreferences({generationPresets:[{id:'p1',name:'坏预设',temperature:9}]}));
});

test('校验插件与 MCP 管理配置的格式与必填项',()=>{
  assert.doesNotThrow(()=>validatePreferences({plugins:[{id:'p1',name:'本地文件',type:'stdio',target:'npx',args:'-y server',enabled:true}]}));
  assert.throws(()=>validatePreferences({plugins:[{id:'p1',name:'',type:'stdio',target:'npx'}]}),/插件名称/);
  assert.throws(()=>validatePreferences({plugins:[{id:'p1',name:'测试',type:'bad',target:'npx'}]}),/接入方式/);
});

test('Inkling / MiniMax 模型关闭思考时使用 none 且不传 reasoning_budget_tokens 避免内部标记死循环',()=>{
  const ink=generationOptions({reasoningLevel:0},'local','Inkling-2-Mini-Uncensored-Q3_K_M.gguf');
  assert.equal(ink.reasoning_effort,'none');
  assert.equal(ink.chat_template_kwargs.reasoning_effort,'none');
  assert.equal(ink.chat_template_kwargs.enable_thinking,false);
  assert.ok(!('reasoning_budget_tokens' in ink));
  const inkMed=generationOptions({reasoningLevel:2},'local','Inkling-2-Mini-Uncensored-Q3_K_M.gguf');
  assert.equal(inkMed.reasoning_effort,'medium');
  assert.ok(!('reasoning_budget_tokens' in inkMed));
  const noThinkInk=localNoThinkPayload('Inkling-2-Mini-Uncensored-Q3_K_M.gguf');
  assert.equal(noThinkInk.reasoning_effort,'none');
  assert.ok(!('reasoning_budget_tokens' in noThinkInk));
  const qwen=generationOptions({reasoningLevel:0},'local','Qwen4-35B-A3B.gguf');
  assert.equal(qwen.reasoning_effort,'off');
  assert.equal(qwen.reasoning_budget_tokens,0);
});
test('不再暗中强塞 presence_penalty 或 repeat_penalty，尊重用户设置且默认 0 / 1.0',()=>{
  const qwen=generationOptions({reasoningLevel:0},'local','Qwen4-35B-A3B-Unbound-RCO-IQ3_S-00001-of-00002.gguf');
  assert.equal(qwen.presence_penalty,0);
  assert.equal(qwen.repeat_penalty,1.0);
  assert.equal(qwen.repeat_last_n,256);
  const withTools=generationOptions({reasoningLevel:0},'local','Qwen4-35B-A3B.gguf',{hasTools:true});
  assert.equal(withTools.presence_penalty,0);
  const gemma=generationOptions({reasoningLevel:0},'local','Gemma4-26B-QAT.gguf');
  assert.equal(gemma.presence_penalty,0);
  const custom=generationOptions({reasoningLevel:0,repeatPenalty:1.15,presencePenalty:0.8},'local','Gemma4-26B-QAT.gguf');
  assert.equal(custom.repeat_penalty,1.15);
  assert.equal(custom.presence_penalty,0.8);
  assert.doesNotThrow(()=>validatePreferences({presencePenalty:1.2}));
  assert.throws(()=>validatePreferences({presencePenalty:2.5}));
});
test('Qwen4 思考档位映射为模板支持的 off / low / high / xhigh，不发送非法 medium',()=>{
  const levels=[0,1,2,3].map(reasoningLevel=>generationOptions({reasoningLevel},'local','Qwen4-35B-A3B-Unbound.gguf').reasoning_effort);
  assert.deepEqual(levels,['off','low','high','xhigh']);
  const noThinkQ4=localNoThinkPayload('Qwen4-35B-A3B-Unbound.gguf');
  assert.equal(noThinkQ4.reasoning_effort,'off');
  assert.equal(noThinkQ4.chat_template_kwargs.reasoning_effort,'off');
  assert.equal(noThinkQ4.chat_template_kwargs.enable_thinking,false);
  const gemmaMed=generationOptions({reasoningLevel:2},'local','Gemma4-26B-QAT.gguf');
  assert.equal(gemmaMed.reasoning_effort,'medium');
});
