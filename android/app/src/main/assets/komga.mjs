import {nextComicInSeries,comicTitle,chooseService,comicListRequest,comicImage,pageChoice,remoteChanged,comicSpread,comicCategories,parseComicCategory} from './komga-core.mjs';
import {readerChrome} from './reader-chrome.mjs';
const $=id=>document.getElementById(id);
const el=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
export function initComics({rpc,native,notify,onLibrary,onLeaveLibrary}){
 let connection={},local={pending:{}},selected=false,series=null,mode='all',page=0,last=true,loading=false,listGeneration=0,categoriesAccount='',categoriesPromise=null,collectionMembers=new Map(),loginEditRevision=0;
 let current=null,parentSeriesId='',currentPage=1,failedPage=null,totalPages=0,moving=false,generation=0,saveTail=Promise.resolve(),progressTail=Promise.resolve(),timer,statusPoll=null,restored=false,layoutPending=false,layoutTimer=null,displayedPages=[];
 const form=$('komga-login-form'),grid=$('komga-books'),image=$('comic-image'),viewer=$('comic-viewer'),secondImage=$('comic-image-second'),spread=$('comic-spread');
 const show=(id,yes=true)=>{$(id).hidden=!yes;};
 const chrome=readerChrome($('comic-reader'),hidden=>{if(native)rpc('readerFullscreen',{hidden}).catch(()=>{});});
 const error=e=>{const text=e?.message||String(e);$('komga-error').textContent=text;$('comic-status').textContent=text;show('komga-error');if(/KOMGA_AUTH_|Authentication request paused/.test(text)){connection.paused=/401/.test(text)?401:403;$('komga-status').textContent='자동 요청 중단 · 다시 연결해 주세요';}};
 const save=()=>{const snapshot=structuredClone({...local,_account:connection.account});saveTail=saveTail.catch(()=>{}).then(()=>rpc('komgaStateSet',snapshot));return saveTail;};
 const syncStatus=text=>{$('comic-status').textContent=text;};
 function connectionUI(){
  show('komga-login',!connection.account||!!connection.paused);show('komga-shelf',!!connection.account&&!connection.paused);
  show('komga-disconnect',!!connection.account);show('komga-renew',!!connection.account);
  $('komga-status').textContent=connection.paused?'자동 요청 중단 · 다시 로그인하거나 차단 해제 후 재시도':connection.account?'Komga 연결됨':'Komga 로그인 필요';
 }
 function resetShelf(){categoriesAccount='';collectionMembers.clear();listGeneration++;grid.replaceChildren();$('komga-category').replaceChildren(new Option('전체 분류',''));$('komga-heading').textContent='내 만화책방';$('komga-count').textContent='';show('komga-more',false);show('komga-empty',false);}
 async function localState(){resetShelf();local={pending:{},...await rpc('komgaStateGet',{_account:connection.account})};local.pending||={};}
 async function api(path,method='GET',body){
  if(connection.paused)throw Error('자동 요청이 중단됐어요. 다시 로그인하거나 차단을 해제하고 재시도해 주세요.');
  const r=await rpc('komgaApi',{_account:connection.account,path,method,...(body?{body}:{})});
  if(r.status<200||r.status>=300)throw Error(`Komga 요청 실패 (HTTP ${r.status})`);
  return r.body;
 }
 async function select(which,load=true){
  if(current)await closeReader();
  if(which==='comics'&&!selected)await onLeaveLibrary?.();
  selected=which==='comics';document.documentElement.dataset.service=selected?'comics':'library';
  $('service-library').classList.toggle('selected',!selected);$('service-comics').classList.toggle('selected',selected);
  $('service-library').setAttribute('aria-selected',String(!selected));$('service-comics').setAttribute('aria-selected',String(selected));
  localStorage.setItem('booknest-service',which);
  if(selected){connectionUI();if(load&&connection.account&&!connection.paused){await flush();await loadList(false);}}
  else await onLibrary?.();
 }
 $('service-library').onclick=()=>select('library').catch(error);$('service-comics').onclick=()=>select('comics').catch(error);
 async function startup(calibre){
  if(!native){$('komga-login-error').textContent='만화책방 연결은 안드로이드 앱에서 사용할 수 있어요.';form.querySelector('button[type=submit]').disabled=true;connectionUI();return;}
  try{connection=await rpc('komgaRestore');form.elements.server.value=connection.server||'';if(connection.account)await localState();if(!connection.account||connection.paused)await fillSavedLogin(!connection.account);}catch(e){error(e);}
  restored=true;
  await select(chooseService(calibre,!!connection.account&&connection.paused!==401,localStorage.getItem('booknest-service')),false);
  if(selected&&connection.account&&!connection.paused){await flush();await loadList(false);}
 }
 form.addEventListener('submit',async e=>{
  e.preventDefault();loginEditRevision++;const button=form.querySelector('button[type=submit]');button.disabled=true;show('komga-login-error',false);
  try{
   connection=await rpc('komgaLogin',{server:form.elements.server.value,username:form.elements.username.value,password:form.elements.password.value,rememberPassword:$('komga-remember-password').checked});
   form.elements.password.value='';series=null;mode='all';await localState();connectionUI();await flush();await loadList(false);
  }catch(e){$('komga-login-error').textContent=e.message;show('komga-login-error');}finally{button.disabled=false;}
 });
 async function fillSavedLogin(changeServer=false){
  const revision=loginEditRevision,saved=await rpc('komgaRememberedLogin');
  if(revision!==loginEditRevision)return;
  if(!saved?.password)return;
  if(changeServer)form.elements.server.value=saved.server;
  try{if(new URL(form.elements.server.value).href.replace(/\/+$/,'')!==new URL(saved.server).href.replace(/\/+$/,''))return;}catch{return;}
  form.elements.username.value=saved.username;form.elements.password.value=saved.password;$('komga-remember-password').checked=true;show('komga-forget-password');
 }
 $('komga-renew').onclick=async()=>{show('komga-login');show('komga-shelf',false);form.elements.server.value=connection.server||'';form.elements.password.value='';$('komga-remember-password').checked=false;if(connection.user?.email)form.elements.username.value=connection.user.email;try{await fillSavedLogin();}catch(e){error(e);}};
 $('komga-forget-password').onclick=async()=>{loginEditRevision++;await rpc('komgaForgetPassword');form.elements.username.value='';form.elements.password.value='';$('komga-remember-password').checked=false;show('komga-forget-password',false);};
 $('komga-remember-password').onchange=()=>{loginEditRevision++;if(!$('komga-remember-password').checked){rpc('komgaForgetPassword').catch(error);show('komga-forget-password',false);}};
 for(const name of ['server','username'])form.elements[name].addEventListener('input',()=>{loginEditRevision++;form.elements.password.value='';$('komga-remember-password').checked=false;});
 $('komga-disconnect').onclick=async()=>{
  if(!await confirm('Komga 연결을 해제할까요?','아직 전송하지 못한 읽기 기록은 기기에 남습니다. Calibre-Web 로그인에는 영향이 없어요.','연결 해제','취소'))return;
  try{await flush();await rpc('komgaLogout');loginEditRevision++;connection={server:connection.server};local={pending:{}};form.elements.username.value='';form.elements.password.value='';$('komga-remember-password').checked=false;show('komga-forget-password',false);resetShelf();connectionUI();}catch(e){error(e);}
 };
 $('komga-retry').onclick=async()=>{
  if(connection.paused===401){$('komga-renew').click();return;}
  try{await rpc('komgaResume');connection=await rpc('komgaRestore');connectionUI();if(connection.account){await flush();await loadList(false);}}catch(e){error(e);}
 };
 $('komga-refresh').onclick=async()=>{if(!connection.account)return;if(connection.paused){$('komga-retry').click();return;}try{await flush();await loadList(false,true);}catch(e){error(e);}};
 $('komga-search-form').onsubmit=e=>{e.preventDefault();series=null;loadList(false);};
 $('komga-all').onclick=()=>{series=null;mode='all';$('komga-search').value='';loadList(false);};
 for(const [id,value] of [['komga-latest','latest'],['komga-updated','updated'],['komga-reading','reading']])$(id).onclick=()=>{series=null;mode=value;$('komga-search').value='';loadList(false);};
 $('komga-more').onclick=()=>loadList(true);
 $('komga-category').onchange=()=>{local.comicCategory=$('komga-category').value;series=null;save().catch(error);loadList(false);};
 async function loadCategories(refresh=false){
  if(categoriesPromise){await categoriesPromise;if(categoriesAccount===connection.account&&!refresh)return;}
  if(!refresh&&categoriesAccount===connection.account)return;
  const accountAtStart=connection.account;
  categoriesPromise=(async()=>{
   const libraries=await api('api/v1/libraries');
   if(!Array.isArray(libraries))throw Error('Komga 라이브러리 분류를 불러오지 못했어요.');
   const collections=[];
   for(let page=0;;page++){
    const result=await api(`api/v1/collections?page=${page}&size=100`);
    const rows=Array.isArray(result)?result:result.content;
    if(!Array.isArray(rows))throw Error('Komga 컬렉션 분류를 불러오지 못했어요.');
    collections.push(...rows);
    if(Array.isArray(result)||result.last===true||rows.length===0||(result.totalPages!=null&&page+1>=result.totalPages)||(result.last==null&&rows.length<100))break;
    if(page>=999)throw Error('분류가 너무 많아 목록을 완료하지 못했어요.');
   }
   if(accountAtStart!==connection.account)return;
   collectionMembers=new Map(collections.map(c=>[c.id,Array.isArray(c.seriesIds)?c.seriesIds:[]]));
   const rows=comicCategories(libraries,collections),select=$('komga-category');
   select.replaceChildren(new Option('전체 분류',''));
   for(const [type,label] of [['library','라이브러리'],['collection','컬렉션']]){
    const group=el('optgroup');group.label=label;
    for(const item of rows.filter(row=>row.type===type))group.append(new Option(item.label,item.value));
    if(group.children.length)select.append(group);
   }
   const saved=local.comicCategory||'';
   select.value=rows.some(row=>row.value===saved)?saved:'';
   if(select.value!==saved){local.comicCategory='';await save();}
   categoriesAccount=accountAtStart;
  })();
  try{await categoriesPromise;}finally{categoriesPromise=null;}
 }

 async function checkImageError(){
  if(statusPoll)return statusPoll;
  statusPoll=(async()=>{try{const status=await rpc('komgaRestore');if(status.paused){connection.paused=status.paused;error(Error(status.paused===401?'[KOMGA_AUTH_401] Komga에 다시 로그인해 주세요.':'[KOMGA_AUTH_403] Komga 요청이 차단됐어요. 차단 또는 계정 권한을 확인해 주세요.'));}}catch{}finally{statusPoll=null;}})();return statusPoll;
 }
 async function loadList(append=false,refreshCategories=false){
  if((append&&loading)||!connection.account||connection.paused)return;loading=true;const mine=++listGeneration,accountAtStart=connection.account;
  $('komga-refresh').disabled=true;show('komga-error',false);$('komga-loading').textContent='만화책을 불러오는 중';show('komga-loading');
  try{
   await loadCategories(refreshCategories);
   if(mine!==listGeneration||accountAtStart!==connection.account)return;
   const targetPage=append?page+1:0;
   const category=parseComicCategory(local.comicCategory||'');
   const request=comicListRequest({series:series?.id,page:targetPage,mode,category:local.comicCategory||'',search:$('komga-search').value,collectionSeries:category?.type==='collection'?collectionMembers.get(category.id)||[]:[]});
   const result=request.empty?{content:[],totalElements:0,last:true}:await api(request.path,request.method,request.body);
   if(mine!==listGeneration||accountAtStart!==connection.account)return;
   if(!Array.isArray(result.content))throw Error('Komga 목록 형식을 확인해 주세요.');
   if(!append)grid.replaceChildren();page=targetPage;last=result.last??((page+1)*40>=(result.totalElements||0));
   const categoryName=$('komga-category').selectedOptions[0]?.textContent;
   const booksView=request.kind==='books';
   $('komga-heading').textContent=series?comicTitle(series):`${({all:'전체 시리즈',latest:'최근 업데이트',updated:'시리즈 업데이트',reading:'읽고 있는 만화 · 최근 읽은 순'})[mode]}${local.comicCategory?' · '+categoryName:''}`;
   $('komga-count').textContent=`${result.totalElements??result.content.length}${booksView?'권':'개 시리즈'}`;
   for(const [id,value] of [['komga-all','all'],['komga-latest','latest'],['komga-updated','updated'],['komga-reading','reading']])$(id).classList.toggle('selected',mode===value);
   const kind=booksView?'books':'series';
   for(const item of result.content){
    const card=el('button','','comic-card'),cover=el('img');cover.alt='';cover.loading='lazy';cover.decoding='async';cover.referrerPolicy='no-referrer';cover.src=comicImage(connection.account,item,kind);cover.onerror=()=>{cover.hidden=true;checkImageError();};
    const title=comicTitle(item);card.setAttribute('aria-label',`${title} ${kind==='series'?'시리즈 열기':'읽기'}`);
    card.append(cover,el('strong',title),el('span',kind==='series'?`${item.booksCount||0}권`:item.readProgress?`${item.readProgress.completed?'완독':item.readProgress.page+'쪽까지 읽음'}`:`${item.media?.pagesCount||0}쪽`));
    card.onclick=()=>{if(kind==='series'){series=item;loadList(false);}else openReader(item).catch(error);};grid.append(card);
   }
   show('komga-more',!last);show('komga-empty',grid.children.length===0);
  }catch(e){if(mine===listGeneration)error(e);}finally{if(mine===listGeneration){loading=false;$('komga-refresh').disabled=false;show('komga-loading',false);}}
 }
 function confirm(title,text,yes,no){
  const dialog=$('comic-confirm');$('comic-confirm-title').textContent=title;$('comic-confirm-text').textContent=text;
  $('comic-confirm-yes').textContent=yes;$('comic-confirm-no').textContent=no;
  return new Promise(resolve=>{dialog.addEventListener('close',()=>resolve(dialog.returnValue==='yes'),{once:true});dialog.showModal();});
 }
 async function reconcile(book){
  const pending=local.pending[book.id];
  if(remoteChanged(pending,book.readProgress)){
   const keep=await confirm('어디서 이어 읽을까요?',`이 기기는 ${pending.page}쪽, Komga 서버는 ${book.readProgress.page}쪽이에요.`,'이 기기 위치','서버 위치');
   if(!keep){delete local.pending[book.id];await save();return;}
   pending.basePage=book.readProgress.page;pending.baseModified=book.readProgress.lastModified||'';
  }
 }
 async function openReader(book,{continuation=false,expected=null}={}){
  if(moving&&!continuation)return;moving=true;const accountAtStart=connection.account;show('komga-error',false);
  try{
   const fresh=await api(`api/v1/books/${book.id}`);if(accountAtStart!==connection.account||(continuation&&current!==expected))return;if(!fresh.id)throw Error('만화책 정보를 확인해 주세요.');
   if(fresh.media?.status!=='READY'||!(fresh.media?.pagesCount>0))throw Error('Komga에서 분석이 완료된 이미지 만화책을 선택해 주세요.');
   if(fresh.media?.mediaProfile==='EPUB'&&!fresh.media?.epubDivinaCompatible)throw Error('텍스트 EPUB은 내 서재에서 읽어 주세요. 만화책방은 페이지 이미지가 있는 책을 지원해요.');
   await reconcile(fresh);if(accountAtStart!==connection.account||(continuation&&current!==expected))return;current=fresh;totalPages=fresh.media.pagesCount;currentPage=continuation?1:pageChoice(fresh,local.pending[fresh.id]);generation++;
   parentSeriesId=fresh.seriesId||book.seriesId||series?.id||'';
   show('comic-series',/^[A-Za-z0-9_-]+$/.test(parentSeriesId));$('comic-series').disabled=false;
   $('comic-title').textContent=`${fresh.seriesTitle||''} ${comicTitle(fresh)}`.trim();$('comic-page').max=String(totalPages);
   $('comic-spread-mode').value=local.spreadMode||'auto';$('comic-zoom').value='fit';$('comic-direction').value=local.rtl?'rtl':'ltr';viewer.classList.toggle('comic-rtl',!!local.rtl);zoom();
   if(!continuation)chrome.reset();show('comic-reader');document.documentElement.classList.add('comic-reading');await rpc('readerState',{open:true,reverse:false,volume:true});
   await displayPage(currentPage,true);
  }catch(e){if(!continuation){current=null;show('comic-reader',false);document.documentElement.classList.remove('comic-reading');}error(e);}finally{finishMoving();}
 }
 async function displayPage(number,commit=true){
  if(!current)return;const requested=Math.max(1,Math.min(totalPages,number)),mine=++generation,book=current;
  failedPage=requested;$('comic-page-error').textContent='';$('comic-page-loading').textContent='페이지를 불러오는 중';show('comic-page-loading');
  const pages=comicSpread(requested,totalPages,$('comic-spread-mode').value,window.innerWidth);
  const urls=pages.map(n=>comicImage(connection.account,book,'books',n));
  try{
   await Promise.all(urls.map(url=>new Promise((resolve,reject)=>{const nextImage=new Image();nextImage.onload=resolve;nextImage.onerror=()=>reject(Error('페이지를 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.'));nextImage.src=url;})));
   if(mine!==generation||current!==book)return;
   displayedPages=pages;viewer.classList.toggle('comic-double',pages.length===2);failedPage=null;image.src=urls[0];secondImage.hidden=pages.length===1;if(pages.length===2){secondImage.src=urls[1];secondImage.alt=`${comicTitle(book)} ${pages[1]}쪽`;}else secondImage.removeAttribute('src');image.alt=`${comicTitle(book)} ${requested}쪽`;currentPage=requested;viewer.scrollTop=0;viewer.scrollLeft=0;
   $('comic-page').value=String(requested);$('comic-total').textContent=`/ ${totalPages}${pages.length===2?' · '+pages[0]+'–'+pages[1]+'쪽':''}`;
   $('comic-prev').disabled=requested===1;$('comic-next').disabled=false;
   if(commit||!book.readProgress){const previous=local.pending[book.id];local.pending[book.id]={page:requested,completed:pages.at(-1)===totalPages,at:Date.now(),basePage:previous?.basePage??book.readProgress?.page??1,baseModified:previous?.baseModified??book.readProgress?.lastModified??''};await save();queueProgress();}
   else syncStatus(local.pending[book.id]?'기기에 저장 · 동기화 대기':'✓ Komga 읽던 위치');
   // One image ahead, cached privately by the native client. No whole-book download.
   if(pages.at(-1)<totalPages&&!connection.paused){const ahead=new Image();ahead.src=comicImage(connection.account,book,'books',pages.at(-1)+1);ahead.onerror=()=>checkImageError();}
  }catch(e){if(mine===generation){$('comic-page-error').textContent=e.message;await checkImageError();}}
  finally{if(mine===generation)show('comic-page-loading',false);}
 }
 function queueProgress(){clearTimeout(timer);timer=setTimeout(()=>flush(),1000);syncStatus('기기에 저장 · Komga 동기화 대기');}
 function flush(){
  progressTail=progressTail.catch(()=>{}).then(async()=>{
   if(!connection.account||connection.paused)return;
   try{for(const [id,value] of Object.entries(local.pending).sort(([,a],[,b])=>(a.at||0)-(b.at||0))){
    const remote=await api(`api/v1/books/${id}`);await reconcile(remote);const pending=local.pending[id];if(!pending)continue;
    const sent=structuredClone(pending);await api(`api/v1/books/${id}/read-progress`,'PATCH',{page:sent.page,completed:sent.completed});
    if(local.pending[id]?.at===sent.at){delete local.pending[id];if(current?.id===id)current.readProgress={...remote.readProgress,page:sent.page,completed:sent.completed};}
    else if(local.pending[id]){local.pending[id].basePage=sent.page;local.pending[id].baseModified=remote.readProgress?.lastModified||'';}
    await save();syncStatus('✓ Komga 읽기 위치 동기화됨');
   }}catch(e){error(e);}
  });return progressTail;
 }
 async function turn(direction){
  if(!current||moving)return;
  const logical=local.rtl?-direction:direction,count=comicSpread(1,totalPages,$('comic-spread-mode').value,window.innerWidth).length;
  const target=currentPage+logical*count;
  if(logical>0&&displayedPages.at(-1)===totalPages){
   const book=current,account=connection.account,seriesId=parentSeriesId;moving=true;
   try{
    const next=await nextComicInSeries(api,seriesId,book.id);
    if(current!==book||connection.account!==account)return;
    if(!next){syncStatus('시리즈의 마지막 권입니다.');notify?.('시리즈의 마지막 권입니다.');return;}
    await openReader(next,{continuation:true,expected:book});
   }catch(e){error(e);}finally{finishMoving();}
   return;
  }
  moving=true;try{await displayPage(target);}finally{finishMoving();}
 }
 function finishMoving(){moving=false;if(layoutPending){layoutPending=false;relayout();}}
 async function relayout(){
  if(!current)return;if(moving){layoutPending=true;return;}
  moving=true;try{await displayPage(currentPage,false);}finally{finishMoving();}
 }
 $('comic-spread-mode').onchange=()=>{local.spreadMode=$('comic-spread-mode').value;save().catch(error);relayout();};
 window.addEventListener('resize',()=>{clearTimeout(layoutTimer);layoutTimer=setTimeout(()=>{if(current&&comicSpread(currentPage,totalPages,$('comic-spread-mode').value,window.innerWidth).length!==displayedPages.length)relayout();},200);});
 async function closeReader(){
  if(!current)return;chrome.reset();clearTimeout(timer);generation++;current=null;show('comic-reader',false);document.documentElement.classList.remove('comic-reading');image.removeAttribute('src');secondImage.removeAttribute('src');displayedPages=[];await rpc('readerState',{open:false});await flush();
  if(selected&&!connection.paused)await loadList(false);
 }
 async function goToSeries(){
  if(!current||moving||!parentSeriesId)return;
  const book=current,account=connection.account,id=parentSeriesId;moving=true;$('comic-series').disabled=true;
  try{
   const parent=await api(`api/v1/series/${id}`);
   if(current!==book||connection.account!==account)return;
   if(parent.id!==id)throw Error('시리즈 정보를 확인하지 못했어요.');
   series=parent;mode='all';$('komga-search').value='';
   await closeReader();window.scrollTo(0,0);
  }catch(e){error(e);}finally{$('comic-series').disabled=false;finishMoving();}
 }
 $('comic-series').onclick=()=>goToSeries();
 $('comic-close').onclick=()=>closeReader().catch(error);$('comic-prev').onclick=()=>turn(local.rtl?1:-1);$('comic-next').onclick=()=>turn(local.rtl?-1:1);
 $('comic-jump').onsubmit=async e=>{e.preventDefault();if(!moving){moving=true;try{await displayPage(Number($('comic-page').value)||1);}finally{finishMoving();}}};
 $('comic-retry').onclick=()=>{if(!connection.paused)displayPage(failedPage||currentPage,true);else{closeReader().then(()=>$('komga-retry').click());}};
 function zoom(){viewer.classList.toggle('comic-fit',$('comic-zoom').value==='fit');viewer.classList.toggle('comic-width',$('comic-zoom').value!=='fit');const value=Number($('comic-zoom').value);spread.style.width=value?`${value}%`:'';}
 $('comic-zoom').onchange=zoom;$('comic-direction').onchange=()=>{local.rtl=$('comic-direction').value==='rtl';viewer.classList.toggle('comic-rtl',!!local.rtl);save().catch(error);};
 let touch=null,swipedUntil=0;
 viewer.addEventListener('touchstart',e=>{touch=e.touches.length===1?{x:e.touches[0].clientX,y:e.touches[0].clientY}:null;},{passive:true});
 viewer.addEventListener('touchend',e=>{if(!touch||!e.changedTouches.length)return;const p=e.changedTouches[0],dx=p.clientX-touch.x,dy=p.clientY-touch.y;touch=null;if(Math.abs(dx)>12||Math.abs(dy)>12)swipedUntil=Date.now()+500;if($('comic-zoom').value==='fit'&&Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5){swipedUntil=Date.now()+500;turn(dx<0?1:-1);}},{passive:true});
 viewer.addEventListener('click',e=>{if(!current||Date.now()<swipedUntil||e.target.closest('button,a,input,select')||window.getSelection()?.toString())return;const r=viewer.getBoundingClientRect(),x=(e.clientX-r.left)/r.width;if(x>=0.25&&x<=0.75){if(!moving)chrome.toggle();}else if($('comic-zoom').value==='fit'){if(x<0.25)turn(-1);else turn(1);}});
 viewer.addEventListener('touchcancel',()=>{touch=null;swipedUntil=Date.now()+500;},{passive:true});
 const oldTurn=window.booknestTurn,oldBack=window.booknestBack,oldPause=window.booknestPause,oldResume=window.booknestResume;
 window.booknestTurn=d=>current?turn(local.rtl?-d:d):oldTurn?.(d);
 window.booknestBack=()=>{if($('comic-confirm').open){$('comic-confirm').close('no');return true;}if(current){closeReader();return true;}if(selected&&series){series=null;loadList(false);return true;}if(selected)return false;return oldBack?.()||false;};
 window.booknestPause=()=>{if(restored&&connection.account)flush();oldPause?.();};
 window.booknestResume=()=>{oldResume?.();if(selected&&connection.account&&!connection.paused)flush().then(()=>{if(!current)loadList(false);});};
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&connection.account)flush();});
 window.addEventListener('online',()=>{if(selected&&connection.account&&!connection.paused)flush().then(()=>{if(!current)loadList(false);});});
 document.addEventListener('keydown',e=>{if(!current||/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))return;if(['ArrowRight','PageDown'].includes(e.key)){e.preventDefault();turn(1);}if(['ArrowLeft','PageUp'].includes(e.key)){e.preventDefault();turn(-1);}});
 return {startup,active:()=>selected};
}
