'use strict';
const automation=require('./automation-context.cjs');
const groups={
  files:['read_file','show_file','search_files','edit_file','manage_files'],
  shell:['run_shell','run_powershell','run_readonly_powershell'],
  browser:['browser_control'],desktop:['desktop_gui'],
  attachments:['list_attachments','search_attachment','read_attachment_chunks','inspect_attachment_image'],
  media:['generate_3d','sd_paint_png','view_image'],
  research:['web_search','fetch_webpage','search_knowledge_base'],
  python:['run_python'],plan:['update_multistep_todo']
};
const safe=new Set(['web_search','fetch_webpage','list_attachments','search_attachment','read_attachment_chunks']);
const loader='load_tools';
class ToolRegistry{
  constructor(definitions,execute,{full=false,attachments=false,stable=false}={}){
    this.stable=stable;
    this.entries=new Map();
    this.schemas=definitions;
    this.active=new Set();
    for(const d of definitions){
      const name=d.function.name;
      const group=Object.keys(groups).find(g=>groups[g].includes(name));
      this.register(d,execute,group);
      if(full||(stable&&(group==='files'||group==='browser'||group==='desktop'||name==='view_image'||name==='fetch_webpage'))||definitions.length<=8||!group||group==='shell'||['generate_3d','search_files','read_file','edit_file','run_python','web_search','sd_paint_png','get_tool_guide'].includes(name)
          ||(attachments&&group==='attachments'))this.active.add(name);
    }
    this.foreground=false;
    this.pageable=new Set();
    this.observations=new automation.Observations();
    this.turn=0;
    this.lastUsed=new Map();
    this.pinned=new Set(this.active);
    this.deferPaint=!stable&&!full&&this.entries.has('sd_paint_png')&&this.active.has('get_tool_guide');
    this.dynamic=this.active.size<this.entries.size;
    // A known but unavailable capability returns its native diagnostic through
    // the same executor. It is never advertised or enabled by discovery.
    if(!this.entries.has('sd_paint_png'))this.entries.set('sd_paint_png',{execute,diagnostic:true});
  }
  register(definition,execute,group){
    const name=definition.function.name;
    if(this.entries.has(name)||name===loader)throw Error('Duplicate tool: '+name);
    this.entries.set(name,{definition,execute,group});
    if(!group)this.active.add(name);
  }
  acceptGuides(guides){if(guides.has('sd_paint:overview'))this.deferPaint=false;}
  advance(keepLoaded=false){
    this.turn++;
    if(keepLoaded)return;
    for(const [name,last] of this.lastUsed){
      if(!this.pinned.has(name)&&this.turn-last>3){this.active.delete(name);this.lastUsed.delete(name);}
    }
  }
  definitions(){
    const defs=[],available=new Set();
    for(const [name,item] of this.entries){
      if(item.diagnostic||(this.deferPaint&&name==='sd_paint_png'))continue;
      if(this.active.has(name)&&Object.hasOwn(automation.actions,name)){
        const d=structuredClone(item.definition),p=d.function.parameters.properties;
        if(!this.stable&&!this.pageable.has(name)){
          p.action.enum=p.action.enum.filter(a=>a!=='read_snapshot');
          delete p.snapshot_id;delete p.offset;
        }
        if(name==='desktop_gui'&&!this.foreground){
          available.add('foreground');
          p.action.enum=p.action.enum.filter(a=>['status','list_windows','inspect_window','type_control','click_control','screenshot','read_snapshot','move_xy','click_xy','drag_xy','scroll_xy'].includes(a));
          for(const k of ['foreground','keys','clicks','double_click','right_click'])delete p[k];
        }
        defs.push(d);
      }
      else if(this.active.has(name))defs.push(item.definition);
      else if(Object.hasOwn(automation.actions,name))defs.push(automation.entry(item.definition));
      else available.add(item.group);
    }
    if(available.size)defs.push({type:'function',function:{name:loader,
      description:'按组加载，下轮可用。'+[...available].map(g=>g==='foreground'?'foreground=前台键鼠':g+'='+[...this.entries].filter(([n,e])=>e.group===g&&!this.active.has(n)).map(([n])=>n).join(',')).join('；')+'。all 全部。',
      parameters:{type:'object',properties:{group:{type:'string',enum:[...available,'all']}},required:['group']}}});
    // Keep the prefix of the rendered tool catalog stable as groups expand.
    if(!this.order){
      const dynamic=d=>Object.hasOwn(automation.actions,d.function.name)||d.function.name===loader;
      this.order=new Map(defs.filter(d=>!dynamic(d)).map((d,i)=>[d.function.name,i]));
    }
    const rank=d=>this.order.get(d.function.name)??(d.function.name===loader?Infinity:1e6);
    return defs.sort((a,b)=>rank(a)-rank(b));
  }
  canParallel(tc){return this.active.has(tc.function.name)&&safe.has(tc.function.name);}
  async execute(name,raw,ctx){
    if(name===loader&&(this.dynamic||this.entries.has('desktop_gui'))){
      const {group}=JSON.parse(raw);
      const loaded=[];
      if(this.entries.has('desktop_gui')&&group==='foreground'){
        this.foreground=true;
        if(this.active.has('desktop_gui'))loaded.push('desktop_gui');
      }
      for(const [n,entry] of this.entries){
        if(!entry.diagnostic&&(group==='all'||entry.group===group||(group==='foreground'&&n==='desktop_gui'))&&!this.active.has(n)){this.active.add(n);this.lastUsed.set(n,this.turn);loaded.push(n);}
      }
      return {ok:true,loaded,...(loaded.length?{next:'立即调用所需工具完成任务。'}:{})};
    }
    const entry=this.entries.get(name);
    if(entry&&Object.hasOwn(automation.actions,name)){
      const args=typeof raw==='string'?JSON.parse(raw):raw;
      this.active.add(name);
      this.lastUsed.set(name,this.turn);
      if(name==='desktop_gui'&&!this.foreground&&(args.foreground||['hotkey','focus_window'].includes(args.action)))
        return {ok:false,error:'当前用后台控件操作。需要接管键鼠时加载 foreground。'};
      if(args.action==='read_snapshot')return this.observations.read(args.snapshot_id,args.offset);
      const result=await entry.execute(name,raw,{...ctx,definitions:this.schemas});
      if(name==='desktop_gui'&&result?.needs_foreground)this.foreground=true;
      const compact=this.observations.compact(name,args,result);
      if(compact?.snapshot_id)this.pageable.add(name);
      return compact;
    }
    if(this.active.has(name)&&!this.pinned.has(name))this.lastUsed.set(name,this.turn);
    if(!entry||(!entry.diagnostic&&!this.active.has(name)))throw Error('Tool unavailable: '+name);
    return entry.execute(name,raw,{...ctx,definitions:this.schemas});
  }
}
module.exports={ToolRegistry};
