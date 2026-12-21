const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const {ordinaryPath}=require('./lib/routine-files.cjs');
const IGNORE_DIRS = new Set([
  'node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', '.cache',
  'models', 'loras', 'downloads', 'apps', 'vendor'
]);

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.pdf', '.zip', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.gguf', '.safetensors', '.ckpt', '.pth', '.bin', '.mp3',
  '.mp4', '.wav', '.avi', '.mkv', '.woff', '.woff2', '.ttf', '.otf', '.sqlite', '.db', '.pyc'
]);

const HARD_BLOCKED_PATTERNS = [
  /\bformat\s+[a-z]:/i,
  /\bdiskpart\b/i,
  /\bshutdown\b/i,
  /\brestart-computer\b/i,
  /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(\/|~|\$home|\*)/i,
  /\bremove-item\b[^\n]*-recurse[^\n]*([a-z]:\\(?:\s|$|"|')|\$env:)/i,
  /\bdel\s+\/[a-z]*s[a-z]*\s+\/[a-z]*q[a-z]*\s+[a-z]:\\(?:\s|$|"|')/i,
  /\brd\s+\/s\s+\/q\s+[a-z]:\\(?:\s|$|"|')/i
];

const READONLY_PREFIXES = [
  /^(dir|ls|pwd|whoami|hostname|echo|type|cat|head|tail|wc|findstr|rg|grep|where|which|sort|uniq|cut|tr)\b/i,
  /^(get-itemproperty|get-psdrive|get-process|get-childitem|gci|get-content|gc|get-location|gl|select-string|sls|select-object|select|test-path|measure-object)\b/i,
  /^git\s+(status|log|diff|show|rev-parse|ls-files)\b/i,
  /^node\s+(-c|--check|-v|--version)\b/i,
  /^python3?\s+(--version|-V)\b/i
];

function resolveWorkRoot(root, projectFolder) {
  if (projectFolder && typeof projectFolder === 'string') {
    const resolved = path.resolve(projectFolder);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) return resolved;
  }
  const fallback = path.join(root, 'data', 'agent_workspace');
  fs.mkdirSync(fallback, { recursive: true });
  return fallback;
}

function isInsideRoot(workRoot, targetPath) {
  const rel = path.relative(path.resolve(workRoot), path.resolve(targetPath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isInsideAgentSandbox(root, targetPath) {
  if (!root || !targetPath) return false;
  return [
    path.join(root, 'data', 'agent_workspace'),
    path.join(root, 'data', 'tool_outputs')
  ].some(sb => isInsideRoot(sb, targetPath));
}

function isSafeSandboxSingleDelete(root, cwd, command) {
  if (!isInsideAgentSandbox(root, cwd)) return false;
  const cmd = String(command || '').trim();
  if (/[;&|`\r\n><*?]/.test(cmd)) return false;
  if (/(?:^|\s)(?:-r|-rf|-fr|--recursive|-recurse|\/s|\/q)(?:\s|$)/i.test(cmd)) return false;
  const m = cmd.match(/^(?:remove-item|rm|del|erase)\s+(?:-force\s+|-f\s+)?(?:"([^"]+)"|'([^']+)'|([^\s-]+))(?:\s+(?:-force|-f))*$/i);
  if (!m) return false;
  const rawTarget = m[1] || m[2] || m[3] || '';
  if (!rawTarget) return false;
  const resolved = path.isAbsolute(rawTarget) ? path.resolve(rawTarget) : path.resolve(cwd, rawTarget);
  return isInsideAgentSandbox(root, resolved) && resolved !== path.resolve(path.join(root, 'data', 'agent_workspace')) && resolved !== path.resolve(path.join(root, 'data', 'tool_outputs'));
}

function resolveTargetPath(workRoot, rawPath) {
  const input = String(rawPath || '.').trim() || '.';
  const resolved = path.isAbsolute(input) ? path.resolve(input) : path.resolve(workRoot, input);
  return { resolved, inside: isInsideRoot(workRoot, resolved) };
}

function classifyShellCommand(command) {
  const cmd = String(command || '').trim();
  if (!cmd) return { level: 'blocked', reason: '命令不能为空' };
  for (const pat of HARD_BLOCKED_PATTERNS) {
    if (pat.test(cmd)) return { level: 'blocked', reason: '检测到高危破坏性系统命令，已硬性拦截' };
  }
  // Allow single read-only commands AND pure read-only pipelines (e.g. cat ... 2>/dev/null || cat ... | head -100)
  const hasSubshellOrNewline = /[`\r\n${}()]/.test(cmd) || /(^|[^&])&([^&]|$)/.test(cmd);
  if (!hasSubshellOrNewline) {
    const stripped = cmd.replace(/\b2>\s*(?:\/dev\/null|\$null|nul\b|&1)/gi, ' ');
    if (!/[><;]/.test(stripped)) {
      const segs = stripped.split(/\|\||&&|\|/).map(s => s.trim()).filter(Boolean);
      if (segs.length > 0 && segs.every(seg => READONLY_PREFIXES.some(re => re.test(seg)) && !/(?:--(?:pre|hostname-bin|output|ext-diff|textconv|exec|pager)|-OutVariable|-PipelineVariable|-OutBuffer|--no-index|(?:^|\s)-o(?:\s|$))/i.test(seg))) {
        return { level: 'readonly', reason: '只读查询命令，自动放行' };
      }
    }
  }
  const highRisk = /\b(rm|del|erase|rd|rmdir|remove-item|clear-content|reg|sc|net|taskkill|stop-process|npm\s+install|pip\s+install|git\s+(push|reset|clean|checkout\s+--))\b/i.test(cmd);
  return { level: highRisk ? 'high' : 'mutate', reason: highRisk ? '涉及删除、系统变更或包管理' : '涉及脚本执行或写入操作' };
}

function truncateOutput(text, { headChars = 1000, tailChars = 2000, logDir = '' } = {}) {
  const str = String(text || '');
  const limit = headChars + tailChars;
  if (str.length <= limit) return { text: str, truncated: false, logPath: '' };
  let logPath = '';
  if (logDir) {
    try {
      fs.mkdirSync(logDir, { recursive: true });
      logPath = path.join(logDir, `shell_${Date.now()}_${randomUUID().slice(0, 6)}.log`);
      fs.writeFileSync(logPath, str, 'utf8');
      const logs = fs.readdirSync(logDir).filter(f => f.endsWith('.log')).sort();
      for (const oldFile of logs.slice(0, Math.max(0, logs.length - 10))) {
        try { fs.unlinkSync(path.join(logDir, oldFile)); } catch {}
      }
    } catch {}
  }
  const omitted = str.length - limit;
  const note = logPath
    ? `\n\n... [输出过长，已省略中间 ${omitted} 字符；完整日志已保存至 ${logPath}，可用 read_file 分页查看] ...\n\n`
    : `\n\n... [输出过长，已省略中间 ${omitted} 字符] ...\n\n`;
  return {
    text: str.slice(0, headChars) + note + str.slice(-tailChars),
    truncated: true,
    logPath
  };
}

function killTree(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32' && child.pid) {
    try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch {}
  }
  try { child.kill('SIGKILL'); } catch {}
}

function runShellProcess(command, cwd, timeoutMs, signal, readonly) {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const bin = isWin ? 'powershell.exe' : '/bin/sh';
    const psCmd = `[Console]::InputEncoding=[System.Text.Encoding]::UTF8;[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;$OutputEncoding=[System.Text.Encoding]::UTF8;${command}`;
    const args = isWin
      ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCmd]
      : ['-c', command];
    let stdout = '', stderr = '', done = false;
      const gitSettings=readonly?{GIT_OPTIONAL_LOCKS:'0',GIT_CONFIG_COUNT:'2',GIT_CONFIG_KEY_0:'core.fsmonitor',GIT_CONFIG_VALUE_0:'false',GIT_CONFIG_KEY_1:'diff.external',GIT_CONFIG_VALUE_1:'',GIT_PAGER:'cat'}:{};
    const child = spawn(bin, args, { cwd, windowsHide: true, env: { ...process.env,...gitSettings, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      killTree(child);
      resolve({ exitCode: -1, stdout, stderr: (stderr ? stderr + '\n' : '') + `命令执行超时（>${Math.round(timeoutMs / 1000)}s）`, timedOut: true });
    }, timeoutMs);
    const onAbort = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      killTree(child);
      reject(Error('已中止执行'));
    };
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
    child.stdout.on('data', d => { if (stdout.length < 200000) stdout += d.toString('utf8'); });
    child.stderr.on('data', d => { if (stderr.length < 200000) stderr += d.toString('utf8'); });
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
      resolve({ exitCode: code ?? 0, stdout, stderr, timedOut: false });
    });
  });
}

async function execRunShell(root, args, { sessionId, workRoot, requestApproval, onStatus, signal, readonly = false } = {}) {
  const baseRoot = resolveWorkRoot(root, workRoot);
  const command = String(args?.command || '').trim();
  const classification = classifyShellCommand(command);
  if (readonly && classification.level !== 'readonly') throw Error('只读模式拒绝非查询命令');
  if (classification.level === 'blocked') throw Error(classification.reason);

  const cwdInfo = args?.cwd ? resolveTargetPath(baseRoot, args.cwd) : { resolved: baseRoot, inside: true };
  if (!fs.existsSync(cwdInfo.resolved) || !fs.statSync(cwdInfo.resolved).isDirectory()) {
    throw Error('工作目录不存在：' + cwdInfo.resolved);
  }

  const sandboxAuto = isSafeSandboxSingleDelete(root, cwdInfo.resolved, command);
  const needsApproval = !sandboxAuto && (classification.level !== 'readonly' || !cwdInfo.inside);
  if (needsApproval && typeof requestApproval !== 'function') throw Error('该命令需要确认');
  if (needsApproval) {
    onStatus?.('等待你确认终端命令…');
    const approved = await requestApproval({
      tool: 'run_shell',
      title: '允许执行终端命令？',
      risk: !cwdInfo.inside ? 'high' : classification.level,
      detail: `目录：${cwdInfo.resolved}${!cwdInfo.inside ? '（工作区外）' : ''}\n命令：${command}`
    });
    if (!approved) return { ok: false, denied: true, error: '用户拒绝执行该终端命令' };
  }

  const timeoutSec = Math.max(5, Math.min(120, Number(args?.timeout_sec) || 30));
  onStatus?.(`正在执行命令：${command.slice(0, 48)}…`);
  signal?.throwIfAborted();
  const res = await runShellProcess(command, cwdInfo.resolved, timeoutSec * 1000, signal, classification.level === 'readonly');
  const logDir = readonly ? undefined : path.join(root, 'data', 'tool_outputs', ...(sessionId?['sessions',sessionId]:[]), 'shell_logs');
  const out = truncateOutput(res.stdout.trim(), { logDir });
  const err = truncateOutput(res.stderr.trim(), { headChars: 600, tailChars: 1200, logDir });
  return {
    ok: res.exitCode === 0,
    exitCode: res.exitCode,
    cwd: cwdInfo.resolved,
    stdout: out.text,
    stderr: err.text,
    truncated: out.truncated || err.truncated,
    ...(out.logPath ? { logPath: out.logPath } : {})
  };
}

const fileHandleRegistry = new Map();
let nextFileHandleId = 1;

function registerFileHandle(absPath) {
  for (const [k, v] of fileHandleRegistry.entries()) {
    if (v === absPath) return k;
  }
  const id = 'f' + (nextFileHandleId++);
  fileHandleRegistry.set(id, absPath);
  if (fileHandleRegistry.size > 200) {
    const oldest = fileHandleRegistry.keys().next().value;
    fileHandleRegistry.delete(oldest);
  }
  return id;
}

function resolveFileArgPath(baseRoot, args) {
  const fid = String(args?.file_id || '').trim();
  if (fid && fileHandleRegistry.has(fid)) {
    const abs = fileHandleRegistry.get(fid);
    return resolveTargetPath(baseRoot, abs);
  }
  if (!args?.path) throw Error('请指定文件路径 path 或搜索编号 file_id');
  return resolveTargetPath(baseRoot, args.path);
}

function execReadFile(root, args, { workRoot } = {}) {
  const baseRoot = resolveWorkRoot(root, workRoot);
  const { resolved } = resolveFileArgPath(baseRoot, args);
  if (!fs.existsSync(resolved)) throw Error('文件不存在：' + resolved);
  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) throw Error('目标路径是文件夹，请改用 search_files 查看目录内容');
  const ext = path.extname(resolved).toLowerCase();
  if (BINARY_EXTS.has(ext)) throw Error(`无法以纯文本读取二进制文件（${ext}）`);
  if (stat.size > 5 * 1024 * 1024) throw Error('文件超过 5 MB，请先用 search_files 定位行号或通过脚本处理');

  const raw = fs.readFileSync(resolved, 'utf8');
  const lines = raw.split(/\r?\n/);
  const totalLines = lines.length;
  const start = Math.max(1, Math.min(totalLines, Math.round(Number(args.start_line) || 1)));
  const requestedEnd = Number(args.end_line) ? Math.round(Number(args.end_line)) : start + 249;
  const end = Math.max(start, Math.min(totalLines, Math.min(start + 399, requestedEnd)));
  const numbered = lines.slice(start - 1, end).map((line, i) => `${start + i}: ${line}`).join('\n');
  const clipped = numbered.length > 24000 ? numbered.slice(0, 24000) + '\n... [单次读取已达字符上限，请缩小行号范围]' : numbered;
  return {
    ok: true,
    file_id: registerFileHandle(resolved),
    path: resolved,
    start_line: start,
    end_line: end,
    total_lines: totalLines,
    has_more: end < totalLines,
    content: clipped
  };
}


