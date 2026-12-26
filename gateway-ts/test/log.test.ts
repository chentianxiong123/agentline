import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.AGENTLINE_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'al-log-'));
process.env.AGENTLINE_PORT='8399';
const {log}=await import('../src/log.ts');const {LOGF}=await import('../src/config.ts');
test('日志按端口分文件',()=>{assert.equal(path.basename(LOGF),'agentline-8399.jsonl')});
test('JSONL 一行一事件,含 event 与 ts',()=>{log('req',{id:'r1',model:'m'});const l=fs.readFileSync(LOGF,'utf8').trim().split('\n').pop()!;
const j=JSON.parse(l);assert.equal(j.event,'req');assert.equal(j.id,'r1');assert.equal(typeof j.ts,'number')});
test('超 5MB 轮转成 .1',()=>{for(let i=0;i<220;i++)log('pad',{p:'a'.repeat(30000)});
assert.ok(fs.existsSync(LOGF+'.1'),'应已轮转');assert.ok(fs.statSync(LOGF).size<5*1024*1024)});
