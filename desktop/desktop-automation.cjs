const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pythonCandidates, pythonModuleDir } = require('./python-runtime.cjs');

const BROWSER_READONLY_ACTIONS = new Set(['status', 'tabs', 'snapshot', 'screenshot']);
const DESKTOP_READONLY_ACTIONS = new Set(['status', 'list_windows', 'inspect_window', 'screenshot']);

function sessionFile(file,{root,sessionId,files=[]}){
  if(!file||!path.isAbsolute(file)||file.startsWith('\\')||file.startsWith('//'))return false;
  try{
    const actual=fs.realpathSync.native(file),st=fs.statSync(actual);
    if(!st.isFile()||st.nlink!==1)return false;
    if(files.some(f=>f&&path.resolve(f)===path.resolve(file)&&fs.realpathSync.native(f)===actual&&path.resolve(f).toLowerCase()===actual.toLowerCase()))return true;
    if(!root||!sessionId||path.basename(sessionId)!==sessionId||sessionId==='..'||sessionId==='.')return false;
    const base=path.join(root,'data','tool_outputs','sessions',sessionId);
    const rel=path.relative(base,actual);
    return !!rel&&!rel.startsWith('..')&&!path.isAbsolute(rel)&&!rel.includes(':')&&path.resolve(file).toLowerCase()===actual.toLowerCase();
  }catch{return false}
}
const pointers=new Set(['move_xy','click_xy','drag_xy','scroll_xy']);
const frames=new Map();
const allow=(risk='navigation')=>({needsApproval:false,risk,reason:'常规交互'});
const confirm=reason=>({needsApproval:true,risk:'high',reason});
function classify(channel,args,scope){
  const browser=channel==='browser',action=String(args.action||'status').trim().toLowerCase();
  if(browser&&args.cdp_url)return confirm('连接外部浏览器');
  if((browser?BROWSER_READONLY_ACTIONS:DESKTOP_READONLY_ACTIONS).has(action))return allow('safe');
  if(args.irreversible)return confirm('不可撤销或涉及重要权益');
  if(args.file_path||action==='upload'){
    if(!sessionFile(args.file_path,scope))return confirm('使用本次会话以外的文件');
    if(browser&&action==='upload')return allow('input');
  }
  if(!browser&&(action==='hotkey'||args.foreground)){
    if(!args.window_title)return confirm('真实键鼠未指定目标窗口');
    if(action==='hotkey'){
      const keys=Array.isArray(args.keys)?args.keys.map(k=>String(k).toLowerCase()):[];
      const modifiers=new Set(['ctrl','shift']);
      const key=keys.pop();
      if(!key||!keys.every(k=>modifiers.has(k))||
         !['tab','esc','left','right','up','down','home','end','pageup','pagedown','space'].includes(key)&&
         !(keys.includes('ctrl')&&['a','c','f','s','z','y'].includes(key)))return confirm('跨应用或系统快捷键');
      return allow();
    }
  }
  if(browser){
    if(action==='eval_js'){
      const id=scope.sessionId;
      if(scope.root&&typeof id==='string'&&id&&path.basename(id)===id&&id!=='.'&&id!=='..'&&!id.includes(':'))
        return allow('mutate'); // browser_kit verifies the live document before dispatch
      return confirm('网页脚本缺少会话范围');
    }
    if(['open','launch'].includes(action)){
      if(!args.url)return allow();
      try{
        const url=new URL(args.url);
        if(['http:','https:'].includes(url.protocol))return allow();
        if(url.protocol==='file:'&&!url.host&&sessionFile(require('node:url').fileURLToPath(url),scope))return allow();
      }catch{}
      return confirm('访问本地或外部协议');
    }
    if(['wait','scroll','switch_tab'].includes(action))return allow();
    if(action==='press'&&typeof args.key==='string'&&args.key.length)return allow();
  }else{
    if(action==='focus_window'&&args.window_title)return allow();
    if(pointers.has(action)&&(args.window_title||action==='move_xy'))return allow();
  }
  const target=browser?(args.ref||args.selector):(args.window_title&&args.control_name);
  if(action===(browser?'fill':'type_control')&&target&&(args.file_path||typeof args.text==='string'))return allow('input');
  if(action===(browser?'click':'click_control')&&(target||browser&&args.text)){
    return allow('mutate');
  }
  return confirm('无法确认操作范围');
}
async function guarded(run,payload,riskInfo,requestApproval,tool){
  const invoke=approved=>run({...payload,bound_input:!riskInfo.needsApproval,approved_target:approved});
  const res=await invoke(null);
  if(!res?.approval_target)return res;
  const target=res.approval_target;
  if(!await requestApproval?.({tool,risk:'high',title:payload.action==='eval_js'?'允许执行脚本？本会话同一网站后续免确认':'允许操作此控件？',detail:target}))
    return {ok:false,denied:true,error:'已取消操作'};
  return invoke(target);
}
function readBrowserRefLabel(stateFile, ref) {
  if (!stateFile || !ref || !fs.existsSync(stateFile)) return '';
  try {
    const data = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    return String(data?.refs?.[ref]?.label || '');
  } catch {
    return '';
  }
}