function checkSyntaxAfterEdit(resolved, content) {
  const ext = path.extname(resolved).toLowerCase();
  try {
    if (ext === '.json') {
      JSON.parse(content);
      return '';
    }
    if (ext === '.js' || ext === '.cjs' || ext === '.mjs') {
      execFileSync(process.execPath, ['--check', resolved], { timeout: 3000, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return '';
    }
    if (ext === '.py') {
      const bins = process.platform === 'win32' ? [['py', ['-3', '-m', 'py_compile', resolved]], ['python', ['-m', 'py_compile', resolved]]] : [['python3', ['-m', 'py_compile', resolved]], ['python', ['-m', 'py_compile', resolved]]];
      for (const [b, a] of bins) {
        try {
          execFileSync(b, a, { timeout: 3000, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
          return '';
        } catch (e) {
          if (e.code === 'ENOENT') continue;
          const msg = String(e.stderr || e.message || '').trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' | ');
          return msg ? `Python 语法错误：${msg.slice(0, 220)}` : '';
        }
      }
    }
  } catch (e) {
    const msg = String(e.stderr || e.message || '').trim().split(/\r?\n/).filter(Boolean).slice(0, 4).join(' | ');
    return msg ? `语法错误：${msg.slice(0, 220)}` : '';
  }
  return '';
}

async function execEditFile(root, args, { workRoot, requestApproval, onStatus, allowNewDocuments=false } = {}) {
  const baseRoot = resolveWorkRoot(root, workRoot);
  let { resolved, inside } = resolveFileArgPath(baseRoot, args);
  let exists = fs.existsSync(resolved);
  const oldStr = args.old_str !== undefined ? String(args.old_str) : '';
  const newStr = args.new_str !== undefined ? String(args.new_str) : '';
  const createIfMissing = !!args.create_if_missing;

  const requested = resolved;
  if (exists && inside && args.create_if_missing === true && args.path && !args.file_id &&
      typeof args.new_str === 'string' && !oldStr && args.start_line == null && args.end_line == null) {
    const { dir, name, ext } = path.parse(requested);
    for (let i = 1; exists; i++) {
      if (i > 999) throw Error('同名文件过多，请指定新文件名');
      const stat = fs.lstatSync(resolved);
      if (!stat.isFile()) throw Error('目标不是普通文件，请指定新文件名');
      if (stat.size === Buffer.byteLength(newStr) && fs.readFileSync(resolved).equals(Buffer.from(newStr))) {
        return { ok: true, path: resolved, created: false, reused: true, bytes: stat.size };
      }
      resolved = path.join(dir, name + ' (' + i + ')' + ext);
      exists = fs.existsSync(resolved);
    }
  }
  if (!exists && !createIfMissing) throw Error('文件不存在：' + resolved + '（如需新建请设 create_if_missing: true）');
  let nextContent = '';
  let preview = '';

  if (!exists) {
    nextContent = newStr;
    preview = `新建文件：${resolved}${!inside ? '（工作区外）' : ''}\n写入长度：${newStr.length} 字符\n内容预览：\n${newStr.slice(0, 400)}`;
  } else {
    const current = fs.readFileSync(resolved, 'utf8');
    const sLine = Number(args.start_line);
    const eLine = Number(args.end_line || args.start_line);
    if (!oldStr && Number.isInteger(sLine) && sLine >= 1) {
      const hasCRLF = current.includes('\r\n');
      const lines = current.replace(/\r\n/g, '\n').split('\n');
      if (sLine > lines.length) throw Error(`start_line (${sLine}) 超出文件总行数 (${lines.length})`);
      const clampedEnd = Math.max(sLine, Math.min(lines.length, Number.isInteger(eLine) ? eLine : sLine));
      const removed = lines.slice(sLine - 1, clampedEnd).join('\n');
      const insertLines = newStr.replace(/\r\n/g, '\n').split('\n');
      lines.splice(sLine - 1, clampedEnd - sLine + 1, ...insertLines);
      const replaced = lines.join('\n');
      nextContent = hasCRLF ? replaced.replace(/\n/g, '\r\n') : replaced;
      preview = `修改文件：${resolved}${!inside ? '（工作区外）' : ''}（第 ${sLine}–${clampedEnd} 行）\n--- 替换前 ---\n${removed.slice(0, 260)}\n+++ 替换后 +++\n${newStr.slice(0, 260)}`;
    } else {
    if (!oldStr) throw Error('修改已有文件时必须提供精确的 old_str，或指定 start_line/end_line 行号区间');
    let firstIdx = current.indexOf(oldStr);
    if (firstIdx >= 0) {
      if (current.indexOf(oldStr, firstIdx + 1) >= 0) throw Error('old_str 在文件中出现多次，请补充更多上下文行以唯一匹配');
      nextContent = current.slice(0, firstIdx) + newStr + current.slice(firstIdx + oldStr.length);
    } else {
      const hasCRLF = current.includes('\r\n');
      const normCur = current.replace(/\r\n/g, '\n');
      const normOld = oldStr.replace(/\r\n/g, '\n');
      const normIdx = normCur.indexOf(normOld);
      if (normIdx < 0) throw Error('未在文件中找到完全匹配的 old_str，请先用 read_file 核对原文');
      if (normCur.indexOf(normOld, normIdx + 1) >= 0) throw Error('old_str 在文件中出现多次，请补充更多上下文行以唯一匹配');
      const normNew = newStr.replace(/\r\n/g, '\n');
      const replaced = normCur.slice(0, normIdx) + normNew + normCur.slice(normIdx + normOld.length);
      nextContent = hasCRLF ? replaced.replace(/\n/g, '\r\n') : replaced;
    }
    preview = `修改文件：${resolved}${!inside ? '（工作区外）' : ''}\n--- 替换前 ---\n${oldStr.slice(0, 260)}\n+++ 替换后 +++\n${newStr.slice(0, 260)}`;
    }
  }

  const projectEdit=allowNewDocuments&&inside&&ordinaryPath(resolved,baseRoot)&&
    ['.html','.htm','.css','.txt','.md','.csv','.obj','.svg','.xml','.glsl','.wgsl'].includes(path.extname(resolved).toLowerCase());
  if (!projectEdit && typeof requestApproval === 'function' && !isInsideAgentSandbox(root, resolved)) {
    onStatus?.('等待你确认文件修改…');
    const approved = await requestApproval({
      tool: 'edit_file',
      title: exists ? '允许修改本地文件？' : '允许新建本地文件？',
      risk: inside ? 'mutate' : 'high',
      detail: preview
    });
    if (!approved) return { ok: false, denied: true, error: '用户拒绝修改该文件' };
  }

  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, nextContent, {encoding:'utf8',flag:exists?'w':'wx'});
  const syntaxWarning = checkSyntaxAfterEdit(resolved, nextContent);
  return { ok: true, path: resolved, created: !exists, bytes: Buffer.byteLength(nextContent, 'utf8'), ...(syntaxWarning ? { syntax_warning: syntaxWarning } : {}) };
}

function execSearchFiles(root, args, { workRoot } = {}) {
  const baseRoot = resolveWorkRoot(root, workRoot);
  const { resolved } = resolveTargetPath(baseRoot, args?.path || '.');
  if (!fs.existsSync(resolved)) throw Error('搜索路径不存在：' + resolved);
  const query = String(args?.query || '').trim();
  const maxResults = Math.max(1, Math.min(60, Number(args?.max_results) || 30));
  const queryLower = query.toLowerCase();
  const entries = [];
  const matches = [];
  const namesOnly=args?.names_only===true;
  let scannedFiles = 0,partial=false;
  const limit=namesOnly?20000:800;

  const walk = (dir, depth = 0) => {
    if (depth > 6 || scannedFiles >= limit || (query ? matches.length >= maxResults : entries.length >= maxResults)){partial=true;return;}
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { partial=true;return; }
    for (const item of items) {
      if (scannedFiles >= limit || (query ? matches.length >= maxResults : entries.length >= maxResults)){partial=true;break;}
      if (item.isSymbolicLink()||(!namesOnly&&IGNORE_DIRS.has(item.name))) continue;
      const full = path.join(dir, item.name);
      const rel = path.relative(resolved, full) || item.name;
      if (item.isDirectory()) {
        if(query&&item.name.toLowerCase().includes(queryLower))matches.push({type:'dir',path:rel});
        if (!query) entries.push({ type: 'dir', path: rel });
        walk(full, depth + 1);
      } else {
        scannedFiles++;
        if (!query) {
          entries.push({ type: 'file', file_id: registerFileHandle(full), path: rel });
          continue;
        }
        if (item.name.toLowerCase().includes(queryLower)) {
          matches.push({ file_id: registerFileHandle(full), path: rel, line: 0, snippet: '[文件名匹配]' });
          if (matches.length >= maxResults) break;
        }
        if(namesOnly)continue;
        const ext = path.extname(item.name).toLowerCase();
        if (BINARY_EXTS.has(ext)) continue;
        try {
          const st = fs.statSync(full);
          if (st.size > 512 * 1024) continue;
          const text = fs.readFileSync(full, 'utf8');
          if (!text.toLowerCase().includes(queryLower)) continue;
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(queryLower)) {
              matches.push({ file_id: registerFileHandle(full), path: rel, line: i + 1, snippet: lines[i].trim().slice(0, 140) });
              if (matches.length >= maxResults) break;
            }
          }
        } catch {}
      }
    }
  };

  if (fs.statSync(resolved).isFile()) {
    if (!query) return { ok: true, root: resolved, entries: [{ type: 'file', path: path.basename(resolved) }] };
    if(namesOnly)return {ok:true,root:resolved,query,matches:path.basename(resolved).toLowerCase().includes(queryLower)?[{path:path.basename(resolved),type:'file'}]:[]};
    const lines = fs.readFileSync(resolved, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length && matches.length < maxResults; i++) {
      if (lines[i].toLowerCase().includes(queryLower)) {
        matches.push({ path: path.basename(resolved), line: i + 1, snippet: lines[i].trim().slice(0, 140) });
      }
    }
    return { ok: true, root: resolved, query, matches };
  }

  walk(resolved);
  return query
    ? { ok: true, root: resolved, query, scanned_files: scannedFiles, partial:partial||matches.length>=maxResults, matches }
    : { ok: true, root: resolved, scanned_files: scannedFiles, entries };
}

