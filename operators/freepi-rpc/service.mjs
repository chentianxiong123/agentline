/* AgentLine RPC 服务(常驻在华为机):
 *   网关 --HTTP/SSE--> 本服务 --stdin/stdout JSON--> free-pi-cli(FREEPI_RPC=1)
 * 服务自己管 CLI 进程池:每 session 一条进程、工具/system 变更才重发 setup、
 * 空闲回收、槽位上限(踢最久空闲会话)、优雅退出。网关不再 ssh 起进程。
 *
 * POST /prompt {session,prompt,tools?,system?,callback?,stream?} -> SSE(delta/thinking/done/error) | JSON
 * POST /abort {session}   POST /close {session}
 * GET  /healthz           GET /status
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CFGF = process.env.AGENTLINE_RPC_CONFIG || path.join(HERE, 'service.config.json');
const CFG = (() => { try { return JSON.parse(fs.readFileSync(CFGF, 'utf8')); } catch { return {}; } })();
const PORT = CFG.port ?? 9402;
const MAX = CFG.max_sessions ?? 4;
const IDLE = (CFG.idle_min ?? 10) * 60000;
const CLI = CFG.cli || 'free-pi-cli';
function initialModel() { if (CFG.model) return String(CFG.model); const a = Array.isArray(CFG.cli_args) ? CFG.cli_args : []; const i = a.indexOf('--model'); return i >= 0 && a[i + 1] ? String(a[i + 1]) : 'ling-3.1-flash'; }
const DEFAULT_MODEL = initialModel();
const CLI_ARGS = CFG.cli_args || ['--model', DEFAULT_MODEL];
const PROVIDER = String(CFG.provider || 'free-pi');
const CWD = CFG.cwd || '/root';
const TOKEN = CFG.token || '';
/* 会话恢复:配了 resume_flag(如 "--session")就在重拉 CLI 时带上次的 pi 会话 id,直接续聊,不再重放 history 文本。
   不配 = 旧行为(每次全新 pi 会话,网关重放 history)。 */
const RESUME_FLAG = CFG.resume_flag || '';
const SESF = CFG.sessions_file || path.join(path.dirname(CFGF), 'pi-sessions.json');
const piSessions = (() => { try { const o = JSON.parse(fs.readFileSync(SESF, 'utf8')); return (o && typeof o === 'object') ? o : {}; } catch { return {}; } })();
const savePiSessions = () => { try { fs.mkdirSync(path.dirname(SESF), { recursive: true }); fs.writeFileSync(SESF, JSON.stringify(piSessions)); } catch {} };
/* 这个网关 session 现在能不能恢复:有记录、id 和会话文件都在、文件还存在 */
const resumable = (sid) => { const r = piSessions[sid]; return !!(RESUME_FLAG && r && r.id && r.file && fs.existsSync(r.file)); };
const started = Date.now();
const sessions = new Map();
const subs = new Set();   // GET /event 的订阅者
let seq = 0;              // 事件全局序号
const ring = [];          // 最近 200 条,支持 /event?since=<seq> 补发
function emit(obj) {
  const e = { ...obj, seq: ++seq };
  ring.push(e); if (ring.length > 200) ring.shift();
  const line = 'data: ' + JSON.stringify(e) + '\n\n';
  for (const res of subs) { try { res.write(line) } catch { subs.delete(res) } }
}   // sid -> {sid,proc,buf,toolsKey,systemKey,busy,timer,lastUsed,req}
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };

function cliArgsFor(model, resumeId) {
  const want = model || DEFAULT_MODEL;
  let a;
  if (Array.isArray(CFG.cli_args)) {
    a = [...CFG.cli_args];
    const i = a.indexOf('--model');
    if (i >= 0 && i + 1 < a.length) a[i + 1] = want;
    else a.push('--model', want);
  } else a = ['--model', want];
  if (resumeId) a.push(RESUME_FLAG, resumeId);
  return a;
}
function spawnCli(s, initialModel, resumeId) {
  const p = spawn(CLI, cliArgsFor(initialModel, resumeId), { cwd: CWD, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, FREEPI_RPC: '1', FREEPI_NO_LOOP_GUARD: '1', ...((CFG.env && typeof CFG.env === 'object') ? CFG.env : {}), ...(TOKEN ? { AGENTLINE_TOKEN: TOKEN } : {}) } });
  p.stderr.on('data', d => log('cli-stderr', s.sid, String(d).slice(0, 160)));
  p.stdout.on('data', d => {
    s.buf += d; let i;
    while ((i = s.buf.indexOf('\n')) >= 0) {
      const line = s.buf.slice(0, i); s.buf = s.buf.slice(i + 1);
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      onEvent(s, ev);
    }
  });
  p.on('close', () => { if (sessions.get(s.sid) !== s) return; /* 会话已被替换,别误删新会话 */
    log('cli-exit', s.sid); emit({ type: 'session.exit', session: s.sid, reason: 'cli-exit' });
    for (const [, w] of [...s.pending]) { try { w.reject(new Error('cli exited')) } catch {} }
    s.pending.clear();
    if (s.req) finish(s, { error: 'cli exited' }); sessions.delete(s.sid); });
  return p;
}
/* 捕获 pi 自己的会话 id / 会话文件(重拉时用 --session 续),并同步实际模型(恢复的会话里模型可能跟启动参数不一样) */
function capturePiSession(s) {
  if (!RESUME_FLAG) return;
  rpc(s, { type: 'get_state' }, 120000).then(d => {
    if (!d) return;
    if (d.sessionId && d.sessionFile) { piSessions[s.sid] = { id: String(d.sessionId), file: String(d.sessionFile) }; savePiSessions(); }
    if (d.model && d.model.id) s.model = String(d.model.id);
  }).catch(() => {});
}
function ensure(sid, initialModel) {
  const cur = sessions.get(sid);
  if (cur && cur.proc.exitCode === null) return cur;
  const live = [...sessions.values()].filter(x => x.proc.exitCode === null);
  if (live.length >= MAX) {
    const victim = live.filter(x => !x.busy).sort((a, b) => a.lastUsed - b.lastUsed)[0];
    if (!victim) return null;                       // 全在忙 -> 429
    log('evict', victim.sid); close(victim.sid);
  }
  const prev = sessions.get(sid);
  const resumeId = resumable(sid) ? piSessions[sid].id : '';
  const s = { sid, proc: null, buf: '', toolsKey: '', systemKey: '', thinking: '', model: initialModel || DEFAULT_MODEL, busy: false, timer: null, lastUsed: Date.now(), req: null, resumed: !!resumeId, /* gen 跨进程也必须单调递增(重启后不能回到 1),否则网关会误判"还是同一进程"而不发 history */
    gen: (prev?.gen ?? (Date.now() * 1000)) + 1, pending: new Map(), seq: 0 };
  s.proc = spawnCli(s, initialModel, resumeId); sessions.set(sid, s); capturePiSession(s);
  log('spawn', sid, resumeId ? 'resume=' + resumeId : 'new', 'sessions=' + (live.length + 1) + '/' + MAX);
  emit({ type: 'session.spawn', session: sid, gen: s.gen, pid: s.proc.pid, resumed: s.resumed });
  return s;
}
function onEvent(s, ev) {
  /* 命令应答:get_state/get_entries/get_last_assistant_text/compact/new_session 等 */
  if (ev.type === 'response') {
    const w = s.pending.get(ev.id); if (!w) return;
    s.pending.delete(ev.id);
    if (ev.success) w.resolve(ev.data ?? null); else w.reject(new Error(ev.error || 'rpc error'));
    return;
  }
  const r = s.req; if (!r || r.done) return;
  if (ev.type === 'message_update') {
    const e = ev.assistantMessageEvent;
    if (e?.type === 'text_delta') { r.send({ type: 'delta', text: e.delta }); emit({ type: 'delta', session: s.sid, text: e.delta }) }
    else if (e?.type === 'thinking_delta') { r.send({ type: 'thinking', text: e.delta }); emit({ type: 'thinking', session: s.sid, text: e.delta }) }
  } else if (ev.type === 'message_end') {
    if (ev.message && ev.message.usage) s.usage = ev.message.usage;
  } else if (ev.type === 'agent_end' || ev.type === 'agent_settled') {
    const a = [...(ev.messages || [])].reverse().find(m => m?.role === 'assistant');
    const parts = Array.isArray(a?.content) ? a.content : [];
    const text = parts.filter(p => p.type === 'text').map(p => p.text).join('');
    const reasoning = parts.filter(p => p.type === 'thinking' || p.type === 'reasoning').map(p => p.thinking ?? p.text).join('');
    r.done = true;
    if (!text && a?.errorMessage) return finish(s, { error: String(a.errorMessage) });
    if (a && a.usage) s.usage = a.usage;
    finish(s, { text, reasoning, finish: String(a?.stopReason || ''), usage: s.usage || null });
  }
}
function finish(s, out) {
  const r = s.req; s.req = null; s.busy = false; s.lastUsed = Date.now(); arm(s);
  try { r.end({ gen: s.gen, ...out }); } catch {}
  s.usage = null;
  emit({ type: 'done', session: s.sid, gen: s.gen, text: out.text || '', reasoning: out.reasoning || '', finish: out.finish || '', error: out.error || '' });
}
function close(sid) {
  const s = sessions.get(sid); if (!s) return;
  clearTimeout(s.timer);
  try { s.proc.stdin.end(); } catch {}
  try { s.proc.kill(); } catch {}
  sessions.delete(sid); log('close', sid); emit({ type: 'session.exit', session: sid, reason: 'close' });
}
function listSessions() {
  return [...sessions.values()].map(s => ({ session: s.sid, gen: s.gen, pid: s.proc.pid, busy: s.busy,
    idle_ms: Date.now() - s.lastUsed, tools: s.toolsKey ? JSON.parse(s.toolsKey).t.length : 0, thinking: s.thinking, model: s.model, resumed: !!s.resumed }));
}
function arm(s) { clearTimeout(s.timer); if (!IDLE) return; s.timer = setTimeout(() => { if (!s.busy) close(s.sid); }, IDLE); s.timer.unref?.(); }
function write(s, obj) { s.proc.stdin.write(JSON.stringify(obj) + '\n'); }
/* 带相关性的 RPC 命令:写一条命令,等同 id 的 response */
function rpc(s, cmd, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const id = 'c' + (++s.seq);
    const t = setTimeout(() => { s.pending.delete(id); reject(new Error('rpc timeout: ' + cmd.type)) }, timeoutMs);
    t.unref?.();
    s.pending.set(id, { resolve: d => { clearTimeout(t); resolve(d) }, reject: e => { clearTimeout(t); reject(e) } });
    try { write(s, { id, ...cmd }) } catch (e) { s.pending.delete(id); clearTimeout(t); reject(e) }
  });
}

