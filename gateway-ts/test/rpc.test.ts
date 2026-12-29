import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-rpc-'));
const {RpcOperator}=await import('../src/rpc-operator.ts');
const {applyRpcRoutes,route}=await import('../src/operators.ts');
const {loadConfig,CONFIGF}=await import('../src/config.ts');
const cfg={models:['agentline/freepi-rpc','freepi'],url:'http://svc:9402',callback:'http://gw:8328/tool-call',platform_tokens:1234};

/* 假服务:按 SSE 吐事件,记录收到的请求体 */
function stubService(events:any[]=[],status=200){
  const calls:any[]=[];
  (globalThis as any).fetch=async (url:string,init:any)=>{const body=init?.body?JSON.parse(init.body):null;calls.push({url,body,method:init?.method});
    if(url.endsWith('/prompt')){
      if(status!==200)return{ok:false,status,text:async()=>'boom'};
      const stream=new ReadableStream({start(c){for(const e of events)c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(e)+'\n\n'));c.close()}});
      return{ok:true,status:200,body:stream}}
    return{ok:true,status:200,json:async()=>({ok:true})}};
  return calls;
}
const mk=(sid='s')=>{const op=new RpcOperator(cfg);const rid=op.submit({messages:[{role:'user',content:'hi'}]} as any,sid);return{op,rid,sid}};
const wait=(ms=20)=>new Promise(r=>setTimeout(r,ms));

