// agentline status CLI:单网关 + rpc 服务 + muse(远端),不起 web 面板。
const urls=[['网关',process.env.AGENTLINE_GW||'http://192.168.123.1:9400'],['华为rpc服务',process.env.AGENTLINE_RPC_URL||'http://192.168.31.253:9402'],['muse网关',process.env.AGENTLINE_MUSE_URL||'http://192.168.123.100:8317']];
const tok=process.env.AGENTLINE_TOKEN||'';
for(const [n,u] of urls){try{const r=await fetch(u+'/healthz');const t=(await r.text()).trim();let note='';
try{const j:any=JSON.parse(t);if(j.slots!==undefined)note=` 会话 ${j.sessions}/${j.slots}`;if(j.callbacks!==undefined)note=` callbacks ${j.callbacks}`}catch{}
console.log(n.padEnd(8),u,t,note);
if(/:9402\b/.test(u)){try{const s=await fetch(u+'/status',{headers:tok?{authorization:'Bearer '+tok}:{}});const j:any=await s.json();
for(const x of j.sessions||[])console.log('         ',String(x.sid).padEnd(24),'busy='+x.busy,'idle='+Math.round(x.idle_ms/1000)+'s','pid='+x.pid)}catch(e){console.log('         /status 不可用',(e as Error).message)}}
}catch(e){console.log(n.padEnd(8),u,'DOWN',(e as Error).message)}}
console.log('deveco serve  :9403 只在华为机 loopback,不对外');
