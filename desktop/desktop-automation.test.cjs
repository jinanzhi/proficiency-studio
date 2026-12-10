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

test('browser_control: risk classification flags publish/delete buttons and eval_js as high', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-browser-'));
  const stateFile = path.join(tmp, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({
    refs: {
      b1: { kind: 'button', label: '存为草稿' },
      b2: { kind: 'button', label: '立即发布章节' },
      b3: { kind: 'button', label: '删除草稿' }
    }
  }), 'utf8');

  assert.equal(classifyBrowserAction({ action: 'status' }, { stateFile }).needsApproval, false);
  assert.equal(classifyBrowserAction({ action: 'snapshot' }, { stateFile }).needsApproval, false);
  assert.equal(classifyBrowserAction({ action: 'click', ref: 'b1' }, { stateFile }).risk, 'mutate');
  assert.equal(classifyBrowserAction({ action: 'click', ref: 'b2' }, { stateFile }).risk, 'high');
  assert.equal(classifyBrowserAction({ action: 'click', ref: 'b3' }, { stateFile }).risk, 'high');
  assert.equal(classifyBrowserAction({ action: 'eval_js', script: '1+1' }, { stateFile }).risk, 'high');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('desktop_gui: risk classification flags dangerous hotkeys and destructive buttons', () => {
  assert.equal(classifyDesktopAction({ action: 'status' }).needsApproval, false);
  assert.equal(classifyDesktopAction({ action: 'list_windows' }).needsApproval, false);
  assert.equal(classifyDesktopAction({ action: 'screenshot' }).needsApproval, false);
  assert.equal(classifyDesktopAction({ action: 'hotkey', keys: ['ctrl', 's'] }).risk, 'mutate');
  assert.equal(classifyDesktopAction({ action: 'hotkey', keys: ['alt', 'f4'] }).risk, 'high');
  assert.equal(classifyDesktopAction({ action: 'click_control', control_name: '永久删除' }).risk, 'high');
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
