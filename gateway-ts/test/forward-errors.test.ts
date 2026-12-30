import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
/* 转发线(muse)的错误路径:上游 5xx 原样透传、上游不可达 502、客户端中途断开不影响服务 */
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'al-ferr-'));
process.env.AGENTLINE_HOME=TMP; delete process.env.AGENTLINE_TOKEN;
const UP=42000+Math.floor(Math.random()*8000);
const CFGF=path.join(TMP,'gw.json');fs.writeFileSync(CFGF,JSON.stringify({rpc:[]}));
process.env.AGENTLINE_CONFIG=CFGF;
process.env.AGENTLINE_ROUTES='muse-spark-1.3=http://127.0.0.1:'+UP+',dead-line=http://127.0.0.1:1';
let mode='ok';
const up=http.createServer(async(req,res)=>{let b='';for await(const c of req)b+=c;const j=JSON.parse(b);
 if(mode==='500'){res.statusCode=500;res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({error:{message:'上游炸了'}}))}
 if(mode==='slow-sse'){res.setHeader('Content-Type','text/event-stream');const ch=(o:unknown)=>'data: '+JSON.stringify(o)+'\n\n';
  res.write(ch({choices:[{index:0,delta:{content:'第一段'},finish_reason:null}]}));await new Promise(r=>setTimeout(r,5000));res.write('data: [DONE]\n\n');return res.end()}
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id:'x',object:'chat.completion',choices:[{index:0,message:{role:'assistant',content:'ok'},finish_reason:'stop'}],usage:{prompt_tokens:1,completion_tokens:1,total_tokens:2}}))});
await new Promise<void>(r=>up.listen(UP,'127.0.0.1',r));
const {createServer}=await import('../src/server.ts');(await import('../src/operators.ts')).resetRoutes({bridge:[]});
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+(gw.address() as any).port;
const post=(model:string,extra:any={})=>fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'e1'},body:JSON.stringify({model,messages:[{role:'user',content:'hi'}],...extra})});
test('上游 5xx 原样透传状态与错误体',async()=>{mode='500';const r=await post('muse-spark-1.3');assert.equal(r.status,500);
assert.match(await r.text(),/上游炸了/)});
test('上游不可达 -> 502 upstream_error(不是通用 500)',async()=>{const r=await post('dead-line');assert.equal(r.status,502);
const j:any=await r.json();assert.equal(j.error.type,'upstream_error');assert.match(j.error.message,/upstream unreachable/)});
test('客户端中途断开 SSE 不影响服务',async()=>{mode='slow-sse';const ac=new AbortController();
const r=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'e2'},body:JSON.stringify({model:'muse-spark-1.3',stream:true,messages:[{role:'user',content:'x'}]}),signal:ac.signal});
const reader=(r.body as any).getReader();await reader.read();ac.abort();
await new Promise(r=>setTimeout(r,100));
mode='ok';assert.equal((await post('muse-spark-1.3')).status,200,'断开后服务仍可用');
assert.equal((await fetch(base+'/healthz')).status,200)});
test.after(()=>{gw.closeAllConnections();gw.close();up.closeAllConnections();up.close()});
