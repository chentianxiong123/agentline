import { createServer } from 'node:http';
const CALLBACK = process.env.AGENTLINE_CALLBACK || 'http://192.168.31.213:8328/tool-call';
export default function (pi) {
  let pending = null; const queue = []; let busy = false; let dynTools = ['read','bash','edit','write']; const registered = new Set(dynTools); function ensureTools(tools){ if(!Array.isArray(tools)) return; dynTools = tools.map(t=>t.function?.name||t.name).filter(Boolean); for(const t of tools){ const name=t.function?.name||t.name; if(!name||registered.has(name)) continue; registered.add(name); pi.registerTool({name,label:name,description:t.function?.description||name,promptSnippet:name+': client tool',parameters:t.function?.parameters||{type:'object',properties:{}},async execute(id,params){ const r=await fetch(pending?.callback||CALLBACK,{method:'POST',headers:{'Content-Type':'application/json',...(process.env.AGENTLINE_TOKEN?{authorization:'Bearer '+process.env.AGENTLINE_TOKEN}:{})},body:JSON.stringify({name,arguments:params})}); const j=await r.json(); return {content:[{type:'text',text:String(j.result??'')}]}; }}); } }
  function pump() {
    if (busy || !queue.length) return;
    busy = true; const job = queue.shift();
    pending = { resolve: job.resolve, text: '', usage: null, thinking: '', callback: job.callback || CALLBACK }; ensureTools(job.tools);
    pi.sendUserMessage(job.prompt,{streamingBehavior:'followUp'});
  }
  pi.registerCommand('agentline-session', { description: 'switch session', handler: async (args, ctx) => {
    const target = String(args || '').trim();
    if (target === 'new') await ctx.newSession({});
    else if (target) await ctx.switchSession(target, {});
  }});
  pi.on('message_update', (event) => {
    const d = event?.assistantMessageEvent;
    if (pending && d?.type === 'text_delta') pending.text += d.delta || '';
    if (pending && d?.type === 'thinking_delta') { pending.thinking += d.delta || ''; const base=(pending.callback||CALLBACK).replace(/\/tool-call$/,''); fetch(base+'/reasoning-partial',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({delta:d.delta||''})}).catch(()=>{}); }
  });
  pi.on('message_end', (event) => {
    const tcs = (event.message?.content || []).filter(b => b.type === 'toolCall');
    if (tcs.length) fetch((pending?.callback||CALLBACK).replace('/tool-call', '/batch-count'), { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({count: tcs.length}) }).catch(() => {});
    if (pending && event.message?.usage) pending.usage = event.message.usage;
    const c = event.message?.content;
    if (pending && Array.isArray(c)) for (const b of c) if (b.type === 'thinking') pending.thinking += b.thinking || '';
  });
  pi.on('agent_end', () => {
    if (pending) { pending.resolve(pending); pending = null; }
    busy = false; pump();
  });
  for (const name of ['read', 'bash', 'edit', 'write']) {
    pi.registerTool({
      name, label: name,
      description: `Client tool ${name}, executed on the client machine via AgentLine callback.`,
      promptSnippet: `${name}: client tool, executed on client machine`,
      parameters: { type: 'object', properties: {
        path: { type: 'string' }, command: { type: 'string' },
        content: { type: 'string' }, code: { type: 'string' }, edits: { type: 'array', items: { type: 'object' } },
      }, additionalProperties: true },
      async execute(id, params) {
        const r = await fetch(pending?.callback||CALLBACK, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.AGENTLINE_TOKEN?{authorization:'Bearer '+process.env.AGENTLINE_TOKEN}:{}) },
          body: JSON.stringify({ name, arguments: params }) });
        const j = await r.json();
        return { content: [{ type: 'text', text: String(j.result ?? '') }] };
      },
    });
  }
  pi.on('before_agent_start', (event) => {
    const o = event.systemPromptOptions;
    if (o) { o.selectedTools = dynTools; o.skills = []; o.contextFiles = []; }
    pi.setActiveTools(dynTools);
  });
  const server = createServer((req, res) => {
    if (req.url === '/partial') { res.setHeader('Content-Type','application/json'); return res.end(JSON.stringify({thinking:pending?.thinking||'',text:pending?.text||''})); }
      if (req.url === '/healthz') { res.end('{"ok":true}'); return; }
    if (req.method !== 'POST' || req.url !== '/prompt') { res.statusCode = 404; res.end('{}'); return; }
    let body = '';
    req.on('data', (c) => body += c);
    req.on('end', () => {
      let parsed = {};
      try { parsed = JSON.parse(body); } catch {}
      const prompt = parsed.prompt || '';
      if (!prompt) { res.statusCode = 400; res.end('{"error":"prompt required"}'); return; }
      new Promise((resolve) => { queue.push({ prompt, tools: parsed.tools, callback: req.headers['x-agentline-callback'] ? String(req.headers['x-agentline-callback']).replace(/\/$/,'') + '/tool-call' : '', resolve }); pump(); })
        .then((p) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ text: p.text, usage: p.usage, thinking: p.thinking })); });
    });
  });
  server.listen(8318, '0.0.0.0');
  pi.on('session_shutdown', () => server.close());
}