test('submit 打服务:session/prompt/history/gen/callback(?s=)',async()=>{const calls=stubService([{type:'done',text:'ok',gen:1}]);
const{op,rid,sid}=mk();await wait();
const c=calls.find(x=>x.url.endsWith('/prompt'));assert.equal(c.url,'http://svc:9402/session/s/prompt','资源路径');
assert.equal(c.body.session,sid);assert.equal(c.body.id,rid);assert.equal(c.body.prompt,'hi');
assert.match(c.body.history,/\[user\]\nhi/);assert.equal(c.body.gen,-1);assert.equal(c.body.callback,'http://gw:8328/tool-call?s=s');
assert.equal(c.body.stream,true);assert.deepEqual(op.poll(rid),{content:'ok',reasoning_content:undefined})});
test('SSE 增量累成 partial,done 落结果',async()=>{stubService([{type:'thinking',text:'想',gen:1},{type:'delta',text:'你',gen:1},{type:'delta',text:'好',gen:1},{type:'done',text:'你好',reasoning:'想',gen:1}]);
const{op,rid}=mk();await wait(40);
assert.deepEqual(op.poll(rid),{content:'你好',reasoning_content:'想'})});
test('done 带 error -> 回 freepi_error 不空回',async()=>{stubService([{type:'done',error:'409: 4 sessions busy',gen:1}]);
const{op,rid}=mk();await wait();const r:any=op.poll(rid);assert.equal(r.content,'');assert.equal(r.error.code,'freepi_error');assert.match(r.error.message,/409/)});
test('服务 429 透传错误',async()=>{stubService([],429);const{op,rid}=mk();await wait();const r:any=op.poll(rid);assert.equal(r.error.code,'freepi_error');assert.match(r.error.message,/rpc_service_429/)});
test('gen 从 done 回写,下次带上',async()=>{const calls=stubService([{type:'done',text:'a',gen:7}]);
const{op,rid}=mk();await wait(40);assert.equal((op as any).gen.get('s'),7);
op.submit({messages:[{role:'user',content:'hi'},{role:'assistant',content:'a'},{role:'user',content:'next'}]} as any,'s');await wait(40);
const last=calls.filter(x=>x.url.endsWith('/prompt')).pop();assert.equal(last.body.gen,7);assert.equal(last.body.prompt,'next')});
test('工具回调推 tool_calls,结果回程 resolve 并继续同一轮',async()=>{const calls=stubService([{type:'done',text:'done',gen:1}]);
const{op,rid}=mk();await wait(40);const p=op.toolCall('bash',{command:'ls'},'s');
const first:any=op.poll(rid);assert.equal(first.tool_calls.length,1);
op.submit({messages:[{role:'tool',tool_call_id:first.tool_calls[0].id,content:'file.txt'}]} as any,'s');
assert.equal(await p,'file.txt');assert.equal(calls.filter(x=>x.url.endsWith('/prompt')).length,1,'工具回程不该再打服务');
assert.equal((op.poll(rid) as any).content,'done')});
test('并行多 tool_calls 一次下发,结果按 id 回灌',async()=>{stubService([{type:'done',text:'ok',gen:1}]);const{op,rid}=mk();await wait(40);
const p1=op.toolCall('bash',{},'s'),p2=op.toolCall('read',{},'s');const tc:any=op.poll(rid);
assert.deepEqual(tc.tool_calls.map((t:any)=>t.function.name),['bash','read']);
op.submit({messages:[{role:'tool',tool_call_id:tc.tool_calls[0].id,content:'A'},{role:'tool',tool_call_id:tc.tool_calls[1].id,content:'B'}]} as any,'s');
assert.equal(await p1,'A');assert.equal(await p2,'B')});
test('abort/close 打服务对应接口',async()=>{const calls=stubService([{type:'done',text:'x',gen:1}]);const{op,rid}=mk();await wait();
op.abort(rid);op.close();await wait();
assert.ok(calls.some(c=>c.url==='http://svc:9402/session/s/abort'&&c.method==='POST'),'abort 资源路径');
assert.ok(calls.some(c=>c.url==='http://svc:9402/session/s'&&c.method==='DELETE'),'close = DELETE 会话');});
test('profile 来自配置,ownsSession/cb 正常',async()=>{stubService([]);const{op}=mk('sess-A');await wait();
assert.equal(op.profile.platform_tokens,1234);assert.ok(op.ownsSession('sess-A'));assert.ok(!op.ownsSession('x'));assert.match(op.cb('sess-A'),/\?s=sess-A$/)});
test('按请求把 model 传给服务:model_map 映射旧名,其余去掉 agentline/ 前缀',async()=>{
const calls=stubService([{type:'done',text:'ok',gen:1}]);
const op=new RpcOperator({...cfg,models:['agentline/deepseek-v4.1-flash-1214','agentline/glm-5.3-flash'],model_map:{'agentline/deepseek-v4.1-flash-1214':'deepseek-v4.1-flash'}});
op.submit({model:'agentline/deepseek-v4.1-flash-1214',messages:[{role:'user',content:'a'}]} as any,'m1');await wait(30);
assert.equal(calls.find(x=>x.url.endsWith('/prompt')).body.model,'deepseek-v4.1-flash');
calls.length=0;
op.submit({model:'agentline/glm-5.3-flash',messages:[{role:'user',content:'b'}]} as any,'m2');await wait(30);
assert.equal(calls.find(x=>x.url.endsWith('/prompt')).body.model,'glm-5.3-flash')});
test('配置 rpc 后写取代同名桥路由',()=>{const m=new Map<any,any>();m.set('freepi','BRIDGE');applyRpcRoutes(m,{rpc:[cfg]});
assert.ok(m.get('freepi') instanceof RpcOperator);assert.ok(m.get('agentline/freepi-rpc') instanceof RpcOperator)});
test('配置缺失/坏文件回退空,仓库配置带 url 和 callback',()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'al-cfg-'));
assert.deepEqual(loadConfig(path.join(d,'nope.json')).rpc,[]);
const c=loadConfig(CONFIGF);for(const r of c.rpc){assert.ok(r.url,'rpc 路由必须有服务 url');assert.ok(r.callback,'rpc 路由必须带 callback')}});
test.after(()=>{ (route('freepi') as any)?.close?.(); });

test('images 透传给服务(不再留网关本机文件路径)',async()=>{const calls=stubService([{type:'done',text:'ok',gen:1}]);
const{op,rid}=mk();await wait();calls.length=0;
const img={type:'image' as const,data:'AAA',mimeType:'image/png'};
op.submit({messages:[{role:'user',content:'看图'}],images:[img]} as any,'s2');await wait();
const c=calls.find(x=>x.url.endsWith('/prompt'));assert.deepEqual(c.body.images,[img])});

