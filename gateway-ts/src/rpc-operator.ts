import {spawn,ChildProcess} from 'node:child_process'; import crypto from 'node:crypto';
import {SessionStore} from './session.ts';
import type {RpcRoute,Req,Resp} from './config.ts';
/* RPC 线:每个 session 一条 ssh 常驻 free-pi-cli(FREEPI_RPC=1),无 tmux、无插件端口。
   网关 <-> CLI:stdin 写 JSON 命令,stdout 读事件流。
   客户端工具:每轮先发 `/agentline-setup {callback,tools}` 命令(pi 认斜杠命令,handled 不启动 turn),
   插件把工具注册成代理工具,execute 回调网关 /tool-call -> 网关推 tool_calls 给 pi ->
   pi 在自己机器执行 -> 结果回网关 -> 网关 resolve -> 插件返回给模型,模型继续同一轮。
   主机/命令/callback 全在 agentline.config.json,代码里不留死地址。 */
type Slot={resolve:(s:string)=>void};
export class RpcOperator{guard=false;cfg:RpcRoute;profile;
procs=new Map<string,ChildProcess>();done=new Map<string,Resp>();batch:unknown[]=[];pending=new Map<string,Slot>();batchT=0;expected=0;
pendingSid=new Map<string,string>();idle=new Map<string,NodeJS.Timeout>();sessions=new SessionStore();alias=new Map<string,string>();curRid=new Map<string,string>();setup=new Map<string,string>();
textPartial=new Map<string,string>();reasoning=new Map<string,string>();
constructor(cfg:RpcRoute){this.cfg=cfg;this.profile={platform_tokens:cfg.platform_tokens??12000,growth:true}}
partial(rid:string){return this.textPartial.get(rid)||''}
partialReasoning(rid:string){return this.reasoning.get(rid)||''}
finalRid(rid:string){return this.alias.get(rid)||rid}
/* ---------- 进程与 stdout ---------- */
/* ssh 留空 = 本地起进程(集成测试/假 CLI 用,不需要免密 ssh) */
spawnFor(){return this.cfg.ssh?spawn('ssh',[this.cfg.ssh,this.cfg.remote],{stdio:['pipe','pipe','pipe']}):spawn('bash',['-lc',this.cfg.remote],{stdio:['pipe','pipe','pipe']})}
ensure(sid:string){const old=this.procs.get(sid);if(old&&old.exitCode===null&&!old.killed)return old;
const p=this.spawnFor();this.procs.set(sid,p);this.setup.delete(sid);let buf='';
p.stdout!.on('data',(d:Buffer)=>{buf+=d.toString();let i;while((i=buf.indexOf('\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+1);this.handleLine(sid,line)}});
const drop=()=>{if(this.procs.get(sid)===p){this.procs.delete(sid);this.setup.delete(sid)}};
p.on('close',drop);p.on('error',drop);return p}
write(sid:string,obj:unknown){this.ensure(sid).stdin!.write(JSON.stringify(obj)+'\n');this.touch(sid)}
/* 空闲回收:CLI 每占一个 Freepi 会话槽位(账号上限 4),到点关 stdin 让 CLI 优雅退出释放槽位 */
touch(sid:string){const min=this.cfg.idle_min??10;clearTimeout(this.idle.get(sid));if(!min||min<0)return;
const t=setTimeout(()=>{const p=this.procs.get(sid);if(!p)return;try{p.stdin!.end()}catch{}this.procs.delete(sid);this.setup.delete(sid);this.idle.delete(sid)},min*60000);t.unref();this.idle.set(sid,t)}
handleLine(sid:string,line:string){if(!line.trim())return;let ev:any;try{ev=JSON.parse(line)}catch{return}
if(ev.type==='message_update'){const rid=this.curRid.get(sid);if(!rid)return;const e=ev.assistantMessageEvent;
if(e?.type==='text_delta')this.textPartial.set(rid,(this.textPartial.get(rid)||'')+e.delta);
if(e?.type==='thinking_delta')this.reasoning.set(rid,(this.reasoning.get(rid)||'')+e.delta)}
else if(ev.type==='agent_end'||ev.type==='agent_settled'){const rid=this.curRid.get(sid);if(!rid)return;
if(this.done.has(this.finalRid(rid)))return;/* agent_end 先到就算数,agent_settled 只在缺结果时兜底 */
const f=this.final(ev.messages);const text=f.text||this.textPartial.get(rid)||'',reasoning=f.reasoning||this.reasoning.get(rid)||'';
if(!text&&f.error){this.done.set(this.finalRid(rid),{content:'',error:{message:f.error,code:'freepi_error'}});this.touch(sid);return}
this.done.set(this.finalRid(rid),{content:text,reasoning_content:(reasoning&&reasoning!==text)?reasoning:undefined});this.touch(sid)}}
/* agent_end.messages 取最后一条 assistant:流式增量不保证有,这才是权威结果 */
final(msgs:any[]){const m=[...(msgs||[])].reverse().find((x:any)=>x?.role==='assistant');const parts=Array.isArray(m?.content)?m.content:[];
const join=(k:string)=>parts.filter((p:any)=>p?.type===k).map((p:any)=>p.text??p.thinking??'').join('');
return{text:join('text'),reasoning:join('thinking')||join('reasoning'),error:m?.errorMessage?String(m.errorMessage):''}}
/* ---------- 提交 ---------- */
promptOf(msgs:any[]){const parts=(c:unknown)=>Array.isArray(c)?(c as any[]).map(x=>String(x?.text||'')).join('\n'):String(c||'');
return msgs.map(m=>parts(m.content)).filter(Boolean).join('\n')}
submit(req:Req,sessionId?:string){const rid=crypto.randomUUID().replace(/-/g,'').slice(0,16);const msgs=req.messages||[];
/* 工具结果回程:不新开 prompt,resolve 插件里等待的代理工具,模型在 CLI 里继续同一轮 */
if(msgs.length&&msgs[msgs.length-1].role==='tool'){for(const m of msgs.filter(m=>m.role==='tool')){const id=(m as any).tool_call_id;const slot=id&&this.pending.get(id);
if(slot){slot.resolve(String(m.content||''));this.pending.delete(id)}
else for(const [k,v] of this.pending){if(!sessionId||!this.pendingSid.get(k)||this.pendingSid.get(k)===sessionId){v.resolve(String(m.content||''));this.pending.delete(k);this.pendingSid.delete(k);break}}}
const pr=sessionId?this.curRid.get(sessionId):[...this.curRid.values()][0];if(pr)this.alias.set(pr,rid);this.curRid.set(sessionId||pr||rid,rid);return rid}
const sid=sessionId?this.sessions.ensure(sessionId):this.sessions.resolve(msgs);
const fresh=this.sessions.fresh(sid,msgs).filter(m=>m.role==='user'||m.role==='system');
/* 新起的 CLI 没有历史:补全整段(user/assistant 文本),否则空闲回收后上下文断 */
const isNew=!this.procs.has(sid);
const history=msgs.filter(m=>m.role==='user'||m.role==='assistant').map(m=>{const t=this.promptOf([m]);return t?`[${m.role}]
`+t:''}).filter(Boolean).join('\n\n');
const prompt=isNew&&history?history:(fresh.length?this.promptOf(fresh):this.promptOf([msgs[msgs.length-1]]));
this.curRid.set(sid,rid);if(sessionId)this.curRid.set(sessionId,rid);this.textPartial.delete(rid);this.reasoning.delete(rid);
this.sendSetup(sid,req.tools,this.systemOf(msgs));this.write(sid,{id:rid,type:'prompt',message:prompt});return rid}
/* callback 带 ?s=<网关session>:插件回调 /tool-call 时靠它路由回本 session */
cb(sid:string){const c=this.cfg.callback||'';return c?c+(c.includes('?')?'&':'?')+'s='+encodeURIComponent(sid):''}
ownsSession(sid:string){return this.curRid.has(sid)}
/* 工具清单/callback 变了才重发 setup 命令,省一次往返 */
systemOf(msgs:any[]){const sys=msgs.find(m=>m.role==='system');return sys?this.promptOf([sys]):''}
sendSetup(sid:string,tools:unknown,system=''){const key=crypto.createHash('md5').update(JSON.stringify({c:this.cb(sid),t:tools||[],s:system})).digest('hex');
if(this.setup.get(sid)===key)return;
this.write(sid,{id:'setup-'+sid,type:'prompt',message:'/agentline-setup '+JSON.stringify({callback:this.cb(sid),tools:tools||[],system})});this.setup.set(sid,key)/*ensure() 起新进程时会清 setup,故写完再记 */}
/* ---------- 工具回调(网关 /tool-call 调用) ---------- */
toolCall(name:string,args:unknown,sessionID?:string){return new Promise<string>((resolve,reject)=>{
const tc={id:'call_'+crypto.randomUUID().replace(/-/g,'').slice(0,12),type:'function',function:{name,arguments:JSON.stringify(args)}};
if(!this.batch.length)this.batchT=Date.now();this.batch.push(tc);if(sessionID)this.pendingSid.set(tc.id,sessionID);
const t=setTimeout(()=>{this.pending.delete(tc.id);this.pendingSid.delete(tc.id);this.batch=this.batch.filter((x:any)=>x.id!==tc.id);reject(new Error('tool_call_timeout: '+name))},300000);t.unref();
this.pending.set(tc.id,{resolve:(s:string)=>{clearTimeout(t);resolve(s)}})})}
setExpected(n:number){this.expected=n}
poll(rid:string){if(this.batch.length){const b=this.batch.splice(0);this.expected=0;return{content:'',tool_calls:b}}
const fin=this.finalRid(rid);const v=this.done.get(fin);if(v){this.done.delete(fin);this.done.delete(rid);return v}return null}
/* 收摊:关 stdin 让 CLI 优雅退出,清计时器 */
close(){for(const t of this.idle.values())clearTimeout(t);this.idle.clear();for(const p of this.procs.values()){try{p.stdin!.end()}catch{}try{p.kill()}catch{}}this.procs.clear();this.setup.clear()}
abort(rid:string){this.batch=[];const sid=[...this.curRid].find(([,r])=>r===rid||this.finalRid(r)===rid)?.[0];
if(sid&&this.procs.has(sid))this.write(sid,{type:'abort'})}}