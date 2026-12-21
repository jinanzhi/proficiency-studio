const {contextBridge,ipcRenderer,webUtils}=require('electron');
contextBridge.exposeInMainWorld('workspace',{
  call:(action,value)=>ipcRenderer.invoke('proficiency:workspace',action,value),
  filePath:file=>webUtils.getPathForFile(file),
  onStream:fn=>{const listener=(_,data)=>fn(data);ipcRenderer.on('proficiency:stream',listener);return()=>ipcRenderer.removeListener('proficiency:stream',listener);}
});

window.addEventListener('DOMContentLoaded',()=>{if(globalThis.process?.platform==='darwin'){const style=document.createElement('style');style.textContent='.win-controls{display:none!important}';document.head.appendChild(style);}});
