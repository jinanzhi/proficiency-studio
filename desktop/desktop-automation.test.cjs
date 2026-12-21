const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execManageFiles, isProtectedSystemPath } = require('./agent-scaffold.cjs');
const { classifyBrowserAction, classifyDesktopAction, execBrowserControl, execDesktopGui } = require('./desktop-automation.cjs');
const { BUILTIN_TOOLS, getToolDefinitions, toolSystemPrompt, executeTool } = require('./tools.cjs');

test('manage_files: stat is readonly, batch move/copy/trash work safely with approval', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-manage-'));
  const work = path.join(tmp, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'a.txt'), 'hello', 'utf8');
  fs.writeFileSync(path.join(work, 'b.txt'), 'world world world', 'utf8');

  // 1. stat requires no approval even in readonly mode
  const st = await execManageFiles(tmp, { action: 'stat', path: '.' }, { workRoot: work, readonly: true });
  assert.equal(st.ok, true);
  assert.equal(st.file_count, 2);
  assert.equal(st.top_items[0].name, 'b.txt');

  // 2. readonly rejects mutate
  await assert.rejects(() => execManageFiles(tmp, { action: 'mkdir', path: 'archive' }, { workRoot: work, readonly: true }), /只读模式/);

  const created=await execManageFiles(tmp,{action:'mkdir',path:'nested/docs'},{workRoot:work});
  assert.equal(created.ok,true);

  // 3. batch move asks approval once with mutate risk
  const approvals = [];
  const approve = async (req) => { approvals.push(req); return true; };
  const mv = await execManageFiles(tmp, {
    action: 'move',
    items: [
      { path: 'a.txt', dest: 'archive/a.txt' },
      { path: 'b.txt', dest: 'archive/b.txt' }
    ]
  }, { workRoot: work, requestApproval: approve });
  assert.equal(mv.ok, true);
  assert.equal(mv.count, 2);
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].risk, 'mutate');
  assert.equal(fs.existsSync(path.join(work, 'archive', 'a.txt')), true);

  // 4. trash uses high risk and moves to safe trash (non-destructive)
  const tr = await execManageFiles(tmp, { action: 'trash', path: 'archive/a.txt' }, { workRoot: work, requestApproval: approve });
  assert.equal(tr.ok, true);
  assert.equal(approvals[1].risk, 'high');
  assert.equal(fs.existsSync(path.join(work, 'archive', 'a.txt')), false);
  assert.equal(fs.existsSync(tr.results[0].trashed_to), true);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('manage_files: blocks protected system roots', () => {
  assert.equal(isProtectedSystemPath('/'), true);
  assert.equal(isProtectedSystemPath('/etc'), true);
  assert.equal(isProtectedSystemPath('/usr'), true);
});

