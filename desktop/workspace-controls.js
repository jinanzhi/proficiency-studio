const palettes={
  dark:{bg:'#18191c',side:'#111215',panel:'#202226',panelAlt:'#1c1e22',hover:'#2a2d32',subtle:'#24262b',fg:'#eceef2',muted:'#989fae',faint:'#737c8b',border:'#30343b',strong:'#4a515e',code:'#111316'},
  light:{bg:'#fafbfc',side:'#f0f2f5',panel:'#ffffff',panelAlt:'#f5f7fa',hover:'#e8ecf2',subtle:'#eef1f6',fg:'#242a35',muted:'#697386',faint:'#8993a3',border:'#dce1e9',strong:'#a9b3c3',code:'#f0f3f7'}
};
const accentColors=['#8da7e8','#a9c6b8','#b2a0d6','#d2b17b','#cf9ba9','#a5aab4'];
const themePresets={
  'claude-cream':{
    name:'书斋宣纸',detail:'人文衬线 · 暖纸陶土',
    accentLight:'#d97757',accentDark:'#e07b58',
    light:{bg:'#faf8f2',side:'#efece3',panel:'#ffffff',panelAlt:'#f4f1e8',hover:'#e7e2d5',subtle:'#f0ece1',fg:'#282622',muted:'#706c63',faint:'#999489',border:'#dfd9cb',strong:'#bfb8a7',code:'#f2eee4'},
    dark:{bg:'#161513',side:'#0f0e0d',panel:'#201e1b',panelAlt:'#1b1917',hover:'#2a2723',subtle:'#23211d',fg:'#eae6dc',muted:'#ada89c',faint:'#7c776b',border:'#322f29',strong:'#524d43',code:'#11100e'}
  },
  'atelier-paper':{
    name:'瑞士极简',detail:'冷白建筑 · 利落发丝',
    accentLight:'#2f6f62',accentDark:'#58a6ff',
    light:{bg:'#ffffff',side:'#f1f3f6',panel:'#ffffff',panelAlt:'#f6f8fa',hover:'#e7ebf0',subtle:'#eef1f5',fg:'#14181f',muted:'#5c6573',faint:'#8b95a5',border:'#dce1e8',strong:'#b5becb',code:'#f4f6f9'},
    dark:{bg:'#101214',side:'#090a0c',panel:'#171a1d',panelAlt:'#131619',hover:'#20252a',subtle:'#1a1e22',fg:'#e6edf3',muted:'#8b949e',faint:'#626b75',border:'#282e35',strong:'#424b56',code:'#0b0d0f'}
  },
  'claude-warm':{
    name:'复古手账',detail:'护眼羊皮 · 焦糖书页',
    accentLight:'#b85d38',accentDark:'#d49557',
    light:{bg:'#ece5d5',side:'#e0d6c2',panel:'#f5efe1',panelAlt:'#e7decb',hover:'#d8ccb5',subtle:'#dfd5c1',fg:'#33291f',muted:'#6e5e4d',faint:'#91816e',border:'#cfc2aa',strong:'#ae9e82',code:'#e2d7c2'},
    dark:{bg:'#1c1713',side:'#13100d',panel:'#26201a',panelAlt:'#201b16',hover:'#312922',subtle:'#29221c',fg:'#efe6d8',muted:'#b3a390',faint:'#827362',border:'#3b3128',strong:'#5c4d3e',code:'#16120e'}
  },
  'atelier-obsidian':{
    name:'极光玻璃',detail:'冰雾轻透 · 微光渐变',
    accentLight:'#6366f1',accentDark:'#7c8cf8',
    light:{bg:'#f7f8fc',side:'#eceff7',panel:'#ffffff',panelAlt:'#f2f4fa',hover:'#e3e7f3',subtle:'#eef0f8',fg:'#1b2030',muted:'#5d667e',faint:'#8c96ae',border:'#d9dfef',strong:'#b4bfd9',code:'#eef1f9'},
    dark:{bg:'#0e1118',side:'#080a0f',panel:'#151a26',panelAlt:'#121620',hover:'#1e2536',subtle:'#181e2c',fg:'#e7ecf7',muted:'#94a1ba',faint:'#637089',border:'#242d40',strong:'#3d4b66',code:'#0a0d13'}
  },
  'sakura-mist':{
    name:'樱雾琉璃',detail:'淡樱霜白 · 绯霞微光',
    accentLight:'#db5a82',accentDark:'#f472b6',
    light:{bg:'#fdf7f9',side:'#f5eaf0',panel:'#ffffff',panelAlt:'#faf1f5',hover:'#f0dfe7',subtle:'#f7ebf0',fg:'#2a1d24',muted:'#7a616d',faint:'#a38b97',border:'#ead4de',strong:'#d2b0c0',code:'#f6ecf1'},
    dark:{bg:'#141016',side:'#0d0a0f',panel:'#1e1721',panelAlt:'#19131c',hover:'#29202e',subtle:'#221a26',fg:'#f4eaf0',muted:'#b39cab',faint:'#7c6775',border:'#34283a',strong:'#523f5c',code:'#100c12'}
  },
  'jade-bamboo':{
    name:'青瓷竹影',detail:'汝窑天青 · 翠竹静谧',
    accentLight:'#158467',accentDark:'#34d399',
    light:{bg:'#f4f9f7',side:'#e8f2ee',panel:'#ffffff',panelAlt:'#edf5f2',hover:'#dcebe5',subtle:'#e7f2ed',fg:'#172823',muted:'#567067',faint:'#839c93',border:'#cde0d8',strong:'#a3c4b7',code:'#eaf3ef'},
    dark:{bg:'#0d1412',side:'#080d0b',panel:'#141f1c',panelAlt:'#101a17',hover:'#1c2b27',subtle:'#16231f',fg:'#e6f4ef',muted:'#8eb0a4',faint:'#5d7c71',border:'#223630',strong:'#36544b',code:'#0a100e'}
  },
  'sunset-amber':{
    name:'落日琥珀',detail:'暮色金橙 · 晚霞柔光',
    accentLight:'#d96b27',accentDark:'#f59e0b',
    light:{bg:'#fdf8f3',side:'#f5ebe0',panel:'#ffffff',panelAlt:'#faf2e8',hover:'#efe1d1',subtle:'#f6ece0',fg:'#2c2017',muted:'#7a6352',faint:'#a68e7c',border:'#e8d5c2',strong:'#cfb49a',code:'#f5ece1'},
    dark:{bg:'#15110e',side:'#0e0b09',panel:'#201914',panelAlt:'#1b1511',hover:'#2c221b',subtle:'#241c16',fg:'#f5ebe0',muted:'#b8a18e',faint:'#826d5d',border:'#382b22',strong:'#594435',code:'#110d0b'}
  },
  'cyber-neon':{
    name:'霓虹深空',detail:'赛博冷青 · 冰蓝电光',
    accentLight:'#0284c7',accentDark:'#22d3ee',
    light:{bg:'#f3f9fc',side:'#e6f1f7',panel:'#ffffff',panelAlt:'#ecf5fa',hover:'#dbeaf3',subtle:'#e5f1f8',fg:'#0f2230',muted:'#526e82',faint:'#809cb0',border:'#cce0ec',strong:'#9ec0d6',code:'#e9f3f8'},
    dark:{bg:'#080c14',side:'#05080e',panel:'#101724',panelAlt:'#0d131f',hover:'#172133',subtle:'#121b2b',fg:'#e4f2fb',muted:'#89a5be',faint:'#577089',border:'#1d2c42',strong:'#314a6b',code:'#060a11'}
  }
};
const presetAlias={'claude-dark':'claude-cream','studio-dark':'atelier-paper'};
function resolvePresetId(id){return presetAlias[id]||id||'';}
function getReasoningNames(){
  const levels=window.runtimeState?.models?.find(m=>m.name===modelName)?.efforts;
  const labels={none:'关闭',off:'关闭',minimal:'极低',low:'轻量',medium:'标准',high:'深入',xhigh:'极高',max:'最高'};
  if(levels)return levels.map(x=>t(labels[x]||x));
  return [t('关闭'),t('轻量'),t('标准'),t('深入')];}
