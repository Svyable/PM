// Test-only receipt counter. No request data is retained.
export function createReceiptLedger(){
  let count=0;
  return {
    count:()=>count,
    handle(req,res){
      if(req.url!=='/__pm_test/receipt')return false;
      req.resume();
      if(req.method!=='POST'){
        res.writeHead(405,{allow:'POST','cache-control':'no-store'}).end();
        return true;
      }
      count++;
      res.writeHead(204,{'cache-control':'no-store'}).end();
      return true;
    }
  };
}
