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
  await page.addInitScript(()=>{localStorage.setItem('booknest:release-notes','0.1.22');});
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
      else if(a.path.endsWith('/read-progress')){const target=[f.book,...(f.extraBooks||[])].find(b=>a.path===`api/v1/books/${b.id}/read-progress`);target.readProgress={...a.body,lastModified:new Date().toISOString()};data={status:204,body:{}};}
      else if(/^api\/v1\/books\/[^/?]+$/.test(a.path))data={status:f.failNextBook&&a.path==='api/v1/books/b2'?500:200,body:[f.book,...(f.extraBooks||[])].find(b=>a.path===`api/v1/books/${b.id}`)};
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
 for(const [c,k,last,expected] of [[false,false,'comics','library'],[true,false,'comics','library'],[false,true,'library','comics'],[true,true,'comics','comics'],[true,true,'library','library']]){
  const {page,context}=await open(c,k,last);assert.equal(await page.evaluate(()=>document.documentElement.dataset.service),expected);
  if(!c)assert.equal(await page.evaluate(()=>fixture.calls.some(c=>['bootstrap','api'].includes(c.op))),false,'Komga-only startup must never probe Calibre');
  if(!k)assert.equal(await page.evaluate(()=>fixture.calls.some(c=>c.op==='komgaApi')),false);
  await context.close();
 }
 console.log('PASS: all five startup combinations, one service needs no login/probes to the other');
 const jump=await open(false,true);
 await jump.page.locator('#komga-reading').click();await jump.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 await jump.page.locator('.comic-card').first().click();await jump.page.waitForFunction(()=>!document.getElementById('comic-reader').hidden&&document.getElementById('comic-page-loading').hidden);
 const center=async()=>{const r=await jump.page.locator('#comic-viewer').boundingBox();await jump.page.mouse.click(r.x+r.width/2,r.y+r.height/2);};
 const comicHeight=await jump.page.locator('#comic-viewer').evaluate(e=>e.clientHeight);
 await center();assert.equal(await jump.page.locator('#comic-close').isVisible(),false);assert.equal(await jump.page.locator('#comic-next').isVisible(),false);
 assert.ok(await jump.page.locator('#comic-viewer').evaluate(e=>Math.abs(e.clientHeight-innerHeight)<2));
 assert.equal(await jump.page.locator('#comic-page').inputValue(),'2');
 await jump.page.screenshot({path:'work/reader-previews/comic-fullscreen.png'});
 await center();assert.equal(await jump.page.locator('#comic-close').isVisible(),true);
 assert.equal(await jump.page.locator('#comic-viewer').evaluate(e=>e.clientHeight),comicHeight);
 await jump.page.locator('#comic-zoom').selectOption('200');await center();assert.equal(await jump.page.locator('#comic-close').isVisible(),false);await center();assert.equal(await jump.page.locator('#comic-close').isVisible(),true);
 await jump.page.locator('#comic-zoom').selectOption('fit');
 assert.ok(await jump.page.evaluate(()=>fixture.calls.some(c=>c.op==='readerFullscreen'&&c.args.hidden===true)));
 console.log('PASS: comic fit/zoom center toggle, entire viewport, same page, native fullscreen request');
 await jump.page.locator('#comic-next').click();await jump.page.waitForFunction(()=>!document.getElementById('comic-reader').hidden&&document.getElementById('comic-page').value==='3'&&document.getElementById('comic-page-loading').hidden);
 await jump.page.evaluate(()=>{fixture.failSeries=true;});
 await jump.page.locator('#comic-series').click();await jump.page.waitForFunction(()=>!document.getElementById('comic-series').disabled);
 assert.equal(await jump.page.locator('#comic-reader').isVisible(),true);assert.match(await jump.page.locator('#comic-status').innerText(),/HTTP 500/);
 await jump.page.evaluate(()=>{fixture.failSeries=false;});
 await jump.page.locator('#comic-series').click();await jump.page.waitForFunction(()=>document.getElementById('comic-reader').hidden&&!document.getElementById('komga-refresh').disabled);
 assert.equal(await jump.page.locator('#komga-heading').innerText(),'테스트 만화');
 assert.equal(await jump.page.evaluate(()=>fixture.book.readProgress.page),3);
 assert.equal(await jump.page.locator('#komga-search').inputValue(),'');
 assert.ok(await jump.page.evaluate(()=>fixture.calls.some(c=>c.op==='komgaApi'&&c.args.path.startsWith('api/v1/series/s1/books?')&&new URL(c.args.path,'https://fixture/').searchParams.get('sort')==='metadata.numberSort,asc'&&!c.args.path.includes('read_status'))));
 await jump.page.locator('.comic-card').first().click();await jump.page.waitForFunction(()=>!document.getElementById('comic-reader').hidden&&document.getElementById('comic-page').value==='3'&&document.getElementById('comic-page-loading').hidden);
 await jump.page.setViewportSize({width:320,height:740});
 assert.ok(await jump.page.locator('#comic-series').evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height>=40;}));
 await jump.page.locator('#comic-close').click();await jump.page.waitForFunction(()=>document.getElementById('comic-reader').hidden&&!document.getElementById('komga-refresh').disabled);
 await jump.page.locator('#komga-latest').click();await jump.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 await jump.page.locator('.comic-card').first().click();await jump.page.waitForFunction(()=>!document.getElementById('comic-reader').hidden&&document.getElementById('comic-page-loading').hidden);
 await jump.page.locator('#comic-series').click();await jump.page.waitForFunction(()=>document.getElementById('comic-reader').hidden&&!document.getElementById('komga-refresh').disabled);
 assert.equal(await jump.page.locator('#komga-heading').innerText(),'테스트 만화');
 console.log('PASS: reading/latest to parent series, numeric full-volume list, saved page, recoverable lookup error and small-screen button');
 await jump.context.close();
 const volumes=await open(false,true);
 await volumes.page.evaluate(()=>{fixture.extraBooks=[{...structuredClone(fixture.book),id:'b2',metadata:{title:'만화 2권'},readProgress:{page:1,completed:false,lastModified:'2019-01-01T00:00:00Z'}}];});
 await volumes.page.locator('#komga-reading').click();await volumes.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 await volumes.page.locator('.comic-card').first().click();await volumes.page.waitForFunction(()=>document.getElementById('comic-page-loading').hidden&&!document.getElementById('comic-reader').hidden);
 await volumes.page.locator('#comic-spread-mode').selectOption('two');await volumes.page.waitForFunction(()=>document.getElementById('comic-page-loading').hidden);
 await volumes.page.locator('#comic-next').click();await volumes.page.waitForFunction(()=>document.getElementById('comic-page').value==='4'&&document.getElementById('comic-page-loading').hidden);
 const toggle=volumes.page.locator('#comic-reader [data-fullscreen-progress]');
 await toggle.uncheck();assert.equal(await volumes.page.locator('#reader-options [data-fullscreen-progress]').isChecked(),false);
 await toggle.check();
 const rect=await volumes.page.locator('#comic-viewer').boundingBox();await volumes.page.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2);
 await volumes.page.locator('#comic-reader .fullscreen-progress').waitFor({state:'visible'});
 await volumes.page.evaluate(()=>{fixture.failNextBook=true;return window.booknestTurn(1);});
 assert.match(await volumes.page.locator('#comic-title').innerText(),/만화 1권/);
 assert.equal(await volumes.page.locator('#comic-page').inputValue(),'4');
 await volumes.page.evaluate(()=>{fixture.failNextBook=false;return window.booknestTurn(1);});
 await volumes.page.waitForFunction(()=>document.getElementById('comic-title').textContent.includes('만화 2권')&&document.getElementById('comic-page-loading').hidden);
 assert.equal(await volumes.page.locator('#comic-page').inputValue(),'1');
 assert.equal(await volumes.page.locator('#comic-close').isVisible(),false);
 assert.match(await volumes.page.locator('#comic-reader .fullscreen-progress').innerText(),/1 \/ 4/);
 await volumes.page.waitForFunction(()=>fixture.book.readProgress.completed);
 await volumes.page.evaluate(()=>window.booknestTurn(1));await volumes.page.waitForFunction(()=>document.getElementById('comic-page').value==='3'&&document.getElementById('comic-page-loading').hidden);
 await volumes.page.evaluate(()=>window.booknestTurn(1));await volumes.page.waitForFunction(()=>document.getElementById('comic-status').textContent.includes('마지막 권'));
 assert.match(await volumes.page.locator('#comic-title').innerText(),/만화 2권/);
 await volumes.page.mouse.click(rect.x+rect.width/2,rect.y+rect.height/2);await toggle.uncheck();
 await volumes.page.reload();await volumes.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 assert.equal(await volumes.page.locator('#comic-reader [data-fullscreen-progress]').isChecked(),false);
 console.log('PASS: next volume, final spread, first page, completion sync, fullscreen preservation and shared persistent progress option');
 await volumes.context.close();
 const {page,context}=await open(false,false);
 await page.locator('#service-comics').click();assert.equal(await page.locator('#komga-login-form').isVisible(),true);assert.equal(await page.locator('#login-form').isVisible(),false);
 await page.locator('#komga-login-form input[name=username]').fill('comic@test');await page.locator('#komga-login-form input[name=password]').fill('synthetic');await page.locator('#komga-login-form button[type=submit]').click();
 await page.getByRole('button',{name:'테스트 만화 시리즈 열기',exact:true}).waitFor();assert.equal(await page.evaluate(()=>fixture.calibre),false);
 await page.getByRole('button',{name:'테스트 만화 시리즈 열기',exact:true}).click();await page.getByRole('button',{name:'만화 1권 읽기',exact:true}).click();
 await page.locator('#comic-reader').waitFor({state:'visible'});await page.waitForFunction(()=>document.getElementById('comic-page-loading').hidden);
 assert.equal(await page.locator('#comic-page').inputValue(),'2');await page.locator('#comic-next').click();await page.waitForFunction(()=>document.getElementById('comic-page').value==='3');
 await page.waitForFunction(()=>fixture.book.readProgress.page===3);
 assert.equal(await page.locator('#service-tabs').isVisible(),false);
 await page.locator('#comic-spread-mode').selectOption('two');await page.waitForFunction(()=>!document.getElementById('comic-image-second').hidden&&document.getElementById('comic-page-loading').hidden);
 assert.equal(await page.locator('#comic-page').inputValue(),'3');assert.equal(await page.locator('#comic-next').isDisabled(),false);
 await page.locator('#comic-prev').click();await page.waitForFunction(()=>document.getElementById('comic-page').value==='1');
 await page.locator('#comic-next').click();await page.waitForFunction(()=>document.getElementById('comic-page').value==='3');
 await page.locator('#comic-direction').selectOption('rtl');
 const boxes=await page.locator('#comic-spread').evaluate(e=>[...e.querySelectorAll('img')].map(i=>i.getBoundingClientRect().left));assert.ok(boxes[1]<boxes[0]);
 await page.locator('#comic-direction').selectOption('ltr');await page.locator('#comic-spread-mode').selectOption('auto');
 await page.setViewportSize({width:1000,height:750});await page.waitForFunction(()=>!document.getElementById('comic-image-second').hidden&&document.getElementById('comic-page-loading').hidden);
 const geometry=await page.locator('#comic-spread').evaluate(e=>({width:e.clientWidth,pages:[...e.querySelectorAll('img')].map(i=>({width:i.clientWidth,height:i.clientHeight}))}));assert.ok(geometry.pages.every(i=>i.width<=geometry.width/2+1));
 await page.setViewportSize({width:412,height:915});await page.waitForFunction(()=>document.getElementById('comic-image-second').hidden&&document.getElementById('comic-page-loading').hidden);
 assert.equal(await page.locator('#comic-page').inputValue(),'3');console.log('PASS: dual-page navigation, RTL placement, tablet auto spread and folding preserve current page');
 await page.locator('#comic-close').click();await page.locator('#comic-reader').waitFor({state:'hidden'});
 assert.equal(await page.locator('#service-tabs').isVisible(),true);
 console.log('PASS: separate Komga login, series/books, resumed page and PATCH progress sync');
 await page.locator('#komga-search').fill('삼국지');await page.locator('#komga-search-form').evaluate(f=>f.requestSubmit());await page.waitForTimeout(100);
 assert.ok(await page.evaluate(()=>fixture.calls.some(c=>c.op==='komgaApi'&&decodeURIComponent(c.args.path).includes('삼국지'))));
 await page.locator('#service-library').click();assert.equal(await page.locator('#login-form').isVisible(),true);
 await page.locator('#login-form input[name=username]').fill('reader');await page.locator('#login-form input[name=password]').fill('synthetic');await page.locator('#login-form button[type=submit]').click();await page.locator('#busy').waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>fixture.calibre&&fixture.komga),true);
 await page.locator('#service-comics').click();await page.locator('#komga-disconnect').click();await page.locator('#comic-confirm-yes').click();await page.locator('#komga-login-form').waitFor({state:'visible'});
 assert.equal(await page.evaluate(()=>fixture.calibre),true);assert.equal(await page.evaluate(()=>fixture.komga),false);
 console.log('PASS: search, inactive tab login screen, both accounts and Komga-only logout');
 const categories=await open(false,true);
 await categories.page.locator('#komga-category').selectOption('library:end');await categories.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 assert.deepEqual(await categories.page.locator('.comic-card strong').allTextContents(),['테스트 만화']);
 await categories.page.locator('#komga-search').fill('삼국지');await categories.page.locator('#komga-search-form').evaluate(f=>f.requestSubmit());await categories.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 assert.ok(await categories.page.evaluate(()=>fixture.calls.some(c=>c.op==='komgaApi'&&c.args.path.includes('library_id=end')&&decodeURIComponent(c.args.path).includes('삼국지'))));
 await categories.page.locator('#komga-category').selectOption('collection:favorites');await categories.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 assert.deepEqual(await categories.page.locator('.comic-card strong').allTextContents(),['연재 예시']);
 await categories.page.locator('#komga-reading').click();await categories.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 assert.ok(await categories.page.evaluate(()=>fixture.calls.some(c=>c.op==='komgaApi'&&c.args.method==='POST'&&c.args.body.condition.allOf[1].readStatus.value==='IN_PROGRESS')));
 await categories.page.locator('#komga-category').selectOption('library:end');await categories.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 await categories.page.locator('#komga-renew').click();await categories.page.locator('#komga-login-form input[name=username]').fill('other@test');
 await categories.page.evaluate(()=>{fixture.libraries=[{id:'safe',name:'일반 계정 서재'}];fixture.comicState={pending:{}};});
 await categories.page.locator('#komga-login-form input[name=password]').fill('synthetic');await categories.page.locator('#komga-login-form button[type=submit]').click();
 await categories.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled&&document.getElementById('komga-category').options.length===3);
 assert.equal(await categories.page.locator('#komga-category').textContent(),'전체 분류일반 계정 서재추천 컬렉션');
 assert.equal(await categories.page.locator('#komga-category').inputValue(),'');
 console.log('PASS: server categories, scoped search, collection reading and no category leak after account change');
 await categories.context.close();
 await context.close();
 const prefs=await open(false,false);await prefs.page.locator('#service-comics').click();
 await prefs.page.locator('#komga-login-form input[name=username]').fill('saved@test');await prefs.page.locator('#komga-login-form input[name=password]').fill('saved fixture password');await prefs.page.locator('#komga-remember-password').check();await prefs.page.locator('#komga-login-form button[type=submit]').click();
 await prefs.page.getByRole('button',{name:'테스트 만화 시리즈 열기',exact:true}).waitFor();
 assert.equal(await prefs.page.locator('#komga-account').count(),0);
 assert.deepEqual(await prefs.page.locator('.comic-tabs button').allTextContents(),['전체 시리즈','최근 업데이트','시리즈 업데이트','읽고 있는 만화']);
 for(const [button,sort,path] of [['komga-latest','createdDate,desc','api/v1/books'],['komga-updated','lastModifiedDate,desc','api/v1/series'],['komga-reading','readProgress.lastModified,desc','api/v1/books']]){
  await prefs.page.locator('#'+button).click();await prefs.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
  assert.ok(await prefs.page.evaluate(({sort,path})=>fixture.calls.some(c=>c.op==='komgaApi'&&c.args.path.startsWith(path+'?')&&new URL(c.args.path,'https://fixture/').searchParams.get('sort')===sort),{sort,path}));
 }
 await prefs.page.evaluate(()=>{fixture.book.readProgress.lastModified='2020-01-01T00:00:00Z';fixture.extraBooks=[{...fixture.book,id:'b2',metadata:{title:'다른 기기에서 읽은 만화'},readProgress:{page:2,lastModified:'2021-01-01T00:00:00Z'}}];});
 await prefs.page.locator('#komga-reading').click();await prefs.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 assert.equal(await prefs.page.locator('.comic-card strong').first().innerText(),'다른 기기에서 읽은 만화');
 await prefs.page.evaluate(()=>{fixture.book.readProgress.lastModified='2022-01-01T00:00:00Z';});await prefs.page.locator('#komga-refresh').click();await prefs.page.waitForFunction(()=>!document.getElementById('komga-refresh').disabled);
 assert.equal(await prefs.page.locator('.comic-card strong').first().innerText(),'만화 1권');console.log('PASS: another device server reading timestamp changes reorder the reading list');
 await prefs.page.locator('#komga-renew').click();await prefs.page.waitForFunction(()=>document.getElementById('komga-remember-password').checked);
 assert.equal(await prefs.page.locator('#komga-login-form input[name=password]').inputValue(),'saved fixture password');
 assert.equal(await prefs.page.locator('#komga-login-form input[name=password]').getAttribute('type'),'password');
 await prefs.page.evaluate(()=>{fixture.delayRemember=true;});await prefs.page.locator('#komga-renew').click();await prefs.page.locator('#komga-login-form input[name=username]').fill('different@test');await prefs.page.waitForTimeout(350);assert.equal(await prefs.page.locator('#komga-login-form input[name=username]').inputValue(),'different@test');assert.equal(await prefs.page.locator('#komga-login-form input[name=password]').inputValue(),'');
 await prefs.page.locator('#komga-login-form input[name=server]').fill('https://different.test/');assert.equal(await prefs.page.locator('#komga-login-form input[name=password]').inputValue(),'');
 await prefs.page.locator('#komga-forget-password').click();assert.equal(await prefs.page.evaluate(()=>fixture.remembered),null);
 console.log('PASS: optional credential autofill/deletion, hidden account/server, four menus and server recent sort');
 await prefs.context.close();
 const auth=await open(false,true);
 await auth.page.evaluate(()=>fixture.paused=401);await auth.page.locator('#komga-refresh').click();await auth.page.waitForTimeout(200);
 const count=await auth.page.evaluate(()=>fixture.calls.filter(c=>c.op==='komgaApi').length);await auth.page.locator('#komga-refresh').click();await auth.page.waitForTimeout(200);
 assert.equal(await auth.page.evaluate(()=>fixture.calls.filter(c=>c.op==='komgaApi').length),count);
 assert.equal(await auth.page.locator('#komga-login-form').isVisible(),true);
 console.log('PASS: 401 stops automatic API requests and renewal stays local until explicit login');
 await auth.context.close();await browser.close();server.close();
})().catch(e=>{console.error(e);server.close();process.exit(1)});
