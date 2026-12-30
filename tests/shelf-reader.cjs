const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright-core');
fs.mkdirSync('work',{recursive:true});
const root=path.resolve(__dirname,'../android/app/src/main/assets');
const server=http.createServer((req,res)=>{const file=path.join(root,new URL(req.url,'http://localhost').pathname);res.setHeader('Content-Type',file.endsWith('.css')?'text/css':file.endsWith('.js')||file.endsWith('.mjs')?'text/javascript':'text/html');fs.readFile(file,(e,data)=>{if(e){res.writeHead(404);res.end();}else res.end(data);});});
(async()=>{
 fs.mkdirSync('work/reader-previews',{recursive:true});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:412,height:915}});
 await context.route('https://appassets.androidplatform.net/**',async route=>{const url=new URL(route.request().url());if(url.pathname.startsWith('/covers/')){await route.fulfill({status:404,body:''});return;}const response=await route.fetch({url:`http://127.0.0.1:${server.address().port}${url.pathname.replace(/^\/assets\//,'/')}`});await route.fulfill({response});});
 await context.addInitScript(()=>{localStorage.setItem('booknest:release-notes','0.1.22');});
 await context.addInitScript(()=>{
  const owner=localStorage.getItem('test-owner')||'a'.repeat(64),prefix='native:'+owner+':';
  const books=Array.from({length:240},(_,i)=>({id:i+1,uuid:'book-'+(i+1),title:(i%2===0?'양자 ':'')+'책 '+(i+1),authors:['예시 작가'],formats:['EPUB'],fingerprints:{EPUB:'a'.repeat(64)}}));
  const f=window.fixture={requests:[],extraFront:JSON.parse(localStorage.getItem('server-new-books')||'[]'),offline:localStorage.getItem('test-offline')==='yes'};
  window.BookNestNative={postMessage:raw=>{const r=JSON.parse(raw),a=r.args||{};let data;
   try{
    if(r.op==='restore')data={server:'https://calibre.test/',account:owner,user:{id:1,name:'fixture'}};
    else if(r.op==='bootstrap'){if(f.offline)throw Error('offline');data={protocol:1,user:{id:1,name:'fixture'},csrf:'fake'};}
    else if(r.op==='stateGet')data=JSON.parse(localStorage.getItem(prefix+'state')||'{}');
    else if(r.op==='stateSet'){localStorage.setItem(prefix+'state',JSON.stringify(a));data=true;}
    else if(r.op==='shelfGet')data=JSON.parse(localStorage.getItem(prefix+'shelf')||'{}');
    else if(r.op==='shelfSet'){localStorage.setItem(prefix+'shelf',JSON.stringify(a.data));data=true;}
    else if(r.op==='cacheList')data=[];
    else if(r.op==='komgaRestore')data={server:'https://komga.test/',account:'',paused:0};
    else if(r.op==='komgaRememberedLogin')data={};
    else if(r.op==='api'){
     f.requests.push(a.path);const q=new URL(a.path,'https://fixture').searchParams,offset=Number(q.get('offset')||0),text=q.get('q')||'',list=[...f.extraFront,...books].filter(b=>b.title.includes(text)),page=list.slice(offset,offset+60);
     data={status:200,body:{books:page,total:list.length,nextOffset:offset+page.length<list.length?offset+page.length:null}};
    }else data=true;
    setTimeout(()=>BookNestNative.onmessage({data:JSON.stringify({id:r.id,data})}),0);
   }catch(e){setTimeout(()=>BookNestNative.onmessage({data:JSON.stringify({id:r.id,error:e.message})}),0);}
  }};
 });
 let page=await context.newPage();const url='https://appassets.androidplatform.net/assets/index.html';
 const launch=async()=>{await page.goto(url);await page.locator('#busy').waitFor({state:'hidden'});await page.waitForTimeout(100);};
 const saved=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('native:'+(localStorage.getItem('test-owner')||'a'.repeat(64))+':state')));
 const move=async uuid=>{await page.locator(`[data-shelf-id="${uuid}"]`).evaluate(e=>window.scrollTo(0,window.scrollY+e.getBoundingClientRect().top-80));await page.waitForTimeout(400);};
 const restored=async bookmark=>{await page.waitForFunction(b=>{const e=[...document.querySelectorAll('.book-card')].find(e=>e.dataset.shelfId===b.anchor);return e&&Math.abs(e.getBoundingClientRect().top-b.delta)<3;},bookmark);};
 await launch();assert.equal(await page.locator('.book-card').count(),60);
 await page.locator('#more').click();await page.waitForFunction(()=>document.querySelectorAll('.book-card').length===120);await page.locator('#more').click();await page.waitForFunction(()=>document.querySelectorAll('.book-card').length===180);
 await move('book-145');const before=(await saved()).shelfNavigation.views['all:'];assert.ok(before.y>1000);
 await page.reload();await page.locator('#busy').waitFor({state:'hidden'});await restored(before);
 assert.equal(await page.locator('.book-card').count(),180);assert.equal(await page.evaluate(()=>fixture.requests.length),0);
 await page.evaluate(()=>{const extra={id:9999,uuid:'new-book',title:'새 책',authors:['예시 작가'],formats:['EPUB'],fingerprints:{EPUB:'a'.repeat(64)}};fixture.extraFront=[extra];localStorage.setItem('server-new-books',JSON.stringify([extra]));});
 await page.locator('#more').click();await page.waitForFunction(()=>document.querySelectorAll('.book-card').length===239);assert.equal(await page.evaluate(()=>new Set([...document.querySelectorAll('.book-card')].map(e=>e.dataset.shelfId)).size),239);
 assert.ok(await page.evaluate(()=>fixture.requests.some(p=>p.includes('offset=180'))));
 console.log('PASS: deep bookshelf resumes with all loaded pages and correct next offset, without re-fetching page one');
 await page.screenshot({path:'work/shelf-preview.png'});
 await page.locator('#shelf-top').click();await page.waitForFunction(()=>window.scrollY===0);await page.waitForTimeout(350);
 assert.equal((await saved()).shelfNavigation.views['all:'].y,0);
 await page.reload();await page.locator('#busy').waitFor({state:'hidden'});await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.scrollY),0);
 console.log('PASS: Top jumps once and restart stays at top instead of restoring an older bookmark');
 await page.locator('#search').fill('양자');await page.locator('#search-form').evaluate(f=>f.requestSubmit());await page.waitForFunction(()=>document.getElementById('book-count').textContent==='120권');
 await page.locator('#more').click();await page.waitForFunction(()=>document.querySelectorAll('.book-card').length===120);await move('book-155');const searched=(await saved()).shelfNavigation.views['all:양자'];
 await page.reload();await page.locator('#busy').waitFor({state:'hidden'});await restored(searched);assert.equal(await page.locator('#search').inputValue(),'양자');assert.equal(await page.locator('.book-card').count(),120);
 await page.locator('#service-comics').evaluate(e=>e.click());await page.locator('#komga-login-form').waitFor({state:'visible'});assert.equal(await page.locator('#shelf-top').isVisible(),false);
 await page.locator('#service-library').evaluate(e=>e.click());await restored(searched);
 console.log('PASS: query context and shelf position survive restart and Komga tab switching');
 await page.evaluate(()=>localStorage.setItem('test-offline','yes'));await page.reload();await page.locator('#busy').waitFor({state:'hidden'});await restored(searched);assert.equal(await page.locator('.book-card').count(),120);
 console.log('PASS: saved catalog and position are available while offline');
 await page.evaluate(()=>localStorage.removeItem('test-offline'));await page.close();page=await context.newPage({viewport:{width:1000,height:750}});await page.setViewportSize({width:1000,height:750});await launch();await restored(searched);
 console.log('PASS: same visible book is restored after restarting with a wider viewport');
 await page.evaluate(()=>localStorage.setItem('test-owner','b'.repeat(64)));await page.reload();await page.locator('#busy').waitFor({state:'hidden'});await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.scrollY),0);assert.equal(await page.locator('#search').inputValue(),'');assert.equal(await page.locator('.book-card').count(),60);
 console.log('PASS: another account does not inherit browsing position or search context');
 await browser.close();server.close();
})().catch(e=>{console.error(e);server.close();process.exit(1)});
