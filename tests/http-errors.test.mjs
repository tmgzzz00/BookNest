import test from 'node:test';
import assert from 'node:assert/strict';
import {apiErrorMessage} from '../android/app/src/main/assets/http-errors.mjs';

test('server failure includes status and a correlatable reference',()=>{
 const message=apiErrorMessage({status:500,body:{errorId:'123456abcdef'}});
 assert.match(message,/HTTP 500/);assert.match(message,/123456abcdef/);
});
test('proxy failure is distinguishable from library processing failure',()=>{
 assert.match(apiErrorMessage({status:502}),/프록시/);
 assert.match(apiErrorMessage({status:500}),/동기화 처리/);
});
test('arbitrary server error content is not displayed',()=>{
 const message=apiErrorMessage({status:500,body:{errorId:'<script>secret</script>',error:'private SQL'}});
 assert.doesNotMatch(message,/secret|private SQL/);
});
test('Calibre-Web viewer denial is identified from its explicit response code',()=>{
 assert.match(apiErrorMessage({status:403,body:{error:'VIEWER_PERMISSION_REQUIRED'}}),/뷰어 권한/);
});
