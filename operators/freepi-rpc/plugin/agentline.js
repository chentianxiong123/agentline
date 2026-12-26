/* AgentLine freepi 插件（只在 RPC 模式生效，无 HTTP 端口、无 TUI 依赖）
 *
 * 网关通过命令 `/agentline-setup {callback, tools, system}` 把回调地址、客户端工具清单、
 * pi 的 system prompt 灌进来（pi 的 RPC prompt 认斜杠命令：handled，不启动 turn、不污染对话）。
 * 插件把每个客户端工具注册成代理工具，execute 里 POST 网关 /tool-call?s=<会话>，
 * 网关推给 pi → pi 在客户端机器执行 → 结果回网关 → 网关 resolve → 这里返回给模型。
 * 流式增量与收尾由网关读 CLI 的 stdout 完成，插件不参与。
 */
export default function (pi) {
  if (process.env.FREEPI_RPC !== '1') return;   // 只有 RPC 模式才装；其它模式一律不碰
  let callback = String(process.env.AGENTLINE_CALLBACK || '');
  let system = '';
  let dynTools = [];
  const registered = new Map();   // name -> parameters（同名只注册一次，pi 不允许重复名）

  const call = (body) => fetch(callback, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(process.env.AGENTLINE_TOKEN ? { authorization: 'Bearer ' + process.env.AGENTLINE_TOKEN } : {}) },
    body: JSON.stringify(body),
  }).then(r => r.json()).then(j => String(j.result ?? ''));

  function ensureTools(tools) {
    if (!Array.isArray(tools)) return;
    const list = tools.map(t => t.function || t).filter(t => t && t.name);
    dynTools = list.map(t => t.name);   // 空数组 = 关掉所有工具，别让 free-pi 自带的工具顶上
    for (const t of list) {
      if (registered.has(t.name)) continue;
      const params = t.parameters || { type: 'object', properties: {}, additionalProperties: true };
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

  /* 网关每轮灌配置（工具清单/system 变了才重发） */
  pi.registerCommand('agentline-setup', { description: 'AgentLine: set callback + client tools + system', handler: async (args) => {
    let j = {}; try { j = JSON.parse(String(args || '{}')); } catch {}
    if (j.callback) callback = String(j.callback);
    if (typeof j.system === 'string') system = j.system;
    if (Array.isArray(j.tools)) ensureTools(j.tools);
  }});

  /* 只留客户端工具；清掉技能与上下文文件；system prompt 整段替换 */
  pi.on('before_agent_start', (event) => {
    const o = event?.systemPromptOptions;
    if (o) { o.selectedTools = dynTools; o.skills = []; o.contextFiles = []; }
    pi.setActiveTools(dynTools);
    if (system) return { systemPrompt: system };
  });
}
