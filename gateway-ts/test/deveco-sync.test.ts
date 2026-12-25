import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-'));
process.env.AGENTLINE_SES_FILE=path.join(process.env.AGENTLINE_HOME,'ses.json');
const {DevecoOperator,resetRoutes}=await import('../src/operators.ts');resetRoutes({rpc:[]});
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function mockDeveco(){
const calls:string[]=[];let sesN=0;
const s=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;
calls.push(req.method+' '+req.url);
if(req.url==='/event'){res.writeHead(200,{'Content-Type':'text/event-stream'});
res.write('data: '+JSON.stringify({type:'message.updated',properties:{sessionID:'ses_1',info:{id:'m_user',role:'user'}}})+'\n\n');
res.write('data: '+JSON.stringify({type:'message.part.updated',properties:{sessionID:'ses_1',part:{id:'pu',messageID:'m_user',type:'text',text:'USER-ECHO',sessionID:'ses_1'}}})+'\n\n');
res.write('data: '+JSON.stringify({type:'message.part.updated',properties:{sessionID:'ses_1',part:{id:'p1',type:'reasoning',text:'',sessionID:'ses_1'}}})+'\n\n');
res.write('data: '+JSON.stringify({type:'message.part.delta',properties:{sessionID:'ses_1',partID:'p1',field:'text',delta:'think-'}})+'\n\n');
res.write('data: '+JSON.stringify({type:'message.part.delta',properties:{sessionID:'ses_1',partID:'p2',field:'input',delta:'{"command":"x"}'}})+'\n\n');
res.write('data: '+JSON.stringify({type:'message.part.updated',properties:{sessionID:'ses_1',part:{id:'p3',type:'reasoning',text:'more',sessionID:'ses_1'}}})+'\n\n');
res.write('data: '+JSON.stringify({type:'message.part.updated',properties:{sessionID:'ses_1',part:{type:'text',text:'partial-text',sessionID:'ses_1'}}})+'\n\n');
return}
res.setHeader('Content-Type','application/json');
if(req.url==='/session'){res.end(JSON.stringify({id:'ses_'+(++sesN)}));return}
if(req.url?.endsWith('/abort')){res.end(JSON.stringify({ok:true}));return}
const prompt=b;
if(prompt.includes('SLOW'))await sleep(250);
res.end(JSON.stringify({parts:[{type:'text',text:prompt.includes('SLOW')?'old-reply':'new-reply'}],info:{tokens:{input:1,output:1}}}))});
await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));
return{url:`http://127.0.0.1:${(s.address() as any).port}`,calls,close:()=>{s.closeAllConnections();s.close()}}}
test('deveco同步:event思考/正文partial能读到',async()=>{const m=await mockDeveco();const op:any=new DevecoOperator(m.url);
const rid=op.submit({messages:[{role:'user',content:'SLOW'}]},'sync1');await sleep(80);
assert.equal(op.partialReasoning(rid),'think-more');assert.equal(op.partial(rid),'partial-text');
await sleep(300);assert.equal(op.poll(rid)?.content,'old-reply');m.close()});
test('deveco同步:abort清残留,迟到toolCall立即释放,下条不串',async()=>{const m=await mockDeveco();const op:any=new DevecoOperator(m.url);
const rid=op.submit({messages:[{role:'user',content:'SLOW'}]},'sync2');await sleep(50);
const p=op.toolCall('bash',{command:'x'},'ses_1');await sleep(10);
op.abort(rid);assert.equal(await p,'aborted by user');
assert.equal(op.poll(rid)?.error?.code,'aborted');
assert.equal(await op.toolCall('bash',{command:'late'},'ses_1'),'aborted by user');
const rid2=op.submit({messages:[{role:'user',content:'fast'}]},'sync2');await sleep(120);
assert.equal(op.poll(rid2)?.content,'new-reply');m.close()});
test('deveco同步:同session只留最新,旧请求不积压',async()=>{const m=await mockDeveco();const op:any=new DevecoOperator(m.url);
const r1=op.submit({messages:[{role:'user',content:'SLOW'}]},'sync3');await sleep(50);
const r2=op.submit({messages:[{role:'user',content:'fast'}]},'sync3');await sleep(400);
assert.equal(op.poll(r1)?.error?.code,'aborted');
assert.equal(op.poll(r2)?.content,'new-reply');
assert.ok(m.calls.some((c:string)=>c.includes('/abort')));m.close()});