function paintIcons(scope=document){scope.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));scope.querySelectorAll('[data-brand]').forEach(el=>el.innerHTML=brandIcon);}
function mixHex(a,b,ratio){const aa=a.slice(1).match(/../g).map(n=>parseInt(n,16)),bb=b.slice(1).match(/../g).map(n=>parseInt(n,16));return '#'+aa.map((n,i)=>Math.round(n+(bb[i]-n)*ratio).toString(16).padStart(2,'0')).join('');}
function accentInk(hex){
  const [r,g,b]=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*r+.7152*g+.0722*b>.179?'#000000':'#ffffff';
}
function themeAccent(p,light){
  const preset=themePresets[resolvePresetId(p.themePreset)];
  const color=/^#[0-9a-f]{6}$/i.test(p.accentColor||'')?p.accentColor:null;
  if(preset&&!p.customBackground&&(!color||[preset.accentLight,preset.accentDark].includes(color)))return light?preset.accentLight:preset.accentDark;
  return color||accentColors[0];
}
function applyTheme(p){
  const mode=p.themeMode||'light';let light=mode==='light'||mode==='system'&&matchMedia('(prefers-color-scheme: light)').matches;if(p.customBackground&&/^#[0-9a-f]{6}$/i.test(p.backgroundColor||'')){const channels=p.backgroundColor.slice(1).match(/../g).map(n=>parseInt(n,16));light=(channels[0]*.299+channels[1]*.587+channels[2]*.114)>155;}
  const pid=resolvePresetId(p.themePreset);
  const preset=themePresets[pid];
  const colors={...(preset&&!p.customBackground?preset[light?'light':'dark']:palettes[light?'light':'dark'])};
  if(p.customBackground&&/^#[0-9a-f]{6}$/i.test(p.backgroundColor||'')){colors.bg=p.backgroundColor;colors.side=mixHex(colors.bg,light?'#ffffff':'#000000',.18);colors.panel=mixHex(colors.bg,light?'#ffffff':'#ffffff',light?.65:.035);colors.panelAlt=mixHex(colors.bg,light?'#ffffff':'#ffffff',light?.35:.018);colors.subtle=mixHex(colors.bg,light?'#000000':'#ffffff',.055);colors.hover=mixHex(colors.bg,light?'#000000':'#ffffff',.08);colors.border=mixHex(colors.bg,light?'#000000':'#ffffff',.14);colors.code=colors.side;}
  const root=document.documentElement;root.dataset.theme=light?'light':'dark';root.dataset.preset=(!p.customBackground&&pid)?pid:'';root.style.colorScheme=light?'light':'dark';
  for(const [k,v]of Object.entries(colors))root.style.setProperty('--'+({panelAlt:'panel-alt',strong:'border-strong'}[k]||k),v);
  const accent=themeAccent(p,light);
  root.style.setProperty('--accent',accent);root.style.setProperty('--accent-ink',accentInk(accent));root.style.setProperty('--accent-soft',mixHex(colors.bg,accent,light?.15:.13));root.style.setProperty('--accent-line',mixHex(colors.border,accent,.35));
  root.style.setProperty('--message-size',(p.fontSize||14)+'px');root.style.setProperty('--content-width',(p.chatWidth||860)+'px');root.style.setProperty('--ui-radius',(p.cornerRadius||10)+'px');
  root.style.setProperty('--ui-scale',String((p.uiFontSize||13)/13));
  root.dataset.density=p.density||'comfortable';localStorage.setItem('proficiency.appearance',JSON.stringify(Object.fromEntries(['themeMode','themePreset','customBackground','backgroundColor','accentColor','fontSize','uiFontSize','chatWidth','cornerRadius','density'].map(key=>[key,p[key]]))));if(typeof api==='function')api('window.titleBarOverlay',{symbolColor:light?'#30302e':'#e8e6dc'}).catch(()=>{});
}
function applyPreferences(){applyTheme(state.preferences);updateQuickSummary();}
function updateQuickSummary(){const el=$('#quickSummary');if(el){const level=Number(state.preferences.reasoningLevel||0),supported=modelProvider==='local'||state.preferences.reasoningProviders?.[modelProvider];el.textContent=level&&supported?getReasoningNames()[level]:t('参数');}}
function askSettings(message){
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog');
    dialog.innerHTML=`<form method="dialog"><p>${esc(message)}</p><div class="dialog-actions"><button autofocus value="cancel">${t('取消')}</button><button class="primary" value="ok">${t('确认')}</button></div></form>`;
    dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='ok');};
    document.body.append(dialog);dialog.showModal();
  });
}
addEventListener('DOMContentLoaded',()=>document.addEventListener('pointerdown',e=>{
  const field=e.target;
  if(e.button!==0||!field.matches('textarea:enabled,input:enabled:not([type=range],[type=file],[type=radio],[type=checkbox]),[contenteditable=true]'))return;
  if(!document.hasFocus())api('window.focusEditor').catch(()=>{});
  field.focus({preventScroll:true});
},true));

