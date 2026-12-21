const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {extractKeywords,stripThink,emptyState}=require('./context-manager.cjs');

class WorkspaceStore{
  constructor(Database,filename,crypto,{fts=true}={}){
    this.crypto=crypto;this.db=new Database(filename);this.db.pragma('journal_mode=WAL');this.db.pragma('foreign_keys=ON');
    this.db.exec(`CREATE TABLE IF NOT EXISTS project(id TEXT PRIMARY KEY,name TEXT NOT NULL,folder TEXT NOT NULL DEFAULT '',instructions TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS session(id TEXT PRIMARY KEY,title TEXT NOT NULL,project_id TEXT REFERENCES project(id) ON DELETE SET NULL,pinned INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS task_progress(session_id TEXT PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE, state TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS message(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,role TEXT NOT NULL,content TEXT NOT NULL,reasoning TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'done',created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS provider(id TEXT PRIMARY KEY,name TEXT NOT NULL,base TEXT NOT NULL,secret TEXT NOT NULL DEFAULT '',model TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS preference(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sidebar_section(id TEXT PRIMARY KEY,name TEXT NOT NULL,created INTEGER NOT NULL);`);
    if(!this.db.prepare('PRAGMA table_info(session)').all().some(c=>c.name==='section_id'))this.db.exec('ALTER TABLE session ADD COLUMN section_id TEXT REFERENCES sidebar_section(id) ON DELETE SET NULL');
    if(!this.db.prepare('PRAGMA table_info(session)').all().some(c=>c.name==='deleted_at'))this.db.exec('ALTER TABLE session ADD COLUMN deleted_at INTEGER');
    for(const [table,name,type] of [['project','icon',"TEXT NOT NULL DEFAULT 'folder'"],['project','color',"TEXT NOT NULL DEFAULT '#d97757'"],['session','provider_id',"TEXT NOT NULL DEFAULT 'local'"],['session','model',"TEXT NOT NULL DEFAULT ''"],['message','web_images',"TEXT NOT NULL DEFAULT '[]'"],['message','attachments',"TEXT NOT NULL DEFAULT '[]'"],['message','model',"TEXT NOT NULL DEFAULT ''"],['session','last_tokens',"INTEGER NOT NULL DEFAULT 0"],['session','last_limit',"INTEGER NOT NULL DEFAULT 0"]])if(!this.db.prepare(`PRAGMA table_info(${table})`).all().some(c=>c.name===name))this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS attachment(id TEXT PRIMARY KEY,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,file TEXT NOT NULL,text TEXT NOT NULL DEFAULT '',preview TEXT NOT NULL DEFAULT '');CREATE TABLE IF NOT EXISTS context_summary(session_id TEXT PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,through_id TEXT NOT NULL,summary TEXT NOT NULL,updated INTEGER NOT NULL);`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS session_branch(
      child TEXT PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,
      parent TEXT REFERENCES session(id) ON DELETE SET NULL,
      origin TEXT REFERENCES message(id) ON DELETE SET NULL);
      CREATE INDEX IF NOT EXISTS branch_parent ON session_branch(parent);
      CREATE TABLE IF NOT EXISTS turn_queue(
      seq INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, content TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS queue_session ON turn_queue(session_id,seq);`);
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_message_session_created ON message(session_id, created);
      CREATE INDEX IF NOT EXISTS idx_session_list ON session(deleted_at, pinned, updated);`);
    this.migrateContext(fts);
    const legacy=this.db.prepare("SELECT value FROM preference WHERE key='searchApiKey'").get();
    if(legacy && typeof JSON.parse(legacy.value)==='string' && this.crypto?.isEncryptionAvailable?.()){
      this.preferences({searchApiKey:JSON.parse(legacy.value)});
    }
    this.db.prepare("UPDATE message SET status='interrupted' WHERE status='streaming'").run();
  }
  migrateContext(fts){
    this.db.transaction(()=>{
      this.db.exec(`CREATE TABLE IF NOT EXISTS context_chunk(
        seq INTEGER PRIMARY KEY AUTOINCREMENT,session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
        start_msg_id TEXT NOT NULL,end_msg_id TEXT NOT NULL,summary TEXT NOT NULL,created INTEGER NOT NULL,
        UNIQUE(session_id,end_msg_id));
        CREATE TABLE IF NOT EXISTS context_anchor(session_id TEXT PRIMARY KEY REFERENCES session(id) ON DELETE CASCADE,state TEXT NOT NULL,updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS context_archive(message_id TEXT PRIMARY KEY REFERENCES message(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,content TEXT NOT NULL,search_terms TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS context_archive_session ON context_archive(session_id);
        CREATE TABLE IF NOT EXISTS attachment_digest(attachment_id TEXT PRIMARY KEY REFERENCES attachment(id) ON DELETE CASCADE,overview TEXT NOT NULL,sections TEXT NOT NULL,updated INTEGER NOT NULL);`);
      // Legacy records are left untouched. Import each once as the first immutable chunk.
      for(const old of this.db.prepare('SELECT * FROM context_summary').all()){
        if(this.db.prepare('SELECT 1 FROM context_chunk WHERE session_id=? LIMIT 1').get(old.session_id))continue;
        const boundary=this.db.prepare('SELECT 1 FROM message WHERE id=? AND session_id=?').get(old.through_id,old.session_id);
        const first=this.db.prepare('SELECT id FROM message WHERE session_id=? ORDER BY created,rowid LIMIT 1').get(old.session_id);
        if(boundary&&first)this.db.prepare('INSERT INTO context_chunk(session_id,start_msg_id,end_msg_id,summary,created) VALUES(?,?,?,?,?)').run(old.session_id,first.id,old.through_id,old.summary,old.updated);
      }
      for(const session of this.db.prepare('SELECT DISTINCT session_id FROM context_chunk').all()){
        const last=this.db.prepare('SELECT end_msg_id FROM context_chunk WHERE session_id=? ORDER BY seq DESC LIMIT 1').get(session.session_id);
        this.archiveThrough(session.session_id,last.end_msg_id);
      }
    })();
    this.ftsEnabled=false;
    if(fts){
      try{
        const exists=this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='context_archive_fts'").get();
        this.db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS context_archive_fts USING fts5(content,search_terms,content='context_archive',content_rowid='rowid');
          CREATE TRIGGER IF NOT EXISTS context_archive_ai AFTER INSERT ON context_archive BEGIN
            INSERT INTO context_archive_fts(rowid,content,search_terms) VALUES(new.rowid,new.content,new.search_terms); END;
          CREATE TRIGGER IF NOT EXISTS context_archive_ad AFTER DELETE ON context_archive BEGIN
            INSERT INTO context_archive_fts(context_archive_fts,rowid,content,search_terms) VALUES('delete',old.rowid,old.content,old.search_terms); END;`);
        if(!exists)this.db.exec("INSERT INTO context_archive_fts(context_archive_fts) VALUES('rebuild')");
        this.ftsEnabled=true;
      }catch(e){if(!/no such module.*fts5/i.test(e.message))throw e;}
    }
  }
  archiveThrough(id,through){
    const end=this.db.prepare('SELECT created,rowid AS rid FROM message WHERE session_id=? AND id=?').get(id,through);
    if(!end)throw Error('摘要边界消息不存在');
    const rows=this.db.prepare(`SELECT m.* FROM message m LEFT JOIN context_archive a ON a.message_id=m.id
      WHERE m.session_id=? AND a.message_id IS NULL AND (m.created<? OR (m.created=? AND m.rowid<=?))
      AND m.status IN ('done','interrupted') ORDER BY m.created,m.rowid`).all(id,end.created,end.created,end.rid);
    const insert=this.db.prepare('INSERT OR IGNORE INTO context_archive(message_id,session_id,content,search_terms) VALUES(?,?,?,?)');
    for(const m of rows){
      let content=m.role==='assistant'?stripThink(m.content):m.content;
      for(const attachment of JSON.parse(m.attachments||'[]')){const a=this.db.prepare('SELECT name,text FROM attachment WHERE id=?').get(attachment);if(a?.text)content+='\n[附件 '+a.name+']\n'+a.text;}
      // Add CJK bigrams explicitly: unicode61 otherwise treats a whole Chinese sentence as one token.
      const terms=[];for(const part of content.matchAll(/[A-Za-z_][A-Za-z0-9_.:/\\-]*|\p{Script=Han}+/gu)){const word=part[0].toLowerCase();terms.push(word);if(/\p{Script=Han}/u.test(word))for(let i=0;i<word.length-1;i++)terms.push(word.slice(i,i+2));}
      insert.run(m.id,id,content,[...new Set(terms)].join(' '));
    }
  }
  context(id){
    const chunks=this.db.prepare('SELECT start_msg_id,end_msg_id,summary FROM context_chunk WHERE session_id=? ORDER BY seq').all(id);
    if(!chunks.length)return this.db.prepare('SELECT * FROM context_summary WHERE session_id=?').get(id)||null;
    const row=this.db.prepare('SELECT state FROM context_anchor WHERE session_id=?').get(id);
    return {chunks,state:row?JSON.parse(row.state):emptyState(),through_id:chunks.at(-1).end_msg_id};
  }
  saveContextChunk(id,chunk,state){
    this.db.transaction(()=>{
      const existing=this.db.prepare('SELECT * FROM context_chunk WHERE session_id=? AND end_msg_id=?').get(id,chunk.end_msg_id);
      if(existing){if(existing.start_msg_id!==chunk.start_msg_id||existing.summary!==chunk.summary)throw Error('不可改写已有历史分段');return;}
      const last=this.db.prepare('SELECT end_msg_id FROM context_chunk WHERE session_id=? ORDER BY seq DESC LIMIT 1').get(id);
      const rows=this.db.prepare("SELECT id FROM message WHERE session_id=? AND status IN ('done','interrupted') AND (content<>'' OR attachments<>'[]') ORDER BY created,rowid").all(id).map(m=>m.id);
      const start=rows.indexOf(chunk.start_msg_id),end=rows.indexOf(chunk.end_msg_id),previous=last?rows.indexOf(last.end_msg_id):-1;
      if(start<0||end<start||start!==previous+1)throw Error('历史分段必须按原始消息顺序连续追加');
      this.db.prepare('INSERT INTO context_chunk(session_id,start_msg_id,end_msg_id,summary,created) VALUES(?,?,?,?,?)').run(id,chunk.start_msg_id,chunk.end_msg_id,chunk.summary,Date.now());
      this.db.prepare('INSERT INTO context_anchor VALUES(?,?,?) ON CONFLICT(session_id) DO UPDATE SET state=excluded.state,updated=excluded.updated').run(id,JSON.stringify(state),Date.now());
      this.archiveThrough(id,chunk.end_msg_id);
    })();
  }
  recallHistory(id,{query,keywords=extractKeywords(query),through_id}={}){
    if(!keywords.length||!through_id)return [];
    const end=this.db.prepare('SELECT created,rowid AS rid FROM message WHERE session_id=? AND id=?').get(id,through_id);if(!end)return [];
    const scope=`a.session_id=? AND (m.created<? OR (m.created=? AND m.rowid<=?))`;
    const bounds=[id,end.created,end.created,end.rid];let rows=[];
    if(this.ftsEnabled){
      const match=keywords.map(k=>'"'+k.replaceAll('"','""')+'"').join(' OR ');
      rows=this.db.prepare(`SELECT m.id,m.role,a.content FROM context_archive_fts f JOIN context_archive a ON a.rowid=f.rowid JOIN message m ON m.id=a.message_id
        WHERE context_archive_fts MATCH ? AND ${scope} ORDER BY bm25(context_archive_fts),m.created DESC LIMIT 3`).all(match,...bounds);
    }
    if(!rows.length){
      const patterns=keywords.map(k=>'%'+k.replace(/[\\%_]/g,'\\$&')+'%');
      const term="a.content LIKE ? ESCAPE '\\'";
      rows=this.db.prepare(`SELECT m.id,m.role,a.content,(${patterns.map(()=>`CASE WHEN ${term} THEN 1 ELSE 0 END`).join('+')}) AS score
        FROM context_archive a JOIN message m ON m.id=a.message_id WHERE ${scope} AND (${patterns.map(()=>term).join(' OR ')}) ORDER BY score DESC,m.created DESC LIMIT 3`).all(...patterns,...bounds,...patterns);
    }
    return rows.map(row=>{const lower=row.content.toLowerCase();const positions=keywords.map(k=>lower.indexOf(k)).filter(i=>i>=0);const start=Math.max(0,(positions.length?Math.min(...positions):0)-160);return {...row,content:(start?'[前文省略]\n':'')+row.content.slice(start,start+2400)+(start+2400<row.content.length?'\n[后文省略]':'')};});
  }
  name(value){const s=String(value||'').trim();if(!s||s.length>120)throw Error('名称应为 1–120 个字符');return s;}
  getPreferences(){
    const prefs=Object.fromEntries(this.db.prepare('SELECT * FROM preference').all().map(p=>[p.key,JSON.parse(p.value)]));
    prefs.hasSearchApiKey=!!prefs.searchApiKey;
    delete prefs.searchApiKey;
    return prefs;
  }
  searchSecret(){
    const row=this.db.prepare("SELECT value FROM preference WHERE key='searchApiKey'").get();
    if(!row)return '';
    const value=JSON.parse(row.value);
    if(!value)return '';
    if(!value.encrypted)throw Error('系统密钥加密暂不可用，请重新保存搜索密钥');
    return this.crypto.decryptString(Buffer.from(value.encrypted,'base64'));
  }
  snapshot(){return {projects:this.db.prepare('SELECT * FROM project ORDER BY created').all(),sections:this.db.prepare('SELECT * FROM sidebar_section ORDER BY created').all(),sessions:this.db.prepare('SELECT * FROM session WHERE deleted_at IS NULL ORDER BY pinned DESC,updated DESC').all(),providers:this.db.prepare('SELECT id,name,base,model,secret != \'\' AS hasKey FROM provider ORDER BY created').all(),preferences:this.getPreferences()};}
  preferences(values){
    if(values.searchApiKey){
      if(!this.crypto?.isEncryptionAvailable?.())throw Error('系统密钥加密暂不可用');
      values={...values,searchApiKey:{encrypted:this.crypto.encryptString(values.searchApiKey).toString('base64')}};
    }
    for(const [key,value]of Object.entries(values))this.db.prepare('INSERT INTO preference VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value));}
  projectSave(p){const id=p.id||randomUUID(),old=this.db.prepare('SELECT * FROM project WHERE id=?').get(id);const icon=String(p.icon||old?.icon||'folder').slice(0,32),color=/^#[0-9a-f]{6}$/i.test(p.color||'')?p.color:old?.color||'#d97757';this.db.prepare('INSERT INTO project(id,name,folder,instructions,created,icon,color) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,folder=excluded.folder,instructions=excluded.instructions,icon=excluded.icon,color=excluded.color').run(id,this.name(p.name),String(p.folder??old?.folder??''),String(p.instructions??old?.instructions??''),Date.now(),icon,color);return id;}
  projectDelete(id){this.db.transaction(()=>{
    this.db.prepare('UPDATE session SET deleted_at=? WHERE project_id=? AND deleted_at IS NULL').run(Date.now(),id);
    this.db.prepare('DELETE FROM project WHERE id=?').run(id);
  })();}
  queue(id){
    return this.db.prepare('SELECT * FROM turn_queue WHERE session_id=? ORDER BY seq').all(id);
  }
  enqueue(id,kind,content,provider,model){
    if(!['steer','follow'].includes(kind)||typeof content!=='string'||!content.trim()||content.length>16000)throw Error('请输入 1–16000 字 / Enter 1–16000 characters');
    if(this.queue(id).length>=12)throw Error('队列已满 / Queue full');
    this.db.prepare('INSERT INTO turn_queue(session_id,kind,content,provider,model) VALUES(?,?,?,?,?)').run(id,kind,content.trim(),provider,model);
    return this.queue(id);
  }
  dequeue(id,seq){
    return this.db.prepare('DELETE FROM turn_queue WHERE session_id=? AND seq=?').run(id,seq).changes;
  }
  branches(id){
    return this.db.prepare(`SELECT s.id,s.title,b.parent,b.origin FROM session_branch b
      JOIN session s ON s.id=CASE WHEN b.child=? THEN b.parent ELSE b.child END
      WHERE (b.child=? OR b.parent=?) AND s.deleted_at IS NULL ORDER BY s.created`).all(id,id,id);
  }
  sessionCreate(p={}){const id=randomUUID(),now=Date.now();this.db.prepare('INSERT INTO session(id,title,project_id,pinned,archived,created,updated,section_id) VALUES(?,?,?,?,?,?,?,?)').run(id,p.title?this.name(p.title):'新对话',p.projectId||null,0,0,now,now,p.projectId?null:p.sectionId||null);return id;}
  sessionUpdate(p){const row=this.db.prepare('SELECT * FROM session WHERE id=?').get(p.id);if(!row)throw Error('会话不存在');let project=p.projectId===undefined?row.project_id:p.projectId||null,section=p.sectionId===undefined?row.section_id:p.sectionId||null;if(p.projectId) section=null;if(p.sectionId)project=null;this.db.prepare('UPDATE session SET title=?,project_id=?,section_id=?,pinned=?,archived=?,updated=? WHERE id=?').run(p.title===undefined?row.title:this.name(p.title),project,section,p.pinned===undefined?row.pinned:+!!p.pinned,p.archived===undefined?row.archived:+!!p.archived,Date.now(),p.id);}
  sectionSave(p){const id=p.id||randomUUID();this.db.prepare('INSERT INTO sidebar_section VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name').run(id,this.name(p.name),Date.now());return id;}
  sectionDelete(id){this.db.prepare('DELETE FROM sidebar_section WHERE id=?').run(id);}
  sessionDelete(id){this.db.prepare('UPDATE session SET deleted_at=? WHERE id=? AND deleted_at IS NULL').run(Date.now(),id);}
  recycleList(){return this.db.prepare(`SELECT s.*, (SELECT count(*) FROM message WHERE session_id=s.id) AS message_count
    FROM session s WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all().map(s=>({...s,attachments:this.db.prepare(`SELECT DISTINCT a.id,a.name,a.size FROM message m,json_each(m.attachments) j JOIN attachment a ON a.id=j.value WHERE m.session_id=?`).all(s.id)}));}
  recycleRestore(id){this.db.prepare('UPDATE session SET deleted_at=NULL WHERE id=? AND deleted_at IS NOT NULL').run(id);}
  taskProgress(id,state){
    if(state===null){this.db.prepare('DELETE FROM task_progress WHERE session_id=?').run(id);return null;}
    if(state!==undefined)this.db.prepare('INSERT INTO task_progress VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET state=excluded.state').run(id,JSON.stringify(state));
    const row=this.db.prepare('SELECT state FROM task_progress WHERE session_id=?').get(id);
    return row?JSON.parse(row.state):null;
  }
  session(id,{recycled=false}={}){const session=this.db.prepare('SELECT * FROM session WHERE id=?').get(id);if(!session||(!recycled&&session.deleted_at!==null))throw Error('会话不存在或已移入回收仓');return {...session,queue:this.queue(id),branches:this.branches(id),messages:this.db.prepare('SELECT * FROM message WHERE session_id=? ORDER BY created,rowid').all(id).map(m=>({...m,attachments:JSON.parse(m.attachments||'[]').map(id=>this.attachment(id)).filter(Boolean)})),context:this.context(id),task:this.taskProgress(id)};}
  attachment(id){const a=this.db.prepare('SELECT * FROM attachment WHERE id=?').get(id);if(!a)return null;const {file,text,...metadata}=a;return metadata;}
  attachmentDigest(id){const row=this.db.prepare('SELECT * FROM attachment_digest WHERE attachment_id=?').get(id);if(!row)return null;return {...row,sections:JSON.parse(row.sections||'[]')};}
  saveAttachmentDigest(id,overview,sections){this.db.prepare('INSERT INTO attachment_digest VALUES(?,?,?,?) ON CONFLICT(attachment_id) DO UPDATE SET overview=excluded.overview,sections=excluded.sections,updated=excluded.updated').run(id,String(overview||''),JSON.stringify(sections||[]),Date.now());}
  sessionModel(id,provider,model){this.db.prepare('UPDATE session SET provider_id=?,model=? WHERE id=?').run(provider,model,id);}
  webImages(id,rows){this.db.prepare('UPDATE message SET web_images=? WHERE id=?').run(JSON.stringify(rows),id);}
  messageAttachments(id,ids){this.db.prepare('UPDATE message SET attachments=? WHERE id=?').run(JSON.stringify(ids),id);}
  saveSummary(id,through,summary){this.db.prepare('INSERT INTO context_summary VALUES(?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET through_id=excluded.through_id,summary=excluded.summary,updated=excluded.updated').run(id,through,summary,Date.now());}
  sessionContextStats(id,tokens,limit){this.db.prepare('UPDATE session SET last_tokens=?,last_limit=? WHERE id=?').run(Math.max(0,Math.round(Number(tokens)||0)),Math.max(0,Math.round(Number(limit)||0)),id);}
  addMessage(sessionId,role,content,status='done',model=''){const id=randomUUID();this.db.prepare('INSERT INTO message(id,session_id,role,content,status,created,model) VALUES(?,?,?,?,?,?,?)').run(id,sessionId,role,content,status,Date.now(),String(model||''));this.db.prepare('UPDATE session SET updated=? WHERE id=?').run(Date.now(),sessionId);return id;}
  finishMessage(id,content,reasoning,status){this.db.prepare('UPDATE message SET content=?,reasoning=?,status=? WHERE id=?').run(content,reasoning,status,id);}
  providerSave(p){const id=p.id||randomUUID();const url=new URL(p.base);if(!['http:','https:'].includes(url.protocol))throw Error('服务地址应为 HTTP 或 HTTPS');const old=this.db.prepare('SELECT * FROM provider WHERE id=?').get(id);let secret=old?.secret||'';if(p.key!==undefined&&p.key!==''){if(!this.crypto.isEncryptionAvailable())throw Error('系统密钥加密暂不可用');secret=this.crypto.encryptString(p.key).toString('base64');}if(p.clearKey)secret='';this.db.prepare('INSERT INTO provider VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,base=excluded.base,secret=excluded.secret,model=excluded.model').run(id,this.name(p.name),p.base.replace(/\/$/,''),secret,String(p.model||''),Date.now());return id;}
  provider(id){const p=this.db.prepare('SELECT * FROM provider WHERE id=?').get(id);if(!p)throw Error('服务商不存在');let key='';if(p.secret){try{key=this.crypto.decryptString(Buffer.from(p.secret,'base64'));}catch{throw Error(`服务商「${p.name||p.id}」的 API Key 无法解密，请在设置中重新填写并保存`);}}return {...p,key};}
  providerDelete(id){this.db.prepare('DELETE FROM provider WHERE id=?').run(id);}
  close(){this.db.close();}
}
module.exports={WorkspaceStore};
