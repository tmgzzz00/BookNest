import test from 'node:test';
import assert from 'node:assert/strict';
import {planSync,finishSave,samePosition} from '../android/app/src/main/assets/sync-core.mjs';

const local = {revision:3,dirty:true,mutationId:'m1',fingerprint:'v1',position:{page:12,y:.3}};
const remote = {revision:3,sourceFingerprint:'v1',position:{page:10,y:0}};
test('queued offline position can be pushed when server did not change',()=>assert.equal(planSync(local,remote),'push'));
test('divergent devices require a choice',()=>assert.equal(planSync(local,{...remote,revision:4}),'conflict'));
test('a clean device restores the server position',()=>assert.equal(planSync({...local,dirty:false},remote),'remote'));
test('replaced files do not receive old positions',()=>assert.equal(planSync(local,{...remote,sourceFingerprint:'v2'}),'changed'));
test('same position acknowledges another device without a conflict',()=>assert.equal(planSync(local,{...remote,revision:4,position:local.position}),'ack'));
test('page turn during PUT remains pending',()=>{
 const result=finishSave({...local,mutationId:'m2',position:{page:13,y:0}},'m1',{revision:4,updatedAt:123});
 assert.equal(result.dirty,true);assert.equal(result.position.page,13);assert.equal(result.revision,4);
});
test('successful PUT clears only the sent mutation',()=>assert.equal(finishSave(local,'m1',{revision:4,updatedAt:123}).dirty,false));
test('PDF fractional scroll offsets tolerate tiny layout differences',()=>assert.equal(samePosition({page:3,y:.5},{page:3,y:.501}),true));
