import {test} from 'node:test';import assert from 'node:assert';import fs from 'node:fs';
test('桥插件含排队followUp',()=>{const s=fs.readFileSync(new URL('../../operators/freepi-bridge/agentline-bridge.js',import.meta.url),'utf8');
  assert.match(s,/followUp/);assert.match(s,/registerTool/);});
