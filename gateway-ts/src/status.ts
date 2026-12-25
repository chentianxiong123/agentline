// agentline status CLI:三网关 healthz + 队列积压,不起 web 面板。
const urls=[['客户端网关',process.env.AGENTLINE_CLIENT_URL||'http://192.168.123.1:8327'],['freepi网关',process.env.AGENTLINE_FREEPI_GW||'http://192.168.123.1:8328'],['华为rpc服务',process.env.AGENTLINE_RPC_URL||'http://192.168.31.253:8330'],['muse网关',process.env.AGENTLINE_MUSE_URL||'http://192.168.123.100:8317']];
for(const [n,u] of urls){try{const r=await fetch(u+'/healthz');console.log(n,u,await r.text());}catch(e){console.log(n,u,'DOWN',(e as Error).message);}}
