'use strict';
// A turn owns its snapshot history. No pages or screen data cross turns.
const actions={
  browser_control:['open','tabs','snapshot','screenshot'],
  desktop_gui:['list_windows','inspect_window','screenshot']
};
function entry(def){
  const {name,parameters}=def.function, browser=name==='browser_control';
  const properties={action:{type:'string',enum:actions[name]}};
  const field=browser?'url':'window_title';
  if(browser&&parameters.properties.frames)properties.frames=parameters.properties.frames;
  properties[field]=parameters.properties[field];
  return {type:'function',function:{name,description:browser?'后台网页，snapshot 看控件，screenshot 看画面，frames 可连拍。':'后台查看 Windows 窗口和控件。',parameters:{type:'object',properties,required:['action']}}};
}
class Observations{
  constructor(){this.pages=new Map();this.last=new Map();this.seq=0;}
  read(key,offset=0){
    const text=this.pages.get(key);
    if(text===undefined)return {ok:false,error:'快照已过期，请重新查看。'};
    const start=Math.max(0,Number(offset)|0);
    return {ok:true,snapshot_id:key,text:text.slice(start,start+1500),next:start+1500<text.length?start+1500:null};
  }
  compact(name,args,res){
    if(!res?.ok||typeof res.controls!=='string')return res;
    const scope=JSON.stringify([name,res.target_id||res.hwnd||res.window||'',res.url||'']);
    const prev=this.last.get(scope);
    const lines=res.controls.split('\n').filter(Boolean);
    const body=res.text_excerpt||'';
    const current={lines:new Set(lines),body};
    this.last.delete(scope);
    this.last.set(scope,current);
    if(this.last.size>6)this.last.delete(this.last.keys().next().value);
    const key='s'+(++this.seq);
    const full=[res.controls,body].filter(Boolean).join('\n');
    this.pages.set(key,full);
    if(this.pages.size>6)this.pages.delete(this.pages.keys().next().value);
    const result={...res};delete result.text_excerpt;delete result.visual_content;delete result.target_id;
    const changed=prev?lines.filter(line=>!prev.lines.has(line)):lines;
    const ids=new Set(lines.map(v=>v.split(' ')[0]));
    const removed=prev?[...prev.lines].filter(line=>!current.lines.has(line)&&
      (name!=='browser_control'||!ids.has(line.split(' ')[0]))):[];
    const delta=prev&&!args.full&&args.action!=='open'&&changed.length+removed.length<=lines.length;
    const offered=delta?changed:lines;
    result.controls=offered.join('\n').slice(0,1200);
    if(delta){
      result.delta=true;
      if(removed.length)result.removed=removed.map(v=>name==='browser_control'?v.split(' ')[0]:v).slice(0,12);
    }
    if(body&&(!delta||body!==prev.body))result.text_excerpt=body.slice(0,550);
    if(delta||offered.join('\n').length>1200||body.length>550){
      result.snapshot_id=key;result.full_length=full.length;
    }
    return result;
  }
}
module.exports={actions,entry,Observations};
