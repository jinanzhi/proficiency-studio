const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const bundledPython=path.join(__dirname,'..','apps','python','tools','python.exe');
if(!process.env.PROFICIENCY_PYTHON&&fs.existsSync(bundledPython))process.env.PROFICIENCY_PYTHON=bundledPython;
const {getToolDefinitions,toolSystemPrompt,renderSvg,sanitizeSvg,auditAndRepairSvg,runPython,executeTool}=require('./tools.cjs');
const {streamAnswer}=require('./chat-stream.cjs');
const {validatePreferences}=require('./generation-options.cjs');

test('getToolDefinitions respects builtinTools toggles',()=>{
  const all=getToolDefinitions();
  assert.ok(all.some(t=>t.function.name==='update_multistep_todo'));
  const guideDef=all.find(t=>t.function.name==='get_tool_guide');
  assert.ok(guideDef.function.parameters.properties.topic.enum.includes('office'));
  const onlySvg=getToolDefinitions({generate_image:false,web_search:false,run_python:false,render_svg:true,attachment_reader:false,local_agent:false,desktop_automation:false});
  assert.deepEqual(onlySvg.map(t=>t.function.name),[]);
  assert.match(toolSystemPrompt({generate_image:false,web_search:false,run_python:false,render_svg:true}),/```svg/);
  assert.match(toolSystemPrompt({generate_image:true,web_search:false,run_python:false,render_svg:false}),/get_tool_guide/);
});

test('auditAndRepairSvg preserves authored transform semantics',()=>{
  const absSvg='<svg viewBox="0 0 400 400"><g transform="translate(200, 260)"><animateTransform attributeName="transform" type="translate" values="200,260; 200,250; 200,260" dur="2s" repeatCount="indefinite"/></g></svg>';
  const rAbs=auditAndRepairSvg(absSvg);
  assert.doesNotMatch(rAbs.svg,/additive="sum"/);

  const relSvg='<svg viewBox="0 0 400 400"><g transform="translate(200, 260)"><animateTransform attributeName="transform" type="translate" values="0,0; 0,-8; 0,0" dur="2s" repeatCount="indefinite"/></g></svg>';
  const rRel=auditAndRepairSvg(relSvg);
  assert.doesNotMatch(rRel.svg,/additive="sum"/);

  const rotSvg='<svg viewBox="0 0 400 400"><g transform="translate(200, 260)"><animateTransform attributeName="transform" type="rotate" from="0 0 0" to="360 0 0" dur="1s" repeatCount="indefinite"/></g></svg>';
  const rRot=auditAndRepairSvg(rotSvg);
  assert.doesNotMatch(rRot.svg,/additive="sum"/);
});

test('renderSvg sanitizes scripts and event handlers',()=>{
  const res=renderSvg({title:'Demo',svg:'<svg onload="alert(1)" viewBox="0 0 10 10"><script>bad()</script><circle cx="5" cy="5" r="4"/></svg>'});
  assert.equal(res.ok,true);
  assert.doesNotMatch(res.svg,/<script|onload=/i);
  assert.match(res.markdown,/^```svg\n<svg/);
  assert.throws(()=>renderSvg({svg:'<div>not svg</div>'}),/无效/);
});

