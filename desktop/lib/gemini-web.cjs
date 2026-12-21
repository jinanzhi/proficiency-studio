'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {randomUUID,randomBytes}=require('node:crypto');
function prompt(messages,tools=[],continuation=false){
  const history=messages.map(m=>{
    let text=m.content||'';
    if(Array.isArray(text))text=text.map(p=>{
      if(p.type!=='text')throw Error('Gemini 网页连接只支持文字');
      return p.text;
    }).join('\n');
    return m.role+': '+text+(m.tool_calls?.length?'\n'+JSON.stringify(m.tool_calls):'');
  });
  const prefix=tools.length?'通过工作台操作用户电脑，不调用 Gemini 自带工具。工作台展示图片和文件。每次调用输出一个 JSON：{"tool":"工具名","args":{}}。根据 tool 结果继续，完成后直接回答。工具：\n'+tools.map(t=>JSON.stringify(t.function)).join('\n')+'\n\n':continuation?'':'只回复文字，不调用 Gemini 自带工具。\n';
  const input=prefix+history.join('\n\n');
  if(input.length>60000)throw Error('Gemini 网页输入过长，请压缩会话。');
  return input;
}
function parse(text,tools=[]){
  const clean=text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,'$1');
  let v;
  try{v=JSON.parse(clean);}catch{}
  if(v&&typeof v.tool==='string'&&tools.some(t=>t.function.name===v.tool)&&v.args&&typeof v.args==='object'&&!Array.isArray(v.args)){
    return {content:'',reasoning:'',toolCalls:[{id:'web_'+randomUUID(),type:'function',function:{name:v.tool,arguments:JSON.stringify(v.args)}}]};
  }
  if(!text.trim())throw Error('Gemini 网页未返回正文');
  return {content:text.trim(),reasoning:'',toolCalls:[]};
}
function adapter({connection,signal}){
  const bridge=connection.bridge;
  const hash=rows=>require('node:crypto').createHash('sha256').update(JSON.stringify(rows.map(m=>[m.role,m.content||'',m.tool_calls||[]]))).digest('hex');
  const ask=async(messages,tools=[],sessionId)=>{
    const last=bridge.history;
    const input=prompt(messages,tools);
    const match=sessionId&&last?.sessionId===sessionId&&messages.length>last.size&&hash(messages.slice(0,last.size))===last.digest;
    const unchanged=match&&last.tools===JSON.stringify(tools);
    const delta=match?prompt(messages.slice(last.size),unchanged?[]:tools,unchanged):'';
    const key=randomUUID();
    const images=[];
    const answer=await bridge.ask(input,signal,{key,resume:match?last.key:null,delta},images);
    const result=parse(answer,tools);
    if(sessionId&&images.length){
      if(!/^[a-zA-Z0-9_-]+$/.test(sessionId))throw Error('Invalid session');
      const dir=path.join(bridge.dir,'..','tool_outputs','sessions',sessionId,'images');
      fs.mkdirSync(dir,{recursive:true});
      for(const data of images){
        const file=path.join(dir,'gemini_'+randomUUID()+'.png');
        const png=await require('sharp')(data,{limitInputPixels:25000000}).png().toBuffer();
        fs.writeFileSync(file,png,{flag:'wx'});
        (result.nativeImages??=[]).push('local-file://'+encodeURIComponent(file));
        result.content+='\n\n![Gemini](local-file://'+encodeURIComponent(file)+')';
      }
    }
    const rows=[...messages,{role:'assistant',content:result.content,tool_calls:result.toolCalls}];
    bridge.history=sessionId?{key,sessionId,size:rows.length,digest:hash(rows),tools:JSON.stringify(tools)}:null;
    return result;
  };
  return {
    async post({messages}){const {content}=await ask(messages);return {ok:true,json:async()=>({choices:[{message:{content}}]})};},
    async stream({messages,options,onDelta}){
      const result=await ask(messages,options.tools,connection.sessionId);
      if(result.content)onDelta?.(result);
      return result;
    }
  };
}
class Bridge{
  constructor(root,port=18764){
    this.dir=path.join(root,'data','gemini-web-extension');
    this.port=port;
  }
  async start(){
    if(this.ready)return this.ready;
    this.ready=this.listen().catch(e=>{this.ready=null;throw e;});
    return this.ready;
  }
  async listen(){
    fs.mkdirSync(this.dir,{recursive:true});
    const config=path.join(this.dir,'pair.js');
    this.key=fs.existsSync(config)?fs.readFileSync(config,'utf8').match(/[0-9a-f]{64}/)?.[0]:null;
    this.key||=randomBytes(32).toString('hex');
    const server=http.createServer((req,res)=>this.route(req,res).catch(()=>{res.writeHead(400);res.end();}));
    await new Promise((ok,fail)=>server.once('error',fail).listen(this.port,'127.0.0.1',ok));
    this.server=server;this.port=server.address().port;
    try{
      const manifest={manifest_version:3,name:'Proficiency · Gemini Web',version:'1.7',permissions:['scripting','alarms'],host_permissions:['https://lh3.googleusercontent.com/*','https://gemini.google.com/*','http://127.0.0.1/*'],background:{service_worker:'gemini-v17.js'},action:{default_title:'连接工作台 / Connect'}};
      fs.writeFileSync(config,"const KEY='"+this.key+"',BASE='http://127.0.0.1:"+this.port+"';");
      fs.writeFileSync(path.join(this.dir,'manifest.json'),JSON.stringify(manifest));
      fs.writeFileSync(path.join(this.dir,manifest.background.service_worker),fs.readFileSync(path.join(__dirname,'gemini-worker.js')));
    }catch(e){this.close();throw e;}
  }
  async route(req,res){
    const send=(status,data)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data));};
    if(req.method!=='POST'||req.headers.host!=='127.0.0.1:'+this.port||req.headers.authorization!=='Bearer '+this.key||
      (req.headers.origin&&!/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin)))return send(403,{});
    if(req.url==='/take-temporary'){
      this.last=Date.now();
      const job=this.job;
      if(!job||job.taken)return send(200,{});
      job.taken=true;
      return send(200,{id:job.id,input:job.input,...job.context});
    }
    let raw='';req.setEncoding('utf8');
    for await(const s of req){raw+=s;if(raw.length>(req.url==='/image'?17000000:2000000))return send(413,{});}
    const {id,text,error,data}=JSON.parse(raw);
    if(!this.job?.taken||id!==this.job.id)return send(409,{});
    this.last=Date.now();
    if(req.url==='/image'){
      if(typeof data!=='string'||!data.length||this.job.images.length>=4)return send(400,{});
      this.job.images.push(Buffer.from(data,'base64'));
    }else if(req.url==='/done')this.job.finish(error?Error(String(error)):null,String(text||''));
    else if(req.url!=='/check')return send(404,{});
    return send(200,{});
  }
  async ask(input,signal,context={},images=[]){
    await this.start();signal?.throwIfAborted();
    if(this.job)throw Error('Gemini 网页正在处理上一条请求');
    return new Promise((resolve,reject)=>{
      const abort=()=>finish(signal.reason||Error('已停止'));
      const finish=(err,text)=>{
        clearTimeout(timer);clearTimeout(wait);signal?.removeEventListener('abort',abort);
        this.job=null;err?reject(err):resolve(text);
      };
      const timer=setTimeout(()=>finish(Error('Gemini 网页响应超时')),300000);
      if(process.platform==='win32'&&this.port===18764&&!(Date.now()-this.last<6000)){
        const exe=[process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean).map(p=>path.join(p,'Google','Chrome','Application','chrome.exe')).find(p=>fs.existsSync(p));
        if(exe)require('node:child_process').spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
          "if(!(Get-Process chrome -ErrorAction SilentlyContinue)){Start-Process -FilePath $env:PS_GEMINI_CHROME -ArgumentList '--profile-directory=Default','--start-minimized','--new-window','about:blank' -WindowStyle Minimized}"],
          {env:{...process.env,PS_GEMINI_CHROME:exe},windowsHide:true,stdio:'ignore'}).on('error',()=>{}).unref();
      }
      const wait=setTimeout(()=>{if(!this.job?.taken)finish(Error('Gemini 未连接，请检查 Chrome 中的 Proficiency · Gemini Web 是否启用'));},50000);
      this.job={id:randomUUID(),input,context,images,finish,taken:false};
      signal?.addEventListener('abort',abort,{once:true});
    });
  }
  close(){this.job?.finish(Error('工作台已关闭'));this.server?.close();this.ready=null;}
}
module.exports={Bridge,adapter,prompt,parse};
