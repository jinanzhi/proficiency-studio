const test=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
for(const platform of ['darwin','linux'])test(`${platform}: model tools exclude Windows GUI and PowerShell`,()=>{
  const script=`Object.defineProperty(process,'platform',{value:${JSON.stringify(platform)}});const {getToolDefinitions}=require('./tools.cjs');for(const mode of ['readonly','auto']){const defs=getToolDefinitions({local_agent:true,desktop_automation:true,mode});const names=defs.map(x=>x.function.name);require('assert').ok(names.includes('run_shell'));require('assert').ok(!names.includes('desktop_gui'));require('assert').ok(!/powershell/i.test(JSON.stringify(defs)));}`;
  execFileSync(process.execPath,['-e',script],{cwd:__dirname});
});
