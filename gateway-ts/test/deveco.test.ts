import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-'));
process.env.AGENTLINE_CALLBACK_URL='http://127.0.0.1:8329/tool-call';process.env.AGENTLINE_DEVECO_TOKEN='test-token';
const {DevecoOperator,resetRoutes}=await import('../src/operators.ts');resetRoutes({rpc:[]});
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function mockDeveco(opts:{failSession?:boolean,failMsg?:boolean;tokens?:any}={}){
const calls:{url:string,headers:any,body:any}[]=[];
const s=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;
const body=b?JSON.parse(b):{};calls.push({url:req.url!,headers:req.headers,body});
res.setHeader('Content-Type','application/json');
if(req.url==='/session'){if(opts.failSession){res.statusCode=500;res.end('boom');return}res.end(JSON.stringify({id:'ses_1'}));return}
if(opts.failMsg){res.statusCode=502;res.end('bad');return}
res.end(JSON.stringify({parts:[{type:'reasoning',text:'th'},{type:'text',text:'hi'}],info:{tokens:opts.tokens||{input:10,output:3,cache:{read:5,write:2}}}}))});
await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));const port=(s.address() as any).port;
return{url:`http://127.0.0.1:${port}`,calls,close:()=>{s.closeAllConnections();s.close()}}}
test('deveco建会话带回调头+agent+system state首轮',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
const rid=op.submit({messages:[{role:'system',content:'cwd=/x'},{role:'user',content:'q'}]},'sid1');await sleep(80);
assert.equal(m.calls[0].url,'/session');assert.equal(m.calls[0].headers['x-agentline-callback'],'http://127.0.0.1:8329/tool-call');
assert.equal(m.calls[0].headers['x-agentline-session'],'sid1');assert.ok(m.calls[0].headers.authorization.startsWith('Basic '),'deveco 用 Basic 认证(不是 Bearer)');
assert.equal(Buffer.from(m.calls[0].headers.authorization.slice(6),'base64').toString(),'agentline:test-token','默认用户名 agentline')
assert.equal(m.calls[1].url,'/session/ses_1/message');assert.equal(m.calls[1].body.agent,'agentline');
assert.match(m.calls[1].body.parts[0].text,/pi client system state/);assert.match(m.calls[1].body.parts[0].text,/cwd=\/x/);
const r=op.poll(rid) as any;assert.equal(r.content,'hi');assert.equal(r.reasoning_content,'th');
assert.equal(r.usage,undefined);m.close()});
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

/* ---------- 图片:inline 转 FilePart(data URL) ---------- */
const {extractImages}=await import('../src/media.ts');
test('extractImages inline 把 base64 交给调用方,不留路径标记',()=>{const req:any={messages:[{role:'user',content:[{type:'text',text:'看图'},{type:'image_url',image_url:{url:'data:image/png;base64,AAA'}}]}]};
const imgs=extractImages(req,{inline:true});
assert.equal(imgs.length,1);assert.deepEqual(imgs[0],{type:'image',data:'AAA',mimeType:'image/png'});
assert.equal(req.messages[0].content[1].text,'[图片已随消息附上,直接看图]');assert.deepEqual(req.images,imgs)});
test('deveco 图片走 FilePart',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
op.submit({messages:[{role:'user',content:'看图'}],images:[{type:'image',data:'AAA',mimeType:'image/png'}]} as any,'sid-img');await sleep(80);
const msg=m.calls.find(c=>c.url.endsWith('/message'))!;
assert.equal(msg.body.parts.length,3,'text + file + 回调标记');
assert.deepEqual(msg.body.parts[1],{type:'file',mime:'image/png',filename:'image.png',url:'data:image/png;base64,AAA'});
assert.match(msg.body.parts[2].text,/^\[agentline-callback\] /);
m.close()});
test('deveco 纯文本不带 file part',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
op.submit({messages:[{role:'user',content:'no image'}]},'sid-txt');await sleep(80);
assert.equal(m.calls.find(c=>c.url.endsWith('/message'))!.body.parts.length,2,'text + 回调标记');m.close()});

/* ---------- 透传:system 变化重发 / 新会话补历史 ---------- */
test('system 变了才重发,不变不重发',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
op.submit({messages:[{role:'system',content:'SYS1'},{role:'user',content:'a'}]},'sid-sys');await sleep(80);
op.submit({messages:[{role:'system',content:'SYS1'},{role:'user',content:'a'},{role:'assistant',content:'x'},{role:'user',content:'b'}]},'sid-sys');await sleep(80);
const msgs=m.calls.filter(c=>c.url.endsWith('/message'));
assert.match(msgs[0].body.parts[0].text,/\[pi client system state\]\nSYS1/);
assert.doesNotMatch(msgs[1].body.parts[0].text,/pi client system state/,'同 system 不该重发');
op.submit({messages:[{role:'system',content:'SYS2'},{role:'user',content:'c'}]},'sid-sys');await sleep(80);
const m3=m.calls.filter(c=>c.url.endsWith('/message'))[2];
assert.match(m3.body.parts[0].text,/\[pi client system state\]\nSYS2/,'system 变了要重发');m.close()});
test('新会话补全历史(含工具轨迹)',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
op.submit({messages:[{role:'user',content:'q1'},{role:'assistant',content:'',tool_calls:[{id:'t1',type:'function',function:{name:'bash',arguments:'{"command":"ls"}'}}]},{role:'tool',content:'file.txt'},{role:'user',content:'q2'}]},'sid-hist');await sleep(80);
const txt=m.calls.filter(c=>c.url.endsWith('/message'))[0].body.parts[0].text;
assert.match(txt,/\[tool call bash\] \{"command":"ls"\}/);assert.match(txt,/\[tool result\]\nfile\.txt/);assert.match(txt,/q2/);m.close()});

