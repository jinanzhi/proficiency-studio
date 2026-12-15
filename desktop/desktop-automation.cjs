const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pythonCandidates, pythonModuleDir } = require('./python-runtime.cjs');

const BROWSER_READONLY_ACTIONS = new Set(['status', 'tabs', 'snapshot']);
const DESKTOP_READONLY_ACTIONS = new Set(['status', 'list_windows', 'inspect_window', 'screenshot']);

const HIGH_RISK_LABEL_RE = /(发布|发表|立即发布|定时发布|正式发布|提交审核|提交订单|确认支付|付款|删除|清空|永久删除|注销|覆盖|publish|delete|remove|submit\s*order|checkout|pay\s*now)/i;
const HIGH_RISK_HOTKEY_RE = /^(?:alt\+f4|ctrl\+alt\+del|win\+l|win\+r|shift\+delete)$/i;

function readBrowserRefLabel(stateFile, ref) {
  if (!stateFile || !ref || !fs.existsSync(stateFile)) return '';
  try {
    const data = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return String(data?.refs?.[ref]?.label || '');
  } catch {
    return '';
  }
}

function classifyBrowserAction(args = {}, { stateFile = '' } = {}) {
  const action = String(args.action || 'status').trim().toLowerCase();
  if (BROWSER_READONLY_ACTIONS.has(action)) {
    return { needsApproval: false, risk: 'safe', reason: '只读浏览器状态/控件树查询，自动放行' };
  }
  if (action === 'eval_js') {
    return { needsApproval: true, risk: 'high', reason: '在网页中执行自定义 JavaScript' };
  }
  if (action === 'click') {
    const label = readBrowserRefLabel(stateFile, args.ref) || String(args.text || args.selector || '');
    if (HIGH_RISK_LABEL_RE.test(label)) {
      return { needsApproval: true, risk: 'high', reason: `点击高危提交/发布/删除控件「${label.slice(0, 40)}」` };
    }
    return { needsApproval: true, risk: 'mutate', reason: `点击网页控件${label ? `「${label.slice(0, 40)}」` : ''}` };
  }
  if (action === 'upload') {
    return { needsApproval: true, risk: 'mutate', reason: '向网页上传本地文件' };
  }
  return { needsApproval: true, risk: 'mutate', reason: `浏览器交互操作（${action}）` };
}

function classifyDesktopAction(args = {}) {
  const action = String(args.action || 'status').trim().toLowerCase();
  if (DESKTOP_READONLY_ACTIONS.has(action)) {
    return { needsApproval: false, risk: 'safe', reason: '只读桌面窗口/截屏查询，自动放行' };
  }
  if (action === 'hotkey') {
    const keys = Array.isArray(args.keys) ? args.keys.join('+') : String(args.keys || '');
    if (HIGH_RISK_HOTKEY_RE.test(keys.replace(/\s+/g, ''))) {
      return { needsApproval: true, risk: 'high', reason: `系统级快捷键（${keys}）` };
    }
  }
  if (action === 'click_control' && HIGH_RISK_LABEL_RE.test(String(args.control_name || ''))) {
    return { needsApproval: true, risk: 'high', reason: `点击高危按钮「${String(args.control_name).slice(0, 40)}」` };
  }
  return { needsApproval: true, risk: 'mutate', reason: `桌面键鼠/窗口操作（${action}）` };
}

function runPythonJson(root, scriptName, payload, { timeoutMs = 45000, signal } = {}) {
  const script = path.join(pythonModuleDir, scriptName);
  if (!fs.existsSync(script)) {
    return Promise.resolve({ ok: false, error: `缺少自动化脚本：${scriptName}` });
  }
  const candidates = pythonCandidates(root, [script]);
  const inputJson = JSON.stringify(payload || {});

  const tryOne = (bin, args) => new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: path.dirname(script),
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    });
    let stdout = '', stderr = '', done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      if (process.platform === 'win32' && child.pid) { try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch {} } try { child.kill('SIGKILL'); } catch {}
      resolve({ ok: false, error: `${scriptName} 执行超时（>${Math.round(timeoutMs / 1000)}s）` });
    }, timeoutMs);
    const onAbort = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (process.platform === 'win32' && child.pid) { try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch {} } try { child.kill('SIGKILL'); } catch {}
      reject(Error('已中止执行'));
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
    child.stdout.on('data', d => { if (stdout.length < 200000) stdout += d.toString('utf8'); });
    child.stderr.on('data', d => { if (stderr.length < 100000) stderr += d.toString('utf8'); });
    child.on('error', err => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', code => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (code === 9009 || /Microsoft Store|Python was not found/i.test(stderr)) {
        const e = Error(stderr || 'Python 未就绪');
        e.code = 'ENOENT';
        return reject(e);
      }
      const trimmed = stdout.trim();
      if (trimmed) {
        try { return resolve(JSON.parse(trimmed)); } catch {}
      }
      resolve({ ok: false, error: (stderr || trimmed || `退出码 ${code}`).slice(0, 500) });
    });
    try {
      child.stdin.write(inputJson, 'utf8');
      child.stdin.end();
    } catch {}
  });

  return (async () => {
    let lastErr;
    for (const [bin, args] of candidates) {
      try {
        const result=await tryOne(bin,args);
        if(bin==='py'&&/^No installed Python found!/i.test(result?.error||''))continue;
        return result;
      } catch (e) {
        lastErr = e;
        if (e.code !== 'ENOENT') throw e;
      }
    }
    return { ok: false, error: '未找到可用的 Python 3：' + (lastErr?.message || '') };
  })();
}

