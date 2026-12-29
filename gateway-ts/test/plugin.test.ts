import test from 'node:test'; import assert from 'node:assert';
/* 插件单元测试:用假 pi 对象跑插件本体,验证注册的工具/命令/钩子契约(不需要真 CLI、不花额度) */
const fakePi = () => {
  const pi: any = { commands: {}, tools: {}, active: null as any, handlers: {} as any, sent: [] as any[] };
  pi.registerCommand = (n: string, o: any) => { pi.commands[n] = o; };
  pi.registerTool = (t: any) => { pi.tools[t.name] = t; };
  pi.setActiveTools = (n: string[]) => { pi.active = n; };
  pi.on = (e: string, h: any) => { (pi.handlers[e] ||= []).push(h); };
  pi.sendUserMessage = (m: string, o: any) => { pi.sent.push({ m, o }); };
  pi.fire = async (e: string, ev: any) => { for (const h of pi.handlers[e] || []) { const r = await h(ev); if (r) return r; } };
  return pi;
};
/* 代理工具的 fetch 打桩:记录回调 URL/体,返回网关结果 */
const stubFetch = (result = 'GW_RESULT') => {
  const calls: any[] = [];
  (globalThis as any).fetch = async (url: string, init: any) => { calls.push({ url, body: JSON.parse(init.body) }); return { json: async () => ({ result }) }; };
  return calls;
};
const loadPlugin = async () => { process.env.FREEPI_RPC = '1'; delete process.env.FREEPI_NO_BRIDGE; return (await import('../src/../../operators/freepi-rpc/plugin/agentline.js')).default; };

const TOOLS = [{ type: 'function', function: { name: 'bash', description: 'run bash on client', parameters: { type: 'object', properties: { command: { type: 'string' } } } } }];

test('RPC 模式:注册 setup/session 命令,不开端口', async () => {
  const plugin = await loadPlugin(); const pi = fakePi(); stubFetch();
  plugin(pi);
  assert.ok(pi.commands['agentline-setup']); assert.ok(pi.commands['agentline-session']);
  assert.deepEqual(pi.active, null, '加载时不该 setActiveTools');
});

test('setup 命令:注册客户端工具(schema 照抄),activeTools 只留这些', async () => {
  const plugin = await loadPlugin(); const pi = fakePi(); stubFetch();
  plugin(pi);
  await pi.commands['agentline-setup'].handler(JSON.stringify({ callback: 'http://gw:8328/tool-call?s=A', tools: TOOLS }));
  assert.equal(pi.tools.bash.description, 'run bash on client');
  assert.deepEqual(pi.tools.bash.parameters.properties, { command: { type: 'string' } });
  const ret = await pi.fire('before_agent_start', { systemPromptOptions: { selectedTools: ['x'], skills: ['s'], contextFiles: ['f'] } });
  assert.deepEqual(pi.active, ['bash']); assert.equal(ret, undefined);
});

test('setup 带 system:不再替换 system prompt(freepi 自己的 preamble/docs/Working rules 保留)', async () => {
  const plugin = await loadPlugin(); const pi = fakePi(); stubFetch();
  plugin(pi);
  await pi.commands['agentline-setup'].handler(JSON.stringify({ tools: TOOLS, system: 'PI_SYSTEM_PROMPT' }));
  const ret = await pi.fire('before_agent_start', { systemPromptOptions: {} });
  assert.equal(ret, undefined, '不该返回 systemPrompt 覆盖 freepi 自己的');
});

test('空 tools = 关掉所有工具(不让 free-pi 自己的工具顶上)', async () => {
  const plugin = await loadPlugin(); const pi = fakePi(); stubFetch();
  plugin(pi);
  await pi.commands['agentline-setup'].handler(JSON.stringify({ tools: [] }));
  await pi.fire('before_agent_start', { systemPromptOptions: {} });
  assert.deepEqual(pi.active, []);
});

test('代理工具 execute 回调网关 callback(带 ?s=)并返回文本', async () => {
  const plugin = await loadPlugin(); const pi = fakePi(); const calls = stubFetch('file.txt\n');
  plugin(pi);
  await pi.commands['agentline-setup'].handler(JSON.stringify({ callback: 'http://gw:8328/tool-call?s=S1', tools: TOOLS }));
  const out = await pi.tools.bash.execute('id1', { command: 'ls' });
  assert.equal(calls[0].url, 'http://gw:8328/tool-call?s=S1');
  assert.deepEqual(calls[0].body, { name: 'bash', arguments: { command: 'ls' } });
  assert.deepEqual(out, { content: [{ type: 'text', text: 'file.txt\n' }] });
});

test('工具清单变化才重注册,同名不重复', async () => {
  const plugin = await loadPlugin(); const pi = fakePi(); stubFetch();
  plugin(pi);
  let reg = 0; const orig = pi.registerTool; pi.registerTool = (t: any) => { reg++; orig(t); };
  await pi.commands['agentline-setup'].handler(JSON.stringify({ tools: TOOLS }));
  await pi.commands['agentline-setup'].handler(JSON.stringify({ tools: TOOLS }));
  assert.equal(reg, 1);
  await pi.commands['agentline-setup'].handler(JSON.stringify({ tools: [...TOOLS, { type: 'function', function: { name: 'read' } }] }));
  assert.equal(reg, 2);
});

/* freepi 插件:只在 RPC 模式生效(TUI 模式代码已删) */
test('非 RPC 模式什么都不装', async () => {
  delete process.env.FREEPI_RPC;
  const mod = await import('../../operators/freepi-rpc/plugin/agentline.js?' + Date.now());
  const pi = fakePi(); const r = mod.default(pi);
  assert.equal(r, undefined); assert.deepEqual(Object.keys(pi.commands), []); assert.deepEqual(Object.keys(pi.tools), []);
});
test('RPC 模式只注册两个命令、加载时不设 activeTools', async () => {
  process.env.FREEPI_RPC = '1';
  const mod = await import('../../operators/freepi-rpc/plugin/agentline.js?' + Date.now());
  const pi = fakePi(); mod.default(pi);
  assert.deepEqual(Object.keys(pi.commands).sort(), ['agentline-session', 'agentline-setup']);
  assert.equal(pi.active, null);
});
