import {test} from 'node:test';import assert from 'node:assert';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {cleanupQueue} from '../src/cleanup.ts';
test('清理旧队列文件',()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'al-'));
  fs.writeFileSync(path.join(d,'old.json'),'{}');
  assert.equal(cleanupQueue(d,0,Date.now()+1000),1);});
