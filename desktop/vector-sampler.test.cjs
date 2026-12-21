const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {sample,describe}=require('./vector-sampler.cjs');
const {corpusPlan}=require('./vector-workshop.cjs');
const {Runtime}=require('./runtime.cjs');
const checkpoints=require('./vector-checkpoint.cjs');
const lines=fs.readFileSync(path.join(__dirname,'prompts.txt'),'utf8').trim().split(/\r?\n/);

test('presets keep their topic quotas, avoid repeated scenes and vary across draws',()=>{
  let seed=12345;
  const random=n=>Math.floor(((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32)*n);
  const topics=['日常','人际','扮演','创作','知识','决策'];
  for(const [count,expected] of [[8,[1,2,2,1,1,1]],[40,[6,8,10,6,6,2]]]){
    const seen=new Set(),languages=new Set();
    for(let i=0;i<100;i++){
      const batch=sample(lines,count,random).map(describe);
      assert.equal(new Set(batch.map(x=>x.scene)).size,count);
      const counts=topics.map(t=>batch.filter(x=>x.topic===t).length);
      assert.ok(counts.every((n,j)=>n>=expected[j]&&n<=expected[j]+1));
      assert.ok(batch.filter(x=>x.language!=='zh').length>=Math.round(count/10));
      for(const x of batch){seen.add(x.text);languages.add(x.language);}
    }
    assert.ok(seen.size>count);
    assert.equal(languages.size,3);
  }
  const all=sample(lines,lines.length,()=>0);
  assert.notDeepEqual(all,lines);
  assert.deepEqual(new Set(all),new Set(lines));
});

test('editing or reordering presets does not require fixed line numbers',()=>{
  const edited=['新增问题一','新题二','新题三','新题四'];
  assert.equal(sample(edited,3).length,3);
  const reversed=sample([...lines].reverse(),80);
  assert.equal(new Set(reversed.map(x=>describe(x).scene)).size,80);
  assert.throws(()=>sample(lines,lines.length+1));
});

test('resume keeps the exact preset draw and custom TXT bypasses sampling',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'preset-draw-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const rt=new Runtime(root),model='demo.gguf';
  fs.mkdirSync(path.join(root,'models'));
  fs.writeFileSync(path.join(root,'models',model),'model');
  const req={collect:true,count:8,positiveStyle:'A',negativeStyle:'B'};
  const plan=corpusPlan(rt,req);
  const run=checkpoints.create(rt,model,'demo',plan);
  assert.deepEqual(checkpoints.open(new Runtime(root),run.id).plan.prompts,plan.prompts);
  const questions=path.join(root,'custom.txt');
  fs.writeFileSync(questions,'Q2\nQ1\nQ3');
  assert.deepEqual(corpusPlan(rt,{...req,questions}).prompts,['Q2','Q1','Q3']);
});
