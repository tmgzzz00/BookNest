import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recentBookKeys,mergeServerRecent} from '../android/app/src/main/assets/recent-books.mjs';
test('recent list has five distinct books in reading order and skips missing books',()=>{
 const opened=Object.fromEntries(['a','b','c','d','e','f'].map(uuid=>[uuid,{uuid}]));opened['a:PDF']={uuid:'a'};
 assert.deepEqual(recentBookKeys({opened,recentKeys:['missing','a:PDF','b','a','c','d','e','f']}),['a:PDF','b','c','d','e']);
});
test('older versions retain last book and previous positions without adding download-only books',()=>{
 const opened={a:{uuid:'a'},b:{uuid:'b'},pinned:{uuid:'pinned'},c:{uuid:'c'}};
 const positions={a:{position:{cfi:'a'}},b:{position:{page:2}},pinned:{position:null}};
 assert.deepEqual(recentBookKeys({opened,positions,lastKey:'c'}),['c','b','a']);
 assert.deepEqual(recentBookKeys({opened,positions,recentKeys:[]}),['b','a']);
});
test('partial new history is repaired from older read records and timestamps',()=>{
 const opened=Object.fromEntries(['a','b','c','d','e','pin'].map((uuid,i)=>[uuid,{uuid,lastReadAt:uuid==='pin'?undefined:100-i}]));
 const positions=Object.fromEntries(['a','b','c','d','e'].map(uuid=>[uuid,{position:{cfi:uuid}}]));
 assert.deepEqual(recentBookKeys({opened,positions,lastKey:'a',recentKeys:['a']}),['a','b','c','d','e']);
});

const remote=(uuid,time=100)=>({book:{id:uuid==='a'?1:2,uuid,title:uuid,authors:[],formats:['EPUB'],fingerprints:{EPUB:'source'}},format:'EPUB',progress:{position:{cfi:`epubcfi(${uuid})`},revision:2,updatedAt:time,fingerprint:'source'}});
test('two devices restore the same server reading history and position without downloading books',()=>{
 const phone={},bigme={};
 mergeServerRecent(phone,[remote('b',200),remote('a')]);mergeServerRecent(bigme,[remote('b',200),remote('a')]);
 assert.deepEqual(recentBookKeys(phone),['b:EPUB','a:EPUB']);assert.deepEqual(phone,bigme);
 assert.equal(bigme.positions['a:EPUB'].revision,2);
});
test('offline changes and active reader positions survive a server list refresh',()=>{
 const local={position:{cfi:'epubcfi(offline)'},dirty:true,mutationId:'unsent',localAt:300};
 const state={positions:{'a:EPUB':local,'b:EPUB':{position:{cfi:'epubcfi(active)'},dirty:false}}};
 mergeServerRecent(state,[remote('a'),remote('b',200)],'b:EPUB');
 assert.equal(state.positions['a:EPUB'],local);assert.equal(state.positions['b:EPUB'].position.cfi,'epubcfi(active)');
 assert.equal(recentBookKeys(state)[0],'a:EPUB');
});
test('changed file does not restore old-edition CFI',()=>{
 const state={},entry=remote('a');entry.book.fingerprints.EPUB='new-edition';mergeServerRecent(state,[entry]);
 assert.equal(state.positions['a:EPUB'],undefined);assert.equal(state.opened['a:EPUB'].title,'a');
});
