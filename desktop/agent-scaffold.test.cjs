const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  classifyShellCommand,
  truncateOutput,
  execRunShell,
  execReadFile,
  execEditFile,
  execSearchFiles,
  listCustomSkills,
  readCustomSkill
} = require('./agent-scaffold.cjs');
const { getToolGuide, executeTool } = require('./tools.cjs');

test('classifyShellCommand separates readonly, mutate, high-risk, and hard-blocked commands', () => {
  assert.equal(classifyShellCommand('git status').level, 'readonly');
  assert.equal(classifyShellCommand('cat ~/.config/illustrious-xl/_guide.txt 2>/dev/null || cat /data/illustrious-xl/_guides/*.txt 2>/dev/null | head -100').level, 'readonly');
  assert.equal(classifyShellCommand('echo hi > out.txt').level, 'mutate');
  assert.equal(classifyShellCommand('cat a.txt && rm -rf ./tmp').level, 'high');
  assert.equal(classifyShellCommand('dir').level, 'readonly');
  assert.equal(classifyShellCommand('node -c app.js').level, 'readonly');
  assert.equal(classifyShellCommand('node deploy.cjs').level, 'mutate');
  assert.equal(classifyShellCommand('dir > out.txt').level, 'mutate');
  assert.equal(classifyShellCommand('npm install lodash').level, 'high');
  assert.equal(classifyShellCommand('rm -rf /').level, 'blocked');
  assert.equal(classifyShellCommand('format C:').level, 'blocked');
  assert.equal(classifyShellCommand('shutdown /s /t 0').level, 'blocked');
});

