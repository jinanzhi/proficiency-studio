const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {WorkspaceStore}=require('./workspace-store.cjs');
const {prepareContext,emptyState}=require('./context-manager.cjs');

// Exercise real SQLite/FTS SQL without requiring an Electron-ABI native addon.
class TestDatabase{
  constructor(filename){this.raw=filename instanceof DatabaseSync?filename:new DatabaseSync(filename);}
  pragma(value){return this.raw.exec('PRAGMA '+value);}
  exec(sql){return this.raw.exec(sql);}
  prepare(sql){return this.raw.prepare(sql);}
  transaction(fn){return (...args)=>{this.raw.exec('BEGIN');try{const result=fn(...args);this.raw.exec('COMMIT');return result;}catch(e){this.raw.exec('ROLLBACK');throw e;}};}
  close(){this.raw.close();}
}
function fixture(Database=TestDatabase,options={}){
  const store=new WorkspaceStore(Database,':memory:',{},options),id=store.sessionCreate();
  const ids=['中文上下文架构使用 context-manager.cjs，配置 llama-server 端口 1234',
    '已做决定：只修改 desktop，保留全部历史',
    '请检查缓存方案',
    '<think>秘密思考不要索引</think>尝试旧缓存失败，错误标识 CACHE_MISS',
    '这个近期消息不应召回 CACHE_MISS'].map((content,i)=>store.addMessage(id,i%2?'assistant':'user',content));
  return {store,id,ids};
}

test('SQLite 迁移保留旧摘要和原消息，幂等导入为不可变首段',()=>{
  const {store,id,ids}=fixture();
  const before=store.session(id).messages;
  store.saveSummary(id,ids[3],'旧版本唯一摘要原文');
  // Simulate opening the same old database on the next application launch.
  const upgraded=new WorkspaceStore(TestDatabase,store.db.raw,{});
  try{
    assert.equal(upgraded.session(id).context.chunks.length,1);
    assert.deepEqual({...upgraded.session(id).context.chunks[0]},{start_msg_id:ids[0],end_msg_id:ids[3],summary:'旧版本唯一摘要原文'});
    assert.equal(upgraded.db.prepare('SELECT summary FROM context_summary WHERE session_id=?').get(id).summary,'旧版本唯一摘要原文');
    assert.deepEqual(upgraded.session(id).messages,before);
    upgraded.migrateContext(true);assert.equal(upgraded.context(id).chunks.length,1);
    assert.ok(upgraded.recallHistory(id,{query:'CACHE_MISS',through_id:ids[3]}).some(m=>m.id===ids[3]));
    assert.equal(upgraded.recallHistory(id,{query:'秘密思考',through_id:ids[3]}).length,0);
  }finally{upgraded.close();}
});

test('分段与锚点原子保存，禁止改写、乱序或跨会话边界',()=>{
  const {store,id,ids}=fixture();
  try{
    const chunk={start_msg_id:ids[0],end_msg_id:ids[1],summary:'首段'};
    store.saveContextChunk(id,chunk,{...emptyState(),'硬性约束':['只改 desktop']});
    store.saveContextChunk(id,chunk,emptyState()); // Idempotent retry cannot overwrite anchors.
    assert.deepEqual(store.context(id).state['硬性约束'],['只改 desktop']);
    assert.throws(()=>store.saveContextChunk(id,{...chunk,summary:'篡改'},emptyState()),/不可改写/);
    assert.throws(()=>store.saveContextChunk(id,{start_msg_id:ids[3],end_msg_id:ids[3],summary:'跳过消息'},emptyState()),/连续追加/);
    const other=store.sessionCreate(),foreign=store.addMessage(other,'user','外部消息');
    assert.throws(()=>store.saveContextChunk(id,{start_msg_id:foreign,end_msg_id:foreign,summary:'跨会话'},emptyState()),/连续追加/);
    store.saveContextChunk(id,{start_msg_id:ids[2],end_msg_id:ids[3],summary:'第二段'},emptyState());
    assert.equal(store.context(id).chunks[0].summary,'首段');assert.equal(store.context(id).chunks.length,2);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM context_archive').get().n,4);
  }finally{store.close();}
});

for(const fts of [true,false])test(`${fts?'FTS5':'LIKE 降级'}：中文关键词、标识、召回范围和会话隔离`,()=>{
  const {store,id,ids}=fixture(TestDatabase,{fts});
  try{
    assert.equal(store.ftsEnabled,fts);
    store.saveContextChunk(id,{start_msg_id:ids[0],end_msg_id:ids[3],summary:'历史分段'},emptyState());
    const other=store.sessionCreate(),foreign=store.addMessage(other,'user','中文上下文 CACHE_MISS');
    store.saveContextChunk(other,{start_msg_id:foreign,end_msg_id:foreign,summary:'其他会话'},emptyState());
    assert.ok(store.recallHistory(id,{query:'上下文架构',through_id:ids[3]}).some(m=>m.id===ids[0]));
    assert.ok(store.recallHistory(id,{query:'context-manager.cjs',through_id:ids[3]}).some(m=>m.id===ids[0]));
    const recalled=store.recallHistory(id,{query:'CACHE_MISS',through_id:ids[3]});
    assert.equal(recalled.length,1);assert.equal(recalled[0].id,ids[3]);assert.ok(!recalled[0].content.includes('<think>'));
    assert.equal(store.recallHistory(id,{query:'CACHE_MISS',through_id:ids[1]}).length,0);
    assert.equal(store.recallHistory(id,{query:'',through_id:ids[3]}).length,0);
    assert.equal(store.recallHistory(id,{keywords:['%'],through_id:ids[3]}).length,0);
    // Physical deletion cascades; UI soft deletion can retain archives for restoration.
    store.db.prepare('DELETE FROM session WHERE id=?').run(id);assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM context_archive WHERE session_id=?').get(id).n,0);
    assert.equal(store.recallHistory(other,{query:'CACHE_MISS',through_id:foreign}).length,1);
  }finally{store.close();}
});

