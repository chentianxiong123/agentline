import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
/* 下游只写了 partial(流式预览)没写最终正文时:用 partial 兜底,别算成 0/1 token;两边都空则报 empty_reply */
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'al-empty-'));
process.env.AGENTLINE_HOME=TMP; process.env.AGENTLINE_MODEL='agentline-1'; delete process.env.AGENTLINE_TOKEN; delete process.env.AGENTLINE_ROUTES;
const {createServer}=await import('../src/server.ts');(await import('../src/operators.ts')).resetRoutes({rpc:[]});
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+(gw.address() as any).port;
const Q=path.join(TMP,'queue');
const post=(body:any)=>fetch(base+'/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','x-session-id':'e1'},body:JSON.stringify({model:'agentline/agentline-1',...body})});
/* 等队列出现请求,按 rid 写 partial/resp */
async function drive(partial:string,resp:{content:string}){const t=Date.now();let f='';
 while(Date.now()-t<3000){const fs2=fs.existsSync(Q)?fs.readdirSync(Q).filter(n=>n.endsWith('.req.json')&&!fs.existsSync(path.join(Q,n.replace('.req.json','.resp.json')))):[];if(fs2.length){f=fs2[fs2.length-1].split('.')[0];break}await new Promise(r=>setTimeout(r,20))}
 assert.ok(f,'队列里应有请求');
 if(partial)fs.writeFileSync(path.join(Q,f+'.partial.txt'),partial);
 fs.writeFileSync(path.join(Q,f+'.resp.json'),JSON.stringify({content:resp.content}));}
test('只写 partial -> 正文兜底成 partial,用量 completion>1',async()=>{const p=drive('流式预览的正文',{content:''});
 const r:any=await (await post({stream:false,messages:[{role:'user',content:'hi'}]})).json();await p;
 assert.equal(r.choices[0].message.content,'流式预览的正文');assert.ok(r.usage.completion_tokens>1,'不该算成 1 token: '+r.usage.completion_tokens)});
test('partial 和正文都空 -> 502 empty_reply',async()=>{const p=drive('',{content:''});
 const r=await post({stream:false,messages:[{role:'user',content:'hi'}]});await p;
 assert.equal(r.status,502);assert.equal(((await r.json()) as any).error.code,'empty_reply')});
test.after(()=>{gw.closeAllConnections();gw.close()});
