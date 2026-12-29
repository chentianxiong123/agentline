import {test} from 'node:test';import assert from 'node:assert';
/* checkpoint:每会话只记上次 body 长度 + 整体前缀 hash。new=全量, append=只发尾部, changed=只取最新一条(不重建下游) */
process.env.AGENTLINE_HOME||= (await import('node:os')).tmpdir();
const S=await import('../src/session.ts');
const {SessionStore,fingerprint,sessionIdFromHeaders,COMPACT_MARK,latestPrompt,isSyntheticUser}=S;
const U=(c:string)=>({role:'user',content:c}),A=(c:string)=>({role:'assistant',content:c});

test('无id新建,同历史同id',()=>{const s=new SessionStore();const m=[U('hi')];assert.equal(s.resolve(m),s.resolve(m))});
test('不同会话不同id',()=>{const s=new SessionStore();assert.notEqual(s.resolve([U('x')]),s.resolve([U('y')]))});
test('x-session-id 是唯一绑定来源',()=>{assert.equal(sessionIdFromHeaders({'x-session-id':'abc-123'}),'abc-123')});
test('没带头返回undefined走回退',()=>{assert.equal(sessionIdFromHeaders({}),undefined);assert.equal(sessionIdFromHeaders({session_id:'x','x-session-affinity':'y'}),undefined)});
test('非法x-session-id抛错不静默',()=>{assert.throws(()=>sessionIdFromHeaders({'x-session-id':'../etc'}),/invalid x-session-id/);assert.throws(()=>sessionIdFromHeaders({'x-session-id':''}),/invalid x-session-id/)});

test('首见发全量,再来一次没有新消息返回空',()=>{const s=new SessionStore();const m=[U('a')];
assert.equal(s.fresh('k1',m).length,1);assert.equal(s.fresh('k1',m).length,0)});
test('追加 -> 只发尾部(小包)',()=>{const s=new SessionStore();const h=[U('a')];s.fresh('k2',h);
assert.deepEqual(s.fresh('k2',[...h,A('ok'),U('b')]).map((m:any)=>m.content),['ok','b'])});
test('重复同一句话仍然发出(不按内容去重)',()=>{const s=new SessionStore();const h=[U('继续')];s.fresh('k3',h);
assert.deepEqual(s.fresh('k3',[...h,A('好'),U('继续')]).map((m:any)=>m.content),['好','继续'])});
test('编辑历史 -> changed 只取最后一条(不重建下游)',()=>{const s=new SessionStore();s.fresh('k4',[U('a'),U('b')]);
assert.deepEqual(s.fresh('k4',[U('a-改'),U('b')]).map((m:any)=>m.content),['b'])});
test('新 sid 没有链 -> 发全量(不猜别的会话)',()=>{const s=new SessionStore();const hist=[U('a'),A('b'),U('c')];s.fresh('old',hist);
assert.equal(s.fresh('new',[...hist,U('d')]).length,4)});
test('system 变化不影响前缀判定',()=>{const s=new SessionStore();s.fresh('k5',[{role:'system',content:'s1'},U('a')]);
assert.deepEqual(s.fresh('k5',[{role:'system',content:'s2'},U('a'),U('b')]).map((m:any)=>m.content),['b'])});
test('压缩标记 -> 保留会话,只发最后一条',()=>{const s=new SessionStore();s.fresh('k6',[U('a')]);
const f=s.fresh('k6',[U(COMPACT_MARK+' …摘要'),U('新问题')]);assert.deepEqual(f,[U('新问题')])});
test('压缩后继续追加 -> 继续走增量',()=>{const s=new SessionStore();s.fresh('k7',[U('a')]);
const msgs=[U(COMPACT_MARK+' …摘要'),U('新问题')];s.fresh('k7',msgs);
assert.deepEqual(s.fresh('k7',[...msgs,A('答'),U('再来')]).map((m:any)=>m.content),['答','再来'])});
test('历史骤降(没标记) -> 当压缩,只发最后一条',()=>{const s=new SessionStore();
s.fresh('k8',Array.from({length:20},(_,i)=>({role:i%2?'assistant':'user',content:'m'+i})));
const after=[U(''),U('tail'),U('new-q')];assert.deepEqual(s.fresh('k8',after),[U('new-q')]);
assert.deepEqual(s.fresh('k8',[...after,A('a'),U('q2')]).map((m:any)=>m.content),['a','q2'])});
test('落盘后重载还能命中',async()=>{const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
const d=fs.mkdtempSync(path.join(os.tmpdir(),'al-sess-'));process.env.AGENTLINE_SEEN_FILE=path.join(d,'s.json');
const s=new SessionStore();s.fresh('k9',[U('a')]);s.flushSync();
const s2=new SessionStore();assert.deepEqual(s2.fresh('k9',[U('a'),A('b'),U('c')]).map((m:any)=>m.content),['b','c']);
delete process.env.AGENTLINE_SEEN_FILE});

