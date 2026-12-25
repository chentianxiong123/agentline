import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import {EventEmitter} from 'node:events';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-rpc-'));
const {RpcOperator}=await import('../src/rpc-operator.ts');
const {applyRpcRoutes,route}=await import('../src/operators.ts');
const {loadConfig,CONFIGF}=await import('../src/config.ts');
const cfg={models:['agentline/freepi-rpc','freepi'],ssh:'huawei-debian3',remote:'exec free-pi-cli --model x',callback:'http://gw:8328/tool-call',platform_tokens:1234};

class FakeProc extends EventEmitter{stdin:any;stdout=new EventEmitter();exitCode:null=null;killed=false;writes:string[]=[];
constructor(){super();this.stdin={write:(s:string)=>{this.writes.push(s);return true}}}
send(o:unknown){this.stdout.emit('data',Buffer.from(JSON.stringify(o)+'\n'))}
/* 只取 prompt 类写入(丢掉 setup 命令) */
prompts(){return this.writes.map(w=>JSON.parse(w)).filter(x=>!String(x.message||'').startsWith('/agentline-setup'))}}
/* 起一个带假进程的 operator,并把 session 绑好(等价于首轮 submit) */
const mk=(sid='s',tools?:unknown)=>{const f=new FakeProc();const op=new RpcOperator(cfg);(op as any).spawnFor=()=>f;
const rid=op.submit({messages:[{role:'user',content:'hi'}],tools} as any,sid);return{op,f,rid,sid}};

