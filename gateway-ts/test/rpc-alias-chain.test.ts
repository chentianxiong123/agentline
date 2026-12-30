import test from 'node:test'; import assert from 'node:assert'; import http from 'node:http';
/* 回归:多轮工具回程后 alias 链 r1→r2→r3,答案必须能被最新 rid 的 poll 拿到。
   旧实现 finalRid 只跳一跳,run() 把 done 存到 r2,客户端 poll(r3) 永远 null → 600s 超时。 */
process.env.AGENTLINE_HOME=process.env.AGENTLINE_HOME||'/tmp/alhome';
const {RpcOperator}=await import('../src/rpc-operator.ts');
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
test('多轮工具后最终答案能被最新 rid poll 到',async()=>{
  let curRes:any=null;
  const srv=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;
    if(String(req.url).endsWith('/prompt')){res.writeHead(200,{'Content-Type':'text/event-stream'});curRes=res}
    else {res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({sessions:[],resumable:[]}))}
  }).listen(0);
  const gw=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;
    const u=new URL(req.url!,'http://x');const sid=u.searchParams.get('s')||'';const j=JSON.parse(b||'{}');
    try{const r=await op.toolCall(j.name,j.arguments||{},sid);res.writeHead(200);res.end(JSON.stringify({result:r}))}
    catch(e){res.writeHead(502);res.end(JSON.stringify({error:String((e as Error).message||e)}))}
  }).listen(0);
  const port=(srv.address() as any).port, gwport=(gw.address() as any).port;
  const op=new RpcOperator({models:['freepi/x'],url:`http://127.0.0.1:${port}`,callback:`http://127.0.0.1:${gwport}/tool-call`,platform_tokens:1000,real_usage:true});
  const req=(msgs:any[])=>({model:'freepi/x',messages:msgs,stream:true}) as any;
  const sid='S1', sys={role:'system',content:'sys'}, u={role:'user',content:'hi'};
  const r1=op.submit(req([sys,u]),sid);
  await sleep(150);
  const t1=op.toolCall('bash',{command:'ls'},sid);  // 服务侧发起工具调用
  await sleep(100);
  const p1=op.poll(r1); assert.ok(p1?.tool_calls?.length,'r1 应拿到工具调用');
  const r2=op.submit(req([sys,u,{role:'assistant',content:'',tool_calls:p1!.tool_calls},{role:'tool',tool_call_id:(p1!.tool_calls as any)[0].id,content:'ok'}]),sid);
  await t1;
  await sleep(150);
  const t2=op.toolCall('bash',{command:'pwd'},sid);
  await sleep(100);
  const p2=op.poll(r2); assert.ok(p2?.tool_calls?.length,'r2 应拿到工具调用');
  const r3=op.submit(req([sys,u,{role:'assistant',content:'',tool_calls:p1!.tool_calls},{role:'tool',tool_call_id:(p1!.tool_calls as any)[0].id,content:'ok'},{role:'assistant',content:'',tool_calls:p2!.tool_calls},{role:'tool',tool_call_id:(p2!.tool_calls as any)[0].id,content:'ok'}]),sid);
  await t2;
  await sleep(150);
  curRes.write('data: '+JSON.stringify({type:'done',text:'最终答案',gen:1,finish:'stop'})+'\n\n');
  await sleep(250);
  const p3=op.poll(r3); assert.ok(p3,'最新 rid 必须能 poll 到最终答案(否则网关 600s 超时)');
  assert.equal(p3!.content,'最终答案');
  curRes.end(); srv.closeAllConnections?.(); gw.closeAllConnections?.(); srv.close(); gw.close();
});

test('孤儿工具结果(重试/重启后)不报错,按续聊处理',async()=>{
  let lastPrompt='';
  const srv=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;
    if(String(req.url).endsWith('/prompt')){lastPrompt=JSON.parse(b||'{}').prompt||'';res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: '+JSON.stringify({type:'done',text:'接着做',gen:1,finish:'stop'})+'\n\n');res.end()}
    else {res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({sessions:[],resumable:[]}))}
  }).listen(0);
  const port=(srv.address() as any).port;
  const op=new RpcOperator({models:['freepi/x'],url:`http://127.0.0.1:${port}`,callback:'',platform_tokens:1000,real_usage:true});
  const rid=op.submit({model:'freepi/x',messages:[{role:'user',content:'hi'},{role:'assistant',content:'',tool_calls:[{id:'c1',type:'function',function:{name:'bash',arguments:'{}'}}]},{role:'tool',tool_call_id:'c1',content:'ok'}],stream:true} as any,'S3');
  await sleep(200);
  const r=op.poll(rid);
  assert.ok(r&&!r.error,'孤儿工具结果不该直接报错');
  assert.equal(r!.content,'接着做');
  assert.match(lastPrompt,/\[tool result\]\nok/,'应把工具结果本身发给服务');
  srv.closeAllConnections?.();srv.close();
});