function skillDirs(root) {
  const dirs = [];
  if (root) dirs.push(path.join(root, 'data', 'skills'));
  dirs.push(path.join(__dirname, 'skills'));
  return dirs.filter(d => fs.existsSync(d));
}

function listCustomSkills(root) {
  const seen = new Map();
  for (const dir of skillDirs(root)) {
    for (const f of fs.readdirSync(dir).filter(x => /\.(md|txt)$/i.test(x)).sort()) {
      const name = f.replace(/\.(md|txt)$/i, '');
      if (seen.has(name)) continue;
      let summary = '';
      try {
        const firstLine = fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/).find(l => l.trim()) || '';
        summary = firstLine.replace(/^#+\s*/, '').trim().slice(0, 80);
      } catch {}
      seen.set(name, { name, file: f, summary });
    }
  }
  return [...seen.values()];
}

function readCustomSkill(root, skillName) {
  if (!skillName) return null;
  const clean = path.basename(String(skillName).trim()).replace(/\.(md|txt)$/i, '');
  for (const dir of skillDirs(root)) {
    for (const ext of ['.md', '.txt']) {
      const full = path.join(dir, clean + ext);
      if (fs.existsSync(full)) return fs.readFileSync(full, 'utf8').slice(0, 12000);
    }
  }
  return null;
}