test('browser_control: risk depends on declared effects and execution scope', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-browser-'));
  const stateFile = path.join(tmp, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({
    refs: {
      b4: {kind:'input(text)',label:'编号'},
      b1: { kind: 'button', label: '存为草稿' },
      b2: { kind: 'button', label: '立即发布章节' },
      b3: { kind: 'button', label: '删除草稿' }
    }
  }), 'utf8');

  const fill={action:'fill',ref:'b4',text:'test'};
  assert.equal(classifyBrowserAction(fill,{stateFile}).needsApproval,false);
  assert.equal(classifyBrowserAction({...fill,file_path:'a.txt'},{stateFile}).needsApproval,true);
  assert.equal(classifyBrowserAction({...fill,cdp_url:'http://localhost:9222'},{stateFile}).needsApproval,true);
  assert.equal(classifyBrowserAction({ action: 'status' }, { stateFile }).needsApproval, false);
  assert.equal(classifyBrowserAction({ action: 'snapshot' }, { stateFile }).needsApproval, false);
  assert.equal(classifyBrowserAction({ action: 'click', ref: 'b1' }, { stateFile }).risk, 'mutate');
  assert.equal(classifyBrowserAction({ action: 'click', ref: 'b2' }, { stateFile }).needsApproval, false);
  assert.equal(classifyBrowserAction({ action: 'click', ref: 'b3',irreversible:true }, { stateFile }).risk, 'high');
  assert.equal(classifyBrowserAction({ action: 'eval_js', script: '1+1' }, { stateFile }).risk, 'high');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('desktop_gui: unbound hotkeys and irreversible actions require confirmation', () => {
  const input={action:'type_control',window_title:'Example',control_name:'Notes',text:'Hello'};
  assert.equal(classifyDesktopAction(input).needsApproval,false);
  assert.equal(classifyDesktopAction({...input,clear:true}).needsApproval,false);
  for(const extra of [{file_path:'x'}]){
    assert.equal(classifyDesktopAction({...input,...extra}).needsApproval,true);
  }
  assert.equal(classifyDesktopAction({ action: 'status' }).needsApproval, false);
  assert.equal(classifyDesktopAction({ action: 'list_windows' }).needsApproval, false);
  assert.equal(classifyDesktopAction({ action: 'screenshot' }).needsApproval, false);
  assert.equal(classifyDesktopAction({ action: 'hotkey', keys: ['ctrl', 's'] }).risk, 'high');
  assert.equal(classifyDesktopAction({ action: 'hotkey', keys: ['alt', 'f4'] }).risk, 'high');
  assert.equal(classifyDesktopAction({ action: 'click_control', control_name: '永久删除',irreversible:true }).risk, 'high');
});

test('window pointer never falls back to real input when a frame is missing',async()=>{
  const click={action:'click_xy',x:10,y:20,window_title:'Fixture'};
  const denied=await execDesktopGui('.',click,{sessionId:'missing'});
  assert.equal(denied.ok,false);
  assert.match(denied.error,/screenshot/);
  assert.equal(classifyDesktopAction({...click,foreground:true}).needsApproval,false);
  assert.equal(classifyDesktopAction({...click,foreground:true,window_title:''}).needsApproval,true);
  assert.equal(classifyDesktopAction({action:'move_xy'}).needsApproval,false);
});
test('background input still obeys readonly mode',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'readonly-input-'));
  try{
    await assert.rejects(()=>execDesktopGui(root,{action:'type_control',window_title:'App',control_name:'Edit',text:'x'},{readonly:true}),/只读/);
    const dir=path.join(root,'data','tool_outputs');
    fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(dir,'browser_last_snapshot.json'),JSON.stringify({refs:{b1:{label:'Query'}}}));
    await assert.rejects(()=>execBrowserControl(root,{action:'fill',ref:'b1',text:'x'},{readonly:true}),/只读/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('browser_kit.py & desktop_kit.py status execute cleanly via Python runtime', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-pykit-'));
  const bRes = await execBrowserControl(tmp, { action: 'status' });
  assert.equal(typeof bRes, 'object');
  assert.equal('playwright_installed' in bRes || 'error' in bRes, true);

  const dRes = await execDesktopGui(tmp, { action: 'status' });
  assert.equal(dRes.ok, true);
  assert.equal(typeof dRes.modules, 'object');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('tools.cjs exposes manage_files, browser_control, desktop_gui and respects toggle', async () => {
  assert.equal(BUILTIN_TOOLS.some(t => t.id === 'desktop_automation'), true);
  const defs = getToolDefinitions({ local_agent: true, desktop_automation: true });
  const names = defs.map(d => d.function.name);
  assert.equal(names.includes('manage_files'), true);
  assert.equal(names.includes('browser_control'), true);
  assert.equal(names.includes('desktop_gui'), true);

  const disabledDefs = getToolDefinitions({ local_agent: true, desktop_automation: false });
  const disabledNames = disabledDefs.map(d => d.function.name);
  assert.equal(disabledNames.includes('browser_control'), false);
  assert.equal(disabledNames.includes('desktop_gui'), false);

  const prompt = toolSystemPrompt({ local_agent: true, desktop_automation: true });
  assert.match(prompt, /manage_files/);
  assert.match(prompt, /browser_control/);
  assert.match(prompt, /desktop_gui/);

  await assert.rejects(
    () => executeTool('browser_control', { action: 'status' }, { builtinTools: { desktop_automation: false } }),
    /未启用/
  );
});

test('workspace-main.cjs imports canonicalToolName from tools.cjs', () => {
  const src = fs.readFileSync(path.join(__dirname, 'workspace-main.cjs'), 'utf8');
  assert.match(src, /const\s*\{[^}]*\bcanonicalToolName\b[^}]*\}\s*=\s*require\(['"]\.\/tools\.cjs['"]\)/);
});

test('validateHtmlInlineJs catches syntax errors like stray parenthesis', () => {
  const { validateHtmlInlineJs } = require('./tools.cjs');
  assert.equal(validateHtmlInlineJs('<script>const x = [1,2]; x.splice(0, 1);</script>'), '');
  const err = validateHtmlInlineJs('<script>const x = [1,2]; x.splice(0, 1));</script>');
  assert.ok(err.length > 0);
});
test('shared interaction policy keeps regular controls automatic and readonly isolated',async()=>{
 for(const args of [{action:'click',selector:'#preview'},{action:'press',key:'Enter'},{action:'fill',selector:'#query',text:'a'}]){
   assert.equal(classifyBrowserAction(args).needsApproval,false);
   await assert.rejects(()=>execBrowserControl('.',args,{readonly:true}),/只读/);
 }
 for(const args of [{action:'click_control',window_title:'App',control_name:'Preview'},{action:'focus_window',window_title:'App'}]){
   assert.equal(classifyDesktopAction(args).needsApproval,false);
   await assert.rejects(()=>execDesktopGui('.',args,{readonly:true}),/只读/);
 }
 for(const label of ['确认支付','永久删除','Publish']){
   assert.equal(classifyDesktopAction({action:'click_control',control_name:label,window_title:'App',irreversible:true}).risk,'high');
   assert.equal(classifyBrowserAction({action:'click',text:label,irreversible:true}).risk,'high');
 }
});
test('ordinary upload is scoped to session artifacts and selected attachments',t=>{
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'upload-scope-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'data','tool_outputs','sessions','a');
 fs.mkdirSync(dir,{recursive:true});
 const file_path=path.join(dir,'sample.txt');
 fs.writeFileSync(file_path,'test');
 const args={action:'upload',file_path};
 for(const action of ['launch','open']){
   const url=require('node:url').pathToFileURL(file_path).href+'?v=2#preview';
   assert.equal(classifyBrowserAction({action,url},{root,sessionId:'a'}).needsApproval,false);
   assert.equal(classifyBrowserAction({action,url},{root,sessionId:'b'}).needsApproval,true);
   assert.equal(classifyBrowserAction({action,url:'file://host/share/a'},{root,sessionId:'a'}).needsApproval,true);
 }
 assert.equal(classifyBrowserAction(args,{root,sessionId:'a'}).needsApproval,false);
 assert.equal(classifyBrowserAction(args,{root,sessionId:'b'}).needsApproval,true);
 assert.equal(classifyBrowserAction(args,{files:[file_path]}).needsApproval,false);
 assert.equal(classifyBrowserAction({...args,irreversible:true},{files:[file_path]}).needsApproval,true);
 assert.equal(classifyDesktopAction({action:'hotkey',window_title:'Notes',keys:['ctrl','a']}).needsApproval,false);
});

test('page key events stay in the managed browser and missing keys do not submit',async()=>{
 for(const key of ['Space','a','Shift+Tab','Control+a',' ']){
  assert.equal(classifyBrowserAction({action:'press',key}).needsApproval,false);
  await assert.rejects(()=>execBrowserControl('.',{action:'press',key},{readonly:true}),/只读/);
 }
 const missing=await execBrowserControl('.',{action:'press'},{requestApproval:()=>assert.fail()});
 assert.match(missing.error,/key/);
});

test('managed script evaluation defers approval to the live session page only', () => {
  const scope={root:os.tmpdir(),sessionId:'test'};
  const args={action:'eval_js',script:'document.title'};
  assert.equal(classifyBrowserAction(args,scope).risk,'mutate');
  for(const patch of [{irreversible:true},{cdp_url:'http://localhost:9222'}])
    assert.equal(classifyBrowserAction({...args,...patch},scope).needsApproval,true);
  for(const sessionId of [undefined,'..','other/session'])
    assert.equal(classifyBrowserAction(args,{...scope,sessionId}).needsApproval,true);
});