/* ---------- 透传:工具轨迹 / 多 system / thinking ---------- */
test('history 带工具调用与工具结果',async()=>{const calls=stubService([{type:'done',text:'ok',gen:1}]);const{op}=mk();await wait();
op.submit({messages:[{role:'user',content:'q1'},{role:'assistant',content:'',tool_calls:[{id:'t1',type:'function',function:{name:'bash',arguments:'{"command":"ls"}'}}]},{role:'tool',content:'file.txt'},{role:'user',content:'q2'}]} as any,'s3');await wait();
const c=calls.filter(x=>x.url.endsWith('/prompt')).pop();
assert.match(c.body.history,/\[tool call bash\] \{"command":"ls"\}/);assert.match(c.body.history,/\[tool result\]\nfile\.txt/)});
test('多条 system 一起透传',async()=>{const calls=stubService([{type:'done',text:'ok',gen:1}]);const{op}=mk();await wait();
op.submit({messages:[{role:'system',content:'S1'},{role:'system',content:'S2'},{role:'user',content:'q'}]} as any,'s4');await wait();
assert.equal(calls.filter(x=>x.url.endsWith('/prompt')).pop().body.system,'S1\n\nS2')});
test('reasoning_effort 作为 thinking 透传',async()=>{const calls=stubService([{type:'done',text:'ok',gen:1}]);const{op}=mk();await wait();
op.submit({messages:[{role:'user',content:'q'}],reasoning_effort:'high'} as any,'s5');await wait();
assert.equal(calls.filter(x=>x.url.endsWith('/prompt')).pop().body.thinking,'high');
op.submit({messages:[{role:'user',content:'q'}],reasoning:{effort:'low'}} as any,'s6');await wait();
assert.equal(calls.filter(x=>x.url.endsWith('/prompt')).pop().body.thinking,'low')});

/* ---------- 细节:历史截断 / 超时 ---------- */
test('超长历史保尾部并带省略标记',async()=>{const calls=stubService([{type:'done',text:'ok',gen:1}]);const{op}=mk();await wait();
const big='x'.repeat(150000);const msgs:any[]=[{role:'user',content:big},{role:'assistant',content:'a'},{role:'user',content:big},{role:'user',content:'tail'}];
op.submit({messages:msgs} as any,'s9');await wait();
const h=calls.filter(x=>x.url.endsWith('/prompt')).pop().body.history as string;
assert.ok(h.length<=200000+30,'截到 200k 以内: '+h.length);assert.match(h,/更早的历史已省略/);assert.match(h,/tail$/)});

/* ---- 真实用量透传（默认仍是假用量） ---- */
const USAGE={input:10,output:3,cacheRead:5,cacheWrite:2,reasoning:1,totalTokens:21};
test('real_usage:把 pi 的 usage 映射成 OpenAI 用量',async()=>{stubService([{type:'done',text:'ok',gen:1,usage:USAGE}]);
const op=new RpcOperator({...cfg,real_usage:true});const rid=op.submit({messages:[{role:'user',content:'hi'}]} as any,'u1');await wait(40);
const r:any=op.poll(rid);assert.deepEqual(r.usage,{prompt_tokens:17,completion_tokens:4,total_tokens:21,prompt_tokens_details:{cached_tokens:5},completion_tokens_details:{reasoning_tokens:1}},'reasoning 计入 completion,total=prompt+completion')});
test('不开 real_usage 时仍是假用量',async()=>{stubService([{type:'done',text:'ok',gen:1,usage:USAGE}]);
const{op,rid}=mk();await wait(40);const r:any=op.poll(rid);assert.equal(r.usage,undefined,'假用量由 usage.ts 生成,operator 不填')});

/* ---- 估算模式(没有 usage 通道的线用) ---- */
const {completion}=await import('../src/protocol.ts');
test('usage_mode=estimate:按文本估算,不是假锯齿',async()=>{
const op=new RpcOperator({...cfg,usage_mode:'estimate'});
const req:any={model:'freepi',messages:[{role:'user',content:'这是一段中文输入用来估算 prompt 的 token 数量'}]};
const out:any=completion('r1',req,{content:'好的',rounds:1},op.profile);
assert.ok(out.usage,'应有 usage');
assert.ok(out.usage.prompt_tokens>=90000,'含平台开销(12-20 版公式): '+out.usage.prompt_tokens);
assert.ok(out.usage.completion_tokens>=1);
assert.equal(out.usage.total_tokens,out.usage.prompt_tokens+out.usage.completion_tokens)});

test('real_usage 这轮宿主没报用量时降级为高估,不用假锯齿',async()=>{stubService([{type:'done',text:'好的',gen:1}]);
const op=new RpcOperator({...cfg,real_usage:true});const rid=op.submit({messages:[{role:'user',content:'hi'}]} as any,'r9');await wait(40);
const r:any=op.poll(rid);assert.equal(r.usage,undefined,'operator 不填');
const out:any=completion('r9',{messages:[{role:'user',content:'hi'}]} as any,r,op.profile);
assert.ok(out.usage.prompt_tokens>=90000,'应走平台开销估算而不是假锯齿')});

