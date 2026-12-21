const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const locks=require('./vector-locks.cjs');
const {corpusPlan,storeBatch,Forge}=require('./vector-workshop.cjs');
const {calibrate,encoded}=require('./vector-calibration.cjs');
const code='\n\n```python\nprint("Hi")\n```\n\n';
const text='操作如下。'+code+'还有 `x`。';
test('partial rewrite restores code and handles dropped, repeated or reordered markers',()=>{
  const spans=locks.detect(text),t=locks.template(text,spans);
  assert.deepEqual(spans.map(([i,j])=>text.slice(i,j)),[code,'`x`']);
  const [a,b]=t.masked.match(/\[\[KEEP[^\]]+\]\]/g);
  for(const reply of [a,b+a,a+b+b,t.masked])assert.throws(()=>t.restore(reply),{stageCode:14});
  const result=t.restore('改好了！'+a+'请看 '+b+'。');
  assert.equal(result.content,'改好了！'+code+'请看 `x`。');
  assert.doesNotThrow(()=>locks.pair([result.content,text],result.locks));
  assert.throws(()=>locks.pair([result.content.replace('Hi','hi'),text],result.locks));
  assert.equal(locks.outside('{"a":4}',locks.detect('{"a":4}')).trim(),'');
  assert.throws(()=>locks.validate('😀',[[0,1]]));
});
test('manual selection protects rewriting without storing offsets',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sections-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const rt={root},dir=path.join(root,'data');fs.mkdirSync(dir);
  const samples=[{question:'Q1',answer:'原始说明ABC结束'},{question:'Q2',answer:'{"foo":true}'},{question:'Q3',answer:'第三条'}];
  fs.writeFileSync(path.join(dir,'answers.json'),JSON.stringify({samples}));
  const [a,,c]=new Forge(rt).originalSections();
  const keepRanges={[a.key]:[[4,7]],[c.key]:[[0,3]]};
  const req={model:'demo',collect:true,direction:'热情',count:3,keepRanges};
  const plan=corpusPlan(rt,req);
  assert.deepEqual(plan.prompts,['Q1']);
  assert.throws(()=>corpusPlan(rt,{...req,keepRanges:{expired:[]}}));
  const io={server:async(_,fn)=>fn(),progress:()=>{}};
  let calls=0;
  io.post=async(route,body)=>{
    const original=body.messages[2].content;
    assert.ok(!original.includes('ABC'));
    return {choices:[{finish_reason:'stop',message:{content:++calls===1?'遗漏标记':original.replace('原始说明','新说明！')}}]};
  };
  plan.modes=[false];
  const pairs=await calibrate(plan,'demo',io);
  assert.equal(calls,2);assert.deepEqual(pairs[0].answers,['新说明！ABC结束',a.text]);
  storeBatch(rt,'Demo','demo',plan,pairs);
  assert.ok(!fs.readFileSync(path.join(dir,'vector-corpora','Demo.json'),'utf8').includes('\"locks\"'));
  const cfg=corpusPlan(rt,{batch:'Demo',captureMode:'direct'});
  io.post=async(route,b)=>route==='/apply-template'?{prompt:'Q1:'+b.messages[1].content}:{tokens:[...b.content].map(x=>x.charCodeAt(0))};
  let lines;
  io.extract=async rows=>{lines=rows;};
  await calibrate(cfg,'demo',io);
  assert.equal(lines.length,2);
  for(const [i,row] of lines.entries()){
    const [start,...ids]=row.split(' ').map(Number);
    assert.equal(String.fromCharCode(...ids.slice(start).map(v=>v<0?-1-v:v)),pairs[0].answers[i]);
    assert.equal(String.fromCharCode(...ids.filter(x=>x<0).map(x=>-1-x)),'');
  }
});
test('tokens crossing locked boundaries are not pooled',async()=>{
  const post=async(route,b)=>route==='/apply-template'?{prompt:'Q:abcde'}:{tokens:({'Q:':[8],'Q:a':[8,7],'Q:abcde':[8,1,2,3],'de':[9,3]})[b.content]};
  assert.equal(await encoded(post,'demo',false,'Q',{content:'abcde'},[[1,3]]),'1 8 -2 -3 3');
});

test('editing only one selection cannot add a preamble or closing sentence',()=>{
  const task=locks.template('ABC old DEF',[[0,4],[7,11]]);
  const out=task.restore('before '+task.masked.replace('old','new')+' after');
  assert.equal(out.content,'ABC new DEF');
  assert.deepEqual(out.locks,[[[0,4],[7,11]],[[0,4],[7,11]]]);
});
test('match current code and math once each after edits',()=>{
  const answers=['longer `a` $b$ `a`','x $b$ `a`'];
  assert.deepEqual(locks.shared(answers),[[[7,10],[11,14]],[[2,5],[6,9]]]);
  assert.equal(locks.shared(['`a`','`b`']),undefined);
});
