import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-'));
process.env.AGENTLINE_CALLBACK_URL='http://127.0.0.1:8329';process.env.AGENTLINE_DEVECO_TOKEN='test-token';
const {DevecoOperator}=await import('../src/operators.ts');
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function mockDeveco(opts:{failSession?:boolean,failMsg?:boolean}={}){
const calls:{url:string,headers:any,body:any}[]=[];
const s=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;
const body=b?JSON.parse(b):{};calls.push({url:req.url!,headers:req.headers,body});
res.setHeader('Content-Type','application/json');
if(req.url==='/session'){if(opts.failSession){res.statusCode=500;res.end('boom');return}res.end(JSON.stringify({id:'ses_1'}));return}
if(opts.failMsg){res.statusCode=502;res.end('bad');return}
res.end(JSON.stringify({parts:[{type:'reasoning',text:'th'},{type:'text',text:'hi'}],info:{tokens:{input:10,output:3,cache:{read:5,write:2}}}}))});
await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));const port=(s.address() as any).port;
return{url:`http://127.0.0.1:${port}`,calls,close:()=>{s.closeAllConnections();s.close()}}}
test('deveco建会话带回调头+agent+system state首轮',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
const rid=op.submit({messages:[{role:'system',content:'cwd=/x'},{role:'user',content:'q'}]},'sid1');await sleep(80);
assert.equal(m.calls[0].url,'/session');assert.equal(m.calls[0].headers['x-agentline-callback'],'http://127.0.0.1:8329');
assert.equal(m.calls[0].headers['x-agentline-session'],'sid1');assert.ok(m.calls[0].headers.authorization.startsWith('Bearer '));
assert.equal(m.calls[1].url,'/session/ses_1/message');assert.equal(m.calls[1].body.agent,'agentline');
assert.match(m.calls[1].body.parts[0].text,/pi client system state/);assert.match(m.calls[1].body.parts[0].text,/cwd=\/x/);
const r=op.poll(rid) as any;assert.equal(r.content,'hi');assert.equal(r.reasoning_content,'th');
assert.deepEqual(r.usage,{prompt_tokens:17,completion_tokens:3,total_tokens:20,prompt_tokens_details:{cached_tokens:5}});m.close()});
test('deveco system state只发一次+会话复用',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
op.submit({messages:[{role:'system',content:'s'},{role:'user',content:'a'}]},'sid2');await sleep(80);
op.submit({messages:[{role:'system',content:'s'},{role:'user',content:'a'},{role:'assistant',content:'hi'},{role:'user',content:'b'}]},'sid2');await sleep(80);
assert.equal(m.calls.filter(c=>c.url==='/session').length,1);
const msgs=m.calls.filter(c=>c.url.includes('/message'));assert.equal(msgs.length,2);
assert.doesNotMatch(msgs[1].body.parts[0].text,/system state/);assert.equal(msgs[1].body.parts[0].text,'b');m.close()});
test('deveco建会话失败暴露error',async()=>{const m=await mockDeveco({failSession:true});const op=new DevecoOperator(m.url);
const rid=op.submit({messages:[{role:'user',content:'q'}]},'sid3');await sleep(80);
const r=op.poll(rid);assert.equal(r?.error?.code,'deveco_error');assert.match(r?.error?.message||'',/deveco_session_500/);m.close()});
test('deveco消息失败暴露error',async()=>{const m=await mockDeveco({failMsg:true});const op=new DevecoOperator(m.url);
const rid=op.submit({messages:[{role:'user',content:'q'}]},'sid4');await sleep(80);
const r=op.poll(rid);assert.equal(r?.error?.code,'deveco_error');assert.match(r?.error?.message||'',/deveco_msg_502/);m.close()});
test('deveco工具批次+结果按call_id释放',async()=>{const op=new DevecoOperator('http://127.0.0.1:1');op.setExpected(2);
const p1=op.toolCall('bash',{command:'a'});const p2=op.toolCall('read',{path:'/x'});
const batch=op.poll('x') as any;assert.equal(batch.tool_calls.length,2);
const ids=batch.tool_calls.map((t:any)=>t.id);
op.submit({messages:[{role:'tool',tool_call_id:ids[1],content:'r2'},{role:'tool',tool_call_id:ids[0],content:'r1'}]} as any);
assert.equal(await p1,'r1');assert.equal(await p2,'r2')});
test('deveco不同session隔离system state',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
op.submit({messages:[{role:'system',content:'s1'},{role:'user',content:'a'}]},'sa');await sleep(80);
op.submit({messages:[{role:'system',content:'s2'},{role:'user',content:'b'}]},'sb');await sleep(80);
const msgs=m.calls.filter(c=>c.url.includes('/message'));
assert.match(msgs[0].body.parts[0].text,/s1/);assert.match(msgs[1].body.parts[0].text,/s2/);m.close()});