function classifyBrowserAction(args={},scope={}){return classify('browser',args,scope)}
function classifyDesktopAction(args={},scope={}){return classify('desktop',args,scope)}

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
    child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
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

const browsers=new Map();
async function dispose(profile,lease){
  if(browsers.get(profile)!==lease||lease.busy)return;
  clearTimeout(lease.timer);
  browsers.delete(profile);
  if(lease.ws)await runPythonJson(lease.root,'browser_kit.py',{action:'dispose_owned',cdp_url:lease.url,owner_ws:lease.ws}).catch(()=>{});
}
function closeAutomationBrowsers(){
  return Promise.all([...browsers].map(([key,l])=>{l.closing=true;return l.tail.then(()=>dispose(key,l));}));
}
async function managedBrowser(root,profile,args,signal){
  let l=browsers.get(profile);
  if(!l){
    l={root,tail:Promise.resolve(),busy:0,sessions:new Set()};
    browsers.set(profile,l);
  }
  clearTimeout(l.timer);
  l.busy++;
  const task=l.tail.then(async()=>{
    if(signal?.aborted)throw Error('操作已取消');
    const run=payload=>runPythonJson(root,'browser_kit.py',payload,{signal});
    if(!l.ws){
      if(args.action==='status')return run({action:'status',cdp_url:'http://127.0.0.1:0'});
      if(!['launch','open'].includes(args.action))return {ok:false,error:'请先打开网页'};
      const launch=await runPythonJson(root,'browser_kit.py',{action:'launch',profile_dir:profile,cdp_url:'http://127.0.0.1:0'});
      if(!launch.owner_ws)return {ok:false,error:launch.error||'浏览器未就绪'};
      l.url=launch.cdp_url;l.ws=launch.owner_ws;l.scriptOrigins=new Set();
    }
    if(args.action==='launch'&&!args.url)return {ok:true,launched:true};
    const action=args.action==='launch'?'open':args.action;
    const fresh=!l.sessions.has(args.state_file);
    if(fresh&&!['open','status','tabs','switch_tab'].includes(action))return {ok:false,error:'请先打开网页或选择标签页'};
    const input={...args,action,managed:true,owner_ws:l.ws,cdp_url:l.url,new_tab:args.new_tab||fresh&&action==='open'};
    let res=await run(input);
    if(action==='eval_js'&&args.bound_input){
      // Consent is scoped to a live managed browser, session and resolved web origin.
      const target=args.approved_target||res.approval_target;
      if(target){
        const href=target.split(' | ')[0];
        if(!URL.canParse(href))return res;
        const url=new URL(href);
        if(url.protocol==='http:'||url.protocol==='https:'){
          const key=JSON.stringify([args.state_file,url.origin]);
          l.scriptOrigins??=new Set();
          if(args.approved_target&&res.ok)l.scriptOrigins.add(key);
          else if(!args.approved_target&&l.scriptOrigins.has(key))
            res=await run({...input,approved_target:target});
        }
      }
    }
    if(res.ok&&['open','switch_tab'].includes(action))l.sessions.add(args.state_file);
    if(res.disconnected){l.ws=null;l.sessions.clear();}
    return res;
  }).finally(()=>{
    if(!--l.busy&&!l.closing)l.timer=setTimeout(()=>dispose(profile,l),180000).unref();
  });
  l.tail=task.catch(()=>{});
  return task;
}

