import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import {fileURLToPath} from 'node:url'; import {spawn} from 'node:child_process';
/* 集成测试:真网关 + 真服务 + 假 CLI(说 pi RPC 协议)。不需要 free-pi、不需要 ssh、不花额度。
   覆盖:服务进程池/健康检查 -> prompt -> 工具回调 /tool-call?s= -> tool_calls 下发 ->
        结果回程 -> 同轮收尾;以及槽位上限的 LRU 踢人。 */
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-svc-'));
delete process.env.AGENTLINE_ROUTES; process.env.AGENTLINE_TOKEN='123456';   // 网关->服务带 token
const ROOT=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..','operators','freepi-rpc');
const FAKE=path.join(ROOT,'fake-cli.mjs'), SERVICE=path.join(ROOT,'service.mjs');
const PORT=20000+Math.floor(Math.random()*20000);
const cfgf=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'al-cfg-')),'service.json');
fs.writeFileSync(cfgf,JSON.stringify({port:PORT,max_sessions:2,idle_min:0,cli:process.execPath,cli_args:[FAKE],cwd:os.tmpdir(),token:'123456'}));
const svc=spawn(process.execPath,[SERVICE],{env:{...process.env,AGENTLINE_RPC_CONFIG:cfgf},stdio:['ignore','pipe','pipe']});
let svcLog='';svc.stdout.on('data',d=>svcLog+=d);svc.stderr.on('data',d=>svcLog+=d);
const SVC='http://127.0.0.1:'+PORT;
for(let i=0;i<100;i++){try{const r=await fetch(SVC+'/healthz');if(r.ok)break}catch{}await new Promise(r=>setTimeout(r,50))}
const {createServer}=await import('../src/server.ts');
const {resetRoutes,route}=await import('../src/operators.ts');
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+(gw.address() as any).port;
resetRoutes({rpc:[{models:['freepi','freepi/glm-5.3-flash','freepi/particle'],url:SVC,callback:`${base}/tool-call`,platform_tokens:1000,real_usage:true}]});
const TOOLS=[{type:'function',function:{name:'bash',description:'client bash',parameters:{type:'object',properties:{command:{type:'string'}}}}}];
const post=(sid:string,body:any)=>fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':sid,authorization:'Bearer 123456'},body:JSON.stringify({model:'freepi',stream:true,tools:TOOLS,...body})});
async function read(res:Response){let txt='',rea='';const tcs:any[]=[];const dec=new TextDecoder();let buf='';
for await(const c of res.body as any){buf+=dec.decode(c,{stream:true});let i;while((i=buf.indexOf('\n\n'))>=0){const ev=buf.slice(0,i);buf=buf.slice(i+2);if(!ev.startsWith('data: '))continue;const d=ev.slice(6).trim();if(d==='[DONE]')continue;let j:any;try{j=JSON.parse(d)}catch{continue}
if(j.error)return{txt,rea,tcs,err:j.error};const ch=j.choices?.[0]?.delta||{};if(ch.content)txt+=ch.content;if(ch.reasoning_content)rea+=ch.reasoning_content;if(ch.tool_calls)tcs.push(...ch.tool_calls)}}
return{txt,rea,tcs}}

