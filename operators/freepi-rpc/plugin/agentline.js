/* AgentLine 桥插件(两种模式共用一套工具代理)
 *
 * TUI 模式(默认):起 HTTP 8318,POST /prompt 收网关请求,整段返回。工具回调网关 /tool-call。
 * RPC 模式(FREEPI_RPC=1):不起端口,网关用命令 `/agentline-setup {json}` 灌入
 *   {callback, tools},再由 ssh stdin 发 prompt;流式增量走 stdout,工具照样回调网关。
 *   pi 的 RPC prompt 认斜杠命令:命令被 handled、不启动 turn,所以不污染对话正文。
 *
 * 工具语义:插件把每个客户端工具注册成代理工具,execute 里 POST 网关 /tool-call,
 * 网关推给 pi -> pi 在客户端机器执行 -> 结果回网关 -> 网关 resolve -> 这里返回给模型。
 */
import { createServer } from 'node:http';

export default function (pi) {
  if (process.env.FREEPI_NO_BRIDGE === '1') return;
  const RPC = process.env.FREEPI_RPC === '1';
  const CALLBACK = process.env.AGENTLINE_CALLBACK || '';
  let callback = CALLBACK;
  let system = '';   // pi 客户端的 system prompt(RPC 模式由 /agentline-setup 灌入)
  let dynTools = ['read', 'bash', 'edit', 'write'];   // TUI 模式缺省;RPC 模式由 setup 覆盖(可为空)
  const registered = new Map();   // name -> parameters(变更则重注册)
  let pending = null;             // 仅 TUI 模式:当前 /prompt 任务
  const queue = []; let busy = false;

  const call = (body) => fetch(callback, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.AGENTLINE_TOKEN ? { authorization: 'Bearer ' + process.env.AGENTLINE_TOKEN } : {}) },
    body: JSON.stringify(body),
  }).then(r => r.json()).then(j => String(j.result ?? ''));

  function ensureTools(tools) {
    if (!Array.isArray(tools)) return;
    const list = tools.map(t => t.function || t).filter(t => t && t.name);
    dynTools = list.map(t => t.name);   // 空数组 = 关掉所有工具,别让 free-pi 自己的工具顶上
    for (const t of list) {
      const prev = registered.get(t.name);
      const params = t.parameters || prev || { type: 'object', properties: {}, additionalProperties: true };
      if (prev) continue;                       // 同名只注册一次(pi 不允许重复名)
      registered.set(t.name, params);
      pi.registerTool({
        name: t.name, label: t.name,
        description: t.description || `Client tool ${t.name}, executed on the client machine via AgentLine callback.`,
        promptSnippet: `${t.name}: client tool, executed on the client machine`,
        parameters: params,
        async execute(id, p) { return { content: [{ type: 'text', text: await call({ name: t.name, arguments: p }) }] }; },
      });
    }
  }

  pi.registerCommand('agentline-session', { description: 'switch session', handler: async (args, ctx) => {
    const target = String(args || '').trim();
    if (target === 'new') await ctx.newSession({}); else if (target) await ctx.switchSession(target, {});
  }});

  /* RPC 模式:网关每轮把 callback + 客户端工具清单灌进来(工具变化才重发) */
  pi.registerCommand('agentline-setup', { description: 'AgentLine: set callback + client tools', handler: async (args) => {
    let j = {}; try { j = JSON.parse(String(args || '{}')); } catch {}
    if (j.callback) callback = String(j.callback);
    if (typeof j.system === 'string') system = j.system;
    if (Array.isArray(j.tools)) ensureTools(j.tools);
  }});

  /* pi 的 system prompt 透穿(deveco/opencode 那边是写文件再 transform,这里直接替换整段) */
  pi.on('before_agent_start', (event) => {
    const o = event?.systemPromptOptions;
    if (o) { o.selectedTools = dynTools; o.skills = []; o.contextFiles = []; }
    pi.setActiveTools(dynTools);
    if (system) return { systemPrompt: system };
  });

  if (RPC) return;   // RPC 模式:没有 HTTP 端口,流式与收尾由网关读 stdout

  /* ---- TUI 模式:HTTP 8318 ---- */
  function pump() {
    if (busy || !queue.length) return;
    busy = true; const job = queue.shift();
    pending = { resolve: job.resolve, text: '', usage: null, thinking: '', callback: job.callback || CALLBACK };
    ensureTools(job.tools);
    pi.sendUserMessage(job.prompt, { streamingBehavior: 'followUp' });
  }
  pi.on('message_update', (event) => {
    const d = event?.assistantMessageEvent;
    if (!pending) return;
    if (d?.type === 'text_delta') pending.text += d.delta || '';
    if (d?.type === 'thinking_delta') {
      pending.thinking += d.delta || '';
      fetch(pending.callback.replace(/\/tool-call$/, '') + '/reasoning-partial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delta: d.delta || '' }) }).catch(() => {});
    }
  });
  pi.on('message_end', (event) => {
    if (!pending) return;
    const c = event.message?.content;
    const tcs = (c || []).filter(b => b.type === 'toolCall');
    if (tcs.length) fetch(pending.callback.replace('/tool-call', '/batch-count'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ count: tcs.length }) }).catch(() => {});
    if (event.message?.usage) pending.usage = event.message.usage;
    if (Array.isArray(c)) for (const b of c) if (b.type === 'thinking') pending.thinking += b.thinking || '';
  });
  pi.on('agent_end', () => {
    if (pending) { pending.resolve(pending); pending = null; }
    busy = false; pump();
  });
  const server = createServer((req, res) => {
    if (req.url === '/partial') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ thinking: pending?.thinking || '', text: pending?.text || '' })); }
    if (req.url === '/healthz') { res.end('{"ok":true}'); return; }
    if (req.method !== 'POST' || req.url !== '/prompt') { res.statusCode = 404; res.end('{}'); return; }
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      let parsed = {}; try { parsed = JSON.parse(body); } catch {}
      const prompt = parsed.prompt || '';
      if (!prompt) { res.statusCode = 400; res.end('{"error":"prompt required"}'); return; }
      new Promise(resolve => { queue.push({ prompt, tools: parsed.tools, callback: req.headers['x-agentline-callback'] ? String(req.headers['x-agentline-callback']).replace(/\/$/, '') + '/tool-call' : '', resolve }); pump(); })
        .then(p => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ text: p.text, usage: p.usage, thinking: p.thinking })); });
    });
  });
  server.listen(8318, '0.0.0.0');
  pi.on('session_shutdown', () => server.close());
}
