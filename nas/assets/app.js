import {initAppUpdates} from './app-updates.mjs';
import {initFullscreenProgress} from './fullscreen-progress.mjs';
import {samePosition, planSync, finishSave} from './sync-core.mjs';
import {apiErrorMessage} from './http-errors.mjs';
import {tapDirection,swipeDirection} from './reader-gestures.mjs';
import {createCurl} from './page-curl.mjs';
import {recentBookKeys,mergeServerRecent} from './recent-books.mjs';
import {shelfBookmark,shelfRestoreY,validShelfSnapshot} from './shelf-position.mjs';
import {initComics} from './komga.mjs';
import {documentChunks,pdfPageChunks} from './read-aloud.mjs';
import {readerChrome} from './reader-chrome.mjs';
import {showReleaseNotes} from './release-notes.mjs';

const $ = id => document.getElementById(id);
const native = !!window.BookNestNative;
const demo = new URLSearchParams(location.search).has('demo');
if('scrollRestoration' in history)history.scrollRestoration='manual';
const base = native ? '' : location.pathname.slice(0, location.pathname.lastIndexOf('/booknest/') + 1);
let sequence = 0, state = {}, account = null, csrf = '', tab = 'all', active = null, reader = null, pdf = null;
let books = [], nextOffset = null, total = 0, syncing = new Map(), cache = [], saveQueue = Promise.resolve();
let suppress = false, renderingPdf = false, pdfGeneration = 0, online = false, toastTimer, openedFromWeb = false;
let accountKey='',catalogQuery='',renderedShelfKey=null,shelfReady=false,restoringShelf=false,shelfRestoreToken=0,shelfScrollTimer,shelfSaveQueue=Promise.resolve();
let acceptEpubLocation = false, serverRecent=false, recentLoading=null;
let accessPaused = false, pauseStatus = 0, authenticating = false, deviceEink = false;
let booksLoading = null, refreshing = false, goingHome = false, turning = false;
let paperGesture=null,dragHandledUntil=0;
let speechStatus={},speechPreparation=null,speechPoll=null,speechLocalError='',speechFollowRequested=false,speechShown='';
let pausedMessage = 'HTTP 403을 받아 자동 요청을 멈췄어요. 차단 원인을 해결한 뒤 상단의 재시도를 눌러주세요.';
const pending = new Map();
const readingChrome=readerChrome($('reading'),hidden=>{
  if(native)rpc('readerFullscreen',{hidden}).catch(()=>{});
  if(hidden){visible('reader-options',false);visible('tts-controls',false);visible('toc',false);}
});
const speechCancel=node('button','','읽기 준비 취소');speechCancel.id='tts-cancel';speechCancel.hidden=true;$('busy').firstElementChild.append(speechCancel);
if(!native)$('tts-toggle').hidden=true;
$('logout').before($('extra-settings').content.cloneNode(true));
const darkQuick=node('label','reader-theme','검정 배경 ');
const darkInput=node('input');darkInput.type='checkbox';darkInput.id='reader-dark-toggle';darkQuick.append(darkInput);$('reader-options').append(darkQuick);
initFullscreenProgress();
const oldEinkSetting=document.querySelector('#settings .setting');
if(oldEinkSetting?.textContent.includes('전자잉크 모드'))oldEinkSetting.remove();
const id = () => crypto.randomUUID();
const keyFor = (book, fmt) => `${book.uuid}:${fmt}`;
const visible = (element, value = true) => { $(element).hidden = !value; };
const msg = text => { $('toast').textContent = text; visible('toast'); clearTimeout(toastTimer); toastTimer = setTimeout(() => visible('toast', false), 4500); };
function busy(text) { $('busy-label').textContent = text; visible('busy'); }
function ready() { visible('busy', false); }
function errorMessage(error) { return (error?.message || String(error)).replace(/\[HTTP(?:401|403)_PAUSED\] /, ''); }
function pauseAccess(status = 403) {
  pauseStatus = Number(status) || 403;
  pausedMessage = pauseStatus===401 ? '로그인이 만료되어 자동 요청을 멈췄어요. 보관한 책과 읽기 기록은 유지됩니다. 다시 로그인해 주세요.' : 'HTTP 403을 받아 자동 요청을 멈췄어요. 차단 원인을 해결한 뒤 상단의 재시도를 눌러주세요.';
  accessPaused = true; setOnline(false);
  $('refresh').textContent = pauseStatus===401 ? '다시 로그인' : '차단 해제 후 재시도';
  visible('reauth-shortcut',pauseStatus===401);
  $('shelf-error').textContent = pausedMessage; visible('shelf-error');
  $('sync-status').textContent = `기기에 저장 · HTTP ${pauseStatus}으로 전송 중단`;
}
function uuidHash(text) { let h = 0; for (const c of text) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }

