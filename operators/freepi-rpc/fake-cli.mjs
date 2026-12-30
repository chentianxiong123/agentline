/* 假 CLI:严格按 pi RPC 协议说话,用于网关集成测试(不需要 free-pi、不花额度)。
 * - 收 /agentline-setup {callback,tools,system} -> 记下 callback(模拟插件)
 * - 收普通 prompt:若有 TOOLCALL:name:{json} 就"调工具"(POST callback),把结果写进回复
 * - 输出 message_update(text_delta) 与 agent_end(messages=[assistant]),与真 CLI 一致
 */
let callback = '', buf = '', level = '', entries = [], lastReply = '';
const mi = process.argv.indexOf('--model'); let model = mi >= 0 ? String(process.argv[mi + 1] || '') : 'ling-3.1-flash';
const AVAILABLE = ['ling-3.1-flash', 'deepseek-v4.1-flash', 'glm-5.3-flash', 'particle', 'freepi', 'deepseek-v4-flash'].map(id => ({ id, provider: 'free-pi', name: id }));
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const text = (d) => out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: d } });
async function run(id, message, images) {
  out({ type: 'response', id, command: 'prompt', success: true, data: { disposition: 'started' } });
  out({ type: 'agent_start' }); out({ type: 'turn_start' }); out({ type: 'message_start' });
  const m = message.match(/TOOLCALL:([a-zA-Z_]+):(\{.*?\})/);
  let reply;
  if (m) {
    text('想用工具。');
    let result;
    try {
      const r = await fetch(callback, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.AGENTLINE_TOKEN ? { authorization: 'Bearer ' + process.env.AGENTLINE_TOKEN } : {}) }, body: JSON.stringify({ name: m[1], arguments: JSON.parse(m[2]) }) });
      result = String((await r.json()).result ?? '');
    } catch (e) { result = 'ERR:' + e.message; }
    reply = '工具返回=' + result;
  } else if (/SHOWMODEL/.test(message)) reply = 'MODEL:' + model;
  else if (/SHOWARGS/.test(message)) reply = 'ARGS:' + JSON.stringify(process.argv.slice(2));
  else reply = 'ECHO:' + message + (images?.length ? '|IMG' + images.length : '') + (level ? '|LVL:' + level : '');
  text(reply);
  out({ type: 'message_end', message: { role: 'assistant', usage: { input: 10, output: 3, cacheRead: 5, cacheWrite: 2, reasoning: 1, totalTokens: 21 } } });
  entries.push({ id: 'e' + entries.length, role: 'user', text: message }, { id: 'e' + (entries.length + 1), role: 'assistant', text: reply });
  lastReply = reply;
  out({ type: 'agent_end', messages: [{ role: 'assistant', content: [{ type: 'text', text: reply }], stopReason: /LONGOUT/.test(message) ? 'length' : 'stop' }] });
  out({ type: 'agent_settled', messages: [{ role: 'assistant', content: [{ type: 'text', text: reply }] }] });
}
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let ev; try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type === 'set_thinking_level') { level = String(ev.level || ''); out({ type: 'response', id: ev.id, command: 'set_thinking_level', success: true }); continue }
    if (ev.type === 'get_available_models') { out({ type: 'response', id: ev.id, command: ev.type, success: true, data: { models: AVAILABLE } }); continue }
    if (ev.type === 'set_model') {
      const found = AVAILABLE.find(m => m.provider === ev.provider && m.id === ev.modelId);
      if (!found) out({ type: 'response', id: ev.id, command: ev.type, success: false, error: 'Model not found: ' + ev.provider + '/' + ev.modelId });
      else { model = found.id; out({ type: 'response', id: ev.id, command: ev.type, success: true, data: found }); }
      continue;
    }
    if (ev.type === 'prompt' && String(ev.message).startsWith('/agentline-setup ')) {
      try { callback = JSON.parse(String(ev.message).slice('/agentline-setup '.length)).callback || callback; } catch {}
      out({ type: 'response', id: ev.id, command: 'prompt', success: true, data: { disposition: 'handled' } });
    } else if (ev.type === 'prompt') run(ev.id, String(ev.message), ev.images);
    else if (ev.type === 'get_state') out({ type: 'response', id: ev.id, command: ev.type, success: true, data: { model: { id: model, provider: 'free-pi', name: model }, thinkingLevel: level || 'off', isStreaming: false, messageCount: entries.length, sessionId: 'fake-session' } });
    else if (ev.type === 'get_entries') {
      let es = entries;
      if (ev.since) { const i = entries.findIndex((e) => e.id === ev.since); es = i < 0 ? entries : entries.slice(i + 1) }
      out({ type: 'response', id: ev.id, command: ev.type, success: true, data: { entries: es, leafId: entries.length ? entries[entries.length - 1].id : null } });
    }
    else if (ev.type === 'get_last_assistant_text') out({ type: 'response', id: ev.id, command: ev.type, success: true, data: { text: lastReply } });
    else if (ev.type === 'get_session_stats') out({ type: 'response', id: ev.id, command: ev.type, success: true, data: { messages: entries.length } });
    else if (ev.type === 'compact') out({ type: 'response', id: ev.id, command: ev.type, success: true, data: { compacted: true } });
    else if (ev.type === 'new_session') out({ type: 'response', id: ev.id, command: ev.type, success: true, data: { ok: true } });
    else if (ev.id && ev.type !== 'prompt') out({ type: 'response', id: ev.id, command: ev.type, success: false, error: 'unknown command: ' + ev.type });
    else if (ev.type === 'abort') out({ type: 'agent_end', messages: [{ role: 'assistant', content: [], errorMessage: 'aborted' }] });
  }
});
