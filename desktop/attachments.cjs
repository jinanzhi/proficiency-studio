const {pythonCandidates,pythonModuleDir}=require('./python-runtime.cjs');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
function extractDocxWithMath(filePath,root){
  const script=path.join(pythonModuleDir,'docx_extract.py');
  if(!fs.existsSync(script))return '';
  const bins=pythonCandidates(root,[script,filePath]);
  for(const [bin,args] of bins){
    try{
      const out=execFileSync(bin,args,{encoding:'utf8',timeout:15000,windowsHide:true,env:{...process.env,PYTHONIOENCODING:'utf-8',PYTHONUTF8:'1'}});
      if(out&&out.trim())return out.trim();
    }catch{}
  }
  return '';
}

const textExtensions=new Set(['.txt','.md','.markdown','.csv','.tsv','.json','.jsonl','.xml','.html','.htm','.css','.js','.jsx','.ts','.tsx','.py','.rs','.go','.java','.c','.cpp','.h','.sql','.yaml','.yml','.toml','.ini','.log','.sh','.ps1','.vue','.svelte','.tex']);
class Attachments{
  constructor(root,store){this.root=root;this.directory=path.join(root,'data','attachments');this.store=store;fs.mkdirSync(this.directory,{recursive:true});}
  import(file){
    const task=(this.pending||Promise.resolve()).then(()=>this.importOne(file));
    this.pending=task.catch(()=>{});
    return task;
  }
  async importOne(file){
    const name=path.basename(file.name||file.path||'附件'),extension=path.extname(name).toLowerCase();
    const maxMB=extension==='.psd'?128:20;
    if(file.path){const stat=await fs.promises.stat(file.path);if(!stat.isFile()||stat.size>maxMB*1024*1024)throw Error('单个附件最大 '+maxMB+' MB');}
    const bytes=file.path?await fs.promises.readFile(file.path):Buffer.from(String(file.base64||''),'base64');
    if(!bytes.length||bytes.length>maxMB*1024*1024)throw Error('附件为空或超过 '+maxMB+' MB');
    const hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
    const digest=hash(bytes);
    for(const a of this.store.db.prepare('SELECT id,file FROM attachment WHERE size=?').all(bytes.length)){
      if(path.dirname(a.file)!==this.directory)continue;
      try{
        const stat=await fs.promises.lstat(a.file);
        if(stat.isFile()&&stat.size===bytes.length&&hash(await fs.promises.readFile(a.file))===digest){
          const existing=this.store.attachment(a.id);
          if(existing)return existing;
        }
      }catch(e){if(e.code!=='ENOENT')throw e;}
    }
    let mime='text/plain',text='',preview='';
    if(extension==='.psd'){
      if(bytes.length<26||bytes.toString('ascii',0,4)!=='8BPS'||bytes.readUInt16BE(4)!==1)throw Error('无效 PSD');
      mime='application/vnd.adobe.photoshop';
      text='PSD '+bytes.readUInt32BE(18)+' × '+bytes.readUInt32BE(14)+' · cutout';
    }else if(['.png','.jpg','.jpeg','.webp','.gif','.bmp'].includes(extension)){
      const sharp=require('sharp');const metadata=await sharp(bytes).metadata();if(!metadata.width||!metadata.height)throw Error('无法读取图片');
      mime='image/png';preview='data:image/png;base64,'+(await sharp(bytes).resize({width:192,height:144,fit:'inside',withoutEnlargement:true}).png().toBuffer()).toString('base64');
    }else if(extension==='.pdf'){
      const {PDFParse}=require('pdf-parse');const parser=new PDFParse({data:new Uint8Array(bytes)});try{text=(await parser.getText()).text;}finally{await parser.destroy();}mime='application/pdf';if(!text.trim())throw Error('此 PDF 没有可读取的文本，请上传页面图片或先进行 OCR');
    }else if(extension==='.docx'){
      const tmpDocx=path.join(this.directory,'_tmp_'+randomUUID()+'.docx');
      try{
        fs.mkdirSync(this.directory,{recursive:true});
        await fs.promises.writeFile(tmpDocx,bytes);
        text=extractDocxWithMath(tmpDocx,this.root);
      }catch{}finally{try{fs.unlinkSync(tmpDocx);}catch{}}
      if(!text.trim())text=(await require('mammoth').extractRawText({buffer:bytes})).value;
      mime='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }else if(textExtensions.has(extension)){
      text=bytes[0]===255&&bytes[1]===254?bytes.subarray(2).toString('utf16le'):bytes.toString('utf8');if(text.includes('\u0000'))throw Error('文件不是可读取的文本');
    }else throw Error('暂不支持此格式；可上传图片、PSD、PDF、DOCX、文本或代码文件');
    if(text.length>250000)throw Error('文件文本超过 25 万字符，请拆分文件后上传');
    const id=randomUUID(),target=path.join(this.directory,id+extension);await fs.promises.writeFile(target,bytes);
    try{
      if(file.path&&mime.startsWith('image/')){
        const record=require('./tools.cjs').readImageRecord(file.path);
        if(record)await fs.promises.writeFile(target+'.json',JSON.stringify(record),'utf8');
      }
      this.store.db.prepare('INSERT INTO attachment VALUES(?,?,?,?,?,?,?)').run(id,name,mime,bytes.length,target,text,preview);
    }catch(e){
      await Promise.all([target,target+'.json'].map(x=>fs.promises.rm(x,{force:true})));
      throw e;
    }
    return this.store.attachment(id);
  }
  content(text,metadata,{images=true}={}){
    let body=text||'',pictures=[];
    for(const a of metadata||[]){const row=this.store.db.prepare('SELECT * FROM attachment WHERE id=?').get(typeof a==='string'?a:a.id);if(!row)throw Error('附件已不存在');if(row.mime.startsWith('image/')){body+='\n[图片附件：'+row.name+']';if(images){const bytes=require('sharp')(row.file).resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).png().toBuffer();pictures.push(bytes.then(b=>({type:'image_url',image_url:{url:'data:image/png;base64,'+b.toString('base64')}})));}}else body+='\n\n<attachment name='+JSON.stringify(row.name)+' path='+JSON.stringify(row.file||'')+'>\n'+row.text+'\n</attachment>';}
    return Promise.all(pictures).then(items=>items.length?[{type:'text',text:body},...items]:body);
  }
  list(){
    return this.store.db.prepare(`SELECT a.id,a.name,a.size,
      (SELECT count(*) FROM message m,json_each(m.attachments) j WHERE j.value=a.id) AS refs
      FROM attachment a ORDER BY a.rowid DESC`).all();
  }
  managedFile(id){
    const row=this.store.db.prepare('SELECT file FROM attachment WHERE id=?').get(id);
    if(!row||path.dirname(path.resolve(row.file))!==path.resolve(this.directory)||path.parse(row.file).name!==id||
      fs.realpathSync(this.directory)!==path.join(fs.realpathSync(this.root),'data','attachments'))throw Error('附件路径无效');
    return row.file;
  }
  remove(id){
    const file=this.managedFile(id),db=this.store.db;
    if(db.prepare('SELECT 1 FROM message m,json_each(m.attachments) j WHERE j.value=? LIMIT 1').get(id))throw Error('附件仍被会话引用');
    for(const target of [file+'.json',file])fs.rmSync(target,{force:true});
    db.prepare('DELETE FROM attachment WHERE id=?').run(id);
  }
  emptyRecycle(){
    const db=this.store.db,ids=db.prepare('SELECT id FROM session WHERE deleted_at IS NOT NULL').all();
    const dir=path.resolve(this.root,'data','tool_outputs','sessions');
    if(fs.existsSync(dir)){
      const canonical=path.join(fs.realpathSync(this.root),'data','tool_outputs','sessions');
      if(fs.realpathSync(dir)!==canonical)throw Error('会话产物目录不能是链接');
      for(const {id} of ids){
        if(!/^[a-f0-9-]{36}$/i.test(id))throw Error('会话编号无效');
        const target=path.join(dir,id);
        if(fs.existsSync(target)&&fs.realpathSync(target)!==path.join(canonical,id))throw Error('会话目录不能是链接');
        fs.rmSync(target,{recursive:true,force:true});
      }
    }
    db.prepare('DELETE FROM session WHERE deleted_at IS NOT NULL').run();
    return {sessions:ids.length,attachments:0};
  }
  chunkText(text,size=1200,overlap=120){
    const raw=String(text||'').replace(/\r\n/g,'\n').trim();
    if(!raw)return [];
    const paras=raw.split(/\n{2,}/),chunks=[];let buf='';
    for(const para of paras){
      if(buf&&buf.length+para.length+2>size){
        chunks.push(buf);
        const tail=overlap>0?buf.slice(-overlap):'';
        buf=tail?tail+'\n\n'+para:para;
      }else{
        buf=buf?buf+'\n\n'+para:para;
      }
      while(buf.length>size*1.4){
        chunks.push(buf.slice(0,size));
        buf=buf.slice(Math.max(1,size-overlap));
      }
    }
    if(buf)chunks.push(buf);
    return chunks;
  }
  buildDocumentOutline(chunks){
    const sections=[];
    const formulas=[];
    const seenSec=new Set();
    const seenEq=new Set();
    const headRe=/^(?:(?:#{1,3}\s+\S+)|(?:第[一二三四五六七八九十百0-9]+[章节部分][\s：:.、]?[^\n]{0,36})|(?:[一二三四五六七八九十]+、[^\n]{1,36})|(?:\d+(?:\.\d+)?\.?\s*[^\d\s\.\t][^\n]{1,34})|(?:摘\s*要|Abstract|引\s*言|结\s*论|参考文献))$/i;
    for(let i=0;i<chunks.length;i++){
      const cNum=i+1;
      const lines=String(chunks[i]||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      for(const ln of lines){
        // Skip TOC lines containing tab+page number
        if(/\t\d+$/.test(ln)||/\.{4,}\s*\d+$/.test(ln))continue;
        if(ln.length<=42&&headRe.test(ln)&&!/[。！？；;]$/.test(ln)&&sections.length<28){
          const key=ln.replace(/\s+/g,'');
          if(!seenSec.has(key)){seenSec.add(key);sections.push({title:ln,chunk:cNum});}
        }
        // Extract numbered formulas / LaTeX blocks / key equations
        if(formulas.length<28){
          const isLatex=/\$\$[^$]+\$\$|\\frac|\\sum|\\partial|\\int/.test(ln);
          const isNumEq=/(?:#\d+|\(\d+\)|式\s*\(?\d+\)?|Eq\.?\s*\(?\d+\)?)/.test(ln)&&/[=<>≤≥≈]/.test(ln)&&ln.length<=160;
          if((isLatex||isNumEq)&&ln.length>=6&&ln.length<=180){
            const clean=ln.replace(/\s+/g,' ').slice(0,110);
            if(!seenEq.has(clean)){seenEq.add(clean);formulas.push({chunk:cNum,text:clean});}
          }
        }
      }
    }
    const secStr=sections.length?sections.map(s=>`${s.title}[段${s.chunk}]`).join(' | '):'';
    const eqStr=formulas.length?formulas.map(f=>`[段${f.chunk}] ${f.text}`).join('\n  '):'';
    return {secStr,eqStr};
  }
  isMacroQuery(query){
    return /总结|概括|梳理|提炼|脉络|全篇|全文|整体|宏观|大纲|主线|结构|全局|归纳|写作模式|工作流|全部|所有|overview|summary|macro|outline/i.test(String(query||''));
  }
  async ensureDigest(row,{complete,blockTokens=3000,onProgress,allowBuild=false,fileIndex=1,fileTotal=1}={}){
    const cached=this.store.attachmentDigest?.(row.id);
    if(cached?.overview)return cached;
    if(!complete||!allowBuild)return null;
    const blockSize=Math.min(3200,Math.max(1800,blockTokens));
    const blocks=this.chunkText(row.text,blockSize,180);
    const sections=[];
    for(let i=0;i<blocks.length;i++){
      if(onProgress)onProgress({phase:'digesting',file:row.name,fileIndex,fileTotal,index:i+1,total:blocks.length});
      const prompt=[{role:'user',content:`请提炼以下文档片段的结构化要点（200字以内），保留：主题/章节、核心人物或实体、关键方法/事件与数据。只输出提炼内容，不要客套：\n\n[文件：${row.name} · 第 ${i+1}/${blocks.length} 段]\n${blocks[i]}`}];
      const digest=(await complete(prompt,280)).trim();
      sections.push(digest||blocks[i].slice(0,220));
    }
    let overview=sections[0]||'';
    if(sections.length>1){
      if(onProgress)onProgress({phase:'digesting',file:row.name,fileIndex,fileTotal,index:blocks.length,total:blocks.length,reducing:true});
      const reducePrompt=[{role:'user',content:`以下是文件《${row.name}》各分段要点。请合并为 450 字以内的全文宏观总纲，完整保留主线脉络、方法论与核心实体，不要遗漏分段要点：\n\n${sections.map((d,i)=>`[第 ${i+1}/${sections.length} 段]\n${d}`).join('\n\n')}`}];
      overview=(await complete(reducePrompt,550)).trim()||sections.join('\n');
    }
    this.store.saveAttachmentDigest?.(row.id,overview,sections);
    return {attachment_id:row.id,overview,sections};
  }
  searchChunks(row,query,maxResults=5){
    const chunks=this.chunkText(row.text,1200,120);
    const terms=String(query||"").toLowerCase().split(/\s+/).filter(Boolean);
    const hits=[];
    for(let i=0;i<chunks.length;i++){
      const lower=chunks[i].toLowerCase();
      let score=0;
      for(const t of terms){
        let pos=0,c=0;
        while((pos=lower.indexOf(t,pos))>=0&&c<5){c++;pos+=t.length;}
        score+=c;
      }
      if(score>0)hits.push({chunk:i+1,total:chunks.length,score,snippet:chunks[i].slice(0,180).replace(/\s+/g," ")});
    }
    hits.sort((a,b)=>b.score-a.score||a.chunk-b.chunk);
    return {id:row.id,name:row.name,totalChunks:chunks.length,matches:hits.slice(0,Math.max(1,Math.min(10,Number(maxResults)||5)))};
  }
  readChunks(row,startChunk=1,endChunk){
    const chunks=this.chunkText(row.text,1200,120);
    const total=chunks.length;
    const s=Math.max(1,Math.min(total,Number(startChunk)||1));
    const e=Math.max(s,Math.min(total,Number(endChunk)||s,s+3));
    const items=[];
    for(let i=s;i<=e;i++)items.push(`[片段 ${i}/${total}]\n${chunks[i-1]}`);
    return {id:row.id,name:row.name,startChunk:s,endChunk:e,totalChunks:total,text:items.join("\n\n---\n\n")};
  }
  async smartContent(text,metadata,{images=true,maxTextTokens=0,countTextTokens,query='',complete,blockTokens=5000,onProgress,agentReader=false,root='',useRag=true}={}){
    const items=metadata||[];
    if(!items.length||!maxTextTokens||!countTextTokens)return this.content(text,items,{images});
    const full=await this.content(text,items,{images});
    const fullText=typeof full==='string'?full:full.filter(x=>x.type==='text').map(x=>x.text).join('\n');
    if(await countTextTokens(fullText)<=maxTextTokens)return full;
    const {extractKeywords}=require('./context-manager.cjs');
    const keywords=extractKeywords(query||text||'');
    const rows=items.map(a=>{const row=this.store.db.prepare('SELECT * FROM attachment WHERE id=?').get(typeof a==='string'?a:a.id);if(!row)throw Error('附件已不存在');return row;});
    const textTotal=rows.filter(r=>!r.mime.startsWith('image/')).length;
    let body=text||'',pictures=[],textFiles=[],fileIdx=0;
    for(const row of rows){
      if(row.mime.startsWith('image/')){
        body+='\n[图片附件：'+row.name+']';
        if(images){
          const bytes=require('sharp')(row.file).resize({width:2048,height:2048,fit:'inside',withoutEnlargement:true}).png().toBuffer();
          pictures.push(bytes.then(b=>({type:'image_url',image_url:{url:'data:image/png;base64,'+b.toString('base64')}})));
        }
      }else{
        fileIdx++;
        if(onProgress)onProgress({phase:'reading',file:row.name,fileIndex:fileIdx,fileTotal:textTotal});
        if(useRag&&root){
          const rag=require('./rag-engine.cjs');
          const chunks=this.chunkText(row.text,1200,120);
          const qStr=String(query||text||'').trim();
          const {mode,ranked}=await rag.rankChunks(root,qStr||chunks[0]?.slice(0,120)||row.name,chunks,{topK:Math.min(10,chunks.length)});
          const scoreMap=new Map(ranked.map(r=>[r.idx,r.score]));
          const scored=chunks.map((chunk,idx)=>({file:row.name,idx,total:chunks.length,text:chunk,score:(scoreMap.get(idx)||0)+(idx===0?0.05:0)}));
          const outline=this.buildDocumentOutline(chunks);
          textFiles.push({id:row.id,name:row.name,filePath:row.file||'',chars:row.text.length,digest:null,ragMode:mode,outline,chunks:scored});
          continue;
        }
        if(agentReader){
          const chunks=this.chunkText(row.text,1200,120);
          const hits=keywords.length?this.searchChunks(row,keywords.join(" "),3).matches:[];
          const outline=this.buildDocumentOutline(chunks);
          textFiles.push({id:row.id,name:row.name,filePath:row.file||'',chars:row.text.length,agentMode:true,chunksCount:chunks.length,outline,preview:chunks[0]?chunks[0].slice(0,220).replace(/\s+/g," "):"",hits});
          continue;
        }
        const digest=await this.ensureDigest(row,{complete,blockTokens,onProgress,allowBuild:this.isMacroQuery(query||text),fileIndex:fileIdx,fileTotal:textTotal});
        const chunks=this.chunkText(row.text);
        const scored=chunks.map((chunk,idx)=>{
          const lower=chunk.toLowerCase();
          let score=idx===0?2:0;
          for(const kw of keywords){
            if(!kw)continue;
            let pos=0,hits=0;
            while((pos=lower.indexOf(kw,pos))>=0&&hits<5){hits++;pos+=kw.length;}
            score+=hits*(kw.length>=3?3:2);
          }
          return {file:row.name,idx,total:chunks.length,text:chunk,score};
        });
        textFiles.push({name:row.name,chars:row.text.length,digest,chunks:scored});
      }
    }
    if(textFiles.length&&textFiles.every(f=>f.agentMode)){
      const manifest=textFiles.map(f=>{
        const hitText=f.hits.length?` · 关键词命中片段：${f.hits.map(h=>`第${h.chunk}段`).join("、")}`:"";
        const secLine=f.outline?.secStr?`\n  章节地图：${f.outline.secStr}`:'';
        const eqLine=f.outline?.eqStr?`\n  全文公式索引：\n  ${f.outline.eqStr}`:'';
        return `- 《${f.name}》(attachment_id="${f.id}"${f.filePath?` · 本地路径="${f.filePath}"`:""} · 共 ${f.chars.toLocaleString()} 字 · 分 ${f.chunksCount} 段${hitText})${secLine}${eqLine}\n  开头预览：${f.preview}`;
      }).join("\n");
      body+=`\n\n[附件按需翻阅模式：超出单轮窗口，可用 search_attachment / read_attachment_chunks 读取原文]\n${manifest}`;
    }else if(textFiles.length){
      const baseTokens=await countTextTokens(body);
      let budget=Math.max(256,maxTextTokens-baseTokens-160);
      const macroBudget=Math.floor(budget*0.45);
      let macroUsed=0;
      const macroBlocks=[];
      for(const f of textFiles){
        if(!f.digest?.overview)continue;
        let block=`<attachment name=${JSON.stringify(f.name)} mode="macro-digest">\n[全文宏观总纲]\n${f.digest.overview}`;
        if(f.digest.sections?.length>1&&textFiles.length<=2){
          const secText=f.digest.sections.map((d,i)=>`- 第${i+1}段：${d}`).join('\n');
          if(macroUsed+await countTextTokens(block+'\n\n[分段骨架]\n'+secText+'\n</attachment>')<=macroBudget)block+='\n\n[分段骨架]\n'+secText;
        }
        block+='\n</attachment>';
        const cost=await countTextTokens(block)+12;
        if(macroUsed+cost<=macroBudget||!macroBlocks.length){macroBlocks.push(block);macroUsed+=cost;}
      }
      budget=Math.max(128,budget-macroUsed);
      const selected=new Map();
      const perFileBest=textFiles.map(f=>[...f.chunks].sort((a,b)=>b.score-a.score||a.idx-b.idx));
      const allRanked=[];
      for(const list of perFileBest){
        if(list.length)allRanked.push({priority:1,item:list[0]});
        for(let i=1;i<list.length;i++)allRanked.push({priority:0,item:list[i]});
      }
      allRanked.sort((a,b)=>b.priority-a.priority||b.item.score-a.item.score||a.item.idx-b.item.idx);
      for(const {item} of allRanked){
        const block=`[片段 ${item.idx+1}/${item.total}]\n${item.text}`;
        const cost=await countTextTokens(block)+12;
        if(cost<=budget){
          if(!selected.has(item.file))selected.set(item.file,[]);
          selected.get(item.file).push(item);
          budget-=cost;
        }
        if(budget<80)break;
      }
      const manifest=textFiles.map(f=>{
        const secLine=f.outline?.secStr?`\n  章节地图：${f.outline.secStr}`:'';
        const eqLine=f.outline?.eqStr?`\n  全文公式索引：\n  ${f.outline.eqStr}`:'';
        return `- ${f.name}${f.id?` (attachment_id="${f.id}")`:''}${f.filePath?` [本地路径: ${f.filePath}]`:''}（约 ${f.chars.toLocaleString()} 字${f.ragMode?` · 统一RAG(${f.ragMode})`:f.digest?' · 已含全文宏观骨架':''} · 已抽原文 ${(selected.get(f.name)||[]).length}/${f.chunks.length} 段）${secLine}${eqLine}`;
      }).join('\n');
      body+=`\n\n[长附件 RAG 检索模式：已提取高相关切片，需查其他细节可调 search_attachment / read_attachment_chunks] \n${manifest}`;
      if(macroBlocks.length)body+='\n\n'+macroBlocks.join('\n\n');
      for(const f of textFiles){
        const picked=(selected.get(f.name)||[]).sort((a,b)=>a.idx-b.idx);
        if(!picked.length)continue;
        body+=`\n\n<attachment name=${JSON.stringify(f.name)} mode="retrieved">\n`+picked.map(p=>`[片段 ${p.idx+1}/${p.total}]\n${p.text}`).join('\n\n---\n\n')+'\n</attachment>';
      }
    }
    const imgs=await Promise.all(pictures);
    return imgs.length?[{type:'text',text:body},...imgs]:body;
  }
}
module.exports={Attachments};
