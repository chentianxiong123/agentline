import {test} from 'node:test';import assert from 'node:assert';
import {SessionStore,fingerprint} from '../src/session.ts';
test('无id新建,同历史同id',()=>{const s=new SessionStore();const m=[{role:'user',content:'hi'}];assert.equal(s.resolve(m),s.resolve(m));});
test('增量只发新消息',()=>{const s=new SessionStore();const m=[{role:'user',content:'a'}];const id=s.resolve(m);assert.equal(s.fresh(id,m).length,1);assert.equal(s.fresh(id,[...m,{role:'user',content:'b'}]).length,1);});
test('不同会话不同id',()=>{const s=new SessionStore();assert.notEqual(s.resolve([{role:'user',content:'x'}]),s.resolve([{role:'user',content:'y'}]));});
