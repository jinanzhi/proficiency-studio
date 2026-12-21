const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {games,launch}=require('./lib/session-games.cjs');
test('session games follow the project and cannot launch another session',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'game-card-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dir=path.join(root,'data','tool_outputs','sessions','a','workspace','my game');
 fs.mkdirSync(dir,{recursive:true});
 const file=path.join(dir,'project.godot');
 fs.writeFileSync(file,'config/name="作品"\nrun/main_scene="res://main.tscn"\n');
 assert.equal((await games(root,'a'))[0].name,'作品');
 assert.deepEqual(await games(root,'..'),[]);
 await assert.rejects(launch(root,{id:'b',file}));
 fs.unlinkSync(file);
 assert.deepEqual(await games(root,'a'),[]);
});
