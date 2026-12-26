import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import {fileURLToPath} from 'node:url'; import {spawn} from 'node:child_process';
/* 合并后的拓扑:单网关(8327 形态)同时做两件事——
   本地模型就地跑 operator(→ 8330 服务 → CLI),其余模型按 AGENTLINE_ROUTES 转发(muse)。
   全部本地进程,不需要 free-pi/ssh/额度。 */
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'al-chain-'));
process.env.AGENTLINE_HOME=TMP; process.env.AGENTLINE_TOKEN='123456';
const ROOT=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..','operators','freepi-rpc');
const FAKE=path.join(ROOT,'fake-cli.mjs'), SERVICE=path.join(ROOT,'service.mjs');
const SVC=30000+Math.floor(Math.random()*10000), BACK=40000+Math.floor(Math.random()*10000);
const svcCfg=path.join(TMP,'service.json');fs.writeFileSync(svcCfg,JSON.stringify({port:SVC,max_sessions:2,idle_min:0,cli:process.execPath,cli_args:[FAKE],cwd:TMP,token:'123456'}));
const svc=spawn(process.execPath,[SERVICE],{env:{...process.env,AGENTLINE_RPC_CONFIG:svcCfg},stdio:['ignore','pipe','pipe']});
/* 被转发的“muse”上游:极简 OpenAI 兼容 */
import http from 'node:http';
const back=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;const j=JSON.parse(b);
const chunk=(o:unknown)=>'data: '+JSON.stringify(o)+'\n\n';
res.setHeader('Content-Type','text/event-stream');
res.write(chunk({id:'x',object:'chat.completion.chunk',created:0,model:j.model,choices:[{index:0,delta:{role:'assistant',content:'MUSE:'+JSON.stringify(j.messages.slice(-1)[0].content)},finish_reason:null}]}));
res.write(chunk({id:'x',object:'chat.completion.chunk',created:0,model:j.model,choices:[{index:0,delta:{},finish_reason:'stop'}]}));
res.write('data: [DONE]\n\n');res.end()});
await new Promise<void>(r=>back.listen(BACK,'127.0.0.1',r));
const up=async(url:string)=>{for(let i=0;i<120;i++){try{if((await fetch(url)).ok)return}catch{}await new Promise(r=>setTimeout(r,50))}throw new Error('not up: '+url)};
await up('http://127.0.0.1:'+SVC+'/healthz');
process.env.AGENTLINE_ROUTES='muse-spark-1.3=http://127.0.0.1:'+BACK;
const {createServer}=await import('../src/server.ts');
const {resetRoutes}=await import('../src/operators.ts');
resetRoutes({rpc:[{models:['freepi'],url:'http://127.0.0.1:'+SVC,callback:'',platform_tokens:1000}]});
const cfg={models:['freepi'],url:'http://127.0.0.1:'+SVC,callback:'',platform_tokens:1000};
resetRoutes({rpc:[cfg]});
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+(gw.address() as any).port;cfg.callback=base+'/tool-call';
const TOOLS=[{type:'function',function:{name:'bash',description:'client bash',parameters:{type:'object',properties:{command:{type:'string'}}}}}];
const post=(sid:string,body:any)=>fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':sid,authorization:'Bearer 123456'},body:JSON.stringify({stream:true,tools:TOOLS,...body})});
async function read(res:Response){let txt='';const tcs:any[]=[];const dec=new TextDecoder();let buf='';
for await(const c of res.body as any){buf+=dec.decode(c,{stream:true});let i;while((i=buf.indexOf('\n\n'))>=0){const ev=buf.slice(0,i);buf=buf.slice(i+2);if(!ev.startsWith('data: '))continue;const d=ev.slice(6).trim();if(d==='[DONE]')continue;let j:any;try{j=JSON.parse(d)}catch{continue}
if(j.error)return{txt,tcs,err:j.error};const ch=j.choices?.[0]?.delta||{};if(ch.content)txt+=ch.content;if(ch.tool_calls)tcs.push(...ch.tool_calls)}}return{txt,tcs}}
test('本地模型就地跑 operator(→服务→假CLI)',async()=>{const r=await read(await post('c1',{model:'freepi',messages:[{role:'user',content:'hello'}]}));
assert.match(r.txt,/hello/);assert.equal(r.err,undefined)});
test('工具回环:本地 operator 下发 tool_calls,结果回灌后同轮收尾',async()=>{const msg='跑 TOOLCALL:bash:{"command":"ls"}';
const r=await read(await post('c2',{model:'freepi',messages:[{role:'user',content:msg}]}));
assert.equal(r.tcs.length,1);const tc=r.tcs[0];
const r2=await read(await post('c2',{model:'freepi',messages:[{role:'user',content:msg},{role:'assistant',content:r.txt||'',tool_calls:[{id:tc.id,type:'function',function:{name:'bash',arguments:tc.function.arguments}}]},{role:'tool',tool_call_id:tc.id,content:'CHAIN_OK'}]}));
assert.equal(r2.txt,'工具返回=CHAIN_OK')});
test('非本地模型按 AGENTLINE_ROUTES 转发',async()=>{const r=await read(await post('c3',{model:'muse-spark-1.3',messages:[{role:'user',content:'fwd'}]}));
assert.match(r.txt,/MUSE:.*fwd/,'应转发到上游并回内容')});
test('未知模型 400',async()=>{const r=await post('c4',{model:'no/such',messages:[{role:'user',content:'x'}]});assert.equal(r.status,400);assert.equal((await r.json() as any).error.type,'unknown_model')});
test('/v1/models 列本地+转发模型的并集',async()=>{const j:any=await (await fetch(base+'/v1/models',{headers:{authorization:'Bearer 123456'}})).json();const ids=j.data.map((m:any)=>m.id);
assert.ok(ids.includes('freepi'),'本地模型');assert.ok(ids.includes('muse-spark-1.3'),'转发模型');assert.ok(!ids.includes('*'))});
test.after(()=>{gw.closeAllConnections();gw.close();svc.kill('SIGKILL');back.closeAllConnections();back.close()});
