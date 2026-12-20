import { createServer } from 'node:http';
// AgentLine bridge: thin HTTP API inside free-pi process via ExtensionAPI.
export default function (pi) {
  let pending = null;
  const queue = [];
  let busy = false;
  function pump() {
    if (busy || !queue.length) return;
    busy = true;
    const job = queue.shift();
    pending = { resolve: job.resolve, text: '' };
    pi.sendUserMessage(job.prompt);
  }
  pi.on('message_update', (event) => {
    const d = event?.assistantMessageEvent;
    if (pending && d?.type === 'text_delta') pending.text += d.delta || '';
  });
  pi.on('agent_end', () => {
    if (pending) { pending.resolve(pending.text); pending = null; }
    busy = false; pump();
  });
  pi.on('before_agent_start', (event) => {
    const o = event.systemPromptOptions;
    if (o) { o.selectedTools = []; o.toolSnippets = {}; o.toolGuidelines = {}; }
    pi.setActiveTools([]);
  });
  const server = createServer((req, res) => {
    if (req.url === '/healthz') { res.end('{"ok":true}'); return; }
    if (req.method !== 'POST' || req.url !== '/prompt') { res.statusCode = 404; res.end('{}'); return; }
    let body = '';
    req.on('data', (c) => body += c);
    req.on('end', () => {
      let prompt = '';
      try { prompt = JSON.parse(body).prompt || ''; } catch {}
      if (!prompt) { res.statusCode = 400; res.end('{"error":"prompt required"}'); return; }
      new Promise((resolve) => { queue.push({ prompt, resolve }); pump(); })
        .then((text) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ text })); });
    });
  });
  server.listen(8318, '0.0.0.0');
  pi.on('session_shutdown', () => server.close());
}
