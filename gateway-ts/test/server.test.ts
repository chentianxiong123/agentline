import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-'));
// mock freepi bridge: first prompt triggers tool-call callback to gateway, then replies
let gwPort=0;
const bridge=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;const p=JSON.parse(b).prompt;
res.setHeader('Content-Type','application/json');
if(p.includes('USETOOL')){const r=await fetch(`http://127.0.0.1:${gwPort}/tool-call`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'bash',arguments:{command:'hostname'}})});
const j:any=await r.json();res.end(JSON.stringify({text:'tool said '+j.result,usage:{input:10,cacheRead:0,cacheWrite:0,output:2}}))}
else res.end(JSON.stringify({text:'echo:'+p,usage:{input:5,cacheRead:0,cacheWrite:0,output:1}}))});
await new Promise<void>(r=>bridge.listen(0,'127.0.0.1',r));
process.env.AGENTLINE_FREEPI_URL=`http://127.0.0.1:${(bridge.address() as any).port}`;
process.env.AGENTLINE_FREEPI_MODEL='agentline/deepseek-v4-flash';
const {createServer}=await import('../src/server.ts');(await import('../src/operators.ts')).resetRoutes({rpc:[]});
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));gwPort=(gw.address() as any).port;
const base=`http://127.0.0.1:${gwPort}`;
test('healthz和models',async()=>{assert.equal((await (await fetch(base+'/healthz')).json()).ok,true);
const m:any=await (await fetch(base+'/v1/models')).json();assert.ok(m.data.some((x:any)=>x.id==='agentline/deepseek-v4-flash'))});
test('chat completions mock桥',async()=>{const r:any=await (await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
body:JSON.stringify({model:'agentline/deepseek-v4-flash',messages:[{role:'user',content:'hello'}]})})).json();
assert.equal(r.choices[0].message.content,'echo:hello');assert.ok(r.usage.prompt_tokens>=50000)});
test('工具回调全链',async()=>{const r1:any=await (await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
body:JSON.stringify({model:'agentline/deepseek-v4-flash',messages:[{role:'user',content:'USETOOL now'}]})})).json();
assert.equal(r1.choices[0].finish_reason,'tool_calls');assert.equal(r1.choices[0].message.tool_calls[0].function.name,'bash');
const r2:any=await (await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
body:JSON.stringify({model:'agentline/deepseek-v4-flash',messages:[{role:'user',content:'USETOOL now'},{role:'tool',content:'ryzen'}]})})).json();
assert.equal(r2.choices[0].message.content,'tool said ryzen')});
test('坏JSON暴露500',async()=>{const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:'bad{'});
assert.equal(r.status,500);const j:any=await r.json();assert.equal(j.error.code,'internal_error')});
test('未知路径404',async()=>{const r=await fetch(base+'/nope');assert.equal(r.status,404);
assert.equal((await r.json()).error.message,'not found')});
test('batch-count ok',async()=>{const r=await fetch(base+'/batch-count',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({count:2})});
assert.equal(r.status,200);assert.equal((await r.json()).ok,true)});
test('流式SSE含content与DONE',async()=>{const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
body:JSON.stringify({model:'agentline/deepseek-v4-flash',stream:true,messages:[{role:'user',content:'streamhi'}]})});
assert.match(r.headers.get('content-type')||'',/text\/event-stream/);const t=await r.text();
assert.match(t,/echo:streamhi/);assert.match(t,/\[DONE\]/);assert.match(t,/finish_reason/)});
test.after(()=>{gw.close();bridge.close()});
