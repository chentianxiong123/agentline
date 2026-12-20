// 接线员答复脚本:list/show/answer/partial/toolcall/toolcalls,写 resp 文件。
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const HOME = process.env.AGENTLINE_HOME || join(homedir(), 'workspace/agentline');
const QUEUE = join(HOME, 'queue');
const [cmd = 'list', rid, ...rest] = process.argv.slice(2);
const stdin = () => readFileSync(0, 'utf8');
if (cmd === 'list') {
  for (const f of readdirSync(QUEUE).filter(f => f.endsWith('.req.json')).sort()) {
    const id = f.split('.')[0];
    if (!existsSync(join(QUEUE, `${id}.resp.json`))) {
      const r = JSON.parse(readFileSync(join(QUEUE, f), 'utf8')).request;
      const last = (r.messages ?? [{}]).at(-1);
      console.log(id, r.model, String(last?.content).slice(0, 80));
    }
  }
} else if (cmd === 'show') {
  console.log(readFileSync(join(QUEUE, `${rid}.req.json`), 'utf8'));
} else if (cmd === 'partial') {
  writeFileSync(join(QUEUE, `${rid}.partial.txt`), rest.join(' ') || stdin());
  console.log('partial', rid);
} else if (cmd === 'toolcalls') {
  const items = JSON.parse(stdin());
  const tc = items.map((it: any, i: number) => ({ id: `call_${rid.slice(0, 6)}${i}`, type: 'function',
    function: { name: it.name, arguments: JSON.stringify(it.arguments ?? {}) } }));
  writeFileSync(join(QUEUE, `${rid}.resp.json`), JSON.stringify({ content: '', tool_calls: tc }));
  console.log('toolcalls', rid, tc.length);
} else if (cmd === 'toolcall') {
  const [name, ...args] = rest;
  const tc = [{ id: 'call_' + rid.slice(0, 8), type: 'function', function: { name, arguments: args.join(' ') || '{}' } }];
  writeFileSync(join(QUEUE, `${rid}.resp.json`), JSON.stringify({ content: '', tool_calls: tc }));
  console.log('toolcall', rid, name);
} else if (cmd === 'answer') {
  const rounds = parseInt(process.env.AGENTLINE_ROUNDS || '2', 10);
  writeFileSync(join(QUEUE, `${rid}.resp.json`), JSON.stringify({ content: rest.join(' ') || stdin(), rounds }));
  console.log('answered', rid);
}
