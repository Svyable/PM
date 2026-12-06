// Synthetic fixture diagnostics only. No storage, network bodies, or console text.
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function collectFixtureEvidence(context,{origin,directory}){
  const u=new URL(origin);
  if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.origin!==origin)
    throw Error('Expected exact ephemeral loopback origin');
  const pages=context.pages().filter(p=>{
    try{return new URL(p.url()).origin===origin&&p.frames().every(f=>new URL(f.url()).origin===origin);}
    catch{return false;}
  }).slice(0,8);
  await mkdir(directory,{recursive:true});
  const report=[];
  for(const [i,page] of pages.entries()){
    const row={page:i};
    try{
      // Only synthetic fixture content, and never a navigated page.
      const url=page.url();
      const snapshot=await page.locator('body').ariaSnapshot({timeout:1500});
      if(page.url()!==url||!page.frames().every(f=>new URL(f.url()).origin===origin))throw Error('Navigation');
      await writeFile(join(directory,'page-'+i+'.txt'),Buffer.from(snapshot).subarray(0,32768));
      row.snapshot=true;
    }catch{row.snapshot=false;}
    report.push(row);
  }
  await writeFile(join(directory,'index.json'),JSON.stringify(report,null,2));
  return report;
}
