import test from 'node:test';import assert from 'node:assert';import {FakeAgent} from '../src/fake-agent.ts';
test('concurrent sessions',async()=>{const a=new FakeAgent();const r=await Promise.all([a.prompt('s1','hi1'),a.prompt('s2','hi2')]);assert.equal(r[0].text,'fake:hi1');assert.equal(r[1].text,'fake:hi2')});
