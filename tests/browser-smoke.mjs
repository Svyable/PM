import {collectFixtureEvidence} from './browser-diagnostics.mjs';
import {createReceiptLedger} from './browser-receipts.mjs';
import {withSuspendedWorker} from './mv3-lifecycle.mjs';
/**
 * PM real-Chromium smoke, with a synthetic ChatGPT-compatible DOM.
 * NO real ChatGPT login or network calls. Run under xvfb with an unpacked
 * MV3 extension to exercise browser content scripts + worker + actual clicks.
 */
import assert from 'node:assert/strict';
import {mkdtemp,rm,cp,readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {chromium} from 'playwright';

const projectId='g-p-browserfixture';
let projectUrl;
const existingId='thread-one';
let existingUrl;
const fixtureHtml=String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>PM ChatGPT fixture</title>
<style>
body{font-family:system-ui;background:#101218;color:#eee;padding:32px}
main{max-width:800px;margin:auto}
form{background:#252832;border-radius:20px;padding:20px}
[contenteditable]{background:#1b1d23;min-height:64px;border:1px solid #4b536b;outline:0;padding:12px}
button{border-radius:8px;padding:10px;cursor:pointer}
li{padding:10px}
</style></head>
<body><main><h1>PM Browser Project</h1>
<form id="composer-form">
<div contenteditable="true" class="ProseMirror" role="textbox"
 data-composer-markdown="" aria-label="Ask ChatGPT"><p></p></div>
<button type="button" id="effort-trigger" data-selected-reasoning-effort="Medium">
<span class="ModelPickerTriggerModelGroup">Medium</span></button>
<div id="effort-menu" hidden>
<button type="button" role="menuitem" data-effort="Instant">Instant</button>
<button type="button" role="menuitem" data-effort="Medium">Medium</button>
<button type="button" role="menuitem" data-effort="High">High</button>
<button type="button" role="menuitem" data-effort="Extra High">Extra High</button>
</div>
<button type="submit" data-testid="send-button" aria-label="Send prompt">Send</button>
</form>
<div id="messages"></div>
<ul id="project-conversations">
<li class="group/project-chat"><a href="/g/g-p-browserfixture/c/thread-one">
<span class="font-medium">Existing fixture conversation</span></a></li>
</ul></main>
<script>
const form=document.getElementById('composer-form');
const editor=form.querySelector('[contenteditable]');
window.__pmFixture={submissions:0};
// Test-only witness handoff across a REAL document replacement. This storage
// belongs to the disposable loopback origin, not to the extension or ChatGPT.
const reloadKey='pm-fixture:accepted-before-reload';
function appendUserTurn(prompt,id){
  const turn=document.createElement('div');
  turn.setAttribute('data-message-author-role','user');
  turn.setAttribute('data-message-id',id);
  turn.className='user-turn';turn.textContent=prompt;
  document.getElementById('messages').append(turn);
}
const handoff=sessionStorage.getItem(reloadKey);
if(handoff){
  sessionStorage.removeItem(reloadKey);
  const accepted=JSON.parse(handoff);
  if(accepted.path!==location.pathname)throw Error('Fixture reload changed conversation');
  window.__pmFixture.submissions=1;
  window.__pmFixture.reloadedWitness=true;
  appendUserTurn(accepted.prompt,'fixture-reloaded-1');
}
const effortTrigger=document.getElementById('effort-trigger');
const effortMenu=document.getElementById('effort-menu');
effortTrigger.addEventListener('click',()=>{effortMenu.hidden=!effortMenu.hidden;});
effortMenu.addEventListener('click',event=>{
  const option=event.target.closest('[data-effort]');
  if(!option)return;
  effortTrigger.setAttribute('data-selected-reasoning-effort',option.dataset.effort);
  effortTrigger.querySelector('.ModelPickerTriggerModelGroup').textContent=option.dataset.effort;
  effortMenu.hidden=true;
});
form.addEventListener('submit',event=>{
  event.preventDefault();
  const prompt=editor.innerText.trim();
  if(!prompt)return;
  window.__pmFixture.submissions++;
  // Independent of document lifetime: count the synthetic Send at the fixture server.
  // No prompt, URL parameters, or request body are sent to the counter.
  if(!navigator.sendBeacon('/__pm_test/receipt'))throw Error('Synthetic receipt could not be queued');
  // Test-only fault: accept one synthetic form submission but withhold its
  // visible user-turn witness. The worker must never infer success from this.
  if(prompt==='PM fixture: unconfirmed submission recovery'){
    window.__pmFixture.unconfirmed=(window.__pmFixture.unconfirmed||0)+1;
    editor.replaceChildren(document.createElement('p'));
    return;
  }
  // Exercise a lost content-script context after an accepted Send. The
  // original document NEVER receives a visible user-turn witness. The next
  // document alone reconstructs it, without submitting again.
  if(prompt==='PM browser smoke: continue existing.'&&location.pathname.endsWith('/c/thread-one')){
    sessionStorage.setItem(reloadKey,JSON.stringify({path:location.pathname,prompt}));
    location.reload();
    return;
  }
  if(location.pathname.endsWith('/project')){
    history.pushState({},'', '/g/g-p-browserfixture/c/seeded-fixture-'+window.__pmFixture.submissions);
  }
  appendUserTurn(prompt,'fixture-'+window.__pmFixture.submissions);
  editor.replaceChildren(document.createElement('p'));
});
</script></body></html>`;

// Chromium's extension-created background tabs can bypass Playwright route
// interception. Serve the fixture from 127.0.0.1 and rewrite ONLY the
// origin in a temporary test copy; production extension files are untouched.
const root=resolve('extension');
const profile=await mkdtemp(resolve(tmpdir(),'pm-browser-smoke-'));
const receipts=createReceiptLedger();
const server=createServer((req,res)=>{
  if(receipts.handle(req,res))return;
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  res.end(fixtureHtml);
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const port=server.address().port,origin='http://127.0.0.1:'+port;
projectUrl=origin+'/g/'+projectId+'/project';
existingUrl=origin+'/g/'+projectId+'/c/'+existingId;
const unpacked=resolve(profile,'test-extension');
await cp(root,unpacked,{recursive:true});
const regexFrom=String.raw`https:\/\/chatgpt\.com`;
const regexTo=String.raw`http:\/\/127\.0\.0\.1:`+port;
for(const file of ['background.js','content.js','project-panel.js','popup.js','panel.js']){
  const full=resolve(unpacked,file);
  let code=await readFile(full,'utf8');
  code=code.replaceAll('https://chatgpt.com/*','http://127.0.0.1/*')
    .replaceAll('https://chatgpt.com',origin)
    .replaceAll(regexFrom,regexTo);
  await writeFile(full,code);
}
const manifestFile=resolve(unpacked,'manifest.json');
const manifest=JSON.parse(await readFile(manifestFile,'utf8'));
assert.equal(manifest.version,'0.13.1','browser smoke must test the versioned Project OS installer source');
manifest.host_permissions=['http://127.0.0.1/*'];
for(const script of manifest.content_scripts)script.matches=['http://127.0.0.1/*'];
await writeFile(manifestFile,JSON.stringify(manifest));
const launchFixtureBrowser=()=>chromium.launchPersistentContext(profile,{
  headless:false,viewport:{width:1320,height:920},
  args:['--no-sandbox','--disable-extensions-except='+unpacked,'--load-extension='+unpacked]
});
let context;
try{
  context=await launchFixtureBrowser();
  let worker=context.serviceWorkers()[0];
  if(!worker)worker=await context.waitForEvent('serviceworker',{timeout:20000});
  const extensionId=new URL(worker.url()).hostname;
  assert.ok(extensionId,'Extension service worker must be registered');

  context.on('page',p=>{
    p.on('pageerror',e=>console.error('Page script error:',p.url(),String(e)));
  });
  worker.on('console',m=>{if(m.type()==='error')console.error('Extension worker error:',m.text());});
  const projectPage=await context.newPage();
  await projectPage.goto(projectUrl,{waitUntil:'domcontentloaded'});
  // Opt-in CI canary: exercise the actual catch/teardown path, not a mock
  // of the collector. No dispatch, live origin, or account is involved.
  if(process.env.PM_FIXTURE_EVIDENCE_CANARY==='1'){
    assert.ok(process.env.PM_FIXTURE_EVIDENCE_DIR,'Canary requires its own evidence directory');
    const alternate='http://127.0.0.1:'+(port===43211?43212:43211);
    await context.route(alternate+'/**',route=>route.fulfill({
      contentType:'text/html',body:'<h1>EXCLUDED_OTHER_ORIGIN_CANARY</h1>'
    }));
    await projectPage.locator('body').evaluate(body=>{
      const heading=document.createElement('h2');
      heading.textContent='PM synthetic evidence canary';
      body.append(heading);
    });
    const foreign=await context.newPage();
    await foreign.goto(alternate+'/');
    await foreign.getByRole('heading',{name:'EXCLUDED_OTHER_ORIGIN_CANARY'}).waitFor();
    const framed=await context.newPage();
    await framed.goto(projectUrl);
    await framed.evaluate(url=>{
      const heading=document.createElement('h2');
      heading.textContent='EXCLUDED_CROSS_FRAME_CANARY';
      document.body.append(heading);
      const frame=document.createElement('iframe');
      frame.dataset.evidenceCanary='1';
      frame.src=url;
      document.body.append(frame);
    },alternate+'/');
    await framed.frameLocator('iframe[data-evidence-canary]').getByRole('heading',{name:'EXCLUDED_OTHER_ORIGIN_CANARY'}).waitFor();
    assert.fail('PM_FIXTURE_EVIDENCE_CANARY');
  }
  const extensionPage=await context.newPage();
  await extensionPage.goto('chrome-extension://'+extensionId+'/panel.html',{waitUntil:'domcontentloaded'});
  const projectTabId=await extensionPage.evaluate(async(url)=>{
    const tabs=await chrome.tabs.query({});
    return tabs.find(t=>t.url===url)?.id??null;
  },projectUrl);
  assert.ok(Number.isInteger(projectTabId),'Chrome extension sees Project overview tab');

  async function send(type,payload={}){
    return extensionPage.evaluate(async({type,payload})=>{
      return await chrome.runtime.sendMessage({type,...payload});
    },{type,payload});
  }
  async function waitDone(label,timeout=30000){
    const start=Date.now();
    while(Date.now()-start<timeout){
      const state=await send('PM_GET_JOB');
      if(state.job?.status==='done')return state.job;
      if(['error','paused','stopped'].includes(state.job?.status))
        throw Error(label+' halted: '+JSON.stringify({
          status:state.job.status,error:state.job.error,pauseReason:state.job.pauseReason,
          current:state.job.current,results:state.job.results
        }));
      await new Promise(r=>setTimeout(r,220));
    }
    const state=await send('PM_GET_JOB');
    console.error('PM browser smoke timeout:',label,JSON.stringify({
      status:state.job?.status,current:state.job?.current,found:state.job?.found,
      total:state.job?.total,scanComplete:state.job?.scanComplete,
      results:state.job?.results,error:state.job?.error,
      pauseReason:state.job?.pauseReason
    }));
    console.error('Tabs:',JSON.stringify(await extensionPage.evaluate(async()=>{
      return (await chrome.tabs.query({})).map(t=>({id:t.id,url:t.url,status:t.status,discarded:t.discarded}));
    })));
    for(const page of context.pages()){
      console.error('Page:',page.url(),JSON.stringify(await page.evaluate(()=>{
        const composer=document.querySelector('.ProseMirror');
        return{prompt:composer?.innerText,sendDisabled:document.querySelector('[data-testid="send-button"]')?.disabled,
          messages:[...document.querySelectorAll('[data-message-author-role="user"]')].map(x=>x.innerText)};
      }).catch(e=>String(e))));
    }
    throw Error('Timed out waiting for '+label);
  }

  const health=await send('PM_GET_HEALTH',{tabId:projectTabId});
  assert.equal(health.composerReady,true,'real browser recognizes Project composer');
  assert.equal(health.effort,'Medium','live effort picker is observed before dispatch');

  // Exercise Project OS through the real side-panel DOM, not only worker calls.
  await extensionPage.locator('#pmMission:not([disabled])').waitFor({timeout:15000});
  await extensionPage.locator('#pmMission').fill('Investigate reproducible project execution.');
  await extensionPage.locator('#pmObjective').fill('Publish a checked implementation.');
  await extensionPage.locator('#pmNextAction').fill('Review launch blocker tests.');
  await extensionPage.locator('#pmBriefForm button[type="submit"]').click();
  await extensionPage.waitForFunction(()=>
    document.getElementById('pmBriefStatus')?.textContent==='Saved',{timeout:12000});
  const brief=await send('PM_BOARD_GET',{tabId:projectTabId});
  assert.equal(brief.board.mission,'Investigate reproducible project execution.');
  assert.equal(brief.board.objective,'Publish a checked implementation.');
  await extensionPage.locator('#pmTaskTitle').fill('Approve Project OS release');
  await extensionPage.locator('#pmTaskNotes').fill('Verify roles and changed files.');
  await extensionPage.locator('#pmTaskPriority').selectOption('high');
  await extensionPage.locator('#pmIsMilestone').check();
  await extensionPage.locator('#pmTaskChat').selectOption('thread-one');
  await extensionPage.locator('#pmTaskForm button[type="submit"]').click();
  await extensionPage.waitForFunction(()=>document.querySelectorAll('.pmWorkCard').length===0||
    document.querySelectorAll('.pmWorkCard').length>=1);
  const withTask=await send('PM_BOARD_GET',{tabId:projectTabId});
  assert.equal(withTask.board.tasks.length,1,'UI persists a milestone task');
  assert.equal(withTask.board.tasks[0].chatId,'thread-one');
  assert.equal(withTask.board.tasks[0].milestone,true);
  await extensionPage.locator('#pmSelectVisible').click();
  await extensionPage.locator('#pmBulkStatus').selectOption('working');
  await extensionPage.locator('#pmApplyBulkStatus').click();
  await extensionPage.waitForFunction(()=>document.getElementById('pmBoardNotice')?.textContent?.includes('Saved locally'));
  const annotated=await send('PM_BOARD_GET',{tabId:projectTabId});
  assert.equal(annotated.board.threads[existingId].status,'working');

  const existing=await send('PM_START',{tabId:projectTabId,config:{
    mode:'existing',target:1,newCount:0,prompt:'PM browser smoke: continue existing.',
    effort:'High',delaySeconds:2,loadTimeoutSeconds:30,keepTabs:true
  }});
  assert.equal(existing.ok,true,JSON.stringify(existing));
  const continued=await waitDone('existing chat send');
  assert.equal(continued.completed,1);
  assert.equal(continued.results.length,1);
  assert.equal(continued.results[0].ok,true);
  assert.equal(continued.results[0].id,existingId);
  assert.equal(continued.results[0].verificationSource,'destination',
    'Real document replacement must recover from the saved baseline, not an original script callback');
  assert.equal(continued.results[0].submitMethod,'observed');
  const existingPages=context.pages().filter(p=>p.url()===existingUrl);
  assert.ok(existingPages.length>0,'existing conversation opened in browser');
  const sent=await existingPages.at(-1).locator('[data-message-author-role="user"]').allTextContents();
  assert.deepEqual(sent,['PM browser smoke: continue existing.']);
  const replaced=await existingPages.at(-1).evaluate(()=>({
    type:performance.getEntriesByType('navigation')[0]?.type,
    witness:window.__pmFixture.reloadedWitness===true,
    pending:sessionStorage.getItem('pm-fixture:accepted-before-reload')
  }));
  assert.deepEqual(replaced,{type:'reload',witness:true,pending:null},
    'Require a new document with the one-time synthetic witness handoff consumed');

  const seeded=await send('PM_START',{tabId:projectTabId,config:{
    mode:'fleet-start',target:1,newCount:1,fleetTemplate:'brainswarm',
    mission:'Research a safe and reproducible browser extension quality process.',
    prompt:'proceed methodically',effort:'High',delaySeconds:2,
    loadTimeoutSeconds:30,keepTabs:true
  }});
  assert.equal(seeded.ok,true,JSON.stringify(seeded));
  const fleet=await waitDone('fleet new chat send');
  assert.equal(fleet.completed,1);
  assert.equal(fleet.results[0].ok,true);
  assert.equal(fleet.results[0].kind,'new');
  assert.equal(fleet.results[0].id,'seeded-fixture-1');
  const seededPage=context.pages().find(p=>p.url()===origin+'/g/'+projectId+'/c/seeded-fixture-1');
  assert.ok(seededPage,'Fleet SPA destination exists');
  assert.equal(await seededPage.locator('#effort-trigger').getAttribute('data-selected-reasoning-effort'),
    'High','PM actually selects High in the live Chromium picker');
  const fleetInfo=await send('PM_GET_FLEET',{tabId:projectTabId});
  assert.equal(fleetInfo.fleet.threads.length,1);
  assert.equal(fleetInfo.fleet.threads[0].roleName,'Systems Architect');

  // Convert the verified specialist fleet into human-review tasks, without
  // inventing conversation IDs or reading sibling thread content.
  await extensionPage.locator('#pmSeedFleetTasks:enabled').waitFor({timeout:25000});
  extensionPage.once('dialog',dialog=>dialog.accept());
  await extensionPage.locator('#pmSeedFleetTasks').click();
  await extensionPage.waitForFunction(()=>
    !![...document.querySelectorAll('.pmWorkCard')].find(el=>
      el.textContent.includes('Review Systems Architect findings')),null,{timeout:10000});
  const planned=await send('PM_BOARD_GET',{tabId:projectTabId});
  assert.equal(planned.board.tasks.length,2);
  assert.equal(planned.board.tasks.filter(t=>t.chatId==='seeded-fixture-1').length,1);
  assert.equal(planned.board.mission,'Investigate reproducible project execution.',
    'fleet plan does not overwrite an existing Project brief');

  // Dispatch only the selected existing chat from the Project OS control.
  await extensionPage.locator('#pmDispatchSelected').click();
  await extensionPage.locator('#prompt').fill('PM browser smoke: selected project workstream.');
  await extensionPage.locator('#launch').click();
  // A previous fleet run can still be the current completed job while the
  // PM panel asynchronously starts the selected-run request.
  await extensionPage.waitForFunction(async()=>{
    const state=await chrome.runtime.sendMessage({type:'PM_GET_JOB'});
    return state.job?.config?.mode==='selected';
  },null,{timeout:12000});
  const targeted=await waitDone('Project OS selective dispatch');
  assert.equal(targeted.completed,1);
  assert.equal(targeted.config.mode,'selected');
  assert.equal(targeted.results[0].queueId,existingId);
  const selectedChat=context.pages().find(p=>p.url()===existingUrl&&p!==existingPages.at(-1));
  assert.ok(selectedChat,'selected workstream was opened separately');
  assert.equal((await selectedChat.locator('[data-message-author-role="user"]').allTextContents())[0],
    'PM browser smoke: selected project workstream.');
  const historyData=await send('PM_HISTORY_GET',{tabId:projectTabId});
  assert.ok(historyData.runs.length>=3,'Project OS records completed runs locally');

  // Reuse the tested Chat Command driver against this extension's distinct
  // headed Chromium/loopback fixture. Only completed runs are tested here.
  const beforeJob=await send('PM_GET_JOB');
  assert.equal(beforeJob.ok,true);
  assert.equal(beforeJob.job.status,'done');
  const beforeBoard=await send('PM_BOARD_GET',{tabId:projectTabId});
  const beforeFleet=await send('PM_GET_FLEET',{tabId:projectTabId});
  assert.equal(beforeBoard.ok,true);
  assert.equal(beforeFleet.ok,true);
  const fixturePages=context.pages().filter(p=>p.url().startsWith(origin+'/'));
  async function snapshotFixtures(){
    const pages=context.pages().filter(p=>p.url().startsWith(origin+'/'));
    assert.deepEqual(pages,fixturePages,'Worker recovery must not open or replace conversation tabs');
    return Promise.all(pages.map(async p=>({
      url:p.url(),
      ...await p.evaluate(()=>({
        submissions:window.__pmFixture.submissions,
        messages:[...document.querySelectorAll('[data-message-author-role="user"]')].map(el=>el.textContent)
      }))
    })));
  }
  const beforeFixture=await snapshotFixtures();
  assert.ok(beforeFixture.some(p=>p.submissions===1),'At least one real synthetic submission must be recorded');
  assert.ok(beforeFixture.every(p=>p.submissions<=1),'Fixture runs must not duplicate a submission');
  await extensionPage.close(); // stop the original panel's refresh polling
  let recoveredPanel;
  try{
    recoveredPanel=await withSuspendedWorker(context,{
      scriptURL:'chrome-extension://'+extensionId+'/background.js',
      scopeURL:'chrome-extension://'+extensionId+'/'
    },async()=>{
      const panel=await context.newPage();
      try{
        await panel.goto('chrome-extension://'+extensionId+'/panel.html',{waitUntil:'domcontentloaded'});
        const reply=await panel.evaluate(()=>chrome.runtime.sendMessage({type:'PM_GET_JOB'}));
        assert.deepEqual(reply,beforeJob,'Completed job must survive worker recovery');
        return panel;
      }catch(error){await panel.close();throw error;}
    });
    const rpc=(type,payload={})=>recoveredPanel.evaluate(({type,payload})=>chrome.runtime.sendMessage({type,...payload}),{type,payload});
    assert.deepEqual(await rpc('PM_BOARD_GET',{tabId:projectTabId}),beforeBoard);
    assert.deepEqual(await rpc('PM_GET_FLEET',{tabId:projectTabId}),beforeFleet);
    const recoveredHistory=await rpc('PM_HISTORY_GET',{tabId:projectTabId});
    assert.equal(recoveredHistory.ok,true);
    assert.deepEqual(recoveredHistory.runs,historyData.runs);
    // Observe beyond the 1s/3.5s tab-update verification delays. This is a
    // bounded duplicate check, not proof of indefinite or uncertain-send safety.
    await new Promise(resolve=>setTimeout(resolve,4000));
    assert.deepEqual(await rpc('PM_GET_JOB'),beforeJob);
    assert.deepEqual(await snapshotFixtures(),beforeFixture,'Completed fixture sends must not replay after worker suspension');
    console.log('PM MV3 lifecycle PASSED: completed job, board, fleet and history persisted; no synthetic submission replay.');
  }finally{await recoveredPanel?.close();}

  // Test suspension DURING an actual synthetic submission's verification
  // window. The fixture has accepted the click but intentionally hides proof.
  const faultPrompt='PM fixture: unconfirmed submission recovery';
  const openPanel=async()=>{
    const view=await context.newPage();
    try{await view.goto('chrome-extension://'+extensionId+'/panel.html',{waitUntil:'domcontentloaded'});return view;}
    catch(error){await view.close();throw error;}
  };
  const rpcFrom=(view,type,payload={})=>view.evaluate(({type,payload})=>
    chrome.runtime.sendMessage({type,...payload}),{type,payload});
  const faultSnapshot=async()=>Promise.all(context.pages().filter(p=>p.url().startsWith(origin+'/')).map(async p=>({
    url:p.url(),
    ...await p.evaluate(()=>({
      submissions:window.__pmFixture.submissions,
      unconfirmed:window.__pmFixture.unconfirmed||0,
      messages:[...document.querySelectorAll('[data-message-author-role="user"]')].map(el=>el.textContent)
    }))
  })));
  const poll=async(fn,predicate,label,timeout)=>{
    const deadline=Date.now()+timeout;
    do{
      const value=await fn();
      if(predicate(value))return value;
      await new Promise(resolve=>setTimeout(resolve,100));
    }while(Date.now()<deadline);
    throw Error('Timed out waiting for '+label);
  };
  await poll(async()=>receipts.count(),n=>n>=3,'three completed fixture receipts',5000);
  assert.equal(receipts.count(),3,'Independent server must see exactly three completed sends');
  let faultPanel=await openPanel();
  try{
    const started=await rpcFrom(faultPanel,'PM_START',{tabId:projectTabId,config:{
      mode:'existing',target:1,newCount:0,prompt:faultPrompt,
      effort:'High',delaySeconds:2,loadTimeoutSeconds:30,keepTabs:true
    }});
    assert.equal(started.ok,true,JSON.stringify(started));
    const accepted=await poll(faultSnapshot,rows=>rows.some(r=>r.unconfirmed===1),
      'synthetic submission without witness',30000);
    assert.equal(accepted.reduce((n,r)=>n+r.unconfirmed,0),1);
    const sending=await poll(()=>rpcFrom(faultPanel,'PM_GET_JOB'),r=>
      r.job?.status==='running'&&r.job.current?.phase==='sending'&&r.job.current?.stage==='verifying',
      'persisted verifying phase',5000);
    const token=sending.job.current.attemptToken,jobId=sending.job.id;
    assert.ok(token);
    assert.equal(sending.job.completed,0);
    await faultPanel.close();
    faultPanel=null;
    faultPanel=await withSuspendedWorker(context,{
      scriptURL:'chrome-extension://'+extensionId+'/background.js',
      scopeURL:'chrome-extension://'+extensionId+'/'
    },async()=>{
      const view=await openPanel();
      try{
        const recovered=await rpcFrom(view,'PM_GET_JOB');
        assert.equal(recovered.job.id,jobId);
        assert.equal(recovered.job.current?.attemptToken,token,'Same in-flight attempt must survive worker suspension');
        assert.equal(recovered.job.current?.phase,'sending');
        assert.equal(recovered.job.completed,0);
        return view;
      }catch(error){await view.close();throw error;}
    });
    const paused=await poll(()=>rpcFrom(faultPanel,'PM_GET_JOB'),r=>
      r.job?.id===jobId&&r.job.status==='paused'&&r.job.results?.length===1,
      'unconfirmed submission attention state',40000);
    assert.equal(paused.job.completed,0,'Missing proof must not become a success');
    assert.equal(paused.job.failed,1);
    assert.equal(paused.job.results[0].uncertain,true);
    assert.equal(paused.job.results[0].reasonCode,'unconfirmed');
    assert.equal(paused.job.index,1);
    assert.deepEqual(await faultSnapshot(),accepted,'Recovery must not duplicate or replace synthetic submissions');
    await new Promise(resolve=>setTimeout(resolve,4000));
    assert.deepEqual(await faultSnapshot(),accepted);
    assert.equal((await rpcFrom(faultPanel,'PM_GET_JOB')).job.status,'paused');
    await poll(async()=>receipts.count(),n=>n>=4,'unconfirmed fixture receipt',5000);
    assert.equal(receipts.count(),4,'Worker suspension must not duplicate a server receipt');
    console.log('PM in-flight MV3 safety PASSED: one synthetic submission, preserved attempt, missing proof paused without replay.');
  }finally{await faultPanel?.close();}

  // Cold restart: a new browser process, the same disposable profile, and an
  // independent receipt counter living outside both browser processes.
  // Stop the earlier synthetic paused run explicitly before starting another.
  let coldPanel=await openPanel();
  try{
    assert.equal((await rpcFrom(coldPanel,'PM_STOP')).ok,true);
    const baseline=receipts.count();
    assert.equal(baseline,4);
    const started=await rpcFrom(coldPanel,'PM_START',{tabId:projectTabId,config:{
      mode:'existing',target:1,newCount:0,prompt:faultPrompt,
      effort:'High',delaySeconds:2,loadTimeoutSeconds:30,keepTabs:true
    }});
    assert.equal(started.ok,true,JSON.stringify(started));
    await poll(async()=>receipts.count(),n=>n>=baseline+1,'cold-restart fixture receipt',30000);
    assert.equal(receipts.count(),baseline+1);
    const sending=await poll(()=>rpcFrom(coldPanel,'PM_GET_JOB'),r=>
      r.job?.id===started.jobId&&r.job.status==='running'&&
      r.job.current?.phase==='sending'&&r.job.current?.stage==='verifying',
      'cold-restart persisted verification stage',5000);
    const jobId=sending.job.id,token=sending.job.current.attemptToken;
    assert.ok(token);
    assert.equal(sending.job.completed,0);
    // Close the entire browser, not just the worker or one tab. This is a
    // graceful process restart, not a simulated power loss or SIGKILL.
    await coldPanel.close();
    coldPanel=null;
    await context.close();
    context=null;
    context=await launchFixtureBrowser();
    coldPanel=await openPanel();
    assert.equal(await coldPanel.evaluate(()=>chrome.runtime.id),extensionId);
    const recovered=await rpcFrom(coldPanel,'PM_GET_JOB');
    assert.equal(recovered.job?.id,jobId,'Cold restart must recover the same run');
    assert.equal(recovered.job.completed,0);
    if(recovered.job.current){
      assert.equal(recovered.job.current.attemptToken,token,'No replacement attempt on startup');
      assert.equal(recovered.job.current.phase,'sending');
    }
    // Shutdown may produce an uncertain tab-closed result. Otherwise the
    // existing 90s send deadline and 30s watchdog should settle the attempt.
    const paused=await poll(()=>rpcFrom(coldPanel,'PM_GET_JOB'),r=>
      r.job?.id===jobId&&r.job.status==='paused'&&r.job.results?.length===1,
      'cold-restart uncertain-send attention state',150000);
    assert.equal(paused.job.completed,0);
    assert.equal(paused.job.failed,1);
    assert.equal(paused.job.results[0].ok,false);
    assert.equal(paused.job.results[0].uncertain,true);
    assert.equal(paused.job.index,1);
    assert.equal(paused.job.current,null);
    assert.equal(receipts.count(),baseline+1,'Cold restart must not replay the synthetic Send');
    // Observe across one additional nominal watchdog interval.
    await new Promise(resolve=>setTimeout(resolve,35000));
    assert.deepEqual(await rpcFrom(coldPanel,'PM_GET_JOB'),paused);
    assert.equal(receipts.count(),baseline+1,'No delayed replay after cold restart');
    console.log('PM cold restart PASSED: same run, one uncertain result, one independent receipt; no delayed replay.');
  }finally{await coldPanel?.close();}

  console.log('PM Chromium smoke PASSED: Project OS mission, milestone, workstream status and targeted dispatch.');
  console.log('PM Chromium smoke PASSED: Project health, High picker, ProseMirror edit, exactly one Send click,');
  console.log('verified existing thread + new role-specific Project chat + locally saved fleet ledger.');
}catch(error){
  if(context&&process.env.PM_FIXTURE_EVIDENCE_DIR){
    try{await collectFixtureEvidence(context,{origin,directory:process.env.PM_FIXTURE_EVIDENCE_DIR});}
    catch{console.error('Fixture evidence collection failed');}
  }
  throw error;
}finally{
  await context?.close();
  await new Promise(done=>server.close(done));
  await rm(profile,{recursive:true,force:true});
}
