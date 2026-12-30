const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'../android/app/src/main/assets');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6uEAAAAASUVORK5CYII=','base64');
const server=http.createServer((req,res)=>{const file=path.join(root,new URL(req.url,'http://localhost').pathname);res.setHeader('Content-Type',file.endsWith('.css')?'text/css':file.endsWith('.js')||file.endsWith('.mjs')?'text/javascript':'text/html');fs.readFile(file,(e,data)=>{if(e){res.writeHead(404);res.end();}else res.end(data)});});
(async()=>{
 fs.mkdirSync('work/reader-previews',{recursive:true});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true});
 async function open(calibre,komga,last='library'){
  const context=await browser.newContext({viewport:{width:412,height:915}});const page=await context.newPage();
  page.on('pageerror',e=>{throw e});
  await page.route('https://appassets.androidplatform.net/**',async route=>{
   const url=new URL(route.request().url());if(url.pathname.startsWith('/komga/')){await route.fulfill({status:200,contentType:'image/png',body:png});return;}
   const response=await route.fetch({url:`http://127.0.0.1:${server.address().port}${url.pathname.replace(/^\/assets\//,'/')}`});await route.fulfill({response});
  });
  await page.addInitScript(()=>{if(!localStorage.getItem('test-release-flow'))localStorage.setItem('booknest:release-notes','0.1.20');});
 await page.addInitScript(({calibre,komga,last})=>{
   localStorage.setItem('booknest-service',last);
   const book={id:'b1',seriesId:'s1',name:'만화 1권',metadata:{title:'만화 1권'},seriesTitle:'테스트 만화',media:{status:'READY',pagesCount:4,mediaProfile:'DIVINA'},readProgress:{page:2,completed:false,lastModified:'2020-01-01T00:00:00Z'},fileHash:'first'};
   const f=window.fixture={calibre,komga,calls:[],local:{},comicState:{},paused:0,book,failPage:false};
   function restore(){return {server:'https://komga.test/',account:f.komga?'a'.repeat(64):'',user:{id:'user1',email:'comic@test'},paused:f.paused};}
   window.BookNestNative={postMessage:raw=>{const r=JSON.parse(raw),a=r.args||{};f.calls.push({op:r.op,args:a});let data;
    try{
     if(r.op==='restore')data={server:'https://calibre.test/',account:f.calibre?'calibre':'',user:{id:1,name:'reader'}};
     else if(r.op==='bootstrap'||r.op==='login'){if(r.op==='login')f.calibre=true;data={protocol:1,user:{id:1,name:'reader'},csrf:'fixture'};}
     else if(r.op==='stateGet')data=f.local;
     else if(r.op==='stateSet'){f.local=a;data=true;}
     else if(r.op==='cacheList')data=[];
     else if(r.op==='rememberedLogin')data={};
     else if(r.op==='api')data={status:200,body:{books:[],total:0,nextOffset:null}};
     else if(r.op==='komgaRestore')data=restore();
     else if(r.op==='komgaLogin'){f.komga=true;f.paused=0;f.remembered=a.rememberPassword?{server:a.server,username:a.username,password:a.password}:null;data=restore();}
     else if(r.op==='komgaRememberedLogin')data=f.remembered||{};
     else if(r.op==='komgaForgetPassword'){f.remembered=null;data=true;}
     else if(r.op==='komgaLogout'){f.komga=false;f.remembered=null;data=true;}
     else if(r.op==='komgaStateGet')data=f.comicState;
     else if(r.op==='komgaStateSet'){f.comicState=structuredClone(a);data=true;}
     else if(r.op==='komgaResume'){f.paused=0;data=true;}
     else if(r.op==='komgaApi'){
      if(f.paused)throw Error('[KOMGA_AUTH_401] Komga 로그인이 만료됐어요.');
      if(a.path==='api/v1/libraries')data={status:200,body:f.libraries||[{id:'end',name:'만화 (완결)'},{id:'run',name:'만화(연재)'},{id:'restricted',name:'제한 라이브러리'}]};
      else if(a.path.startsWith('api/v1/collections?'))data={status:200,body:{content:[{id:'favorites',name:'추천 컬렉션',seriesIds:['s2']}],last:true,totalPages:1}};
      else if(a.path.endsWith('/read-progress')){f.book.readProgress={...a.body,lastModified:new Date().toISOString()};data={status:204,body:{}};}
      else if(a.path==='api/v1/books/b1')data={status:200,body:f.book};
      else if(a.path==='api/v1/series/s1')data={status:f.failSeries?500:200,body:{id:'s1',metadata:{title:'테스트 만화'},booksCount:1}};
      else if(a.path.includes('/books')){let books=[f.book,...(f.extraBooks||[])];const sort=new URL(a.path,'https://fixture/').searchParams.get('sort');if(sort==='readProgress.lastModified,desc')books.sort((a,b)=>Date.parse(b.readProgress.lastModified)-Date.parse(a.readProgress.lastModified));data={status:200,body:{content:books,totalElements:books.length,last:true}};}
      else {const query=new URL(a.path,'https://fixture/').searchParams;let series=[{id:'s1',name:'테스트 만화',metadata:{title:'테스트 만화'},booksCount:1},{id:'s2',metadata:{title:'연재 예시'},booksCount:1}];
       if(query.get('library_id')==='end')series=series.slice(0,1);if(query.get('library_id')==='run'||query.get('collection_id'))series=series.slice(1);
       data={status:200,body:{content:series,totalElements:series.length,last:true}};}
     }else data=true;
     setTimeout(()=>BookNestNative.onmessage({data:JSON.stringify({id:r.id,data})}),r.op==='komgaRememberedLogin'&&f.delayRemember?250:0);
    }catch(e){setTimeout(()=>BookNestNative.onmessage({data:JSON.stringify({id:r.id,error:e.message})}),0);}
   }};
  },{calibre,komga,last});
  await page.goto('https://appassets.androidplatform.net/assets/index.html');await page.locator('#busy').waitFor({state:'hidden'});return {page,context};
 }

 for(const [c,k,last] of [[false,false,'library'],[true,false,'library'],[false,true,'comics'],[true,true,'comics']]){
  const {page,context}=await open(c,k,last);
  const button=page.locator('#home-theme-toggle');
  await button.waitFor({state:'visible'});
  assert.equal(await button.textContent(),'검정 배경으로');
  await button.click();
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  assert.equal(await button.getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(0, 0, 0)');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).color),'rgb(255, 255, 255)');
  await page.locator(last==='comics'?'#service-library':'#service-comics').click();
  assert.equal(await button.isVisible(),true);
  assert.equal(await button.textContent(),'흰 배경으로');
  await page.reload();await page.locator('#busy').waitFor({state:'hidden'});
  assert.equal(await button.textContent(),'흰 배경으로');
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'dark');
  if(!c)assert.equal(await page.evaluate(()=>fixture.calls.some(c=>c.op==='stateSet')),false);
  for(const width of [320,412,768]){
   await page.setViewportSize({width,height:915});
   const box=await button.boundingBox();
   assert.ok(box.x>=0&&box.x+box.width<=width&&box.height>=48);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }
  if(c&&k){
   await page.setViewportSize({width:412,height:915});
   await page.screenshot({path:'work/reader-previews/BookNest-0.1.18-comics-dark.png',fullPage:true});
   await page.locator('#service-library').click();
   await page.screenshot({path:'work/reader-previews/BookNest-0.1.18-library-dark.png',fullPage:true});
   await page.locator('[data-tab="settings"]').click();
   assert.equal(await page.locator('#dark-toggle').isChecked(),true);
   await page.locator('#dark-toggle').uncheck();
   await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
   assert.equal(await button.textContent(),'검정 배경으로');
  }else await button.click();
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).color),'rgb(0, 0, 0)');
  await page.reload();await page.locator('#busy').waitFor({state:'hidden'});
  assert.equal(await button.getAttribute('aria-pressed'),'false');
  console.log('PASS: theme, tab switch, restart, narrow screen; Calibre='+c+', Komga='+k);
  await context.close();
 }
 for(const [calibre,komga,last] of [[false,false,'library'],[true,false,'library'],[false,true,'comics'],[true,true,'comics']]){
  const {page,context}=await open(calibre,komga,last);
  await page.evaluate(()=>{localStorage.setItem('test-release-flow','yes');localStorage.setItem('booknest:release-notes','0.1.17');});await page.reload();await page.locator('#release-notes').waitFor();
  assert.equal(await page.locator('#release-notes').isVisible(),true);
  assert.match(await page.locator('#release-notes').innerText(),/0.1.18/);
  assert.match(await page.locator('#release-notes').innerText(),/가운데/);
  await page.reload();await page.locator('#release-notes').waitFor();
  if(calibre&&komga)await page.screenshot({path:'work/reader-previews/update-popup.png'});
  assert.equal(await page.evaluate(()=>localStorage.getItem('booknest:release-notes')),'0.1.17');
  await page.locator('#release-notes button').click();
  await page.waitForFunction(()=>localStorage.getItem('booknest:release-notes')==='0.1.18');
  await page.reload();await page.locator('#busy').waitFor({state:'hidden'});
  assert.equal(await page.locator('#release-notes').isVisible(),false);
  
  await context.close();
 }
 console.log('PASS: update notice, acknowledgement persistence, no repeat across all four account combinations');
 await browser.close();server.close();
})().catch(e=>{console.error(e);server.close();process.exit(1)});
