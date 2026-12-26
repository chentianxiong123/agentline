import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
export type Msg={role:string;content?:unknown};
export const msgHash=(m:Msg)=>crypto.createHash('md5').update(m.role+JSON.stringify(m.content||'')).digest('hex');
export const fingerprint=(msgs:Msg[])=>crypto.createHash('md5').update(msgs.slice(0,3).map(msgHash).join(',')).digest('hex').slice(0,16);
// 会话绑定只认 x-session-id:仅 pi 的 sessionAffinityFormat=openrouter 会发这个头
// (openai 格式发 session_id/x-session-affinity,auto 对自建 baseURL 不发,均不适配,历史见 docs/history/DUAL-GATEWAY.md)。
// 返回 undefined=没带头(调用方走指纹回退并告警);带了但非法直接抛错,不静默吞。
export function sessionIdFromHeaders(headers:Record<string,string|string[]|undefined>):string|undefined{
  const raw=headers['x-session-id']; if(raw===undefined)return undefined;
  const id=Array.isArray(raw)?raw[0]:raw;
  if(!/^[A-Za-z0-9._-]{1,128}$/.test(id))throw new Error('invalid x-session-id header: '+JSON.stringify(id));
  return id;}
export class SessionStore{
  sessions=new Map<string,{seen:Map<string,number>;lastLen?:number}>(); file=process.env.AGENTLINE_SEEN_FILE||'';
  constructor(){ if(this.file){ try{ const d=JSON.parse(fs.readFileSync(this.file,'utf8')); for(const [id,arr] of Object.entries(d)) this.sessions.set(id,{seen:new Map(arr as [string,number][])}); }catch(e){ if((e as NodeJS.ErrnoException).code!=='ENOENT') throw e; } } }
  save(){ if(!this.file) return; fs.mkdirSync(path.dirname(this.file),{recursive:true}); const d:Record<string,[string,number][]>= {}; for(const [id,s] of this.sessions) d[id]=[...s.seen]; fs.writeFileSync(this.file,JSON.stringify(d)); }
  resolve(msgs:Msg[]):string{
    const fp=fingerprint(msgs);
    for(const [id,s] of this.sessions){const hits=msgs.filter(m=>m.role!=='system'&&s.seen.has(msgHash(m))).length;
      if(hits>=1)return id;}
    if(!this.sessions.has(fp))this.sessions.set(fp,{seen:new Map()});
    return fp;}
  ensure(id:string){if(!this.sessions.has(id))this.sessions.set(id,{seen:new Map()});return id;}
  fresh(id:string,msgs:Msg[]):Msg[]{this.ensure(id);const s=this.sessions.get(id)!;const now=Date.now();
    if(s.seen.size===0){const body=msgs.filter(m=>m.role!=='system');let best='';let bestHits=0;
      for(const [oid,os] of this.sessions){if(oid===id)continue;const hits=body.filter(m=>os.seen.has(msgHash(m))).length;if(hits>bestHits){bestHits=hits;best=oid;}}
      if(best&&bestHits>=Math.max(3,Math.ceil(body.length/2)))for(const [h,t] of this.sessions.get(best)!.seen)s.seen.set(h,t);}
    for(const [h,t] of s.seen)if(now-t>7*864e5)s.seen.delete(h);const cap=+(process.env.AGENTLINE_SEEN_CAP||5000);if(s.seen.size>cap){const sorted=[...s.seen].sort((a,b)=>a[1]-b[1]);for(const [h] of sorted.slice(0,s.seen.size-cap))s.seen.delete(h)}
    const body=msgs.filter(m=>m.role!=='system');const hits=body.filter(m=>s.seen.has(msgHash(m))).length;
    if(s.lastLen&&msgs.length<s.lastLen*0.5&&hits<body.length*0.5){s.seen.clear();for(const m of msgs)s.seen.set(msgHash(m),now);s.lastLen=msgs.length;this.save();return msgs.slice(-1);}
    s.lastLen=msgs.length;
    const out:Msg[]=[];
    for(const m of msgs){const h=msgHash(m);if(!s.seen.has(h))out.push(m);s.seen.set(h,now);}
    this.save(); return out;}
}