test('truncateOutput preserves short output and saves full log for long output', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-trunc-'));
  try {
    const shortRes = truncateOutput('hello world', { logDir: tmp });
    assert.equal(shortRes.truncated, false);
    assert.equal(shortRes.text, 'hello world');

    const big = 'A'.repeat(2000) + 'MIDDLE' + 'Z'.repeat(3000);
    const longRes = truncateOutput(big, { headChars: 500, tailChars: 500, logDir: tmp });
    assert.equal(longRes.truncated, true);
    assert.ok(longRes.logPath && fs.existsSync(longRes.logPath));
    assert.equal(fs.readFileSync(longRes.logPath, 'utf8'), big);
    assert.match(longRes.text, /^A{500}/);
    assert.match(longRes.text, /Z{500}$/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('read_file, edit_file, and search_files work end-to-end with approval guard', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-scaffold-'));
  try {
    // Denied edit does not create file
    const denied = await execEditFile(tmp, { path: 'demo.txt', new_str: 'line1\nline2\nline3', create_if_missing: true }, {
      workRoot: tmp,
      requestApproval: async () => false
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.denied, true);
    assert.equal(fs.existsSync(path.join(tmp, 'demo.txt')), false);

    // Approved create + read + surgical edit
    const created = await execEditFile(tmp, { path: 'demo.txt', new_str: 'alpha\nbeta\ngamma', create_if_missing: true }, {
      workRoot: tmp,
      requestApproval: async () => true
    });
    assert.equal(created.ok, true);
    assert.equal(created.created, true);

    const readRes = execReadFile(tmp, { path: 'demo.txt', start_line: 2, end_line: 3 }, { workRoot: tmp });
    assert.equal(readRes.total_lines, 3);
    assert.equal(readRes.content, '2: beta\n3: gamma');

    const edited = await execEditFile(tmp, { path: 'demo.txt', old_str: 'beta', new_str: 'BETA_FIXED' }, {
      workRoot: tmp,
      requestApproval: async () => true
    });
    assert.equal(edited.ok, true);
    assert.equal(fs.readFileSync(path.join(tmp, 'demo.txt'), 'utf8'), 'alpha\nBETA_FIXED\ngamma');

    const searchRes = execSearchFiles(tmp, { query: 'BETA_FIXED' }, { workRoot: tmp });
    assert.equal(searchRes.matches.length, 1);
    assert.equal(searchRes.matches[0].line, 2);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('run_shell auto-runs readonly commands and prompts for mutating commands', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-shell-'));
  try {
    let promptCount = 0;
    const ro = await execRunShell(tmp, { command: 'echo hello_scaffold' }, {
      workRoot: tmp,
      requestApproval: async () => { promptCount++; return true; }
    });
    assert.equal(ro.ok, true);
    assert.equal(ro.stdout, 'hello_scaffold');
    assert.equal(promptCount, 0);

    const mutDenied = await execRunShell(tmp, { command: 'node -e "console.log(123)"' }, {
      workRoot: tmp,
      requestApproval: async () => { promptCount++; return false; }
    });
    assert.equal(mutDenied.denied, true);
    assert.equal(promptCount, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('custom skills in data/skills are discovered and readable via get_tool_guide', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-skills-'));
  try {
    const dir = path.join(tmp, 'data', 'skills');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ppt_design.md'), '# PPT 排版审美规范\n每页不超过 40 字。', 'utf8');
    const skills = listCustomSkills(tmp);
    assert.ok(skills.some(s => s.name === 'ppt_design'));
    assert.equal(skills.find(s => s.name === 'ppt_design').name, 'ppt_design');
    assert.match(skills.find(s => s.name === 'ppt_design').summary, /PPT 排版审美规范/);

    const guide = getToolGuide('local_agent', tmp);
    assert.ok(guide.skills.some(s => s.name === 'web_app'));
    const loaded = await executeTool('get_tool_guide', { topic: 'local_agent', skill: 'ppt_design' }, { root: tmp });
    assert.match(loaded.content, /每页不超过 40 字/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('edit_file matches LF old_str against Windows CRLF files and preserves CRLF', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-crlf-'));
  try {
    const fp = path.join(tmp, 'win.txt');
    fs.writeFileSync(fp, 'line1\r\nline2\r\nline3\r\n', 'utf8');
    const res = await execEditFile(tmp, { path: 'win.txt', old_str: 'line1\nline2', new_str: 'line1\nLINE_TWO' }, {
      workRoot: tmp,
      requestApproval: async () => true
    });
    assert.equal(res.ok, true);
    assert.equal(fs.readFileSync(fp, 'utf8'), 'line1\r\nLINE_TWO\r\nline3\r\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('unified get_tool_guide exposes plugins topic only when enabled plugins exist and searches plugins + skills cleanly', async () => {
  const { getToolDefinitions, executeTool } = require('./tools.cjs');
  const withoutPlugins = getToolDefinitions({ local_agent: true }, { plugins: [] });
  const guideWithout = withoutPlugins.find(d => d.function.name === 'get_tool_guide');
  assert.ok(guideWithout && !guideWithout.function.parameters.properties.topic.enum.includes('plugins'));

  const withPlugins = getToolDefinitions({ local_agent: true }, { plugins: [{ id: 'p1', name: 'Notion MCP', type: 'mcp', target: 'https://mcp.notion.so', enabled: true }] });
  const guideWith = withPlugins.find(d => d.function.name === 'get_tool_guide');
  assert.ok(guideWith && guideWith.function.parameters.properties.topic.enum.includes('plugins'));
  assert.equal(withPlugins.some(d => d.function.name === 'tool_search'), false);

  const res = await executeTool('get_tool_guide', { topic: 'plugins', query: 'notion' }, {
    root: __dirname,
    plugins: [{ id: 'p1', name: 'Notion MCP', type: 'mcp', target: 'https://mcp.notion.so', enabled: true }]
  });
  assert.equal(res.ok, true);
  assert.equal(res.matches.some(m => m.kind === 'plugin' && m.name === 'Notion MCP'), true);
});

test('classifyShellCommand allows pure readonly && chains while rejecting background &', () => {
  assert.equal(classifyShellCommand('git status && git log -n 3').level, 'readonly');
  assert.notEqual(classifyShellCommand('git status & echo hi').level, 'readonly');
});

test('auto-approves edit_file and single-file delete strictly inside data/agent_workspace', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-sandbox-auto-'));
  try {
    let prompts = 0;
    const approve = async () => { prompts++; return true; };
    const ws = path.join(tmp, 'data', 'agent_workspace');
    fs.mkdirSync(ws, { recursive: true });

    const created = await execEditFile(tmp, { path: 'game.html', new_str: '<h1>ok</h1>', create_if_missing: true }, {
      workRoot: ws,
      requestApproval: approve
    });
    assert.equal(created.ok, true);
    assert.equal(prompts, 0);

    const rmCmd = process.platform === 'win32'
      ? `Remove-Item "${path.join(ws, 'game.html')}" -Force`
      : `rm -f "${path.join(ws, 'game.html')}"`;
    const delRes = await execRunShell(tmp, { command: rmCmd }, {
      workRoot: ws,
      requestApproval: approve
    });
    assert.equal(delRes.ok, true);
    assert.equal(prompts, 0);
    assert.equal(fs.existsSync(path.join(ws, 'game.html')), false);

    // Outside sandbox must still ask approval
    await execEditFile(tmp, { path: path.join(tmp, 'outside.txt'), new_str: 'x', create_if_missing: true }, {
      workRoot: ws,
      requestApproval: approve
    });
    assert.equal(prompts, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('show_file is exposed as a readonly core tool and returns file card metadata without approval', async () => {
  const { getToolDefinitions, executeTool } = require('./tools.cjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prof-show-file-'));
  try {
    const ws = path.join(tmp, 'data', 'agent_workspace');
    fs.mkdirSync(ws, { recursive: true });
    const htmlPath = path.join(ws, 'demo.html');
    fs.writeFileSync(htmlPath, '<!doctype html><html><body>hi</body></html>', 'utf8');

    const defs = getToolDefinitions({ mode: 'readonly', local_agent: true });
    assert.equal(defs.some(d => d.function?.name === 'show_file'), true);

    const res = await executeTool('show_file', JSON.stringify({ path: 'demo.html' }), {
      root: tmp,
      workRoot: ws,
      builtinTools: { mode: 'readonly', local_agent: true }
    });
    assert.equal(res.ok, true);
    assert.equal(res.path, htmlPath);
    assert.equal(res.files.length, 1);
    assert.equal(res.files[0].name, 'demo.html');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('repeat creation reuses matching bytes and preserves conflicting originals',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'repeat-create-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const create=new_str=>execEditFile(root,{path:'hello.json',new_str,create_if_missing:true});
  const a=await create('{"message":"你好"}');
  assert.equal((await create('{"message":"你好"}')).reused,true);
  const b=await create('{"message":"再见"}');
  assert.equal(path.basename(b.path),'hello (1).json');
  assert.equal((await create('{"message":"再见"}')).path,b.path);
  assert.equal(fs.readFileSync(a.path,'utf8'),'{"message":"你好"}');
  await assert.rejects(execEditFile(root,{path:'hello.json',new_str:'oops'}),/old_str/);
});