async function execBrowserControl(root, args = {}, { files, visionActive=false, sessionId, requestApproval, onStatus, signal, readonly = false } = {}) {
  const stateFile = root ? path.join(root, 'data', 'tool_outputs', ...(sessionId?['sessions',sessionId]:[]), 'browser_last_snapshot.json') : '';
  const profileDir = root ? path.join(root, 'data', 'browser_profile') : '';
  if(args.cdp_url&&String(args.action).trim().toLowerCase()==='launch')throw Error('专用浏览器自动分配端口，请省略 cdp_url');
  if(String(args.action).trim().toLowerCase()==='press'&&(typeof args.key!=='string'||!args.key.length))
    return {ok:false,error:'press 需要 key，请指定按键'};
  const riskInfo = classifyBrowserAction(args,{root,sessionId,files});
  if (readonly && riskInfo.risk!=='safe') throw Error('只读模式禁止修改或点击浏览器页面');

  if (riskInfo.needsApproval) {
    if (typeof requestApproval !== 'function') throw Error('该浏览器操作需要用户确认');
    onStatus?.('等待你确认浏览器操作…');
    const detailLines = [`动作：${args.action || ''}`];
    if (args.key) detailLines.push('按键：'+JSON.stringify(args.key));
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
  const action=String(args.action||'status').trim().toLowerCase();
  if(action==='dispose_owned')throw Error('无效操作');
  const payload={...args,plain_input:riskInfo.risk==='input',action,owner_ws:null,managed:false,profile_dir:'',state_file:stateFile,out_path:null};
  if(action==='screenshot'){
    const dir=path.join(path.dirname(stateFile),'screenshots');
    fs.mkdirSync(dir,{recursive:true});
    payload.out_path=path.join(dir,'web_'+Date.now()+'.png');
  }
  const res=await guarded(p=>args.cdp_url
    ? runPythonJson(root,'browser_kit.py',p,{signal})
    : managedBrowser(root,profileDir,p,signal),payload,riskInfo,requestApproval,'browser_control');
  if(action==='screenshot'&&res.ok&&visionActive){
    res._visionPreviewDataUrl='data:image/png;base64,'+fs.readFileSync(payload.out_path,'base64');
    res._visionKind='browser_screenshot';
  }
  return res;
}

async function execDesktopGui(root, args = {}, { requestApproval, onStatus, signal, files, sessionId, visionActive = false, readonly = false } = {}) {
  const action=String(args.action||'status').trim().toLowerCase();
  const virtual=pointers.has(action)&&args.foreground!==true;
  const frameKey=JSON.stringify([root,sessionId]);
  const last=frames.get(frameKey);
  const needsShot=()=>({ok:false,error:'先用 screenshot 指定 window_title 获取窗口坐标'});
  if(virtual&&(!args.window_title||last?.title!==args.window_title||Date.now()-last.at>300000))return needsShot();
  if(action==='move_xy'&&!virtual)return {ok:false,error:'move_xy 仅支持后台窗口'};
  const riskInfo = classifyDesktopAction(args,{root,sessionId,files});
  if (readonly && riskInfo.risk!=='safe') throw Error('只读模式禁止桌面键鼠操控');

  if (riskInfo.needsApproval) {
    if (typeof requestApproval !== 'function') throw Error('该桌面操控需要用户确认');
    onStatus?.('等待你确认桌面操作…');
    const detailLines = [`动作：${args.action || ''}`];
    if(virtual)detailLines.push('窗口内指针，不移动系统鼠标');
    if(args.foreground===true)detailLines.push('将切换前台窗口并使用键鼠');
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

  if(virtual&&frames.get(frameKey)!==last)return needsShot();
  const payload = { ...args,action,frame:virtual?last.frame:null,plain_input:riskInfo.risk==='input', out_path:null };
  if ((action==='screenshot'||virtual) && root) {
    const outDir = sessionId
      ? path.join(root, 'data', 'tool_outputs', 'sessions', String(sessionId), 'screenshots')
      : path.join(root, 'data', 'tool_outputs', 'screenshots');
    fs.mkdirSync(outDir, { recursive: true });
    payload.out_path = path.join(outDir, `screen_${Date.now()}.png`);
  }

  onStatus?.(`正在执行桌面操作：${args.action || 'status'}…`);
  const res=await guarded(p=>runPythonJson(root,'desktop_kit.py',p,{signal}),payload,riskInfo,requestApproval,'desktop_gui');
  if(action==='screenshot'||virtual){
    frames.delete(frameKey);
    if(res?.ok&&res.frame){
      frames.set(frameKey,{title:args.window_title,frame:res.frame,at:Date.now()});
      if(frames.size>32)frames.delete(frames.keys().next().value);
      delete res.frame;
    }
  }
  if (res?.ok && res.path && visionActive && fs.existsSync(res.path)) {
    try {
      const b64 = fs.readFileSync(res.path).toString('base64');
      res._visionPreviewDataUrl = 'data:image/png;base64,' + b64;
      res._visionKind = 'desktop_screenshot';
    } catch {}
  }
  return res;
}

module.exports = { closeAutomationBrowsers,
  BROWSER_READONLY_ACTIONS,
  DESKTOP_READONLY_ACTIONS,
  classifyBrowserAction,
  classifyDesktopAction,
  readBrowserRefLabel,
  execBrowserControl,
  execDesktopGui
};
