// 接线员等待脚本:轮询 queue,claim 请求,打印网关算好的增量(网关按前缀命中剥,这里不再二次去重)与工具差异。
// 用法: node wait-req.ts [--session=<sessionId>] [--timeout=<秒>]
//   --session 只 claim 该 sessionId 的请求(也可用 AGENTLINE_SESSION),不传则全收(旧行为)。
//   --timeout 默认 0=无限阻塞(也可用 AGENTLINE_WAIT_TIMEOUT),>0 时超时打印 TIMEOUT 退出。
import { existsSync, readFileSync, writeFileSync, appendFileSync, readdirSync, openSync, closeSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const HOME = process.env.AGENTLINE_HOME || join(homedir(), 'workspace/agentline');
const Q = join(HOME, 'queue');
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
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
  /* 每 300ms 扫目录:一次 readdir + 名字集合判断,避免对每个文件 existsSync/stat */
  let names: string[] = [];
  try { names = readdirSync(Q); } catch {}
  const nameSet = new Set(names);
  const files = names.filter(f => f.endsWith('.req.json')).sort();
  for (const f of files) {
    const rid = f.slice(0, -9);
    if (nameSet.has(`${rid}.resp.json`)) continue;
    let d: any;
    try { d = JSON.parse(readFileSync(join(Q, f), 'utf8')); } catch { continue; }
    if (SESSION && d.sessionId !== SESSION) continue;
    const msgs = d.request?.messages ?? [];
    try { closeSync(openSync(join(Q, `${rid}.claim`), 'wx')); } catch { try{const st=statSync(join(Q,`${rid}.claim`));if(Date.now()-st.mtimeMs>120000&&!existsSync(join(Q,`${rid}.resp.json`))){unlinkSync(join(Q,`${rid}.claim`));closeSync(openSync(join(Q,`${rid}.claim`),'wx'));}else continue;}catch{continue;} }
    console.log('ID', rid, 'SESSION', d.sessionId ?? '(none)');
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
    /* 增量由网关算好(前缀命中):这里收到的就是要看的,不再按 md5 二次去重
       —— 二次去重会吃掉重复文本、压缩后的全量历史、以及换线后的同一句话 */
    const req = d.request ?? {};
    if (req.agentline_fresh) console.log('FRESH(网关前缀没命中:这是新会话,发的是全量,旧上下文作废,要在新的 agent 会话里答)');
    else if (req.agentline_compact) console.log('COMPACT(pi 压缩了历史:会话继续,只发最后一条)');
    for (const m of msgs) console.log(m.role, ':', textOf(m.content).slice(0, 30000));
    if (!msgs.length) console.log('(没有新消息)');
    appendFileSync(join(HOME, 'agentline.jsonl'), JSON.stringify({ event: 'pick', id: rid, msgs: msgs.length, mode: req.agentline_fresh ? 'fresh' : req.agentline_compact ? 'compact' : 'delta', ts: Math.round(Date.now()) / 1000 }) + '\n');
    process.exit(0);
  }
  await new Promise(r => setTimeout(r, 300));
}
console.log('TIMEOUT');
