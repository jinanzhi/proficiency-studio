const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
exports.startMobile=function(root,{store,generate,pending}){
 const file=path.join(root,'data','mobile-access.json');let config;
 try{config=JSON.parse(fs.readFileSync(file,'utf8'));}catch{config={port:8766,token:crypto.randomBytes(24).toString('hex')};fs.writeFileSync(file,JSON.stringify(config,null,2));}
 const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');res.setHeader('Cache-Control','no-store');
 const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
 if(req.method==='GET'&&url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(fs.readFileSync(path.join(__dirname,'mobile.html')));}
 const gotAuth=Buffer.from(String(req.headers.authorization||''));const expAuth=Buffer.from('Bearer '+config.token);if(gotAuth.length!==expAuth.length||!crypto.timingSafeEqual(gotAuth,expAuth))return send(401,{error:'访问口令不正确'});
 try{
 if(req.method==='GET'&&url.pathname==='/api/state'){const s=store.snapshot();return send(200,{sessions:s.sessions.filter(s=>!s.archived),providers:s.providers.map(p=>({id:p.id,name:p.name,model:p.model})),active:[...pending.keys()]});}
 if(req.method==='GET'&&url.pathname==='/api/session')return send(200,store.session(url.searchParams.get('id')));
 if(req.method!=='POST')return send(404,{});
 let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>262144)return send(413,{error:'消息过长'});}const v=JSON.parse(body||'{}');
 if(url.pathname==='/api/new')return send(200,{id:store.sessionCreate({})});
 if(url.pathname==='/api/stop'){pending.get(v.id)?.abort();return send(200,{});}
 if(url.pathname==='/api/send'){const s=store.session(v.id);const providerId=v.providerId||s.provider_id||'local';return send(200,await generate({sessionId:v.id,text:v.text,providerId,model:providerId===(s.provider_id||'local')?s.model:undefined}));}
 send(404,{});
 }catch(e){send(400,{error:e.message});}
 });server.on('error',e=>console.error('手机入口：'+e.message));server.listen(config.port,'0.0.0.0');return server;
};
