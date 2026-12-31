import { createServer } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
/* freepi TUI 桥:插件跑在官方 free-pi-cli(TUI)进程内(ExtensionAPI),开 HTTP 8318 收 prompt。
 * 与 RPC 线对齐:
 *   - 每个 x-session-id 映射一个 CLI 会话文件(/agentline-session new|<file> 切会话),新会话带 history
 *   - 每请求可切模型(pi.setModel)、思考等级(pi.setThinkingLevel)
 *   - 工具清单随请求下发,注册成代理工具 → 回网关 /tool-call?s=<session>
 *   - 流式: text_delta/thinking_delta 推 /text-partial /reasoning-partial
 *   - 上游错误原文透传
 * 注意:free-pi 切会话(newSession/switchSession)会 dispose 整个 AgentSession 并重建 ExtensionRunner,
 * 扩展工厂会被重新调用(拿到新的 pi)。所以「服务器/队列/会话映射」必须是模块级状态,工厂只绑定新 pi。 */
const PORT = +(process.env.AGENTLINE_BRIDGE_PORT || 8318);
const CALLBACK = process.env.AGENTLINE_CALLBACK || 'http://192.168.31.213:9400/tool-call';
const MAPF = process.env.AGENTLINE_BRIDGE_MAP || path.join(process.env.HOME || '/root', '.agentline-bridge.json');
const LOGF = process.env.AGENTLINE_BRIDGE_LOG || '/tmp/agentline-bridge.log';
const log = (...a) => { try { fs.appendFileSync(LOGF, new Date().toISOString().slice(11, 19) + ' ' + a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ') + '\n') } catch {} };
const loadMap = () => { try { return JSON.parse(fs.readFileSync(MAPF, 'utf8')) || {} } catch { return {} } };
const saveMap = (m) => { try { fs.writeFileSync(MAPF, JSON.stringify(m)) } catch {} };
const OFFICIAL_SNIPPET = {
  read: 'Read file contents', bash: 'Execute bash commands (ls, grep, find, etc.)',
  edit: 'Make precise file edits with exact text replacement, including multiple disjoint edits in one call',
  write: 'Create or overwrite files', grep: 'Search file contents for patterns (respects .gitignore)',
  find: 'Find files by glob pattern (respects .gitignore)', ls: 'List directory contents',
  codemode: 'Run JavaScript that calls other tools',
};
/* ---- 模块级状态(跨会话切换存活) ---- */
const S = { pi: null, liveCtx: null, pending: null, queue: [], busy: false, dynTools: ['read', 'bash', 'edit', 'write'], toolDefs: new Map(), map: loadMap(), currentFile: '', switchWait: null, server: null };
function baseOf(u) { return String(u || CALLBACK).split('/tool-call')[0]; }
function call(body) {
  /* 工具结果必须回到当前请求绑定的 session(cb 带 ?s=)。没有 pending 说明轮次已错位:
   * 绝不静默回退到无 sid 的 CALLBACK(那会打到网关 404 no operator),直接把错误文本交给模型收尾。 */
  const cb = S.pending?.callback || '';
  if (!cb || cb.indexOf('?s=') < 0) {
    log('toolcall no pending', body.name, 'cb=' + cb);
    return Promise.resolve(JSON.stringify({ error: 'no active AgentLine request for this tool call' }));
  }
  return fetch(cb, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.AGENTLINE_TOKEN ? { authorization: 'Bearer ' + process.env.AGENTLINE_TOKEN } : {}) }, body: JSON.stringify(body) })
    .then(async r => { const t = await r.text(); log('toolcall', body.name, r.status, t.slice(0, 120), 'cb=' + cb);
      try { const j = JSON.parse(t); return String(j.result ?? '') } catch { return '' } })
    .catch(e => { log('toolcall err', body.name, String(e?.message || e)); return '' });
}
function dispatchCmd(cmd) {
  return new Promise((resolve, reject) => {
    S.switchWait = { resolve, reject };
    const send = S.liveCtx?.sendUserMessage || S.pi?.sendUserMessage;
    if (!send) return reject(new Error('no pi ctx yet'));
    try { send.call(S.liveCtx || S.pi, cmd, { expandPromptTemplates: true, deliverAs: 'followUp' }) } catch (e) { S.switchWait = null; reject(e) }
  });
}
async function useSession(gwSid, fresh) {
  const rec = gwSid && S.map[gwSid];
  if (!fresh && rec && rec.file && fs.existsSync(rec.file)) {
    if (S.currentFile !== rec.file) { await dispatchCmd('/agentline-session ' + rec.file); log('switched', gwSid, rec.file) }
    return { file: rec.file, isNew: false };
  }
  if (!S.liveCtx && !S.currentFile) { try { await dispatchCmd('/agentline-session') } catch (e) { log('ctx init err', String(e?.message || e)) } }
  const file = await dispatchCmd('/agentline-session new');
  if (gwSid) { S.map[gwSid] = { file, id: path.basename(file, '.jsonl') }; saveMap(S.map) }
  log('new session', gwSid, file);
  return { file, isNew: true };
}
function pump() {
  if (S.busy || !S.queue.length) return;
  S.busy = true; const job = S.queue.shift();
  const p = { resolve: job.resolve, text: '', usage: null, thinking: '', error: '', finish: '', callback: job.callback || CALLBACK };
  S.pending = p;
  (async () => {
    try {
      if (job.tools) ensureTools(job.tools);
      if (job.model && S.liveCtx?.modelRegistry) {
        const want = String(job.model);
        const m = (S.liveCtx.modelRegistry.getAll?.() || []).find(x => x && (x.id === want || (x.provider + '/' + x.id) === want));
        if (m) await S.pi.setModel(m); else log('model not found', want);
      }
      if (job.thinking) { try { S.pi.setThinkingLevel(String(job.thinking)) } catch {} }
      /* sendUserMessage 的选项名是 deliverAs(pi 内部映射成 streamingBehavior);传错名字会在 agent 还在流式时抛错 */
      Promise.resolve(S.pi.sendUserMessage(job.prompt, { deliverAs: 'followUp' })).catch(e => {
        p.error = String(e?.message || e); log('pump send err', p.error);
        if (S.pending === p) { S.pending = null; S.busy = false; }
        p.resolve(p); pump();
      });
    } catch (e) { p.error = String(e?.message || e); log('pump err', p.error); S.pending = null; S.busy = false; p.resolve(p); pump(); }
  })();
}
function ensureTools(list) {
  if (!Array.isArray(list)) return;
  const names = list.map(t => t.function?.name || t.name).filter(Boolean);
  S.dynTools = names;
  for (const t of list) { const fn = t.function || t; if (fn.name) S.toolDefs.set(fn.name, { description: fn.description || fn.name, parameters: fn.parameters || { type: 'object', properties: {}, additionalProperties: true } }) }
  for (const name of names) {
    if (S.registered.has(name)) continue; S.registered.add(name);
    const d = S.toolDefs.get(name) || { description: `Client tool ${name}`, parameters: { type: 'object', properties: {}, additionalProperties: true } };
    S.pi.registerTool({ name, label: name, description: d.description,
      promptSnippet: OFFICIAL_SNIPPET[name] || `${name}: client tool, executed on the client machine`,
      parameters: d.parameters,
      async execute(id, params) { return { content: [{ type: 'text', text: await call({ name, arguments: params }) }] } } });
  }
}
export default function (pi) {
  /* 每次会话重建都会走到这里:重置绑定,保留队列/映射/服务器 */
  S.pi = pi; S.registered = new Set(); S.toolDefs = new Map();
  pi.registerCommand('agentline-session', { description: 'AgentLine: switch CLI session', handler: async (args, ctx) => {
    const target = String(args || '').trim();
    try {
      log('cmd', target);
      if (target === 'new') await ctx.newSession({ withSession: async (c) => { S.liveCtx = c } });
      else if (target) await ctx.switchSession(target, { withSession: async (c) => { S.liveCtx = c } });
      else S.liveCtx = ctx;
      S.currentFile = String(S.liveCtx?.sessionManager?.getSessionFile?.() || '');
      log('cmd done', target, S.currentFile);
      S.switchWait?.resolve(S.currentFile);
    } catch (e) { log('cmd err', target, String(e?.message || e)); S.switchWait?.reject(e) }
    S.switchWait = null;
  } });
  pi.on('message_update', (event) => {
    const d = event?.assistantMessageEvent;
    if (S.pending && d?.type === 'text_delta') { S.pending.text += d.delta || ''; fetch(baseOf(S.pending.callback) + '/text-partial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delta: d.delta || '' }) }).catch(() => {}) }
    if (S.pending && d?.type === 'thinking_delta') { S.pending.thinking += d.delta || ''; fetch(baseOf(S.pending.callback) + '/reasoning-partial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delta: d.delta || '' }) }).catch(() => {}) }
  });
  pi.on('message_end', (event) => {
    const tcs = (event.message?.content || []).filter(b => b.type === 'toolCall');
    if (tcs.length) fetch(baseOf(S.pending?.callback) + '/batch-count', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ count: tcs.length }) }).catch(() => {});
    if (S.pending && event.message?.usage) S.pending.usage = event.message.usage;
    const c = event.message?.content;
    if (S.pending && Array.isArray(c)) for (const b of c) if (b.type === 'thinking' && !S.pending.thinking) S.pending.thinking += b.thinking || '';
  });
  pi.on('agent_end', (event) => {
    const a = [...(event?.messages || [])].reverse().find(m => m?.role === 'assistant');
    const p = S.pending;
    if (!p) { log('agent_end no pending', String(a?.stopReason || ''), String(a?.errorMessage || '').slice(0, 120)); S.busy = false; pump(); return }
    if (a?.errorMessage && !p.text) p.error = String(a.errorMessage);
    else if (!p.text && !p.thinking) {
      if (a?.stopReason === 'aborted') { p.error = 'aborted by user'; p.finish = 'aborted'; }  /* 被中止:释放,别让 busy 卡死 */
      else return;      /* 空轮:等下一轮 */
    }
    p.finish = String(a?.stopReason || '');
    S.pending = null; S.busy = false;
    p.resolve(p); pump();
  });
  pi.on('session_start', (_ev, ctx) => { try { S.currentFile = String(ctx?.sessionManager?.getSessionFile?.() || '');
    const ids = (ctx?.modelRegistry?.getAll?.() || []).map(x => x && (x.provider + '/' + x.id)).filter(Boolean);
    log('session_start', S.currentFile, 'models=' + ids.join(',')) } catch {} });
  pi.on('before_agent_start', (event) => {
    const o = event.systemPromptOptions;
    if (o) { o.selectedTools = S.dynTools; o.skills = []; o.contextFiles = [] }
    pi.setActiveTools(S.dynTools);
  });
  for (const name of ['read', 'bash', 'edit', 'write']) {
    if (S.registered.has(name)) continue; S.registered.add(name);
    pi.registerTool({ name, label: name, description: `Client tool ${name}, executed on the client machine via AgentLine callback.`,
      promptSnippet: OFFICIAL_SNIPPET[name] || `${name}: client tool`,
      parameters: { type: 'object', properties: { path: { type: 'string' }, command: { type: 'string' }, content: { type: 'string' }, code: { type: 'string' }, edits: { type: 'array', items: { type: 'object' } } }, additionalProperties: true },
      async execute(id, params) { return { content: [{ type: 'text', text: await call({ name, arguments: params }) }] } } });
  }
  if (!S.server) {
    S.server = createServer((req, res) => {
      const u = req.url || '';
      if (u === '/partial') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ thinking: S.pending?.thinking || '', text: S.pending?.text || '' })) }
      if (u === '/healthz') { res.end(JSON.stringify({ ok: true, session: S.currentFile })); return }
      if (u === '/abort' && req.method === 'POST') { try { S.liveCtx?.abort?.() } catch {} res.end('{"ok":true}'); return }
      if (req.method !== 'POST' || u !== '/prompt') { res.statusCode = 404; res.end('{}'); return }
      let body = ''; req.on('data', (c) => body += c);
      req.on('end', async () => {
        let b = {}; try { b = JSON.parse(body || '{}') } catch {}
        const prompt = String(b.prompt || '');
        if (!prompt) { res.statusCode = 400; res.end('{"error":"prompt required"}'); return }
        const gwSid = String(b.session || '');
        let info = { file: '', isNew: true };
        try { info = await useSession(gwSid, !!b.fresh) } catch (e) { res.statusCode = 500; return res.end(JSON.stringify({ error: 'session_switch: ' + String(e?.message || e) })) }
        const text = (info.isNew || b.fresh) && b.history ? String(b.history) + '\n\n' + prompt : prompt;
        const callback = req.headers['x-agentline-callback'] ? String(req.headers['x-agentline-callback']) : '';
        log('prompt', gwSid, 'cb=' + (callback || '(none)'));
        new Promise((resolve) => { S.queue.push({ prompt: text, tools: b.tools, model: b.model, thinking: b.thinking, callback, resolve }); pump() })
          .then((p) => { res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ text: p.text, thinking: p.thinking, usage: p.usage, finish: p.finish || '', error: p.error || '', session: info.file, new: info.isNew })) });
      });
    });
    S.server.listen(PORT, '0.0.0.0', () => log('bridge listening', PORT));
  }
  /* 只处理一次 shutdown:退出时关服务器(会话切换的 dispose 也会触发,但不能关) */
  pi.on('session_shutdown', () => {});
}
