import test from 'node:test'
import assert from 'node:assert/strict'
import {anchor,resolve} from './index.js'
const d={scope:'s',id:'i',version:'1',pages:['📘试验']}
const a=anchor(d,{page:1,start:1,end:3})
const find=pages=>resolve(a,{...d,version:'2',pages})
test('Unicode uses code points',()=>{assert.equal(a.quote,'试验');assert.equal(resolve(a,d).status,'verified')})
test('moved page remains a suggestion',()=>assert.deepEqual(find(['','📘试验']),{status:'candidate',candidate:{page:2,start:1,end:3}}))
test('two matches and no match',()=>{assert.equal(find(['试验','试验']).status,'ambiguous');assert.equal(find(['']).status,'missing')})
test('overlap counts',()=>assert.equal(resolve({...a,quote:'aa'},{...d,version:'2',pages:['aaa']}).status,'ambiguous'))
test('reuse of version label conflicts',()=>assert.equal(resolve(a,{...d,pages:['changed']}).status,'conflict'))
test('wrong boundary and invalid ranges',()=>{
  for(const patch of [{id:'new'},{scope:'new'}]) assert.throws(()=>resolve(a,{...d,...patch}))
  assert.throws(()=>anchor(d,{page:1,start:0,end:4}))
})
