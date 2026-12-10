const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');

const apps=fs.realpathSync(path.join(__dirname,'..','apps'));
const live=path.join(apps,'熟练度系统');
const built=path.join(apps,'熟练度系统-build','win-unpacked');
const backup=path.join(apps,'.熟练度系统-deploy-rollback');
const exe='熟练度系统.exe';
const cache=process.env.ELECTRON_BUILDER_CACHE||path.join(__dirname,'node_modules','.cache','electron-builder');
const builder=require.resolve('electron-builder/out/cli/cli.js');
execFileSync(process.execPath,[builder,'--win','dir'],{cwd:__dirname,env:{ELECTRON_BUILDER_BINARIES_MIRROR:'https://npmmirror.com/mirrors/electron-builder-binaries/',...process.env,ELECTRON_BUILDER_CACHE:cache},stdio:'inherit'});
if(fs.realpathSync(built)!==built||!fs.existsSync(path.join(built,exe))||!fs.existsSync(path.join(built,'resources','app.asar'))||!fs.existsSync(path.join(built,'proficiency.ico')))throw Error('发行目录不完整，请先成功打包');
if(fs.existsSync(backup))throw Error('上次部署的回滚目录仍存在，请先确认当前版本');
if(fs.existsSync(live)&&fs.realpathSync(live)!==live)throw Error('正式目录是链接，已停止部署');

const stage=fs.mkdtempSync(path.join(apps,'.熟练度系统-deploy-'));
let movedOld=false,activated=false;
try{
  fs.cpSync(built,stage,{recursive:true});
  if(fs.existsSync(live)){fs.renameSync(live,backup);movedOld=true;}
  fs.renameSync(stage,live);activated=true;
  execFileSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'install-shortcut.ps1'),'-SkipIconBuild'],{stdio:'inherit'});
}catch(error){
  if(activated)fs.renameSync(live,stage);
  if(movedOld)fs.renameSync(backup,live);
  if(!movedOld&&['EPERM','EACCES','EBUSY'].includes(error.code))throw Error('无法替换正式工作台，请关闭占用该目录的工作台进程后重试。现有安装未改动。',{cause:error});
  throw error;
}finally{
  fs.rmSync(stage,{recursive:true,force:true});
}
if(movedOld)fs.rmSync(backup,{recursive:true,force:true});
console.log('已部署 '+path.join(live,exe));
