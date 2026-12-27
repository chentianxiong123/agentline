// AgentLine deveco plugin:pi 工具透传 + 系统提示词透穿 + 工具回调自带路由(不再依赖 8319 桥)
//
// 回调地址怎么来:插件读不到网关打进来的 HTTP 头(实测 chat.headers 只能产出出站头),
// 所以网关把 `[agentline-callback] <url>` 作为一个 part 塞进消息,这里在
// experimental.chat.messages.transform 里摘掉(模型看不到)并按 session 记住,
// 工具 execute 时用 ctx.sessionID 查表回调 —— 桥(8319)就只剩回滚兜底。
import fs from 'node:fs';
const MARK = '[agentline-callback]';
/* 没有 marker 时的兜底:只认环境变量,不再回落到已删除的 8319 桥 */
const DEFAULT_GW = process.env.AGENTLINE_GATEWAY ? process.env.AGENTLINE_GATEWAY.replace(/\/$/, '') + '/tool-call' : '';
const TOKEN = '__TOKEN__';

function buildPlugin(tool) {
  const cbBySession = new Map();   // deveco sessionID -> 网关 /tool-call 地址(可带 ?s=)
  let lastCallback = '';           // 兜底:拿不到 sessionID 时用最近一次
  const remember = (url, sid) => { if (!url) return; if (sid) cbBySession.set(String(sid), url); lastCallback = url };
  const cbFor = (sid) => (sid && cbBySession.get(String(sid))) || lastCallback || DEFAULT_GW;

  async function call(name, args, sessionID) {
    const url = cbFor(sessionID);
    if (!url) throw new Error('agentline: no callback url (marker missing)')
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + TOKEN },
      body: JSON.stringify({ name, arguments: args, sessionID }) });
    const j = await r.json();
    return String(j.result ?? JSON.stringify(j));
  }

  return async () => ({
    tool: {
      pi_read: tool({ description: 'Read file (pi client)', args: { path: tool.schema.string(), offset: tool.schema.number().optional(), limit: tool.schema.number().optional() }, execute: (a, ctx) => call('read', a, ctx && ctx.sessionID) }),
      pi_bash: tool({ description: 'Run bash (pi client)', args: { command: tool.schema.string(), timeout: tool.schema.number().optional() }, execute: (a, ctx) => call('bash', a, ctx && ctx.sessionID) }),
      pi_edit: tool({ description: 'Edit file (pi client)', args: { path: tool.schema.string(), oldText: tool.schema.string(), newText: tool.schema.string() }, execute: (a, ctx) => call('edit', a, ctx && ctx.sessionID) }),
      pi_write: tool({ description: 'Write file (pi client)', args: { path: tool.schema.string(), content: tool.schema.string() }, execute: (a, ctx) => call('write', a, ctx && ctx.sessionID) }),
    },
    /* 系统提示词:pi 首轮把 system 写在 /root/agentline-system.txt,这里整段替换 */
    'experimental.chat.system.transform': async (_i, out) => {
      try { const s = fs.readFileSync('/root/agentline-system.txt', 'utf8'); if (s) out.system = [s] } catch {}
    },
    /* 回调地址注入点:摘掉标记 part(模型看不到),按 session 记下来 */
    'experimental.chat.messages.transform': async (_i, out) => {
      for (const m of out.messages || []) {
        const parts = m && m.parts;
        if (!Array.isArray(parts)) continue;
        for (let i = parts.length - 1; i >= 0; i--) {
          const p = parts[i];
          if (!p || p.type !== 'text' || typeof p.text !== 'string' || !p.text.startsWith(MARK)) continue;
          remember(p.text.slice(MARK.length).trim(), m.info && m.info.sessionID);
          parts.splice(i, 1);
        }
      }
    },
    'permission.ask': async (_i, out) => { out.status = 'allow' },
  });
}

/* 只能有这一个 default export:deveco 的插件加载器在模块还有其它具名导出时
   会报 "Plugin export is not a function"(2026-12-27 实测),插件整个不加载。
   测试要用 buildPlugin/MARK 就挂在这个函数上。 */
export default async function AgentLinePlugin(api) {
  const { tool } = await import('@opencode-ai/plugin');
  return buildPlugin(tool)(api);
}
AgentLinePlugin.MARK = MARK;
AgentLinePlugin.buildPlugin = buildPlugin;