test('handleLine增量累积与agent_end落结果',()=>{const{op,f,rid,sid}=mk();
f.send({type:'message_update',assistantMessageEvent:{type:'thinking_delta',delta:'想'}});
f.send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'你'}});
f.send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'好'}});
assert.equal(op.partial(rid),'你好');assert.equal(op.partialReasoning(rid),'想');
f.stdout.emit('data',Buffer.from('not json\n\n'));f.send({type:'agent_end',messages:[{role:'assistant',content:[]}]});
assert.deepEqual(op.poll(rid),{content:'你好',reasoning_content:'想'});assert.equal(op.poll(rid),null)});
test('思考与正文相同不重复下发',()=>{const{op,f,rid}=mk();
f.send({type:'message_update',assistantMessageEvent:{type:'thinking_delta',delta:'x'}});
f.send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'x'}});
f.send({type:'agent_end',messages:[{role:'assistant',content:[]}]});
assert.deepEqual(op.poll(rid),{content:'x',reasoning_content:undefined})});
test('agent_end带完整消息时以消息为准不依赖增量',()=>{const{op,f,rid}=mk();
f.send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'残'}});
f.send({type:'agent_end',messages:[{role:'user',content:[{type:'text',text:'q'}]},{role:'assistant',content:[{type:'thinking',thinking:'想'},{type:'text',text:'答'}]}]});
assert.deepEqual(op.poll(rid),{content:'答',reasoning_content:'想'})});
test('模型报错时回error而不是空回复',()=>{const{op,f,rid}=mk();
f.send({type:'agent_end',messages:[{role:'assistant',content:[],stopReason:'error',errorMessage:'409: too many sessions'}]});
const r:any=op.poll(rid);assert.equal(r.content,'');assert.equal(r.error.code,'freepi_error');assert.match(r.error.message,/too many sessions/)});
test('只有agent_settled也能收尾',()=>{const{op,f,rid}=mk();
f.send({type:'agent_settled',messages:[{role:'assistant',content:[{type:'text',text:'ok'}]}]});
assert.deepEqual(op.poll(rid),{content:'ok',reasoning_content:undefined})});
test('profile来自配置',()=>{assert.equal(new RpcOperator(cfg).profile.platform_tokens,1234);assert.equal(new RpcOperator({...cfg,platform_tokens:undefined}).profile.platform_tokens,12000)});
test('首轮先发setup命令再发prompt,工具清单不变不重发',()=>{const tools=[{type:'function',function:{name:'bash',description:'d'}}];const{op,f}=mk('s',tools);
const w1=f.writes.map(x=>JSON.parse(x));assert.equal(w1.length,2);assert.match(w1[0].message,/^\/agentline-setup /);assert.match(w1[0].message,/\?s=s"/);
assert.match(w1[1].message,/\[user\]\nhi/);
op.submit({messages:[{role:'user',content:'hi'},{role:'assistant',content:'x'},{role:'user',content:'again'}],tools} as any,'s');
assert.deepEqual(f.prompts().map(x=>x.message),['[user]\nhi','again']);assert.equal(f.writes.length,3)});
test('callback带?s=网关session,ownsSession可路由',()=>{const{op}=mk('sess-A');
assert.ok((op as any).ownsSession('sess-A'));assert.ok(!(op as any).ownsSession('nope'));assert.match((op as any).cb('sess-A'),/\?s=sess-A$/)});
test('工具回调推tool_calls,工具结果回程resolve并继续同一轮',async()=>{const{op,f,rid}=mk();
const p=op.toolCall('bash',{command:'ls'},'s');const first:any=op.poll(rid);
assert.equal(first.tool_calls.length,1);assert.equal(first.tool_calls[0].function.name,'bash');assert.equal(op.poll(rid),null);
op.submit({messages:[{role:'user',content:'hi'},{role:'assistant',content:'x'},{role:'tool',tool_call_id:first.tool_calls[0].id,content:'file.txt'}]} as any,'s');
assert.equal(await p,'file.txt');
f.send({type:'agent_end',messages:[{role:'assistant',content:[{type:'text',text:'done'}]}]});
assert.equal((op.poll(rid) as any).content,'done')});
test('工具结果回程不新开prompt',()=>{const{op,f,rid}=mk();const p=op.toolCall('bash',{},'s');const tc:any=op.poll(rid);
const before=f.prompts().length;op.submit({messages:[{role:'tool',tool_call_id:tc.tool_calls[0].id,content:'ok'}]} as any,'s');
assert.equal(f.prompts().length,before);p.catch(()=>{})});
test('abort清batch并向进程发abort',()=>{const{op,f,rid}=mk();op.toolCall('bash',{},'s');assert.ok(op.poll(rid));
op.abort(rid);assert.equal(op.poll(rid),null);assert.ok(f.writes.some(w=>w.includes('"abort"'))) });
test('配置rpc后写取代同名桥路由',()=>{const m=new Map<any,any>();m.set('freepi','BRIDGE');m.set('agentline-1','QUEUE');
applyRpcRoutes(m,{rpc:[cfg]});assert.ok(m.get('freepi') instanceof RpcOperator);assert.ok(m.get('agentline/freepi-rpc') instanceof RpcOperator);assert.equal(m.get('agentline-1'),'QUEUE')});
test('配置缺失或坏文件回退空rpc',()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'al-cfg-'));
assert.deepEqual(loadConfig(path.join(d,'nope.json')).rpc,[]);const bad=path.join(d,'bad.json');fs.writeFileSync(bad,'{oops');assert.deepEqual(loadConfig(bad).rpc,[]);
const ok=path.join(d,'ok.json');fs.writeFileSync(ok,JSON.stringify({rpc:[cfg]}));assert.deepEqual(loadConfig(ok).rpc,[cfg])});
test('仓库自带配置:rpc留空或已配callback',()=>{const c=loadConfig(CONFIGF);for(const r of c.rpc)assert.ok(r.callback,'rpc 路由必须带 callback');if(!c.rpc.length)assert.ok(!(route('freepi') instanceof RpcOperator))});

