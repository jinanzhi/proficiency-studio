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
