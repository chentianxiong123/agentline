import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-'));
const {DevecoOperator,BridgeOperator,resetRoutes}=await import('../src/operators.ts');resetRoutes({bridge:[]});
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function mockDeveco(){let n=0;const s=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;
res.setHeader('Content-Type','application/json');
if(req.url==='/session'){res.end(JSON.stringify({id:'ses_'+(++n)}));return}
await sleep(200);res.end(JSON.stringify({parts:[{type:'text',text:'done'}],info:{tokens:{input:1,output:1}}}))});
await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));
return{url:`http://127.0.0.1:${(s.address() as any).port}`,close:()=>{s.closeAllConnections();s.close()}}}
test('严酷:双session工具批次不串',async()=>{const m=await mockDeveco();const op:any=new DevecoOperator(m.url);
const r1=op.submit({messages:[{role:'user',content:'a'}]},'sa');await sleep(30);
const r2=op.submit({messages:[{role:'user',content:'b'}]},'sb');await sleep(30);
const p1=op.toolCall('bash',{command:'A'},'ses_1');const p2=op.toolCall('bash',{command:'B'},'ses_2');
await sleep(600);
const b1=op.poll(r1) as any,b2=op.poll(r2) as any;
assert.equal(b1.tool_calls.length,1);assert.match(b1.tool_calls[0].function.arguments,/A/);
assert.equal(b2.tool_calls.length,1);assert.match(b2.tool_calls[0].function.arguments,/B/);
op.submit({messages:[{role:'tool',tool_call_id:b1.tool_calls[0].id,content:'ra'}]});
op.submit({messages:[{role:'tool',tool_call_id:b2.tool_calls[0].id,content:'rb'}]});
assert.equal(await p1,'ra');assert.equal(await p2,'rb');m.close()});
test('严酷:工具结果乱序不串',async()=>{
const srv=http.createServer((req,res)=>{res.end(JSON.stringify({text:'ok',session:'F',new:false}))});
await new Promise<void>(r=>srv.listen(0,'127.0.0.1',r));
const op:any=new BridgeOperator('http://127.0.0.1:'+(srv.address() as any).port);op.setExpected(3);
const ps=[op.toolCall('bash',{command:'1'}),op.toolCall('bash',{command:'2'}),op.toolCall('bash',{command:'3'})];
const batch=op.poll('x') as any;const ids=batch.tool_calls.map((t:any)=>t.id);
op.submit({messages:ids.slice().reverse().map((id:string,i:number)=>({role:'tool',tool_call_id:id,content:'r'+(3-i)}))} as any);
assert.deepEqual(await Promise.all(ps),['r1','r2','r3']);
srv.closeAllConnections();srv.close()});
test('严酷:工具结果后面跟着用户 steer 消息,挂起的工具回调仍被释放',async()=>{
const srv=http.createServer((req,res)=>{res.end(JSON.stringify({text:'ok',session:'F',new:false}))});
await new Promise<void>(r=>srv.listen(0,'127.0.0.1',r));
const op:any=new BridgeOperator('http://127.0.0.1:'+(srv.address() as any).port);
const p=op.toolCall('bash',{command:'ls'});
const batch=op.poll('x') as any;const id=batch.tool_calls[0].id;
/* pi 会把用户中途输入的 steer 消息追加在工具结果之后(同一条请求) */
op.submit({messages:[{role:'user',content:'q1'},{role:'assistant',content:'',tool_calls:[{id,type:'function',function:{name:'bash',arguments:'{}'}}]},{role:'tool',tool_call_id:id,content:'OUT'},{role:'user',content:'steer'}]} as any,'s1');
assert.equal(await p,'OUT');
srv.closeAllConnections();srv.close()});
test('严酷:孤儿工具结果(没有 pending 可交)不挂死,把工具结果当续聊 prompt 发给 TUI',async()=>{
let got:any=null;
const srv=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;got=JSON.parse(b);res.end(JSON.stringify({text:'ok',session:'F',new:false}))});
await new Promise<void>(r=>srv.listen(0,'127.0.0.1',r));
const op:any=new BridgeOperator('http://127.0.0.1:'+(srv.address() as any).port);
const rid=op.submit({messages:[{role:'user',content:'q'},{role:'assistant',content:'',tool_calls:[{id:'call_x',type:'function',function:{name:'bash',arguments:'{}'}}]},{role:'tool',tool_call_id:'call_x',content:'OUTPUT'}]} as any,'s1');
await sleep(150);
assert.match(String(got?.prompt||''),/OUTPUT/,'孤儿工具结果应作为续聊 prompt 发给 TUI');
assert.equal(op.poll(rid)?.content,'ok');
srv.closeAllConnections();srv.close()});
test('严酷:空消息不崩',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
const rid=op.submit({messages:[]},'empty');await sleep(300);assert.equal(op.poll(rid)?.content,'done');m.close()});
test('严酷:超长prompt透传',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
const rid=op.submit({messages:[{role:'user',content:'x'.repeat(200000)}]},'big');await sleep(300);
assert.equal(op.poll(rid)?.content,'done');m.close()});
