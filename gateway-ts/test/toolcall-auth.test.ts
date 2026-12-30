import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
/* /tool-call 必须鉴权:否则局域网内任何人都能让 pi 在自己机器上执行命令 */
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'al-tc-'));
process.env.AGENTLINE_HOME=TMP; process.env.AGENTLINE_TOKEN='s3cret';
const {createServer}=await import('../src/server.ts');(await import('../src/operators.ts')).resetRoutes({bridge:[]});
const gw=createServer();await new Promise<void>(r=>gw.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+(gw.address() as any).port;
const post=(headers:any)=>fetch(base+'/tool-call',{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify({name:'bash',arguments:{command:'id'},sessionID:'x'})});
test('无 token 的工具回调被拒 401',async()=>{const r=await post({});assert.equal(r.status,401)});
test('错 token 也被拒',async()=>{const r=await post({authorization:'Bearer nope'});assert.equal(r.status,401)});
test('带正确 token 但会话对不上 -> 立即 404(不挂 300s)',async()=>{const t=Date.now();const r=await post({authorization:'Bearer s3cret'});assert.equal(r.status,404);assert.ok(Date.now()-t<2000,'不该挂起')});
test('/healthz 仍不需要 token',async()=>{assert.equal((await fetch(base+'/healthz')).status,200)});
test.after(()=>{gw.closeAllConnections();gw.close()});
