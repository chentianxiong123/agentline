import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
/* 网关等待 agent 超时:流式要回 error 块(不能静默 stop 成空回复) */
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-to-'));
process.env.AGENTLINE_TIMEOUT='0.05';
const SVC='http://svc-hang:8330';
const realFetch=globalThis.fetch;
(globalThis as any).fetch=async(url:any,init:any)=>{
  const u=String(url); if(!u.startsWith(SVC))return realFetch(url,init);
  if(u.endsWith('/abort')||u.endsWith('/close'))return{ok:true,status:200,json:async()=>({ok:true})};
  const stream=new ReadableStream({start(){}});   // 永不 done,模拟卡住
  return{ok:true,status:200,body:stream};
};
const cfg={models:['freepi'],url:SVC,callback:'',platform_tokens:1000};
const {createServer}=await import('../src/server.ts');(await import('../src/operators.ts')).resetRoutes({rpc:[cfg]});
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+(gw.address() as any).port;cfg.callback=base+'/tool-call';
test('流式超时回 error(timeout),不静默空回复',async()=>{const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'t1'},body:JSON.stringify({model:'freepi',stream:true,messages:[{role:'user',content:'x'}]})});
const t=await r.text();assert.match(t,/"code":"timeout"/);assert.match(t,/agent timeout/);assert.match(t,/\[DONE\]/)});
test('非流式超时回 504',async()=>{const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'t2'},body:JSON.stringify({model:'freepi',messages:[{role:'user',content:'x'}]})});
assert.equal(r.status,504);assert.equal(((await r.json()) as any).error.message,'agent timeout: request queued, agent not awake')});
test.after(()=>{gw.closeAllConnections();gw.close()});
