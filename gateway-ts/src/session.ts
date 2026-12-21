import crypto from 'node:crypto';
export type Msg={role:string;content?:unknown};
export const msgHash=(m:Msg)=>crypto.createHash('md5').update(m.role+JSON.stringify(m.content||'')).digest('hex');
export const fingerprint=(msgs:Msg[])=>crypto.createHash('md5').update(msgs.slice(0,3).map(msgHash).join(',')).digest('hex').slice(0,16);
export class SessionStore{
  sessions=new Map<string,{seen:Map<string,number>}>();
  resolve(msgs:Msg[]):string{
    const fp=fingerprint(msgs);
    for(const [id,s] of this.sessions){const hits=msgs.filter(m=>s.seen.has(msgHash(m))).length;
      if(hits>=3||(hits>0&&hits/msgs.length>=0.5))return id;}
    if(!this.sessions.has(fp))this.sessions.set(fp,{seen:new Map()});
    return fp;}
  fresh(id:string,msgs:Msg[]):Msg[]{const s=this.sessions.get(id)!;const now=Date.now();
    for(const [h,t] of s.seen)if(now-t>7*864e5)s.seen.delete(h);
    const out:Msg[]=[];
    for(const m of msgs){const h=msgHash(m);if(!s.seen.has(h))out.push(m);s.seen.set(h,now);}
    return out;}
}
