import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shelfBookmark,shelfRestoreY,validShelfSnapshot} from '../android/app/src/main/assets/shelf-position.mjs';
test('visible book and offset survive content changes above the grid',()=>{
 const b=shelfBookmark([{id:'previous',top:-500,bottom:-1},{id:'visible',top:-45,bottom:300}],2400,800);
 assert.equal(b.anchor,'visible');assert.equal(b.delta,-45);
 assert.equal(shelfRestoreY(b,[{id:'visible',top:155,bottom:500}],2400,9000),2600);
});
test('missing anchor uses saved y and clamps to available content',()=>{
 assert.equal(shelfRestoreY({y:4000,anchor:'deleted',delta:0},[],0,3000),3000);
 assert.equal(shelfRestoreY({y:-3},[],0,3000),0);
});
test('catalog snapshot binds query and preserves pagination beyond the old 1000-book offline prefix',()=>{
 const data={version:1,query:'삼국지',books:Array(1200).fill({id:1}),total:5000,nextOffset:1200};
 assert.equal(validShelfSnapshot(data,'삼국지'),true);assert.equal(validShelfSnapshot(data,''),false);
 assert.equal(validShelfSnapshot({...data,nextOffset:-1},'삼국지'),false);
 assert.equal(validShelfSnapshot(true,''),false);
});
