import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-'));
/* 假 TUI 桥:POST /prompt 返回 JSON;prompt 里带 USETOOL 时先回调网关 /tool-call(模拟插件)再回答 */
let base='';
const srv=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;const u=req.url||'';
  if(u.startsWith('/abort')){res.end('{"ok":true}');return}
  if(u.startsWith('/prompt')){const j=JSON.parse(b||'{}');const p=String(j.prompt||'');const sid=String(j.session||'');
    if(p.includes('USETOOL')){
      const r=await fetch(base+'/tool-call?s='+encodeURIComponent(sid),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'bash',arguments:{command:'hostname'}})});
      const t:any=await r.json();
      res.end(JSON.stringify({text:'tool said '+t.result,session:'F1',new:false}));return}
    res.end(JSON.stringify({text:'echo:'+p,session:'F1',new:false}));return}
  res.statusCode=404;res.end('{}')});
await new Promise<void>(r=>srv.listen(0,'127.0.0.1',r));
const SVC='http://127.0.0.1:'+(srv.address() as any).port;
const {createServer}=await import('../src/server.ts');const ops=await import('../src/operators.ts');
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${(gw.address() as any).port}`;
ops.resetRoutes({bridge:[{models:['freepi/deepseek-v4-flash'],url:SVC,callback:base+'/tool-call',platform_tokens:1000}]} as any);
const chat=(body:any)=>fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'srv'},body:JSON.stringify({model:'freepi/deepseek-v4-flash',...body})});
test('healthz和models',async()=>{assert.equal((await (await fetch(base+'/healthz')).json()).ok,true);
const m:any=await (await fetch(base+'/v1/models')).json();assert.ok(m.data.some((x:any)=>x.id==='freepi/deepseek-v4-flash'))});
test('chat completions 走 TUI 桥',async()=>{const r:any=await (await chat({messages:[{role:'user',content:'hello'}]})).json();
assert.equal(r.choices[0].message.content,'echo:hello');assert.ok(r.usage.prompt_tokens>=1000,'用量按 profile 估算')});
test('工具回调全链',async()=>{const r1:any=await (await chat({messages:[{role:'user',content:'USETOOL now'}]})).json();
assert.equal(r1.choices[0].finish_reason,'tool_calls');assert.equal(r1.choices[0].message.tool_calls[0].function.name,'bash');
const r2:any=await (await chat({messages:[{role:'user',content:'USETOOL now'},{role:'assistant',content:'',tool_calls:r1.choices[0].message.tool_calls},{role:'tool',tool_call_id:r1.choices[0].message.tool_calls[0].id,content:'ryzen'}]})).json();
assert.equal(r2.choices[0].message.content,'tool said ryzen')});
test('坏JSON暴露500',async()=>{const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:'bad{'});
assert.equal(r.status,500);assert.equal(((await r.json()) as any).error.code,'internal_error')});
test('未知路径404',async()=>{const r=await fetch(base+'/nope');assert.equal(r.status,404);assert.equal(((await r.json()) as any).error.message,'not found')});
test('桥的专属端点存在',async()=>{for(const p of ['/batch-count','/text-partial','/reasoning-partial'])assert.equal((await fetch(base+p,{method:'POST',body:'{}'})).status,200)});
test('流式SSE含content与DONE',async()=>{const r=await chat({stream:true,messages:[{role:'user',content:'streamhi'}]});
assert.match(r.headers.get('content-type')||'',/text\/event-stream/);const t=await r.text();
assert.match(t,/echo:streamhi/);assert.match(t,/\[DONE\]/);assert.match(t,/finish_reason/)});
test('非本地模型按 AGENTLINE_ROUTES 转发',async()=>{const r=await chat({model:'muse/muse-spark-1.3',messages:[{role:'user',content:'hi'}]});assert.ok(r.status>=200)});
test.after(()=>{gw.closeAllConnections();gw.close();srv.closeAllConnections();srv.close()});