async function handle(req, res) {
  const p = (req.url || '').split('?')[0];
  /* /healthz 不鉴权(巡检/状态脚本用),其余要 token */
  if (TOKEN && p !== '/healthz' && (req.headers.authorization || '') !== 'Bearer ' + TOKEN) return json(res, 401, { error: 'unauthorized' });
  const q = new URLSearchParams((req.url || '').split('?')[1] || '');
  if (req.method === 'GET' && p === '/healthz') return json(res, 200, { ok: true, sessions: sessions.size, slots: MAX, uptime: Math.round((Date.now() - started) / 1000) });
  if (req.method === 'GET' && p === '/event') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    res.write('data: ' + JSON.stringify({ type: 'hello', seq, sessions: listSessions() }) + '\n\n');
    const since = Number(q.get('since') || 0);
    if (q.has('since')) for (const e of ring) if (e.seq > since) res.write('data: ' + JSON.stringify(e) + '\n\n');
    subs.add(res);
    const hb = setInterval(() => { try { res.write(': ping\n\n') } catch {} }, 20000); hb.unref?.();
    res.on('close', () => { clearInterval(hb); subs.delete(res) });
    return;
  }
  if (req.method === 'GET' && p === '/status') return json(res, 200, { slots: MAX, sessions: [...sessions.values()].map(s => ({ sid: s.sid, busy: s.busy, idle_ms: Date.now() - s.lastUsed, pid: s.proc.pid })) });
  let body = ''; for await (const c of req) body += c;
  let b = {}; try { b = JSON.parse(body || '{}'); } catch { return json(res, 400, { error: 'bad json' }); }
  /* ---- 会话资源化(对齐 OpenCode serve 的颗粒度) ---- */
  if (p === '/session' && req.method === 'GET') return json(res, 200, { slots: MAX, sessions: listSessions(), resumable: Object.keys(piSessions).filter(resumable) });
  if (p === '/session' && req.method === 'POST') {
    const sid = String(b.session || 's' + Date.now().toString(36));
    const s = ensure(sid, b.model ? String(b.model).trim() : '');
    if (!s) return json(res, 429, { error: 'all ' + MAX + ' CLI slots busy' });
    return json(res, 200, { session: sid, gen: s.gen, pid: s.proc.pid });
  }
  const sm = p.match(/^\/session\/([^/]+)(?:\/([a-z]+))?$/);
  if (sm) {
    const sid = decodeURIComponent(sm[1]), sub = sm[2] || '';
    if (req.method === 'POST' && sub === 'prompt') {
      /* prompt 自动建会话(和 /prompt 一致);其余子资源要求会话已存在 */
      b.session = sid;
      return promptRoute(req, res, b);
    }
    const s = sessions.get(sid);
    if (!s || s.proc.exitCode !== null) return json(res, 404, { error: 'no such session: ' + sid });
    try {
      if (req.method === 'GET' && !sub) {
        const state = await rpc(s, { type: 'get_state' }).catch(e => ({ error: String(e.message || e) }));
        return json(res, 200, { session: sid, gen: s.gen, pid: s.proc.pid, busy: s.busy, idle_ms: Date.now() - s.lastUsed, state });
      }
      if (req.method === 'GET' && sub === 'message') {
        if (q.get('last') || b.last) return json(res, 200, await rpc(s, { type: 'get_last_assistant_text' }));
        const since = q.get('since') || b.since;
        return json(res, 200, await rpc(s, since ? { type: 'get_entries', since: String(since) } : { type: 'get_entries' }));
      }
      if (req.method === 'GET' && sub === 'stats') return json(res, 200, await rpc(s, { type: 'get_session_stats' }));
      if (req.method === 'DELETE' && !sub) { close(sid); return json(res, 200, { ok: true, session: sid }); }
      if (req.method === 'POST' && sub === 'abort') { write(s, { type: 'abort' }); return json(res, 200, { ok: true }); }
      if (req.method === 'POST' && sub === 'thinking') {
        const level = String(b.level || '');
        const LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
        if (!LEVELS.includes(level)) return json(res, 400, { error: 'bad level: ' + level, levels: LEVELS });
        write(s, { id: 'th-' + sid, type: 'set_thinking_level', level }); s.thinking = level;
        return json(res, 200, { ok: true, thinking: level });
      }
      if (req.method === 'POST' && sub === 'compact') return json(res, 200, await rpc(s, { type: 'compact', customInstructions: b.customInstructions }, 120000));
      return json(res, 404, { error: 'no such session sub-resource: ' + sub });
    } catch (e) { return json(res, 502, { error: String(e.message || e) }); }
  }
  if (req.method === 'POST' && p === '/close') { close(String(b.session || '')); return json(res, 200, { ok: true }); }
  if (req.method === 'POST' && p === '/abort') {
    const s = sessions.get(String(b.session || ''));
    if (s?.proc.exitCode === null) { try { write(s, { type: 'abort' }); } catch {} }
    return json(res, 200, { ok: true });
  }
  if (req.method !== 'POST' || p !== '/prompt') return json(res, 404, { error: 'not found' });
  return promptRoute(req, res, b);
}
async function switchModel(s, want) {
  const modelId = String(want || '').trim();
  if (!modelId || modelId === s.model) return;
  let provider = PROVIDER;
  try {
    const data = await rpc(s, { type: 'get_available_models' }, 15000);
    const models = Array.isArray(data?.models) ? data.models : [];
    const found = models.find(m => m && m.id === modelId);
    if (found?.provider) provider = String(found.provider);
  } catch {}
  await rpc(s, { type: 'set_model', provider, modelId }, 45000);
  s.model = modelId;
  log('model', s.sid, s.model, provider);
}
async function promptRoute(req, res, b) {
  const sid = String(b.session || 'default');
  const wantModel = b.model ? String(b.model).trim() : '';
  const s = ensure(sid, wantModel);
  if (!s) return json(res, 429, { error: 'all ' + MAX + ' CLI slots busy, retry later' });
  if (s.busy) return json(res, 429, { error: 'session busy: ' + sid });
  if (wantModel && wantModel !== s.model) { try { await switchModel(s, wantModel) } catch (e) { return json(res, 400, { error: String(e.message || e) }) } }

  const stream = b.stream !== false;
  const r = { done: false, send: () => {}, end: () => {} };
  if (stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    r.send = o => res.write('data: ' + JSON.stringify(o) + '\n\n');
    r.end = o => { res.write('data: ' + JSON.stringify({ type: 'done', ...o }) + '\n\n'); res.end(); };
  } else {
    r.end = o => json(res, 200, o);
  }
  s.req = r; s.busy = true; s.lastUsed = Date.now();
  const LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const thinking = LEVELS.includes(String(b.thinking || '')) ? String(b.thinking) : '';
  if (thinking && thinking !== s.thinking) { write(s, { id: 'think-' + sid, type: 'set_thinking_level', level: thinking }); s.thinking = thinking }
  const tools = Array.isArray(b.tools) ? b.tools : [];
  const system = typeof b.system === 'string' ? b.system : '';
  const tk = JSON.stringify({ c: b.callback || '', t: tools });
  if (tk !== s.toolsKey || system !== s.systemKey) {
    write(s, { id: 'setup-' + sid, type: 'prompt', message: '/agentline-setup ' + JSON.stringify({ callback: b.callback || '', tools, system }) });
    s.toolsKey = tk; s.systemKey = system;
  }
  /* gen 对不上(服务这边换过进程)=> 网关这次给的 history 才是完整上下文;
     但 s.resumed(用 --session 恢复了 pi 会话)时 pi 自己已有上下文,history 丢弃 */
  const useHistory = !s.resumed && Number(b.gen ?? -1) !== s.gen && typeof b.history === 'string' && b.history;
  const images = Array.isArray(b.images) ? b.images : [];
  const fromMsgs = (() => { const ms = Array.isArray(b.messages) ? b.messages : []; const u = [...ms].reverse().find(m => m && m.role === 'user');
    if (!u) return ''; return Array.isArray(u.content) ? u.content.map(x => String(x && x.text || '')).join('\n') : String(u.content || '') })();
  const promptText = String(b.prompt || fromMsgs || '');
  write(s, { id: String(b.id || sid), type: 'prompt', message: String(useHistory ? b.history : promptText), ...(images.length ? { images } : {}) });
}

createServer((req, res) => { handle(req, res).catch(e => { log('handler-error', e.message); try { json(res, 500, { error: String(e) }); } catch {} }); })
  .listen(PORT, '0.0.0.0', () => log('agentline-rpc service on :' + PORT, 'slots=' + MAX, 'idle_min=' + IDLE / 60000));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { for (const sid of [...sessions.keys()]) close(sid); process.exit(0); });
