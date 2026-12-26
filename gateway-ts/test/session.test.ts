import {test} from 'node:test';import assert from 'node:assert';
import {SessionStore,fingerprint,sessionIdFromHeaders} from '../src/session.ts';
test('无id新建,同历史同id',()=>{const s=new SessionStore();const m=[{role:'user',content:'hi'}];assert.equal(s.resolve(m),s.resolve(m));});
test('增量只发新消息',()=>{const s=new SessionStore();const m=[{role:'user',content:'a'}];const id=s.resolve(m);assert.equal(s.fresh(id,m).length,1);assert.equal(s.fresh(id,[...m,{role:'user',content:'b'}]).length,1);});
test('不同会话不同id',()=>{const s=new SessionStore();assert.notEqual(s.resolve([{role:'user',content:'x'}]),s.resolve([{role:'user',content:'y'}]));});
test('x-session-id 是唯一绑定来源',()=>{assert.equal(sessionIdFromHeaders({'x-session-id':'abc-123'}),'abc-123');});
test('没带头返回undefined走回退',()=>{assert.equal(sessionIdFromHeaders({}),undefined);assert.equal(sessionIdFromHeaders({session_id:'x','x-session-affinity':'y'}),undefined);});
test('非法x-session-id抛错不静默',()=>{assert.throws(()=>sessionIdFromHeaders({'x-session-id':'../etc'}),/invalid x-session-id/);assert.throws(()=>sessionIdFromHeaders({'x-session-id':''}),/invalid x-session-id/);});
test('header新sid fresh不崩且按sid分片seen',()=>{const s=new SessionStore();const m=[{role:'user',content:'a'}];assert.equal(s.fresh('new-sid',m).length,1);assert.equal(s.fresh('new-sid',m).length,0);assert.equal(s.fresh('other-sid',m).length,1);});

test('冷分片继承seen',()=>{const st=new SessionStore();const hist=[{role:'system',content:'s'},{role:'user',content:'a'},{role:'assistant',content:'b'},{role:'user',content:'c'}];st.fresh('old',hist);const out=st.fresh('new',[...hist,{role:'user',content:'d'}]);assert.equal(out.length,1);assert.equal(out[0].content,'d');});
test('冷分片低命中不继承',()=>{const st=new SessionStore();st.fresh('old',[{role:'user',content:'a'},{role:'assistant',content:'b'},{role:'user',content:'c'}]);const out=st.fresh('new',[{role:'user',content:'x'},{role:'assistant',content:'y'},{role:'user',content:'z'}]);assert.equal(out.length,3);});
test('压缩后历史骤降 seen自清空只发最新一条',async()=>{const {SessionStore}=await import('../src/session.ts');const st=new SessionStore();const hist=Array.from({length:20},(_,i)=>({role:i%2?'assistant':'user',content:'m'+i}));st.fresh('s1',hist);const after=[{role:'user',content:''},{role:'user',content:'tail'},{role:'user',content:'new-q'}];const out=st.fresh('s1',after);assert.deepEqual(out,[{role:'user',content:'new-q'}]);const out2=st.fresh('s1',[...after,{role:'assistant',content:'a'},{role:'user',content:'q2'}]);assert.deepEqual(out2,[{role:'assistant',content:'a'},{role:'user',content:'q2'}])});
