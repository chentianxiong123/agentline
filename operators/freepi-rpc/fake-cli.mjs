/* 假 CLI:严格按 pi RPC 协议说话,用于网关集成测试(不需要 free-pi、不花额度)。
 * - 收 /agentline-setup {callback,tools,system} -> 记下 callback(模拟插件)
 * - 收普通 prompt:若有 TOOLCALL:name:{json} 就"调工具"(POST callback),把结果写进回复
 * - 输出 message_update(text_delta) 与 agent_end(messages=[assistant]),与真 CLI 一致
 */
let callback = '', buf = '', level = '';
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
      const r = await fetch(callback, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: m[1], arguments: JSON.parse(m[2]) }) });
      result = String((await r.json()).result ?? '');
    } catch (e) { result = 'ERR:' + e.message; }
    reply = '工具返回=' + result;
  } else reply = 'ECHO:' + message + (images?.length ? '|IMG' + images.length : '') + (level ? '|LVL:' + level : '');
  text(reply);
  out({ type: 'message_end' });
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
    if (ev.type === 'prompt' && String(ev.message).startsWith('/agentline-setup ')) {
      try { callback = JSON.parse(String(ev.message).slice('/agentline-setup '.length)).callback || callback; } catch {}
      out({ type: 'response', id: ev.id, command: 'prompt', success: true, data: { disposition: 'handled' } });
    } else if (ev.type === 'prompt') run(ev.id, String(ev.message), ev.images);
    else if (ev.type === 'abort') out({ type: 'agent_end', messages: [{ role: 'assistant', content: [], errorMessage: 'aborted' }] });
  }
});
