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

/* ---- 叠加:前缀命中(新) + seen 账本(旧) 并存 ---- */
const S=await import('../src/session.ts');
test('叠加:追加消息 -> 只发尾部',()=>{const st=new S.SessionStore();const h=[{role:'user',content:'a'}];
const f1=st.fresh('p1',h);assert.equal(f1.length,1);
const f2=st.fresh('p1',[...h,{role:'assistant',content:'ok'},{role:'user',content:'b'}]);
assert.deepEqual(f2.map((m:any)=>m.content),['ok','b'],'assistant+新user 一起发')});
test('叠加:重复同一句话仍然发出(不被去重吞掉)',()=>{const st=new S.SessionStore();const h=[{role:'user',content:'继续'}];
st.fresh('p2',h);
const f=st.fresh('p2',[...h,{role:'assistant',content:'好'},{role:'user',content:'继续'}]);
assert.deepEqual(f.map((m:any)=>m.content),['好','继续'])});
test('叠加:编辑历史 -> 前缀断 -> 重发(不退化成空)',()=>{const st=new S.SessionStore();
st.fresh('p3',[{role:'user',content:'a'},{role:'user',content:'b'}]);
const f=st.fresh('p3',[{role:'user',content:'a-改'},{role:'user',content:'b'}]);
assert.ok(f.some((m:any)=>m.content==='a-改'),'编辑后的内容必须发出去')});
test('叠加:压缩标记 -> 保留会话,只发最后一条',()=>{const st=new S.SessionStore();st.fresh('p4',[{role:'user',content:'a'}]);
const f=st.fresh('p4',[{role:'user',content:S.COMPACT_MARK+' …摘要'},{role:'user',content:'新问题'}]);
assert.equal(f.length,1);assert.equal((f[0] as any).content,'新问题')});
test('叠加:压缩标记只发一条后,后续追加继续走增量',()=>{const st=new S.SessionStore();st.fresh('p5',[{role:'user',content:'a'}]);
const msgs=[{role:'user',content:S.COMPACT_MARK+' …摘要'},{role:'user',content:'新问题'}];st.fresh('p5',msgs);
const f=st.fresh('p5',[...msgs,{role:'assistant',content:'答'},{role:'user',content:'再来'}]);
assert.deepEqual(f.map((m:any)=>m.content),['答','再来'])});
test('叠加:旧格式 seen 文件仍能读(向后兼容)',async()=>{const fs=await import('node:fs');const path=await import('node:path');const f=path.join(process.env.AGENTLINE_HOME!,'old-seen.json');
fs.mkdirSync(process.env.AGENTLINE_HOME!,{recursive:true});
fs.writeFileSync(f,JSON.stringify({s1:[['deadbeef',1]]}));process.env.AGENTLINE_SEEN_FILE=f;
const st=new S.SessionStore();assert.equal(st.sessions.get('s1')!.seen.size,1);delete process.env.AGENTLINE_SEEN_FILE});
