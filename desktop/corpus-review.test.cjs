const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {assess}=require('./corpus-review.cjs');
const {Forge,corpusPlan,storeBatch}=require('./vector-workshop.cjs');
const {generationOptions,validatePreferences}=require('./generation-options.cjs');
function pairs(){
  return Array.from({length:20},(_,i)=>({question:'Q'+i,first:1,answers:[(i<5?'谢谢':'好呀')+'我的回答'+i,(i<5?'好呀':'谢谢')+'我的回答'+i]}));
}
test('XTC respects local preferences, zero threshold, presets and Top P',()=>{
  const p=generationOptions({},'local');
  assert.equal(p.xtc_threshold,.1);assert.equal(p.xtc_probability,0);
  const opts={xtcThreshold:0,xtcProbability:.8,topP:.65};
  const local=generationOptions(opts,'local');
  assert.equal(local.xtc_threshold,0);assert.equal(local.xtc_probability,.8);assert.equal(local.top_p,.65);
  assert.equal(generationOptions(opts,'cloud').xtc_probability,undefined);
  assert.throws(()=>validatePreferences({xtcThreshold:.51}));
  assert.throws(()=>validatePreferences({generationPresets:[{name:'A',id:'A',xtcProbability:2}]}));
});
test('paired frequency offsets losses, merges overlaps and honors exemptions',()=>{
  const rows=pairs(),report=assess(rows,{limit:3});
  assert.deepEqual(report.terms,[{word:'好呀',net:10,up:15,down:5,remaining:7}]);
  assert.equal(report.removed.length,3);
  assert.equal(assess(rows,{ignore:['好呀']}).removed.length,0);
  assert.equal(assess(rows.slice(0,2)).removed.length,0);
});
test('aggregate length removes worst contributor only and can be disabled',()=>{
  for(const reverse of [true,false]){
    const rows=pairs().slice(0,8).map(r=>({...r,answers:[r.question+'!',r.question+'?']}));
    rows[5].answers=['x'.repeat(60),'x'];
    if(reverse)rows[5].answers.reverse();
    assert.deepEqual(assess(rows,{limit:4}).removed.map(r=>r.i),[5]);
    assert.equal(assess(rows,{length:false}).removed.length,0);
  }
});
test('mixed and optimized copies preserve partial source, reject stale review, allow reworking full set',async t=>{
  const rt={root:fs.mkdtempSync(path.join(os.tmpdir(),'corpus-mix-'))};
  t.after(()=>fs.rmSync(rt.root,{recursive:true,force:true}));
  const forge=new Forge(rt),dir=forge.corpusFolder(),model='demo.gguf';
  const src=path.join(dir,'source.json');
  const raw=JSON.stringify({model,partialRun:'old',styles:['cold'],samples:pairs()});
  fs.writeFileSync(src,raw);
  fs.writeFileSync(path.join(rt.root,'data','answers.json'),JSON.stringify({samples:[{question:'Q1',answer:'duplicate'},{question:'fresh',answer:'original'}]}));
  const request={model,collect:true,mixFrom:'source',direction:'paragraphs',target:21};
  const plan=corpusPlan(rt,request);
  assert.deepEqual(plan.prompts,['fresh']);assert.deepEqual(plan.styles,['paragraphs']);
  const fresh=[{question:'fresh',answers:['revised','original'],first:1}];
  assert.equal(storeBatch(rt,'mix',model,plan,fresh,'id',true),21);
  assert.equal(storeBatch(rt,'mix',model,plan,fresh,'id'),21);
  const again=corpusPlan(rt,{...request,rework:2});
  assert.equal(again.originals.length,2);
  assert.equal(storeBatch(rt,'alt',model,again,[{...fresh[0],question:again.prompts[0]}]),20);
  const preview=await forge.review({name:'source'});
  const save={name:'source',hash:preview.hash,save:true,output:'copy'};
  await forge.review(save);
  const copy=JSON.parse(fs.readFileSync(forge.batchFile('copy')));
  assert.equal(copy.samples.length,18);assert.equal(copy.partialRun,undefined);
  await assert.rejects(forge.review(save));
  await assert.rejects(forge.review({...save,hash:'stale'}));
  assert.equal(fs.readFileSync(src,'utf8'),raw);
});
test('a longer answer with the same phrase density does not create a catchphrase',()=>{
  const rows=Array.from({length:12},(_,i)=>({question:'Q'+i,answers:[('蓝天的白云'+i+'。').repeat(2),'蓝天的白云'+i+'。']}));
  const result=assess(rows,{length:false});
  assert.equal(result.terms.length,0);
  assert.equal(result.removed.length,0);
});
test('find recurring frames with different subjects, allow manual exemptions and pinning',()=>{
  const rows=['太阳','清晨','山丘','湖泊','小溪','羊群','列车','河流'].map((word,i)=>({
    question:'Q'+i,answers:[i<4?'每当我想起'+word+'便会微笑。':word+'!'+i,word+'是例子。']
  }));
  const result=assess(rows,{length:false,limit:2});
  const frame=result.terms.find(t=>t.word.includes('…'));
  assert.ok(frame);
  assert.equal(result.removed.length,2);
  assert.ok(result.removed.every(r=>r.words.includes(frame.word)));
  const exempt=assess(rows,{length:false,ignore:result.terms.map(t=>t.word)});
  assert.equal(exempt.removed.length,0);
  assert.ok(!assess(rows,{length:false,protect:[0,1]}).removed.some(r=>r.i<2));
});
test('prioritize duplicate answers, copied drafts and loops without changing the input',()=>{
  const answer='请先核对图书馆的借阅记录，然后按照书脊上的编号去对应书架寻找相关馆藏。';
  const rows=Array.from({length:10},(_,i)=>({question:'题目'+i,answers:['回答'+i,'原文'+i]}));
  rows[0].answers=[answer,'甲'];
  rows[1].answers=[answer.replace('。','！'),'乙'];
  rows[2].answers=['照搬原文','照搬原文'];
  rows[3].answers=['这段话总是在不断重复。'.repeat(4),'原稿'];
  const copy=structuredClone(rows);
  const out=assess(rows,{length:false});
  assert.deepEqual(rows,copy);
  for(const reason of ['duplicate','identical','loop'])assert(out.removed.some(r=>r.reasons.includes(reason)));
  assert.equal(out.removed.filter(r=>r.i<2).length,1);
  assert.equal(assess(rows,{limit:0}).removed.length,0);
  assert.equal(assess(rows,{protect:[1],length:false}).removed.find(r=>r.reasons.includes('duplicate')).i,0);
});
test('catch opposite length outliers even if total length is balanced',()=>{
  const rows=Array.from({length:10},(_,i)=>({question:'Q'+i,answers:['a'+i,'b'+i]}));
  rows[0].answers=['a'.repeat(90),'b'.repeat(12)];
  rows[1].answers=['b'.repeat(12),'c'.repeat(90)];
  const report=assess(rows);
  assert.equal(report.initial,1);
  assert.equal(report.removed.length,2);
  assert.equal(report.final,1);
});
test('trim dense sentences only on longer rewrites and preserve exemptions',()=>{
  const rows=['春天','雨水','绿草','花园','树木','秋天'].map((x,i)=>({
    question:'题目'+i,answers:['节奏，节奏。'+x+'到来之后，我们可以一起享受这里美好的自然风光。',x+'来了。']
  }));
  const opts={single:true,limit:0,protect:[0]};
  const r=assess(rows,opts);
  assert.ok(r.cuts.length);
  assert.ok(r.cuts.every(x=>x.i&&x.sentence==='节奏，节奏。'));
  assert.ok(r.final<r.initial);
  assert.equal(assess(rows,{...opts,ignore:r.terms.map(t=>t.word)}).cuts.length,0);
  assert.equal(assess(rows,{limit:0}).cuts.length,0);
});
test('a single character requires a large density change and a short contextual clause',()=>{
  const rows=['星星','清晨','山顶','河水','岛屿','羊群'].map((x,i)=>({
    question:'题目'+i,answers:[x+'的光，的，的，'+x+'让我想起从前的故事。',x+'很美。']
  }));
  const report=assess(rows,{single:true,limit:0});
  assert.ok(report.terms.some(t=>t.word==='的'));
  assert.equal(report.cuts.length,0);
  const equal=rows.map(r=>({...r,answers:[r.answers[0].repeat(2),r.answers[0]]}));
  assert.equal(assess(equal,{single:true,limit:0}).cuts.length,0);
});
