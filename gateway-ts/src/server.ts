import http from 'node:http';
import {QUEUE,TOKEN,PORT,LOGF,loadConfig,type Req} from './config.ts'; import {log} from './log.ts'; import {estimateUsage} from './usage.ts'; import crypto from 'node:crypto';
import {extractImages} from './media.ts'; import {check as guardCheck} from './guard.ts';
import * as transport from './transport.ts'; import * as protocol from './protocol.ts'; import * as operators from './operators.ts'; import {SessionStore,sessionIdFromHeaders,latestPrompt} from './session.ts'; import {MotherOperator} from './mother.ts'; import {parseRoutes,pickUpstream} from './client-gateway.ts'; const routes=parseRoutes(); const localSessions=new SessionStore('muse'); const mother=new MotherOperator();
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
function json(res:http.ServerResponse,code:number,obj:unknown){const b=JSON.stringify(obj);
res.writeHead(code,{'Content-Type':'application/json','Content-Length':Buffer.byteLength(b)});res.end(b)}
const auth=(req:http.IncomingMessage)=>!TOKEN||req.headers.authorization==='Bearer '+TOKEN;
async function body(req:http.IncomingMessage){const cs:Buffer[]=[];let n=0;const maxMB=loadConfig().max_body_mb??128;const maxB=maxMB*1024*1024;for await(const c of req){n+=(c as Buffer).length;if(n>maxB)throw new Error('body too large (max '+maxMB+'MB)');cs.push(c as Buffer);}
const o=JSON.parse(Buffer.concat(cs).toString()||'{}');if(o&&typeof o==='object')Object.defineProperty(o,'__bytes',{value:n,enumerable:false});return o}
/* 队列清理不再每请求扫目录(原来每条请求都 readdirSync 一次),改成启动+每 10 分钟 */
transport.cleanupOld(); setInterval(()=>{try{transport.cleanupOld()}catch{}},600000).unref?.();
export function createServer(){return http.createServer(async(req,res)=>{try{await handle(req,res)}catch(e){console.error('server error',e);if(!res.headersSent)json(res,500,{error:{message:String(e),code:'internal_error'}});else res.end()}})}
async function handle(req:http.IncomingMessage,res:http.ServerResponse){const p=((req.url||'').split('?')[0]).replace(/\/$/,'')||'/';
if(req.method==='GET'&&(p==='/v1/models'||p==='/models')){if(!auth(req))return json(res,401,{error:{message:'unauthorized'}});
return json(res,200,{object:'list',data:[...new Set([...operators.ROUTES.keys(),...routes.keys()])].filter(id=>id!=='*').map(id=>({id,object:'model',owned_by:'agentline'}))})}
if(req.method==='GET'&&p==='/healthz')return json(res,200,{ok:true,sha:process.env.AGENTLINE_SHA||'unknown',uptime:Math.round(process.uptime())});
if(req.method==='POST'&&p==='/tool-call'){/* 工具回调(局域网):必须带网关 token,否则任何人都能让 pi 执行命令 */if(!auth(req))return json(res,401,{error:{message:'unauthorized',type:'unauthorized'}});const b=await body(req);
const ops=[...new Set(operators.ROUTES.values())];const qs=(req.url.split('?')[1]||'');const qsid=new URLSearchParams(qs).get('s')||String(b.sessionID||'');/* 回调带 ?s=<网关session> 或 sessionID,按它精确路由 *//* 必须能对上具体会话才处理:否则伪造/过期的回调会挂 300s 占槽 */
const op=qsid?ops.find(o=>typeof (o as any).ownsSession==='function'&&(o as any).ownsSession(qsid)):undefined;if(op?.toolCall){const t0=Date.now();log('tool-call',{qsid,op:(op as any).constructor?.name||'',name:String(b.name),sessionID:String(b.sessionID||''),from:String(req.headers['x-agentline-session']||'')},'debug');
  try{const r=await op.toolCall(String(b.name),b.arguments||{},String(b.sessionID||qsid||''));log('tool-call-done',{qsid,ms:Date.now()-t0},'debug');return json(res,200,{result:r})}
  catch(e){log('tool-call-error',{qsid,ms:Date.now()-t0,error:String((e as Error).message||e)},'error');return json(res,502,{error:{message:String((e as Error).message||e)}})}}
log('tool-call-miss',{qsid,hasOp:!!op,hasToolCall:!!(op as any)?.toolCall,path:p},'warn');
return json(res,404,{error:{message:'no operator with toolCall'}})}
if(req.method==='POST'&&p==='/text-partial'){const b=await body(req);for(const op of new Set(operators.ROUTES.values()))if(op instanceof operators.BridgeOperator)(op as any).pushText(String(b.delta||''));return json(res,200,{ok:true})}
if(req.method==='POST'&&p==='/reasoning-partial'){const b=await body(req);for(const op of new Set(operators.ROUTES.values()))if(op instanceof operators.BridgeOperator)(op as any).pushReasoning(String(b.delta||''));return json(res,200,{ok:true})}
if(req.method==='POST'&&p==='/batch-count'){const b=await body(req);for(const op of new Set(operators.ROUTES.values()))if(op instanceof operators.BridgeOperator)(op as any).setExpected(+b.count||0);return json(res,200,{ok:true})}
if(req.method!=='POST'||!(p==='/v1/chat/completions'||p==='/chat/completions'))return json(res,404,{error:{message:'not found'}});
if(!auth(req))return json(res,401,{error:{message:'unauthorized'}});
const r=await body(req) as Req;
const headerSid=sessionIdFromHeaders(req.headers);
/* 混合模式:本地 ROUTES 有的模型就地跑 operator,否则按 AGENTLINE_ROUTES 转发(muse),都没有 400 */
const localOp=operators.ROUTES.get(String(r.model||''));
const upstream=localOp?undefined:pickUpstream(routes,r.model||'');
if(!localOp&&!upstream)return json(res,400,{error:{message:'unknown model: '+(r.model||'(none)'),type:'unknown_model'}});const msAll=r.messages||[];const lastUser=[...msAll].reverse().find(m=>m.role==='user');/* content 可能是字符串,也可能是 [{type:'text',text}] 数组(pi 的摘要请求就是数组);统一取文本,别用 String(数组) */
const flatText=(c:unknown)=>typeof c==='string'?c:Array.isArray(c)?c.map((x:any)=>typeof x==='string'?x:String(x?.text??x?.content??'')).join('\n'):String(c??'');
const sysText=flatText(msAll[0]?.content),lastText=flatText(lastUser?.content);const isSummary=msAll[0]?.role==='system'&&sysText.includes('You are a context summarization assistant.')&&/conversation to summarize|NEW conversation messages to incorporate|earlier context from an ongoing conversation/.test(lastText);if(isSummary){log('compaction-intercept',{model:r.model,msgs:msAll.length});const u={prompt_tokens:0,completion_tokens:0,total_tokens:0};if(r.stream){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: '+JSON.stringify({id:'chatcmpl-compact',object:'chat.completion.chunk',created:0,model:r.model,choices:[{index:0,delta:{role:'assistant',content:''},finish_reason:null}]})+'\n\n');res.write('data: '+JSON.stringify({id:'chatcmpl-compact',object:'chat.completion.chunk',created:0,model:r.model,choices:[{index:0,delta:{},finish_reason:'stop'}],usage:u})+'\n\n');res.write('data: [DONE]\n\n');return res.end();}return json(res,200,{id:'chatcmpl-compact',object:'chat.completion',created:0,model:r.model,choices:[{index:0,message:{role:'assistant',content:''},finish_reason:'stop'}],usage:u});}if(upstream){const ms=msAll;
if(!headerSid)return json(res,400,{error:{message:'missing x-session-id header (strict mode)',type:'missing_session_id'}});const sid=localSessions.ensure(headerSid);
mother.ensure(sid);const cp=localSessions.checkpoint(sid,ms);
const f=cp.state==='changed'?(()=>{const p=latestPrompt(ms,cp.state,cp.tail);return p?[p]:[]})():cp.tail;
const rid0=crypto.randomUUID().replace(/-/g,'').slice(0,16);
return relay(r,req.headers.authorization||'',res,upstream,sid,{...r,agentline_fresh:cp.state==='new'||undefined,messages:(()=>{const out=f.length?[...f]:ms.slice(-1);const sys=ms.find(m=>m.role==='system');if(sys&&/deepseek-v4|freepi/i.test(String(r.model||''))&&!out.includes(sys))out.unshift(sys);return out})()},rid0);}
const op=localOp||operators.route(r.model);extractImages(r,{inline:op instanceof operators.BridgeOperator||op instanceof operators.DevecoOperator});
if(op.guard&&!guardCheck(r.messages||[]))return json(res,409,{error:{message:'cache miss: unknown session rejected',type:'cache_miss',code:'session_not_cached'}});
const rid=op.submit(r,headerSid); const t0=Date.now();let closed=false;res.on('close',()=>{closed=true;if(!res.writableEnded)(op as any).abort?.(rid)});
log('req',{id:rid,model:r.model,sid:headerSid||'default',source:headerSid?'x-session-id':'none',msgs:(r.messages||[]).length,stream:!!r.stream,bytes:(r as any).__bytes??0});
if(r.stream){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
const send=(o:unknown)=>res.write('data: '+JSON.stringify(o)+'\n\n');
send(protocol.chunk(rid,r,{role:'assistant',content:''})); let sent=0; let sentR=0; let lastBeat=Date.now();
for(;;){if(closed)return;const rt=(op as any).partialReasoning?String((op as any).partialReasoning(rid)||''):'';if(rt.length>sentR){send(protocol.chunk(rid,r,{reasoning_content:rt.slice(sentR)}));sentR=rt.length;lastBeat=Date.now()}const txt=op.partial(rid);
if(txt.length>sent){send(protocol.chunk(rid,r,{content:txt.slice(sent)}));sent=txt.length}
const resp=op.poll(rid);
if(resp){if(resp.error){log('resp-error',{id:rid,wait_s:+((Date.now()-t0)/1000).toFixed(3),error:resp.error,stream:true},'error');send({error:resp.error});res.end('data: [DONE]\n\n');return}
/* 兜底:下游只写了 partial(流式预览)没写最终正文时,用 partial 文本当正文,别算成 0/1 token */
const content=resp.content||((op as any).partial?String((op as any).partial(rid)||''):'')||'';if(content)resp.content=content;
if(!content&&!resp.tool_calls&&!resp.reasoning_content){const e={message:'empty reply from agent',code:'empty_reply'};log('resp-error',{id:rid,error:e,stream:true},'error');send({error:e});res.end('data: [DONE]\n\n');return}
const fr=String(resp.reasoning_content||'');if(fr.length>sentR)send(protocol.chunk(rid,r,{reasoning_content:fr.slice(sentR)}));if(content.length>sent)send(protocol.chunk(rid,r,{content:content.slice(sent)}));
log('resp',{id:rid,wait_s:+((Date.now()-t0)/1000).toFixed(3),chars:content.length,stream:true});
if(resp.tool_calls)send(protocol.chunk(rid,r,{tool_calls:(resp.tool_calls as unknown[]).map((tc,i)=>({index:i,...(tc as object)}))}));
send(protocol.chunk(rid,r,{},resp.tool_calls?'tool_calls':resp.finish==='length'?'length':'stop'));
if(r.stream_options?.include_usage!==false)send(protocol.usageChunk(rid,r,resp,op.profile));
res.end('data: [DONE]\n\n');return}
if(Date.now()-lastBeat>15000){send(protocol.chunk(rid,r,{content:''}));lastBeat=Date.now()} await sleep(50)}}
for(;;){if(closed)return;const resp=op.poll(rid);
if(resp){if(resp.error)return json(res,502,{error:resp.error});
const c2=resp.content||((op as any).partial?String((op as any).partial(rid)||''):'')||'';if(c2)resp.content=c2;
if(!c2&&!resp.tool_calls&&!resp.reasoning_content){const e={message:'empty reply from agent',code:'empty_reply'};log('resp-error',{id:rid,error:e},'error');return json(res,502,{error:e})}
log('resp',{id:rid,wait_s:+((Date.now()-t0)/1000).toFixed(3),chars:c2.length});
return json(res,200,protocol.completion(rid,r,resp,op.profile))}
await sleep(50)}}
/* 转发(muse 线):默认原样透传;配置 forward_usage=estimate 时把上游的 usage 换成网关的文本估算 */
async function relay(req:Req,auth:string,res:http.ServerResponse,upstream:string,sid:string,body:any,rid:string){
let r:Response;
try{r=await fetch(upstream+"/v1/chat/completions",{method:"POST",headers:{"Content-Type":"application/json","x-session-id":sid,authorization:auth},body:JSON.stringify(body)});}catch(e){log("upstream-error",{upstream,error:String((e as Error).message||e)},'error');return json(res,502,{error:{message:"upstream unreachable: "+String((e as Error).message||e),type:"upstream_error"}})}
const ct=r.headers.get("content-type")||"application/json";
const mode=loadConfig().forward_usage||"upstream";
if(mode!=="estimate"||!r.body){res.writeHead(r.status,{"Content-Type":ct});try{if(r.body)for await(const c of r.body)if(!res.writableEnded)res.write(c)}catch{/* 客户端断开 */}return res.end()}
const wantUsage=req.stream_options?.include_usage!==false;
if(!ct.includes("text/event-stream")){const txt=await r.text();let j:any;try{j=JSON.parse(txt)}catch{res.writeHead(r.status,{"Content-Type":ct});return res.end(txt)}
if(j&&typeof j==="object")j.usage=estimateUsage(req,String(j.choices?.[0]?.message?.content||""));res.writeHead(r.status,{"Content-Type":ct});return res.end(JSON.stringify(j))}
res.writeHead(r.status,{"Content-Type":ct,"Cache-Control":"no-cache"});
const dec=new TextDecoder();let buf="",out="",seen=false;
try{for await(const c of r.body as any){buf+=dec.decode(c,{stream:true});let i;
while((i=buf.indexOf("\n\n"))>=0){const frame=buf.slice(0,i);buf=buf.slice(i+2);
if(!frame.startsWith("data: ")){res.write(frame+"\n\n");continue}
const d=frame.slice(6).trim();
if(d==="[DONE]"){if(!seen&&wantUsage)res.write("data: "+JSON.stringify({id:"chatcmpl-"+rid,object:"chat.completion.chunk",created:Math.floor(Date.now()/1000),model:req.model,choices:[],usage:estimateUsage(req,out)})+"\n\n");res.write("data: [DONE]\n\n");continue}
try{const j:any=JSON.parse(d);const ch=j.choices?.[0]?.delta;if(ch&&ch.content)out+=ch.content;
if(j.usage){j.usage=estimateUsage(req,out);seen=true}res.write("data: "+JSON.stringify(j)+"\n\n")}catch{res.write(frame+"\n\n")}}}}catch{/* 客户端断开或上游中止,正常结束 */}
return res.end()}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){const srv=createServer();srv.listen(PORT,'0.0.0.0',()=>{console.log('agentline gateway-ts on 0.0.0.0:'+PORT+', queue='+QUEUE);log('start',{port:PORT,pid:process.pid,models:[...operators.ROUTES.keys()],logf:LOGF})});for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{/* 退出前让各线释放会话(插件服务侧 close),否则 freepi 槽位要等 idle_min */for(const op of new Set(operators.ROUTES.values()))try{(op as any).close?.()}catch{};srv.close(()=>process.exit(0));setTimeout(()=>process.exit(0),120000).unref()})}
