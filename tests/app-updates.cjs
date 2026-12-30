const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const {chromium}=require('playwright-core');
const assets=path.resolve(__dirname,'../android/app/src/main/assets');
const server=http.createServer((req,res)=>{if(req.url==='/app-updates.mjs'){res.setHeader('Content-Type','text/javascript');res.end(fs.readFileSync(path.join(assets,'app-updates.mjs')));}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body><div id="appearance-bar"></div><script type="module">import {initAppUpdates} from "/app-updates.mjs";initAppUpdates({native:true,rpc:window.rpc});</script></body></html>');}});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true});
 async function open({enabled=true,available=true,last=0,reading=false}={}){
  const context=await browser.newContext();const page=await context.newPage();
  await page.addInitScript(({enabled,available,last,reading})=>{
   localStorage.setItem('booknest:auto-update-check',enabled?'on':'off');if(last)localStorage.setItem('booknest:update-checked-at',String(last));
   window.calls=[];window.permission=true;window.failDownload=false;window.updateAvailable=available;
   window.rpc=async op=>{if(reading)document.documentElement.classList.add('comic-reading');calls.push(op);if(op==='updateCheck')return {currentVersion:'0.1.20',available:window.updateAvailable,version:'0.1.21',size:4000000,notes:'새 버전 변경 내용'};if(op==='updateDownload'){if(window.failDownload)throw Error('다운로드 연결 실패');return {ready:true};}if(op==='updateInstall')return {permissionRequired:window.permission,installerOpened:!window.permission};throw Error('Unexpected RPC');};
  },{enabled,available,last,reading});
  await page.goto(`http://127.0.0.1:${server.address().port}`);return {page,context};
 }
 const first=await open();await first.page.locator('#app-update-dialog').waitFor({state:'visible'});
 assert.match(await first.page.locator('#app-update-status').innerText(),/0.1.20 → 0.1.21/);
 assert.deepEqual(await first.page.evaluate(()=>calls),['updateCheck']);
 await first.page.evaluate(()=>window.failDownload=true);await first.page.locator('#app-update-action').click();await first.page.waitForFunction(()=>document.getElementById('app-update-status').textContent.includes('연결 실패'));
 assert.equal(await first.page.evaluate(()=>calls.includes('updateInstall')),false);
 await first.page.evaluate(()=>window.failDownload=false);await first.page.locator('#app-update-action').click();await first.page.waitForFunction(()=>document.getElementById('app-update-status').textContent.includes('출처 허용'));
 await first.page.evaluate(()=>window.permission=false);await first.page.locator('#app-update-action').click();await first.page.waitForFunction(()=>document.getElementById('app-update-status').textContent.includes('승인해 주세요'));
 assert.equal(await first.page.evaluate(()=>calls.filter(x=>x==='updateDownload').length),2);
 await first.page.locator('#app-update-auto').uncheck();assert.equal(await first.page.evaluate(()=>localStorage.getItem('booknest:auto-update-check')),'off');
 await first.page.locator('#app-update-close').click();await first.context.close();
 const off=await open({enabled:false});await off.page.locator('#app-update-check').waitFor();assert.deepEqual(await off.page.evaluate(()=>calls),[]);
 await off.page.locator('#app-update-check').click();await off.page.locator('#app-update-action').waitFor({state:'visible'});assert.equal(await off.page.locator('#app-update-auto').isChecked(),false);await off.context.close();
 const latest=await open({available:false});await latest.page.waitForFunction(()=>calls.length===1);assert.equal(await latest.page.locator('#app-update-dialog').isVisible(),false);await latest.page.locator('#app-update-check').click();await latest.page.waitForFunction(()=>document.getElementById('app-update-status').textContent.includes('최신 버전'));assert.equal(await latest.page.locator('#app-update-action').isVisible(),false);await latest.context.close();
 const busy=await open({reading:true});await busy.page.waitForFunction(()=>calls.length===1);assert.equal(await busy.page.locator('#app-update-dialog').isVisible(),false);await busy.page.evaluate(()=>document.documentElement.classList.remove('comic-reading'));await busy.page.locator('#app-update-dialog').waitFor({state:'visible'});await busy.context.close();
 const recent=await open({last:Date.now()});await recent.page.locator('#app-update-check').waitFor();assert.deepEqual(await recent.page.evaluate(()=>calls),[]);await recent.context.close();
 console.log('PASS: update checks, opt-out, 6h interval, reading deferral, no unsolicited download, failure/retry, install permission and user approval flow');
 await browser.close();server.close();
})().catch(e=>{console.error(e);server.close();process.exit(1);});
