import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createReceiptLedger} from './browser-receipts.mjs';

test('loopback receipts survive fresh clients; only exact POSTs count',async()=>{
  const ledger=createReceiptLedger();
  const server=createServer((req,res)=>{
    if(!ledger.handle(req,res))res.writeHead(404).end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    const receipt=origin+'/__pm_test/receipt';
    assert.equal((await fetch(receipt)).status,405);
    assert.equal((await fetch(receipt+'?other=1',{method:'POST'})).status,404);
    assert.equal(ledger.count(),0);
    for(let i=1;i<=2;i++){
      assert.equal((await fetch(receipt,{method:'POST',headers:{connection:'close'}})).status,204);
      assert.equal(ledger.count(),i);
    }
    assert.equal(createReceiptLedger().count(),0,'separate runs are isolated');
  }finally{await new Promise(resolve=>server.close(resolve));}
});
