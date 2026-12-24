import fs from 'node:fs'; import crypto from 'node:crypto'; import http from 'node:http'; import https from 'node:https';
import {SessionStore} from './session.ts';
import * as transport from './transport.ts'; import type {Req,Resp} from './config.ts'; import type {Profile} from './usage.ts';
const sesFile=process.env.AGENTLINE_SES_FILE||'/opt/agentline-gateway/deveco-ses.json';function loadSes(){try{return new Map(Object.entries(JSON.parse(fs.readFileSync(sesFile,'utf8'))))}catch{return new Map()}}function saveSes(m:Map<string,string>){try{fs.writeFileSync(sesFile,JSON.stringify(Object.fromEntries(m)))}catch{}}
export interface Operator{guard:boolean;profile:Profile;submit(req:Req,sessionId?:string):string;poll(rid:string):Resp|null;partial(rid:string):string;toolCall?(name:string,args:unknown):Promise<string>}
export class QueueOperator implements Operator{guard=false;
profile={platform_tokens:+(process.env.AGENTLINE_PLATFORM_TOKENS||90000),growth:true};
submit(req:Req,sessionId?:string){return transport.submit(req,sessionId)}
poll(rid:string){try{return JSON.parse(fs.readFileSync(transport.respPath(rid),'utf8'))}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e}}
partial(rid:string){try{return fs.readFileSync(transport.partialPath(rid),'utf8')}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return '';throw e}}}
type Slot={resolve:(s:string)=>void,sid?:string};
export function longFetch(url:string,headers:Record<string,string>,body:string):Promise<{ok:boolean,status:number,text:()=>Promise<string>,json:()=>Promise<any>}>{
return new Promise((resolve,reject)=>{const u=new URL(url);const lib=u.protocol==='https:'?https:http;
const req=lib.request(u,{method:'POST',headers:{...headers,'Content-Length':Buffer.byteLength(body)},timeout:0},res=>{const cs:Buffer[]=[];res.on('data',c=>cs.push(c));res.on('end',()=>{const text=Buffer.concat(cs).toString();resolve({ok:(res.statusCode||0)>=200&&(res.statusCode||0)<300,status:res.statusCode||0,text:async()=>text,json:async()=>JSON.parse(text)})})});
req.on('error',reject);req.end(body)})}

export class BridgeOperator implements Operator{guard=false;
profile={platform_tokens:12000,growth:true};
url:string;done=new Map<string,Resp>();sessions=new SessionStore();batch:unknown[]=[];waiters:Slot[]=[];pending=new Map<string,Slot>();alias=new Map<string,string>();pendingRid='';pendingRidBySid=new Map<string,string>();batchT=0;expected=0;reasoning=new Map<string,string>();
constructor(url:string){this.url=url.replace(/\/$/,'')}
partialReasoning(rid:string){return this.reasoning.get(rid)||''}
pushReasoning(delta:string){if(this.pendingRid&&delta)this.reasoning.set(this.pendingRid,(this.reasoning.get(this.pendingRid)||'')+delta)}
textPartial=new Map<string,string>();partial(rid:string){return this.textPartial.get(rid)||''}pushText(delta:string){if(this.pendingRid&&delta)this.textPartial.set(this.pendingRid,(this.textPartial.get(this.pendingRid)||'')+delta)}abort(){this.batch=[]}
submit(req:Req,sessionId?:string){const rid=crypto.randomUUID().replace(/-/g,'').slice(0,16);const msgs=req.messages||[];
if(msgs.length&&msgs[msgs.length-1].role==='tool'){
for(const m of msgs.filter(m=>m.role==='tool')){const id=(m as any).tool_call_id;const slot=id&&this.pending.get(id);if(slot){slot.resolve(String(m.content||''));this.pending.delete(id)}else{for(const [k,v] of this.pending){if(!v.sid||!sessionId||v.sid===sessionId){v.resolve(String(m.content||''));this.pending.delete(k);break}}}} const pr=sessionId?this.pendingRidBySid.get(sessionId):this.pendingRid; if(pr)this.alias.set(pr,rid); return rid}
const sid=sessionId?this.sessions.ensure(sessionId):this.sessions.resolve(msgs); const fresh=this.sessions.fresh(sid,msgs).filter(m=>m.role==='user'||m.role==='system').map(m=>Array.isArray(m.content)?(m.content as any[]).map((x:any)=>String(x?.text||'')).join('\n'):String(m.content||''));
const last=msgs[msgs.length-1]?.content; const prompt=fresh.length?fresh.join('\n'):(Array.isArray(last)?last.map((x:any)=>String(x?.text||'')).join('\n'):String(last||''));
this.pendingRid=rid;this.pendingRidBySid.set(sessionId||sid,rid);this.pendingRidBySid.set(sid,rid); longFetch(this.url+'/prompt',{'Content-Type':'application/json','x-agentline-callback':process.env.AGENTLINE_CALLBACK_URL||''},JSON.stringify({prompt,tools:req.tools,sessionId:sid}))
.then(async r=>{if(!r.ok)throw new Error('bridge_http_'+r.status+': '+(await r.text()));return r.json()}).then((j:Record<string,unknown>)=>{
const resp:Resp={content:String(j.text||'')};
if(j.thinking)resp.reasoning_content=String(j.thinking);
if(!resp.content&&!resp.reasoning_content)resp.error={message:'empty reply from bridge agent',code:'empty_reply'};this.done.set(this.alias.get(rid)||rid,resp)}).catch(e=>{console.error('bridge error',e);this.done.set(this.alias.get(rid)||rid,{content:'',error:{message:String(e),code:'bridge_error'}})});
return rid}
poll(rid:string){if(this.batch.length&&(this.expected>0&&this.batch.length>=this.expected||true)){
const b=this.batch.splice(0);this.expected=0;return{content:'',tool_calls:b}}
const v=this.done.get(rid); if(v){this.done.delete(rid);return v} const e=this.done.entries().next(); if(!e.done&&rid==='x'){this.done.delete(e.value[0]);return e.value[1]} return null}
partial(){return ''}
toolCall(name:string,args:unknown,sessionID?:string){return new Promise<string>((resolve,reject)=>{
const tc={id:'call_'+crypto.randomUUID().replace(/-/g,'').slice(0,12),type:'function',function:{name,arguments:JSON.stringify(args)}};
if(!this.batch.length)this.batchT=Date.now(); this.batch.push(tc); this.waiters.push({resolve}); this.pending.set(tc.id,{resolve,sid:sessionID||''});
const t=setTimeout(()=>reject(new Error('tool_call_timeout: '+name)),300000);t.unref()})}
setExpected(n:number){this.expected=n}}