test('服务健康检查可用',async()=>{const j:any=await (await fetch(SVC+'/healthz')).json();assert.equal(j.ok,true);assert.equal(j.slots,2)});
test('纯文本:prompt -> 服务 -> 假 CLI -> 增量收尾',async()=>{const r=await read(await post('s1',{messages:[{role:'user',content:'hello'}]}));
assert.match(r.txt,/hello/);assert.equal(r.err,undefined)});
test('工具回环:tool_calls 下发 -> 结果回灌 -> 同轮收尾',async()=>{const msg='跑 TOOLCALL:bash:{"command":"ls"}';
const r=await read(await post('s2',{messages:[{role:'user',content:msg}]}));
assert.equal(r.tcs.length,1);const tc=r.tcs[0];assert.equal(tc.function.name,'bash');
const r2=await read(await post('s2',{messages:[{role:'user',content:msg},{role:'assistant',content:r.txt||'',tool_calls:[{id:tc.id,type:'function',function:{name:'bash',arguments:tc.function.arguments}}]},{role:'tool',tool_call_id:tc.id,content:'RESULT_X'}]}));
assert.equal(r2.txt,'工具返回=RESULT_X');assert.equal(r2.err,undefined)});
test('槽位上限:第 3 个 session 踢掉最久空闲的,不报 429',async()=>{await read(await post('s3',{messages:[{role:'user',content:'a'}]}));
await read(await post('s4',{messages:[{role:'user',content:'b'}]}));
await read(await post('s5',{messages:[{role:'user',content:'c'}]}));
const j:any=await (await fetch(SVC+'/healthz')).json();assert.ok(j.sessions<=2,'服务端会话数应被压到槽位上限内,实际 '+j.sessions)});
test('图片:data URL 直接随请求到远端,不留网关本机路径',async()=>{const r=await read(await post('s6',{messages:[{role:'user',content:[{type:'text',text:'看图'},{type:'image_url',image_url:{url:'data:image/png;base64,iVBORw0KGgo='}}]}]}));
assert.match(r.txt,/IMG1/,'远端应收到 1 张图');assert.doesNotMatch(r.txt,/workspace\/agentline\/images/,'不该再留网关本机文件路径')});
test('/healthz 不鉴权,/status 要 token',async()=>{assert.equal((await fetch(SVC+'/healthz')).status,200);assert.equal((await fetch(SVC+'/status')).status,401)});
test('服务 /status 报会话明细',async()=>{const j:any=await (await fetch(SVC+'/status',{headers:{authorization:'Bearer 123456'}})).json();assert.equal(j.slots,2);assert.ok(Array.isArray(j.sessions));assert.ok(j.sessions.length>=1);assert.equal(typeof j.sessions[0].busy,'boolean')});
test('服务 stream:false 回 JSON',async()=>{const r=await fetch(SVC+'/prompt',{method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer 123456'},body:JSON.stringify({session:'s7',prompt:'json please',stream:false,tools:TOOLS})});
const j:any=await r.json();assert.equal(r.status,200);assert.match(j.text,/json please/);assert.equal(typeof j.gen,'number')});
test('thinking 透传到 CLI(set_thinking_level)',async()=>{const r=await read(await post('s8',{messages:[{role:'user',content:'hi'}],reasoning_effort:'high'}));
assert.match(r.txt,/\|LVL:high/,'CLI 应收到 thinking level')});
test('新会话首个请求带 model:直接按 --model 启动,不走 set_model',async()=>{
const r=await read(await post('mstart1',{model:'freepi/particle',messages:[{role:'user',content:'SHOWMODEL'}]}));
assert.equal(r.txt,'MODEL:particle');assert.equal(r.err,undefined)});
test('同 session 按请求切模型:复用同一 CLI 进程,不新建下游',async()=>{
const r1=await read(await post('sw1',{messages:[{role:'user',content:'hello'}]}));assert.match(r1.txt,/hello/);
const st1:any=await (await S('/status')).json();const s1=st1.sessions.find((x:any)=>x.sid==='sw1');assert.ok(s1);
const r2=await read(await post('sw1',{model:'freepi/glm-5.3-flash',messages:[{role:'user',content:'hello'},{role:'assistant',content:r1.txt},{role:'user',content:'SHOWMODEL'}]}));
assert.equal(r2.txt,'MODEL:glm-5.3-flash');assert.equal(r2.err,undefined);
const st2:any=await (await S('/status')).json();const s2=st2.sessions.find((x:any)=>x.sid==='sw1');assert.equal(s2.pid,s1.pid,'切模型不能新建下游进程');
const r3=await read(await post('sw1',{model:'freepi',messages:[{role:'user',content:'hello'},{role:'assistant',content:r1.txt},{role:'user',content:'SHOWMODEL'},{role:'assistant',content:r2.txt},{role:'user',content:'SHOWMODEL'}]}));
assert.equal(r3.txt,'MODEL:freepi','能再切回来');
const bad=await S('/session/sw1/prompt',{method:'POST',body:JSON.stringify({model:'no-such-model',prompt:'SHOWMODEL'})});
assert.equal(bad.status,400);assert.match(await bad.text(),/Model not found/);
const after=await read(await post('sw1',{model:'freepi',messages:[{role:'user',content:'hello'},{role:'assistant',content:r1.txt},{role:'user',content:'SHOWMODEL'},{role:'assistant',content:r2.txt},{role:'user',content:'SHOWMODEL'},{role:'assistant',content:r3.txt},{role:'user',content:'SHOWMODEL'}]}));
assert.equal(after.txt,'MODEL:freepi','切模型失败后原模型不受影响')});
test('finish_reason 透传(length)',async()=>{const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'s9',authorization:'Bearer 123456'},body:JSON.stringify({model:'freepi',stream:true,tools:TOOLS,messages:[{role:'user',content:'LONGOUT'}]})});
const t=await r.text();assert.match(t,/"finish_reason":"length"/)});
test.after(()=>{(route('freepi') as any)?.close?.();gw.closeAllConnections();gw.close();svc.kill('SIGKILL');});

