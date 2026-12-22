// 客户端网关(唯一):剥增量+绑session后按模型分发到上游适配器。
// AGENTLINE_ROUTES=model=url,model2=url2;未配则回退 AGENTLINE_UPSTREAM 单上游。
export function parseRoutes(env:NodeJS.ProcessEnv=process.env):Map<string,string>{
  const m=new Map<string,string>();
  for(const part of (env.AGENTLINE_ROUTES||'').split(',')){const i=part.indexOf('=');if(i>0)m.set(part.slice(0,i).trim(),part.slice(i+1).trim());}
  if(!m.size&&env.AGENTLINE_UPSTREAM)m.set('*',env.AGENTLINE_UPSTREAM);
  return m;}
export function pickUpstream(routes:Map<string,string>,model:string):string|undefined{
  return routes.get(model)||routes.get('*');}
