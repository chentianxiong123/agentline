import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
/* 网关不再兜底超时:下游卡住就一直挂着,直到客户端自己中止(错误不能被 600s 超时藏起来) */
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-nt-'));
const SVC='http://svc-hang:9402';
const realFetch=globalThis.fetch;
const calls:string[]=[];
(globalThis as any).fetch=async(url:any,init:any)=>{
  const u=String(url); if(!u.startsWith(SVC))return realFetch(url,init);
  calls.push(u);
  if(u.endsWith('/abort')||u.endsWith('/close'))return{ok:true,status:200,json:async()=>({ok:true})};
  if(u.endsWith('/session'))return{ok:true,status:200,json:async()=>({sessions:[],resumable:[]})};
  const stream=new ReadableStream({start(){}});   // 永不 done,模拟卡住
  return{ok:true,status:200,body:stream};
};
const cfg={models:['freepi'],url:SVC,callback:'',platform_tokens:1000};
const {createServer}=await import('../src/server.ts');(await import('../src/operators.ts')).resetRoutes({rpc:[cfg]});
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+(gw.address() as any).port;cfg.callback=base+'/tool-call';
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
test('下游卡住不超时,请求一直挂着;客户端中止才结束并 abort 下游',async()=>{
  const ac=new AbortController();
  const res=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'t1'},body:JSON.stringify({model:'freepi',stream:true,messages:[{role:'user',content:'x'}]}),signal:ac.signal});
  const reader=(res.body as any).getReader();let text='';
  const pump=(async()=>{try{for(;;){const{value,done}=await reader.read();if(done)break;text+=new TextDecoder().decode(value)}}catch{}})();
  await sleep(300);
  assert.ok(!/timeout/.test(text),'下游卡住时不应回超时错误(实际: '+text.slice(0,200)+')');
  ac.abort();await pump;await sleep(150);
  assert.ok(calls.some(u=>u.endsWith('/abort')),'客户端中止后应通知下游 abort');
});
test.after(()=>{gw.closeAllConnections();gw.close()});
