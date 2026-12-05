import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {collectFixtureEvidence} from './browser-diagnostics.mjs';
const origin='http://127.0.0.1:43210';
function page(url,frames=[url],snapshot=async()=> 'x'.repeat(40000)){
  return {url:()=>url,frames:()=>frames.map(x=>({url:()=>x})),locator:()=>({ariaSnapshot:snapshot})};
}
test('only exact loopback fixture pages; bounded bytes and page count',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'pm-evidence-'));
  try{
    const pages=[page('https://chatgpt.com/'),page(origin+'/x',[origin+'/x','https://example.com/']),page('http://127.0.0.1:43211/'),...Array.from({length:10},()=>page(origin+'/x'))];
    const report=await collectFixtureEvidence({pages:()=>pages},{origin,directory});
    assert.equal(report.length,8);
    assert.equal((await readFile(join(directory,'page-0.txt'))).length,32768);
    assert.equal((await readdir(directory)).length,9);
  }finally{await rm(directory,{recursive:true,force:true});}
});
test('capture errors do not leak exception text; reject non-loopback configuration',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'pm-evidence-'));
  try{
    const context={pages:()=>[page(origin+'/x',undefined,async()=>{throw Error('secret');})]};
    assert.deepEqual(await collectFixtureEvidence(context,{origin,directory}),[{page:0,snapshot:false}]);
    assert.ok(!(await readFile(join(directory,'index.json'),'utf8')).includes('secret'));
    await assert.rejects(collectFixtureEvidence(context,{origin:'https://chatgpt.com',directory}));
  }finally{await rm(directory,{recursive:true,force:true});}
});
