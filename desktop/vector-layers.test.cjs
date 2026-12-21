'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {priority}=require('./vector-sampler.cjs');
const {createHash}=require('node:crypto');
const coverage=require('./vector-coverage.json');
test('full bank and extensions choose the largest new coverage first',()=>{
  const lines=require('node:fs').readFileSync(require('node:path').join(__dirname,'prompts.txt'),'utf8').trim().split(/\r?\n/);
  const ids=q=>createHash('sha256').update(q).digest('hex');
  assert.equal(lines.length,80);
  assert.deepEqual(new Set(lines.map(ids)),new Set(Object.keys(coverage.rows)));
  const bits=new Map(lines.map(q=>[q,Buffer.from(coverage.rows[ids(q)].mask,'base64')]));
  const seen=Buffer.alloc(coverage.layers*coverage.experts/8);
  function score(q){
    let n=0;
    bits.get(q).forEach((v,i)=>{for(let x=v&~seen[i];x;x&=x-1)n++;});
    return n;
  }
  const first=priority(lines).slice(0,5);
  const rest=lines.filter(q=>!first.includes(q));
  const choices=first.concat(priority(rest,first).slice(0,5));
  for(const q of choices){
    assert.equal(score(q),Math.max(...lines.map(score)));
    bits.get(q).forEach((v,i)=>seen[i]|=v);
  }
  // An edited answer has no measured signature and must not inherit priority.
  const changed=[first[1],first[0]];
  assert.deepEqual(priority(changed,[],new Map(changed.map(q=>[q,'edited']))),changed);
});