function controlHelp(key,hint='',disabled=false){
  const notes={
    temperature:['调低更稳定，调高更有变化。','Lower for consistency, higher for variety.'],
    maxTokens:['一次最多生成多少内容。回答常被截断时可以调高。','Raise the output limit if replies get cut off.'],
    reasoningLevel:['调高可留更多时间推理。','Higher levels allow more reasoning.'],
    topP:['从累计概率达到这个值的候选中选词。调低更集中。','Lower to sample from a narrower pool of likely tokens.'],
    minP:['按最可能词的概率筛选。调高会去掉更多冷门词。','Raise to filter out more unlikely tokens relative to the top choice.'],
    repeatPenalty:['1 不惩罚。出现复读时稍微调高。','Start at 1. Raise slightly to reduce repetition.'],
    presencePenalty:['调高会减少已出现的词，鼓励换用新词。','Raise to favor words not used yet.'],
    xtcProbability:['每次选词时尝试跳过热门词的概率。0 关闭，0.5 约一半。','Chance of trying to skip likely choices. 0 is off, 0.5 is half the time.'],
    xtcThreshold:['默认 0.1。至少两个候选达到阈值才跳过首选，达标的只保留概率最低的一项。','Default 0.1. With two or more qualifying tokens, skip the top choice and keep only the least likely qualifier.'],
    'field-context':['对话能容纳的内容总量。越大越占内存。','Larger windows hold more conversation and use more memory.'],
    'field-gpuPercent':['交给显卡的模型层比例。显存紧张时调低。','Lower to keep more model layers off the GPU.'],
    sdCfgScale:['调高更贴合提示词。0 由模型决定。','Higher follows the prompt more closely. 0 is automatic.'],
    mtpDraftMax:['每次提前猜几个词。猜错多时调低。','How many tokens to predict ahead. Lower if guesses often miss.'],
    ubatchSize:['一次读入的提示词数量。内存紧张时调低。','Reduce the prompt processing batch to save memory.'],
    sd_taesd:['加快直出，高清精修始终用完整 VAE。','Faster first pass. Refinement uses the full VAE.'],
    sd_diffusion_fa:['让显卡更省内存。遇到绘图异常时可关掉。','Saves GPU memory. Turn off if images look wrong.'],
    searchProvider:['内置搜索可直接用，其他服务需要对应的密钥。','Built-in search works immediately. Other providers need a key.'],
    runtimeLora:['权重越高，适配器的风格越明显。','Higher weight makes the adapter style stronger.'],
    'field-port':['本地推理服务的连接端口。端口冲突时再改。','Change the local inference port if it is already in use.'],
    sdSpeedPreset:['用加速模型减少绘图步数。','Use a speed adapter to draw in fewer steps.'],
    sdStylePreset:['给新图片默认套用一种画风。','Apply a style to new images by default.'],
    runtimeFlash:['减少长对话的内存占用，量化缓存需要开启。','Saves memory on long chats and enables quantized cache.'],
    sdSteps:['增加步数通常更慢，细节可能更丰富。','More steps may add detail but take longer.'],
    sdClipSkip:['选择提示词编码层。按绘图模型建议设置。','Use the text encoder layer recommended for the model.'],
    systemPrompt:['每次对话都带上的回答偏好。','Preferences included in every chat.']
  };
  const note=notes[key]?tr(...notes[key]):'';
  const msg=[note,hint|| (disabled?tr('当前服务不可用','Unavailable for this provider'):'')].filter(Boolean).join(' ');
  return msg?`<button type="button" class="setting-help" aria-label="${esc(msg)}" data-note="${esc(msg)}">i</button>`:'';
}
let helpBubble;
function hideNote(){helpBubble?.remove();helpBubble=null;}
function showNote(button){
  hideNote();
  const box=helpBubble=document.createElement('div');
  box.className='setting-note';box.textContent=button.dataset.note;
  (button.closest('dialog')||document.body).append(box);
  const r=button.getBoundingClientRect();
  box.style.left=Math.max(8,Math.min(innerWidth-box.offsetWidth-8,r.left-10))+'px';
  box.style.top=Math.max(8,r.bottom+box.offsetHeight+8<innerHeight?r.bottom+6:r.top-box.offsetHeight-6)+'px';
}
addEventListener('DOMContentLoaded',()=>{
for(const event of ['mouseover','focusin','click'])document.addEventListener(event,e=>{
  if(e.target.matches?.('.setting-help')){e.preventDefault();showNote(e.target);}
  else if(event!=='mouseover')hideNote();
},true);
for(const event of ['mouseout','focusout','scroll','close','keydown'])document.addEventListener(event,()=>{if(helpBubble)hideNote();},true);

});
function attachSettingHelp(anchor,button){
  if(anchor.matches('label')){
    let row=anchor.closest('.field-heading');
    if(!row){
      row=document.createElement('div');
      row.className='field-heading';
      anchor.before(row);
      row.append(anchor);
    }
    row.append(button);
  }else if(anchor.matches('h3,legend,.panel-head-row,.panel-heading,.item-title,.vf-files')){
    anchor.append(button);
  }else anchor.after(button);
}
function compactNotes(root){
  for(const el of root.querySelectorAll('.settings-muted:not([id]):is(p,div),.field small:not([id]),p.item-sub:not([id]),.tool-description,#kvHint,#softAcceptDescription,#mtpHint')){
    if(el.childElementCount||!el.textContent.trim()||el.closest('button'))continue;
    const anchor=el.previousElementSibling?.querySelector('#autoCompact')?el.previousElementSibling.querySelector('h3'):el.id==='kvHint'?root.querySelector('label[for="runtimeKv"]'):el.id==='softAcceptDescription'?el.parentElement.querySelector('legend'):el.previousElementSibling;
    if(!anchor)continue;
    if(!el.noteButton){
      const button=document.createElement('button');
      button.type='button';button.className='setting-help';button.textContent='i';
      attachSettingHelp(anchor,button);
      el.hidden=true;el.noteButton=button;
    }
    el.noteButton.dataset.note=el.textContent;
    el.noteButton.setAttribute('aria-label',el.textContent);
  }
  for(const key of ['searchProvider','runtimeLora','field-port','sdSpeedPreset','sdStylePreset','mtpDraftMax','ubatchSize','runtimeFlash','sdClipSkip','sdSteps','systemPrompt']){
    const input=root.querySelector('#'+key);
    if(!input||input.dataset.help)continue;
    input.dataset.help='1';
    const label=input.closest('.provider-row')?.querySelector('.item-title')||root.querySelector('label[for="'+key+'"]')||input.closest('label')||input.previousElementSibling;
    const template=document.createElement('template');
    template.innerHTML=controlHelp(key);
    if(label&&template.content.firstElementChild)attachSettingHelp(label,template.content.firstElementChild);
  }
}
addEventListener('DOMContentLoaded',()=>{
const settingsRoot=document.getElementById('settingsView');
if(settingsRoot)new MutationObserver(()=>compactNotes(settingsRoot)).observe(settingsRoot,{childList:true,subtree:true});
compactNotes(settingsRoot);
});
function rangeControl({id,label,value,min,max,step=1,scale,labels,unit='',hint='',key=id,disabled=false}){
  const number=Number(value),position=scale?Math.max(0,scale.reduce((best,n,i)=>Math.abs(n-number)<Math.abs(scale[best]-number)?i:best,0)):number;
  return `<div class="range-control ${disabled?'disabled':''}" data-control="${id}" data-key="${key}" ${scale?`data-scale='${JSON.stringify(scale)}'`:''} ${labels?`data-labels='${JSON.stringify(labels)}'`:''} data-min="${min}" data-max="${max}" data-unit="${unit}"><div class="range-heading"><label for="${id}Slider"><span>${label}</span></label>${controlHelp(key,hint,disabled)}${labels?`<output id="${id}Value">${labels[number]||labels[0]}</output>`:`<div class="number-wrap"><input id="${id}" type="number" aria-label="${esc(tr(label+'数值',label+' value'))}" min="${min}" max="${max}" step="${step}" value="${number}" ${disabled?'disabled':''}>${unit?`<span>${unit}</span>`:''}</div>`}</div><input id="${id}Slider" class="range-slider" type="range" min="${scale?0:min}" max="${scale?scale.length-1:max}" step="${scale||labels?1:step}" value="${position}" aria-label="${esc(label)}" ${disabled?'disabled':''}><div class="range-scale">${labels?labels.map(n=>`<span>${n}</span>`).join(''):`<span>${min.toLocaleString()}${unit?' '+unit:''}</span><span>${max.toLocaleString()}${unit?' '+unit:''}</span>`}</div></div>`;
}
function bindRanges(scope,onChange,onPreview){
  scope.querySelectorAll('[data-control]').forEach(group=>{
    const id=group.dataset.control,slider=$('#'+id+'Slider'),number=$('#'+id),output=$('#'+id+'Value'),scale=group.dataset.scale?JSON.parse(group.dataset.scale):null,labels=group.dataset.labels?JSON.parse(group.dataset.labels):null;
    const paint=(value,writeNumber=true)=>{if(number&&writeNumber)number.value=value;if(output)output.textContent=labels?.[value]??value;const position=scale?scale.reduce((best,n,i)=>Math.abs(n-value)<Math.abs(scale[best]-value)?i:best,0):value;slider.value=position;const percent=(position-Number(slider.min))/(Number(slider.max)-Number(slider.min))*100;slider.style.setProperty('--range-fill',percent+'%');slider.setAttribute('aria-valuetext',labels?.[value]||(value+' '+group.dataset.unit));};
    slider.oninput=()=>{const value=scale?scale[+slider.value]:+slider.value;paint(value);onPreview?.(group.dataset.key,value);};
    slider.onchange=()=>onChange(group.dataset.key,scale?scale[+slider.value]:+slider.value);
    if(number){number.oninput=()=>{if(number.value==='')return;const value=+number.value;if(value>=+group.dataset.min&&value<=+group.dataset.max){paint(value,false);onPreview?.(group.dataset.key,value);}};number.onchange=()=>{const value=Math.max(+group.dataset.min,Math.min(+group.dataset.max,+number.value));paint(value);onChange(group.dataset.key,value);};}
    paint(number?+number.value:+slider.value===0?scale?.[0]??0:scale?.[+slider.value]??+slider.value);
  });
}
async function persistControls(values){
  const badge=$('#saveStatus');if(badge){badge.innerHTML=esc(t('正在保存…'));badge.classList.remove('saved');}
  await api('preferences.save',values);Object.assign(state.preferences,values);applyPreferences();
  if(badge){badge.innerHTML=icon('check',13)+' '+esc(t('已保存'));badge.classList.add('saved');}
}
function reasoningControl(id='reasoningLevel'){
  const isLocal=modelProvider==='local',supported=isLocal||state.preferences.reasoningProviders?.[modelProvider];
  return rangeControl({id,key:'reasoningLevel',label:t('思考强度'),value:state.preferences.reasoningLevel||0,min:0,max:3,labels:isLocal?getReasoningNames():[t('默认'),t('轻量'),t('标准'),t('深入')],disabled:!supported,hint:supported?(isLocal?t('下次生成时生效'):t('使用服务支持的 reasoning_effort 档位')):t('在模型服务中启用该服务的思考参数')});
}
const tokenScale=[128,256,512,1024,2048,4096,8192,16384,32768,65536,131072];
function generationControls(prefix=''){
  const p=state.preferences,cloudReasoning=modelProvider!=='local'&&!!p.reasoningProviders?.[modelProvider];return rangeControl({id:prefix+'temperature',key:'temperature',label:t('温度'),value:p.temperature??.7,min:0,max:2,step:.05,disabled:cloudReasoning,hint:cloudReasoning?t('当前思考模型使用服务默认温度'):''})+rangeControl({id:prefix+'maxTokens',key:'maxTokens',label:t('最大生成长度'),value:p.maxTokens||2048,min:128,max:131072,step:1,scale:tokenScale,unit:'tokens'})+reasoningControl(prefix+'reasoningLevel');
}
const defaultGenerationParams={temperature:.7,maxTokens:2048,topP:.95,minP:.05,repeatPenalty:1.0,presencePenalty:0,xtcProbability:0,xtcThreshold:.1,reasoningLevel:0};
function currentGenerationParams(p=state.preferences){
  return {temperature:Number(p.temperature??.7),maxTokens:Number(p.maxTokens||2048),topP:Number(p.topP??.95),minP:Number(p.minP??.05),repeatPenalty:Number(p.repeatPenalty??1.0),xtcProbability:Number(p.xtcProbability??0),xtcThreshold:Number(p.xtcThreshold??.1),presencePenalty:Number(p.presencePenalty??0),reasoningLevel:Number(p.reasoningLevel||0)};
}
function isPresetModified(p=state.preferences){
  const cur=(p.generationPresets||[]).find(x=>x.id===p.activeGenerationPreset);
  if(!cur)return false;
  const now=currentGenerationParams(p);
  return Object.keys(defaultGenerationParams).some(k=>Number(cur[k]??defaultGenerationParams[k])!==Number(now[k]));
}
function presetBarHtml(p){
  const presets=p.generationPresets||[],activeId=p.activeGenerationPreset||'',dirty=isPresetModified(p);
  return `<div class="preset-bar"><select id="presetSelect" aria-label="${esc(t('选择参数预设'))}"><option value="">${esc(activeId?t('切换到未选预设'):t('当前参数（未选预设）'))}</option>${presets.map(item=>`<option value="${esc(item.id)}" ${item.id===activeId?'selected':''}>${esc(item.name)}${item.id===activeId&&dirty?esc(t('（已修改）')):''}</option>`).join('')}</select>${activeId?`<button type="button" id="updatePresetBtn" class="${dirty?'primary':''}">${esc(dirty?t('保存修改'):t('更新预设'))}</button>`:''}<button type="button" id="savePresetBtn">${esc(activeId?t('另存为'):t('存为预设'))}</button>${activeId?`<button type="button" id="renamePresetBtn">${esc(t('重命名'))}</button><button type="button" class="danger" id="deletePresetBtn">${esc(t('删除'))}</button>`:''}</div><div id="presetEditor" class="preset-editor" hidden><input id="presetNameInput" maxlength="40" placeholder="${esc(t('输入预设名称（如：35B-大纲、9B-RP直出）'))}"><button type="button" class="primary" id="presetNameSave">${esc(t('确定'))}</button><button type="button" id="presetNameCancel">${esc(t('取消'))}</button></div>`;
}
async function applyGenerationPreset(presetId){
  if(!presetId){await persistControls({activeGenerationPreset:''});return;}
  const preset=(state.preferences.generationPresets||[]).find(x=>x.id===presetId);
  if(!preset)return;
  const {id,name,...params}=preset;
  await persistControls({...defaultGenerationParams,...params,activeGenerationPreset:id});
}
function renderGenerationSettings(){
  const p=state.preferences;
  $('#settingsView').innerHTML=settingsFrame('general',`<div class="setting-panel"><div class="panel-heading">${icon('sliders-horizontal')}<h3>${esc(t('生成参数'))}</h3><button class="text-button" id="resetGeneration">${esc(t('恢复默认'))}</button></div>${presetBarHtml(p)}<div class="sampling-grid">${generationControls()}${rangeControl({id:'topP',label:'Top P',value:p.topP??.95,min:0,max:1,step:.01,disabled:modelProvider!=='local'&&!!p.reasoningProviders?.[modelProvider]})}${rangeControl({id:'minP',label:t('最小采样概率 · Min P'),value:p.minP??.05,min:0,max:1,step:.01,disabled:modelProvider!=='local'})}${rangeControl({id:'repeatPenalty',label:t('重复惩罚'),value:p.repeatPenalty??1.0,min:1,max:2,step:.05,disabled:modelProvider!=='local'})}${rangeControl({id:'presencePenalty',label:t('存在惩罚 · Presence Penalty'),value:p.presencePenalty??0,min:0,max:2,step:.05,disabled:modelProvider!=='local'})}${rangeControl({id:'xtcProbability',label:tr('XTC 触发概率','XTC probability'),value:p.xtcProbability??0,min:0,max:1,step:.01,disabled:modelProvider!=='local'})}${rangeControl({id:'xtcThreshold',label:tr('XTC 阈值','XTC threshold'),value:p.xtcThreshold??.1,min:0,max:.5,step:.01,disabled:modelProvider!=='local'})}</div></div><div class="setting-panel"><div class="panel-heading">${icon('message-square')}<h3>${esc(t('默认指令'))}</h3></div><textarea id="systemPrompt" placeholder="${esc(t('设置回答的风格和偏好…'))}">${esc(p.systemPrompt||'')}</textarea></div><div class="setting-panel"><div class="setting-row"><div><h3>${esc(t('上下文管理'))}</h3><p class="settings-muted">${esc(t('接近容量时生成历史摘要；原始消息完整保留。单条超长消息或附件需要拆分。'))}</p></div><label class="toggle"><input id="autoCompact" type="checkbox" ${p.autoCompact!==false?'checked':''}><span></span></label></div><p class="settings-muted">${esc(t('本地容量使用模型管理中的上下文长度；云端容量在模型服务中设置。用量按保守估算提前触发。'))}</p></div><details class="setting-panel settings-fold"><summary>${esc(t('快捷键速查'))}</summary><div class="fold-body"><div class="shortcut-row"><span>${esc(t('新建对话'))}</span><kbd>Ctrl N</kbd></div><div class="shortcut-row"><span>${esc(t('搜索会话'))}</span><kbd>Ctrl K</kbd></div><div class="shortcut-row"><span>${esc(t('设置 (Ctrl ,)'))}</span><kbd>Ctrl ,</kbd></div><div class="shortcut-row"><span>${esc(t('发送 / 换行'))}</span><kbd>Enter / Shift Enter</kbd></div><div class="shortcut-row"><span>${esc(t('中止当前生成'))}</span><kbd>Esc</kbd></div></div></details>`);
  bindRanges($('#settingsView'),guarded(async(key,value)=>{await persistControls({[key]:value});const btn=$('#updatePresetBtn');const sel=$('#presetSelect');const dirty=isPresetModified();if(btn){btn.classList.toggle('primary',dirty);btn.textContent=dirty?t('保存修改'):t('更新预设');}if(sel&&state.preferences.activeGenerationPreset){const opt=[...sel.options].find(o=>o.value===state.preferences.activeGenerationPreset);const item=(state.preferences.generationPresets||[]).find(x=>x.id===state.preferences.activeGenerationPreset);if(opt&&item)opt.textContent=item.name+(dirty?t('（已修改）'):'');}}));
  let editorMode='';
  const openEditor=(mode,initial='')=>{editorMode=mode;$('#presetEditor').hidden=false;$('#presetNameInput').value=initial;$('#presetNameInput').focus();$('#presetNameInput').select();};
  $('#presetSelect').onchange=guarded(async e=>{await applyGenerationPreset(e.target.value);renderGenerationSettings();bindSettingTabs();});
  $('#savePresetBtn').onclick=()=>openEditor('create','');
  $('#renamePresetBtn')?.addEventListener('click',()=>{const cur=(state.preferences.generationPresets||[]).find(x=>x.id===state.preferences.activeGenerationPreset);if(cur)openEditor('rename',cur.name);});
  $('#updatePresetBtn')?.addEventListener('click',guarded(async()=>{const id=state.preferences.activeGenerationPreset;const list=(state.preferences.generationPresets||[]).map(x=>x.id===id?{id,name:x.name,...currentGenerationParams()}:x);await persistControls({generationPresets:list});renderGenerationSettings();bindSettingTabs();notify(t('已保存修改到当前预设'));}));
  $('#deletePresetBtn')?.addEventListener('click',guarded(async()=>{const id=state.preferences.activeGenerationPreset;const list=(state.preferences.generationPresets||[]).filter(x=>x.id!==id);await persistControls({generationPresets:list,activeGenerationPreset:''});renderGenerationSettings();bindSettingTabs();}));
  $('#presetNameCancel').onclick=()=>{$('#presetEditor').hidden=true;editorMode='';};
  $('#presetNameSave').onclick=guarded(async()=>{
    const name=$('#presetNameInput').value.trim();if(!name){notify(t('请输入预设名称'));return;}
    const list=[...(state.preferences.generationPresets||[])];
    if(editorMode==='create'){
      const id='preset-'+Date.now().toString(36)+Math.random().toString(36).slice(2,5);
      list.push({id,name,...currentGenerationParams()});
      await persistControls({generationPresets:list,activeGenerationPreset:id});
    }else if(editorMode==='rename'){
      const id=state.preferences.activeGenerationPreset;
      await persistControls({generationPresets:list.map(x=>x.id===id?{...x,name}:x)});
    }
    renderGenerationSettings();bindSettingTabs();
  });
  $('#presetNameInput').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('#presetNameSave').click();}if(e.key==='Escape')$('#presetNameCancel').click();};
  $('#autoCompact').onchange=guarded(()=>persistControls({autoCompact:$('#autoCompact').checked}));
  $('#systemPrompt').onchange=guarded(()=>persistControls({systemPrompt:$('#systemPrompt').value}));
  $('#resetGeneration').onclick=guarded(async()=>{await persistControls({...defaultGenerationParams,activeGenerationPreset:''});renderGenerationSettings();bindSettingTabs();});
}
function presetCards(p){
  const light=document.documentElement.dataset.theme==='light';
  return Object.entries(themePresets).map(([id,preset])=>{
    const c=preset[light?'light':'dark'],acc=light?preset.accentLight:preset.accentDark;
    const selected=resolvePresetId(p.themePreset)===id&&!p.customBackground;
    const preview='<div class="preset-mini-sidebar"><i></i><i></i><i></i></div><div class="preset-mini-body"><i></i><i></i><b></b></div>';
    return `<button type="button" class="theme-preset ${selected?'selected':''}" aria-pressed="${selected}" data-theme-preset="${id}" style="--preset-bg:${c.bg};--preset-side:${c.side};--preset-text:${c.fg};--preset-line:${c.border};--preset-accent:${acc};--preset-ink:${accentInk(acc)}">
      <div class="preset-miniature">${preview}<span>${icon('check',12)}</span></div>
      <strong>${esc(t(preset.name))}</strong><small>${esc(t(preset.detail))}</small></button>`;
  }).join('');
}
function renderAppearance(){
  const p={...state.preferences,accentColor:themeAccent(state.preferences,document.documentElement.dataset.theme==='light')},curLang=getLang();
  $('#settingsView').innerHTML=settingsFrame('appearance',`<div class="setting-panel"><div class="setting-row"><div><h3>${esc(t('界面语言'))}</h3><p class="settings-muted">${esc(t('切换界面显示语言（实时生效，无需重启）'))}</p></div><div class="segmented">${[['zh-CN','中文'],['en','English']].map(([id,label])=>`<button type="button" data-language="${id}" class="${curLang===id?'selected':''}">${label}</button>`).join('')}</div></div></div><div class="setting-panel"><div class="panel-heading">${icon('palette')}<h3>${esc(t('主题与颜色'))}</h3><button class="text-button" id="resetAppearance">${esc(t('恢复默认'))}</button></div><label class="field-caption">${esc(t('界面模式'))}</label><div class="theme-options">${[['dark','moon',t('深色')],['light','sun',t('浅色')],['system','monitor',t('跟随系统')]].map(([id,i,name])=>`<button data-theme-mode="${id}" class="theme-option ${(p.themeMode||'light')===id?'selected':''}">${icon(i,22)}<span>${esc(name)}</span>${icon('check',13)}</button>`).join('')}</div><div class="control-divider"></div><label class="field-caption">${esc(t('配色预设'))}</label><div class="theme-presets">${presetCards(p)}</div><div class="control-divider"></div><label class="field-caption">${esc(t('强调色'))}</label><div class="accent-row">${accentColors.map(color=>`<button aria-label="${esc(t('强调色')+' '+color)}" class="color-swatch ${color===(p.accentColor||accentColors[0])?'selected':''}" data-accent="${color}" style="--swatch:${color}">${icon('check',16)}</button>`).join('')}<label class="custom-color" title="${esc(t('自定义强调色'))}">${icon('plus',17)}<input id="accentColor" type="color" aria-label="${esc(t('自定义强调色'))}" value="${p.accentColor||accentColors[0]}"></label><span class="color-code" id="accentCode">${esc(p.accentColor||accentColors[0])}</span></div><div class="setting-row background-row"><div><label for="customBackground">${esc(t('自定义背景色'))}</label></div><div class="setting-actions"><label class="color-input-wrap"><input type="color" id="backgroundColor" aria-label="${esc(t('背景颜色'))}" value="${p.backgroundColor||'#18191c'}"><span id="backgroundCode">${esc(p.backgroundColor||'#18191c')}</span></label><label class="toggle"><input id="customBackground" type="checkbox" ${p.customBackground?'checked':''}><span></span></label></div></div></div><div class="setting-panel interface-size-panel">${rangeControl({id:'uiFontSize',label:t('界面字号'),value:p.uiFontSize||13,min:12,max:18,step:1,unit:'px',hint:t('侧栏、菜单、设置和按钮')})}</div><div class="setting-panel"><div class="panel-heading">${icon('settings-2')}<h3>${esc(t('排版与布局'))}</h3></div>${rangeControl({id:'fontSize',label:t('消息字号'),value:p.fontSize||14,min:12,max:20,step:1,unit:'px'})}${rangeControl({id:'chatWidth',label:t('聊天内容宽度'),value:p.chatWidth||860,min:640,max:1200,step:20,unit:'px'})}${rangeControl({id:'cornerRadius',label:t('圆角'),value:p.cornerRadius||10,min:4,max:20,step:1,unit:'px'})}<div class="setting-row"><label>${esc(t('侧栏密度'))}</label><div class="segmented">${[['comfortable',t('舒适')],['compact',t('紧凑')]].map(([id,label])=>`<button data-density="${id}" class="${(p.density||'comfortable')===id?'selected':''}">${esc(label)}</button>`).join('')}</div></div></div><div class="appearance-preview"><div class="preview-heading">${brandIcon}<span>${esc(t('颜色预览'))}</span><span class="preview-badge">${esc(t('实时生效'))}</span></div><div class="preview-message">${esc(t('这是当前主题的消息样式。'))}</div><div class="preview-input"><span>${esc(t('发送消息…'))}</span><span class="preview-send">${icon('arrow-up',17)}</span></div></div>`);
  const save=guarded(async values=>{await persistControls(values);});
  $('#settingsView').querySelectorAll('[data-language]').forEach(b=>b.onclick=guarded(()=>switchLanguage(b.dataset.language)));
  $('#settingsView').querySelectorAll('[data-theme-preset]').forEach(b=>b.onclick=guarded(async()=>{const preset=themePresets[b.dataset.themePreset];const curMode=state.preferences.themeMode||'light';const isLight=curMode==='light'||(curMode==='system'&&matchMedia('(prefers-color-scheme: light)').matches);const c=preset[isLight?'light':'dark'];const acc=isLight?preset.accentLight:preset.accentDark;await persistControls({themePreset:b.dataset.themePreset,backgroundColor:c.bg,customBackground:false,accentColor:acc});renderAppearance();bindSettingTabs();}));
  $('#settingsView').querySelectorAll('[data-theme-mode]').forEach(b=>b.onclick=guarded(async()=>{const nextMode=b.dataset.themeMode;const isLight=nextMode==='light'||(nextMode==='system'&&matchMedia('(prefers-color-scheme: light)').matches);const pid=resolvePresetId(state.preferences.themePreset);const preset=themePresets[pid];await persistControls({themeMode:nextMode,customBackground:false,...(preset?{themePreset:pid,accentColor:themeAccent(state.preferences,isLight)}:{})});renderAppearance();bindSettingTabs();}));
  $('#settingsView').querySelectorAll('[data-accent]').forEach(b=>b.onclick=guarded(async()=>{await persistControls({accentColor:b.dataset.accent});renderAppearance();bindSettingTabs();}));
  $('#accentColor').oninput=e=>{applyTheme({...state.preferences,accentColor:e.target.value});$('#accentCode').textContent=e.target.value;};$('#accentColor').onchange=e=>save({accentColor:e.target.value});
  $('#backgroundColor').oninput=e=>{applyTheme({...state.preferences,backgroundColor:e.target.value,customBackground:true,themePreset:''});$('#backgroundCode').textContent=e.target.value;$('#customBackground').checked=true;};$('#backgroundColor').onchange=e=>save({backgroundColor:e.target.value,customBackground:true,themePreset:''});
  $('#customBackground').onchange=e=>save({customBackground:e.target.checked,themePreset:''});
  bindRanges($('#settingsView'),guarded((key,value)=>persistControls({[key]:value})),(key,value)=>applyTheme({...state.preferences,[key]:value}));
  $('#settingsView').querySelectorAll('[data-density]').forEach(b=>b.onclick=guarded(async()=>{await persistControls({density:b.dataset.density});renderAppearance();bindSettingTabs();}));
  $('#resetAppearance').onclick=guarded(async()=>{await persistControls({themeMode:'light',themePreset:'claude-cream',accentColor:'#d97757',customBackground:false,backgroundColor:'#faf8f2',uiFontSize:13,fontSize:14,chatWidth:860,cornerRadius:12,density:'comfortable'});renderAppearance();bindSettingTabs();});
}
function bindSettingTabs(){document.querySelectorAll('[data-settings]').forEach(b=>b.onclick=guarded(()=>settings(b.dataset.settings)));document.querySelectorAll('[data-lang-toggle]').forEach(b=>b.onclick=guarded(()=>switchLanguage(isEn()?'zh-CN':'en')));paintIcons();}
function openQuickPanel(){
  const panel=$('#quickPanel');if(!panel.hidden){closeQuickPanel();return;}
  const presets=state.preferences.generationPresets||[],activeId=state.preferences.activeGenerationPreset||'',dirty=isPresetModified();
  const presetHtml=`<div class="quick-preset-row" style="display:flex;gap:6px;align-items:center"><select id="quickPresetSelect" aria-label="${esc(t('切换预设'))}" style="flex:1"><option value="">${esc(activeId?t('未选预设'):t('默认 / 自定义'))}</option>${presets.map(item=>`<option value="${esc(item.id)}" ${item.id===activeId?'selected':''}>${esc(item.name)}${item.id===activeId&&dirty?esc(t('（已改）')):''}</option>`).join('')}<option value="__default__">${esc(t('↺ 恢复默认参数'))}</option></select>${activeId?`<button type="button" id="quickSavePreset" class="${dirty?'primary':''}" style="padding:6px 10px;white-space:nowrap;font-size:11.5px">${esc(dirty?t('保存'):t('更新'))}</button>`:''}</div>`;
  panel.innerHTML=`<div class="quick-heading"><strong>${icon('sliders-horizontal',16)}${esc(t('生成参数'))}</strong><button class="icon" id="closeQuick" aria-label="${esc(t('关闭参数面板'))}">${icon('x',16)}</button></div>${presetHtml}${generationControls('quick-')}<button class="quick-all" id="allParameters">${esc(t('全部参数与预设'))} ${icon('external-link',13)}</button>`;panel.hidden=false;$('#quickSettings').setAttribute('aria-expanded','true');
  positionQuickPanel();bindRanges(panel,guarded(async(key,value)=>{await persistControls({[key]:value});const b=$('#quickSavePreset');if(b){const d=isPresetModified();b.classList.toggle('primary',d);b.textContent=d?t('保存'):t('更新');}}));
  $('#quickSavePreset')?.addEventListener('click',guarded(async()=>{const id=state.preferences.activeGenerationPreset;if(!id)return;const list=(state.preferences.generationPresets||[]).map(x=>x.id===id?{id,name:x.name,...currentGenerationParams()}:x);await persistControls({generationPresets:list});notify(t('已保存修改到当前预设'));panel.hidden=true;openQuickPanel();}));
  $('#quickPresetSelect').onchange=guarded(async e=>{
    const val=e.target.value;
    if(val==='__default__')await persistControls({...defaultGenerationParams,activeGenerationPreset:''});
    else await applyGenerationPreset(val);
    panel.hidden=true;openQuickPanel();
  });
  $('#closeQuick').onclick=closeQuickPanel;$('#allParameters').onclick=guarded(()=>{closeQuickPanel();return settings('general');});
}
function positionQuickPanel(){const panel=$('#quickPanel');if(!panel.hidden)panel.style.maxHeight=Math.max(100,Math.min(540,Math.floor($('.composer-area').getBoundingClientRect().top-12)))+'px';}
function closeQuickPanel(){$('#quickPanel').hidden=true;$('#quickSettings').setAttribute('aria-expanded','false');}
function renderNavigation(){document.querySelectorAll('[data-route]').forEach(b=>b.classList.toggle('active',b.dataset.route===(settingsTab||'chat')));$('#settingsBtn').classList.toggle('active',settingsTab==='general');$('#appearanceBtn').classList.toggle('active',settingsTab==='appearance');}
try{applyTheme(JSON.parse(localStorage.getItem('proficiency.appearance')||'{}'));}catch{applyTheme({});}
matchMedia('(prefers-color-scheme: light)').addEventListener('change',()=>{if(state?.preferences?.themeMode==='system'){applyPreferences();if(settingsTab==='appearance'){renderAppearance();bindSettingTabs();}}});
addEventListener('resize',positionQuickPanel);
