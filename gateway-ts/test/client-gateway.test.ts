import test from 'node:test'; import assert from 'node:assert'; import {parseRoutes,pickUpstream} from '../src/client-gateway.ts';
test('多路由按模型分发',()=>{const r=parseRoutes({AGENTLINE_ROUTES:'muse-spark-1.3=http://vm:8317,agentline/deepseek-v4-flash=http://hw:8318'} as any);assert.equal(pickUpstream(r,'muse-spark-1.3'),'http://vm:8317');assert.equal(pickUpstream(r,'agentline/deepseek-v4-flash'),'http://hw:8318');assert.equal(pickUpstream(r,'other'),undefined);});
test('单上游回退',()=>{const r=parseRoutes({AGENTLINE_UPSTREAM:'http://vm:8317'} as any);assert.equal(pickUpstream(r,'anything'),'http://vm:8317');});

/* 客户端网关模式(9400):按模型分发 + 未知模型 400,不再静默走本地队列 */
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-cgw-'));
let seen:any[]=[];
const up=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;seen.push(JSON.parse(b));res.setHeader('Content-Type','application/json');
res.end(JSON.stringify({id:'x',object:'chat.completion',choices:[{index:0,message:{role:'assistant',content:'UP:'+JSON.parse(b).messages.slice(-1)[0].content}}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}))});
await new Promise<void>(r=>up.listen(0,'127.0.0.1',r));
const upUrl='http://127.0.0.1:'+(up.address() as any).port;
process.env.AGENTLINE_ROUTES=`freepi=${upUrl},agentline/deepseek-v4.1-flash-1214=${upUrl}`;
const {createServer}=await import('../src/server.ts');(await import('../src/operators.ts')).resetRoutes({rpc:[]});
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+(gw.address() as any).port;
const post=(model:string,messages:any[])=>fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'cgw-1',authorization:'Bearer t'},body:JSON.stringify({model,messages})});
test('已知模型转发到对应上游',async()=>{seen=[];const j:any=await (await post('freepi',[{role:'user',content:'hi'}])).json();
assert.equal(j.choices[0].message.content,'UP:hi');assert.equal(seen.length,1)});
test('未知模型回 400 unknown_model 不落本地队列',async()=>{seen=[];const r=await post('no/such-model',[{role:'user',content:'hi'}]);
assert.equal(r.status,400);const j:any=await r.json();assert.equal(j.error.type,'unknown_model');assert.equal(seen.length,0)});
test('system 透传给 deepseek/freepi 线',async()=>{seen=[];await post('agentline/deepseek-v4.1-flash-1214',[{role:'system',content:'SYS'},{role:'user',content:'q'}]);
assert.equal(seen[0].messages[0].role,'system');assert.equal(seen[0].messages[0].content,'SYS')});
test.after(()=>{gw.closeAllConnections();gw.close();up.closeAllConnections();up.close();});

/* 混合模式:本地 operator 优先,其余转发,未知 400 */
test('本地模型走 operator,不转发',async()=>{const calls:any[]=[];const real=globalThis.fetch;
 (globalThis as any).fetch=async(url:any,init:any)=>{const u=String(url);
  if(u.startsWith('http://svc-local')){calls.push({u,body:JSON.parse(init.body)});const s=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({type:'done',text:'LOCAL',gen:1})+'\n\n'));c.close()}});return{ok:true,status:200,body:s}}
  return real(url,init)};
 const {resetRoutes}=await import('../src/operators.ts');
 resetRoutes({rpc:[{models:['freepi'],url:'http://svc-local',callback:'http://127.0.0.1:1/tool-call'}]});
 seen=[];const j:any=await (await post('freepi',[{role:'user',content:'hi'}])).json();
 assert.equal(j.choices[0].message.content,'LOCAL','应走本地 operator');assert.equal(seen.length,0,'不该转发给上游');
 assert.equal(calls.length,1);
 (globalThis as any).fetch=real});
