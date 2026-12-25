import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import {fileURLToPath} from 'node:url'; import {spawn} from 'node:child_process';
/* 整链测试:客户端网关(8327 形态,按 model 分发) -> freepi 网关(8328 形态,RPC 服务) -> 服务 -> 假 CLI。
   全在本地进程里,不需要 free-pi/ssh/额度,验证的就是现网那条链的形状。 */
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'al-chain-'));
process.env.AGENTLINE_HOME=TMP; delete process.env.AGENTLINE_TOKEN;
const ROOT=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..','operators','freepi-rpc');
const FAKE=path.join(ROOT,'fake-cli.mjs'), SERVICE=path.join(ROOT,'service.mjs');
const SVC=30000+Math.floor(Math.random()*10000), BACK=40000+Math.floor(Math.random()*10000);
const svcCfg=path.join(TMP,'service.json');fs.writeFileSync(svcCfg,JSON.stringify({port:SVC,max_sessions:2,idle_min:0,cli:process.execPath,cli_args:[FAKE],cwd:TMP,token:''}));
const svc=spawn(process.execPath,[SERVICE],{env:{...process.env,AGENTLINE_RPC_CONFIG:svcCfg},stdio:['ignore','pipe','pipe']});
const backCfg=path.join(TMP,'gw.json');fs.writeFileSync(backCfg,JSON.stringify({rpc:[{models:['freepi','agentline/deepseek-v4-flash'],url:'http://127.0.0.1:'+SVC,callback:'http://127.0.0.1:'+BACK+'/tool-call',platform_tokens:1000}]}));
const back=spawn(process.execPath,['src/server.ts'],{cwd:path.join(path.dirname(fileURLToPath(import.meta.url)),'..'),env:{...process.env,AGENTLINE_PORT:String(BACK),AGENTLINE_CONFIG:backCfg,AGENTLINE_HOME:TMP},stdio:['ignore','pipe','pipe']});
const up=async(url:string)=>{for(let i=0;i<120;i++){try{if((await fetch(url)).ok)return}catch{}await new Promise(r=>setTimeout(r,50))}throw new Error('not up: '+url)};
await up('http://127.0.0.1:'+SVC+'/healthz'); await up('http://127.0.0.1:'+BACK+'/healthz');
/* 客户端网关:按 model 分发(等价 8327 的 AGENTLINE_ROUTES) */
process.env.AGENTLINE_ROUTES='freepi=http://127.0.0.1:'+BACK+',agentline/deepseek-v4-flash=http://127.0.0.1:'+BACK;
const {createServer}=await import('../src/server.ts');
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+(gw.address() as any).port;
const TOOLS=[{type:'function',function:{name:'bash',description:'client bash',parameters:{type:'object',properties:{command:{type:'string'}}}}}];
const post=(sid:string,body:any)=>fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':sid},body:JSON.stringify({stream:true,tools:TOOLS,...body})});
async function read(res:Response){let txt='';const tcs:any[]=[];const dec=new TextDecoder();let buf='';
for await(const c of res.body as any){buf+=dec.decode(c,{stream:true});let i;while((i=buf.indexOf('\n\n'))>=0){const ev=buf.slice(0,i);buf=buf.slice(i+2);if(!ev.startsWith('data: '))continue;const d=ev.slice(6).trim();if(d==='[DONE]')continue;let j:any;try{j=JSON.parse(d)}catch{continue}
if(j.error)return{txt,tcs,err:j.error};const ch=j.choices?.[0]?.delta||{};if(ch.content)txt+=ch.content;if(ch.tool_calls)tcs.push(...ch.tool_calls)}}return{txt,tcs}}
test('客户端网关按 model 分发到 RPC 线(纯文本)',async()=>{const r=await read(await post('c1',{model:'agentline/deepseek-v4-flash',messages:[{role:'user',content:'hello'}]}));
assert.match(r.txt,/hello/);assert.equal(r.err,undefined)});
test('整链工具回环:8327 形态 -> 8328 形态 -> 服务 -> 客户端执行',async()=>{const msg='跑 TOOLCALL:bash:{"command":"ls"}';
const r=await read(await post('c2',{model:'freepi',messages:[{role:'user',content:msg}]}));
assert.equal(r.tcs.length,1,'工具调用应穿过客户端网关下发');const tc=r.tcs[0];
const r2=await read(await post('c2',{model:'freepi',messages:[{role:'user',content:msg},{role:'assistant',content:r.txt||'',tool_calls:[{id:tc.id,type:'function',function:{name:'bash',arguments:tc.function.arguments}}]},{role:'tool',tool_call_id:tc.id,content:'CHAIN_OK'}]}));
assert.equal(r2.txt,'工具返回=CHAIN_OK');assert.equal(r2.err,undefined)});
test('未知模型在客户端网关回 400',async()=>{const r=await post('c3',{model:'no/such',messages:[{role:'user',content:'x'}]});assert.equal(r.status,400);assert.equal((await r.json() as any).error.type,'unknown_model')});
test('客户端网关 /v1/models 列路由名而非本地 operator',async()=>{const j:any=await (await fetch(base+'/v1/models')).json();const ids=j.data.map((m:any)=>m.id);
assert.ok(ids.includes('freepi')&&ids.includes('agentline/deepseek-v4-flash'));assert.ok(!ids.includes('agentline-1'),'不该再列本地队列 operator')});
test.after(()=>{gw.closeAllConnections();gw.close();svc.kill('SIGKILL');back.kill('SIGKILL')});
