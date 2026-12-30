import crypto from 'node:crypto';
import {SessionStore,latestPrompt} from './session.ts';
import type {RpcRoute,Req,Resp} from './config.ts';
/* RPC 线(服务版):网关 -> HTTP/SSE -> 华为机 agentline-rpc 服务 -> free-pi-cli(FREEPI_RPC=1)。
 * 进程池/槽位/空闲回收都在服务里;网关只负责:
 *   - 按 session 增量算 prompt(新会话/服务换过进程时改发整段历史,gen 对不上就发 history)
 *   - SSE 增量转 partial,agent_end 结果转 done
 *   - 工具回调:服务里插件的代理工具 POST 网关 /tool-call?s=<session>,这里推 tool_calls 给 pi,
 *     结果回程 resolve,模型在同一轮继续
 * 地址/callback/额度全在 agentline.config.json,代码里不留死地址。 */
type Slot={resolve:(s:string)=>void;sid?:string;tcId?:string};
/* pi 的 usage:{input,output,cacheRead,cacheWrite,reasoning,totalTokens} -> OpenAI 形状 */
export function mapUsage(u:any){if(!u)return undefined;const inp=Number(u.input||0),cr=Number(u.cacheRead||0),cw=Number(u.cacheWrite||0),out=Number(u.output||0),rs=Number(u.reasoning||0);
/* OpenAI 协议:total_tokens = prompt_tokens + completion_tokens;reasoning 属于输出 */
const prompt=inp+cr+cw,completion=out+rs;
return{prompt_tokens:prompt,completion_tokens:completion,total_tokens:prompt+completion,
prompt_tokens_details:{cached_tokens:cr},completion_tokens_details:{reasoning_tokens:rs}}}
export class RpcOperator{guard=false;cfg:RpcRoute;profile;
done=new Map<string,Resp>();batches=new Map<string,{batch:unknown[];batchT:number}>();pending=new Map<string,Slot>();pendingSid=new Map<string,string>();ridSid=new Map<string,string>();expected=0;
sb(sid:string){let e=this.batches.get(sid);if(!e){e={batch:[],batchT:0};this.batches.set(sid,e)}return e}
sessions:SessionStore;alias=new Map<string,string>();curRid=new Map<string,string>();gen=new Map<string,number>();
textPartial=new Map<string,string>();reasoning=new Map<string,string>();ctx=new Map<string,{sid:string;msgs:any[];prompt:string;lvl:string;model:string;req:Req}>();
constructor(cfg:RpcRoute){this.cfg=cfg;this.sessions=new SessionStore(cfg.ledger||((cfg.models||[])[0]||'').split('/')[0]||'rpc');this.profile={platform_tokens:cfg.platform_tokens??12000,growth:true,mode:cfg.real_usage?'real':(cfg.usage_mode||'fake')}}
partial(rid:string){return this.textPartial.get(rid)||''}
partialReasoning(rid:string){return this.reasoning.get(rid)||''}
finalRid(rid:string){let cur=rid;const seen=new Set<string>([cur]);while(this.alias.has(cur)){const nx=this.alias.get(cur)!;if(seen.has(nx))break;seen.add(nx);cur=nx}return cur}
ownsSession(sid:string){return this.curRid.has(sid)}
/* callback 带 ?s=<网关session>:插件回调 /tool-call 时靠它路由回本 session */
cb(sid:string){const c=this.cfg.callback||'';return c?c+(c.includes('?')?'&':'?')+'s='+encodeURIComponent(sid):''}
base(){return (this.cfg.url||'').replace(/\/$/,'')}
headers(){return {'Content-Type':'application/json',...(process.env.AGENTLINE_TOKEN?{authorization:'Bearer '+process.env.AGENTLINE_TOKEN}:{})}}
promptOf(msgs:any[]){const parts=(c:unknown)=>Array.isArray(c)?(c as any[]).map(x=>String(x?.text||'')).join('\n'):String(c||'');
return msgs.map(m=>parts(m.content)).filter(Boolean).join('\n')}
historyOf(msgs:any[]){const MAXH=200000;const s=msgs.filter(m=>m.role!=='system').map(m=>{
if(m.role==='tool'){const t=this.promptOf([m]);return t?`[tool result]\n`+t:''}
const t=this.promptOf([m]);const tcs=((m as any).tool_calls||[]).map((tc:any)=>`[tool call ${tc?.function?.name}] ${tc?.function?.arguments}`);
return [t?`[${m.role}]\n`+t:'',...tcs].filter(Boolean).join('\n')}).filter(Boolean).join('\n\n');
return s.length>MAXH?'…(更早的历史已省略)…\n'+s.slice(-MAXH):s}
systemOf(msgs:any[]){return msgs.filter(m=>m.role==='system').map(m=>this.promptOf([m])).filter(Boolean).join('\n\n')}
/* ---------- 提交 ---------- */
submit(req:Req,sessionId?:string){const rid=crypto.randomUUID().replace(/-/g,'').slice(0,16);const msgs=req.messages||[];let orphan=false;
/* 工具结果回程:不新开 prompt,resolve 插件里等待的代理工具,模型在服务侧同一轮继续 */
if(msgs.length&&msgs[msgs.length-1].role==='tool'){/* 只看尾部连续的新工具结果(全历史旧 tool 消息会误触发 fallback,把旧结果当新结果) */const tail:any[]=[];for(let i=msgs.length-1;i>=0&&msgs[i].role==='tool';i--)tail.unshift(msgs[i]);let resolved=0;for(const m of tail){const id=(m as any).tool_call_id;const slot=id&&this.pending.get(id);
if(slot){slot.resolve(String(m.content||''));this.pending.delete(id);this.pendingSid.delete(id);resolved++}
else for(const [k,v] of this.pending){if(!sessionId||!this.pendingSid.get(k)||this.pendingSid.get(k)===sessionId){v.resolve(String(m.content||''));this.pending.delete(k);this.pendingSid.delete(k);resolved++;break}}}
if(resolved){const pr=sessionId?this.curRid.get(sessionId):[...this.curRid.values()][0];if(pr)this.alias.set(pr,rid);this.curRid.set(sessionId||pr||rid,rid);const rsid=sessionId||pr||'';if(rsid)this.ridSid.set(rid,rsid);return rid}
/* 孤儿工具结果(没有 pending 可交:上一轮出错后客户端重试,或网关重启):不报错,按普通续聊让模型基于已有会话继续 */
orphan=true}
const sid=sessionId?this.sessions.ensure(sessionId):this.sessions.resolve(msgs);
const cp=this.sessions.checkpoint(sid,msgs);
const picked=latestPrompt(msgs,cp.state,cp.tail);
/* 孤儿工具结果:没有 pending 可交,就把工具结果本身作为续聊内容发给下游(下游自己会话里也已有这份结果) */
const orphanPrompt=this.promptOf(msgs.filter(m=>m.role==='tool').slice(-8).map(m=>({content:'[tool result]\n'+(this.promptOf([m])||'')})));
const prompt=orphan?(orphanPrompt||'继续'):(picked?this.promptOf([picked]):this.promptOf([msgs[msgs.length-1]]));
this.curRid.set(sid,rid);if(sessionId)this.curRid.set(sessionId,rid);this.ridSid.set(rid,sid);this.textPartial.delete(rid);this.reasoning.delete(rid);
const lvl=String((req as any).reasoning_effort||(req as any).reasoning?.effort||(req as any).thinking_level||'');
const model=this.hostModel(req.model);this.ctx.set(rid,{sid,msgs,prompt,lvl,model,req});this.run(sid,rid);return rid}
/* 网关模型名 -> 宿主模型 id:默认去掉 freepi/ 前缀,旧名用配置 model_map 映射 */
hostModel(model?:string){const m=String(model||'');return m?(this.cfg.model_map?.[m]||m.replace(/^freepi\//,'')):''}
/* SSE 消费:delta/thinking 累 partial,done 落结果 */
async run(sid:string,rid:string){const fin=()=>this.finalRid(rid);
const c=this.ctx.get(rid);if(!c){this.done.set(fin(),{content:'',error:{message:'rpc: lost request context',code:'freepi_error'}});return}
/* 历史很大(最多20万字符):只有服务那边换过进程(gen 不匹配)才需要整段 history。
   先轻量 GET /session 拿服务的当前 gen;相等就不序列化/不传 history;探测失败按旧行为带全量 */
let svcGen:number|undefined,svcResumable=false;try{const pr=await fetch(this.base()+'/session',{headers:this.headers(),});
  if(pr.ok){const pj:any=await pr.json();const me=Array.isArray(pj?.sessions)?pj.sessions.find((x:any)=>x.session===sid):undefined;if(me&&me.gen!==undefined)svcGen=Number(me.gen);if(me&&me.resumed)svcResumable=true;if(Array.isArray(pj?.resumable)&&pj.resumable.includes(sid))svcResumable=true}}catch{}
const storedGen=this.gen.get(sid)??-1;
if(svcGen!==undefined)this.gen.set(sid,svcGen);
/* 只有服务没有这个会话(全新/进程被回收)或服务 gen 变了(会话重建)才发整段 history;
   网关重启后 storedGen=-1 但服务会话还在 -> 视为热会话复用,不重发 history */
/* 服务会用 --session 恢复 pi 会话(pi 自己已有上下文)时不发 history 文本 */
const needHistory=!svcResumable&&(svcGen===undefined||(storedGen>=0&&svcGen!==storedGen));
const body:any={session:sid,id:rid,thinking:c.lvl,prompt:c.prompt,...(c.model?{model:c.model}:{}),gen:storedGen,tools:c.req.tools||[],system:this.systemOf(c.msgs),callback:this.cb(sid),images:c.req.images||[],stream:true};
if(needHistory)body.history=this.historyOf(c.msgs);
this.ctx.delete(rid);
try{const r=await fetch(this.base()+'/session/'+encodeURIComponent(sid)+'/prompt',{method:'POST',headers:this.headers(),body:JSON.stringify(body)});
if(!r.ok){const t=await r.text();this.done.set(fin(),{content:'',error:{message:`rpc_service_${r.status}: ${t.slice(0,300)}`,code:'freepi_error'}});return}
const dec=new TextDecoder();let buf='';
for await(const c of r.body as any){buf+=dec.decode(c,{stream:true});let i;
while((i=buf.indexOf('\n\n'))>=0){const ev=buf.slice(0,i);buf=buf.slice(i+2);if(!ev.startsWith('data: '))continue;let j:any;try{j=JSON.parse(ev.slice(6))}catch{continue}
if(j.gen!==undefined)this.gen.set(sid,Number(j.gen));
if(j.type==='delta')this.textPartial.set(rid,(this.textPartial.get(rid)||'')+String(j.text||''));
else if(j.type==='thinking')this.reasoning.set(rid,(this.reasoning.get(rid)||'')+String(j.text||''));
else if(j.type==='done'){const text=String(j.text||this.textPartial.get(rid)||''),reasoning=String(j.reasoning||this.reasoning.get(rid)||'');
const u=this.cfg.real_usage?mapUsage(j.usage):undefined;
this.done.set(fin(),j.error?{content:'',error:{message:String(j.error),code:'freepi_error'}}:{content:text,reasoning_content:(reasoning&&reasoning!==text)?reasoning:undefined,...(u?{usage:u}:{}),...(j.finish?{finish:String(j.finish)}:{})})}}}
if(!this.done.has(fin()))this.done.set(fin(),{content:'',error:{message:'rpc_service: stream closed without done',code:'freepi_error'}})}
catch(e){this.done.set(fin(),{content:'',error:{message:'rpc_service: '+String((e as Error).message||e),code:'freepi_error'}})}}
/* ---------- 工具回调(网关 /tool-call 调用) ---------- */
toolCall(name:string,args:unknown,sessionID?:string){return new Promise<string>((resolve,reject)=>{
const tc={id:'call_'+crypto.randomUUID().replace(/-/g,'').slice(0,12),type:'function',function:{name,arguments:JSON.stringify(args)}};
const key=sessionID||'';const b=this.sb(key);if(!b.batch.length)b.batchT=Date.now();b.batch.push(tc);if(sessionID)this.pendingSid.set(tc.id,sessionID);
this.pending.set(tc.id,{resolve:(s:string)=>{resolve(s)},sid:key,tcId:tc.id})})}
setExpected(n:number){this.expected=n}
poll(rid:string){const sid=this.ridSid.get(this.finalRid(rid))||this.ridSid.get(rid)||'';const bucket=this.batches.get(sid);if(bucket&&bucket.batch.length){const b=bucket.batch.splice(0);this.expected=0;if(!bucket.batch.length)this.batches.delete(sid);return{content:'',tool_calls:b}}
const fin=this.finalRid(rid);const v=this.done.get(fin)||this.done.get(rid);if(v){this.done.delete(fin);this.done.delete(rid);this.drop(rid);return v}return null}
drop(rid:string){const chain:string[]=[rid];let cur=rid;const seen=new Set<string>([cur]);while(this.alias.has(cur)){const nx=this.alias.get(cur)!;if(seen.has(nx))break;seen.add(nx);chain.push(nx);cur=nx}for(const k of chain){this.textPartial.delete(k);this.reasoning.delete(k);this.ridSid.delete(k);this.ctx.delete(k)}for(const[k,v]of[...this.alias])if(chain.includes(k)||chain.includes(v))this.alias.delete(k)}
abort(rid:string){const sid=[...this.curRid].find(([,r])=>r===rid||this.finalRid(r)===rid)?.[0];if(sid)this.batches.delete(sid);
if(sid)fetch(this.base()+'/session/'+encodeURIComponent(sid)+'/abort',{method:'POST',headers:this.headers()}).catch(()=>{})}
/* 收摊:让服务释放该 session 的 CLI 槽位 */
close(){for(const sid of this.curRid.keys())fetch(this.base()+'/session/'+encodeURIComponent(sid),{method:'DELETE',headers:this.headers()}).catch(()=>{})}}
