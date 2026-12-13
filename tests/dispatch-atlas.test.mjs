import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const html=readFileSync(new URL('../docs/dispatch-atlas.html',import.meta.url),'utf8');
const engine=html.match(/<script id="engine">\n([\s\S]*?)<\/script>/)[1];
const A=runInNewContext(engine+'\nAtlas');
const clean=x=>JSON.parse(JSON.stringify(x));
function replay(r,path){
  assert.deepEqual(clean(path[0].state),clean(A.initial()));
  for(let i=1;i<path.length;i++)assert.ok(A.next(path[i-1].state,r.policy,r.limit).some(e=>e.event===path[i].event&&JSON.stringify(e.state)===JSON.stringify(path[i].state)));
}
test('both safe policies exhaust all five bounds without safety violations',()=>{
  for(let n=1;n<=5;n++)for(const p of ['pause','idempotent']){
    const r=A.explore(p,n);assert.equal(r.violations.duplicate,null);assert.equal(r.violations.falseSuccess,null);assert.ok(r.states>0&&r.counts.paused>0&&r.counts.done>0);
  }
});
test('blind retry is safe at one attempt but yields shortest duplicate witness at seven transitions for 2–5',()=>{
  assert.equal(A.explore('retry',1).violations.duplicate,null);
  for(let n=2;n<=5;n++){const r=A.explore('retry',n),p=r.violations.duplicate;assert.equal(p.length,8);replay(r,p);assert.equal(p.at(-1).state.effects,2);assert.equal(r.violations.falseSuccess,null);}
});
test('optimistic recovery is a real negative control',()=>{
  const r=A.explore('optimistic',3),p=r.violations.falseSuccess;assert.equal(p.length,4);replay(r,p);assert.equal(p.at(-1).state.phase,'done');assert.equal(p.at(-1).state.effects,0);
});
test('ambiguity witnesses have identical client state but different server effects',()=>{
  for(const p of A.policies){const r=A.explore(p,3);const [a,b]=r.ambiguity;replay(r,a);replay(r,b);const {effects:x,...s}=clean(a.at(-1).state),{effects:y,...t}=clean(b.at(-1).state);assert.deepEqual(s,t);assert.equal(x,0);assert.equal(y,1);assert.equal(s.pending,0);assert.equal(s.ack,0);}
});
test('reject out of domain inputs and reproduce exact graph sizes',()=>{
  for(const n of [0,6,1.5,NaN])assert.throws(()=>A.explore('retry',n));assert.throws(()=>A.explore('unknown',3));
  for(const [p,states,edges] of [['retry',3784,19010],['pause',19,30],['idempotent',1798,9826],['optimistic',18,30]]){const r=A.explore(p,5);assert.equal(r.states,states);assert.equal(r.edges,edges);}
});