const PROTECTED_PATH_RE = /^(?:[a-z]:\\?|[a-z]:\\(?:windows|program files|program files \(x86\)|programdata|system volume information|\$recycle\.bin)(?:\\.*)?|\/(?:|bin|sbin|etc|usr|lib|var|boot|sys|proc))$/i;

function isProtectedSystemPath(targetPath) {
  if(String(targetPath).startsWith('/')&&PROTECTED_PATH_RE.test(path.posix.resolve(targetPath)))return true;
  const norm = path.resolve(String(targetPath || '')).replace(/[\\/]+$/, '') || path.sep;
  if (norm === path.sep || /^[a-z]:$/i.test(norm)) return true;
  return PROTECTED_PATH_RE.test(norm);
}

function sendToRecycleBin(root, targetPath) {
  const trashDir=path.resolve(root||process.cwd(),'data','agent_trash');
  if (process.platform === 'win32' && path.parse(trashDir).root.toLowerCase()!==path.parse(targetPath).root.toLowerCase()) {
    const escaped = String(targetPath).replace(/'/g, "''");
    const isDir = fs.statSync(targetPath).isDirectory();
    const ps = isDir
      ? `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${escaped}','OnlyErrorDialogs','SendToRecycleBin')`
      : `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${escaped}','OnlyErrorDialogs','SendToRecycleBin')`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { timeout: 15000, windowsHide: true, encoding: 'utf8' });
    return { trashed_to: 'Windows Recycle Bin' };
  }
  const dest = path.join(trashDir, require('node:crypto').randomUUID(),path.basename(targetPath));
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.renameSync(targetPath,dest);
  return { trashed_to: dest };
}