test('runPython executes script and detects newly created files',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-py-'));
  try{
    const res=await runPython(tmp,{code:'import pathlib\npathlib.Path("hello.txt").write_text("ok", encoding="utf-8")\nprint("done-py")'});
    assert.equal(res.exitCode,0);
    assert.equal(res.stdout,'done-py');
    assert.equal(res.files.length,1);
    assert.equal(res.files[0].name,'hello.txt');
    assert.match(res.files[0].tag,/\[tool-file:.*\|hello\.txt\]/);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('executeTool blocks disabled tools',async()=>{
  await assert.rejects(()=>executeTool('render_svg',{svg:'<svg/>'},{builtinTools:{render_svg:false}}),/未启用/);
});

test('streamAnswer accumulates delta.tool_calls cleanly',async()=>{
  const sse=[
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"render_","arguments":"{\\"svg\\":"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"svg","arguments":"\\"<svg/>\\"}"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ];
  const post=async()=>({ok:true,body:(async function*(){for(const s of sse)yield Buffer.from(s);})()});
  const out=await streamAnswer({post,messages:[],options:{},local:true,onDelta:()=>{}});
  assert.equal(out.toolCalls.length,1);
  assert.equal(out.toolCalls[0].id,'call_1');
  assert.equal(out.toolCalls[0].function.name,'render_svg');
  assert.equal(out.toolCalls[0].function.arguments,'{"svg":"<svg/>"}');
});

test('validatePreferences accepts valid builtinTools map and rejects invalid',()=>{
  assert.doesNotThrow(()=>validatePreferences({builtinTools:{generate_image:true,web_search:false}}));
  assert.throws(()=>validatePreferences({builtinTools:{generate_image:'yes'}}),/布尔值/);
});

test('agentReader skips lossy digest and reads verbatim chunks within current session only',async()=>{
  const {Attachments}=require('./attachments.cjs');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-att-'));
  try{
    const longText=Array.from({length:12},(_,i)=>`第${i+1}章：主角林风在雨夜推开木门，风铃清脆地响了两声。`+'细节描写。'.repeat(120)).join('\n\n');
    const row1={id:'att-1',name:'novel.txt',mime:'text/plain',text:longText};
    const row2={id:'att-other-session',name:'secret.txt',mime:'text/plain',text:'其他会话的隐私内容'};
    const db={prepare:()=>({get:id=>id==='att-1'?row1:id==='att-other-session'?row2:null})};
    const att=new Attachments(tmp,{db});
    let completeCalled=false;
    const manifest=await att.smartContent('分析风铃的文风',['att-1'],{
      maxTextTokens:200,
      countTextTokens:async t=>t.length,
      query:'风铃 文风',
      agentReader:true,
      complete:async()=>{completeCalled=true;return 'bad';}
    });
    assert.equal(completeCalled,false);
    assert.match(manifest,/附件按需翻阅模式/);
    assert.match(manifest,/att-1/);
    const searchRes=await executeTool('search_attachment',{query:'风铃'},{attachments:att,sessionAttachmentIds:['att-1']});
    assert.ok(searchRes.results[0].matches.length>0);
    const chunkRes=await executeTool('read_attachment_chunks',{attachment_id:'att-1',start_chunk:1,end_chunk:2},{attachments:att,sessionAttachmentIds:[{id:'att-1',name:'novel.txt'}]});
    assert.match(chunkRes.text,/风铃清脆地响了两声/);
    await assert.rejects(()=>executeTool('read_attachment_chunks',{attachment_id:'att-other-session',start_chunk:1},{attachments:att,sessionAttachmentIds:['att-1']}),/未找到当前会话内的指定附件/);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('runPython can import office_kit from PYTHONPATH',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-kit-'));
  try{
    const res=await runPython(tmp,{code:'import office_kit\nprint(",".join(sorted(office_kit.THEMES.keys())))'});
    assert.equal(res.exitCode,0);
    assert.match(res.stdout,/crimson_warm/);
    assert.match(res.stdout,/slate_navy/);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('listSdLoras discovers safetensors and optional trigger txt files',()=>{
  const {listSdLoras,getToolGuide}=require('./tools.cjs');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-sdlora-'));
  try{
    const dir=path.join(tmp,'models','sd_loras');
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'sparkle_ilxl.safetensors'),'dummy');
    fs.writeFileSync(path.join(dir,'sparkle_ilxl.txt'),'sparkle (honkai: star rail)');
    fs.writeFileSync(path.join(dir,'cel_style.safetensors'),'dummy');
    const list=listSdLoras(tmp);
    assert.equal(list.length,2);
    assert.equal(list[1].trigger,'sparkle (honkai: star rail)');
    assert.equal(list[1].autoTrigger,'sparkle (honkai: star rail)');
    fs.writeFileSync(path.join(dir,'style_cn.safetensors'),'dummy');
    fs.writeFileSync(path.join(dir,'style_cn.txt'),'主要标签：pixel art, sprite\n可选：16-bit, retro');
    const list2=listSdLoras(tmp);
    const cn=list2.find(x=>x.name==='style_cn');
    assert.match(cn.trigger,/可选：16-bit/);
    assert.equal(cn.autoTrigger,'pixel art, sprite');
    const longGuide='预设不同分镜，需选择一种使用：\n#1girl, solo, simple background, ' + 'tag, '.repeat(40);
    fs.writeFileSync(path.join(dir,'multi_preset.safetensors'),'dummy');
    fs.writeFileSync(path.join(dir,'multi_preset.txt'),longGuide);
    const mp=listSdLoras(tmp).find(x=>x.name==='multi_preset');
    assert.equal(mp.autoTrigger,'');
    const fullRes=getToolGuide('generate_image',tmp,'multi_preset');
    assert.equal(fullRes.lora,'multi_preset');
    assert.match(fullRes.guide_text,/预设不同分镜/);
    const listGuide=getToolGuide('generate_image',tmp);
    assert.match(JSON.stringify(listGuide.loras),/sparkle_ilxl \[有说明\.txt\]/);
    assert.doesNotMatch(JSON.stringify(listGuide.loras),/masterpiece/);
    const batchRes=getToolGuide('generate_image',tmp,'',['sparkle_ilxl','multi_preset']);
    assert.equal(batchRes.ok,true);
    assert.equal(batchRes.guides.length,2);
    assert.match(batchRes.guides[0].guide_text,/sparkle/);
    assert.match(batchRes.guides[1].guide_text,/预设不同分镜/);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});


test('toolSystemPrompt is state-driven, concise, and keeps SD model/LoRA guide on-demand via get_tool_guide',()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-prompt-'));
  try{
    fs.mkdirSync(path.join(tmp,'models','sd_loras'),{recursive:true});
    fs.writeFileSync(path.join(tmp,'models','sd_loras','styleA.safetensors'),'stub');
    const vagueTurn=toolSystemPrompt(undefined,tmp,'ok, 帮我弄好');
    assert.ok(!vagueTurn.includes('styleA'));
    assert.match(vagueTurn,/```html/);
    assert.match(vagueTurn,/run_python/);
    const guide=require('./tools.cjs').getToolGuide('generate_image',tmp);
    assert.ok(guide.ok&&guide.loras.some(x=>x.includes('styleA')));
    const noImg=toolSystemPrompt({generate_image:false,render_svg:true},tmp);
    assert.ok(!noImg.includes('styleA'));
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('resolveSdLora matches exact or unique prefix and rejects ambiguous substrings',()=>{
  const {resolveSdLora,resolveSdLoraDetailed}=require('./tools.cjs');
  const loras=[
    {name:'FComic_1to1000_IL_V2',trigger:'hcr_generator'},
    {name:'suspensionNmode_Illustrious-sv_fro_0.975',trigger:''},
    {name:'azur lane_20230619144714-000018',trigger:''},
    {name:'Korean impasto style-000018',trigger:''},
    {name:'cutesexyrobutts_style_illustrious_goofy',trigger:''},
    {name:'shiny_nai_ilxl_goofy_remade',trigger:''}
  ];
  assert.equal(resolveSdLora(loras,'suspensionNmode_Illustrious-sv_fro')?.name,'suspensionNmode_Illustrious-sv_fro_0.975');
  assert.equal(resolveSdLora(loras,'FComic_1to1000_IL_V2.safetensors')?.trigger,'hcr_generator');
  assert.equal(resolveSdLora(loras,'nonexistent'),null);
  // Ambiguous short/common tokens must NOT silently grab the first alphabetical LoRA
  const amb1=resolveSdLoraDetailed(loras,'000018');
  assert.equal(amb1.hit,null);
  assert.equal(amb1.ambiguous,true);
  assert.equal(amb1.candidates.length,2);
  const amb2=resolveSdLoraDetailed(loras,'goofy');
  assert.equal(amb2.hit,null);
  assert.equal(amb2.ambiguous,true);
  assert.equal(amb2.candidates.length,2);
});

test('resolveSdParams auto-adapts steps, cfg, and sampler for DMD2 and Hyper-SD',()=>{
  const {resolveSdParams}=require('./tools.cjs');
  assert.deepEqual(resolveSdParams({},[]),{steps:28,cfg:5,sampler:'euler_a'});
  assert.deepEqual(resolveSdParams({},['dmd2_sdxl_4step_lora_fp16']),{steps:8,cfg:1,sampler:'lcm'});
  assert.deepEqual(resolveSdParams({},['Hyper-SDXL-8steps-CFG-lora']),{steps:8,cfg:5,sampler:'euler_a'});
  assert.deepEqual(resolveSdParams({steps:6,cfg_scale:2,sampler:'euler'},['dmd2_sdxl']),{steps:6,cfg:1.5,sampler:'euler'});
  assert.deepEqual(resolveSdParams({steps:30,cfg_scale:7},['dmd2_sdxl']),{steps:10,cfg:1.5,sampler:'lcm'});
  assert.deepEqual(resolveSdParams({steps:30},['dmd2_sdxl'],{sdSteps:4}),{steps:4,cfg:1,sampler:'lcm'});
  assert.deepEqual(resolveSdParams({steps:8,cfg_scale:1},['dmd2_sdxl'],{sdCfgScale:2.5}),{steps:8,cfg:2.5,sampler:'lcm'});
  assert.deepEqual(resolveSdParams({steps:28,cfg_scale:5},[],{sdCfgScale:6.5}),{steps:28,cfg:6.5,sampler:'euler_a'});
  assert.deepEqual(resolveSdParams({steps:8},['dmd2_sdxl'],{sdCfgScale:0}),{steps:8,cfg:1,sampler:'lcm'});
  assert.deepEqual(resolveSdParams({steps:8},['dmd2_sdxl'],{sdCfgScale:0.8}),{steps:8,cfg:0.8,sampler:'lcm'});
});

test('shouldUnloadLlmForImage skips unload for small models (<8GB) like E4B and unloads large models',()=>{
  const {shouldUnloadLlmForImage}=require('./tools.cjs');
  assert.equal(shouldUnloadLlmForImage({online:true,owned:true,config:{model:'e4b.gguf'},models:[{name:'e4b.gguf',size:5.76*1024**3}]}),false);
  assert.equal(shouldUnloadLlmForImage({online:true,owned:true,config:{model:'26b.gguf'},models:[{name:'26b.gguf',size:13.5*1024**3}]}),true);
  assert.equal(shouldUnloadLlmForImage({online:false,owned:true,config:{model:'26b.gguf'},models:[{name:'26b.gguf',size:13.5*1024**3}]}),false);
});

test('parseSdProgress extracts step progress and stage labels from sd-cli output',()=>{
  const {parseSdProgress}=require('./tools.cjs');
  assert.equal(parseSdProgress('  |=====>   | 4/8 - 1.25it/s\r'),'正在生图：第 4/8 步 (50%)…');
  assert.equal(parseSdProgress('[INFO] sd.cpp: decoding latents with vae'),'正在 VAE 解码生成图片…');
});

test('findSpeedLora detects DMD2/Hyper-SD in models/sd_loras',()=>{
  const {findSpeedLora}=require('./tools.cjs');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prof-speed-'));
  try{
    const dir=path.join(tmp,'models','sd_loras');
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'styleA.safetensors'),'dummy');
    assert.equal(findSpeedLora(tmp),null);
    fs.writeFileSync(path.join(dir,'dmd2_sdxl_4step_lora_fp16.safetensors'),'dummy');
    assert.equal(findSpeedLora(tmp)?.name,'dmd2_sdxl_4step_lora_fp16');
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('runPython can build skeleton-anchor animated SVG via svg_kit and getToolGuide exposes svg_rig', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-svgkit-'));
  const { getToolGuide } = require('./tools.cjs');
  const g = getToolGuide('svg_rig', root);
  assert.equal(g.ok, true);
  assert.match(g.api, /from svg_kit import Rig/);
  const code = [
    'from svg_kit import Rig, ik2, orbit_keyframes, polyline_path, wheel_spokes',
    'rig = Rig(800, 480, bg="#f8fafc")',
    'rear = rig.anchor("rear", 250, 330)',
    'bb = rig.rel(rear, 110, 0, "bb")',
    'hip = rig.rel(bb, -20, -120, "hip")',
    'rig.raw(wheel_spokes(rear, 50, count=6))',
    'pedals = orbit_keyframes(bb, 24, steps=8)',
    'frames = [polyline_path([hip, ik2(hip, p, 68, 66, bend=-1)[0], p]) for p in pedals]',
    'rig.path(frames[0], inner=f\'<animate attributeName="d" values="{";".join(frames)}" dur="1.4s" repeatCount="indefinite"/>\', fill="none", stroke="#f59e0b", stroke_width=6)',
    'rig.save("rig_test.svg")'
  ].join('\n');
  const res = await runPython(root, { code });
  assert.equal(res.ok, true);
  assert.match(res.stdout, /audit=PASS/);
  const svgFile = (res.files || []).find(f => f.name === 'rig_test.svg');
  assert.ok(svgFile && fs.existsSync(svgFile.path));
  const content = fs.readFileSync(svgFile.path, 'utf8');
  assert.match(content, /<svg[^>]+viewBox="0 0 800 480"/);
  assert.match(content, /<animate attributeName="d"/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('resolveHiresTarget aligns 1.5x hires dimensions to 64 and schema uses a single upscale switch', () => {
  const { resolveHiresTarget, getToolDefinitions } = require('./tools.cjs');
  assert.deepEqual(resolveHiresTarget(832, 1216, 1.5), { width: 1280, height: 1856 });
  assert.deepEqual(resolveHiresTarget(1024, 1344, 1.5), { width: 1536, height: 2048 });
  const defs = getToolDefinitions({ generate_image: true });
  const gen = defs.find(d => d.function.name === 'sd_paint_png');
  assert.ok(gen.function.parameters.properties.upscale);
  assert.equal(gen.function.parameters.properties.hires_fix,undefined);
  assert.ok(gen.function.parameters.properties.source_latest);
  assert.deepEqual(resolveHiresTarget(1024,2048),{width:1024,height:2048});
  assert.deepEqual(resolveHiresTarget(1500,2100),{width:1472,height:2048});
});

test('listSdModels prioritizes WAI/Illustrious, resolves model switch, and exposes multi-model guide', () => {
  const { listSdModels, resolveSdModelDetailed, buildImageGuideSnippet, getToolGuide } = require('./tools.cjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-sdmodels-'));
  try {
    const sdDir = path.join(tmp, 'models', 'sd');
    fs.mkdirSync(sdDir, { recursive: true });
    fs.writeFileSync(path.join(sdDir, 'PornMaster-Anime_IL-V5.safetensors'), 'dummy');
    fs.writeFileSync(path.join(sdDir, 'WAI-Nsfw-Illustrious-17.safetensors'), 'dummy');
    const models = listSdModels(tmp);
    assert.equal(models.length, 2);
    assert.equal(models[0].name, 'WAI-Nsfw-Illustrious-17');
    assert.equal(resolveSdModelDetailed(models, 'PornMaster-Anime_IL-V5')?.hit?.name, 'PornMaster-Anime_IL-V5');
    assert.equal(resolveSdModelDetailed(models, 'nonexistent').hit, null);
    const snippet = buildImageGuideSnippet(tmp);
    assert.match(snippet, /WAI-Nsfw-Illustrious-17 \[默认\]/);
    assert.match(snippet, /PornMaster-Anime_IL-V5/);
    const guide = getToolGuide('generate_image', tmp);
    assert.equal(guide.base_models.length, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('svg_kit diagram primitives + spatial collision audit and office_kit consulting layouts + rhythm audit', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-scaff-'));
  try {
    const svgCode = [
      'from svg_kit import Rig',
      'rig = Rig(800, 400, theme="academic")',
      'rig.box("n1", 40, 120, 200, 110, "节点一", "自动换行描述文本")',
      'rig.box("n2", 340, 120, 200, 110, "节点二", "不重叠的目标卡片")',
      'rig.pill("p1", 600, 155, 130, 40, "核心输出")',
      'rig.connect("n1", "n2", route="elbow", label="传导", accent=True)',
      'rig.connect("n2", "p1", route="curve")',
      'rig.save("clean_diag.svg")',
      'bad = Rig(400, 220, theme="editorial")',
      'bad.box("b1", 40, 40, 180, 100, "卡片A", "内容")',
      'bad.text((90, 90), "故意压线文字", font_size=18)',
      'rep = bad.audit()',
      'assert rep["ok"] is False and any("空间碰撞" in w for w in rep["warnings"]), rep',
    ].join('\n');
    const svgRes = await runPython(root, { code: svgCode });
    assert.equal(svgRes.ok, true);
    assert.match(svgRes.stdout, /clean_diag\.svg.*audit=PASS/);

    const pptCode = [
      'from office_kit import Deck',
      'd = Deck(theme="bamboo_jade")',
      'd.cover("汇报标题", "副标题", meta="2026")',
      'd.flow_chain("机制传导", [("步骤1", "说明一"), ("步骤2", "说明二"), ("步骤3", "说明三")], takeaway="核心总结")',
      'd.matrix_2x2("四象限", [("Q1", ["A"]), ("Q2", ["B"]), ("Q3", ["C"]), ("Q4", ["D"])], x_label="X轴", y_label="Y轴")',
      'd.insight_split("核心发现", "推荐强度提升削弱价格竞争", points=["论据1", "论据2"], metric=("0.98", "交互项系数"))',
      'd.closing("谢谢")',
      'd.save("consulting.pptx")',
      'd2 = Deck()',
      'for i in range(3): d2.cards(f"卡片{i}", [("标题", ["要点"])])',
      'rep = d2.audit()',
      'assert rep["ok"] is False and any("连续 3 页" in w for w in rep["warnings"]), rep',
    ].join('\n');
    const pptRes = await runPython(root, { code: pptCode });
    assert.equal(pptRes.ok, true);
    assert.match(pptRes.stdout, /consulting\.pptx \(5 slides\) \| audit=PASS/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('universal Grid2D + fit_text + arrow in svg_kit and SlideGrid + shape-level overlap audit in office_kit', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-univ-'));
  try {
    const code = [
      'from svg_kit import Rig',
      'from office_kit import Deck',
      'rig = Rig(800, 420, theme="editorial")',
      'g = rig.grid(12, 6)',
      'x1, y1, w1, h1 = g.rect(0, 1, 4, 3)',
      'x2, y2, w2, h2 = g.rect(6, 1, 5, 3)',
      'rig.rect(x1, y1, w1, h1, rx=10, fill="#fff", stroke="#cbd5e1")',
      'rig.fit_text(x1 + 12, y1 + 12, w1 - 24, h1 - 24, "通用栅格内的自适应文本内容", size=16)',
      'rig.arrow((x1 + w1, y1 + h1 / 2), (x2, y2 + h2 / 2), curve=-0.18, label="弯曲箭头")',
      'rig.save("grid_univ.svg")',
      'd = Deck(theme="slate_navy")',
      's, sg = d.free_slide("自由栅格页")',
      'ax, ay, aw, ah = sg.rect(0, 0, 7, 4)',
      'bx, by, bw, bh = sg.rect(7, 0, 5, 4)',
      'd.add_card(s, ax, ay, aw, ah, "左主区", ["不重叠"])',
      'd.add_card(s, bx, by, bw, bh, "右辅区", ["精确对齐"])',
      'd.save("grid_univ.pptx")',
      'd2 = Deck()',
      's2, _ = d2.free_slide("碰撞测试")',
      'd2._box(s2, 1.0, 2.0, 4.0, 1.2, "重叠文字A")',
      'd2._box(s2, 1.5, 2.2, 4.0, 1.2, "重叠文字B")',
      'rep = d2.audit()',
      'assert rep["ok"] is False and any("元素重叠" in w for w in rep["warnings"]), rep',
    ].join('\n');
    const res = await runPython(root, { code });
    assert.equal(res.ok, true);
    assert.match(res.stdout, /grid_univ\.svg.*audit=PASS/);
    assert.match(res.stdout, /grid_univ\.pptx.*audit=PASS/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('buildImageGuideSnippet omits trigger words and generateImage injects selected LoRA txt before unloading LLM', async () => {
  const { buildImageGuideSnippet, generateImage } = require('./tools.cjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-lorainj-'));
  try {
    const sdDir = path.join(tmp, 'models', 'sd');
    const loraDir = path.join(tmp, 'models', 'sd_loras');
    const appSd = path.join(tmp, 'apps', 'sd');
    fs.mkdirSync(sdDir, { recursive: true });
    fs.mkdirSync(loraDir, { recursive: true });
    fs.mkdirSync(appSd, { recursive: true });
    fs.writeFileSync(path.join(sdDir, 'WAI-Nsfw-Illustrious-17.safetensors'), 'dummy');
    fs.writeFileSync(path.join(appSd, 'sd-cli.exe'), 'dummy');
    fs.writeFileSync(path.join(loraDir, 'StyleA.safetensors'), 'dummy');
    fs.writeFileSync(path.join(loraDir, 'StyleA.txt'), 'trigger_alpha, extra_a');
    fs.writeFileSync(path.join(loraDir, 'StyleB.safetensors'), 'dummy');
    fs.writeFileSync(path.join(loraDir, 'StyleB.txt'), 'trigger_beta, extra_b');

    const snippet = buildImageGuideSnippet(tmp);
    assert.match(snippet, /StyleA/);
    assert.match(snippet, /StyleB/);
    assert.doesNotMatch(snippet, /trigger_alpha|trigger_beta/);

    const readLoraGuides = new Set();
    for(const key of ['prompt','negative_prompt']){
      const feedback=await generateImage(tmp,{status(){throw Error('runtime touched');}},
        {prompt:'blue whale',[key]:'round, 蓝色'}, {readLoraGuides});
      assert.equal(feedback.rewrite_tags,true);
      assert.ok(feedback.error.includes(key));
    }
    const res = await generateImage(tmp, null, { prompt: '1girl', loras: [{ name: 'StyleA', weight: 0.8 }] }, { readLoraGuides });
    assert.equal(res.ok, false);
    assert.equal(res.need_lora_guide, true);
    assert.match(res.error, /trigger_alpha, extra_a/);
    assert.doesNotMatch(res.error, /trigger_beta/);
    assert.equal(readLoraGuides.has('stylea'), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildSdVaeArgs disables tiling for standard res, uses 512x512 tiling for high res, and uses --taesd when enabled',()=>{
  const {buildSdVaeArgs}=require('./tools.cjs');
  assert.deepEqual(buildSdVaeArgs(832,1216),[]);
  assert.deepEqual(buildSdVaeArgs(1280,1856,{forceTiling:true,useTaesd:true,taesdPath:'preview.safetensors'}),buildSdVaeArgs(1280,1856));
  assert.deepEqual(buildSdVaeArgs(1024,1024),[]);
  assert.deepEqual(buildSdVaeArgs(1280,1856),['--vae-tiling','--vae-tile-size','512x512','--vae-tile-overlap','0.25']);
  assert.deepEqual(buildSdVaeArgs(832,1216,{forceTiling:true}),['--vae-tiling','--vae-tile-size','512x512','--vae-tile-overlap','0.25']);
  assert.deepEqual(buildSdVaeArgs(1024,1024,{useTaesd:true,taesdPath:'C:\\models\\sd_vae\\taesdxl.safetensors'}),['--taesd','C:\\models\\sd_vae\\taesdxl.safetensors']);
});

test('findTaesd detects TAESDXL in models/sd_vae and listSdModels excludes taesd files',()=>{
  const {findTaesd,listSdModels}=require('./tools.cjs');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'taesd-'));
  try{
    fs.mkdirSync(path.join(tmp,'models','sd_vae'),{recursive:true});
    fs.mkdirSync(path.join(tmp,'models','sd'),{recursive:true});
    fs.writeFileSync(path.join(tmp,'models','sd','waiIllustrious.safetensors'),'x');
    fs.writeFileSync(path.join(tmp,'models','sd','taesdxl.safetensors'),'x');
    assert.deepEqual(listSdModels(tmp).map(m=>m.name),['waiIllustrious']);
    assert.equal(findTaesd(tmp)?.name,'taesdxl');
    fs.writeFileSync(path.join(tmp,'models','sd_vae','diffusion_pytorch_model.safetensors'),'x');
    assert.equal(findTaesd(tmp)?.name,'diffusion_pytorch_model');
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

test('parseSdProgress distinguishes UNet denoising steps from VAE tiling steps',()=>{
  const {parseSdProgress}=require('./tools.cjs');
  const st={stage:'denoise',expectedSteps:8,denoiseDone:false};
  assert.equal(parseSdProgress('  |====>    | 4/8 - 1.2s/it',st),'正在生图：第 4/8 步 (50%)…');
  assert.equal(parseSdProgress('  |========>| 8/8 - 1.2s/it',st),'正在生图：第 8/8 步 (100%)…');
  assert.equal(st.denoiseDone,true);
  assert.equal(parseSdProgress('  |==>      | 10/40 - 0.3s/it',st),'正在 VAE 分块解码：第 10/40 块 (25%)…');
});

test('buildSdDiffusionArgs enables --diffusion-fa by default and respects manual off toggle',()=>{
  const {buildSdDiffusionArgs}=require('./tools.cjs');
  assert.deepEqual(buildSdDiffusionArgs(undefined),['--diffusion-fa']);
  assert.deepEqual(buildSdDiffusionArgs({}),['--diffusion-fa']);
  assert.deepEqual(buildSdDiffusionArgs({sd_diffusion_fa:true}),['--diffusion-fa']);
  assert.deepEqual(buildSdDiffusionArgs({sd_diffusion_fa:false}),[]);
});

test('readonly mode restricts both advertised and directly invoked tools',async()=>{
  assert.doesNotThrow(()=>require('./generation-options.cjs').validatePreferences({builtinTools:{mode:'readonly',sd_speed_lora:'hyper',sd_style_lora:'slime',sd_style_weight:1}}));
  assert.throws(()=>require('./generation-options.cjs').validatePreferences({builtinTools:{mode:'invalid'}}),/工具模式无效/);
  const readonly={mode:'readonly'};
  const names=getToolDefinitions(readonly,{plugins:[{enabled:true}]}).map(x=>x.function.name);
  assert.ok(names.includes('read_file'));
  assert.ok(names.includes('run_readonly_powershell')&&!names.includes('run_python')&&!names.includes('tool_search'));
  for(const name of ['edit_file','run_python','render_html','tool_search']){
    await assert.rejects(()=>executeTool(name,{}, {builtinTools:readonly}),/工具模式禁止/);
  }
  await assert.rejects(()=>executeTool('run_shell',{command:'Get-ChildItem; Remove-Item sample'},{root:__dirname,builtinTools:readonly}),/只读模式/);
  assert.equal(require('./tools.cjs').classifyPythonCode('print(1)').needsApproval,false);
  assert.equal((await executeTool('run_python',{code:'import subprocess; subprocess.run(["whoami"])'},{requestApproval:async()=>false})).denied,true);
  assert.equal((await executeTool('run_python',{code:'print(1)',workdir:__dirname},{requestApproval:async()=>false})).denied,true);
});

test('hires reuses recorded parameters and replaces the old speed LoRA with the preferred accelerator',()=>{
 const {resolveHiresSampling,inheritImageParams,readImageRecord,validateRefinePath}=require('./tools.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'hires-'));
 try{
  const imgs=path.join(root,'data','tool_outputs','images'),loras=path.join(root,'models','sd_loras');
  fs.mkdirSync(imgs,{recursive:true});fs.mkdirSync(loras,{recursive:true});
  const file=path.join(imgs,'sd_example.png');
  fs.writeFileSync(file,'');fs.writeFileSync(file+'.json',JSON.stringify({model:'JANKU',prompt:'portrait, <lora:hyper_unified:1>',negativePrompt:'blur',seed:42,loras:[{name:'portrait_style',weight:0.6},{name:'hyper_unified',weight:1}]}));
  assert.equal(validateRefinePath(root,file),file);
  assert.throws(()=>validateRefinePath(root,file+'.json'),/PNG/);
  const args=inheritImageParams({upscale:true},readImageRecord(file));
  assert.deepEqual([args.model,args.negative_prompt,args.seed,args.loras.length],['JANKU','blur',42,2]);
  assert.equal(inheritImageParams({seed:1},readImageRecord(file)).seed,1);
  fs.writeFileSync(path.join(loras,'dmd2_sdxl_4step_lora_fp16.safetensors'),'');fs.writeFileSync(path.join(loras,'hyper_unified.safetensors'),'');
  const a=resolveHiresSampling(root,args.prompt,args.loras,{steps:30,cfg:6,sampler:'euler_a'});
  assert.deepEqual([a.steps,a.cfg,a.sampler],[8,1,'lcm']);
  assert.match(a.prompt,/<lora:dmd2_sdxl_4step_lora_fp16:0.9>/);
  assert.doesNotMatch(a.prompt,/hyper_unified/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('audio_kit.py synthesizes valid WAV & MIDI via runPython and getToolGuide exposes audio topic', async () => {
  const { getToolGuide, runPython } = require('./tools.cjs');
  const guide = getToolGuide('audio', __dirname);
  assert.equal(guide.ok, true);
  assert.equal(guide.skill, 'audio_design');
  assert.match(guide.content, /AudioMixer/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-audio-'));
  try {
    const res = await runPython(tmp, {
      code: [
        'from audio_kit import AudioMixer, MidiWriter',
        'm = AudioMixer(bpm=120)',
        'm.add_chord("C4", "maj7", beat=0, beats=1)',
        'm.add_drum("kick", beat=0)',
        'm.add_sfx("coin", beat=0.5)',
        'm.render_wav("test_out.wav")',
        'mw = MidiWriter(bpm=120)',
        'tr = mw.add_track("Lead", program=0, channel=0)',
        'mw.add_note(tr, "C4", beat=0, beats=1)',
        'mw.save("test_out.mid")',
      ].join('\n')
    }, new AbortController().signal, {});
    assert.equal(res.ok, true);
    assert.equal(res.files.some(f => f.name === 'test_out.wav'), true);
    assert.equal(res.files.some(f => f.name === 'test_out.mid'), true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('getToolGuide exposes blender topic and blender_bridge.py is importable',()=>{
  const defs=getToolDefinitions({run_python:true},{});
  const guideDef=defs.find(d=>d.function.name==='get_tool_guide');
  assert.ok(guideDef.function.parameters.properties.topic.enum.includes('blender'));
  const {getToolGuide}=require('./tools.cjs');
  const g=getToolGuide('blender',__dirname);
  assert.equal(g.ok,true);
  assert.equal(g.skill,'blender_3d');
  assert.match(g.content,/blender_bridge/);
});

test('getToolGuide exposes design topic for D2/Typst/VTracer creative_kit',()=>{
  const defs=getToolDefinitions({run_python:true},{});
  const guideDef=defs.find(d=>d.function.name==='get_tool_guide');
  assert.ok(guideDef.function.parameters.properties.topic.enum.includes('design'));
  const {getToolGuide}=require('./tools.cjs');
  const g=getToolGuide('design',__dirname);
  assert.equal(g.ok,true);
  assert.equal(g.skill,'design_suite');
  assert.match(g.content,/creative_kit/);
});

test('getToolGuide exposes godot topic and de-bloated routing prompt',()=>{
  const defs=getToolDefinitions({run_python:true,render_svg:true},{});
  const guideDef=defs.find(d=>d.function.name==='get_tool_guide');
  assert.ok(guideDef.function.parameters.properties.topic.enum.includes('godot'));
  const {getToolGuide}=require('./tools.cjs');
  const g=getToolGuide('godot',__dirname);
  assert.equal(g.ok,true);
  assert.equal(g.skill,'godot_game');
  assert.match(g.content,/launch_godot_game/);
});

test('detectCreativeCapabilities adapts tool topics and prompt cleanly for portable open-source installs',()=>{
  const tmpRoot=fs.mkdtempSync(path.join(os.tmpdir(),'prof-caps-'));
  try{
    // Empty install (no optional tools): hides godot/blender/design cleanly
    const minDefs=getToolDefinitions({run_python:true,render_svg:true},{root:tmpRoot});
    const minTopics=minDefs.find(d=>d.function.name==='get_tool_guide').function.parameters.properties.topic.enum;
    assert.ok(!minTopics.includes('godot'));
    assert.ok(!minTopics.includes('design'));
    // Add portable godot.exe & d2.exe -> auto-unlocks godot & design
    fs.mkdirSync(path.join(tmpRoot,'apps','tools'),{recursive:true});
    fs.writeFileSync(path.join(tmpRoot,'apps','tools','godot.exe'),'stub');
    fs.writeFileSync(path.join(tmpRoot,'apps','tools','d2.exe'),'stub');
    // Force fresh root path to avoid 15s cache
    const tmpRoot2=fs.mkdtempSync(path.join(os.tmpdir(),'prof-caps2-'));
    fs.mkdirSync(path.join(tmpRoot2,'apps','tools'),{recursive:true});
    fs.writeFileSync(path.join(tmpRoot2,'apps','tools','godot.exe'),'stub');
    fs.writeFileSync(path.join(tmpRoot2,'apps','tools','d2.exe'),'stub');
    const fullDefs=getToolDefinitions({run_python:true,render_svg:true},{root:tmpRoot2});
    const fullTopics=fullDefs.find(d=>d.function.name==='get_tool_guide').function.parameters.properties.topic.enum;
    assert.ok(fullTopics.includes('godot'));
    assert.ok(fullTopics.includes('design'));
    const sys=toolSystemPrompt({run_python:true,render_svg:true},tmpRoot2);
    assert.match(sys,/Godot 4/);
    assert.match(sys,/D2图/);
    fs.rmSync(tmpRoot2,{recursive:true,force:true});
  }finally{
    fs.rmSync(tmpRoot,{recursive:true,force:true});
  }
});
test('手动开启联网搜索时优先引导调用 web_search 且不夹杂污染性指令',()=>{
  const p=toolSystemPrompt({web_search:true,run_python:false,render_svg:false},'','',{webSearchForced:true});
  assert.match(p,/已开启联网搜索/);
  assert.match(p,/web_search/);
  assert.doesNotMatch(p,/严禁|瞎猜|空喊/);
});
test('tool-protocol: 仅响应显式联网开关的首轮 tool_choice，并自动清理过期 LoRA 重试消息与精简成图结果',()=>{
  const {resolveRoundToolChoice,pruneStaleToolMessages,compactToolResult}=require('./lib/tool-protocol.cjs');
  const {canonicalToolName}=require('./tools.cjs');
  const webDefs=[{type:'function',function:{name:'web_search'}},{type:'function',function:{name:'fetch_webpage'}}];
  const fullDefs=[...webDefs,{type:'function',function:{name:'sd_paint_png'}},{type:'function',function:{name:'run_python'}}];
  assert.equal(resolveRoundToolChoice({round:0,local:true,thinkingEnabled:false,webSearchForced:true,text:'你知道蓝色大肥鱼鲸鱼娘吗',toolDefs:webDefs}),'auto');
  assert.equal(resolveRoundToolChoice({round:0,local:true,thinkingEnabled:false,webSearchForced:true,text:'你好',toolDefs:webDefs}),'auto');
  assert.equal(resolveRoundToolChoice({round:0,local:true,thinkingEnabled:true,webSearchForced:true,text:'你知道蓝色大肥鱼鲸鱼娘吗',toolDefs:webDefs}),'auto');
  assert.equal(resolveRoundToolChoice({round:0,local:true,thinkingEnabled:false,webSearchForced:false,text:'帮我画一张插画',toolDefs:fullDefs}),'auto');
  const msgs=[{role:'tool',content:JSON.stringify({ok:false,need_lora_guide:true,error:'请重新调用 sd_paint_png'})}];
  pruneStaleToolMessages(msgs,'generate_image',{ok:true});
  assert.doesNotMatch(msgs[0].content,/重新调用/);
  const compact=compactToolResult('sd_paint_png',{ok:true,path:'E:\\out\\sd_1.png',model:'m1',width:832,height:1216,prompt:'very long tag wall',markdown:'![](x)'},canonicalToolName);
  assert.equal(compact.status,'completed');
  assert.equal(compact.displayed,true);
  assert.equal(compact.path,'E:\\out\\sd_1.png');
  assert.equal('prompt' in compact,false);
});

test('retired Forma is not advertised even with its binary installed',()=>{
  const tmpRoot=fs.mkdtempSync(path.join(os.tmpdir(),'prof-forma-'));
  try{
    const npmBin=path.join(tmpRoot,'apps','tools','forma','node_modules','.bin');
    fs.mkdirSync(npmBin,{recursive:true});
    fs.writeFileSync(path.join(npmBin,'forma-3d.cmd'),'@echo off\r\n');
    fs.writeFileSync(path.join(tmpRoot,'apps','tools','blender.exe'),'stub');
    const defs=getToolDefinitions({run_python:true,render_svg:true},{root:tmpRoot});
    const guideDef=defs.find(d=>d.function.name==='get_tool_guide');
    const topics=guideDef.function.parameters.properties.topic.enum;
    assert.ok(!topics.includes('cad_3d'));
    assert.ok(topics.includes('blender'));
    assert.doesNotMatch(guideDef.function.description,/cad_3d|forma/i);
    const sys=toolSystemPrompt({run_python:true,render_svg:true},tmpRoot);
    assert.doesNotMatch(sys,/cad_3d|forma/i);
    assert.match(sys,/blender/i);
    const {getToolGuide}=require('./tools.cjs');
    assert.equal(getToolGuide('cad_3d',__dirname).ok,false);
    assert.equal(getToolGuide('forma',__dirname).ok,false);
  }finally{
    fs.rmSync(tmpRoot,{recursive:true,force:true});
  }
});
test('resolveSdModelDetailed and resolveSdLoraDetailed strip guide annotations like [默认] and [有说明.txt]',()=>{
  const {resolveSdModelDetailed,resolveSdLoraDetailed}=require('./tools.cjs');
  const models=[{name:'WAI-Nsfw-Illustrious-14-Q8_0',file:'WAI-Nsfw-Illustrious-14-Q8_0.gguf'}];
  assert.equal(resolveSdModelDetailed(models,'WAI-Nsfw-Illustrious-14-Q8_0 [默认]')?.hit?.name,'WAI-Nsfw-Illustrious-14-Q8_0');
  assert.equal(resolveSdModelDetailed(models,'WAI-Nsfw-Illustrious-14-Q8_0 [默认] (二次元首选)')?.hit?.name,'WAI-Nsfw-Illustrious-14-Q8_0');
  const loras=[{name:'sparkle_ilxl',trigger:'sparkle'}];
  assert.equal(resolveSdLoraDetailed(loras,'sparkle_ilxl [有说明.txt]')?.hit?.name,'sparkle_ilxl');
});
test('classifyPythonCode auto-approves paths inside both agent_workspace and tool_outputs while gating external paths',()=>{
  const {classifyPythonCode}=require('./tools.cjs');
  const roots=['E:\\prof\\data\\agent_workspace','E:\\prof\\data\\tool_outputs'];
  assert.equal(classifyPythonCode('p = r"E:\\prof\\data\\tool_outputs\\sessions\\s1\\images\\sd_1.png"','',roots).needsApproval,false);
  assert.equal(classifyPythonCode('p = r"C:\\Users\\me\\secret.txt"','',roots).needsApproval,true);
});
test('toolSystemPrompt only injects project directory when workRoot is explicitly bound',()=>{
  const noBind=toolSystemPrompt({local_agent:true,run_python:false,render_svg:false},'E:\\熟练度系统','');
  assert.doesNotMatch(noBind,/熟练度系统|根目录|项目目录/);
  const bound=toolSystemPrompt({local_agent:true,run_python:false,render_svg:false},'E:\\熟练度系统','D:\\MyGame');
  assert.match(bound,/项目目录：D:\\MyGame/);
  assert.doesNotMatch(bound,/熟练度系统/);
});

test('sd_paint_png description distinguishes image creation and refinement and web_search advertises auto-rerank',()=>{
  const defs=getToolDefinitions({generate_image:true,web_search:true});
  const sd=defs.find(d=>d.function.name==='sd_paint_png');
  const ws=defs.find(d=>d.function.name==='web_search');
  assert.match(sd.function.description,/创作或精修图片/);
  assert.match(ws.function.description,/自动精排/);
});
test('formatToolTrace renders need_lora_guide cleanly and includes auto_fetched count for web_search',()=>{
  const {formatToolTrace}=require('./lib/tool-protocol.cjs');
  const loraTrace=formatToolTrace('sd_paint_png',{prompt:'cat'},{ok:false,need_lora_guide:true,error:'已为你注入所选 LoRA'},n=>n==='sd_paint_png'?'generate_image':n);
  assert.doesNotMatch(loraTrace,/失败/);
  assert.match(loraTrace,/补充 LoRA 触发词说明/);
  const wsTrace=formatToolTrace('web_search',{query:'鲸鱼娘'},{results:[{id:1},{id:2},{id:3}],auto_fetched:2});
  assert.match(wsTrace,/找到 3 条线索，已自动精排 2 篇正文/);
});

test('resolveRoundToolChoice always returns auto without heuristic keyword regexes',()=>{
  const {resolveRoundToolChoice}=require('./lib/tool-protocol.cjs');
  const toolDefs=[{function:{name:'web_search'}}];
  assert.equal(resolveRoundToolChoice({round:0,local:true,thinkingEnabled:false,webSearchForced:true,text:'你好呀',toolDefs}),'auto');
  assert.equal(resolveRoundToolChoice({round:0,local:true,thinkingEnabled:false,webSearchForced:true,text:'今天东京天气怎么样',toolDefs}),'auto');
});

test('local delivery explains automatic cards and shows one JSON card per file per reply',()=>{
  const prompt=toolSystemPrompt({local_agent:true,run_python:false});
  assert.match(prompt,/本地文件系统/);
  assert.match(prompt,/show_file/);
  const c={t:x=>x,esc:x=>x,icon:()=>''};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'markdown-renderer.js'),'utf8'),c);
  const tag='[tool-file:C%3A%5Chello.json|hello.json]';
  for(const body of [tag,tag+'\n\n'+tag,tag+' [open](local-file://C%3A%2Fhello.json)']){
    const html=c._markdownFull(body);
    assert.equal(html.match(/tool-file-card/g)?.length,1);
    assert.ok(html.includes('data-open-file')&&html.includes('data-save-file'));
  }
});

test('Windows Markdown paths render directly and deduplicate across automatic and streamed cards',()=>{
  const c={t:x=>x,esc:x=>x,icon:()=>''};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'markdown-renderer.js'),'utf8'),c);
  const file='Z:\\示例 文件\\_images\\sd_1 (2)#1.png';
  const direct='![preview]('+file+')';
  const auto='![auto](local-file://'+encodeURIComponent(file)+')';
  const uri='[image](file:///'+file.replace(/\\/g,'/').toLowerCase()+')';
  for(const text of [direct,uri,auto+'\n'+direct,direct+'\n'+auto,auto+'\n\n'+'long message\n\n'.repeat(300)+uri]){
    const html=c.markdown(text);
    assert.equal(html.match(/tool-image-card/g)?.length,1);
    assert.ok(html.includes('data-preview-local=')&&html.includes('data-refine-image='));
    assert.ok(html.includes('file:///Z:/')||html.includes('file:///z:/'));
    assert.ok(html.includes('%23')&&!html.includes('!['));
  }
  assert.equal(c.markdown(direct+direct.replace('Z:','Y:')).match(/tool-image-card/g).length,2);
  assert.equal(c.markdown('[report](Z:\\示例\\output.pdf)').match(/tool-file-card/g).length,1);
  assert.equal(c.normalizeLocalCards(direct+'\n'+auto,x=>x===file).split('local-file://').length,2);
  assert.equal(c.normalizeLocalCards('~~~\n'+direct+'\n~~~'),'~~~\n'+direct+'\n~~~');
  assert.equal(c.normalizeLocalCards('![remote](https://example.org/photo.png)'),'![remote](https://example.org/photo.png)');
});

test('UCache defaults on for long runs and respects opt-out and effective steps',()=>{
  const {buildSdCacheArgs}=require('./tools.cjs');
  assert.deepEqual(buildSdCacheArgs(undefined,12),['--cache-mode','ucache','--cache-option','threshold=1.5']);
  assert.deepEqual(buildSdCacheArgs({sd_ucache:false},20),[]);
  assert.deepEqual(buildSdCacheArgs({},8).at(-1),"threshold=1.5,start=0.4,end=0.85");
  assert.deepEqual(buildSdCacheArgs({},14,0.5),[]);
});

test('search ranks query coverage without host, date or topic overrides',()=>{
 const {rankSearchResults}=require('./tools.cjs');
 const hits=['https://example.org','https://wikipedia.org','https://platform.deepseek.com'].map(url=>({title:'Index',url}));
 assert.deepEqual(rankSearchResults(hits,'Index'),hits);
 const relevant={url:'https://example.net',title:'原文 2032'};
 assert.deepEqual(rankSearchResults([...hits,relevant],'原文 2032'),[relevant,...hits]);
});
test('SVG preserves moving pivots and explicit composition',()=>{
 const svg='<svg><g transform="translate(5 4)"><animateTransform type="rotate" additive="sum" from="0 1 2" to="30 3 4"/></g></svg>';
 assert.equal(auditAndRepairSvg(svg).svg,svg);
});
test('styled SVG stays an isolated animated preview while HTML retains its own renderer',()=>{
 const c={t:x=>x,esc:x=>x,icon:()=>'',btoa};
 require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'markdown-renderer.js'),'utf8'),c);
 const code='<svg viewBox="0 0 1 1"><style>circle{fill:red}</style><circle><animate attributeName="r" values="0;1" dur="1s"/></circle></svg>';
 const html=c.markdown('```svg\n'+code+'\n```');
 const data=html.match(/data:image\/svg\+xml;base64,([^"]+)/);
 assert.ok(data);
 const decoded=Buffer.from(data[1],'base64').toString();
 assert.match(decoded,/<animate/);
 assert.match(decoded,/xmlns=/);
 assert.doesNotMatch(c.markdown('```html\n<body>'+code+'</body>\n```'),/class="svg-card"/);
});
test('tool memory parks only owned models under pressure and restores on failure',async()=>{
 const {withToolMemory}=require('./tools.cjs'),events=[];
 const st={online:true,owned:true,freeMiB:1024};
 const runtime={status:async()=>st,stop:async()=>events.push('stop'),start:async()=>events.push('start'),ensureReady:async()=>events.push('ready')};
 const context={runtime,lockImage:()=>events.push('lock'),unlockImage:()=>events.push('unlock')};
 await assert.rejects(withToolMemory(context,4096,async()=>{throw Error('bad mesh')}),/bad mesh/);
 assert.deepEqual(events,['lock','stop','start','ready','unlock']);
 events.length=0;
 for(const cfg of [{owned:false},{owned:true,freeMiB:6000},{sleeping:true,freeMiB:20}]){
  Object.assign(st,cfg);
  await withToolMemory(context,4096,async()=>events.push('run'));
 }
 assert.deepEqual(events,['run','run','run']);
});
