const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {WorkspaceStore}=require('./workspace-store.cjs');
const {Attachments}=require('./attachments.cjs');
const {emptyState}=require('./context-manager.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
class TestDatabase{
  constructor(filename){this.raw=new DatabaseSync(filename);}
  pragma(value){return this.raw.exec('PRAGMA '+value);}
  exec(sql){return this.raw.exec(sql);}
  prepare(sql){return this.raw.prepare(sql);}
  transaction(fn){return (...args)=>{this.raw.exec('BEGIN');try{const result=fn(...args);this.raw.exec('COMMIT');return result;}catch(e){this.raw.exec('ROLLBACK');throw e;}};}
  close(){this.raw.close();}
}
test('回收仓保留消息、思考、附件、项目关系及上下文，支持恢复',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'recycle-test-'));const store=new WorkspaceStore(TestDatabase,path.join(root,'workspace.sqlite'),{});
  try{
    const files=new Attachments(root,store),project=store.projectSave({name:'项目'}),id=store.sessionCreate({projectId:project,title:'待回收'});
    const a=await files.import({name:'notes.txt',base64:Buffer.from('附件正文').toString('base64')});
    const user=store.addMessage(id,'user','问题');store.messageAttachments(user,[a.id]);
    const assistant=store.addMessage(id,'assistant','');store.finishMessage(assistant,'回答','思考','done');store.saveSummary(id,user,'摘要');
    store.sessionDelete(id);assert.throws(()=>store.session(id),/回收仓/);assert.equal(store.snapshot().sessions.length,0);
    const list=store.recycleList();assert.equal(list.length,1);assert.equal(list[0].message_count,2);assert.equal(list[0].attachments[0].id,a.id);
    assert.equal(store.session(id,{recycled:true}).messages[1].reasoning,'思考');assert.equal(fs.readdirSync(files.directory).length,1);
    store.recycleRestore(id);const restored=store.session(id);assert.equal(restored.project_id,project);assert.equal(restored.context.summary,'摘要');assert.equal(restored.messages[0].attachments[0].id,a.id);
    store.sessionDelete(id);store.projectDelete(project);store.recycleRestore(id);assert.equal(store.session(id).project_id,null);
  }finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('一键清空级联删除记录和独占附件，保留正常会话、共用及草稿附件',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'recycle-test-'));const store=new WorkspaceStore(TestDatabase,path.join(root,'workspace.sqlite'),{});
  try{
    const files=new Attachments(root,store),gone=store.sessionCreate(),live=store.sessionCreate();
    const add=async name=>files.import({name,base64:Buffer.from(name).toString('base64')});
    const unique=await add('unique.txt'),shared=await add('shared.txt'),draft=await add('draft.txt');
    const m=store.addMessage(gone,'user','回收记录');store.messageAttachments(m,[unique.id,shared.id,draft.id]);store.saveSummary(gone,m,'历史摘要');
    store.saveContextChunk(gone,{start_msg_id:m,end_msg_id:m,summary:'分段'},emptyState());
    store.messageAttachments(store.addMessage(live,'user','正常记录'),[shared.id]);
    const uniqueFile=store.db.prepare('SELECT file FROM attachment WHERE id=?').get(unique.id).file;
    store.sessionDelete(gone);assert.deepEqual(files.emptyRecycle([draft.id]),{sessions:1,attachments:1});
    assert.equal(fs.existsSync(uniqueFile),false);assert.equal(store.attachment(unique.id),null);assert.ok(store.attachment(shared.id));assert.ok(store.attachment(draft.id));
    assert.equal(store.recycleList().length,0);assert.equal(store.session(live).messages.length,1);
    for(const table of ['message','context_summary','context_chunk','context_anchor','context_archive'])assert.equal(store.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE session_id=?`).get(gone).n,0);
    assert.deepEqual(files.emptyRecycle(),{sessions:0,attachments:0});
  }finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('回收状态在重新打开数据库后保留',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'recycle-test-')),file=path.join(root,'workspace.sqlite');
  let store=new WorkspaceStore(TestDatabase,file,{});
  try{const id=store.sessionCreate();store.addMessage(id,'user','持久记录');store.sessionDelete(id);store.close();store=new WorkspaceStore(TestDatabase,file,{});assert.equal(store.recycleList()[0].id,id);assert.equal(store.snapshot().sessions.length,0);store.recycleRestore(id);assert.equal(store.session(id).messages[0].content,'持久记录');}
  finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('删除项目把正常和归档会话一起回收，保留附件，且不影响其他项目',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'project-recycle-'));const store=new WorkspaceStore(TestDatabase,path.join(root,'workspace.sqlite'),{});
 try{
  const files=new Attachments(root,store),project=store.projectSave({name:'清理项目'}),other=store.projectSave({name:'保留项目'});
  const first=store.sessionCreate({projectId:project}),archived=store.sessionCreate({projectId:project}),kept=store.sessionCreate({projectId:other});
  const attachment=await files.import({name:'project.txt',base64:Buffer.from('保留附件').toString('base64')});
  store.messageAttachments(store.addMessage(first,'user','项目正文'),[attachment.id]);store.sessionUpdate({id:archived,archived:true});
  store.projectDelete(project);
  assert.deepEqual(new Set(store.recycleList().map(s=>s.id)),new Set([first,archived]));assert.deepEqual(store.snapshot().sessions.map(s=>s.id),[kept]);
  assert.equal(store.recycleList().find(s=>s.id===first).attachments[0].id,attachment.id);assert.equal(fs.readdirSync(files.directory).length,1);
  store.recycleRestore(first);assert.equal(store.session(first).messages[0].content,'项目正文');assert.equal(store.session(first).project_id,null);
 }finally{store.close();fs.rmSync(root,{recursive:true,force:true});}
});