function statTargetSummary(resolved) {
  const st = fs.statSync(resolved);
  if (!st.isDirectory()) {
    return {
      ok: true,
      path: resolved,
      type: 'file',
      bytes: st.size,
      mtime: st.mtime.toISOString()
    };
  }
  let totalBytes = 0, fileCount = 0, dirCount = 0;
  const children = [];
  for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
    const full = path.join(resolved, entry.name);
    try {
      const cst = fs.statSync(full);
      if (entry.isDirectory()) {
        dirCount++;
        children.push({ name: entry.name, type: 'dir', bytes: 0, mtime: cst.mtime.toISOString() });
      } else {
        fileCount++;
        totalBytes += cst.size;
        children.push({ name: entry.name, type: 'file', bytes: cst.size, mtime: cst.mtime.toISOString() });
      }
    } catch {}
  }
  children.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  return {
    ok: true,
    path: resolved,
    type: 'dir',
    file_count: fileCount,
    dir_count: dirCount,
    direct_files_bytes: totalBytes,
    top_items: children.slice(0, 25)
  };
}

async function execManageFiles(root, args = {}, { workRoot, requestApproval, onStatus, readonly = false } = {}) {
  const baseRoot = resolveWorkRoot(root, workRoot);
  const action = String(args.action || 'stat').trim().toLowerCase();
  if (!['stat', 'mkdir', 'move', 'copy', 'trash'].includes(action)) {
    throw Error(`不支持的文件管理动作：${action}（可选：stat / mkdir / move / copy / trash）`);
  }
  if (readonly && action !== 'stat') throw Error('只读模式禁止修改、移动或清理文件');

  if (action === 'stat') {
    const { resolved } = resolveTargetPath(baseRoot, args.path || '.');
    if (!fs.existsSync(resolved)) throw Error('目标路径不存在：' + resolved);
    return statTargetSummary(resolved);
  }

  const rawItems = Array.isArray(args.items) && args.items.length
    ? args.items.slice(0, 100)
    : [{ path: args.path, dest: args.dest }];

  const ops = [];
  let anyOutside = false;
  for (const item of rawItems) {
    if (!item || !item.path) throw Error(`${action} 操作必须指定 path`);
    const srcInfo = resolveTargetPath(baseRoot, item.path);
    if (!srcInfo.inside) anyOutside = true;
    if (action !== 'mkdir' && isProtectedSystemPath(srcInfo.resolved)) {
      throw Error('拒绝操作系统关键目录或盘符根目录：' + srcInfo.resolved);
    }
    if (action !== 'mkdir' && !fs.existsSync(srcInfo.resolved)) {
      throw Error('源路径不存在：' + srcInfo.resolved);
    }
    let dstInfo = null;
    if (action === 'move' || action === 'copy') {
      if (!item.dest) throw Error(`${action} 操作必须指定目标路径 dest`);
      dstInfo = resolveTargetPath(baseRoot, item.dest);
      if (!dstInfo.inside) anyOutside = true;
      if (isProtectedSystemPath(dstInfo.resolved)) {
        throw Error('拒绝写入系统关键目录：' + dstInfo.resolved);
      }
      if (fs.existsSync(dstInfo.resolved) && fs.statSync(dstInfo.resolved).isDirectory()) {
        dstInfo = { resolved: path.join(dstInfo.resolved, path.basename(srcInfo.resolved)), inside: dstInfo.inside };
      }
      if (fs.existsSync(dstInfo.resolved) && !args.overwrite) {
        throw Error(`目标已存在：${dstInfo.resolved}（如需覆盖请显式设置 overwrite: true）`);
      }
    }
    ops.push({ src: srcInfo.resolved, dest: dstInfo?.resolved || '' });
  }

  const risk = (action === 'trash' || anyOutside) ? 'high' : 'mutate';
  const titleMap = {
    mkdir: `允许新建 ${ops.length} 个目录？`,
    move: `允许移动/重命名 ${ops.length} 项文件？`,
    copy: `允许复制 ${ops.length} 项文件？`,
    trash: `允许将 ${ops.length} 项移入工作台回收目录 data/agent_trash（Windows 跨盘使用系统回收站）？`
  };
  const previewLines = ops.slice(0, 15).map((op, i) => op.dest ? `${i + 1}. ${op.src} -> ${op.dest}` : `${i + 1}. ${op.src}`);
  if (ops.length > 15) previewLines.push(`... 共 ${ops.length} 项`);

  const allInSandbox = ops.length > 0 && ops.every(op => isInsideAgentSandbox(root, op.src) && (!op.dest || isInsideAgentSandbox(root, op.dest)));
  const projectFolders = action==='mkdir'&&!anyOutside&&fs.existsSync(baseRoot)&&ops.every(({src})=>{
    let ancestor=src;
    while(!fs.existsSync(ancestor)){
      const parent=path.dirname(ancestor);
      if(parent===ancestor)return false;
      ancestor=parent;
    }
    return isInsideRoot(fs.realpathSync(baseRoot),fs.realpathSync(ancestor));
  });
  const routine=ops.length>0&&ops.every(({src,dest})=>
    action==='mkdir'?ordinaryPath(src):
    action==='copy'&&!args.overwrite&&ordinaryPath(src,baseRoot)&&ordinaryPath(dest,baseRoot)&&fs.lstatSync(src).isFile());
  if (!allInSandbox&&!projectFolders&&!routine) {
    if (typeof requestApproval !== 'function') throw Error('该文件管理操作需要用户确认');
    onStatus?.('等待你确认文件管理操作…');
    const approved = await requestApproval({
      tool: 'manage_files',
      title: titleMap[action],
      risk,
      detail: `动作：${action}${action === 'trash' ? '（移入工作台回收目录 data/agent_trash（Windows 跨盘使用系统回收站），可恢复）' : ''}\n${previewLines.join('\n')}`
    });
    if (!approved) return { ok: false, denied: true, error: '用户拒绝执行该文件管理操作' };
  }

  const results = [];
  for (const op of ops) {
    if (action === 'mkdir') {
      fs.mkdirSync(op.src, { recursive: true });
      results.push({ path: op.src, ok: true });
    } else if (action === 'move') {
      fs.mkdirSync(path.dirname(op.dest), { recursive: true });
      try {
        fs.renameSync(op.src, op.dest);
      } catch {
        fs.cpSync(op.src, op.dest, { recursive: true, force: !!args.overwrite });
        fs.rmSync(op.src, { recursive: true, force: true });
      }
      results.push({ from: op.src, to: op.dest, ok: true });
    } else if (action === 'copy') {
      fs.mkdirSync(path.dirname(op.dest), { recursive: true });
      fs.cpSync(op.src, op.dest, { recursive: true, force: !!args.overwrite });
      results.push({ from: op.src, to: op.dest, ok: true });
    } else if (action === 'trash') {
      const tr = sendToRecycleBin(root, op.src);
      results.push({ path: op.src, ok: true, ...tr });
    }
  }
  return { ok: true, action, count: results.length, results: results.slice(0, 30) };
}

module.exports = {
  resolveWorkRoot,
  isInsideRoot,
  resolveTargetPath,
  classifyShellCommand,
  truncateOutput,
  execRunShell,
  execReadFile,
  execEditFile,
  execSearchFiles,
  execManageFiles,
  isProtectedSystemPath,
  listCustomSkills,
  readCustomSkill
};