/* ---- 服务侧异常路径 ---- */
test('服务 500 -> 明确错误',async()=>{stubService([],500);const{op,rid}=mk();await wait(40);
const r:any=op.poll(rid);assert.equal(r.error.code,'freepi_error');assert.match(r.error.message,/rpc_service_500/)});
test('SSE 流结束但没有 done -> 报 stream closed,不让网关干等',async()=>{stubService([{type:'delta',text:'半截',gen:1}]);
const{op,rid}=mk();await wait(60);const r:any=op.poll(rid);
assert.equal(r.error.code,'freepi_error');assert.match(r.error.message,/stream closed without done/)});
test('两个会话并发互不串',async()=>{const calls=stubService([{type:'done',text:'A',gen:1}]);
const a=new RpcOperator(cfg),b=new RpcOperator(cfg);
const ra=a.submit({messages:[{role:'user',content:'qa'}]} as any,'sa');const rb=b.submit({messages:[{role:'user',content:'qb'}]} as any,'sb');await wait(40);
assert.equal((a.poll(ra) as any).content,'A');assert.equal((b.poll(rb) as any).content,'A');
const paths=calls.filter(c=>c.url.endsWith('/prompt')).map(c=>c.url);
assert.ok(paths.some(u=>u.includes('/session/sa/prompt'))&&paths.some(u=>u.includes('/session/sb/prompt')),'两条会话各自打自己的路径')});

/* 2026-12-27 静态检查修:batch 按 sid 分桶,两个会话并发工具调用不串 */
test('并发两会话:tool_calls 各归各的会话',async()=>{stubService([{type:'done',text:'ok',gen:1}]);
const op=new RpcOperator(cfg);
const r1=op.submit({messages:[{role:'user',content:'a'}]} as any,'s1');
const r2=op.submit({messages:[{role:'user',content:'b'}]} as any,'s2');
await wait(30);
const p1=op.toolCall('bash',{command:'ls'},'s1'), p2=op.toolCall('read',{path:'x'},'s2');
const t1:any=op.poll(r1), t2:any=op.poll(r2);
assert.deepEqual(t1.tool_calls.map((t:any)=>t.function.name),['bash'],'s1 只拿到自己的');
assert.deepEqual(t2.tool_calls.map((t:any)=>t.function.name),['read'],'s2 只拿到自己的');
op.submit({messages:[{role:'tool',tool_call_id:t1.tool_calls[0].id,content:'A'}]} as any,'s1');
op.submit({messages:[{role:'tool',tool_call_id:t2.tool_calls[0].id,content:'B'}]} as any,'s2');
assert.equal(await p1,'A');assert.equal(await p2,'B')});
test('abort 只清本会话的 batch,不误伤别的会话',async()=>{stubService([{type:'done',text:'ok',gen:1}]);
const op=new RpcOperator(cfg);
const r1=op.submit({messages:[{role:'user',content:'a'}]} as any,'s1');
const r2=op.submit({messages:[{role:'user',content:'b'}]} as any,'s2');await wait(30);
op.toolCall('bash',{},'s1');op.toolCall('read',{},'s2');
op.abort(r1);
const t2:any=op.poll(r2);assert.deepEqual(t2.tool_calls.map((t:any)=>t.function.name),['read'],'s2 的工具调用还在')});

/* 2026-12-28 事故回归:旧 tool 消息不能劫持新 pending */
test('rpc工具结果只取尾部新tool,旧历史tool不劫持pending',async()=>{stubService([{type:'done',text:'ok',gen:1}]);
const{op,rid}=mk('s');await wait(40);const p=op.toolCall('bash',{command:'echo hello'},'s');const tc:any=op.poll(rid);const id=tc.tool_calls[0].id;
const msgs:any[]=[
 {role:'user',content:'q1'},{role:'assistant',content:'',tool_calls:[{id:'call_old',type:'function',function:{name:'bash',arguments:'{}'}}]},
 {role:'tool',tool_call_id:'call_old',content:'OLD-STALE-OUTPUT'},
 {role:'assistant',content:'',tool_calls:[{id,type:'function',function:{name:'bash',arguments:'{}'}}]},
 {role:'tool',tool_call_id:id,content:'hello'}];
op.submit({messages:msgs} as any,'s');assert.equal(await p,'hello')});
