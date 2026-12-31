import fs from 'node:fs'; import crypto from 'node:crypto'; import path from 'node:path'; import http from 'node:http'; import https from 'node:https';
import {SessionStore,latestPrompt} from './session.ts';
/* pi 的 usage:{input,output,cacheRead,cacheWrite,reasoning} -> OpenAI 形状 */
export function mapUsage(u:any){if(!u)return undefined;const inp=Number(u.input||0),cr=Number(u.cacheRead||0),cw=Number(u.cacheWrite||0),out=Number(u.output||0),rs=Number(u.reasoning||0);
const prompt=inp+cr+cw,completion=out+rs;
return{prompt_tokens:prompt,completion_tokens:completion,total_tokens:prompt+completion,prompt_tokens_details:{cached_tokens:cr},completion_tokens_details:{reasoning_tokens:rs}}}
import * as transport from './transport.ts'; import type {Req,Resp} from './config.ts'; import type {Profile} from './usage.ts';
const DATA_DIR=process.env.AGENTLINE_DATA_DIR||'';const sesFile=DATA_DIR?path.join(DATA_DIR,'deveco.bindings.json'):'';const sentFile=DATA_DIR?path.join(DATA_DIR,'deveco.sent-sys.json'):'';function loadSes(){if(!sesFile)return new Map();try{return new Map(Object.entries(JSON.parse(fs.readFileSync(sesFile,'utf8'))))}catch{return new Map()}}function saveSes(m:Map<string,string>){if(!sesFile)return;try{fs.writeFileSync(sesFile,JSON.stringify(Object.fromEntries(m)))}catch{}}function loadSent(){if(!sentFile)return new Set<string>();try{return new Set<string>(JSON.parse(fs.readFileSync(sentFile,'utf8')))}catch{return new Set<string>()}}function saveSent(s:Set<string>){if(!sentFile)return;try{fs.writeFileSync(sentFile,JSON.stringify([...s]))}catch{}}
export interface Operator{guard:boolean;profile:Profile;submit(req:Req,sessionId?:string):string;poll(rid:string):Resp|null;partial(rid:string):string;toolCall?(name:string,args:unknown):Promise<string>}
export class QueueOperator implements Operator{guard=false;
profile={platform_tokens:+(process.env.AGENTLINE_PLATFORM_TOKENS||90000),growth:true};
/* 轮询每 50ms 一次:文件没变就别重读重解析(原来一次请求流式期间 ~600 次 readFileSync) */
_rc=new Map<string,{m:number;v:Resp}>();_pp=new Map<string,{m:number;v:string}>();
private capM<T>(m:Map<string,T>){if(m.size>200){const k=m.keys().next().value;if(k!==undefined)m.delete(k)}}
submit(req:Req,sessionId?:string){return transport.submit(req,sessionId)}
poll(rid:string){const f=transport.respPath(rid);try{const st=fs.statSync(f);const c=this._rc.get(rid);if(c&&c.m===st.mtimeMs)return c.v;
  const v=JSON.parse(fs.readFileSync(f,'utf8'));this._rc.set(rid,{m:st.mtimeMs,v});this.capM(this._rc);return v}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'){this._rc.delete(rid);return null}throw e}}
partial(rid:string){const f=transport.partialPath(rid);try{const st=fs.statSync(f);const c=this._pp.get(rid);if(c&&c.m===st.mtimeMs)return c.v;
  const v=fs.readFileSync(f,'utf8');this._pp.set(rid,{m:st.mtimeMs,v});this.capM(this._pp);return v}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'){this._pp.delete(rid);return ''}throw e}}}
type Slot={resolve:(s:string)=>void,sid?:string};
export function longFetch(url:string,headers:Record<string,string>,body:string):Promise<{ok:boolean,status:number,text:()=>Promise<string>,json:()=>Promise<any>}>{
return new Promise((resolve,reject)=>{const u=new URL(url);const lib=u.protocol==='https:'?https:http;
const req=lib.request(u,{method:'POST',headers:{...headers,'Content-Length':Buffer.byteLength(body)},timeout:0},res=>{const cs:Buffer[]=[];res.on('data',c=>cs.push(c));res.on('end',()=>{const text=Buffer.concat(cs).toString();resolve({ok:(res.statusCode||0)>=200&&(res.statusCode||0)<300,status:res.statusCode||0,text:async()=>text,json:async()=>JSON.parse(text)})})});
req.on('error',reject);req.end(body)})}

/* freepi TUI 桥:插件跑在官方 free-pi-cli(TUI)进程内,POST /prompt 喂进会话,广告/consent 照走 */
export class BridgeOperator implements Operator{guard=false;
profile={platform_tokens:12000,growth:true};
url:string;cbBase:string;tok:string;
done=new Map<string,Resp>();sessions=new SessionStore('freepi');batch:unknown[]=[];waiters:Slot[]=[];pending=new Map<string,Slot>();alias=new Map<string,string>();pendingRid='';pendingRidBySid=new Map<string,string>();batchT=0;expected=0;reasoning=new Map<string,string>();textPartial=new Map<string,string>();ridSid=new Map<string,string>();
cfgModelMap:Record<string,string>={};
constructor(c:string|{url:string;callback?:string;platform_tokens?:number;real_usage?:boolean;usage_mode?:'fake'|'estimate';model_map?:Record<string,string>}){
  const o=typeof c==='string'?{url:c}:c;
  this.cfgModelMap=(o as any).model_map||{};
  this.url=o.url.replace(/\/$/,'');this.cbBase=String(o.callback||process.env.AGENTLINE_CALLBACK_URL||'').replace(/\/$/,'');this.tok=process.env.AGENTLINE_TOKEN||'';
  this.profile={platform_tokens:(o as any).platform_tokens??12000,growth:true,mode:(o as any).real_usage?'real':((o as any).usage_mode||'fake')};}
svcKnown=new Map<string,string>();
/* alias 链(r1→r2→r3)追到底:多轮工具后最终答案要能被最新 rid 的 poll 拿到 */
finalRid(rid:string){let cur=rid;const seen=new Set<string>([cur]);while(this.alias.has(cur)){const nx=this.alias.get(cur)!;if(seen.has(nx))break;seen.add(nx);cur=nx}return cur}
cb(sid:string){if(!this.cbBase)return '';const base=this.cbBase.replace(/\/tool-call$/,'');return base+'/tool-call?s='+encodeURIComponent(sid)}
/* 网关模型名 -> 宿主模型 id:默认去掉 freepi/ 前缀,旧名用配置 model_map 映射 */
hostModel(model?:string){const m=String(model||'');return m?(this.cfgModelMap[m]||m.replace(/^freepi\//,'')):''}
historyOf(msgs:any[]){const MAXH=200000;const parts=(c:unknown)=>Array.isArray(c)?(c as any[]).map(x=>String(x?.text||'')).join('\n'):String(c||'');
const s=msgs.filter(m=>m.role!=='system').map(m=>{if(m.role==='tool'){const t=parts(m.content);return t?'[tool result]\n'+t:''}
const t=parts(m.content);const tcs=((m as any).tool_calls||[]).map((tc:any)=>`[tool call ${tc?.function?.name}] ${tc?.function?.arguments}`);
return [t?`[${m.role}]\n`+t:'',...tcs].filter(Boolean).join('\n')}).filter(Boolean).join('\n\n');
return s.length>MAXH?'…(更早的历史已省略)…\n'+s.slice(-MAXH):s}
partial(rid:string){return this.textPartial.get(rid)||''}
partialReasoning(rid:string){return this.reasoning.get(rid)||''}
pushText(delta:string){if(this.pendingRid&&delta)this.textPartial.set(this.pendingRid,(this.textPartial.get(this.pendingRid)||'')+delta)}
pushReasoning(delta:string){if(this.pendingRid&&delta)this.reasoning.set(this.pendingRid,(this.reasoning.get(this.pendingRid)||'')+delta)}
abort(rid?:string){this.batch=[];if(rid){const fin=this.finalRid(rid);this.done.delete(rid);this.done.delete(fin);this.textPartial.delete(rid);this.reasoning.delete(rid);
  const sid=this.ridSid.get(rid);
  /* 释放悬空的工具回调(否则插件那侧 fetch 永远挂着),不是超时:仅客户端 abort 时结束 */
  for(const[k,v]of this.pending){if(!sid||!v.sid||v.sid===sid){v.resolve('aborted by user');this.pending.delete(k)}}
  if(sid)void fetch(this.url+'/abort?s='+encodeURIComponent(sid),{method:'POST'}).catch(()=>{})}}
ownsSession(sid:string){return this.sessions.sessions.has(sid)}
submit(req:Req,sessionId?:string){const rid=crypto.randomUUID().replace(/-/g,'').slice(0,16);const msgs=req.messages||[];let orphan=false;
/* 工具结果回程:不新开 prompt,resolve 插件里等待的客户端工具,模型在同一轮继续。
 * pi 会把用户中途输入的 steer 消息追加在工具结果之后(同一条请求:…assistant(tool_calls),tool(结果),user(steer)),
 * 所以不能只看最后一条消息——先剥掉尾部 user 再收 tool(且必须紧跟带 tool_calls 的 assistant)。
 * 纯工具回程直接 return;带 steer 的继续走下面 prompt 路径(用户消息交给 TUI 排队)。 */
const pureTool=msgs.length>0&&msgs[msgs.length-1].role==='tool';
let ti=msgs.length-1;while(ti>=0&&msgs[ti].role==='user')ti--;
const tail:any[]=[];while(ti>=0&&msgs[ti].role==='tool'){tail.unshift(msgs[ti]);ti--}
const toolBatch=tail.length>0&&ti>=0&&msgs[ti].role==='assistant'&&Array.isArray((msgs[ti] as any).tool_calls)&&(msgs[ti] as any).tool_calls.length>0;
if(tail.length&&(pureTool||toolBatch)){
  let resolved=0;
  for(const m of tail){const id=(m as any).tool_call_id;const slot=id&&this.pending.get(id);if(slot){slot.resolve(String(m.content||''));this.pending.delete(id);resolved++}else{for(const[k,v]of this.pending){if(!v.sid||!sessionId||v.sid===sessionId){v.resolve(String(m.content||''));this.pending.delete(k);resolved++;break}}}}
  const pr=sessionId?this.pendingRidBySid.get(sessionId):this.pendingRid;
  if(pr)this.alias.set(pr,rid);
  if(sessionId){this.pendingRidBySid.set(sessionId,rid);this.ridSid.set(rid,sessionId)}
  if(pureTool){
    if(resolved>0)return rid;
    /* 孤儿工具结果(上一轮出错后 pi 重试/网关重启):没有 pending 可交 → 把工具结果内容当续聊 prompt 发给 TUI */
    orphan=true}}
const sid=sessionId?this.sessions.ensure(sessionId):this.sessions.resolve(msgs);
const cp=this.sessions.checkpoint(sid,msgs);
const picked=latestPrompt(msgs,cp.state,cp.tail);
const txtOf=(m:any)=>Array.isArray(m?.content)?(m.content as any[]).map((x:any)=>String(x?.text||'')).join('\n'):String(m?.content||'');
const prompt=orphan?(tail.map((m:any)=>'[tool result]\n'+txtOf(m)).join('\n')||'继续'):(picked?txtOf(picked):txtOf(msgs[msgs.length-1]));
this.pendingRid=rid;this.pendingRidBySid.set(sessionId||sid,rid);this.pendingRidBySid.set(sid,rid);this.ridSid.set(rid,sid);
this.textPartial.delete(rid);this.reasoning.delete(rid);
const cb=this.cb(sid);
const lvl=String((req as any).reasoning_effort||(req as any).reasoning?.effort||(req as any).thinking_level||'');
const model=this.hostModel(req.model);
const needHistory=!this.svcKnown.has(sid);
const body:any={session:sid,prompt,tools:req.tools||[],...(model?{model}:{}),...(lvl?{thinking:lvl}:{})};
if(needHistory)body.history=this.historyOf(msgs);
longFetch(this.url+'/prompt',{'Content-Type':'application/json',...(cb?{'x-agentline-callback':cb}:{})},JSON.stringify(body))
.then(async r=>{if(!r.ok)throw new Error('bridge_http_'+r.status+': '+(await r.text()));return r.json()})
.then((j:any)=>{const fin=this.finalRid(rid);
  if(j.session)this.svcKnown.set(sid,String(j.session));
  if(j.new&&needHistory){/* 插件新建了 CLI 会话:下一轮再带 history */this.svcKnown.delete(sid)}
  if(j.error){this.done.set(fin,{content:'',error:{message:String(j.error),code:'freepi_error'}});return}
  const resp:Resp={content:String(j.text||'')};
  if(j.thinking)resp.reasoning_content=String(j.thinking);
  if(!resp.content&&!resp.reasoning_content)resp.error={message:'empty reply from bridge agent',code:'empty_reply'};
  const u=j.usage?mapUsage(j.usage):undefined;if(u)resp.usage=u;
  if(j.finish)resp.finish=String(j.finish);
  this.done.set(fin,resp)})
.catch(e=>{this.done.set(this.alias.get(rid)||rid,{content:'',error:{message:String((e as Error).message||e),code:'bridge_error'}})});
return rid}
poll(rid:string){if(this.batch.length&&(this.expected>0&&this.batch.length>=this.expected||true)){const b=this.batch.splice(0);this.expected=0;return{content:'',tool_calls:b}}
const fin=this.finalRid(rid);const v=this.done.get(fin)||this.done.get(rid);if(v){this.done.delete(fin);this.done.delete(rid);return v}return null}
toolCall(name:string,args:unknown,sessionID?:string){return new Promise<string>((resolve)=>{
const tc={id:'call_'+crypto.randomUUID().replace(/-/g,'').slice(0,12),type:'function',function:{name,arguments:JSON.stringify(args)}};
if(!this.batch.length)this.batchT=Date.now();this.batch.push(tc);this.waiters.push({resolve});this.pending.set(tc.id,{resolve,sid:sessionID||''})})}
setExpected(n:number){this.expected=n}}

export class DevecoOperator implements Operator{guard=false;
profile={platform_tokens:21000,growth:true};
url:string;done=new Map<string,Resp>();sessions=new SessionStore('deveco');ses=loadSes();batch:unknown[]=[];waiters:Slot[]=[];pending=new Map<string,Slot>();alias=new Map<string,string>();pendingRid='';pendingRidBySid=new Map<string,string>();batchT=0;expected=0;sentSys=loadSent();sentSysBySid=new Map<string,string>();batches=new Map<string,{batch:unknown[],batchT:number}>();ridSid=new Map<string,string>();reasoning=new Map<string,string>();textPartial=new Map<string,string>();rParts=new Map<string,Map<string,string>>();tParts=new Map<string,Map<string,string>>();msgRole=new Map<string,string>();partType=new Map<string,string>();aborted=new Set<string>();activeBySid=new Map<string,string>();subCtl=new Map<string,AbortController>();partial(rid:string){return this.textPartial.get(rid)||''}partialReasoning(rid:string){return this.reasoning.get(rid)||''}setPart(kind:string,rid:string,pid:string,val:string,append:boolean){const store=kind==='reasoning'?this.rParts:this.tParts;let m=store.get(rid);if(!m){m=new Map();store.set(rid,m)}
  const tgt=kind==='reasoning'?this.reasoning:this.textPartial;const old=m.get(pid);
  /* 追加到当前最后一个 part 时直接 +=,不再每来一个 delta 就 join 整段(O(n^2) -> O(n)) */
  if(append&&old!==undefined){let last='';for(const k of m.keys())last=k;if(last===pid){m.set(pid,old+val);tgt.set(rid,(tgt.get(rid)||'')+val);return}}
  m.set(pid,append?((old||'')+val):val);
  let joined='';for(const v of m.values())joined+=v;tgt.set(rid,joined)}ownsSession(sessionID?:string){return !!sessionID&&[...this.ses.values()].includes(sessionID)}finalRid(rid:string){let cur=rid;while(this.alias.has(cur))cur=this.alias.get(cur)!;return cur}stopSubscribe(ses?:string){if(!ses)return;const c=this.subCtl.get(ses);if(c){c.abort();this.subCtl.delete(ses)}this.subscribed.delete(ses)}
abort(rid:string){const sid=this.ridSid.get(rid);const ses=sid?this.ses.get(sid):undefined;const fin=this.finalRid(rid);this.aborted.add(rid);this.aborted.add(fin);this.done.delete(rid);this.done.delete(fin);this.reasoning.delete(rid);this.reasoning.delete(fin);this.textPartial.delete(rid);this.textPartial.delete(fin);this.rParts.delete(rid);this.rParts.delete(fin);this.tParts.delete(rid);this.tParts.delete(fin);this.batch=[];if(sid){this.batches.delete(sid);if(this.activeBySid.get(sid)===rid||this.activeBySid.get(sid)===fin)this.activeBySid.delete(sid);for(const[k,v]of[...this.pendingRidBySid])if(v===rid||v===fin)this.pendingRidBySid.delete(k);for(const[id,slot]of[...this.pending])if(slot.sid===sid){slot.resolve('aborted by user');this.pending.delete(id)}}this.alias.delete(rid);this.ridSid.delete(rid);this.ridSid.delete(fin);if(this.pendingRid===rid||this.pendingRid===fin)this.pendingRid='';this.stopSubscribe(ses);/* 只发不等:abort 是尽力而为的通知,serve 忙时不返回也不能影响后续请求(2026-12-29:当成前置 await 把整个会话锁死 6x600s) */
if(ses)void fetch(this.url+'/session/'+ses+'/abort',{method:'POST',headers:{...(this.dauth?{authorization:this.dauth}:{})}}).catch(()=>{})}
subscribed=new Set<string>();
ownsSession(sid:string){return this.ses.has(sid)}
subscribe(ses:string,sid:string){if(this.subscribed.has(ses))return;this.subscribed.add(ses);const ctl=new AbortController();this.subCtl.set(ses,ctl);(async()=>{for(;;){try{const r=await fetch(this.url+'/event',{headers:{...(this.dauth?{authorization:this.dauth}:{})},signal:ctl.signal});if(!r.ok||!r.body)throw new Error('event_'+r.status);const dec=new TextDecoder();let buf='';for await(const c of r.body as any){buf=(buf+dec.decode(c,{stream:true})).replace(/\r\n/g,'\n');let i;while((i=buf.indexOf('\n\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+2);const dl=line.split('\n').find(x=>x.startsWith('data:'));if(!dl)continue;try{const ev=JSON.parse(dl.slice(5));const pr=ev.properties||{};const part=pr.part||{};const evSes=pr.sessionID||part.sessionID;if(evSes&&evSes!==ses)continue;const curRid=this.activeBySid.get(sid);if(!curRid||this.aborted.has(curRid))continue;if(ev.type==='message.updated'&&pr.info?.id&&pr.info?.role){this.msgRole.set(String(pr.info.id),String(pr.info.role));if(this.msgRole.size>5000)this.msgRole=new Map([...this.msgRole].slice(-2500))}const mid=String(pr.messageID||part.messageID||'');if(mid&&this.msgRole.get(mid)==='user')continue;if(part.id&&part.type){this.partType.set(String(part.id),String(part.type));if(this.partType.size>5000)this.partType=new Map([...this.partType].slice(-2500))}if(ev.type==='message.part.delta'){const d=String(pr.delta||'');const pid=String(pr.partID||part.id||'default');const pt=this.partType.get(pid);if(pr.field==='reasoning'||pt==='reasoning')this.setPart('reasoning',curRid,pid,d,true);else if(pr.field==='text'&&pt!=='tool')this.setPart('text',curRid,pid,d,true)}else if(ev.type==='message.part.updated'&&(part.type==='reasoning'||part.type==='text')&&part.text!=null)this.setPart(part.type,curRid,String(part.id||'default'),String(part.text),false)}catch{}}}}catch{if(ctl.signal.aborted)break}if(ctl.signal.aborted||!this.activeBySid.has(sid))break;await new Promise(r=>setTimeout(r,3000));if(ctl.signal.aborted||!this.activeBySid.has(sid))break}this.subscribed.delete(ses);if(this.subCtl.get(ses)===ctl)this.subCtl.delete(ses)})()}
constructor(c:string|{url:string;callback?:string;token?:string;agent?:string;usage_mode?:'fake'|'estimate'}){this.cfg=c as any;const o=typeof c==='string'?{url:c}:c;this.url=o.url.replace(/\/$/,'');this.cbBase=String(o.callback||process.env.AGENTLINE_CALLBACK_URL||'').replace(/\/$/,'');this.dtoken=(o.token&&o.token!=='CHANGE_ME'?o.token:process.env.AGENTLINE_DEVECO_TOKEN)||'';
/* deveco serve 用的是 HTTP Basic(DEVECO_SERVER_USERNAME/DEVECO_SERVER_PASSWORD),不是 Bearer */
this.dauth=this.dtoken?'Basic '+Buffer.from(String(o.user||process.env.AGENTLINE_DEVECO_USER||'agentline')+':'+this.dtoken).toString('base64'):'';this.dagent=o.agent||process.env.AGENTLINE_DEVECO_AGENT||'agentline';
/* deveco 的默认 model 解析不可靠(DevEco 换模型名后不指定 model 就 ProviderNoProvidersError),必须显式传 */
this.dprovider=String(o.provider||process.env.AGENTLINE_DEVECO_PROVIDER||'deveco');this.dmodel=String(o.model||process.env.AGENTLINE_DEVECO_MODEL||'');this.profile={platform_tokens:12000,growth:true,mode:(o as any).real_usage?'real':((o as any).usage_mode||'fake')}}
cfg:any;cbBase:string;dtoken:string;dauth:string;dagent:string;dprovider:string;dmodel:string;ridModel=new Map<string,string>();
submit(req:Req,sessionId?:string){const rid=crypto.randomUUID().replace(/-/g,'').slice(0,16);const msgs=req.messages||[];let orphan=false;
/* 线路配置的 model 优先(它才是 deveco 认识的 id);请求名只当别名,如 ...-1017 也能落到 1214 */
{const want=this.dmodel||String((req as any).model||'').replace(/^deveco\//,'');if(want)this.ridModel.set(rid,want)}
if(msgs.length&&msgs[msgs.length-1].role==='tool'){/* 只看尾部连续的新工具结果:全历史里有旧 tool 消息,旧 id 不在 pending 会误入 fallback 把最早一条旧结果当新结果发回(2026-12-28 实测工具结果卡死在旧输出) */const tail:any[]=[];for(let i=msgs.length-1;i>=0&&msgs[i].role==='tool';i--)tail.unshift(msgs[i]);let resolved=0;for(const m of tail){const id=(m as any).tool_call_id;const slot=id&&this.pending.get(id);if(slot){slot.resolve(String(m.content||''));this.pending.delete(id);resolved++}else{for(const[k,v]of[...this.pending]){if(!v.sid||!sessionId||v.sid===sessionId){v.resolve(String(m.content||''));this.pending.delete(k);resolved++;break}}}}
const pr=sessionId?this.pendingRidBySid.get(sessionId):this.pendingRid;if(pr&&!this.aborted.has(pr)){this.alias.set(pr,rid);const sid=this.ridSid.get(pr)||sessionId||'';if(sid){this.ridSid.set(rid,sid);this.activeBySid.set(sid,rid);this.pendingRidBySid.set(sid,rid);if(sessionId)this.pendingRidBySid.set(sessionId,rid)}this.pendingRid=rid;return rid}
if(resolved)return rid;
/* 孤儿工具结果(上一轮出错后客户端重试/网关重启):没有 pending 可交,按普通续聊让模型基于已有会话继续 */
orphan=true}
const sid=sessionId?this.sessions.ensure(sessionId):this.sessions.resolve(msgs);const cp=this.sessions.checkpoint(sid,msgs);const picked:any=latestPrompt(msgs,cp.state,cp.tail);const textOf=(m:any)=>Array.isArray(m?.content)?(m.content as any[]).map((x:any)=>String(x?.text||'')).join('\n'):String(m?.content||'');const orphanPrompt=msgs.filter(m=>m.role==='tool').slice(-8).map(m=>'[tool result]\n'+textOf(m)).join('\n');
const prompt=orphan?(orphanPrompt||'继续'):(picked?textOf(picked):(()=>{const last=msgs[msgs.length-1]?.content;return Array.isArray(last)?last.map((x:any)=>String(x?.text||'')).join('\n'):String(last||'')})());
const prev=this.activeBySid.get(sid);if(prev&&prev!==rid)this.abort(prev);
this.pendingRid=rid;this.pendingRidBySid.set(sessionId||sid,rid);this.pendingRidBySid.set(sid,rid);this.ridSid.set(rid,sid);this.activeBySid.set(sid,rid);
(async()=>{if(this.aborted.has(rid))return;
const sys=msgs.filter(m=>m.role==='system').map(m=>String(m.content||'')).join('\n');
for(let attempt=0;attempt<2;attempt++){const isNew=!this.ses.has(sid);let ses=this.ses.get(sid);
if(!ses){const r=await longFetch(this.url+'/session',{'x-agentline-callback':this.cbBase,'x-agentline-session':sid,'Content-Type':'application/json',...(this.dauth?{authorization:this.dauth}:{})},'{}');if(!r.ok)throw new Error('deveco_session_'+r.status);ses=(await r.json()).id;this.ses.set(sid,ses);saveSes(this.ses);this.sentSys.delete(sid);saveSent(this.sentSys)}
this.subscribe(ses,sid);
/* system:变了才重发(pi 会中途 patch 系统提示);新会话补全整段历史,进程/会话重建不丢上下文 */
const sysKey=sys?crypto.createHash('md5').update(sid+'#'+sys).digest('hex').slice(0,16):'';
const needSys=!!sys&&!this.sentSys.has(sysKey);
const history=isNew?msgs.filter(m=>m.role!=='system'&&m!==picked).map(m=>{const t=Array.isArray(m.content)?(m.content as any[]).map((x:any)=>String(x?.text||'')).join('\n'):String(m.content||'');
if(m.role==='tool')return t?'[tool result]\n'+t:'';const tcs=((m as any).tool_calls||[]).map((tc:any)=>`[tool call ${tc?.function?.name}] ${tc?.function?.arguments}`);
return [t?`[${m.role}]\n`+t:'',...tcs].filter(Boolean).join('\n')}).filter(Boolean).join('\n\n'):'';
const fullPrompt=[needSys?'[pi client system state]\n'+sys:'',history?history:'',prompt].filter(Boolean).join('\n\n');
if(needSys){for(const k of [...this.sentSys])if(k===sid||this.sentSysBySid.get(k)===sid)this.sentSys.delete(k);this.sentSys.add(sysKey);this.sentSysBySid.set(sysKey,sid);saveSent(this.sentSys)}
/* 图片:deveco 的 FilePart 收 {type:'file',mime,filename,url:data:...} */
const parts:any[]=[{type:'text',text:fullPrompt}];
for(const im of req.images||[]){const ext=(im.mimeType.split('/')[1]||'png').replace('jpeg','jpg');parts.push({type:'file',mime:im.mimeType,filename:'image.'+ext,url:`data:${im.mimeType};base64,${im.data}`})}
/* 工具回调地址:插件读不到 HTTP 头,只能随消息带过去;插件会在 messages.transform 里摘掉 */
const cbBase=String(this.cbBase).replace(/\/$/,'');
if(cbBase)parts.push({type:'text',text:'[agentline-callback] '+cbBase+'?s='+encodeURIComponent(sid)})
const r=await longFetch(this.url+'/session/'+ses+'/message',{'x-agentline-callback':this.cbBase,'x-agentline-session':sid,'Content-Type':'application/json',...(this.dauth?{authorization:this.dauth}:{})},JSON.stringify({agent:this.dagent,...(()=>{const m=this.ridModel.get(rid)||this.dmodel;return m?{model:{providerID:this.dprovider,modelID:m}}:{}})(),parts}));
if(r.status===404&&attempt===0){this.ses.delete(sid);saveSes(this.ses);this.stopSubscribe(ses);continue}
if(!r.ok)throw new Error('deveco_msg_'+r.status+': '+(await r.text()));const j=await r.json();
const text=(j.parts||[]).filter((x:any)=>x.type==='text').map((x:any)=>x.text).join('');const reasoning=(j.parts||[]).filter((x:any)=>x.type==='reasoning').map((x:any)=>x.text).join('');
if(this.aborted.has(rid))return;const fin=this.finalRid(rid);/* usage全假固定节奏,真usage不透传,见docs/USAGE.md */
/* deveco 的 info.tokens:{input,output,reasoning,cache:{read,write}} -> OpenAI 形状(仅 real_usage 时透传) */
const tk=(j as any).info&&(j as any).info.tokens;
const du=(()=>{if(!(this.cfg.real_usage&&tk))return undefined;const p=Number(tk.input||0)+Number(tk.cache?.read||0)+Number(tk.cache?.write||0);
const c=Number(tk.output||0)+Number(tk.reasoning||0);return{prompt_tokens:p,completion_tokens:c,total_tokens:p+c,
prompt_tokens_details:{cached_tokens:Number(tk.cache?.read||0)},completion_tokens_details:{reasoning_tokens:Number(tk.reasoning||0)}}})();
const resp:Resp=(!text&&!reasoning)?{content:'',error:{message:'empty reply from deveco agent',code:'empty_reply'}}:{content:text,reasoning_content:(reasoning&&reasoning!==text)?reasoning:undefined,...(du?{usage:du}:{})};
this.ridModel.delete(rid);this.ridModel.delete(fin);this.done.set(fin,resp);if(this.activeBySid.get(sid)===fin||this.activeBySid.get(sid)===rid)this.activeBySid.delete(sid);this.stopSubscribe(ses);return}})()
.catch(e=>{if(this.aborted.has(rid))return;const fin=this.finalRid(rid);this.done.set(fin,{content:'',error:{message:String(e),code:'deveco_error'}});if(this.activeBySid.get(sid)===fin||this.activeBySid.get(sid)===rid)this.activeBySid.delete(sid);this.stopSubscribe(this.ses.get(sid))});
return rid}
poll(rid:string){if(this.aborted.has(rid)){this.drop(rid);return{content:'',error:{message:'aborted by user',code:'aborted'}}}const sid=this.ridSid.get(rid);const e=sid?this.batches.get(sid):undefined;if(e&&e.batch.length){const b=e.batch.splice(0);return{content:'',tool_calls:b}}if(this.batch.length){const b=this.batch.splice(0);this.expected=0;return{content:'',tool_calls:b}}const v=this.done.get(rid);if(v){this.done.delete(rid);this.drop(rid)}return v||null}
drop(rid:string){const fin=this.finalRid(rid);for(const k of [rid,fin]){this.textPartial.delete(k);this.reasoning.delete(k);this.rParts.delete(k);this.tParts.delete(k);this.aborted.delete(k);this.ridModel.delete(k);this.ridSid.delete(k);this.done.delete(k)}for(const[k,v]of[...this.alias])if(k===rid||k===fin||v===rid||v===fin)this.alias.delete(k)}
toolCall(name:string,args:unknown,sessionID?:string){let sid='';for(const[k,v]of this.ses)if(v===sessionID)sid=k;if(sid&&!this.activeBySid.has(sid))return Promise.resolve('aborted by user');return new Promise<string>((resolve,reject)=>{const tc={id:'call_'+crypto.randomUUID().replace(/-/g,'').slice(0,12),type:'function',function:{name,arguments:JSON.stringify(args)}};const done=(s:string)=>{clearTimeout(t);resolve(s)};const t=setTimeout(()=>{this.pending.delete(tc.id);const e=sid?this.batches.get(sid):undefined;if(e)e.batch=e.batch.filter((x:any)=>x.id!==tc.id);this.batch=this.batch.filter((x:any)=>x.id!==tc.id);reject(new Error('tool_call_timeout: '+name))},300000);t.unref();if(sid){let e=this.batches.get(sid);if(!e){e={batch:[],batchT:0};this.batches.set(sid,e)}if(!e.batch.length)e.batchT=Date.now();e.batch.push(tc)}else{if(!this.batch.length)this.batchT=Date.now();this.batch.push(tc)}this.pending.set(tc.id,{resolve:done,sid})})}
setExpected(n:number){this.expected=n}}
import {loadConfig,type Config} from './config.ts';
export const ROUTES=new Map<string,Operator>();
/* 按当前环境 + 配置重建路由;测试用 resetRoutes({rpc:[]}) 隔离部署配置 */
export function resetRoutes(cfg:Config=loadConfig()){ROUTES.clear();
const qop=new QueueOperator();const um=cfg.usage_mode||(process.env.AGENTLINE_USAGE_MODE as any)||'';/* 队列线(接线员)没有 usage 通道 -> 用估算 */
if(um==='estimate'||um==='fake')(qop.profile as any).mode=um;
/* 只注册 muse/<模型> 形态,不再出裸名(2026-12-27 用户要求);转发方保留原名,两边都用带前缀的名字 */
/* 只有显式配了 AGENTLINE_MODEL 才注册队列线(VM=muse-spark-1.3);未配时不暴露假的 agentline-1 */
const qm=process.env.AGENTLINE_MODEL;if(qm){const bare=String(qm).replace(/^freepi\//,'');ROUTES.set('muse/'+bare,qop)}
if(process.env.AGENTLINE_DEVECO_URL){const op=new DevecoOperator(process.env.AGENTLINE_DEVECO_URL);ROUTES.set(process.env.AGENTLINE_DEVECO_MODEL||'deveco/deveco',op)}
applyBridgeRoutes(ROUTES,cfg);applyDevecoRoutes(ROUTES,cfg);return ROUTES}
/* freepi TUI 桥路由:url 指向华为机 8318(官方 CLI 进程内插件) */
export function applyBridgeRoutes(m:Map<string,Operator>,cfg:Config){for(const r of (cfg.bridge||[])){const op=new BridgeOperator(r as any) as Operator;for(const md of r.models)m.set(md,op)}}
/* deveco 路由:url 直连 serve(9403),callback 指向本网关,不再经 8319 桥 */
export function applyDevecoRoutes(m:Map<string,Operator>,cfg:Config){for(const r of cfg.deveco||[]){const op=new DevecoOperator(r) as Operator;for(const md of r.models)m.set(md,op)}}
export function route(model?:string){return (model&&ROUTES.get(model))||ROUTES.values().next().value as Operator}
resetRoutes();
