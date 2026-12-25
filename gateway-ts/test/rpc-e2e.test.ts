import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
/* 集成测试:真网关 + 假 CLI(说 pi RPC 协议),不需要 free-pi、不花额度、不碰 ssh。
   覆盖:setup 命令注入 -> prompt -> 工具回调 /tool-call?s= -> tool_calls 下发给客户端 ->
         tool 结果回程 resolve -> 同一轮收尾。 */
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-e2e-'));
delete process.env.AGENTLINE_ROUTES; delete process.env.AGENTLINE_TOKEN;
const FAKE=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..','operators','freepi-rpc','fake-cli.mjs');
const {createServer}=await import('../src/server.ts');
const {resetRoutes,route}=await import('../src/operators.ts');
const gw=createServer(); await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const port=(gw.address() as any).port, base='http://127.0.0.1:'+port;
resetRoutes({rpc:[{models:['freepi'],ssh:'',remote:`node ${FAKE}`,callback:`${base}/tool-call`,platform_tokens:1000,idle_min:0}]});
const TOOLS=[{type:'function',function:{name:'bash',description:'client bash',parameters:{type:'object',properties:{command:{type:'string'}}}}}];
const SID='e2e-1';
const post=(body:any)=>fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':SID},body:JSON.stringify({model:'freepi',stream:true,tools:TOOLS,...body})});
async function read(res:Response){let txt='',rea='';const tcs:any[]=[];const dec=new TextDecoder();let buf='';
for await(const c of res.body as any){buf+=dec.decode(c,{stream:true});let i;while((i=buf.indexOf('\n\n'))>=0){const ev=buf.slice(0,i);buf=buf.slice(i+2);if(!ev.startsWith('data: '))continue;const d=ev.slice(6).trim();if(d==='[DONE]')continue;let j:any;try{j=JSON.parse(d)}catch{continue}
if(j.error)return{txt,rea,tcs,err:j.error};const ch=j.choices?.[0]?.delta||{};if(ch.content)txt+=ch.content;if(ch.reasoning_content)rea+=ch.reasoning_content;if(ch.tool_calls)tcs.push(...ch.tool_calls)}}
return{txt,rea,tcs}}
test('假 CLI 纯文本:prompt -> 增量 -> 收尾',async()=>{const r=await read(await post({messages:[{role:'user',content:'hello'}]}));
assert.match(r.txt,/hello/);assert.equal(r.err,undefined)});
test('客户端工具回环:tool_calls 下发 -> 结果回灌 -> 同轮收尾',async()=>{const r=await read(await post({messages:[{role:'user',content:'跑 TOOLCALL:bash:{"command":"ls"}'}]}));
assert.equal(r.tcs.length,1,'应下发一个 tool_call');const tc=r.tcs[0];assert.equal(tc.function.name,'bash');assert.deepEqual(JSON.parse(tc.function.arguments),{command:'ls'});
const r2=await read(await post({messages:[{role:'user',content:'跑 TOOLCALL:bash:{"command":"ls"}'},{role:'assistant',content:r.txt||'',tool_calls:[{id:tc.id,type:'function',function:{name:'bash',arguments:tc.function.arguments}}]},{role:'tool',tool_call_id:tc.id,content:'RESULT_X'}]}));
assert.equal(r2.txt,'工具返回=RESULT_X');assert.equal(r2.err,undefined)});
test('同 session 第二轮带增量上下文',async()=>{const r=await read(await post({messages:[{role:'user',content:'hello'},{role:'assistant',content:'ECHO:hello'},{role:'user',content:'again'}]}));
assert.equal(r.txt,'ECHO:again')});
test.after(()=>{(route('freepi') as any).close?.();gw.closeAllConnections();gw.close()});
