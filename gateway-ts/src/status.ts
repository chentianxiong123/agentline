// agentline status CLI:网关进程 + 各线插件服务进程(术语见 docs/TERMS.md)。
import {loadConfig} from './config.ts';
const urls=[['网关进程',process.env.AGENTLINE_GW||'http://192.168.123.1:9400'],['插件服务·muse',process.env.AGENTLINE_MUSE_URL||'http://192.168.123.100:9401'],['插件服务·freepi',process.env.AGENTLINE_RPC_URL||'http://192.168.31.253:9402']];
const tok=process.env.AGENTLINE_TOKEN||'';
for(const [n,u] of urls){
  try{
    const r=await fetch(u+'/healthz');const t=(await r.text()).trim();let note='';
    try{const j:any=JSON.parse(t);if(j.slots!==undefined)note=` 会话 ${j.sessions}/${j.slots}`;if(j.callbacks!==undefined)note=` callbacks ${j.callbacks}`}catch{}
    console.log(n.padEnd(12),u,t,note);
    if(/:9402\b/.test(u)){
      try{
        const s=await fetch(u+'/status',{headers:tok?{authorization:'Bearer '+tok}:{}});const j:any=await s.json();
        for(const x of j.sessions||[])console.log('         ',String(x.sid).padEnd(24),'busy='+x.busy,'idle='+Math.round(x.idle_ms/1000)+'s','pid='+x.pid);
      }catch(e){console.log('         /status 不可用',(e as Error).message)}
    }
  }catch(e){console.log(n.padEnd(12),u,'DOWN',(e as Error).message)}
}
/* deveco 从配置里读 url/认证去探活(0.0.0.0 + Basic),不再写死;仓库占位 token 可回退环境变量 */
const dv=(loadConfig().deveco||[])[0] as any;
if(!dv){
  console.log('插件服务·deveco','(config 里没有 deveco 路由)');
}else{
  const u=String(dv.url||'').replace(/\/$/,'');
  const raw=String(dv.token||'');
  const dtoken=(raw&&raw!=='CHANGE_ME')?raw:(process.env.AGENTLINE_DEVECO_TOKEN||'');
  if(!dtoken){
    console.log('插件服务·deveco'.padEnd(12),u,'(未配置 token: 请用部署机配置或 AGENTLINE_DEVECO_TOKEN)');
  }else{
    const user=String(dv.user||process.env.AGENTLINE_DEVECO_USER||'agentline');
    const h:Record<string,string>={authorization:'Basic '+Buffer.from(user+':'+dtoken).toString('base64')};
    try{const r=await fetch(u+'/',{headers:h});console.log('插件服务·deveco'.padEnd(12),u,'HTTP '+r.status+(r.status===401?'(认证失败)':''))}
    catch(e){console.log('插件服务·deveco'.padEnd(12),u,'DOWN',(e as Error).message)}
  }
}
