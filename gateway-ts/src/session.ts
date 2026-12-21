import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
export type Msg={role:string;content?:unknown};
export const msgHash=(m:Msg)=>crypto.createHash('md5').update(m.role+JSON.stringify(m.content||'')).digest('hex');
export const fingerprint=(msgs:Msg[])=>crypto.createHash('md5').update(msgs.slice(0,3).map(msgHash).join(',')).digest('hex').slice(0,16);
export class SessionStore{
  sessions=new Map<string,{seen:Map<string,number>}>(); file=process.env.AGENTLINE_SEEN_FILE||'';
  constructor(){ if(this.file){ try{ const d=JSON.parse(fs.readFileSync(this.file,'utf8')); for(const [id,arr] of Object.entries(d)) this.sessions.set(id,{seen:new Map(arr as [string,number][])}); }catch(e){ if((e as NodeJS.ErrnoException).code!=='ENOENT') throw e; } } }
  save(){ if(!this.file) return; fs.mkdirSync(path.dirname(this.file),{recursive:true}); const d:Record<string,[string,number][]>= {}; for(const [id,s] of this.sessions) d[id]=[...s.seen]; fs.writeFileSync(this.file,JSON.stringify(d)); }
  resolve(msgs:Msg[]):string{
    const fp=fingerprint(msgs);
    for(const [id,s] of this.sessions){const hits=msgs.filter(m=>m.role!=='system'&&s.seen.has(msgHash(m))).length;
      if(hits>=1)return id;}
    if(!this.sessions.has(fp))this.sessions.set(fp,{seen:new Map()});
    return fp;}
  fresh(id:string,msgs:Msg[]):Msg[]{const s=this.sessions.get(id)!;const now=Date.now();
    for(const [h,t] of s.seen)if(now-t>7*864e5)s.seen.delete(h);
    const out:Msg[]=[];
    for(const m of msgs){const h=msgHash(m);if(!s.seen.has(h))out.push(m);s.seen.set(h,now);}
    this.save(); return out;}
}
