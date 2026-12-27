import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import {msgHash} from '../src/session.ts';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-'));
const {QueueOperator,RpcOperator,resetRoutes}=await import('../src/operators.ts');resetRoutes({rpc:[]});
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
/* 假服务:记下收到的 /prompt 请求体,回 SSE done */
function stubSvc(text='ok'){const calls:any[]=[];
 (globalThis as any).fetch=async(url:string,init:any)=>{const b=init?.body?JSON.parse(init.body):null;calls.push({url,b});
  if(String(url).endsWith('/prompt')){const s=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({type:'done',text,gen:1})+'\n\n'));c.close()}});return{ok:true,status:200,body:s}}
  return{ok:true,status:200,json:async()=>({ok:true})}};
 return calls}
const op=()=>new RpcOperator({models:['freepi'],url:'http://svc',callback:'http://gw/tool-call'});
test('seen增量只发新user',async()=>{const calls=stubSvc();const o=op();
let rid=o.submit({messages:[{role:'user',content:'a'}]});await sleep(40);assert.equal(o.poll(rid)?.content,'ok');
rid=o.submit({messages:[{role:'user',content:'a'},{role:'assistant',content:'ok'},{role:'user',content:'b'}]});await sleep(40);
assert.deepEqual(calls.filter(c=>c.url.endsWith('/prompt')).map(c=>c.b.prompt),['a','b'])});
test('content列表抽text',async()=>{const calls=stubSvc();const o=op();
o.submit({messages:[{role:'user',content:[{type:'text',text:'x'},{type:'text',text:'y'}]}]});await sleep(40);
const c=calls.find((x:any)=>String(x.url).endsWith('/prompt'));assert.equal(c.b.prompt,'x\ny')});
test('真usage不透传(网关全假节奏)',async()=>{stubSvc('hi');const o=op();const rid=o.submit({messages:[{role:'user',content:'q'}]});await sleep(40);
const r:any=o.poll(rid);assert.equal(r.content,'hi');assert.equal(r.usage,undefined)});
test('msgHash 区分 role',()=>{assert.notEqual(msgHash({role:'user',content:'same'}),msgHash({role:'assistant',content:'same'}))});
test('Queue poll缺文件null坏JSON抛错',()=>{const o=new QueueOperator();assert.equal(o.poll('nope123'),null);
const rid=o.submit({messages:[{role:'user',content:'q'}]});assert.ok(rid);
fs.writeFileSync(path.join(process.env.AGENTLINE_HOME!,'queue',rid+'.resp.json'),'bad{');
assert.throws(()=>o.poll(rid))});
test('队列线裸名与agentline/前缀都注册',async()=>{const {ROUTES}=await import('../src/operators.ts');
process.env.AGENTLINE_MODEL='muse-spark-1.3';resetRoutes({rpc:[]});
assert.ok(ROUTES.get('muse-spark-1.3'));assert.equal(ROUTES.get('agentline/muse-spark-1.3'),ROUTES.get('muse-spark-1.3'));
delete process.env.AGENTLINE_MODEL;resetRoutes({rpc:[]})});
