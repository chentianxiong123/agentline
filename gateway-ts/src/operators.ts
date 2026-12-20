import fs from 'node:fs'; import crypto from 'node:crypto';
import * as transport from './transport.ts'; import type {Req,Resp} from './config.ts'; import type {Profile} from './usage.ts';
export interface Operator{guard:boolean;profile:Profile;submit(req:Req):string;poll(rid:string):Resp|null;partial(rid:string):string;toolCall?(name:string,args:unknown):Promise<string>}
export class QueueOperator implements Operator{guard=false;
profile={platform_tokens:+(process.env.AGENTLINE_PLATFORM_TOKENS||90000),growth:true};
submit(req:Req){return transport.submit(req)}
poll(rid:string){try{return JSON.parse(fs.readFileSync(transport.respPath(rid),'utf8'))}catch{return null}}
partial(rid:string){try{return fs.readFileSync(transport.partialPath(rid),'utf8')}catch{return ''}}}
type Slot={resolve:(s:string)=>void};
export class BridgeOperator implements Operator{guard=false;
profile={platform_tokens:+(process.env.AGENTLINE_FREEPI_PLATFORM_TOKENS||12000),growth:false};
url:string;done=new Map<string,Resp>();seen=new Set<string>();batch:unknown[]=[];waiters:Slot[]=[];batchT=0;expected=0;
constructor(url:string){this.url=url.replace(/\/$/,'')}
submit(req:Req){const rid=crypto.randomUUID().replace(/-/g,'').slice(0,16);const msgs=req.messages||[];
if(msgs.length&&msgs[msgs.length-1].role==='tool'){
const results=msgs.filter(m=>m.role==='tool').map(m=>String(m.content||''));
const w=this.waiters.splice(0); const tail=results.slice(-w.length);
w.forEach((s,i)=>s.resolve(tail[i]||'')); return rid}
const fresh:string[]=[];
for(const m of msgs){const h=crypto.createHash('md5').update(String(m.role)+JSON.stringify(m.content||'')).digest('hex');
if(this.seen.has(h))continue; this.seen.add(h); if(m.role==='user'){const c=m.content; fresh.push(Array.isArray(c)?c.map((x:any)=>String(x?.text||'')).join('\n'):String(c||''))}}
const last=msgs[msgs.length-1]?.content; const prompt=fresh.length?fresh.join('\n'):(Array.isArray(last)?last.map((x:any)=>String(x?.text||'')).join('\n'):String(last||''));
fetch(this.url+'/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt})})
.then(r=>r.json()).then((j:Record<string,unknown>)=>{
const resp:Resp={content:String(j.text||'')};
const us=j.usage as Record<string,number>|undefined;
if(us){const pt=(us.input||0)+(us.cacheRead||0)+(us.cacheWrite||0);
resp.usage={prompt_tokens:pt,completion_tokens:us.output||0,total_tokens:pt+(us.output||0),prompt_tokens_details:{cached_tokens:us.cacheRead||0}}}
if(j.thinking)resp.reasoning_content=String(j.thinking);
this.done.set(rid,resp)}).catch(e=>this.done.set(rid,{content:'[bridge error] '+e}));
return rid}
poll(rid:string){if(this.batch.length&&(this.expected>0&&this.batch.length>=this.expected||Date.now()-this.batchT>500)){
const b=this.batch.splice(0);this.expected=0;return{content:'',tool_calls:b}}
const r=this.done.get(rid); if(r){this.done.delete(rid);return r} return null}
partial(){return ''}
toolCall(name:string,args:unknown){return new Promise<string>(resolve=>{
const tc={id:'call_'+crypto.randomUUID().replace(/-/g,'').slice(0,12),type:'function',function:{name,arguments:JSON.stringify(args)}};
if(!this.batch.length)this.batchT=Date.now(); this.batch.push(tc); this.waiters.push({resolve});
setTimeout(()=>resolve(''),300000)})}
setExpected(n:number){this.expected=n}}
export const ROUTES=new Map<string,Operator>();
ROUTES.set(process.env.AGENTLINE_MODEL||'agentline-1',new QueueOperator());
if(process.env.AGENTLINE_FREEPI_URL)ROUTES.set(process.env.AGENTLINE_FREEPI_MODEL||'freepi',new BridgeOperator(process.env.AGENTLINE_FREEPI_URL));
export function route(model?:string){return (model&&ROUTES.get(model))||ROUTES.values().next().value as Operator}