/* ---- 会话资源化(对齐 OpenCode serve 颗粒度) ---- */
const auth={'Content-Type':'application/json',authorization:'Bearer 123456'};
const S=(path:string,init:any={})=>fetch(SVC+path,{...init,headers:{...auth,...(init.headers||{})}});
test('POST /session 建会话,GET /session 能列出',async()=>{const j:any=await (await S('/session',{method:'POST',body:JSON.stringify({session:'res1'})})).json();
assert.equal(j.session,'res1');assert.ok(j.pid>0);
const l:any=await (await S('/session')).json();assert.ok(l.sessions.some((x:any)=>x.session==='res1'))});
test('GET /session/:id 返回 CLI 的 get_state',async()=>{const j:any=await (await S('/session/res1')).json();
assert.equal(j.session,'res1');assert.equal(j.state.model.id,'ling-3.1-flash');assert.equal(j.busy,false)});
test('GET /session/:id/message 读历史,?last=1 读最后回复',async()=>{await read(await post('res1',{messages:[{role:'user',content:'hello'}]}));
const j:any=await (await S('/session/res1/message')).json();assert.ok(Array.isArray(j.entries));assert.equal(j.entries.length,2);
assert.match(j.entries[0].text,/hello/);
const l:any=await (await S('/session/res1/message?last=1')).json();assert.match(l.text,/hello/)});
test('GET /session/:id/stats 透传 get_session_stats',async()=>{const j:any=await (await S('/session/res1/stats')).json();assert.ok(j.messages>=2)});
test('POST /session/:id/prompt 走同一条路',async()=>{const raw=await S('/session/res1/prompt',{method:'POST',body:JSON.stringify({messages:[{role:'user',content:'again'}]})});
assert.equal(raw.headers.get('content-type'),'text/event-stream');
const t=await raw.text();assert.match(t,/"type":"delta"/);assert.match(t,/ECHO:again/)});
test('POST /session/:id/compact 调 CLI compact',async()=>{const j:any=await (await S('/session/res1/compact',{method:'POST',body:'{}'})).json();assert.equal(j.compacted,true)});
test('DELETE /session/:id 释放,之后 404',async()=>{const j:any=await (await S('/session/res1',{method:'DELETE'})).json();assert.equal(j.ok,true);
assert.equal((await S('/session/res1')).status,404)});
test('未知会话 404,会话接口要 token',async()=>{assert.equal((await S('/session/nope')).status,404);
assert.equal((await fetch(SVC+'/session')).status,401)});

