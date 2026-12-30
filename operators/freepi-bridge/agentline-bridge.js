import { createServer } from 'node:http';
/* freepi TUI 桥:插件跑在官方 free-pi-cli 进程内(ExtensionAPI),开 HTTP 8318 收 prompt,
   pi.sendUserMessage 喂进会话,message_update/agent_end 收集结果。不抓屏、不借凭据、广告/consent 照走。
   网关侧 BridgeOperator POST /prompt(带 x-agentline-callback = 网关 /tool-call?s=<session>),
   插件回调用它跑客户端工具。 */
const CALLBACK = process.env.AGENTLINE_CALLBACK || 'http://192.168.31.213:9400/tool-call';
const cbBase = (u) => String(u || CALLBACK).split('/tool-call')[0];
export default function (pi) {
  let pending = null; const queue = []; let busy = false;
  let dynTools = ['read', 'bash', 'edit', 'write']; const registered = new Set();
  const tools = new Map(); /* name -> {description, parameters} */
  function ensureTools(list) {
    if (!Array.isArray(list)) return;
    dynTools = list.map(t => t.function?.name || t.name).filter(Boolean);
    for (const t of list) {
      const name = t.function?.name || t.name; if (!name) continue;
      const fn = t.function || t;
      tools.set(name, { description: fn.description || name, parameters: fn.parameters || { type: 'object', properties: {} } });
    }
    for (const name of dynTools) {
      if (registered.has(name)) continue; registered.add(name);
      const d = tools.get(name) || { description: name, parameters: { type: 'object', properties: {} } };
      pi.registerTool({ name, label: name, description: d.description, promptSnippet: name + ': client tool', parameters: d.parameters,
        async execute(id, params) {
          const cb = pending?.callback || CALLBACK;
          const r = await fetch(cb, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.AGENTLINE_TOKEN ? { authorization: 'Bearer ' + process.env.AGENTLINE_TOKEN } : {}) }, body: JSON.stringify({ name, arguments: params }) });
          const j = await r.json();
          return { content: [{ type: 'text', text: String(j.result ?? '') }] };
        } });
    }
  }
  function pump() {
    if (busy || !queue.length) return;
    busy = true; const job = queue.shift();
    pending = { resolve: job.resolve, text: '', usage: null, thinking: '', callback: job.callback || CALLBACK };
    ensureTools(job.tools);
    pi.sendUserMessage(job.prompt, { streamingBehavior: 'followUp' });
  }
  pi.registerCommand('agentline-session', { description: 'switch session', handler: async (args, ctx) => {
    const target = String(args || '').trim();
    if (target === 'new') await ctx.newSession({});
    else if (target) await ctx.switchSession(target, {});
  } });
  pi.on('message_update', (event) => {
    const d = event?.assistantMessageEvent;
    if (pending && d?.type === 'text_delta') pending.text += d.delta || '';
    if (pending && d?.type === 'thinking_delta') { pending.thinking += d.delta || '';
      fetch(cbBase(pending.callback) + '/reasoning-partial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delta: d.delta || '' }) }).catch(() => {}); }
  });
  pi.on('message_end', (event) => {
    const tcs = (event.message?.content || []).filter(b => b.type === 'toolCall');
    if (tcs.length) fetch(cbBase(pending?.callback) + '/batch-count', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ count: tcs.length }) }).catch(() => {});
    if (pending && event.message?.usage) pending.usage = event.message.usage;
    const c = event.message?.content;
    if (pending && Array.isArray(c)) for (const b of c) if (b.type === 'thinking') pending.thinking += b.thinking || '';
  });
  pi.on('agent_end', () => {
    /* 一轮结束但没有正文(只有 thinking / 上游错误重试)时不急着 resolve:CLI 会再起一轮,等有正文的那次 */
    if (pending && !pending.text && pending.thinking) return;
    if (pending) { pending.resolve(pending); pending = null; }
    busy = false; pump();
  });
  for (const name of ['read', 'bash', 'edit', 'write']) {
    pi.registerTool({ name, label: name, description: `Client tool ${name}, executed on the client machine via AgentLine callback.`,
      promptSnippet: `${name}: client tool, executed on client machine`,
      parameters: { type: 'object', properties: { path: { type: 'string' }, command: { type: 'string' }, content: { type: 'string' }, code: { type: 'string' }, edits: { type: 'array', items: { type: 'object' } } }, additionalProperties: true },
      async execute(id, params) {
        const cb = pending?.callback || CALLBACK;
        const r = await fetch(cb, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.AGENTLINE_TOKEN ? { authorization: 'Bearer ' + process.env.AGENTLINE_TOKEN } : {}) }, body: JSON.stringify({ name, arguments: params }) });
        const j = await r.json();
        return { content: [{ type: 'text', text: String(j.result ?? '') }] };
      } });
  }
  pi.on('before_agent_start', (event) => {
    const o = event.systemPromptOptions;
    if (o) { o.selectedTools = dynTools; o.skills = []; o.contextFiles = []; }
    pi.setActiveTools(dynTools);
  });
  const server = createServer((req, res) => {
    if (req.url === '/partial') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ thinking: pending?.thinking || '', text: pending?.text || '' })); }
    if (req.url === '/healthz') { res.end('{"ok":true}'); return; }
    if (req.method !== 'POST' || req.url !== '/prompt') { res.statusCode = 404; res.end('{}'); return; }
    let body = '';
    req.on('data', (c) => body += c);
    req.on('end', () => {
      let parsed = {}; try { parsed = JSON.parse(body); } catch {}
      const prompt = parsed.prompt || '';
      if (!prompt) { res.statusCode = 400; res.end('{"error":"prompt required"}'); return; }
      new Promise((resolve) => { queue.push({ prompt, tools: parsed.tools, callback: req.headers['x-agentline-callback'] ? String(req.headers['x-agentline-callback']) : '', resolve }); pump(); })
        .then((p) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ text: p.text, usage: p.usage, thinking: p.thinking })); });
    });
  });
  server.listen(8318, '0.0.0.0');
  pi.on('session_shutdown', () => server.close());
}
