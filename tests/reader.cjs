const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'../android/app/src/main/assets');
const server=http.createServer((req,res)=>{
 const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
 const file=pathname.startsWith('/fixtures/')?path.join(path.resolve(__dirname,'fixtures'),path.basename(pathname)):path.join(root,pathname);
 const ext=path.extname(file);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.pdf':'application/pdf','.epub':'application/epub+zip'})[ext]||'application/octet-stream');
 fs.readFile(file,(e,data)=>{if(e){res.writeHead(404);res.end();}else res.end(data)});
});
(async()=>{
 fs.mkdirSync('work/reader-previews',{recursive:true});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:720,height:1080}});
 const next=async()=>{await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');await page.locator('#next-page').click();await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true')};
 await page.route('https://appassets.androidplatform.net/**',async route=>{
   const pathname=new URL(route.request().url()).pathname.replace(/^\/assets\//,'/');
   const response=await route.fetch({url:`http://127.0.0.1:${server.address().port}${pathname}`});
   await route.fulfill({response});
 });
 globalThis.testPage=page;
 await page.exposeFunction('booknestTestSnapshot',async()=> 'data:image/png;base64,'+(await page.locator('#viewer').screenshot({animations:'allow'})).toString('base64'));
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('PAGE ERROR:',e.message)});page.on('console',m=>{if(m.type()==='error')console.log('console:',m.text())});
 await page.addInitScript(()=>{localStorage.setItem('booknest:release-notes','0.1.21');});
 await page.addInitScript(()=>{
  const books=[{id:1,uuid:'test-epub',title:'느리게 읽는 마음',authors:['예시 작가'],formats:['EPUB'],fingerprints:{EPUB:'a'.repeat(64)}},
   {id:2,uuid:'test-pdf',title:'PDF 렌더링 검증',authors:['BookNest'],formats:['PDF'],fingerprints:{PDF:'a'.repeat(64)}}];
  const fixture=window.fixture={local:{},remote:{},offline:false,cache:[],books,calls:[],ticks:[],denyApi:false,holdProgress:true,progressPending:false,fileOverlapped:false};
  const realInterval=window.setInterval;
  window.setInterval=(fn,ms,...args)=>{if(ms===8000||ms===30000)fixture.ticks.push(fn);return realInterval(fn,ms,...args)};
  window.BookNestNative={postMessage:async raw=>{
   const r=JSON.parse(raw),a=r.args||{};let data;
   if(['bootstrap','api'].includes(r.op))fixture.calls.push(r.op+':'+(a.path||''));
   try{
    if(r.op==='restore')data={server:'https://calibre.example.org/',account:'test',user:{id:1,name:'테스트 계정'}};
    else if(r.op==='bootstrap'){if(fixture.offline)throw Error('오프라인');data={protocol:1,recentBooks:!!fixture.enableRecent,user:{id:1,name:'테스트 계정'},csrf:'test'}}
    else if(r.op==='login'){fixture.denyApi=false;data={protocol:1,recentBooks:!!fixture.enableRecent,user:{id:1,name:'테스트 계정'},csrf:'test'}}
    else if(r.op==='rememberedLogin')data=fixture.remembered||{};
    else if(r.op==='forgetPassword'){fixture.remembered=null;data=true;}
    else if(r.op==='pageSnapshot')data=await window.booknestTestSnapshot();
    else if(r.op==='frameReady'){const c=document.querySelector('.page-curl');if(fixture.inspectCover)fixture.frameChecks.push({held:c?.dataset.held,cfi:fixture.local.positions['test-epub:EPUB']?.position?.cfi});await new Promise(r=>setTimeout(r,60));data=true;}
    else if(r.op==='stateGet')data=fixture.local;
    else if(r.op==='ttsBegin'){fixture.speechMeta=a;fixture.speechSegments=[];data='speech-fixture';}
    else if(r.op==='ttsAppend'){fixture.speechSegments.push(...a.segments);data=fixture.speechSegments.length;}
    else if(r.op==='ttsCommit'){fixture.speech={...fixture.speechMeta,status:'playing',index:0,total:fixture.speechSegments.length,position:fixture.speechSegments[0].position,progressAt:Date.now()};data=true;}
    else if(r.op==='ttsStatus')data=fixture.speech||{};
    else if(r.op==='ttsPause'){fixture.speech.status='paused';data=true;}
    else if(r.op==='ttsResume'){fixture.speech.status='playing';data=true;}
    else if(r.op==='ttsStop'){if(fixture.speech)fixture.speech.status='stopped';data=true;}
    else if(r.op==='ttsRate'){fixture.speech.rate=a.rate;data=true;}
    else if(r.op==='stateSet'){if(fixture.inspectCover&&a.positions['test-epub:EPUB']?.position?.cfi!==fixture.inspectCfi)fixture.coverAtSave.push(!!document.querySelector('.page-curl'));fixture.local=structuredClone(a);data=true}
    else if(r.op==='cacheList')data=fixture.cache;
    else if(r.op==='openBook'){
     if(fixture.progressPending)fixture.fileOverlapped=true;
     const key=`${a.uuid}.${a.format.toLowerCase()}`;if(!fixture.cache.some(c=>c.key===key)){if(fixture.offline)throw Error('책을 먼저 보관해 주세요');fixture.cache.push({key,pinned:false})}
     data={url:`/fixtures/sample.${a.format.toLowerCase()}`,key,pinned:fixture.cache.find(c=>c.key===key).pinned};
    }else if(r.op==='pin'){fixture.cache.find(c=>c.key===a.key).pinned=a.pinned;data=true}
    else if(r.op==='api'){
     if(fixture.offline)throw Error('네트워크 연결 끊김');
     if(fixture.denyApi){setTimeout(()=>BookNestNative.onmessage({data:JSON.stringify({id:r.id,data:{status:fixture.denyApi===true?403:fixture.denyApi,body:{error:'DENIED'}}})}),0);return}
     const match=a.path.match(/books\/(\d+)\/(EPUB|PDF)\/progress/);
     if(match){
      const key=match[1]+':'+match[2];fixture.remote[key]||={revision:0,position:null,fingerprint:null,sourceFingerprint:'a'.repeat(64)};
      if(a.method==='PUT'){
       if(a.body.revision!==fixture.remote[key].revision)data={status:409,body:{error:'POSITION_CONFLICT',current:fixture.remote[key]}};
       else {fixture.remote[key]={...fixture.remote[key],revision:a.body.revision+1,position:a.body.position,fingerprint:a.body.fingerprint};data={status:200,body:fixture.remote[key]}}
      }else data={status:200,body:fixture.remote[key]};
      if(fixture.holdProgress&&a.method!=='PUT'){
       fixture.holdProgress=false;fixture.progressPending=true;
       setTimeout(()=>{fixture.progressPending=false;BookNestNative.onmessage({data:JSON.stringify({id:r.id,data})})},120);return;
      }
     }else if(a.path==='reader-sync/v1/recent')data={status:200,body:{books:fixture.serverRecent||[]}};
     else if(/books\/(\d+)$/.test(a.path))data={status:200,body:books.find(b=>b.id===Number(a.path.match(/(\d+)$/)[1]))};
     else data={status:200,body:{books,total:2,nextOffset:null}};
    }else data=true;
    setTimeout(()=>BookNestNative.onmessage({data:JSON.stringify({id:r.id,data})}),0);
   }catch(e){setTimeout(()=>BookNestNative.onmessage({data:JSON.stringify({id:r.id,error:e.message})}),0)}
  }};
 });
 await page.goto('https://appassets.androidplatform.net/assets/index.html');
 await page.locator('#busy').waitFor({state:'hidden'});
 const rangeSpeech=await page.evaluate(async()=>{
  const {documentChunks}=await import('https://appassets.androidplatform.net/assets/read-aloud.mjs');
  const doc=new DOMParser().parseFromString('<body><p>처음 문장 남은 부분입니다.</p><p>다음 문장입니다.</p><script>읽으면 안 됩니다.</script></body>','text/html');
  const start=doc.createRange();start.setStart(doc.querySelector('p').firstChild,3);start.collapse(true);
  return documentChunks(doc,start,(node,offset)=>({offset}));
 });assert.equal(rangeSpeech[0].text,'문장 남은 부분입니다. 다음 문장입니다.');assert.equal(rangeSpeech[0].position.offset,3);
 console.log('PASS: TTS retains the current text node and starts at its exact offset');
 // Exercise the phone viewport separately before continuing the full reader suite.
 await page.setViewportSize({width:412,height:915});
 await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
 await page.getByRole('button',{name:'느리게 읽는 마음 읽기',exact:true}).click();
 await page.locator('#viewer iframe').waitFor();await page.locator('#busy').waitFor({state:'hidden'});
 const beforeHeight=await page.locator('#viewer').evaluate(e=>e.clientHeight);
 await page.locator('#reader-settings').click();
 await page.locator('#tts-toggle').click();
 const centerTap=async()=>{const r=await page.locator('#viewer').boundingBox();await page.mouse.click(r.x+r.width/2,r.y+r.height/2);};
 await centerTap();await page.waitForFunction(()=>document.getElementById('reading').classList.contains('reader-chrome-hidden'));
 assert.equal(await page.locator('#close-reader').isVisible(),false);
 assert.equal(await page.locator('#next-page').isVisible(),false);
 assert.equal(await page.locator('#reader-options').isVisible(),false);
 assert.equal(await page.locator('#tts-controls').isVisible(),false);
 await page.waitForTimeout(300);
 assert.ok(await page.locator('#viewer').evaluate(e=>e.clientHeight)>beforeHeight);
 assert.ok(await page.locator('#viewer').evaluate(e=>Math.abs(e.getBoundingClientRect().height-innerHeight)<2));
 await page.locator('#reading .fullscreen-progress').waitFor({state:'visible'});
 assert.match(await page.locator('#reading .fullscreen-progress').innerText(),/%/);
 await page.screenshot({path:'work/reader-previews/epub-fullscreen.png'});
 await centerTap();await page.locator('#close-reader').waitFor({state:'visible'});await page.waitForTimeout(300);
 assert.equal(await page.locator('#viewer').evaluate(e=>e.clientHeight),beforeHeight);
 assert.equal(await page.locator('#reader-options').isVisible(),false);
 console.log('PASS: EPUB actual iframe center click hides/restores bars, fills viewport, closes auxiliary panels');
 const stable=await page.evaluate(async()=>{
  const ids=['reading','viewer','close-reader','next-page'];const samples=[];
  await new Promise(resolve=>{let n=0;function tick(){samples.push(ids.map(id=>document.getElementById(id).getBoundingClientRect().top));if(++n<35)requestAnimationFrame(tick);else resolve();}document.getElementById('next-page').click();tick();});
  return samples.every(s=>s.every((v,i)=>Math.abs(v-samples[0][i])<=1));
 });assert.equal(stable,true,'phone page turn must not move reader or controls vertically');
 await page.locator('#prev-page').click();await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 await page.setViewportSize({width:720,height:1080});await page.waitForTimeout(200);
 console.log('PASS: phone reader and toolbar stay vertically fixed during page turns after a scrolled library');
 assert.equal(await page.evaluate(()=>window.__epubScriptExecuted),undefined,'EPUB scripts must remain sandboxed');
 await page.locator('#tts-toggle').click();await page.locator('#tts-start').click();await page.locator('#busy').waitFor({state:'hidden'});
 if(!await page.evaluate(()=>!!fixture.speech))throw Error('TTS preparation: '+await page.locator('#tts-status').innerText()+'; '+JSON.stringify(await page.evaluate(()=>({meta:fixture.speechMeta,count:fixture.speechSegments?.length,toast:document.getElementById('toast').textContent}))));
 await page.waitForFunction(()=>fixture.speech?.status==='playing');
 const spoken=await page.evaluate(()=>fixture.speechSegments);assert.ok(spoken.length>1);assert.ok(spoken.every(s=>s.text.length<=2000&&s.position.cfi.startsWith('epubcfi(')));assert.ok(!spoken.some(s=>s.text.includes('__epubScriptExecuted')));
 assert.notEqual(spoken[0].position.cfi.split('!')[0],spoken.at(-1).position.cfi.split('!')[0]);
 await page.locator('#tts-pause').click();await page.waitForFunction(()=>fixture.speech.status==='paused');await page.waitForTimeout(50);await page.locator('#tts-pause').click();await page.waitForFunction(()=>fixture.speech.status==='playing');
 await page.locator('#tts-stop').click();await page.waitForFunction(()=>fixture.speech.status==='stopped');await page.locator('#tts-toggle').click();await page.waitForTimeout(250);
 console.log('PASS: EPUB TTS prepares remaining chapters, excludes scripts, pauses/resumes/stops');
 const frame=await page.locator('#viewer').boundingBox();
 await page.mouse.click(frame.x+frame.width-15,frame.y+80);
 await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 await page.waitForFunction(()=>fixture.local.positions?.['test-epub:EPUB']?.dirty);
 assert.match(await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].position.cfi),/^epubcfi\(/);
 const edgeCfi=await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].position.cfi);
 await page.mouse.click(frame.x+15,frame.y+80);await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 assert.notEqual(await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].position.cfi),edgeCfi);
 await page.frameLocator('#viewer iframe').locator('body').evaluate(e=>{
  const make=x=>new Touch({identifier:1,target:e,clientX:x,screenX:x,clientY:180,screenY:180});
  e.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,changedTouches:[make(600)],touches:[make(600)]}));
  e.dispatchEvent(new TouchEvent('touchend',{bubbles:true,changedTouches:[make(100)],touches:[]}));
 });
 await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 await page.mouse.click(frame.x+frame.width-15,frame.y+80);await page.waitForTimeout(100);
 assert.equal(await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].position.cfi),edgeCfi);
 console.log('PASS: EPUB edge taps and swipe navigate once, synthetic click does not double-turn');
 assert.equal(await page.evaluate(()=>fixture.fileOverlapped),true);console.log('PASS: file loading starts while progress lookup is in flight');
 await page.screenshot({path:'work/reader-previews/06-epub-rendered.png',fullPage:true});console.log('PASS: real EPUB rendering, CFI capture, sandbox');
 await page.locator('#reader-settings').click();await page.locator('#pin-book').click();
 await page.waitForFunction(()=>fixture.cache[0]?.pinned);
 await page.locator('#search').evaluate(e=>e.value='삼국지');
 await page.locator('#close-reader').click();await page.waitForFunction(()=>fixture.remote['1:EPUB']?.revision===1);
 assert.equal(await page.locator('#search').inputValue(),'');
 assert.equal(await page.locator('#library').isVisible(),true);
 console.log('PASS: reader Home clears search and preserves saved progress');
 const savedCfi=await page.evaluate(()=>fixture.remote['1:EPUB'].position.cfi);
 await page.getByRole('button',{name:'느리게 읽는 마음 읽기',exact:true}).click();await page.locator('#busy').waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].position.cfi),savedCfi);console.log('PASS: EPUB position sync and reopen');
 await page.locator('#close-reader').click();await page.getByRole('button',{name:'PDF 렌더링 검증 읽기',exact:true}).click();
 await page.locator('#viewer canvas').waitFor();await page.locator('#busy').waitFor({state:'hidden'});
 await page.locator('#tts-toggle').click();await page.locator('#tts-start').click();await page.locator('#busy').waitFor({state:'hidden'});await page.waitForFunction(()=>fixture.speech.status==='playing');
 assert.deepEqual(await page.evaluate(()=>[...new Set(fixture.speechSegments.map(s=>s.position.page))]),[1,2,3]);
 await page.locator('#tts-stop').click();await page.waitForFunction(()=>fixture.speech.status==='stopped');await page.locator('#tts-toggle').click();await page.waitForTimeout(250);
 console.log('PASS: PDF TTS extracts text from the current page through the final page');
 const pdfBox=await page.locator('#viewer').boundingBox();await page.mouse.click(pdfBox.x+pdfBox.width-10,pdfBox.y+100);
 await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 await page.waitForFunction(()=>fixture.local.positions?.['test-pdf:PDF']?.position?.page===2);
 await page.locator('#viewer').evaluate(e=>{
  const make=x=>new Touch({identifier:1,target:e,clientX:x,screenX:x,clientY:180,screenY:180});
  e.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,changedTouches:[make(600)],touches:[make(600)]}));
  e.dispatchEvent(new TouchEvent('touchend',{bubbles:true,changedTouches:[make(100)],touches:[]}));
 });
 await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 await page.waitForFunction(()=>fixture.local.positions['test-pdf:PDF'].position.page===3);
 await page.locator('#prev-page').click();await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 console.log('PASS: PDF edge taps and horizontal swipes turn pages');
 await page.screenshot({path:'work/reader-previews/07-pdf-rendered.png',fullPage:true});console.log('PASS: real PDF worker/canvas, page turning');
 await page.locator('#reader-settings').click();await page.locator('#pdf-zoom').selectOption('2');
 await page.waitForTimeout(300);await page.locator('#viewer').evaluate(e=>e.scrollTop=250);
 await page.waitForFunction(()=>fixture.local.positions['test-pdf:PDF'].position.y>0);console.log('PASS: PDF zoom and scroll position');
 await page.locator('#close-reader').click();await page.waitForFunction(()=>fixture.remote['2:PDF']?.revision>=1);
 await page.evaluate(()=>{fixture.offline=true;window.dispatchEvent(new Event('offline'))});
 await page.getByRole('button',{name:'느리게 읽는 마음 읽기',exact:true}).click();await page.locator('#busy').waitFor({state:'hidden'});
 await next();await page.waitForFunction(()=>fixture.local.positions['test-epub:EPUB'].dirty);console.log('PASS: offline cached EPUB reading and queued position');
 await page.evaluate(()=>{fixture.offline=false;window.dispatchEvent(new Event('online'))});
 await page.waitForFunction(()=>!fixture.local.positions['test-epub:EPUB'].dirty);console.log('PASS: pending position uploads on reconnect');
 await page.evaluate(()=>{fixture.offline=true;window.dispatchEvent(new Event('offline'))});
 await next();await page.waitForFunction(()=>fixture.local.positions['test-epub:EPUB'].dirty);
 await page.evaluate(cfi=>{fixture.remote['1:EPUB'].revision+=1;fixture.remote['1:EPUB'].position={cfi,percentage:.2};fixture.offline=false;window.dispatchEvent(new Event('online'))},savedCfi);
 await page.locator('#conflict').waitFor({state:'visible'});await page.locator('#remote-choice').click();
 await page.waitForFunction(()=>!fixture.local.positions['test-epub:EPUB'].dirty);console.log('PASS: divergent devices show position choice');
 await page.evaluate(()=>{fixture.remote['1:EPUB'].revision+=1;fixture.remote['1:EPUB'].position={cfi:'epubcfi(/6/4!/4/2/1:0)',percentage:.5};document.dispatchEvent(new Event('visibilitychange'))});
 await page.waitForFunction(()=>fixture.local.positions['test-epub:EPUB'].revision===fixture.remote['1:EPUB'].revision);
 await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].dirty),false);
 console.log('PASS: resuming restores server position without writing a new position');
 await page.locator('#close-reader').click();
 await page.waitForFunction(()=>!document.getElementById('home-button').disabled);
 const searchBefore=await page.evaluate(()=>fixture.calls.filter(c=>c.includes('books?')).length);
 await page.locator('#search-form').evaluate(form=>{for(let i=0;i<10;i++)form.requestSubmit()});
 await page.waitForFunction(n=>fixture.calls.filter(c=>c.includes('books?')).length>n,searchBefore);
 await page.waitForTimeout(100);
 assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.includes('books?')).length),searchBefore+1);
 console.log('PASS: repeated simultaneous search submissions send one request');
 await page.evaluate(()=>fixture.denyApi=true);
 await page.locator('#search-form').evaluate(form=>form.requestSubmit());
 await page.waitForFunction(()=>document.getElementById('connection-status').textContent.includes('403'));
 const pausedCount=await page.evaluate(()=>fixture.calls.length);
 await page.evaluate(()=>{for(let i=0;i<5;i++){fixture.ticks.forEach(fn=>fn());window.dispatchEvent(new Event('online'));document.dispatchEvent(new Event('visibilitychange'))}});
 await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>fixture.calls.length),pausedCount);
 console.log('PASS: 403 stops polling, reconnect events and background requests');
 await page.getByRole('button',{name:'설정',exact:true}).click();await page.locator('#home-button').click();
 await page.waitForFunction(()=>!document.getElementById('home-button').disabled);
 assert.equal(await page.evaluate(()=>fixture.calls.length),pausedCount);
 console.log('PASS: Home still works while 403-paused without sending requests');
 await page.evaluate(()=>fixture.denyApi=false);await page.locator('#refresh').click();
 await page.waitForFunction(()=>document.getElementById('connection-status').textContent.includes('연결됨'));
 assert.ok(await page.evaluate(()=>fixture.calls.length)>pausedCount);
 console.log('PASS: only explicit retry resumes requests after a 403');
 const positionBeforeHome=await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].position);
 await page.getByRole('button',{name:'설정',exact:true}).click();
 await page.locator('#home-button').click();
 await page.waitForFunction(()=>document.getElementById('settings').hidden&&document.querySelector('[data-tab=all]').classList.contains('selected'));
 assert.deepEqual(await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].position),positionBeforeHome);
 console.log('PASS: library Home returns from settings without changing reading position');
 await page.waitForFunction(()=>!document.getElementById('home-button').disabled);
 const savedPositions=await page.evaluate(()=>JSON.stringify(fixture.local.positions));
 const savedCache=await page.evaluate(()=>JSON.stringify(fixture.cache));
 await page.evaluate(()=>fixture.denyApi=401);await page.locator('#search-form').evaluate(form=>form.requestSubmit());
 await page.waitForFunction(()=>document.getElementById('connection-status').textContent.includes('401'));
 const authPausedCount=await page.evaluate(()=>fixture.calls.length);
 await page.evaluate(()=>{fixture.ticks.forEach(fn=>fn());window.dispatchEvent(new Event('online'));document.dispatchEvent(new Event('visibilitychange'))});
 await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>fixture.calls.length),authPausedCount);
 await page.locator('#refresh').click();await page.locator('#login').waitFor({state:'visible'});
 assert.equal(await page.evaluate(()=>fixture.calls.length),authPausedCount);
 await page.locator('#login-form input[name=password]').fill('synthetic test password');
 await page.locator('#login-form button[type=submit]').click();await page.locator('#library').waitFor({state:'visible'});
 await page.locator('#busy').waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>JSON.stringify(fixture.local.positions)),savedPositions);
 assert.equal(await page.evaluate(()=>JSON.stringify(fixture.cache)),savedCache);
 console.log('PASS: 401 pauses requests and explicit re-login preserves local books and positions');
 await page.getByRole('button',{name:'설정',exact:true}).click();await page.locator('#eink-toggle').check();
 assert.equal(await page.locator('#animation-toggle').isDisabled(),true);
 console.log('PASS: E Ink mode disables page animation');
 await page.locator('#eink-toggle').uncheck();await page.locator('#animation-toggle').check();
 await page.locator('#page-effect').selectOption('paper');await page.locator('#dark-toggle').check();
 await page.waitForFunction(()=>fixture.local.settings?.dark===true&&fixture.local.settings?.pageEffect==='paper');
 assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).backgroundColor),'rgb(0, 0, 0)');
 await page.locator('#home-button').click();await page.waitForFunction(()=>!document.getElementById('home-button').disabled);
 await page.getByRole('button',{name:'느리게 읽는 마음 읽기',exact:true}).click();await page.locator('#busy').waitFor({state:'hidden'});
 assert.equal(await page.frameLocator('#viewer iframe').locator('body').evaluate(e=>getComputedStyle(e).color),'rgb(255, 255, 255)');
 assert.equal(await page.frameLocator('#viewer iframe').locator('body').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(0, 0, 0)');
 await page.locator('#toast').waitFor({state:'hidden'});
 await page.screenshot({path:'work/reader-previews/08-dark-epub.png',fullPage:true});
 const snapshotUrl='data:image/png;base64,'+(await page.locator('#viewer').screenshot()).toString('base64');
 const exactCover=await page.evaluate(async source=>{
  const image=new Image();image.src=source;await image.decode();const {createCurl}=await import('https://appassets.androidplatform.net/assets/page-curl.mjs');
  const reference=document.createElement('canvas');reference.width=image.width;reference.height=image.height;reference.getContext('2d').drawImage(image,0,0);
  const expected=reference.getContext('2d').getImageData(0,0,image.width,image.height).data;
  const curl=createCurl(document.getElementById('viewer'),image,1,true,{hold:true});curl.update(.5);
  const actual=curl.canvas.getContext('2d').getImageData(0,0,image.width,image.height).data;
  const exact=curl.canvas.width===image.width&&curl.canvas.height===image.height&&expected.every((v,i)=>v===actual[i]);curl.dispose();return exact;
 },snapshotUrl);assert.equal(exactCover,true,'held cover must preserve source pixels without vertical resampling');
 await page.evaluate(()=>{fixture.inspectCover=true;fixture.frameChecks=[];fixture.coverAtSave=[];fixture.inspectCfi=fixture.local.positions['test-epub:EPUB'].position.cfi;});
 await page.locator('#next-page').click();await page.locator('.page-curl').waitFor({state:'visible'});
 await page.screenshot({path:'work/reader-previews/09-page-curl.png',fullPage:true});
 await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');assert.equal(await page.locator('.page-curl').count(),0);
 const coverOrder=await page.evaluate(()=>({frames:fixture.frameChecks,saves:fixture.coverAtSave}));
 assert.ok(coverOrder.frames.length>=2);assert.ok(coverOrder.frames.every(f=>f.held==='true'));assert.ok(coverOrder.saves.length>0&&coverOrder.saves.every(Boolean));
 await page.evaluate(()=>fixture.inspectCover=false);console.log('PASS: identical pixel cover is held before and during page replacement, then animated');
 await page.locator('#prev-page').click();await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 const beforeDrag=await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].position.cfi);
 const dragEvent=async(type,x)=>page.locator('#viewer').evaluate((e,{type,x})=>{
  const touch=new Touch({identifier:5,target:e,clientX:x,screenX:x,clientY:300,screenY:300});
  e.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,changedTouches:[touch],touches:type==='touchend'||type==='touchcancel'?[]:[touch]}));
 },{type,x});
 await dragEvent('touchstart',650);await dragEvent('touchmove',500);
 await page.locator('.page-curl').waitFor({state:'visible'});
 const held=Number(await page.locator('.page-curl').getAttribute('data-progress'));await page.waitForTimeout(200);
 assert.equal(Number(await page.locator('.page-curl').getAttribute('data-progress')),held);
 await dragEvent('touchend',500);await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 assert.equal(await page.evaluate(()=>fixture.local.positions['test-epub:EPUB'].position.cfi),beforeDrag);
 await dragEvent('touchstart',650);await dragEvent('touchmove',120);await page.locator('.page-curl').waitFor({state:'visible'});
 await page.screenshot({path:'work/reader-previews/11-curl-drag.png',fullPage:true});
 await dragEvent('touchend',120);await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');
 await page.waitForFunction(cfi=>fixture.local.positions['test-epub:EPUB'].position.cfi!==cfi,beforeDrag);
 console.log('PASS: EPUB curl holds with finger, short drag cancels without saving, long drag commits');
 await page.locator('#reader-settings').click();await page.locator('#reader-dark-toggle').uncheck();
 assert.equal(await page.frameLocator('#viewer iframe').locator('body').evaluate(e=>getComputedStyle(e).color),'rgb(17, 17, 17)');
 await page.locator('#reader-dark-toggle').check();
 await page.locator('#close-reader').click();await page.getByRole('button',{name:'PDF 렌더링 검증 읽기',exact:true}).click();await page.locator('#busy').waitFor({state:'hidden'});
 const pdfInitialPage=await page.locator('#page-number').inputValue();const pdfHeight=await page.locator('#viewer').evaluate(e=>e.clientHeight);
 await centerTap();await page.waitForTimeout(350);
 assert.equal(await page.locator('#close-reader').isVisible(),false);
 assert.ok(await page.locator('#viewer').evaluate(e=>Math.abs(e.clientHeight-innerHeight)<2));
 assert.ok(await page.locator('#viewer canvas').evaluate(e=>Math.abs(e.getBoundingClientRect().width-innerWidth)<2));
 await page.locator('#reading .fullscreen-progress').waitFor({state:'visible'});
 assert.match(await page.locator('#reading .fullscreen-progress').innerText(),/\d+ \/ \d+/);
 await page.screenshot({path:'work/reader-previews/pdf-fullscreen.png'});
 await centerTap();await page.waitForTimeout(350);
 assert.equal(await page.locator('#close-reader').isVisible(),true);
 assert.ok(Math.abs(await page.locator('#viewer').evaluate(e=>e.clientHeight)-pdfHeight)<=3);
 assert.equal(await page.locator('#page-number').inputValue(),pdfInitialPage);
 await page.locator('#reader-settings').click();await page.locator('#pdf-zoom').selectOption('2');await page.waitForTimeout(250);
 await centerTap();assert.equal(await page.locator('#close-reader').isVisible(),false);
 await centerTap();assert.equal(await page.locator('#close-reader').isVisible(),true);
 await page.locator('#reader-settings').click();await page.locator('#pdf-zoom').selectOption('1');await page.locator('#reader-settings').click();await page.waitForTimeout(250);
 console.log('PASS: PDF normal/zoomed center toggle, full width canvas, restored layout and page');
 assert.ok((await page.locator('#viewer canvas').evaluate(e=>getComputedStyle(e).filter)).includes('invert(1)'));
 await page.locator('#page-number').fill('2');await page.locator('#page-form').evaluate(form=>form.requestSubmit());await page.waitForFunction(()=>document.querySelector('#page-number').value==='2');
 await dragEvent('touchstart',650);await dragEvent('touchmove',500);await page.locator('.page-curl').waitFor({state:'visible'});await dragEvent('touchcancel',500);
 await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');assert.equal(await page.locator('#page-number').inputValue(),'2');
 await dragEvent('touchstart',650);await dragEvent('touchmove',120);await page.locator('.page-curl').waitFor({state:'visible'});await dragEvent('touchend',120);
 await page.waitForFunction(()=>document.getElementById('viewer').getAttribute('aria-busy')!=='true');assert.equal(await page.locator('#page-number').inputValue(),'3');
 console.log('PASS: PDF curl touchcancel restores original page, completed drag saves next page');
 await page.screenshot({path:'work/reader-previews/10-dark-pdf.png',fullPage:true});
 await page.locator('#close-reader').click();await page.getByRole('button',{name:'설정',exact:true}).click();await page.locator('#reauth-button').click();
 await page.locator('#login-form input[name=password]').fill('synthetic test password');await page.locator('#login-form button[type=submit]').click();await page.locator('#busy').waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark');
 console.log('PASS: dark EPUB/PDF theme, live switch, retained settings after re-login, paper curl lifecycle');
 await page.getByRole('button',{name:'설정',exact:true}).click();await page.locator('#reauth-button').click();await page.locator('#login').waitFor({state:'visible'});
 await page.evaluate(()=>{
  const keys=[];for(let i=1;i<=7;i++){
   const b={...fixture.books[0],id:100+i,uuid:'recent-'+i,title:'최근 읽던 책 '+i,authors:['검증용 예시 도서'],lastReadAt:Date.now()+i};fixture.books.push(b);
   const key=b.uuid+':EPUB';keys.unshift(key);fixture.local.opened[key]={...b,format:'EPUB',cacheKey:b.uuid+'.epub'};fixture.local.positions[key]={bookId:b.id,format:'EPUB',fingerprint:b.fingerprints.EPUB,position:null,revision:0,dirty:false};
  }fixture.local.recentKeys=keys.slice(0,1);
 });
 await page.locator('#login-form input[name=password]').fill('synthetic test password');await page.locator('#login-form button[type=submit]').click();await page.locator('#busy').waitFor({state:'hidden'});
 await page.locator('#home-button').click();await page.waitForFunction(()=>!document.getElementById('home-button').disabled);
 assert.equal(await page.locator('.recent-book').count(),5);
 assert.deepEqual(await page.locator('.recent-detail strong').allTextContents(),[7,6,5,4,3].map(i=>'최근 읽던 책 '+i));
 await page.getByRole('button',{name:'최근 읽던 책 4 이어 읽기',exact:true}).click();await page.locator('#busy').waitFor({state:'hidden'});assert.equal(await page.locator('#reader-title').innerText(),'최근 읽던 책 4');
 await page.locator('#close-reader').click();await page.locator('#library').waitFor({state:'visible'});await page.waitForFunction(()=>!document.getElementById('home-button').disabled);assert.equal(await page.locator('.recent-detail strong').first().innerText(),'최근 읽던 책 4');
 await page.setViewportSize({width:412,height:915});await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'work/reader-previews/12-recent-five.png',fullPage:false});
 console.log('PASS: five recent books survive login, open the selected book and reorder after reading');
 await page.evaluate(()=>{
  fixture.enableRecent=true;const b={...fixture.books[0],id:800,uuid:'server-only',title:'다른 기기에서 읽던 책'};
  fixture.serverRecent=[{book:b,format:'EPUB',progress:{position:{cfi:'epubcfi(/6/2!/4/2/1:0)',percentage:0.2},revision:3,updatedAt:Date.now()+10000,fingerprint:b.fingerprints.EPUB}}];
 });
 await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelector('.recent-detail strong')?.textContent==='다른 기기에서 읽던 책');
 assert.equal(await page.evaluate(()=>fixture.local.positions['server-only:EPUB'].revision),3);
 assert.equal(await page.locator('.recent-book').count(),5);
 console.log('PASS: server-only book outside catalog appears after refresh with its saved position');
 assert.deepEqual(errors,[]);console.log('PASS: no uncaught browser errors');
 await page.unrouteAll({behavior:'wait'});await browser.close();server.close();
})().catch(async e=>{console.error(e);if(globalThis.testPage){console.log(await testPage.locator('body').innerText());await testPage.screenshot({path:'work/reader-previews/failure.png',fullPage:true})}server.close();process.exit(1)});
