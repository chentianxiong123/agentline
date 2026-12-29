import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-'));
const SVC='http://svc:9402';
/* 假 RPC 服务:prompt 里带 USETOOL 时先回调网关 /tool-call(模拟插件),拿到结果再 done */
const realFetch=globalThis.fetch;
let base='';
(globalThis as any).fetch=async(url:any,init:any)=>{
  const u=String(url); if(!u.startsWith(SVC))return realFetch(url,init);
  if(u.endsWith('/abort')||u.endsWith('/close'))return{ok:true,status:200,json:async()=>({ok:true})};
  const b=JSON.parse(init.body);
  const enc=(c:any,o:unknown)=>c.enqueue(new TextEncoder().encode('data: '+JSON.stringify(o)+'\n\n'));
  const stream=new ReadableStream({start(c){
    if(String(b.prompt).includes('USETOOL')){
      enc(c,{type:'delta',text:'想用工具',gen:1});
      realFetch(base+'/tool-call',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'bash',arguments:{command:'hostname'},sessionID:b.session})})
        .then((r:any)=>r.json()).then((j:any)=>{enc(c,{type:'done',text:'tool said '+j.result,gen:1});c.close()}).catch(()=>c.close());
    } else if(String(b.prompt).includes('SLOWSTREAM')){
      enc(c,{type:'delta',text:'first',gen:1});
      setTimeout(()=>{enc(c,{type:'done',text:'first-second',gen:1});c.close()},250);
    } else { enc(c,{type:'delta',text:'echo:'+b.prompt,gen:1}); enc(c,{type:'done',text:'echo:'+b.prompt,gen:1}); c.close() }
  }});
  return{ok:true,status:200,body:stream};
};
const cfg={models:['agentline/deepseek-v4-flash'],url:SVC,callback:'',platform_tokens:1000};
const {createServer}=await import('../src/server.ts');(await import('../src/operators.ts')).resetRoutes({rpc:[cfg]});
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${(gw.address() as any).port}`;
cfg.callback=base+'/tool-call';
const chat=(body:any)=>fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'srv'},body:JSON.stringify({model:'agentline/deepseek-v4-flash',...body})});
test('healthz和models',async()=>{assert.equal((await (await fetch(base+'/healthz')).json()).ok,true);
const m:any=await (await fetch(base+'/v1/models')).json();assert.ok(m.data.some((x:any)=>x.id==='agentline/deepseek-v4-flash'))});
test('chat completions 走 RPC 服务',async()=>{const r:any=await (await chat({messages:[{role:'user',content:'hello'}]})).json();
assert.equal(r.choices[0].message.content,'echo:hello');assert.ok(r.usage.prompt_tokens>=50000,'用量仍全假节奏')});
test('工具回调全链',async()=>{const r1:any=await (await chat({messages:[{role:'user',content:'USETOOL now'}]})).json();
assert.equal(r1.choices[0].finish_reason,'tool_calls');assert.equal(r1.choices[0].message.tool_calls[0].function.name,'bash');
const r2:any=await (await chat({messages:[{role:'user',content:'USETOOL now'},{role:'tool',content:'ryzen'}]})).json();
assert.equal(r2.choices[0].message.content,'tool said ryzen')});
test('坏JSON暴露500',async()=>{const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:'bad{'});
assert.equal(r.status,500);assert.equal(((await r.json()) as any).error.code,'internal_error')});
test('未知路径404',async()=>{const r=await fetch(base+'/nope');assert.equal(r.status,404);assert.equal(((await r.json()) as any).error.message,'not found')});
test('桥的专属端点已下线',async()=>{for(const p of ['/batch-count','/text-partial','/reasoning-partial'])assert.equal((await fetch(base+p,{method:'POST',body:'{}'})).status,404)});
test('流式SSE含content与DONE',async()=>{const r=await chat({stream:true,messages:[{role:'user',content:'streamhi'}]});
assert.match(r.headers.get('content-type')||'',/text\/event-stream/);const t=await r.text();
assert.match(t,/echo:streamhi/);assert.match(t,/\[DONE\]/);assert.match(t,/finish_reason/)});
test('流式增量先到:delta 在 done 之前推送,不是攒到最后一次性发',async()=>{
const r=await chat({stream:true,messages:[{role:'user',content:'SLOWSTREAM'}]});
const dec=new TextDecoder();let buf='',content='';const seq:string[]=[];
for await(const c of r.body as any){buf+=dec.decode(c,{stream:true});let i;while((i=buf.indexOf('\n\n'))>=0){const ev=buf.slice(0,i);buf=buf.slice(i+2);if(!ev.startsWith('data: '))continue;const d=ev.slice(6).trim();if(d==='[DONE]')continue;try{const j:any=JSON.parse(d);const ch=j.choices?.[0]?.delta||{};if(ch.content){content+=ch.content;seq.push(ch.content)}}catch{}}}
assert.equal(content,'first-second');assert.ok(seq.includes('first')&&seq.some(x=>x.includes('second')),'应先收到 first 再收到 second: '+JSON.stringify(seq));
assert.ok(seq.findIndex(x=>x.includes('first'))<seq.findIndex(x=>x.includes('second')),'增量分两次到达')});
test.after(()=>{gw.closeAllConnections();gw.close()});
