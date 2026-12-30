export const displayAppVersion=value=>String(value||'').replace(/^(\d+\.\d+)\.0(?:-public)?$/, '$1');
export function initAppUpdates({rpc,native}){
 if(!native)return;
 const key='booknest:auto-update-check',lastKey='booknest:update-checked-at';
 const bar=document.getElementById('appearance-bar');
 const open=document.createElement('button');open.id='app-update-check';open.textContent='앱 업데이트';bar.prepend(open);
 const dialog=document.createElement('dialog');dialog.id='app-update-dialog';dialog.setAttribute('aria-labelledby','app-update-title');
 dialog.innerHTML='<p class="eyebrow">BOOKNEST · GITHUB</p><h2 id="app-update-title">앱 업데이트</h2><p id="app-update-status" role="status"></p><pre id="app-update-notes"></pre><label class="update-auto"><input id="app-update-auto" type="checkbox">앱 실행 시 새 버전 확인</label><button id="app-update-action" class="primary" hidden>다운로드 및 설치</button><button id="app-update-retry" class="secondary">다시 확인</button><button id="app-update-close" class="secondary">닫기</button>';
 document.body.append(dialog);
 const $=id=>document.getElementById(id),status=$('app-update-status'),action=$('app-update-action'),retry=$('app-update-retry'),auto=$('app-update-auto');
 let enabled=true,checking=false,working=false,ready=false,available=false,showTimer=null;
 try{enabled=localStorage.getItem(key)!=='off';}catch{}auto.checked=enabled;
 auto.onchange=()=>{enabled=auto.checked;try{localStorage.setItem(key,enabled?'on':'off');}catch{}if(!enabled){clearTimeout(showTimer);showTimer=null;}};
 function showWhenIdle(){
  if(!enabled||dialog.open)return;
  if(document.hidden||document.querySelector('dialog[open]')||document.documentElement.matches('.reading-open,.comic-reading')){showTimer=setTimeout(showWhenIdle,2000);return;}
  dialog.showModal();
 }
 async function check(manual=false){
  if(checking||working)return;checking=true;available=false;ready=false;action.hidden=true;retry.disabled=true;$('app-update-notes').textContent='';status.textContent='GitHub에서 새 버전을 확인하는 중…';
  try{
   const info=await rpc('updateCheck');
   if(!info||typeof info.available!=='boolean')throw Error('업데이트 정보를 확인하지 못했어요.');
   try{localStorage.setItem(lastKey,String(Date.now()));}catch{}
   available=info.available;
   if(available){status.textContent=`${displayAppVersion(info.currentVersion)} → ${displayAppVersion(info.version)} · ${(info.size/1024/1024).toFixed(1)}MB`;$('app-update-notes').textContent=info.notes||'';action.textContent='다운로드 및 설치';action.hidden=false;if(!manual)showWhenIdle();}
   else if(info.unsupported)status.textContent='이 설치본은 GitHub 업데이트를 지원하지 않습니다.';
   else status.textContent=info.unpublished?'아직 등록된 업데이트가 없습니다.':`최신 버전입니다. (${displayAppVersion(info.currentVersion)})`;
  }catch(e){status.textContent='확인 실패: '+(e.message||String(e));}
  finally{checking=false;retry.disabled=false;}
 }
 open.onclick=()=>{clearTimeout(showTimer);if(!dialog.open)dialog.showModal();if(!working)check(true);};
 retry.onclick=()=>check(true);
 $('app-update-close').onclick=()=>dialog.close();
 action.onclick=async()=>{
  if(working||!available)return;working=true;action.disabled=true;retry.disabled=true;
  try{
   if(!ready){status.textContent='업데이트 다운로드 및 서명 확인 중… 앱을 열어 두세요.';await rpc('updateDownload');ready=true;}
   action.textContent='설치 승인 화면 열기';
   const result=await rpc('updateInstall');
   status.textContent=result.permissionRequired?'설정 화면에서 ‘이 출처 허용’을 켠 뒤 돌아와 ‘설치 승인 화면 열기’를 눌러주세요.':'Android 설치 화면에서 업데이트를 승인해 주세요. 취소했다면 다시 열 수 있어요.';
  }catch(e){status.textContent='업데이트 실패: '+(e.message||String(e));action.textContent=ready?'설치 승인 화면 열기':'다운로드 다시 시도';}
  finally{working=false;action.disabled=false;retry.disabled=false;}
 };
 let last=0;try{last=Number(localStorage.getItem(lastKey))||0;}catch{}
 if(enabled&&(Date.now()-last>6*60*60*1000||last>Date.now()))check(false);
 return {check};
}