if (native) BookNestNative.onmessage = event => {
  let result; try { result = JSON.parse(event.data); } catch { return; }
  const request = pending.get(result.id); if (!request) return;
  clearTimeout(request.timer); pending.delete(result.id);
  const paused = result.error?.match(/\[HTTP(401|403)_PAUSED\]/); if (paused) pauseAccess(Number(paused[1]));
  result.error ? request.reject(new Error(result.error)) : request.resolve(result.data);
};
async function rpc(op, args = {}) {
  if ((accessPaused || authenticating) && ['bootstrap','api'].includes(op)) throw Error(pausedMessage);
  if (demo) return demoRpc(op, args);
  if (native) return new Promise((resolve, reject) => {
    const requestId = ++sequence;
    const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('요청 시간이 초과됐어요. 다시 시도해 주세요.')); }, 300000);
    pending.set(requestId, {resolve:value=>{if(op==='bootstrap'||op==='login')serverRecent=value?.recentBooks===true;resolve(value);}, reject, timer});
    BookNestNative.postMessage(JSON.stringify({id: requestId, op, args}));
  });
  if (op === 'restore') return {server: location.origin + base, native: false};
  if (op === 'resumeRequests') return true;
  if (op === 'bootstrap') {
    const response = await fetch(`${base}reader-sync/v1/bootstrap`, {credentials:'same-origin', cache:'no-store'});
    if (response.status === 403) { pauseAccess(); throw Error(pausedMessage); }
    if (response.status === 401) { pauseAccess(401); throw Error(pausedMessage); }
    if (!response.ok) throw Error('NAS 동기화 확장을 확인해 주세요.');
    const me = await response.json(); serverRecent=me.recentBooks===true; csrf = me.csrf; return me;
  }
  if(op==='shelfGet'){try{return JSON.parse(localStorage.getItem(storageKey()+':shelf')||'{}');}catch{return {};}}
  if(op==='shelfSet'){localStorage.setItem(storageKey()+':shelf',JSON.stringify(args.data));return true;}
  if (op === 'stateGet') { try { return JSON.parse(localStorage.getItem(storageKey()) || '{}'); } catch { return {}; } }
  if (op === 'stateSet') { localStorage.setItem(storageKey(), JSON.stringify(args)); return true; }
  if (op === 'api') {
    const response = await fetch(base + args.path, {method: args.method || 'GET', credentials:'same-origin', cache:'no-store',
      headers: args.body ? {'Content-Type':'application/json', 'X-CSRFToken':csrf} : {}, body: args.body ? JSON.stringify(args.body) : undefined});
    if (response.status === 400 && args.body && !args.retried) { await rpc('bootstrap'); return rpc('api', {...args, retried:true}); }
    let body; try { body = await response.json(); } catch { body = {error:'서버 응답을 확인할 수 없어요.'}; }
    if ([401,403].includes(response.status)) pauseAccess(response.status);
    return {status:response.status, body};
  }
  if (op === 'openBook') return {url:`${base}reader-sync/v1/books/${args.id}/${args.format}/file`, key:'', pinned:false};
  if (op === 'cacheList') return [];
  if (op === 'readerState') return true;
  if (op === 'logout') { localStorage.removeItem(storageKey()); location.assign(base + 'logout'); return true; }
  throw Error('이 기능은 안드로이드 앱에서 사용할 수 있어요.');
}
function storageKey() { return `booknest:${base}:${account?.id || 'unknown'}`; }
function persist() {
  const snapshot = structuredClone(native&&accountKey?{...state,_account:accountKey}:state);
  saveQueue = saveQueue.catch(() => {}).then(() => rpc('stateSet', snapshot));
  saveQueue.catch(() => { $('sync-status').textContent = '기기 저장 실패 · 저장 공간을 확인해 주세요'; });
  return saveQueue;
}
async function api(path, method = 'GET', body) {
  const response = await rpc('api', {path:`reader-sync/v1/${path}`, method, ...(body ? {body} : {})});
  if ([401,403].includes(response.status)) pauseAccess(response.status);
  if (response.status === 401 || response.status === 302) { pauseAccess(401); throw Error(pausedMessage); }
  return response;
}
function shelfKey(){return tab==='offline'?'offline':`all:${catalogQuery}`;}
function libraryShelfVisible(){return !!account&&!active&&!$('library').hidden&&document.documentElement.dataset.service!=='comics'&&tab!=='settings';}
function shelfRects(){return [...$('books').querySelectorAll('.book-card')].map(card=>{const rect=card.getBoundingClientRect();return {id:card.dataset.shelfId,top:rect.top,bottom:rect.bottom};});}
function savedShelfBookmark(){return state.shelfNavigation?.views?.[shelfKey()]||{y:0};}
function rememberShelf(){
 if(!libraryShelfVisible()||!shelfReady||restoringShelf||renderedShelfKey!==shelfKey())return null;
 const bookmark=shelfBookmark(shelfRects(),window.scrollY,window.innerHeight);
 state.shelfNavigation||={tab:'all',query:'',views:{}};state.shelfNavigation.views||={};
 state.shelfNavigation.tab=tab;state.shelfNavigation.query=catalogQuery;state.shelfNavigation.views[shelfKey()]=bookmark;
 return bookmark;
}
function updateShelfTop(){visible('shelf-top',libraryShelfVisible()&&window.scrollY>250);}
function restoreShelfPosition(bookmark=savedShelfBookmark()){
 if(!libraryShelfVisible()){updateShelfTop();return;}
 const token=++shelfRestoreToken;restoringShelf=true;shelfReady=false;
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
  if(token!==shelfRestoreToken)return;
  if(!libraryShelfVisible()){restoringShelf=false;return;}
  window.scrollTo(0,shelfRestoreY(bookmark,shelfRects(),window.scrollY,document.documentElement.scrollHeight-window.innerHeight));
  requestAnimationFrame(()=>{if(token!==shelfRestoreToken)return;restoringShelf=false;shelfReady=true;updateShelfTop();});
 }));
}
function resetShelfPosition(){
 ++shelfRestoreToken;restoringShelf=false;shelfReady=true;
 state.shelfNavigation||={tab:'all',query:'',views:{}};state.shelfNavigation.views||={};
 state.shelfNavigation.views[shelfKey()]={y:0};window.scrollTo(0,0);updateShelfTop();
}
function saveShelfSnapshot(){
 const data=structuredClone({version:1,query:catalogQuery,books,total,nextOffset}),owner=accountKey;
 shelfSaveQueue=shelfSaveQueue.catch(()=>{}).then(()=>rpc('shelfSet',{...(native&&owner?{_account:owner}:{}),data}));
 return shelfSaveQueue;
}
async function loadShelfSnapshot(){
 const nav=state.shelfNavigation||{tab:'all',query:'',views:{}};
 catalogQuery=typeof nav.query==='string'?nav.query:'';tab=nav.tab==='offline'?'offline':'all';
 $('search').value=catalogQuery;document.querySelectorAll('[data-tab]').forEach(button=>button.classList.toggle('selected',button.dataset.tab===tab));
 visible('shelf');visible('settings',false);renderedShelfKey=null;shelfReady=false;
 let snapshot;try{snapshot=await rpc('shelfGet',native?{_account:accountKey}:{});}catch{}
 const valid=validShelfSnapshot(snapshot,catalogQuery);
 books=valid?snapshot.books:state.catalog||[];total=valid?snapshot.total:books.length;nextOffset=valid?snapshot.nextOffset:null;
 return valid&&savedShelfBookmark().y>0;
}
window.addEventListener('scroll',()=>{
 updateShelfTop();clearTimeout(shelfScrollTimer);
 shelfScrollTimer=setTimeout(()=>{if(rememberShelf())persist();},250);
},{passive:true});
for(const event of ['touchstart','wheel','pointerdown'])window.addEventListener(event,()=>{if(restoringShelf){++shelfRestoreToken;restoringShelf=false;shelfReady=true;}},{passive:true});
window.addEventListener('pagehide',()=>{if(rememberShelf())persist();});
$('shelf-top').onclick=()=>{resetShelfPosition();rememberShelf();persist();};
function setOnline(value) {
  online = value && !accessPaused; $('connection-status').textContent = accessPaused ? `HTTP ${pauseStatus} · 자동 요청 중단` : online ? 'Calibre-Web 연결됨' : '오프라인 · 기기에 저장된 책';
}
function initState(value) {
  state = {catalog:[], positions:{}, opened:{}, settings:{fontSize:110, reverse:false, volume:true}, ...value};
  for(const [key,position] of Object.entries(state.positions))if(position.position&&!state.opened[key]){
    const book=[...(state.catalog||[]),...(state.homeCatalog||[])].find(book=>book.id===position.bookId),format=position.format||key.split(':').at(-1);
    if(book&&['EPUB','PDF'].includes(format)&&key===keyFor(book,format))state.opened[key]={...book,format};
  }
  state.recentKeys=recentBookKeys(state,100);
  state.settings = {fontSize:110, reverse:false, volume:true, eink:deviceEink, pageAnimation:!deviceEink, dark:false, pageEffect:'slide', curlDuration:1100, ...value.settings};
  // Appearance belongs to the device, including Komga-only and signed-out use.
  state.settings.dark=storedDarkTheme(state.settings.dark);
  $('curl-speed').value=String([750,1100,1600].includes(state.settings.curlDuration)?state.settings.curlDuration:1100);
  $('dark-toggle').checked=state.settings.dark; $('reader-dark-toggle').checked=state.settings.dark;
  $('page-effect').value=state.settings.pageEffect==='paper'?'paper':'slide';
  applyTheme();
  $('eink-toggle').checked=state.settings.eink; $('animation-toggle').checked=state.settings.pageAnimation&&!state.settings.eink;
  $('animation-toggle').disabled=state.settings.eink;
  $('font-size').value = state.settings.fontSize;
  $('tts-rate').value=String(state.settings.ttsRate||1);$('tts-language').value=state.settings.ttsLanguage||'ko-KR';
  $('reverse-toggle').checked = state.settings.reverse; $('volume-toggle').checked = state.settings.volume;
}
function applyEpubTheme(){
  if(!reader?._rendition)return;
  const dark=!!state.settings.dark,fg=dark?'#fff':'#111',bg=dark?'#000':'#fff';
  reader._rendition.themes.default({
    'html':{'background':bg+' !important','color':fg+' !important'},
    'body':{'color':fg+' !important','background':bg+' !important','line-height':'1.85 !important'},
    'body *':{'color':fg+' !important','background-color':'transparent !important'},
    'p':{'text-align':'justify'},'a':{'color':fg+' !important','text-decoration':'underline'}
  });
}
function applyTheme(){
  document.documentElement.dataset.theme=state.settings.dark?'dark':'light';
  $('dark-toggle').checked=!!state.settings.dark;
  $('reader-dark-toggle').checked=!!state.settings.dark;
  $('home-theme-toggle').textContent=state.settings.dark?'흰 배경으로':'검정 배경으로';
  $('home-theme-toggle').setAttribute('aria-pressed',String(!!state.settings.dark));
  applyEpubTheme();
  if(native)rpc('appearance',{dark:!!state.settings.dark}).catch(()=>{});
}
async function capturePage(direction=1){
  const box=$('viewer').getBoundingClientRect();
  const viewport=window.visualViewport;
  const width=viewport?.width||innerWidth,height=viewport?.height||innerHeight,left=viewport?.offsetLeft||0,top=viewport?.offsetTop||0;
  let source,bounds;
  if(native){
    const capture=await rpc('pageSnapshot',{x:(box.left-left)/width,y:(box.top-top)/height,width:box.width/width,height:box.height/height,nativeCover:true,direction,dark:!!state.settings.dark});
    if(capture.nativeCoverId)return capture;
    source=typeof capture==='string'?capture:capture.url;
    if(capture.viewportWidth)bounds={left:left+capture.left/capture.viewportWidth*width,top:top+capture.top/capture.viewportHeight*height,width:capture.width/capture.viewportWidth*width,height:capture.height/capture.viewportHeight*height};
  }
  else if(pdf)source=$('viewer canvas').toDataURL();
  else return null;
  const image=new Image();image.src=source;await image.decode();image.captureBounds=bounds;return image;
}
function createPaperCurl(image,direction,options={}){
  if(!image.nativeCoverId)return createCurl($('viewer'),image,direction,!!state.settings.dark,options);
  const id=image.nativeCoverId,marker=node('div','page-curl');marker.setAttribute('aria-hidden','true');document.body.append(marker);
  let progress=0,tilt=((options.anchor??.8)-.5)*.6,held=!!options.hold,disposed=false,frame=0;
  const send=()=>rpc('turnState',{id,progress,tilt,held});
  function update(value,lean=tilt){if(disposed)return;progress=value;tilt=lean;marker.dataset.progress=String(progress);marker.dataset.held=String(held);if(!frame)frame=requestAnimationFrame(()=>{frame=0;if(!disposed)send().catch(()=>{});});}
  function reveal(){held=false;update(progress);}
  async function settle(commit){cancelAnimationFrame(frame);frame=0;await send();await rpc('turnSettle',{id,commit,duration:options.duration||1100});}
  function dispose(){disposed=true;cancelAnimationFrame(frame);marker.remove();rpc('turnDispose',{id}).catch(()=>{});}
  update(0);return {update,reveal,settle,dispose,canvas:marker};
}
async function waitForReaderPaint(){
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(native)await rpc('frameReady');
}
function speechLabel(status){
  if(status.error)return status.error;
  const label={preparing:'음성 준비 중',playing:'읽는 중',paused:'일시정지',completed:'끝까지 읽었어요',stopped:'읽기 정지'}[status.status];
  return label?`${label}${status.position&&['playing','paused'].includes(status.status)?' · '+positionLabel(status.position):''}`:'읽기 준비가 끝나면 화면을 꺼도 계속 읽어요.';
}
function spokenTextVisible(position){
  if(!reader||!position.cfi)return false;
  try{
    const section=reader.spine.get(position.cfi),content=reader._rendition.getContents().find(content=>content.sectionIndex===section.index);if(!content)return false;
    const range=new ePub.CFI(position.cfi).toRange(content.document),frame=content.document.defaultView.frameElement;
    if(range.startContainer.nodeType===3&&range.startOffset<range.startContainer.length)range.setEnd(range.startContainer,range.startOffset+1);
    const rect=range.getBoundingClientRect(),box=frame.getBoundingClientRect(),view=$('viewer').getBoundingClientRect();
    return rect.height>0&&box.left+rect.left>=view.left-1&&box.left+rect.left<view.right-1&&box.top+rect.top>=view.top-1&&box.top+rect.bottom<=view.bottom+1;
  }catch{return false;}
}
async function refreshSpeech(follow=true){
  if(!native||!account||document.hidden)return;
  speechFollowRequested||=follow;if(speechPoll)return speechPoll;
  speechPoll=readSpeechStatus();try{await speechPoll;}finally{speechPoll=null;}
}
async function readSpeechStatus(){
  let updateLibrary=false;
  try{
    const value=await rpc('ttsStatus');if(!value||typeof value!=='object')return;speechStatus=value;
    const running=['playing','paused','preparing'].includes(value.status);
    $('tts-status').textContent=speechLocalError||speechLabel(value);$('tts-pause').disabled=!['playing','paused'].includes(value.status);$('tts-stop').disabled=!running;
    $('tts-pause').textContent=value.status==='paused'?'계속 읽기':'일시정지';$('tts-mini-pause').textContent=$('tts-pause').textContent;
    $('tts-mini-label').textContent=`${value.title||'책 읽어주기'} · ${speechLabel(value)}`;visible('tts-mini',running);
    const key=value.bookKey,local=state.positions?.[key];state.ttsAppliedAt||={};
    if(local&&value.position&&value.fingerprint===local.fingerprint&&value.progressAt>0&&(value.progressAt>(state.ttsAppliedAt[key]||0)||(value.progressAt>=(local.localAt||0)&&!samePosition(local.position,value.position)))){
      state.ttsAppliedAt[key]=value.progressAt;
      const newerThanManual=value.progressAt>=(local.localAt||0),changed=newerThanManual&&!samePosition(local.position,value.position);
      if(changed){state.positions[key]={...local,position:value.position,dirty:true,mutationId:id(),localAt:value.progressAt};updateLibrary=true;}
      await persist();
    }
    const marker=`${key}:${value.progressAt}`;
    if(speechFollowRequested&&active?.key===key&&value.progressAt>0&&state.positions[key]?.position&&value.fingerprint===local?.fingerprint&&value.progressAt>=(state.positions[key]?.localAt||0)&&marker!==speechShown&&!turning&&!suppress){
      if(!spokenTextVisible(state.positions[key].position))await displayPosition(state.positions[key].position);speechShown=marker;speechFollowRequested=false;
    }
    if(updateLibrary&&!$('library').hidden){
      const rows=[...$('continue').querySelectorAll('.recent-book')],keys=recentBookKeys(state);
      if(keys.join('|')!==rows.map(row=>row.dataset.bookKey).join('|'))renderLibrary();
      else for(const row of rows){const key=row.dataset.bookKey;row.querySelector('.recent-position').textContent=`${state.opened[key].format} · ${positionLabel(state.positions[key]?.position)}`;}
    }
  }catch(e){$('tts-status').textContent=errorMessage(e);}
}
async function prepareSpeech(){
  if(!native||!active||speechPreparation||turning)return;
  const session={key:active.key,cancelled:false};speechPreparation=session;
  speechLocalError='';
  $('tts-start').disabled=true;speechCancel.hidden=false;busy('읽을 내용을 준비하는 중 · 준비 후에는 화면을 꺼도 됩니다');
  let token,batch=[],count=0;
  const check=()=>{if(session.cancelled||active?.key!==session.key)throw Error('읽기 준비를 취소했어요.');};
  const send=async segments=>{
    for(const segment of segments){check();batch.push(segment);if(batch.length>=48){await rpc('ttsAppend',{token,segments:batch});count+=batch.length;batch=[];}}
  };
  try{
    await waitForReaderPaint();check();
    token=await rpc('ttsBegin',{bookKey:session.key,fingerprint:state.positions[session.key].fingerprint,title:active.book.title,language:$('tts-language').value,rate:Number($('tts-rate').value)});
    if(reader){
      const location=reader._rendition.currentLocation()?.start;const cfi=location?.cfi||state.positions[session.key].position?.cfi;
      const start=cfi?reader.spine.get(cfi):reader.spine.first();const first=start.index;const startRange=cfi?await reader.getRange(cfi):null;
      for(let i=first;i<reader.spine.length;i++){
        check();const section=reader.spine.get(i);if(section.linear==='no')continue;
        const loaded=await section.load(reader.load.bind(reader)),doc=loaded.nodeType===9?loaded:loaded.ownerDocument||section.document;
        const segments=documentChunks(doc,i===first?startRange:null,(node,offset)=>{const range=doc.createRange();range.setStart(node,Math.min(offset,node.length));range.collapse(true);const cfi=section.cfiFromRange(range);let percentage=location?.percentage||0;try{if(reader.locations.length())percentage=reader.locations.percentageFromCfi(cfi);}catch{}return {cfi,percentage:Math.max(0,Math.min(1,percentage))};});
        await send(segments);$('busy-label').textContent=`읽을 내용 준비 중 · ${i-first+1} / ${reader.spine.length-first}장`;
        if(i!==first&&section!==reader.spine.get(reader._rendition.currentLocation()?.start.cfi))section.unload();
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    }else if(pdf){
      const first=pdfPage,canvas=$('viewer').querySelector('canvas'),startFraction=canvas?$('viewer').scrollTop/canvas.clientHeight:0;
      for(let pageNumber=first;pageNumber<=pdf.numPages;pageNumber++){
        check();const page=await pdf.getPage(pageNumber),content=await page.getTextContent(),natural=page.getViewport({scale:1});
        const renderedHeight=Math.max(200,$('viewer').clientWidth-36)/natural.width*pdfZoom*natural.height;
        const scrollFraction=Math.max(0,(renderedHeight-$('viewer').clientHeight)/renderedHeight);
        await send(pdfPageChunks(content.items,pageNumber,natural.height,pageNumber===first?startFraction:0,scrollFraction));
        $('busy-label').textContent=`읽을 내용 준비 중 · ${pageNumber-first+1} / ${pdf.numPages-first+1}페이지`;await new Promise(resolve=>setTimeout(resolve,0));
      }
    }
    check();if(batch.length){await rpc('ttsAppend',{token,segments:batch});count+=batch.length;}
    if(!count)throw Error('읽을 수 있는 텍스트가 없어요. 스캔 이미지 PDF는 지원하지 않습니다.');
    if(document.hidden)await new Promise(resolve=>{const visible=()=>{if(!document.hidden){document.removeEventListener('visibilitychange',visible);resolve();}};document.addEventListener('visibilitychange',visible);});
    check();await rpc('ttsCommit',{token});token=null;$('tts-status').textContent='음성을 준비하는 중입니다.';await refreshSpeech(false);
  }catch(e){if(token)await rpc('ttsAbort').catch(()=>{});speechLocalError=errorMessage(e);msg(speechLocalError);$('tts-status').textContent=speechLocalError;}
  finally{speechPreparation=null;$('tts-start').disabled=false;speechCancel.hidden=true;ready();}
}
$('tts-toggle').onclick=()=>visible('tts-controls',$('tts-controls').hidden);
$('tts-start').onclick=prepareSpeech;speechCancel.onclick=()=>{if(speechPreparation)speechPreparation.cancelled=true;};
async function toggleSpeech(){await rpc(speechStatus.status==='paused'?'ttsResume':'ttsPause');await refreshSpeech(false);}
$('tts-pause').onclick=$('tts-mini-pause').onclick=()=>toggleSpeech().catch(e=>msg(errorMessage(e)));
$('tts-stop').onclick=$('tts-mini-stop').onclick=async()=>{await rpc('ttsStop');await refreshSpeech(false);};
$('tts-settings').onclick=()=>rpc('ttsSettings').catch(e=>msg(errorMessage(e)));
$('tts-rate').onchange=async event=>{state.settings.ttsRate=Number(event.target.value);await persist();if(['playing','paused'].includes(speechStatus.status))await rpc('ttsRate',{rate:state.settings.ttsRate});};
$('tts-language').onchange=async event=>{state.settings.ttsLanguage=event.target.value;await persist();};
const speechTimer=setInterval(()=>refreshSpeech(true),1000);
window.addEventListener('pagehide',()=>clearInterval(speechTimer));
async function start() {
  try {
    const restored = await rpc('restore'); accountKey=restored.account||'';await comics.startup(!!restored.account&&restored.pauseStatus!==401); $('login-form').elements.server.value = restored.server;
    fillRememberedLogin(restored.rememberedLogin,!restored.account);
    deviceEink=!!restored.deviceEink; if(restored.user?.name)$('login-form').elements.username.value=restored.user.name;
    if (restored.accessPaused) pauseAccess(restored.pauseStatus || 403);
    $('server-label').textContent = restored.server?new URL(restored.server).host:'서버 미연결';
    if (demo && new URLSearchParams(location.search).get('screen') === 'login') { visible('login'); return; }
    if (native && !restored.account && !demo) { visible('login'); return; }
    busy('내 서재에 연결하는 중');
    try {
      const me = await rpc('bootstrap'); account = me.user; csrf = me.csrf; setOnline(true);
    } catch (e) {
      if (!restored.account) { visible('login'); $('login-error').textContent = errorMessage(e); return; }
      account = restored.user; setOnline(false);
    }
    initState(await rpc('stateGet',native?{_account:accountKey}:{})); const restoredShelf=await loadShelfSnapshot();
    cache = await rpc('cacheList'); showLibrary();
    if(native)await refreshSpeech(false);
    if (online) { if(!restoredShelf)await loadBooks(); await syncAll(); }
    const params = new URLSearchParams(location.search);
    if (params.has('book') && !demo) {
      const bookId = Number(params.get('book')), fmt = params.get('format')?.toUpperCase();
      if (Number.isSafeInteger(bookId) && ['EPUB','PDF'].includes(fmt)) {
        const response = await api(`books/${bookId}`);
        if (response.status === 200) { openedFromWeb = true; await openBook(response.body, fmt); }
      }
    }
    if (demo && params.get('screen') === 'reader') await openBook(demoBooks[0], 'EPUB');
  } catch (e) { msg(errorMessage(e)); } finally { ready(); }
}
$('login-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget, button = form.querySelector('button[type=submit]'); button.disabled = true; $('login-error').textContent = '';
  try {
    busy('내 서재에 연결하는 중');
    accessPaused = false; pauseStatus=0; authenticating=true;
    const me = await rpc('login', {server:form.elements.server.value, username:form.elements.username.value, password:form.elements.password.value,rememberPassword:$('remember-password').checked});
    authenticating=false; form.elements.password.value = ''; account = me.user;accountKey=me.accountKey||'';csrf = me.csrf;
    $('refresh').textContent='↻ 새로고침'; visible('reauth-shortcut',false);
    $('server-label').textContent = new URL(form.elements.server.value).host;
    initState(await rpc('stateGet',native?{_account:accountKey}:{}));const restoredShelf=await loadShelfSnapshot();cache = await rpc('cacheList'); setOnline(true); showLibrary();if(!restoredShelf)await loadBooks();await syncAll();
  } catch (e) { $('login-error').textContent = errorMessage(e); } finally { authenticating=false; button.disabled = false; ready(); }
});
function fillRememberedLogin(value,changeServer=false){
  if(!value?.password)return;
  const form=$('login-form');if(changeServer)form.elements.server.value=value.server;
  try{if(new URL(form.elements.server.value).href!==new URL(value.server).href)return;}catch{return;}
  form.elements.username.value=value.username;form.elements.password.value=value.password;$('remember-password').checked=true;visible('forget-password');
}
$('forget-password').onclick=async()=>{await rpc('forgetPassword');$('login-form').elements.password.value='';$('remember-password').checked=false;visible('forget-password',false);msg('저장된 비밀번호를 삭제했어요.');};
$('remember-password').onchange=()=>{if(!$('remember-password').checked&&native)rpc('forgetPassword').catch(e=>msg(errorMessage(e)));};
for(const name of ['server','username'])$('login-form').elements[name].addEventListener('input',()=>{$('login-form').elements.password.value='';$('remember-password').checked=false;});
function showLibrary() {
  document.documentElement.classList.remove('reading-open');
  visible('login', false); visible('reading', false); visible('library');
  $('account-label').textContent = `${account?.name || ''} · ${$('server-label').textContent}`;
  renderLibrary();
}
function loadBooks(append = false) {
  if (booksLoading) return booksLoading;
  booksLoading = fetchBooks(append).finally(() => { booksLoading = null; });
  return booksLoading;
}
async function fetchBooks(append = false) {
  const query = $('search').value.trim();
  const response = await api(`books?offset=${append ? nextOffset : 0}&limit=60&q=${encodeURIComponent(query)}`);
  if (response.status !== 200) {
    const message = apiErrorMessage(response); $('shelf-error').textContent = message; visible('shelf-error');
    throw Error(message);
  }
  visible('shelf-error',false);
  setOnline(true); const data = response.body;
  catalogQuery=query;books = append ? Array.from(new Map([...books,...data.books].map(book=>[book.uuid,book])).values()) : data.books; total = data.total; nextOffset = data.nextOffset;
  // Keep a browsable, finite offline catalog. Recently opened books are retained separately.
  state.catalog = books.slice(0, 1000);
  if (!query) { state.homeCatalog = state.catalog; state.homeTotal = total; }
  await saveShelfSnapshot();await persist(); renderLibrary();
}
function node(tag, className, text) { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; }
function addCover(book, mini = false) {
  const cover = node(mini ? 'div' : 'button', mini ? 'mini-cover' : 'cover');
  cover.append(node('span', 'cover-title', book.title));
  const bottom = node(mini ? 'small' : 'span', 'cover-bottom');
  bottom.append(node('span','',book.authors.join(' · ')), node('span','',book.formats[0])); cover.append(bottom);
  if (!demo && !accessPaused) {
    const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy';
    const fingerprint = book.fingerprints[book.formats[0]];
    img.src = native ? `https://appassets.androidplatform.net/covers/${book.id}-${fingerprint}.jpg` : `${base}reader-sync/v1/books/${book.id}/cover`;
    img.onload = () => img.classList.add('loaded');
    img.onerror = () => img.remove(); cover.append(img);
  }
  return cover;
}
function renderLibrary() {
  if (!state.opened) return;
  const bookmark=rememberShelf()||savedShelfBookmark();restoringShelf=true;
  const savedBooks = Object.values(state.opened).filter(b => cache.some(c => c.key === b.cacheKey && c.pinned));
  const displayed = tab === 'offline' ? savedBooks.map(b => ({...b, formats:[b.format]})) :
    online ? books : Array.from(new Map([...books, ...Object.values(state.opened)].map(b => [b.uuid,b])).values());
  $('shelf-title').textContent = tab === 'offline' ? '연결 없이도, 언제든.' : '오늘은 어떤 책을 읽을까요?';
  $('book-count').textContent = `${tab === 'offline' ? displayed.length : online ? total : displayed.length}권`;
  $('books').replaceChildren(); visible('empty', displayed.length === 0); visible('more', tab === 'all' && nextOffset !== null && online);
  $('search-form').hidden = tab === 'offline';
  for (const book of displayed) {
    const article = node('article','book-card'), cover = addCover(book);article.dataset.shelfId=book.uuid;
    cover.setAttribute('aria-label', `${book.title} 읽기`); cover.onclick = () => chooseFormat(book);
    const info = node('div','book-info'); info.append(node('h3','',book.title),node('p','',book.authors.join(' · ')));
    const meta = node('div','book-meta'); meta.append(node('span','',book.formats.join(' · ')));
    const saved = Object.values(state.opened).find(b => b.uuid === book.uuid && cache.some(c => c.key === b.cacheKey && c.pinned));
    const button = node('button','',saved ? '✓ 보관 중' : '↓ 보관');
    button.onclick = () => saved ? removeSaved(saved) : chooseFormat(book, true);
    if (!native && !demo) { button.hidden = true; }
    meta.append(button); info.append(meta); article.append(cover,info); $('books').append(article);
  }
  $('continue').replaceChildren();
  const recent=recentBookKeys(state);
  if (recent.length && tab === 'all') {
    const heading=node('div','recent-heading');heading.append(node('h2','','읽고 있는 책'),node('span','',`${recent.length}권 · 최근 읽은 순`));
    const list=node('div','recent-list');
    for(const key of recent){
      const book=state.opened[key],position=state.positions[key]?.position;
      const button=node('button','recent-book');button.setAttribute('aria-label',`${book.title} 이어 읽기`);button.dataset.bookKey=key;
      button.append(addCover(book,true));
      const detail=node('span','recent-detail');detail.append(node('strong','',book.title),node('span','recent-author',book.authors.join(' · ')),node('span','recent-position',`${book.format} · ${positionLabel(position)}`));
      button.append(detail,node('span','recent-arrow','이어 읽기 →'));button.onclick=()=>openBook(book,book.format);list.append(button);
    }
    $('continue').append(heading,list);
  }
  renderedShelfKey=shelfKey();restoringShelf=false;restoreShelfPosition(bookmark);updateShelfTop();
}
async function chooseFormat(book, pin = false) {
  let fmt = book.formats[0];
  if (book.formats.length > 1) {
    const dialog = $('conflict'); $('conflict-description').textContent = '읽을 파일 형식을 선택해 주세요.';
    dialog.querySelector('h2').textContent = book.title;
    $('remote-choice').textContent = 'EPUB · 글자 크기 조절 가능'; $('local-choice').textContent = 'PDF · 원본 페이지 그대로';
    const answer = await showDialog(dialog); if (!answer) return; fmt = answer === 'remote' ? 'EPUB' : 'PDF';
  }
  await openBook(book, fmt, pin);
}
function showDialog(dialog) {
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue), {once:true}); dialog.returnValue = ''; dialog.showModal();
  });
}
async function confirmAction(title, description) {
  $('confirm-title').textContent = title; $('confirm-description').textContent = description;
  return await showDialog($('confirm-dialog')) === 'yes';
}
function positionLabel(position) {
  return !position ? '처음부터' : position.cfi ? `${Math.round((position.percentage || 0) * 100)}%` : `${position.page}페이지`;
}
async function resolveConflict(local, remote) {
  if(native&&speechStatus.status==='playing'&&speechStatus.bookKey===active?.key){await rpc('ttsPause');await refreshSpeech(false);}
  const dialog = $('conflict'); dialog.querySelector('h2').textContent = '어디서 이어 읽을까요?';
  $('conflict-description').textContent = '이 기기와 다른 기기에서 각각 읽었어요. 이어 읽을 위치를 선택해 주세요.';
  $('remote-choice').textContent = `서버에 저장된 위치 · ${positionLabel(remote.position)}`;
  $('local-choice').textContent = `이 기기에서 읽던 위치 · ${positionLabel(local.position)}`;
  return showDialog(dialog);
}
async function syncEntry(key, restore = false) {
  if (!online || !state.positions[key]) return;
  if (syncing.has(key)) return syncing.get(key);
  const work = (async () => {
    try {
      let local = state.positions[key];
      const response = await api(`books/${local.bookId}/${local.format}/progress`);
      if (response.status !== 200) throw Error(apiErrorMessage(response,'읽기 위치를 확인하지 못했어요.'));
      const remote = response.body;
      local=state.positions[key];if(!local)return;
      let plan = planSync(local, remote);
      if (plan === 'changed') {
        $('sync-status').textContent = '원본 책 변경됨 · 책장을 새로고침해 주세요';
        return;
      }
      if (remote.fingerprint && remote.fingerprint !== local.fingerprint) {
        // The server position belongs to the previous edition: keep its revision
        // for CAS, but never apply its CFI/page to the replacement file.
        local = {...local, revision:remote.revision}; state.positions[key] = local;
        if (!local.dirty) { await persist(); return; }
        plan = 'push';
      }
      if (plan === 'remote' || plan === 'ack') {
        state.positions[key] = {...local, position:remote.position || local.position, revision:remote.revision, dirty:false, updatedAt:remote.updatedAt};
        await persist(); if (restore && active?.key === key && remote.position) await displayPosition(remote.position);
      } else {
        if (plan === 'conflict') {
          const choice = await resolveConflict(local,remote);
          if (!choice) return;
          if (choice === 'remote') {
            state.positions[key] = {...local, position:remote.position, revision:remote.revision, dirty:false,localAt:Date.now()};
            await persist(); if (active?.key === key && remote.position) await displayPosition(remote.position); return;
          }
          local = {...state.positions[key], revision:remote.revision, mutationId:id()}; state.positions[key] = local;
        }
        // Snapshot before sending; retain any page turns that occur while this PUT is in flight.
        const sent = {...state.positions[key]};
        const saved = await api(`books/${sent.bookId}/${sent.format}/progress`, 'PUT', {
          revision:sent.revision, position:sent.position, fingerprint:sent.fingerprint, mutationId:sent.mutationId});
        if (saved.status === 409) { $('sync-status').textContent = '다른 기기 위치 변경 감지 · 다음 동기화에서 확인'; return; }
        if (saved.status !== 200) throw Error(saved.body.error || '동기화하지 못했어요.');
        state.positions[key] = finishSave(state.positions[key],sent.mutationId,saved.body); await persist();
      }
      $('sync-status').textContent = state.positions[key].dirty ? '기기에 저장됨 · 동기화 대기' : '✓ 읽기 위치 동기화됨';
    } catch (e) {
      $('sync-status').textContent = accessPaused ? `기기에 저장됨 · HTTP ${pauseStatus}으로 동기화 중단` : '기기에 저장됨 · 연결되면 동기화';
      if (/로그인/.test(errorMessage(e))) msg(errorMessage(e));
    }
  })();
  syncing.set(key,work); try { await work; } finally { syncing.delete(key); }
}
async function syncRecent(){
  if(!online||accessPaused||!serverRecent)return;
  if(recentLoading)return recentLoading;
  recentLoading=(async()=>{
    try{
      const response=await api('recent');
      if(response.status!==200)throw Error(apiErrorMessage(response,'서버의 읽고 있는 책 목록을 불러오지 못했어요.'));
      mergeServerRecent(state,response.body.books||[],active?.key);await persist();
      if(!active)renderLibrary();
    }catch(e){if(!accessPaused)msg(errorMessage(e));}
  })();
  try{await recentLoading;}finally{recentLoading=null;}
}
async function syncAll() {
  for (const [key, value] of Object.entries(state.positions || {})) if (value.dirty) await syncEntry(key);
  await syncRecent();
}
async function openBook(book, fmt, pin = false) {
  if(!active&&rememberShelf())persist();
  if (active) await closeReader();
  busy(pin ? '오프라인으로 보관하는 중' : '책과 읽던 위치를 불러오는 중');
  try {
    const key = keyFor(book,fmt);
    if (online) {
      // Refresh metadata so a replaced EPUB is not opened with an old CFI or stale cache.
      let fresh;
      try { fresh = await api(`books/${book.id}`); } catch { setOnline(false); }
      if (fresh?.status === 200) book = fresh.body;
      else if (fresh) throw Error(apiErrorMessage(fresh,'책 정보를 불러오지 못했어요.'));
    }
    const fingerprint = book.fingerprints[fmt];
    if (state.positions[key]?.fingerprint !== fingerprint && state.positions[key]?.position) {
      const proceed = await confirmAction('책 파일이 변경됐어요', '이전 위치를 그대로 적용하기 어려워요. 새 파일을 처음부터 열까요? 이전 기록은 기기에 별도로 남겨 둡니다.');
      if (!proceed) return;
      state.archivedPositions ||= {}; state.archivedPositions[`${key}:${Date.now()}`] = state.positions[key]; delete state.positions[key];
    }
    state.positions[key] ||= {bookId:book.id, format:fmt, fingerprint, position:null, revision:0, dirty:false};
    if(native)await refreshSpeech(false);
    const positionSync = syncEntry(key);
    const file = await rpc('openBook', {id:book.id, uuid:book.uuid, format:fmt, fingerprint});
    await positionSync;
    const opened = {...book, format:fmt, cacheKey:file.key}; state.opened[key] = opened;
    if (pin) {
      await rpc('pin',{key:file.key,pinned:true}); cache = await rpc('cacheList'); await persist(); renderLibrary(); msg('오프라인 보관을 완료했어요.'); return;
    }
    shelfReady=false;active = {book, format:fmt, key, cacheKey:file.key, pinned:file.pinned};speechShown=''; state.lastKey = key; await persist();
    readingChrome.reset();
    visible('library',false); visible('reading'); $('reader-title').textContent = book.title;
    visible('tts-controls',false);
    document.documentElement.classList.add('reading-open');
    visible('reader-options',false); visible('toc',false); $('viewer').replaceChildren(); $('viewer').className = fmt === 'PDF' ? 'pdf-viewer' : '';
    visible('font-control',fmt === 'EPUB'); visible('pdf-control',fmt === 'PDF'); visible('page-form',fmt === 'PDF'); visible('chapter-label',fmt !== 'PDF');
    $('toc-button').textContent = fmt === 'EPUB' ? '목차' : '페이지 이동';
    $('pin-book').hidden = !native && !demo; updatePinButton(); await updateReaderState();
    suppress = true; acceptEpubLocation = false;
    if (demo) await openDemoReader();
    else if (fmt === 'EPUB') await openEpub(file.url, state.positions[key].position);
    else await openPdf(file.url, state.positions[key].position);
    state.opened[key].lastReadAt=Date.now();state.recentKeys=[key,...state.recentKeys.filter(k=>k!==key)].slice(0,100);await persist();
    suppress = false; $('sync-status').textContent = accessPaused ? `HTTP ${pauseStatus} · 기기에 저장 · ${pauseStatus===401?'로그인 갱신 필요':'요청 중단'}` : state.positions[key].dirty ? '기기에 저장됨 · 동기화 대기' : online ? '✓ 읽기 위치 동기화됨' : '오프라인 · 기기에 저장';
    cache = await rpc('cacheList');
    if(native)await refreshSpeech(true);
  } catch (e) {
    suppress = false; if (active) await cleanupReader(); showLibrary();
    $('shelf-error').textContent = errorMessage(e); visible('shelf-error'); msg(errorMessage(e));
  } finally { ready(); }
}
function recordPosition(position) {
  if (!active || suppress) return;
  const current = state.positions[active.key];
  if (samePosition(current.position,position)) return;
  state.positions[active.key] = {...current, position, dirty:true, mutationId:id(), localAt:Date.now()};
  persist(); $('sync-status').textContent = '기기에 저장됨 · 동기화 대기';
}
async function openEpub(url, position) {
  const data = await (await fetch(url)).arrayBuffer();
  reader = ePub(data, {replacements:'blobUrl'});
  const rendition = reader.renderTo('viewer', {width:'100%', height:'100%', spread:'none', flow:'paginated', allowScriptedContent:false});
  reader._rendition = rendition;
  applyEpubTheme();
  rendition.themes.fontSize(`${state.settings.fontSize}%`);
  rendition.hooks.content.register(contents=>bindPaperTouch(contents.document));
  rendition.hooks.content.register(contents=>{contents.document.documentElement.style.overscrollBehavior='none';contents.document.documentElement.style.touchAction='pan-x';});
  let startX = 0, startY = 0, blockClickUntil = 0;
  rendition.on('touchstart',event => { startX = event.changedTouches[0].screenX; startY = event.changedTouches[0].screenY; });
  rendition.on('touchend',event => {
    const dx = event.changedTouches[0].screenX - startX, dy = event.changedTouches[0].screenY - startY;
    const direction=swipeDirection(dx,dy);
    if(Math.abs(dx)>12||Math.abs(dy)>12)blockClickUntil=Date.now()+500;
    if(direction)turn(direction);
  });
  rendition.on('relocated', location => {
    const percentage = reader.locations.length() ? reader.locations.percentageFromCfi(location.start.cfi) : location.start.percentage || 0;
    const locations=reader.locations.length(),index=locations?reader.locations.locationFromCfi(location.start.cfi):-1;
    $('reading-progress').textContent = index>=0?`${index+1} / ${locations} · ${Math.round(percentage * 100)}%`:`${Math.round(percentage * 100)}%`;
    if (acceptEpubLocation) recordPosition({cfi:location.start.cfi,percentage});
  });
  rendition.on('click', event => {
    if(Date.now()<dragHandledUntil)return;
    if(Date.now()<blockClickUntil)return;
    if (event.target.closest?.('a')) { event.preventDefault(); return; }
    const doc=event.target.ownerDocument;
    if(doc.getSelection()?.toString())return;
    const viewRect=$('viewer').getBoundingClientRect();
    const frameRect=doc.defaultView?.frameElement?.getBoundingClientRect();
    // A paginated EPUB iframe can span several pages. Map its coordinates
    // into the visible viewport instead of dividing by the chapter's width.
    const localX=frameRect ? frameRect.left+event.clientX-viewRect.left : event.clientX;
    const direction=tapDirection(localX,viewRect.width);
    if(direction)turn(direction);else if(!turning)readingChrome.toggle();
  });
  await reader.opened; await reader.ready; await rendition.display(position?.cfi || undefined);
  reader.loaded.navigation.then(navigation => {
    $('toc').replaceChildren(); const add = (items,depth=0) => items.forEach(item => {
      const b = node('button','',item.label.trim()); b.style.paddingLeft = `${12 + depth * 12}px`;
      b.onclick = () => { acceptEpubLocation = true; rendition.display(item.href); visible('toc',false); }; $('toc').append(b); if (item.subitems) add(item.subitems,depth+1);
    }); add(navigation.toc);
  });
  // Generate stable percentages separately; CFI restore does not wait for the entire book to paginate.
  const thisReader = reader;
  reader.locations.generate(1600).then(() => { if (reader === thisReader) rendition.reportLocation(); }).catch(() => {});
}
let pdfPage = 1, pdfZoom = 1;
async function openPdf(url, position) {
  const pdfjs = await import('./vendor/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf-worker.mjs',import.meta.url).href;
  pdf = await pdfjs.getDocument({url, isEvalSupported:false, enableXfa:false,
    cMapUrl:new URL('./vendor/cmaps/',import.meta.url).href, cMapPacked:true,
    standardFontDataUrl:new URL('./vendor/standard_fonts/',import.meta.url).href}).promise;
  pdfPage = Math.min(pdf.numPages,position?.page || 1); pdfZoom = 1; $('pdf-zoom').value = '1';
  $('page-number').max = pdf.numPages; await renderPdf(position?.y || 0);
}
async function renderPdf(y = 0) {
  if (!pdf) return;
  const generation = ++pdfGeneration; renderingPdf = true;
  try {
    const page = await pdf.getPage(pdfPage);
    if (generation !== pdfGeneration || !active) return;
    const natural = page.getViewport({scale:1}), width = Math.max(200,$('viewer').clientWidth - parseFloat(getComputedStyle($('viewer')).paddingLeft) - parseFloat(getComputedStyle($('viewer')).paddingRight));
    const scale = width / natural.width * pdfZoom;
    const viewport = page.getViewport({scale}); const canvas = node('canvas');
    const pixelRatio = Math.min(devicePixelRatio, 2, Math.sqrt(14000000 / (viewport.width * viewport.height)));
    canvas.width = Math.floor(viewport.width * pixelRatio); canvas.height = Math.floor(viewport.height * pixelRatio);
    canvas.style.width = `${viewport.width}px`; canvas.style.height = `${viewport.height}px`;
    await page.render({canvasContext:canvas.getContext('2d'),viewport,transform:[pixelRatio,0,0,pixelRatio,0,0]}).promise;
    if (generation !== pdfGeneration || !active) return;
    $('viewer').replaceChildren(canvas); $('viewer').scrollTop = y * Math.max(0,$('viewer').scrollHeight - $('viewer').clientHeight);
    $('page-number').value = pdfPage; $('reading-progress').textContent = `${pdfPage} / ${pdf.numPages}`;
  } finally { if (generation === pdfGeneration) renderingPdf = false; }
}
async function displayPosition(position) {
  if (!active) return;
  suppress = true;
  acceptEpubLocation = false;
  try {
    if (reader && position.cfi) await reader._rendition.display(position.cfi);
    else if (pdf && position.page) { const page=Math.min(pdf.numPages,position.page);if(page===pdfPage&&$('viewer').querySelector('canvas'))$('viewer').scrollTop=(position.y||0)*Math.max(0,$('viewer').scrollHeight-$('viewer').clientHeight);else{pdfPage=page;await renderPdf(position.y || 0);} }
  } finally { suppress = false; }
}
async function turn(direction) {
  if (!active || suppress || turning) return;
  turning=true; $('viewer').setAttribute('aria-busy','true');
  const turningKey=active.key;
  const animate=!!state.settings.pageAnimation&&!state.settings.eink&&!!$('viewer').animate;
  let curl=null;
  try {
    if(speechStatus.status==='playing'&&speechStatus.bookKey===active.key){await rpc('ttsPause');await refreshSpeech(false);}
    const oldPage=animate&&state.settings.pageEffect==='paper'?await capturePage(direction).catch(()=>null):null;
    if(active?.key!==turningKey){if(oldPage?.nativeCoverId)rpc('turnDispose',{id:oldPage.nativeCoverId}).catch(()=>{});return;}
    if(oldPage){curl=createPaperCurl(oldPage,direction,{duration:state.settings.curlDuration,hold:true});await waitForReaderPaint();}
    if(animate&&!oldPage)await $('viewer').animate([{transform:'translateX(0)',opacity:1},{transform:`translateX(${-direction*18}px)`,opacity:.7}],{duration:70,easing:'ease-in'}).finished.catch(()=>{});
    if(active?.key!==turningKey)return;
    if (reader) { acceptEpubLocation = true; await (direction > 0 ? reader._rendition.next() : reader._rendition.prev()); }
    else if (pdf && !renderingPdf) {
      const next = Math.max(1,Math.min(pdf.numPages,pdfPage + direction));
      if (next === pdfPage) return;
      pdfPage = next; await renderPdf(); recordPosition({page:pdfPage,y:0});
    } else if (demo) demoTurn(direction);
    if(animate&&active){
      if(curl){await waitForReaderPaint();await curl.settle(true);}
      else await $('viewer').animate([{transform:`translateX(${direction*22}px)`,opacity:.7},{transform:'translateX(0)',opacity:1}],{duration:110,easing:'ease-out'}).finished.catch(()=>{});
    }
  } catch (e) { if(active)msg(errorMessage(e)); } finally {curl?.dispose();turning=false;$('viewer').setAttribute('aria-busy','false');}
}
function bindPaperTouch(target){
  target.addEventListener('touchstart',event=>{
    if(!active||turning||!state.settings.pageAnimation||state.settings.eink||state.settings.pageEffect!=='paper'||(pdf&&pdfZoom>1)||event.touches.length!==1)return;
    if(event.target.closest?.('a,button,input,select')||event.target.ownerDocument?.getSelection()?.toString())return;
    const t=event.changedTouches[0],box=$('viewer').getBoundingClientRect();
    const frame=event.target.ownerDocument?.defaultView?.frameElement?.getBoundingClientRect();
    const localY=frame?frame.top+t.clientY-box.top:t.clientY-box.top;
    paperGesture={key:active.key,x:t.screenX,y:t.screenY,dx:0,dy:0,width:box.width,anchor:Math.max(0,Math.min(1,localY/box.height)),started:false,ended:false};
  },{passive:true});
  target.addEventListener('touchmove',event=>{
    const g=paperGesture;if(!g||g.ended)return;
    if(event.touches.length>1){g.ended=true;if(g.started)finishPaperDrag(g,true).catch(()=>{});else paperGesture=null;return;}
    const t=event.changedTouches[0];g.dx=t.screenX-g.x;g.dy=t.screenY-g.y;
    if(!g.started&&Math.abs(g.dy)>Math.abs(g.dx)&&Math.abs(g.dy)>12){paperGesture=null;return;}
    if(!g.started&&Math.abs(g.dx)<12)return;
    event.preventDefault();dragHandledUntil=Date.now()+800;
    if(!g.started){g.started=true;g.direction=g.dx<0?1:-1;turning=true;$('viewer').setAttribute('aria-busy','true');g.prepared=preparePaperDrag(g);}
    updatePaperDrag(g);
  },{passive:false});
  for(const type of ['touchend','touchcancel'])target.addEventListener(type,event=>{
    const g=paperGesture;if(!g)return;
    if(!g.started){paperGesture=null;return;}
    g.ended=true;dragHandledUntil=Date.now()+800;
    finishPaperDrag(g,type==='touchcancel').catch(e=>{if(active)msg(errorMessage(e));});
  },{passive:true});
}
function updatePaperDrag(g){
  g.progress=Math.max(0,Math.min(.96,-g.dx*g.direction/g.width));
  const tilt=(g.anchor-.5)*.55+Math.max(-.15,Math.min(.15,-g.dy/g.width));
  g.curl?.update(g.progress,tilt);
}
async function preparePaperDrag(g){
  const image=await capturePage(g.direction).catch(()=>null);if(!image)return;
  if(active?.key!==g.key||paperGesture!==g){if(image.nativeCoverId)rpc('turnDispose',{id:image.nativeCoverId}).catch(()=>{});return;}
  g.origin=reader?{cfi:reader._rendition.currentLocation()?.start.cfi}:{page:pdfPage,y:$('viewer').scrollTop/Math.max(1,$('viewer').scrollHeight-$('viewer').clientHeight)};
  g.curl=createPaperCurl(image,g.direction,{duration:state.settings.curlDuration,anchor:g.anchor,hold:true});updatePaperDrag(g);
  await waitForReaderPaint();if(active?.key!==g.key||paperGesture!==g)return;
  suppress=true;acceptEpubLocation=false;
  if(reader){await(g.direction>0?reader._rendition.next():reader._rendition.prev());await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));g.preview=reader?._rendition.currentLocation()?.start.cfi!==g.origin.cfi;}
  else if(pdf){const next=Math.max(1,Math.min(pdf.numPages,pdfPage+g.direction));g.preview=next!==pdfPage;pdfPage=next;await renderPdf();}
  await waitForReaderPaint();g.curl.reveal();
}
async function finishPaperDrag(g,cancel){
  let committed=false;
  try{
    await g.prepared;if(active?.key!==g.key||paperGesture!==g)return;
    committed=!cancel&&g.preview&&g.progress>=.3;
    if(g.curl){
      if(!committed&&g.preview){await displayPosition(g.origin);await waitForReaderPaint();}
      await g.curl.settle(committed);
    }
    suppress=false;
    if(committed){
      if(reader){acceptEpubLocation=true;reader._rendition.reportLocation();}
      else if(pdf)recordPosition({page:pdfPage,y:0});
    }
  }catch(e){if(active?.key===g.key&&g.origin&&!committed)await displayPosition(g.origin);throw e;}
  finally{
    g.curl?.dispose();if(paperGesture===g){paperGesture=null;turning=false;suppress=false;$('viewer').setAttribute('aria-busy','false');if(!g.curl&&!cancel&&g.progress>=.3&&active?.key===g.key)queueMicrotask(()=>turn(g.direction));}
  }
}
bindPaperTouch($('viewer'));
let outerStartX=0,outerStartY=0,outerBlockClickUntil=0;
$('viewer').addEventListener('touchstart',event=>{outerStartX=event.changedTouches[0].clientX;outerStartY=event.changedTouches[0].clientY;},{passive:true});
$('viewer').addEventListener('touchend',event=>{
  if(!active)return;
  const t=event.changedTouches[0],dx=t.clientX-outerStartX,dy=t.clientY-outerStartY;
  if(Math.abs(dx)>12||Math.abs(dy)>12)outerBlockClickUntil=Date.now()+500;
  const direction=swipeDirection(dx,dy);
  if(direction&&!(pdf&&pdfZoom>1))turn(direction);
},{passive:true});
$('viewer').addEventListener('click',event=>{
  if(Date.now()<dragHandledUntil)return;
  if(!active || Date.now()<outerBlockClickUntil || window.getSelection()?.toString() || event.target.closest?.('a,button,input,select,textarea'))return;
  const rect=$('viewer').getBoundingClientRect(),direction=tapDirection(event.clientX-rect.left,rect.width);
  if(!direction&&!turning)readingChrome.toggle();else if(!(pdf&&pdfZoom>1))turn(direction);
});
$('viewer').addEventListener('scroll',() => {
  if (!pdf || renderingPdf || suppress || !active) return;
  recordPosition({page:pdfPage,y:$('viewer').scrollTop / Math.max(1,$('viewer').scrollHeight - $('viewer').clientHeight)});
}, {passive:true});
async function cleanupReader() {
  readingChrome.reset();
  document.documentElement.classList.remove('reading-open');
  paperGesture?.curl?.dispose();paperGesture=null;turning=false;suppress=false;
  $('viewer').getAnimations?.().forEach(animation=>animation.cancel());
  pdfGeneration++;
  if (reader) { try { reader.destroy(); } catch {} reader = null; }
  if (pdf) { try { await pdf.destroy(); } catch {} pdf = null; }
  active = null; $('viewer').replaceChildren(); await updateReaderState();
}
async function closeReader() {
  if (!active) return;
  const key = active.key; await persist(); await cleanupReader();
  showLibrary(); syncEntry(key).then(syncRecent).then(renderLibrary);
  if (openedFromWeb && !native) { openedFromWeb = false; history.replaceState(null,'',location.pathname); }
}
async function goHome() {
  if (goingHome) return;
  goingHome = true; $('home-button').disabled = true; $('close-reader').disabled = true;
  try {
  if (active) await closeReader();
  rememberShelf();$('search').value = '';catalogQuery='';resetShelfPosition();
  if (booksLoading) { try { await booksLoading; } catch {} }
  document.querySelector('[data-tab=all]').click();
  if (state.homeCatalog) { books = state.homeCatalog; total = state.homeTotal || books.length; }
  showLibrary(); window.scrollTo(0,0);
  if (online && !accessPaused) {
    try { await loadBooks(); await syncAll(); } catch (e) { msg(errorMessage(e)); }
  }
  } finally { goingHome = false; $('home-button').disabled = false; $('close-reader').disabled = false; }
}
async function updateReaderState() { await rpc('readerState',{open:!!active, reverse:state.settings?.reverse, volume:state.settings?.volume}); }
function updatePinButton() { $('pin-book').textContent = active?.pinned ? '✓ 오프라인 보관 중' : '↓ 오프라인 보관'; }
async function removeSaved(book) {
  if (!await confirmAction('오프라인 보관을 해제할까요?', '기기에 저장한 파일을 삭제합니다. NAS 원본과 읽기 위치는 유지돼요.')) return;
  await rpc('removeCache',{key:book.cacheKey}); cache = await rpc('cacheList'); renderLibrary();
}
$('pin-book').onclick = async () => {
  try {
    if (!active) return;
    await rpc('pin',{key:active.cacheKey,pinned:!active.pinned}); active.pinned = !active.pinned;
    cache = await rpc('cacheList'); updatePinButton(); msg(active.pinned ? '오프라인 보관을 완료했어요.' : '오프라인 보관을 해제했어요.');
  } catch (e) { msg(errorMessage(e)); }
};
document.querySelectorAll('[data-tab]').forEach(button => button.onclick = () => {
  rememberShelf();shelfReady=false;
  tab = button.dataset.tab; document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('selected',b === button));
  visible('shelf',tab !== 'settings'); visible('settings',tab === 'settings');if(tab!=='settings'){state.shelfNavigation||={views:{}};state.shelfNavigation.tab=tab;state.shelfNavigation.query=catalogQuery;}renderLibrary();persist();
});
$('refresh').onclick = async () => {
  if(pauseStatus===401){await showLogin();return;}
  if (refreshing) return;
  refreshing = true; $('refresh').disabled = true;
  busy('책장과 읽기 위치를 새로고침하는 중');
  try {
    await rpc('resumeRequests'); accessPaused = false; pauseStatus=0; $('refresh').textContent = '↻ 새로고침';
    await rpc('bootstrap'); setOnline(true);resetShelfPosition();await loadBooks(); await syncAll(); cache = await rpc('cacheList'); renderLibrary(); msg('서재를 최신 상태로 맞췄어요.');
  }
  catch (e) { setOnline(false); renderLibrary(); $('shelf-error').textContent = errorMessage(e); visible('shelf-error'); msg(errorMessage(e)); }
  finally { ready(); refreshing = false; $('refresh').disabled = false; }
};
$('more').onclick = () => loadBooks(true).catch(e => msg(errorMessage(e)));
$('search-form').onsubmit = event => {event.preventDefault();rememberShelf();catalogQuery=$('search').value.trim();resetShelfPosition();loadBooks().catch(e => msg(errorMessage(e))); };
$('close-reader').onclick = goHome;
$('home-button').onclick = goHome;
$('prev-page').onclick = () => turn(-1); $('next-page').onclick = () => turn(1);
$('reader-settings').onclick = () => visible('reader-options',$('reader-options').hidden);
$('toc-button').onclick = () => { if (pdf) { visible('reader-options',false); $('page-number').focus(); } else visible('toc',$('toc').hidden); };
$('font-size').onchange = event => { state.settings.fontSize = Number(event.target.value); if (reader) { acceptEpubLocation = true; reader._rendition.themes.fontSize(`${state.settings.fontSize}%`); } persist(); };
$('pdf-zoom').onchange = event => { pdfZoom = Number(event.target.value); renderPdf(state.positions[active.key]?.position?.y || 0).catch(e => msg(errorMessage(e))); };
$('page-form').onsubmit = async event => {
  event.preventDefault(); if (!pdf) return;
  pdfPage = Math.max(1,Math.min(pdf.numPages,Number($('page-number').value) || 1)); await renderPdf(); recordPosition({page:pdfPage,y:0});
};
for (const name of ['volume','reverse']) $(name + '-toggle').onchange = async event => { state.settings[name] = event.target.checked; await persist(); await updateReaderState(); };
for(const name of ['eink','animation'])$(name+'-toggle').onchange=async event=>{
  state.settings[name==='eink'?'eink':'pageAnimation']=event.target.checked;
  $('animation-toggle').disabled=state.settings.eink;$('animation-toggle').checked=state.settings.pageAnimation&&!state.settings.eink;await persist();
};
function storedDarkTheme(fallback=false){
  try{const theme=localStorage.getItem('booknest:appearance');return theme==='dark'?true:theme==='light'?false:!!fallback;}catch{return !!fallback;}
}
async function setDarkTheme(dark){
  state.settings||={};state.settings.dark=!!dark;
  try{localStorage.setItem('booknest:appearance',dark?'dark':'light');}catch{msg('화면 설정을 저장하지 못했어요. 저장 공간을 확인해 주세요.');}
  applyTheme();
  if(account)await persist();
}
for(const id of ['dark-toggle','reader-dark-toggle'])$(id).onchange=event=>setDarkTheme(event.target.checked);
$('home-theme-toggle').onclick=()=>setDarkTheme(!state.settings?.dark);
$('page-effect').onchange=async event=>{state.settings.pageEffect=event.target.value;await persist();};
$('curl-speed').onchange=async event=>{state.settings.curlDuration=Number(event.target.value);await persist();};
async function showLogin(){
  if(!native&&!demo){location.assign(`${base}login?next=${encodeURIComponent(location.pathname)}`);return;}
  if(state.positions)await persist();if(active)await closeReader();
  authenticating=true;
  if(account?.name)$('login-form').elements.username.value=account.name;
  $('login-form').elements.password.value='';$('login-error').textContent='기존 책과 읽기 기록을 유지한 채 로그인만 갱신합니다.';
  if(native)fillRememberedLogin(await rpc('rememberedLogin'));
  visible('library',false);visible('reading',false);visible('login');
}
$('reauth-button').onclick=showLogin;$('reauth-shortcut').onclick=showLogin;
$('logout').onclick = async () => {
  if (!await confirmAction('이 기기에서 로그아웃할까요?', '저장한 책과 아직 동기화하지 못한 기기 기록이 삭제됩니다. 연결할 수 있다면 먼저 새로고침해 주세요.')) return;
  await persist(); await syncAll(); await saveQueue; await rpc('logout'); location.reload();
};
window.booknestTurn = turn;
window.booknestBack = () => {
  if ($('release-notes').open) { $('release-notes').close(); return true; }
  if ($('conflict').open || $('confirm-dialog').open) { document.querySelector('dialog[open]').close(); return true; }
  if (active) { closeReader(); return true; }
  if (tab !== 'all') { document.querySelector('[data-tab=all]').click(); return true; } return false;
};
window.booknestPause = () => { if(!account)return;rememberShelf();persist(); if (active) syncEntry(active.key); };
window.booknestAccessDenied = pauseAccess;
async function reconnect(restorePosition = false) {
  if (!account || document.hidden) return;
  if(native)await refreshSpeech(true);
  if(accessPaused || authenticating)return;
  try {
    await rpc('bootstrap'); setOnline(true); await syncAll();
    if (active) await syncEntry(active.key,restorePosition);
  } catch { setOnline(false); }
}
window.addEventListener('online', async () => {
  await reconnect(true);
});
window.addEventListener('offline', () => setOnline(false));
let resizeTimer;
const resizeReader=() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (pdf && active) renderPdf(state.positions[active.key]?.position?.y || 0).catch(e => msg(errorMessage(e)));
  },150);
};
window.addEventListener('resize',resizeReader);
// Menu changes resize the flex viewport without resizing the browser window.
if(window.ResizeObserver)new ResizeObserver(resizeReader).observe($('viewer'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden){speechShown='';window.booknestPause();} else reconnect(true);
});
window.booknestResume=()=>{speechShown='';refreshSpeech(true);};
document.addEventListener('keydown', event => {
  if (!active || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return;
  if (['ArrowRight','PageDown'].includes(event.key)) { event.preventDefault(); turn(state.settings.reverse ? -1 : 1); }
  if (['ArrowLeft','PageUp'].includes(event.key)) { event.preventDefault(); turn(state.settings.reverse ? 1 : -1); }
});
setInterval(() => { if (online && active && state.positions[active.key]?.dirty && !document.hidden) syncEntry(active.key); },8000);
setInterval(() => {
  if (!accessPaused && !online && Object.values(state.positions || {}).some(p => p.dirty)) reconnect(true);
},30000);

// Explicit preview mode only. Fictional sample titles; never used for a live account.
const demoBooks = [
  {id:1,uuid:'preview-1',title:'느리게 읽는 마음',authors:['김서림'],formats:['EPUB']},
  {id:2,uuid:'preview-2',title:'숲으로 가는 문장들',authors:['이도윤'],formats:['EPUB']},
  {id:3,uuid:'preview-3',title:'작은 일상의 기록',authors:['박여울'],formats:['PDF']},
  {id:4,uuid:'preview-4',title:'밤을 걷는 도서관',authors:['정하은'],formats:['EPUB']},
  {id:5,uuid:'preview-5',title:'여행의 빈 페이지',authors:['서지안'],formats:['EPUB','PDF']},
  {id:6,uuid:'preview-6',title:'오래 머무는 생각',authors:['한유진'],formats:['PDF']}
].map(b => ({...b,fingerprints:Object.fromEntries(b.formats.map(f => [f,'a'.repeat(64)]))}));
let demoState, demoPage = 1;
async function demoRpc(op,args) {
  if (op === 'restore') {
    return {server:'https://calibre.example.org/',account:'preview',user:{id:1,name:'내 계정'}};
  }
  if (op === 'bootstrap' || op === 'login') return {protocol:1,user:{id:1,name:'내 계정'},csrf:'preview'};
  if (op === 'stateGet') {
    const b = demoBooks[0], key = keyFor(b,'EPUB');
    demoState = {catalog:demoBooks,positions:{[key]:{bookId:1,format:'EPUB',fingerprint:'a'.repeat(64),position:{cfi:'epubcfi(/6/2!/4/2/1:0)',percentage:.34},revision:4,dirty:false}},
      opened:{[key]:{...b,format:'EPUB',cacheKey:'preview.epub'}},lastKey:key}; return structuredClone(demoState);
  }
  if (op === 'stateSet') { demoState = structuredClone(args); return true; }
  if (op === 'cacheList') return [{key:'preview.epub',size:123456,pinned:true}];
  if (op === 'openBook') return {key:'preview.epub',url:'',pinned:true};
  if (op === 'api') {
    if (args.path.includes('/progress')) return {status:200,body:{revision:4,position:demoState.positions['preview-1:EPUB'].position,sourceFingerprint:'a'.repeat(64),fingerprint:'a'.repeat(64)}};
    const match = args.path.match(/books\/(\d+)$/); if (match) return {status:200,body:demoBooks.find(b => b.id === Number(match[1]))};
    return {status:200,body:{books:demoBooks,total:6,nextOffset:null}};
  }
  return true;
}
async function openDemoReader() {
  const page = node('article'); page.style.cssText = 'max-width:650px;margin:0 auto;padding:42px 38px;font-family:serif;font-size:20px;line-height:2.15;color:#111';
  page.append(node('p','eyebrow','제3장 · 머무는 시간'),node('h2','','한 문장에 머무는 일'));
  const paragraphs = ['책을 펼치면 세상의 속도가 조금 느려진다. 창밖으로 지나가던 풍경도, 하루 동안 쌓인 생각도 잠시 제자리에 머문다. 우리는 그렇게 한 문장 앞에 앉는다.',
    '빠르게 읽는 것보다 오래 기억하는 일이 좋아졌다. 마음에 닿는 문장을 만나면 페이지를 넘기지 않고 가만히 바라보았다. 그 문장이 오늘의 나에게 무슨 말을 건네는지 기다렸다.',
    '어떤 책은 먼 곳으로 데려가고, 어떤 책은 지금 내가 있는 자리를 새롭게 보여준다. 어제와 같은 방, 같은 의자에 앉아 있어도 책을 덮은 뒤의 풍경은 조금 달라져 있다.',
    '잠깐의 여백이면 충분했다. 따뜻한 차 한 잔과 창가의 빛, 그리고 아직 읽지 않은 몇 장의 종이. 그 사이에서 나의 시간은 다시 나의 것이 되었다.'];
  for (const text of paragraphs) { const p = node('p','',text); p.style.marginTop = '24px'; page.append(p); }
  const note = node('p','','※ 미리보기용 가상 도서와 예시 본문입니다.'); note.style.cssText = 'font:11px system-ui;color:#666;margin-top:28px'; page.append(note);
  $('viewer').append(page); $('reading-progress').textContent = '34%'; $('chapter-label').textContent = '제3장 · 머무는 시간';
}
function demoTurn(direction) { demoPage = Math.max(1,demoPage + direction); $('reading-progress').textContent = `${34 + demoPage - 1}%`; }

const comics=initComics({rpc,native,notify:msg,onLeaveLibrary:async()=>{if(rememberShelf())await persist();},onLibrary:()=>restoreShelfPosition()});
state.settings={dark:storedDarkTheme()};applyTheme();
start();
if(native)showReleaseNotes();
initAppUpdates({rpc,native});
