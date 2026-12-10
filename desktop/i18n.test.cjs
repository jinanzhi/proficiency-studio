const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const i18n=require('./workspace-i18n.js');
const {validatePreferences}=require('./generation-options.cjs');

test('workspace-i18n switches cleanly between zh-CN and en and translates dynamic messages',()=>{
  assert.equal(i18n.setLang('zh-CN'),'zh-CN');
  assert.equal(i18n.isEn(),false);
  assert.equal(i18n.t('熟练度系统'),'熟练度系统');
  assert.equal(i18n.tr('中文','English'),'中文');

  assert.equal(i18n.setLang('en-US'),'en');
  assert.equal(i18n.isEn(),true);
  assert.equal(i18n.t('熟练度系统'),'Proficiency Studio');
  assert.equal(i18n.t('新对话'),'New Chat');
  assert.equal(i18n.tr('中文','English'),'English');
  assert.equal(i18n.translateDynamic('已清空 3 个会话、5 个附件'),'Cleared 3 chats and 5 attachments');
  assert.equal(i18n.translateDynamic('参数超出范围：temperature'),'Parameter out of range: temperature');
  assert.equal(i18n.translateDynamic('联网查资料'),'Web Search & Fetch');
  i18n.setLang('zh-CN');
});

test('validatePreferences accepts zh-CN and en and rejects unsupported languages',()=>{
  assert.doesNotThrow(()=>validatePreferences({language:'zh-CN'}));
  assert.doesNotThrow(()=>validatePreferences({language:'en'}));
  assert.throws(()=>validatePreferences({language:'fr'}),/无效的界面语言/);
});

test('all t() keys and workspace.html data-i18n attributes resolve to English without CJK leaks',()=>{
  i18n.setLang('en');
  const root=__dirname;
  const files=['workspace.html','workspace-composer.js','workspace-sidebar.js','workspace-controls.js','markdown-renderer.js','workspace.js'];
  const leaks=[];
  for(const f of files){
    const s=fs.readFileSync(path.join(root,f),'utf8');
    for(const m of s.matchAll(/\bt\(\s*(['"])((?:\\.|(?!\1).)+)\1/g)){
      const key=m[2].replace(/\\'/g,"'").replace(/\\"/g,'"').replace(/\\\\/g,'\\');
      const out=i18n.t(key);
      if(/[\u4e00-\u9fff]/.test(out))leaks.push(`${f}: t(${JSON.stringify(key)}) -> ${out}`);
    }
    if(f.endsWith('.html')){
      for(const m of s.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)){
        const out=i18n.t(m[1]);
        if(/[\u4e00-\u9fff]/.test(out))leaks.push(`${f}: attr(${JSON.stringify(m[1])}) -> ${out}`);
      }
    }
  }
  i18n.setLang('zh-CN');
  assert.deepEqual(leaks,[]);
});