test('SQLite 未编译 FTS5 时自动走 LIKE',()=>{
  class NoFTSDatabase extends TestDatabase{exec(sql){if(sql.includes('CREATE VIRTUAL TABLE'))throw Error('no such module: fts5');return super.exec(sql);}}
  const {store,id,ids}=fixture(NoFTSDatabase);
  try{
    assert.equal(store.ftsEnabled,false);
    store.saveContextChunk(id,{start_msg_id:ids[0],end_msg_id:ids[1],summary:'旧历史'},emptyState());
    assert.ok(store.recallHistory(id,{query:'上下文架构',through_id:ids[1]}).length);
  }finally{store.close();}
});

test('索引写入失败时回滚分段和锚点，原消息保留',()=>{
  const {store,id,ids}=fixture();
  try{
    store.db.exec("CREATE TRIGGER fail_archive BEFORE INSERT ON context_archive BEGIN SELECT RAISE(ABORT,'index failure'); END");
    assert.throws(()=>store.saveContextChunk(id,{start_msg_id:ids[0],end_msg_id:ids[1],summary:'应回滚'},emptyState()),/index failure/);
    assert.equal(store.context(id),null);assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM context_anchor').get().n,0);
    assert.equal(store.session(id).messages.length,ids.length);
  }finally{store.close();}
});

test('归档索引含文本附件，组装上下文从数据库召回并输出 token 区块',async()=>{
  const {store,id,ids}=fixture();
  try{
    store.db.prepare('INSERT INTO attachment VALUES(?,?,?,?,?,?,?)').run('file','方案.txt','text/plain',12,'unused','数据库附件专属标识 ATTACHMENT_KEY','');
    store.messageAttachments(ids[0],['file']);
    store.saveContextChunk(id,{start_msg_id:ids[0],end_msg_id:ids[3],summary:'旧内容摘要'},emptyState());
    const question=store.addMessage(id,'user','ATTACHMENT_KEY 是什么？');
    const session=store.session(id);
    const result=await prepareContext({messages:session.messages,previous:session.context,limit:4096,maxTokens:1024,
      recall:request=>store.recallHistory(id,request),complete:()=>{throw Error('无需摘要');}});
    assert.equal(result.messages.at(-1).content,'ATTACHMENT_KEY 是什么？');
    assert.ok(result.messages.some(m=>m.content.includes('[历史原文召回]')&&m.content.includes('数据库附件专属标识')));
    assert.ok(result.debug.breakdown.recall.tokens>0);assert.equal(store.session(id).messages.at(-1).id,question);
  }finally{store.close();}
});

test('branch copies only the chosen prefix, attachments and referenced outputs, surviving parent removal',async t=>{
  const fs=require('node:fs'),path=require('node:path'),root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'fork-'));
  const {store,id,ids}=fixture();
  t.after(()=>{store.close();fs.rmSync(root,{recursive:true,force:true});});
  const dir=path.join(root,'data','tool_outputs','sessions',id);
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,'a.json');
  fs.writeFileSync(file,'{}');fs.writeFileSync(path.join(dir,'later.json'),'1');
  store.db.prepare('INSERT INTO attachment(id,name,mime,size,file) VALUES(?,?,?,?,?)').run('att','notes','text/plain',5,'demo');
  store.messageAttachments(ids[0],['att']);
  store.finishMessage(ids[1],'[tool-file:'+encodeURIComponent(file)+'|a.json]','','done');
  const fork=require('./lib/session-fork.cjs');
  const child=await fork(store,root,{id,messageId:ids[1]});
  assert.equal(store.session(id).branches[0].id,child);
  const copy=store.session(child);
  assert.equal(copy.messages.length,2);
  assert.equal(copy.messages[0].attachments[0].id,'att');
  assert.equal(copy.branches[0].id,id);
  assert.ok(!copy.messages[1].content.includes(id));
  assert.deepEqual(fs.readdirSync(path.join(dir,'..',child)),['a.json']);
  store.db.prepare('DELETE FROM session WHERE id=?').run(id);
  assert.equal(store.session(child).messages.length,2);
  assert.equal(store.session(child).branches.length,0);
});
test('old session data survives additive migration and queue survives restart',t=>{
  const fs=require('node:fs'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'migration-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'demo.sqlite');
  let store=new WorkspaceStore(TestDatabase,file,{});
  const id=store.sessionCreate();
  store.addMessage(id,'user','original');
  store.db.exec('DROP TABLE turn_queue; DROP TABLE session_branch;');
  store.close();
  store=new WorkspaceStore(TestDatabase,file,{});
  assert.equal(store.session(id).messages[0].content,'original');
  store.enqueue(id,'follow','second','local','fixture');
  store.close();
  store=new WorkspaceStore(TestDatabase,file,{});
  assert.equal(store.queue(id)[0].content,'second');
  store.close();
});
