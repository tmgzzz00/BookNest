import {test} from 'node:test';
import assert from 'node:assert/strict';
import {textSlices,pdfPageChunks} from '../android/app/src/main/assets/read-aloud.mjs';
test('speech chunks stay bounded and never split a surrogate pair',()=>{
 const source=('문장을 읽어요. 😀 반갑습니다. '.repeat(200));const slices=textSlices(source,80);
 assert.ok(slices.length>20);assert.ok(slices.every(s=>s.text.length<=80&&!/[\uD800-\uDBFF]$/.test(s.text)&&!/[\uDC00-\uDFFF]/.test(s.text[0])));
 assert.equal(slices.map(s=>s.text).join('').replace(/\s/g,''),source.replace(/\s/g,''));
});
test('PDF text starts at the visible portion and maps chunks to a page location',()=>{
 const items=[{str:'위쪽 문장',transform:[1,0,0,1,900,900],hasEOL:true},{str:'아래쪽 문장',transform:[1,0,0,1,100,300],hasEOL:true}];
 const chunks=pdfPageChunks(items,4,1000,.5,.5);assert.equal(chunks.length,1);assert.equal(chunks[0].text,'아래쪽 문장');assert.deepEqual(chunks[0].position,{page:4,y:1});
 assert.deepEqual(pdfPageChunks([],1,1000),[]);
});