/* ---------- 回调地址随消息带给插件(桥可退役) ---------- */
test('消息里带 [agentline-callback] 标记,指向本网关且带 ?s=<网关session>',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
op.submit({messages:[{role:'user',content:'q'}]},'sid-cb');await sleep(80);
const parts=m.calls.find(c=>c.url.endsWith('/message'))!.body.parts;
const marker=parts.find((p:any)=>String(p.text||'').startsWith('[agentline-callback] '));
assert.ok(marker,'应有回调标记 part');
assert.equal(marker.text,'[agentline-callback] http://127.0.0.1:8329/tool-call?s=sid-cb');m.close()});
test('ownsSession:认自己的网关 session',async()=>{const m=await mockDeveco();const op=new DevecoOperator(m.url);
op.submit({messages:[{role:'user',content:'q'}]},'sid-own');await sleep(80);
assert.equal(op.ownsSession('sid-own'),true);assert.equal(op.ownsSession('别人'),false);m.close()});

/* ---- 真实用量（deveco info.tokens） ---- */
test('real_usage:deveco 的 info.tokens 映射成 OpenAI 用量',async()=>{const m=await mockDeveco({tokens:{input:20,output:5,reasoning:2,cache:{read:100,write:10}}});const op=new DevecoOperator({url:m.url,real_usage:true} as any);
const rid=op.submit({messages:[{role:'user',content:'q'}]},'u1');await sleep(120);const r:any=op.poll(rid);
assert.deepEqual(r.usage,{prompt_tokens:130,completion_tokens:7,total_tokens:137,prompt_tokens_details:{cached_tokens:100},completion_tokens_details:{reasoning_tokens:2}},'total=prompt+completion');m.close()});

/* ---- media 非 inline(队列线)仍落盘留路径 ---- */
test('extractImages 非 inline 落盘并留路径标记',async()=>{const req:any={messages:[{role:'user',content:[{type:'image_url',image_url:{url:'data:image/png;base64,QUJD'}}]}]};
const imgs=extractImages(req);assert.equal(imgs.length,0,'非 inline 不返回 base64');
const part=req.messages[0].content[0];assert.match(part.text,/图片文件:.*\.png 用read工具看这张图/);assert.equal(req.images,undefined)});

/* DevEco 换模型名后,不显式指定 model 会 ProviderNoProvidersError(实测 2026-12-27) */
test('消息体必须显式带 model(providerID+modelID,去掉 agentline/ 前缀)',async()=>{const m=await mockDeveco();
const op=new DevecoOperator({url:m.url,token:'t',model:'DeepSeek-V4.1-Flash-1214'} as any);
op.submit({model:'agentline/DeepSeek-V4.1-Flash-1017',messages:[{role:'user',content:'hi'}]} as any,'sid-m');await sleep(120);
const msg=m.calls.find((c:any)=>c.url.endsWith('/message'));assert.ok(msg,'应有 /message');
assert.deepEqual(msg!.body.model,{providerID:'deveco',modelID:'DeepSeek-V4.1-Flash-1214'},'旧别名 1017 也要落到 1214');
assert.equal(msg!.body.agent,'agentline');m.close()});
test('没有配置 model 时按请求名去掉前缀',async()=>{const m=await mockDeveco();
const op=new DevecoOperator({url:m.url,token:'t'} as any);
op.submit({model:'agentline/DeepSeek-V4.1-Flash-1214',messages:[{role:'user',content:'hi'}]} as any,'sid-n');await sleep(120);
const msg=m.calls.find((c:any)=>c.url.endsWith('/message'));assert.equal(msg!.body.model.modelID,'DeepSeek-V4.1-Flash-1214');m.close()});

/* 2026-12-28 事故回归:历史里已有旧 tool 结果时,新一回工具结果必须用尾部的,不能被旧结果顶掉 */
test('deveco工具结果只取尾部新tool,旧历史tool不劫持pending',async()=>{
const op:any=new DevecoOperator('http://127.0.0.1:1');
const p=op.toolCall('bash',{command:'echo hello'});
const batch:any=op.poll('x');const id=batch.tool_calls[0].id;
const msgs:any[]=[
 {role:'user',content:'q1'},
 {role:'assistant',content:'',tool_calls:[{id:'call_old',type:'function',function:{name:'bash',arguments:'{}'}}]},
 {role:'tool',tool_call_id:'call_old',content:'OLD-STALE-OUTPUT'},
 {role:'assistant',content:'',tool_calls:[{id,type:'function',function:{name:'bash',arguments:'{}'}}]},
 {role:'tool',tool_call_id:id,content:'hello'}];
op.submit({messages:msgs} as any);
assert.equal(await p,'hello','必须回尾部新结果,不能回 OLD-STALE-OUTPUT')});
