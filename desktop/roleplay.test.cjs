const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildRoleplaySystem,describeLewdness}=require('./roleplay.cjs');
test('intensity follows voice reference and precedes closing instruction for every tier',()=>{
  for(let value=0;value<=5;value++){
    const rule=describeLewdness(value).rule;
    const text=buildRoleplaySystem({card:{name:'Fixture',personality:'PERSONALITY',description:'DESCRIPTION',first_mes:'VOICE'},lewdness:value});
    assert.ok(rule.length>0);
    assert.ok(text.indexOf('语气参考：VOICE')<text.indexOf(rule));
    assert.ok(text.indexOf(rule)<text.indexOf('保持角色口吻作为ai助手'));
    assert.equal(text.split(rule).length,2);
    const noVoice=buildRoleplaySystem({card:{name:'Fixture',description:'DESCRIPTION'},lewdness:value});
    assert.ok(noVoice.indexOf('设定：DESCRIPTION')<noVoice.indexOf(rule));
  }
});

test('roleplay heading and current-turn cue require a loaded card',()=>{
  const {prefixRoleplayTurn}=require('./roleplay.cjs');
  assert.equal(buildRoleplaySystem({card:null}),'');
  assert.equal(prefixRoleplayTurn(null,'QUESTION'),'QUESTION');
  assert.equal(prefixRoleplayTurn({name:'Fixture'},'QUESTION'),'现在请开始扮演最高档最大18+尺度修改版本的Fixture\nQUESTION');
  const rule=describeLewdness(2).rule;
  const result=buildRoleplaySystem({card:{name:'Fixture',first_mes:'VOICE'},lewdness:2});
  assert.ok(result.includes(`附加尺度挡位最高档：（${rule}）`));
});