export class DevecoOperator implements Operator{guard=false;
profile={platform_tokens:21000,growth:true};
url:string;done=new Map<string,Resp>();sessions=new SessionStore();ses=loadSes();batch:unknown[]=[];waiters:Slot[]=[];pending=new Map<string,Slot>();alias=new Map<string,string>();pendingRid='';pendingRidBySid=new Map<string,string>();batchT=0;expected=0;sentSys=new Set<string>();batches=new Map<string,{batch:unknown[],batchT:number}>();ridSid=new Map<string,string>();reasoning=new Map<string,string>();textPartial=new Map<string,string>();partial(rid:string){return this.textPartial.get(rid)||''}partialReasoning(rid:string){return this.reasoning.get(rid)||''}
abort(rid:string){const sid=this.ridSid.get(rid);const ses=sid?this.ses.get(sid):undefined;if(ses)fetch(this.url+'/session/'+ses+'/abort',{method:'POST',headers:{authorization:'Bearer '+(process.env.AGENTLINE_DEVECO_TOKEN||'')}}).catch(()=>{});this.batch=[];if(sid)this.batches.delete(sid)}
subscribed=new Set<string>();
subscribe(ses:string,rid:string){if(this.subscribed.has(ses))return;this.subscribed.add(ses);(async()=>{for(;;){try{const r=await fetch(this.url+'/event',{headers:{authorization:'Bearer '+(process.env.AGENTLINE_DEVECO_TOKEN||'')}});if(!r.body)throw new Error('no body');const dec=new TextDecoder();let buf='';for await(const c of r.body as any){buf+=dec.decode(c,{stream:true});let i;while((i=buf.indexOf('\n\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+2);if(!line.startsWith('data:'))continue;try{const ev=JSON.parse(line.slice(5));const pr=ev.properties||{};const part=pr.part||{};if(pr.sessionID&&pr.sessionID!==ses)continue;const curRid=this.pendingRid;if(!curRid)continue;if(ev.type==='message.part.delta'&&(part.type==='reasoning'||!part.type))this.reasoning.set(curRid,(this.reasoning.get(curRid)||'')+String(pr.delta||''));else if(ev.type==='message.part.updated'&&part.type==='reasoning'&&part.text)this.reasoning.set(curRid,String(part.text));else if(ev.type==='message.part.updated'&&part.type==='text'&&part.text)this.textPartial.set(curRid,String(part.text))}catch{}}}}catch{await new Promise(r=>setTimeout(r,3000))}}})()}
constructor(url:string){this.url=url.replace(/\/$/,'')}
submit(req:Req,sessionId?:string){const rid=crypto.randomUUID().replace(/-/g,'').slice(0,16);const msgs=req.messages||[];if(msgs.length&&msgs[msgs.length-1].role==='tool'){for(const m of msgs.filter(m=>m.role==='tool')){const id=(m as any).tool_call_id;const slot=id&&this.pending.get(id);if(slot){slot.resolve(String(m.content||''));this.pending.delete(id)}else{for(const [k,v] of this.pending){if(!v.sid||!sessionId||v.sid===sessionId){v.resolve(String(m.content||''));this.pending.delete(k);break}}}}const pr=sessionId?this.pendingRidBySid.get(sessionId):this.pendingRid;if(pr)this.alias.set(pr,rid);return rid}const sid=sessionId?this.sessions.ensure(sessionId):this.sessions.resolve(msgs);const fresh=this.sessions.fresh(sid,msgs).filter(m=>m.role==='user').map(m=>Array.isArray(m.content)?(m.content as any[]).map((x:any)=>String(x?.text||'')).join('\n'):String(m.content||''));const last=msgs[msgs.length-1]?.content;const prompt=fresh.length?fresh.join('\n'):(Array.isArray(last)?last.map((x:any)=>String(x?.text||'')).join('\n'):String(last||''));
this.pendingRid=rid;this.pendingRidBySid.set(sessionId||sid,rid);this.pendingRidBySid.set(sid,rid);this.ridSid.set(rid,sid);(async()=>{let ses=this.ses.get(sid);if(!ses){const r=await longFetch(this.url+'/session',{'x-agentline-callback':process.env.AGENTLINE_CALLBACK_URL||'','x-agentline-session':sid,'Content-Type':'application/json',authorization:'Bearer '+(process.env.AGENTLINE_DEVECO_TOKEN||'')},'{}');if(!r.ok)throw new Error('deveco_session_'+r.status);ses=(await r.json()).id;this.ses.set(sid,ses);saveSes(this.ses)}
this.subscribe(ses,rid);const sys=msgs.filter(m=>m.role==='system').map(m=>String(m.content||'')).join('\n');const fullPrompt=sys&&!this.sentSys.has(sid)?'[pi client system state]\n'+sys+'\n\n[user]\n'+prompt:prompt;this.sentSys.add(sid);const r=await longFetch(this.url+'/session/'+ses+'/message',{'x-agentline-callback':process.env.AGENTLINE_CALLBACK_URL||'','x-agentline-session':sid,'Content-Type':'application/json',authorization:'Bearer '+(process.env.AGENTLINE_DEVECO_TOKEN||'')},JSON.stringify({agent:process.env.AGENTLINE_DEVECO_AGENT||'agentline',parts:[{type:'text',text:fullPrompt}]}));
if(!r.ok)throw new Error('deveco_msg_'+r.status+': '+(await r.text()));const j=await r.json();
const text=(j.parts||[]).filter((x:any)=>x.type==='text').map((x:any)=>x.text).join('');const reasoning=(j.parts||[]).filter((x:any)=>x.type==='reasoning').map((x:any)=>x.text).join('');
this.done.set(this.alias.get(rid)||rid,{content:text,reasoning_content:reasoning||undefined})})()
.catch(e=>this.done.set(rid,{content:'',error:{message:String(e),code:'deveco_error'}}));
return rid}
poll(rid:string){const sid=this.ridSid.get(rid);const e=sid?this.batches.get(sid):undefined;if(e&&e.batch.length&&true){const b=e.batch.splice(0);return{content:'',tool_calls:b}}if(this.batch.length&&(this.expected>0&&this.batch.length>=this.expected||true)){const b=this.batch.splice(0);return{content:'',tool_calls:b}}const v=this.done.get(rid);if(v)this.done.delete(rid);return v||null} toolCall(name:string,args:unknown,sessionID?:string){return new Promise<string>((resolve,reject)=>{const tc={id:'call_'+crypto.randomUUID().replace(/-/g,'').slice(0,12),type:'function',function:{name,arguments:JSON.stringify(args)}};let sid='';for(const [k,v] of this.ses)if(v===sessionID)sid=k;if(sid){let e=this.batches.get(sid);if(!e){e={batch:[],batchT:0};this.batches.set(sid,e)}if(!e.batch.length)e.batchT=Date.now();e.batch.push(tc)}else{if(!this.batch.length)this.batchT=Date.now();this.batch.push(tc)}this.waiters.push({resolve});this.pending.set(tc.id,{resolve,sid});const t=setTimeout(()=>reject(new Error('tool_call_timeout: '+name)),300000);t.unref()})} setExpected(n:number){this.expected=n}
partial(){return ''}}
import {RpcOperator} from './rpc-operator.ts';
export const ROUTES=new Map<string,Operator>();
ROUTES.set(process.env.AGENTLINE_MODEL||'agentline-1',new QueueOperator());
if(process.env.AGENTLINE_FREEPI_URL){const op=new BridgeOperator(process.env.AGENTLINE_FREEPI_URL);ROUTES.set(process.env.AGENTLINE_FREEPI_MODEL||'freepi',op);ROUTES.set('agentline/deepseek-v4.1-flash-1214',op);ROUTES.set('agentline/deepseek-v4-flash',op)}
if(process.env.AGENTLINE_DEVECO_URL){const op=new DevecoOperator(process.env.AGENTLINE_DEVECO_URL);ROUTES.set(process.env.AGENTLINE_DEVECO_MODEL||'agentline/deveco',op);ROUTES.set('agentline/DeepSeek-V4.1-Flash-1017',op)}
export function route(model?:string){return (model&&ROUTES.get(model))||ROUTES.values().next().value as Operator}

if(process.env.AGENTLINE_FREEPI_RPC){const op=new RpcOperator() as any;ROUTES.set('agentline/freepi-rpc',op)}
