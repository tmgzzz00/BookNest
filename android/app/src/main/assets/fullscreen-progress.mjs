const key='booknest:fullscreen-progress';
export function initFullscreenProgress(){
 let enabled=true;try{enabled=localStorage.getItem(key)!=='off';}catch{}
 const controls=[];
 function apply(){document.documentElement.classList.toggle('hide-fullscreen-progress',!enabled);for(const input of controls)input.checked=enabled;}
 for(const selector of ['#reader-options','#comic-reader .reader-toolbar','#settings']){
  const host=document.querySelector(selector);if(!host)continue;
  const label=document.createElement('label');label.className='fullscreen-progress-setting';
  const input=document.createElement('input');input.type='checkbox';input.dataset.fullscreenProgress='';
  label.append(input,document.createTextNode('전체 화면 쪽수 표시'));host.append(label);controls.push(input);
  input.addEventListener('change',()=>{enabled=input.checked;try{localStorage.setItem(key,enabled?'on':'off');}catch{}apply();});
 }
 for(const [rootId,sourceId] of [['reading','reading-progress'],['comic-reader','comic-total']]){
  const root=document.getElementById(rootId),source=document.getElementById(sourceId);
  const indicator=document.createElement('div');indicator.className='fullscreen-progress';indicator.setAttribute('aria-label','읽기 진행');root.append(indicator);
  const update=()=>{indicator.textContent=rootId==='reading'?source.textContent:document.getElementById('comic-page').value+' '+source.textContent;};
  new MutationObserver(update).observe(source,{childList:true,characterData:true,subtree:true});update();
 }
 apply();
}