/* 判定结果告诉调用方:new=新会话(全量),append=尾部增量,changed=只发最新真实输入 */
test('freshWith 返回判定:new/append/changed',()=>{const s=new SessionStore();
assert.equal(s.freshWith('m1',[U('a')]).mode,'new');
assert.equal(s.freshWith('m1',[U('a'),A('b'),U('c')]).mode,'append');
assert.equal(s.freshWith('m1',[U(COMPACT_MARK+' …'),U('q')]).mode,'changed')});
test('freshWith 的 msgs 与 fresh 一致',()=>{const s=new SessionStore();const h=[U('a')];
s.fresh('m2',h);assert.deepEqual(s.freshWith('m2',[...h,A('x'),U('y')]),{msgs:[A('x'),U('y')],mode:'append'})});

/* 每条线用自己的 seen 文件,不再共用一个互相覆盖 */
test('SessionStore 后缀分文件:rpc/deveco 互不覆盖',async()=>{const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
const d=fs.mkdtempSync(path.join(os.tmpdir(),'al-sfx-'));process.env.AGENTLINE_SEEN_FILE=path.join(d,'seen.json');
const a=new SessionStore('.rpc'),b=new SessionStore('.deveco');
a.fresh('s1',[U('a')]);b.fresh('s2',[U('x')]);a.flushSync();b.flushSync();
const fa=JSON.parse(fs.readFileSync(path.join(d,'seen.json.rpc'),'utf8')),fb=JSON.parse(fs.readFileSync(path.join(d,'seen.json.deveco'),'utf8'));
assert.ok(fa.s1,'rpc 写自己的文件');assert.ok(fb.s2,'deveco 写自己的文件');assert.ok(!fa.s2&&!fb.s1,'不互相覆盖');
delete process.env.AGENTLINE_SEEN_FILE});

test('latestPrompt: append 取尾部第一条真实 user(跳过合成摘要/尾随 hook custom)',()=>{const msgs=[U('a'),A('old')];
const tail=[A('reply'),U(COMPACT_MARK+' …摘要'),U('new-q'),U('hook-custom')];
const p=latestPrompt([...msgs,...tail],'append',tail);assert.equal((p as any).content,'new-q');
assert.equal(isSyntheticUser(U(COMPACT_MARK+' …摘要')),true);
assert.equal(isSyntheticUser(U('The following is a summary of a branch that this conversation came back from: …')),true);
assert.equal(isSyntheticUser(U('normal')),false)});
test('latestPrompt: changed 取整段最后一条真实 user',()=>{const msgs=[U(COMPACT_MARK+' …摘要'),U('旧问题'),A('旧答'),U('改后的问题')];
const p=latestPrompt(msgs,'changed',[msgs[msgs.length-1]]);assert.equal((p as any).content,'改后的问题')});

test('旧 chain 账本条目迁移:首次按 changed 续接(不 FRESH),落盘覆盖成 checkpoint',async()=>{const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
const d=fs.mkdtempSync(path.join(os.tmpdir(),'al-legacy-'));const f=path.join(d,'seen.json');
process.env.AGENTLINE_SEEN_FILE=f;fs.writeFileSync(f,JSON.stringify({old:{chain:['h1','h2'],lastLen:2}}));
const s=new SessionStore();const r=s.freshWith('old',[U('a'),A('b'),U('c')]);
assert.equal(r.mode,'changed');assert.deepEqual(r.msgs.map((m:any)=>m.content),['c']);
s.flushSync();
const s2=new SessionStore();assert.equal(s2.freshWith('old',[U('a'),A('b'),U('c'),A('d'),U('e')]).mode,'append');const saved=JSON.parse(fs.readFileSync(f,'utf8'));assert.equal(typeof saved.old.prefixHash,'string');assert.equal(saved.old.chain,undefined);
delete process.env.AGENTLINE_SEEN_FILE});