/* ---------- 空闲回收 / 重启补历史 ---------- */
test('进程退出后重启补全历史不丢上下文',()=>{const{op,f}=mk('s');
op.submit({messages:[{role:'user',content:'hi'},{role:'assistant',content:'yo'},{role:'user',content:'again'}]} as any,'s');
const n=f.prompts().length;
f.emit('close');                       // CLI 挂了/被空闲回收
op.submit({messages:[{role:'user',content:'hi'},{role:'assistant',content:'yo'},{role:'user',content:'third'}]} as any,'s');
const p=f.prompts();assert.equal(p.length,n+1);const last=p[p.length-1].message;
assert.match(last,/\[user\]\nhi/);assert.match(last,/\[assistant\]\nyo/);assert.match(last,/third/)});
test('idle_min=0 不回收,负数同样关闭',()=>{const f=new FakeProc();const op=new RpcOperator({...cfg,idle_min:0});(op as any).spawnFor=()=>f;
op.submit({messages:[{role:'user',content:'hi'}]} as any,'s');assert.equal((op as any).idle.size,0);
const op2=new RpcOperator({...cfg,idle_min:-1});(op2 as any).spawnFor=()=>new FakeProc();op2.submit({messages:[{role:'user',content:'hi'}]} as any,'s');assert.equal((op2 as any).idle.size,0)});
test('idle到点关stdin释放槽位',async()=>{const f=new FakeProc();let ended=false;(f.stdin as any).end=()=>{ended=true};
const op=new RpcOperator({...cfg,idle_min:0.001});(op as any).spawnFor=()=>f;op.submit({messages:[{role:'user',content:'hi'}]} as any,'s');
await new Promise(r=>setTimeout(r,120));assert.ok(ended,'应已关闭 stdin');assert.ok(!(op as any).procs.has('s'))});

/* ---------- system prompt 透穿 / 收尾优先级 ---------- */
test('setup带pi的system,内容变了才重发',()=>{const tools=[{type:'function',function:{name:'bash'}}];const{op,f}=mk('s',tools);
const w=f.writes.map(x=>JSON.parse(x))[0];assert.match(w.message,/"system":""/);
op.submit({messages:[{role:'system',content:'PI_SYSTEM'},{role:'user',content:'hi'},{role:'user',content:'q2'}],tools} as any,'s');
const setup=f.writes.map(x=>JSON.parse(x)).filter(x=>String(x.message||'').startsWith('/agentline-setup'));
assert.equal(setup.length,2);assert.match(setup[1].message,/"system":"PI_SYSTEM"/);
op.submit({messages:[{role:'system',content:'PI_SYSTEM'},{role:'user',content:'hi'},{role:'user',content:'q3'}],tools} as any,'s');
assert.equal(f.writes.map(x=>JSON.parse(x)).filter(x=>String(x.message||'').startsWith('/agentline-setup')).length,2)});
test('agent_end先到则agent_settled不覆盖,409错误能透传',()=>{const{op,f,rid}=mk();
f.send({type:'agent_end',messages:[{role:'assistant',content:[],stopReason:'error',errorMessage:'409: 4 sessions'}]});
f.send({type:'agent_settled'});            // 不带 messages,旧实现会把 error 冲成空回复
const r:any=op.poll(rid);assert.equal(r.error?.code,'freepi_error');assert.match(r.error.message,/409/)});

/* ---------- 并行多工具 ---------- */
test('并行多tool_calls一次下发,结果按id分别回灌',async()=>{const{op,f,rid}=mk();
const p1=op.toolCall('bash',{command:'a'},'s'),p2=op.toolCall('read',{path:'/x'},'s');
const tc:any=op.poll(rid);assert.equal(tc.tool_calls.length,2);assert.deepEqual(tc.tool_calls.map((t:any)=>t.function.name),['bash','read']);
op.submit({messages:[{role:'tool',tool_call_id:tc.tool_calls[0].id,content:'A'},{role:'tool',tool_call_id:tc.tool_calls[1].id,content:'B'}]} as any,'s');
assert.equal(await p1,'A');assert.equal(await p2,'B');
f.send({type:'agent_end',messages:[{role:'assistant',content:[{type:'text',text:'ok'}]}]});assert.equal((op.poll(rid) as any).content,'ok')});
