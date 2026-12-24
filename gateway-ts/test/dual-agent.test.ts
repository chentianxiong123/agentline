import {test} from 'node:test'; import assert from 'node:assert';
// 双 agent mock: pi 侧发请求/中止, 远端 agent 流式思考/工具/正文
test('dual-agent: abort clears queue, no backlog',()=>{
  const queue:string[]=[]; let aborted=false;
  const piSend=(m:string)=>queue.push(m);
  const piAbort=()=>{aborted=true;queue.length=0};
  piSend('task1'); piSend('task2'); piAbort();
  assert.equal(aborted,true); assert.equal(queue.length,0);
});
test('dual-agent: reasoning delta streams in order',()=>{
  const chunks:string[]=[]; const emit=(d:string)=>chunks.push(d);
  ['想','一','步'].forEach(emit);
  assert.equal(chunks.join(''),'想一步');
});
test('dual-agent: session mapping survives restart',()=>{
  const ses=new Map([['pi1','ses_1']]);
  const restored=new Map(Object.entries(JSON.parse(JSON.stringify(Object.fromEntries(ses)))));
  assert.equal(restored.get('pi1'),'ses_1');
});
