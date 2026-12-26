// 接线员等待脚本:轮询 queue,claim 请求,seen 哈希增量打印新消息与工具差异。
// 用法: node wait-req.ts [--session=<sessionId>] [--timeout=<秒>]
//   --session 只 claim 该 sessionId 的请求(也可用 AGENTLINE_SESSION),不传则全收(旧行为)。
//   --timeout 默认 0=无限阻塞(也可用 AGENTLINE_WAIT_TIMEOUT),>0 时超时打印 TIMEOUT 退出。
import { existsSync, readFileSync, writeFileSync, appendFileSync, readdirSync, openSync, closeSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const HOME = process.env.AGENTLINE_HOME || join(homedir(), 'workspace/agentline');
const Q = join(HOME, 'queue');
const SEEN = join(HOME, 'seen.json');
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const seen = new Set<string>(existsSync(SEEN) ? JSON.parse(readFileSync(SEEN, 'utf8')) : []);
const textOf = (c: any): string => Array.isArray(c)
  ? c.filter((p: any) => p && typeof p === 'object').map((p: any) => p.text || (p.type === 'image_url' ? `[图片:${String(p.image_url?.url ?? '').slice(0, 80)}]` : '')).join(' ')
  : String(c ?? '');
const sortKeys = (o: any): any => Array.isArray(o) ? o.map(sortKeys)
  : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map(k => [k, sortKeys(o[k])])) : o;
const argv = process.argv.slice(2);
const argOf = (name: string) => argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const SESSION = argOf('session') ?? process.env.AGENTLINE_SESSION ?? '';
const TIMEOUT_S = Number(argOf('timeout') ?? process.env.AGENTLINE_WAIT_TIMEOUT ?? 0);
if (!Number.isFinite(TIMEOUT_S) || TIMEOUT_S < 0) throw new Error(`invalid --timeout=${argOf('timeout')}`);
const deadline = TIMEOUT_S > 0 ? Date.now() + TIMEOUT_S * 1000 : Infinity;
while (Date.now() < deadline) {
  let files: string[] = [];
  try { files = readdirSync(Q).filter(f => f.endsWith('.req.json')).sort(); } catch {}
  for (const f of files) {
    const rid = f.slice(0, -9);
    if (existsSync(join(Q, `${rid}.resp.json`))) continue;
    let d: any;
    try { d = JSON.parse(readFileSync(join(Q, f), 'utf8')); } catch { continue; }
    if (SESSION && d.sessionId !== SESSION) continue;
    const msgs = d.request?.messages ?? [];
    try { closeSync(openSync(join(Q, `${rid}.claim`), 'wx')); } catch { try{const st=statSync(join(Q,`${rid}.claim`));if(Date.now()-st.mtimeMs>120000&&!existsSync(join(Q,`${rid}.resp.json`))){unlinkSync(join(Q,`${rid}.claim`));closeSync(openSync(join(Q,`${rid}.claim`),'wx'));}else continue;}catch{continue;} }
    console.log('ID', rid, 'SESSION', d.sessionId ?? '(none)');
    if (d.fresh) console.log('FRESH(前缀未命中:这条要在新的 agent 会话里答,不要沿用旧上下文)');
    const tools = d.request?.tools ?? [];
    const tf = join(HOME, 'tools.seen.json');
    const seenT: Record<string, string> = existsSync(tf) ? JSON.parse(readFileSync(tf, 'utf8')) : {};
    const cur: Record<string, string> = {};
    for (const t of tools) cur[(t.function ?? t).name] = md5(JSON.stringify(sortKeys(t)));
    const diff = tools.filter((t: any) => seenT[(t.function ?? t).name] !== cur[(t.function ?? t).name]);
    const removed = Object.keys(seenT).filter(n => !(n in cur));
    if (tools.length && !diff.length && !removed.length) console.log('TOOLS(未变化,同上轮,回调方式不变)');
    else if (Object.keys(seenT).length && (diff.length || removed.length))
      console.log(`TOOLS差异: 新增/变更${JSON.stringify(diff.map((t: any) => (t.function ?? t).name))} 移除${JSON.stringify(removed)}`);
    writeFileSync(tf, JSON.stringify(cur));
    if (diff.length) {
      console.log('TOOLS(客户端工具,需要时用 agent-answer toolcall <id> <name> <json参数> 回调,不要用自己的工具代替):');
      for (const t of diff) { const fn = t.function ?? t;
        console.log('-', fn.name, String(fn.description ?? '').slice(0, 120), 'params:', JSON.stringify(fn.parameters?.properties ?? {}).slice(0, 300)); }
    }
    let nw = 0;
    for (const m of msgs) {
      const c = textOf(m.content);
      const h = md5(String(m.role) + c);
      if (seen.has(h)) continue;
      seen.add(h); nw++;
      console.log(m.role, ':', c.slice(0, 30000));
    }
    if (nw === 0 && msgs.length) { const m = msgs[msgs.length - 1];
      console.log('(历史已缓存，仅重复最后一条)', m.role, ':', textOf(m.content).slice(0, 30000)); }
    writeFileSync(SEEN, JSON.stringify([...seen].sort()));
    appendFileSync(join(HOME, 'agentline.jsonl'), JSON.stringify({ event: 'pick', id: rid, msgs: msgs.length, cache_new: nw, cache_hit: msgs.length - nw, seen: seen.size, ts: Math.round(Date.now()) / 1000 }) + '\n');
    process.exit(0);
  }
  await new Promise(r => setTimeout(r, 300));
}
console.log('TIMEOUT');
