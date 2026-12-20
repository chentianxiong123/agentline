import {test} from 'node:test';import assert from 'node:assert';
import {FakeAgent} from '../src/fake-agent.ts';
test('假agent多会话',async()=>{const f=new FakeAgent();
  assert.equal((await f.prompt('a','hi')).text,'fake:hi');
  f.switch('b');assert.equal(f.sessions.size,2);});
