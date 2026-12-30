import test from 'node:test';import assert from 'node:assert/strict';
import {tapDirection,swipeDirection} from '../android/app/src/main/assets/reader-gestures.mjs';
test('edge taps navigate, center taps do not',()=>{
 assert.equal(tapDirection(10,400),-1);assert.equal(tapDirection(390,400),1);assert.equal(tapDirection(200,400),0);assert.equal(tapDirection(10,0),0);
});
test('horizontal swipes navigate without treating vertical scrolling as a page turn',()=>{
 assert.equal(swipeDirection(-90,8),1);assert.equal(swipeDirection(90,8),-1);assert.equal(swipeDirection(25,140),0);assert.equal(swipeDirection(15,0),0);
});
