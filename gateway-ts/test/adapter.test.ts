import {test} from 'node:test';import assert from 'node:assert';
import {AdapterRegistry} from '../src/adapter.ts';
test('注册表',()=>{const r=new AdapterRegistry();
  r.register({name:'x',submit:async()=>'1',poll:async()=>null,health:async()=>true});
  assert.equal(r.get('x').name,'x');assert.throws(()=>r.get('y'));});
