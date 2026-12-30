import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nextComicInSeries,chooseService,comicListPath,comicListRequest,comicImage,pageChoice,remoteChanged,comicSpread,comicCategories,parseComicCategory} from '../android/app/src/main/assets/komga-core.mjs';
test('only authenticated service opens first, both remember last tab, neither opens login',()=>{
 assert.equal(chooseService(false,true,'library'),'comics');assert.equal(chooseService(true,false,'comics'),'library');
 assert.equal(chooseService(true,true,'comics'),'comics');assert.equal(chooseService(true,true,'library'),'library');assert.equal(chooseService(false,false,'comics'),'library');
});
test('Komga pagination/search is encoded and series book order is numeric',()=>{
 const query=new URL(comicListPath({page:2,search:'삼국지 & 나'}),'https://example.org');
 assert.equal(query.searchParams.get('search'),'삼국지 & 나');assert.equal(query.searchParams.get('page'),'2');
 assert.match(comicListPath({series:'series_1'}),/series\/series_1\/books/);assert.throws(()=>comicListPath({series:'../admin'}));
 assert.match(comicListPath({reading:true}),/read_status=IN_PROGRESS/);
});
test('image addresses separate server accounts and invalidate changed files',()=>{
 const item={id:'book1',fileHash:'v1'},a='a'.repeat(64),b='b'.repeat(64);
 assert.notEqual(comicImage(a,item),comicImage(b,item));assert.notEqual(comicImage(a,item),comicImage(a,{...item,fileHash:'v2'}));
 assert.match(comicImage(a,item,'books',3),/pages\/3\//);assert.throws(()=>comicImage(a,{id:'../escape'}));
});
test('resume prioritizes unsent local pages and clamps changed page counts',()=>{
 const book={media:{pagesCount:20},readProgress:{page:12}};assert.equal(pageChoice(book),12);assert.equal(pageChoice(book,{page:8}),8);assert.equal(pageChoice(book,{page:30}),20);
});
test('different remote position requires explicit choice and own previous write does not conflict',()=>{
 const pending={page:8,basePage:5,baseModified:'before'};
 assert.equal(remoteChanged(pending,{page:12,lastModified:'later'}),true);
 assert.equal(remoteChanged(pending,{page:5,lastModified:'later'}),false);
 assert.equal(remoteChanged(pending,{page:8,lastModified:'later'}),false);
});

test('folded phone uses one page, unfolded/tablet uses two, and manual mode overrides',()=>{
 assert.deepEqual(comicSpread(3,8,'auto',412),[3]);assert.deepEqual(comicSpread(3,8,'auto',1000),[3,4]);
 assert.deepEqual(comicSpread(3,8,'two',412),[3,4]);assert.deepEqual(comicSpread(3,8,'one',1000),[3]);
});
test('two-page layout preserves resume anchor and an odd final page stands alone',()=>{
 assert.deepEqual(comicSpread(4,5,'two',1000),[4,5]);assert.deepEqual(comicSpread(5,5,'two',1000),[5]);
 assert.deepEqual(comicSpread(99,5,'two',1000),[5]);assert.deepEqual(comicSpread(1,1,'auto',1000),[1]);
});

test('server category labels are preserved and IDs remain separated by type/account response',()=>{
 const rows=comicCategories([{id:'end',name:'만화 (완결)'},{id:'run',name:'만화(연재)'}],[{id:'end',name:'추천'}]);
 assert.deepEqual(rows.map(r=>r.label),['만화 (완결)','만화(연재)','추천']);
 assert.notEqual(rows[0].value,rows[2].value);
 assert.equal(comicCategories([{id:'safe',name:'공개'}],[]).some(r=>r.label==='제한 라이브러리'),false);
 assert.throws(()=>parseComicCategory('library:../private'));
});
test('selected library filters reading, searching and later pages on the server',()=>{
 const url=new URL(comicListPath({category:'library:end',reading:true,search:'만화',page:2}),'https://example.org');
 assert.equal(url.pathname,'/api/v1/books');assert.equal(url.searchParams.get('library_id'),'end');assert.equal(url.searchParams.get('page'),'2');assert.equal(url.searchParams.get('read_status'),'IN_PROGRESS');
 const series=new URL(comicListPath({category:'library:end',series:'s1'}),'https://example.org');assert.equal(series.searchParams.has('library_id'),false);
});
test('collection filtering uses a server book query, including read status, rather than dropping the filter',()=>{
 const r=comicListRequest({category:'collection:favorites',mode:'reading',collectionSeries:['s1','s2']});
 assert.equal(r.method,'POST');assert.match(r.path,/books\/list/);
 assert.deepEqual(r.body.condition.allOf[0].anyOf.map(x=>x.seriesId.value),['s1','s2']);assert.equal(r.body.condition.allOf[1].readStatus.value,'IN_PROGRESS');
 assert.equal(comicListRequest({category:'collection:empty',mode:'latest'}).empty,true);
});
test('four views use authoritative creation/update/reading sorts and correct content types',()=>{
 for(const [mode,path,sort,kind] of [['all','/api/v1/series',null,'series'],['latest','/api/v1/books','createdDate,desc','books'],['updated','/api/v1/series','lastModifiedDate,desc','series'],['reading','/api/v1/books','readProgress.lastModified,desc','books']]){
  const r=comicListRequest({mode,category:'library:run',page:2}),u=new URL(r.path,'https://example.org');assert.equal(u.pathname,path);assert.equal(u.searchParams.get('sort'),sort);assert.equal(u.searchParams.get('library_id'),'run');assert.equal(u.searchParams.get('page'),'2');assert.equal(r.kind,kind);
 }
});

test('next volume follows server numeric order across page boundary without shelf filters',async()=>{
 const calls=[];const api=async path=>{calls.push(path);const page=Number(new URL(path,'https://test').searchParams.get('page'));return page===0?{content:[{id:'before'},{id:'current'}],last:false}:{content:[{id:'volume10'}],last:true};};
 assert.equal((await nextComicInSeries(api,'s1','current')).id,'volume10');assert.equal(calls.length,2);
 assert.ok(calls.every(path=>path.includes('metadata.numberSort')&&!path.includes('read_status')&&!path.includes('search=')));
 assert.equal(await nextComicInSeries(api,'s1','volume10'),null);
 assert.equal(await nextComicInSeries(api,'','current'),null);
 await assert.rejects(nextComicInSeries(async()=>{throw Error('HTTP 500');},'s1','current'),/500/);
});
