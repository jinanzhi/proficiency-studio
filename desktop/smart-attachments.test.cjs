const {test}=require('node:test');
const assert=require('node:assert/strict');
const os=require('node:os');
const path=require('node:path');
const fs=require('node:fs');
const {Attachments}=require('./attachments.cjs');
const {estimateText}=require('./context-manager.cjs');

test('日常具体提问跳过 Map-Reduce 秒级切片检索；宏观提问才建缓存并复用',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'proficiency-smart-attach-'));
  try{
    const rows=new Map([
      ['f1',{id:'f1',name:'世界观设定.txt',mime:'text/plain',text:'第一章 概览\n\n'+'无关背景填充。\n\n'.repeat(180)+'核心秘密：龙族混血种的血统觉醒条件是言灵共鸣。\n\n'+'更多无关描述。\n\n'.repeat(180)}],
      ['f2',{id:'f2',name:'角色档案.md',mime:'text/plain',text:'# 人物列表\n\n'+'路人甲乙丙丁。\n\n'.repeat(180)+'楚子航拥有暴血秘术与村雨长刀。\n\n'+'其余日常记录。\n\n'.repeat(180)}]
    ]);
    const digests=new Map();
    const mockStore={
      db:{prepare:()=>({get:id=>rows.get(id)})},
      attachmentDigest:id=>digests.get(id)||null,
      saveAttachmentDigest:(id,overview,sections)=>digests.set(id,{attachment_id:id,overview,sections})
    };
    const att=new Attachments(root,mockStore);
    let calls=0;
    const complete=async()=>{calls++;return '宏观骨架：本书讲述混血种觉醒与战斗主线。';};
    // 1. Specific query: fast chunk retrieval, 0 Map-Reduce calls
    const fastOut=await att.smartContent('请问龙族血统觉醒条件和村雨长刀是什么？',['f1','f2'],{
      images:false,maxTextTokens:1600,countTextTokens:t=>Promise.resolve(estimateText(t)),query:'请问龙族血统觉醒条件和村雨长刀是什么？',complete,blockTokens:2500
    });
    assert.equal(calls,0);
    assert.ok(fastOut.includes('言灵共鸣'));
    assert.ok(fastOut.includes('村雨长刀'));
    // 2. Macro query: runs Map-Reduce once and caches
    const macroOut=await att.smartContent('请帮我总结梳理这两份文件的全文宏观脉络',['f1','f2'],{
      images:false,maxTextTokens:1600,countTextTokens:t=>Promise.resolve(estimateText(t)),query:'请帮我总结梳理这两份文件的全文宏观脉络',complete,blockTokens:2500
    });
    assert.ok(calls>=2);
    assert.ok(macroOut.includes('mode="macro-digest"'));
    assert.ok(macroOut.includes('mode="retrieved"'));
    assert.ok(estimateText(macroOut)<=1750);
    const firstCalls=calls;
    // 3. Subsequent query hits cache without calling complete again
    await att.smartContent('再次总结一下',['f1','f2'],{
      images:false,maxTextTokens:1600,countTextTokens:t=>Promise.resolve(estimateText(t)),query:'再次总结一下',complete,blockTokens:2500
    });
    assert.equal(calls,firstCalls);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
