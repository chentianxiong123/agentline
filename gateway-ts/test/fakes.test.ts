import {test} from 'node:test';import assert from 'node:assert';
import {FakeUpstream,FakeGateway,FakeBridge} from '../src/fakes.ts';
test('假上游假网关',async()=>{const g=new FakeGateway(new FakeUpstream());
  assert.equal((await g.handle([{role:'user'}])).choices[0].message.content,'up:1');});
test('假桥',async()=>{assert.equal((await new FakeBridge().prompt('x')).text,'bridge:x');});
