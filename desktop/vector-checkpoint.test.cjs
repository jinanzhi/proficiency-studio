const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const cp=require('./vector-checkpoint.cjs');
const {calibrate}=require('./vector-calibration.cjs');
const {Runtime}=require('./runtime.cjs');
function fixture(t,collect=true){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-resume-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const model='demo.gguf',rt=new Runtime(root);
  fs.mkdirSync(path.join(root,'models'));
  fs.writeFileSync(path.join(root,'models',model),'model');
  const prompts=['Q1','Q2','Q3','Q4'];
  const plan={collect,prompts,styles:['PLUS','MINUS'],modes:[false],second:!collect};
  if(!collect)plan.samples=prompts.map((question,i)=>({first:i%2,question,answers:['A','B']}));
  const run=cp.create(rt,model,'Test',plan);
  function restart(){
    const fresh=cp.open(new Runtime(root),run.id);
    const cwd=fs.mkdtempSync(path.join(root,'work-'));
    const calls=[],outputs=[],signs=[];
    const io={progress(){},async server(sign,fn){signs.push(sign);await fn();},
      async post(route,body){
        if(route==='/v1/chat/completions'){
          const q=body.messages[0].content;calls.push(body.messages[1].content);
          return {choices:[{finish_reason:'stop',message:{content:q.includes('PLUS')?'A':'B'}}]};
        }
        if(route==='/apply-template')return {prompt:body.messages.map(m=>m.content).join(':')};
        if(route==='/tokenize')return {tokens:Array.from(body.content,c=>c.charCodeAt(0))};
        throw Error('Unexpected route');
      },
      async extract(rows,kind,progress){
        outputs.push({rows:rows.slice(),kind});
        fs.writeFileSync(path.join(cwd,kind+'.gguf'),'test');
        progress(rows.length/2);
      }};
    cp.attach(fresh,io,cwd);
    return {io,calls,signs,outputs,start:()=>calibrate(fresh.plan,model,io)};
  }
  return {rt,root,model,run,restart};
}
test('restart after one committed pair and one partial draft skips only the committed pair',async t=>{
  const {rt,run,restart}=fixture(t);
  const first=restart(),post=first.io.post;
  first.io.post=(route,body)=>{
    if(first.calls.length===3)throw Error('interrupted');
    return post(route,body);
  };
  await assert.rejects(first.start(),/interrupted/);
  assert.equal(cp.pending(rt)[0].done,1);
  fs.writeFileSync(path.join(run.dir,'q-1.json.part'),'{');
  cp.cleanup(rt);
  const next=restart(),pairs=await next.start();
  assert.equal(next.calls.length,6);
  assert.ok(next.calls.every(q=>!q.includes('Q1')));
  assert.deepEqual(pairs.map(p=>p.answers),Array(4).fill(['A','B']));
  assert.deepEqual(pairs.map(p=>p.first),[0,1,0,1]);
  const final=restart();assert.deepEqual(await final.start(),pairs);
  assert.deepEqual(final.signs,[]);
  cp.discard(rt,run.id);
  assert.deepEqual(cp.pending(rt),[]);
});
test('restart during refinement keeps completed initial extraction and does not regenerate signed responses',async t=>{
  const {rt,restart}=fixture(t,false);
  const first=restart(),commit=first.io.commit;
  first.io.commit=(k,v)=>{commit(k,v);if(k==='s1-0')throw Error('interrupted');};
  await assert.rejects(first.start(),/interrupted/);
  assert.equal(cp.pending(rt)[0].replay,5);
  const next=restart();await next.start();
  assert.deepEqual(next.signs,[-1]);
  assert.equal(next.calls.length,3);
  assert.deepEqual(next.outputs.map(o=>o.kind),['final']);
  const rows=next.outputs[0].rows;
  assert.equal(rows.length,16);
  rows.forEach((r,i)=>assert.equal(r.split(' ').at(-1),i%2?'66':'65'));
  const extractionOnly=restart();await extractionOnly.start();
  assert.deepEqual(extractionOnly.signs,[]);
  assert.deepEqual(extractionOnly.outputs,next.outputs);
});
test('model changes block replay and identifiers cannot escape the checkpoint folder',t=>{
  const {rt,root,model,run}=fixture(t);
  fs.appendFileSync(path.join(root,'models',model),'new');
  assert.throws(()=>cp.open(rt,run.id),/changed/);
  assert.throws(()=>cp.discard(rt,'../models'));
  assert.equal(cp.pending(rt).length,1);
});
test('cleanup keeps published vectors, unknown files and valid checkpoints',t=>{
  const {rt,run}=fixture(t);
  const parent=path.join(rt.controlVectorsDir,'workshop','Model');
  for(const name of ['.job-abc123','.job-def456','.job-ghi789','.job-user']){
    fs.mkdirSync(path.join(parent,name),{recursive:true});
  }
  fs.writeFileSync(path.join(parent,'.job-def456','initial.gguf'),'test');
  fs.writeFileSync(path.join(parent,'.job-ghi789','my-notes.txt'),'test');
  fs.writeFileSync(path.join(parent,'final.gguf'),'test');
  cp.cleanup(rt);
  assert.deepEqual(fs.readdirSync(parent).sort(),['.job-ghi789','.job-user','final.gguf']);
  assert.equal(cp.open(rt,run.id).id,run.id);
});
