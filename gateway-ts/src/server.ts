import http from 'node:http';
import {QUEUE,TOKEN,PORT,TIMEOUT,type Req} from './config.ts'; import {log} from './log.ts';
import {extractImages} from './media.ts'; import {check as guardCheck} from './guard.ts';
import * as transport from './transport.ts'; import * as protocol from './protocol.ts'; import * as operators from './operators.ts'; import {SessionStore,sessionIdFromHeaders} from './session.ts'; import {MotherOperator} from './mother.ts'; import {parseRoutes,pickUpstream} from './client-gateway.ts'; const routes=parseRoutes(); const localSessions=new SessionStore(); const mother=new MotherOperator();
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
function json(res:http.ServerResponse,code:number,obj:unknown){const b=JSON.stringify(obj);
res.writeHead(code,{'Content-Type':'application/json','Content-Length':Buffer.byteLength(b)});res.end(b)}
const auth=(req:http.IncomingMessage)=>!TOKEN||req.headers.authorization==='Bearer '+TOKEN;
async function body(req:http.IncomingMessage){const cs:Buffer[]=[];let n=0;for await(const c of req){n+=(c as Buffer).length;if(n>8*1024*1024)throw new Error('body too large');cs.push(c as Buffer);}
return JSON.parse(Buffer.concat(cs).toString()||'{}')}
export function createServer(){return http.createServer(async(req,res)=>{try{await handle(req,res)}catch(e){console.error('server error',e);if(!res.headersSent)json(res,500,{error:{message:String(e),code:'internal_error'}});else res.end()}})}
async function handle(req:http.IncomingMessage,res:http.ServerResponse){const p=((req.url||'').split('?')[0]).replace(/\/$/,'')||'/';
if(req.method==='GET'&&(p==='/v1/models'||p==='/models')){if(!auth(req))return json(res,401,{error:{message:'unauthorized'}});
return json(res,200,{object:'list',data:[...((routes.size?[...routes.keys()]:[...operators.ROUTES.keys()]))].map(id=>({id,object:'model',owned_by:'agentline'}))})}
if(req.method==='GET'&&p==='/healthz')return json(res,200,{ok:true,sha:process.env.AGENTLINE_SHA||'unknown',uptime:Math.round(process.uptime())});
if(req.method==='POST'&&p==='/tool-call'){/* LAN bridge callback: freepi bridge sends no token, deveco sends token; chat endpoint stays authed */const b=await body(req);
const ops=[...new Set(operators.ROUTES.values())];const qs=(req.url.split('?')[1]||'');const qsid=new URLSearchParams(qs).get('s')||String(b.sessionID||'');/* RPC 线 callback 带 ?s=<网关session>,按它精确路由 */const op=(qsid?ops.find(o=>typeof (o as any).ownsSession==='function'&&(o as any).ownsSession(qsid)):undefined)||ops.find(o=>o instanceof operators.BridgeOperator)||ops.find(o=>o.toolCall);if(op?.toolCall){const r=await op.toolCall(String(b.name),b.arguments||{},b.sessionID);return json(res,200,{result:r})}
return json(res,404,{error:{message:'no bridge operator'}})}
if(req.method==='POST'&&p==='/text-partial'){const b=await body(req);for(const op of operators.ROUTES.values())if(op instanceof operators.BridgeOperator)op.pushText(String(b.delta||''));return json(res,200,{ok:true})}
if(req.method==='POST'&&p==='/reasoning-partial'){const b=await body(req);for(const op of operators.ROUTES.values())if(op instanceof operators.BridgeOperator)op.pushReasoning(String(b.delta||''));return json(res,200,{ok:true})}
if(req.method==='POST'&&p==='/batch-count'){/* LAN bridge callback, see tool-call */const b=await body(req);
for(const op of operators.ROUTES.values())if(op instanceof operators.BridgeOperator)op.setExpected(+b.count||0);
return json(res,200,{ok:true,sha:process.env.AGENTLINE_SHA||'unknown',uptime:Math.round(process.uptime())})}
if(req.method!=='POST'||!(p==='/v1/chat/completions'||p==='/chat/completions'))return json(res,404,{error:{message:'not found'}});
if(!auth(req))return json(res,401,{error:{message:'unauthorized'}});
const r=await body(req) as Req; transport.cleanupOld();
const headerSid=sessionIdFromHeaders(req.headers);
const upstream=pickUpstream(routes,r.model||'');if(!upstream&&routes.size)return json(res,400,{error:{message:'unknown model (not in AGENTLINE_ROUTES): '+(r.model||'(none)'),type:'unknown_model'}});const msAll=r.messages||[];const lastUser=[...msAll].reverse().find(m=>m.role==='user');const isSummary=msAll[0]?.role==='system'&&JSON.stringify(msAll[0].content||'').includes('You are a context summarization assistant.')&&/conversation to summarize|NEW conversation messages to incorporate|earlier context from an ongoing conversation/.test(JSON.stringify(lastUser?.content||''));if(isSummary){log('compaction-intercept',{model:r.model,msgs:msAll.length});const u={prompt_tokens:0,completion_tokens:0,total_tokens:0};if(r.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: '+JSON.stringify({id:'chatcmpl-compact',object:'chat.completion.chunk',created:0,model:r.model,choices:[{index:0,delta:{role:'assistant',content:''},finish_reason:null}]})+'\n\n');res.write('data: '+JSON.stringify({id:'chatcmpl-compact',object:'chat.completion.chunk',created:0,model:r.model,choices:[{index:0,delta:{},finish_reason:'stop'}],usage:u})+'\n\n');res.write('data: [DONE]\n\n');return res.end();}return json(res,200,{id:'chatcmpl-compact',object:'chat.completion',created:0,model:r.model,choices:[{index:0,message:{role:'assistant',content:''},finish_reason:'stop'}],usage:u});}if(upstream){const ms=msAll;
if(!headerSid)return json(res,400,{error:{message:'missing x-session-id header (strict mode)',type:'missing_session_id'}});const sid=localSessions.ensure(headerSid);
if(false)log('session-id-missing',{fallback:'fingerprint',sid,note:'only pi sessionAffinityFormat=openrouter sends x-session-id'});
mother.ensure(sid);const f=localSessions.fresh(sid,ms);log("local-inc",{sid,source:headerSid?'x-session-id':'fingerprint',total:ms.length,fresh:f.length});
const resp=await fetch(upstream+"/v1/chat/completions",{method:"POST",headers:{"Content-Type":"application/json","x-session-id":sid,authorization:req.headers.authorization||""},body:JSON.stringify({...r,messages:(()=>{const out=f.length?[...f]:ms.slice(-1);const sys=ms.find(m=>m.role==='system');if(sys&&/deepseek-v4|freepi/i.test(String(r.model||''))&&!out.includes(sys))out.unshift(sys);return out})()})});res.writeHead(resp.status,{"Content-Type":resp.headers.get("content-type")||"application/json"});if(resp.body){for await(const c of resp.body)res.write(c);}return res.end();}
const op=operators.route(r.model);extractImages(r,{inline:op instanceof operators.RpcOperator});
if(op.guard&&!guardCheck(r.messages||[]))return json(res,409,{error:{message:'cache miss: unknown session rejected',type:'cache_miss',code:'session_not_cached'}});
const rid=op.submit(r,headerSid); const t0=Date.now();res.on('close',()=>{if(!res.writableEnded)(op as any).abort?.(rid)});
log('req',{id:rid,model:r.model,sid:headerSid||'default',source:headerSid?'x-session-id':'none',msgs:(r.messages||[]).length,stream:!!r.stream,bytes:JSON.stringify(r).length});
if(r.stream){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
const send=(o:unknown)=>res.write('data: '+JSON.stringify(o)+'\n\n');
send(protocol.chunk(rid,r,{role:'assistant',content:''})); let sent=0; let sentR=0; let lastBeat=Date.now();
while(Date.now()-t0<TIMEOUT*1000){const rt=(op as any).partialReasoning?String((op as any).partialReasoning(rid)||''):'';if(rt.length>sentR){send(protocol.chunk(rid,r,{reasoning_content:rt.slice(sentR)}));sentR=rt.length;lastBeat=Date.now()}const txt=op.partial(rid);
if(txt.length>sent){send(protocol.chunk(rid,r,{content:txt.slice(sent)}));sent=txt.length}
const resp=op.poll(rid);
if(resp){if(resp.error){log('resp-error',{id:rid,wait_s:+((Date.now()-t0)/1000).toFixed(3),error:resp.error,stream:true});send({error:resp.error});res.end('data: [DONE]\n\n');return}const content=resp.content||'';
const fr=String(resp.reasoning_content||'');if(fr.length>sentR)send(protocol.chunk(rid,r,{reasoning_content:fr.slice(sentR)}));if(content.length>sent)send(protocol.chunk(rid,r,{content:content.slice(sent)}));
log('resp',{id:rid,wait_s:+((Date.now()-t0)/1000).toFixed(3),chars:content.length,stream:true});
if(resp.tool_calls)send(protocol.chunk(rid,r,{tool_calls:(resp.tool_calls as unknown[]).map((tc,i)=>({index:i,...(tc as object)}))}));
send(protocol.chunk(rid,r,{},resp.tool_calls?'tool_calls':'stop'));
if(r.stream_options?.include_usage!==false)send(protocol.usageChunk(rid,r,resp,op.profile));
res.end('data: [DONE]\n\n');return}
if(Date.now()-lastBeat>15000){send(protocol.chunk(rid,r,{content:''}));lastBeat=Date.now()} await sleep(50)}
send(protocol.chunk(rid,r,{},'stop'));res.end('data: [DONE]\n\n');return}
while(Date.now()-t0<TIMEOUT*1000){const resp=op.poll(rid);
if(resp){if(resp.error)return json(res,502,{error:resp.error});log('resp',{id:rid,wait_s:+((Date.now()-t0)/1000).toFixed(3),chars:(resp.content||'').length});
return json(res,200,protocol.completion(rid,r,resp,op.profile))}
await sleep(50)}
log('timeout',{id:rid});json(res,504,{error:{message:'agent timeout: request queued, agent not awake'}})}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){const srv=createServer();srv.listen(PORT,'0.0.0.0',()=>console.log('agentline gateway-ts on 0.0.0.0:'+PORT+', queue='+QUEUE));for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{srv.close(()=>process.exit(0));setTimeout(()=>process.exit(0),120000).unref()})}