async function execBrowserControl(root, args = {}, { sessionId, requestApproval, onStatus, signal, readonly = false } = {}) {
  const stateFile = root ? path.join(root, 'data', 'tool_outputs', ...(sessionId?['sessions',sessionId]:[]), 'browser_last_snapshot.json') : '';
  const profileDir = root ? path.join(root, 'data', 'browser_profile') : '';
  const riskInfo = classifyBrowserAction(args, { stateFile });
  if (readonly && riskInfo.needsApproval) throw Error('只读模式禁止修改或点击浏览器页面');

  if (riskInfo.needsApproval) {
    if (typeof requestApproval !== 'function') throw Error('该浏览器操作需要用户确认');
    onStatus?.('等待你确认浏览器操作…');
    const detailLines = [`动作：${args.action || ''}`];
    if (args.url) detailLines.push(`网址：${args.url}`);
    if (args.ref) {
      const lbl = readBrowserRefLabel(stateFile, args.ref);
      detailLines.push(`目标控件：${args.ref}${lbl ? `（「${lbl}」）` : ''}`);
    }
    if (args.file_path) detailLines.push(`注入文件：${args.file_path}`);
    else if (args.text) detailLines.push(`输入内容：${String(args.text).slice(0, 180)}`);
    if (args.script) detailLines.push(`脚本：${String(args.script).slice(0, 260)}`);
    const approved = await requestApproval({
      tool: 'browser_control',
      title: `允许执行浏览器操作？（${riskInfo.reason}）`,
      risk: riskInfo.risk,
      detail: detailLines.join('\n')
    });
    if (!approved) return { ok: false, denied: true, error: '用户拒绝执行该浏览器操作' };
  }

  onStatus?.(`正在执行浏览器操作：${args.action || 'status'}…`);
  return runPythonJson(root, 'browser_kit.py', { ...args, profile_dir: profileDir, state_file: stateFile }, { signal });
}

async function execDesktopGui(root, args = {}, { requestApproval, onStatus, signal, sessionId, visionActive = false, readonly = false } = {}) {
  const riskInfo = classifyDesktopAction(args);
  if (readonly && riskInfo.needsApproval) throw Error('只读模式禁止桌面键鼠操控');

  if (riskInfo.needsApproval) {
    if (typeof requestApproval !== 'function') throw Error('该桌面操控需要用户确认');
    onStatus?.('等待你确认桌面操作…');
    const detailLines = [`动作：${args.action || ''}`];
    if (args.window_title) detailLines.push(`目标窗口：${args.window_title}`);
    if (args.control_name) detailLines.push(`控件：${args.control_name}`);
    if (args.keys) detailLines.push(`快捷键：${Array.isArray(args.keys) ? args.keys.join('+') : args.keys}`);
    if (args.file_path) detailLines.push(`粘贴文件：${args.file_path}`);
    else if (args.text) detailLines.push(`输入内容：${String(args.text).slice(0, 180)}`);
    if (args.x !== undefined && args.y !== undefined) detailLines.push(`坐标：(${args.x}, ${args.y})${args.to_x !== undefined ? ` → (${args.to_x}, ${args.to_y})` : ''}`);
    const approved = await requestApproval({
      tool: 'desktop_gui',
      title: `允许执行桌面操控？（${riskInfo.reason}）`,
      risk: riskInfo.risk,
      detail: detailLines.join('\n')
    });
    if (!approved) return { ok: false, denied: true, error: '用户拒绝执行该桌面操控' };
  }

  const payload = { ...args };
  if (String(args.action || '').toLowerCase() === 'screenshot' && root) {
    const outDir = sessionId
      ? path.join(root, 'data', 'tool_outputs', 'sessions', String(sessionId), 'screenshots')
      : path.join(root, 'data', 'tool_outputs', 'screenshots');
    fs.mkdirSync(outDir, { recursive: true });
    payload.out_path = path.join(outDir, `screen_${Date.now()}.png`);
  }

  onStatus?.(`正在执行桌面操作：${args.action || 'status'}…`);
  const res = await runPythonJson(root, 'desktop_kit.py', payload, { signal });
  if (res?.ok && res.path && visionActive && fs.existsSync(res.path)) {
    try {
      const b64 = fs.readFileSync(res.path).toString('base64');
      res._visionPreviewDataUrl = 'data:image/png;base64,' + b64;
      res._visionKind = 'desktop_screenshot';
    } catch {}
  }
  return res;
}

module.exports = {
  BROWSER_READONLY_ACTIONS,
  DESKTOP_READONLY_ACTIONS,
  classifyBrowserAction,
  classifyDesktopAction,
  readBrowserRefLabel,
  execBrowserControl,
  execDesktopGui
};
