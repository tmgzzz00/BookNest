const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]+$/.test(value);
export function comicTitle(book){return book.metadata?.title||book.name||'제목 없는 만화';}
export function chooseService(calibre,komga,last='library'){
 if(calibre&&!komga)return 'library';if(komga&&!calibre)return 'comics';
 return calibre&&komga&&last==='comics'?'comics':'library';
}
export function comicListRequest({series=null,page=0,search='',reading=false,mode=reading?'reading':'all',category='',collectionSeries=[]}={}){
 if(series&&!validId(series))throw Error('올바르지 않은 시리즈입니다.');
 if(!['all','latest','updated','reading'].includes(mode))throw Error('올바르지 않은 책장 메뉴입니다.');
 const selected=parseComicCategory(category),books=!!series||['reading','latest'].includes(mode);
 const q=new URLSearchParams({page:String(Math.max(0,page|0)),size:'40'});
 const text=search.trim().slice(0,200);
 if(series){
  q.set('sort',mode==='reading'?'readProgress.lastModified,desc':'metadata.numberSort,asc');
  if(mode==='reading')q.set('read_status','IN_PROGRESS');
  return {path:`api/v1/series/${series}/books?${q}`,method:'GET',kind:'books'};
 }
 if(mode==='reading')q.set('sort','readProgress.lastModified,desc');
 if(mode==='latest')q.set('sort','createdDate,desc');
 if(mode==='updated')q.set('sort','lastModifiedDate,desc');
 if(selected?.type==='collection'&&books){
  const ids=[...new Set(collectionSeries.filter(validId))];
  if(!ids.length)return {empty:true,kind:'books'};
  const conditions=[{anyOf:ids.map(id=>({seriesId:{operator:'is',value:id}}))}];
  if(mode==='reading')conditions.push({readStatus:{operator:'is',value:'IN_PROGRESS'}});
  return {path:`api/v1/books/list?${q}`,method:'POST',kind:'books',body:{condition:{allOf:conditions},...(text?{fullTextSearch:text}:{})}};
 }
 if(selected)q.set(selected.type==='library'?'library_id':'collection_id',selected.id);
 if(text)q.set('search',text);
 if(mode==='reading')q.set('read_status','IN_PROGRESS');
 return {path:`api/v1/${books?'books':'series'}?${q}`,method:'GET',kind:books?'books':'series'};
}
export function comicListPath(options={}){return comicListRequest(options).path;}
export function comicImage(account,item,kind='books',page=null){
 if(!/^[a-f0-9]{64}$/.test(account)||!validId(item.id)||!['books','series'].includes(kind))throw Error('이미지 정보를 확인해 주세요.');
 let hash=0;for(const c of `${item.fileHash||''}:${item.lastModified||''}:${item.media?.pagesCount||0}`)hash=(hash*31+c.charCodeAt(0))|0;
 const stamp=(hash>>>0).toString(16);
 return `https://appassets.androidplatform.net/komga/${account}/${kind}/${item.id}/${page===null?'thumbnail':`pages/${Math.max(1,page|0)}`}/${stamp}`;
}
export function pageChoice(book,pending){
 const total=Number(book.media?.pagesCount)||0,remote=book.readProgress;
 const wanted=pending?.page||remote?.page||1;
 return Math.max(1,Math.min(total||1,wanted));
}
export function remoteChanged(pending,progress){
 return !!pending&&!!progress&&progress.page!==pending.page&&
  (progress.lastModified||'')!==(pending.baseModified||'')&&progress.page!==(pending.basePage||1);
}
export function comicSpread(page,total,mode='auto',width=0){
 const first=Math.max(1,Math.min(Math.max(1,total),page|0));
 const two=mode==='two'||(mode==='auto'&&width>=600);
 return two&&first<total?[first,first+1]:[first];
}

export function parseComicCategory(value){
 if(!value)return null;const match=/^(library|collection):([A-Za-z0-9_-]+)$/.exec(value);
 if(!match)throw Error('올바르지 않은 Komga 분류입니다.');return {type:match[1],id:match[2]};
}
export function comicCategories(libraries,collections){
 const rows=[];
 for(const [type,entries] of [['library',libraries],['collection',collections]])for(const item of entries||[]){
  if(validId(item?.id)&&typeof item.name==='string')rows.push({value:`${type}:${item.id}`,label:item.name,type});
 }
 return rows;
}

// Follow the server's numeric series order across every result page.
export async function nextComicInSeries(api,seriesId,bookId){
 if(!validId(seriesId)||!validId(bookId))return null;
 let found=false;
 for(let page=0;page<10000;page++){
  const request=comicListRequest({series:seriesId,page});
  const result=await api(request.path);
  if(!Array.isArray(result?.content))throw Error('다음 권 목록을 확인하지 못했어요.');
  for(const book of result.content){
   if(found&&book.id!==bookId){if(!validId(book.id))throw Error('다음 권 정보를 확인하지 못했어요.');return book;}
   if(book.id===bookId)found=true;
  }
  if(result.last===true||!result.content.length||(result.totalPages!=null&&page+1>=result.totalPages)||(result.last==null&&result.totalPages==null&&result.content.length<40))return null;
 }
 throw Error('다음 권 목록이 너무 커서 확인하지 못했어요.');
}
