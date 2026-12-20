import test from 'node:test'; import assert from 'node:assert';
const {completion,chunk,usageChunk}=await import('../src/protocol.ts');
test('completion stop',()=>{const c:any=completion('1',{model:'m',messages:[{role:'user',content:'hi'}]},{content:'ok',usage:{prompt_tokens:1}});
assert.equal(c.choices[0].finish_reason,'stop');assert.equal(c.model,'m');assert.equal(c.usage.prompt_tokens,1)});
test('completion tool_calls',()=>{const c:any=completion('1',{messages:[]},{content:'',tool_calls:[{id:'x'}]});
assert.equal(c.choices[0].finish_reason,'tool_calls')});
test('chunk和usageChunk',()=>{assert.equal((chunk('1',{}, {content:'a'}) as any).choices[0].delta.content,'a');
assert.deepEqual((usageChunk('1',{messages:[]},{content:'ok'}) as any).choices,[])});