/* ---- GET /event 全局事件流 ---- */
test('GET /event 订阅:收到 hello/spawn/delta/done',async()=>{
const ac=new AbortController();
const r=await fetch(SVC+'/event',{headers:{authorization:'Bearer 123456'},signal:ac.signal});
assert.equal(r.headers.get('content-type'),'text/event-stream');
const reader=(r.body as any).getReader();const dec=new TextDecoder();let buf='';const seen:string[]=[];
const pump=(async()=>{try{for(;;){const {value,done}=await reader.read();if(done)break;buf+=dec.decode(value,{stream:true});let i;
while((i=buf.indexOf('\n\n'))>=0){const ev=buf.slice(0,i);buf=buf.slice(i+2);if(!ev.startsWith('data: '))continue;
try{const j:any=JSON.parse(ev.slice(6));seen.push(j.type+(j.session?':'+j.session:''))}catch{}}}}catch{}})();
await new Promise(r=>setTimeout(r,80));
const pr=await fetch(SVC+'/session/ev1/prompt',{method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer 123456'},body:JSON.stringify({prompt:'hello event'})});
await pr.text();
await new Promise(r=>setTimeout(r,250));ac.abort();await pump;
assert.ok(seen.includes('hello'),'应收到 hello');
assert.ok(seen.includes('session.spawn:ev1'),'应收到 spawn: '+seen.join(','));
assert.ok(seen.includes('delta:ev1'),'应收到 delta: '+seen.join(','));
assert.ok(seen.includes('done:ev1'),'应收到 done: '+seen.join(','))});

/* ---- /event?since= 断点补发 ---- */
test('/event?since=<seq> 补发缓冲区里的事件',async()=>{
/* 先制造几条事件 */
const pr=await fetch(SVC+'/session/ev2/prompt',{method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer 123456'},body:JSON.stringify({prompt:'since test'})});
await pr.text();
const ac=new AbortController();
const r=await fetch(SVC+'/event?since=0',{headers:{authorization:'Bearer 123456'},signal:ac.signal});
const reader=(r.body as any).getReader();const dec=new TextDecoder();let buf='';const got:any[]=[];
const pump=(async()=>{try{for(;;){const {value,done}=await reader.read();if(done)break;buf+=dec.decode(value,{stream:true});let i;
while((i=buf.indexOf('\n\n'))>=0){const ev=buf.slice(0,i);buf=buf.slice(i+2);if(!ev.startsWith('data: '))continue;
try{got.push(JSON.parse(ev.slice(6)))}catch{}}}}catch{}})();
await new Promise(r=>setTimeout(r,250));ac.abort();await pump;
assert.ok(got[0]&&got[0].type==='hello','第一条应是 hello');
assert.ok(got[0].seq>0,'hello 带当前 seq');
const types=got.map((e:any)=>e.type);
assert.ok(types.includes('session.spawn')||types.includes('delta'),'补发应含旧事件: '+types.join(','));
const replayed=got.slice(1).filter((e:any)=>e.seq);assert.ok(replayed.length>0,'应有补发事件');
assert.ok(replayed.every((e:any,i:number,arr:any[])=>i===0||e.seq>arr[i-1].seq),'补发 seq 应递增: '+JSON.stringify(replayed.map((e:any)=>e.seq)))});

/* ---- 服务侧 abort/compact 资源路径 ---- */
test('POST /session/:id/abort 与 DELETE 都能用',async()=>{const c:any=await (await S('/session',{method:'POST',body:JSON.stringify({session:'ab1'})})).json();
assert.equal(c.session,'ab1');
const a=await S('/session/ab1/abort',{method:'POST'});assert.equal(a.status,200);assert.equal((await a.json() as any).ok,true);
const d=await S('/session/ab1',{method:'DELETE'});assert.equal(d.status,200);
assert.equal((await S('/session/ab1/abort',{method:'POST'})).status,404,'会话没了 abort 应 404')});

/* ---- 增量读历史 / thinking 资源 ---- */
test('GET /session/:id/message?since=<id> 只取之后的消息',async()=>{const c:any=await (await S('/session',{method:'POST',body:JSON.stringify({session:'inc1'})})).json();assert.equal(c.session,'inc1');
await (await S('/session/inc1/prompt',{method:'POST',body:JSON.stringify({prompt:'first'})})).text();
const all:any=await (await S('/session/inc1/message')).json();assert.equal(all.entries.length,2);
const leaf=all.entries[0].id;
const inc:any=await (await S('/session/inc1/message?since='+leaf)).json();assert.equal(inc.entries.length,1,'since 之后应只剩 1 条')});
test('POST /session/:id/thinking 设思考档,非法值 400',async()=>{const ok:any=await (await S('/session/inc1/thinking',{method:'POST',body:JSON.stringify({level:'high'})})).json();
assert.equal(ok.thinking,'high');const bad=await S('/session/inc1/thinking',{method:'POST',body:JSON.stringify({level:'nope'})});assert.equal(bad.status,400)});

/* ---- 真实用量:服务端从 CLI 的 message_end 取 usage,网关映射成 OpenAI ---- */
test('非流式响应带真实 usage(real_usage=true)',async()=>{const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'usg','authorization':'Bearer 123456'},body:JSON.stringify({model:'freepi',stream:false,messages:[{role:'user',content:'usage please'}]})});
const j:any=await r.json();assert.equal(j.usage.prompt_tokens,17,'input10+cacheRead5+cacheWrite2');assert.equal(j.usage.completion_tokens,4,'output3+reasoning1');assert.equal(j.usage.total_tokens,j.usage.prompt_tokens+j.usage.completion_tokens);assert.equal(j.usage.prompt_tokens_details.cached_tokens,5);assert.equal(j.usage.completion_tokens_details.reasoning_tokens,1)});

/* ---- 会话生命周期:忙/中止/崩溃 ---- */
const TOOLHOLD='TOOLCALL:bash:{"command":"sleep 1"}';
async function waitBusy(sid:string){for(let i=0;i<60;i++){const st:any=await (await S('/session')).json();const me=(st.sessions||[]).find((x:any)=>x.session===sid);if(me&&me.busy)return;await new Promise(r=>setTimeout(r,50))}}
test('同一会话第二轮 -> 429 busy',async()=>{/* 走网关:工具回调才会被认领,第一轮才能真的挂住 */
const first=await post('busy1',{messages:[{role:'user',content:TOOLHOLD}]});
await waitBusy('busy1');
const second=await S('/session/busy1/prompt',{method:'POST',body:JSON.stringify({prompt:'again'})});
assert.equal(second.status,429);assert.match(await second.text(),/busy/);
await S('/session/busy1/abort',{method:'POST'});await first.text().catch(()=>{})});
test('abort 释放挂住的会话(之后可继续问)',async()=>{
/* 第一轮拿到 tool_calls 后 CLI 挂在工具回调上,此时会话是 busy */
await post('ab2',{messages:[{role:'user',content:TOOLHOLD}]});
await waitBusy('ab2');
assert.equal((await S('/session/ab2/prompt',{method:'POST',body:JSON.stringify({prompt:'again'})})).status,429,'挂住时应 busy');
await S('/session/ab2/abort',{method:'POST'});
await new Promise(x=>setTimeout(x,200));
const after=await S('/session/ab2/prompt',{method:'POST',body:JSON.stringify({prompt:'after abort'})});
assert.equal(after.status,200,'abort 后应能继续');assert.match(await after.text(),/ECHO:after abort/)});
test('CLI 被杀 -> 会话消失,再问 404',async()=>{const c:any=await (await S('/session',{method:'POST',body:JSON.stringify({session:'crash1'})})).json();
assert.ok(c.pid>0);process.kill(c.pid,'SIGKILL');await new Promise(r=>setTimeout(r,400));
assert.equal((await S('/session/crash1')).status,404)});
