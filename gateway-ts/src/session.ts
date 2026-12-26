import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
export type Msg={role:string;content?:unknown};
export const msgHash=(m:Msg)=>crypto.createHash('md5').update(m.role+JSON.stringify(m.content||'')).digest('hex');
export const fingerprint=(msgs:Msg[])=>crypto.createHash('md5').update(msgs.slice(0,3).map(msgHash).join(',')).digest('hex').slice(0,16);
/* pi 压缩后会在历史开头写这句,用来识别"同一次对话被压缩了",不能当成新会话 */
export const COMPACT_MARK='The conversation history before this point was compacted';
export const bodyOf=(msgs:Msg[])=>msgs.filter(m=>m.role!=='system');
export const chainOf=(msgs:Msg[])=>bodyOf(msgs).map(msgHash);
export const isPrefix=(a:string[],b:string[])=>a.length>0&&a.length<=b.length&&a.every((h,i)=>b[i]===h);
export const hasCompactionMark=(msgs:Msg[])=>msgs.some(m=>JSON.stringify(m.content||'').includes(COMPACT_MARK));
// 会话绑定只认 x-session-id:仅 pi 的 sessionAffinityFormat=openrouter 会发这个头
// (openai 格式发 session_id/x-session-affinity,auto 对自建 baseURL 不发,均不适配,历史见 docs/history/DUAL-GATEWAY.md)。
// 返回 undefined=没带头(调用方走指纹回退并告警);带了但非法直接抛错,不静默吞。
export function sessionIdFromHeaders(headers:Record<string,string|string[]|undefined>):string|undefined{
  const raw=headers['x-session-id']; if(raw===undefined)return undefined;
  const id=Array.isArray(raw)?raw[0]:raw;
  if(!/^[A-Za-z0-9._-]{1,128}$/.test(id))throw new Error('invalid x-session-id header: '+JSON.stringify(id));
  return id;}
/* 分片账本:seen=已同步过的消息哈希(旧逻辑的主体);chain=上次同步完的完整哈希链(新加,用来做前缀判定)
   两者并存:chain 命中优先(能识别编辑/删除/压缩),chain 不在或断了就退回 seen 那套(冷分片继承/过期/上限) */
type Shard={seen:Map<string,number>;lastLen?:number;chain?:string[]};
export class SessionStore{
  sessions=new Map<string,Shard>(); file=process.env.AGENTLINE_SEEN_FILE||'';
  constructor(){ if(this.file){ try{ const d=JSON.parse(fs.readFileSync(this.file,'utf8')) as Record<string,any>;
      for(const [id,rec] of Object.entries(d)){
        /* 兼容旧格式:老文件是 [hash,ts][] 数组;新格式是 {seen,chain,lastLen} */
        const arr=Array.isArray(rec)?rec:(Array.isArray(rec?.seen)?rec.seen:[]);
        this.sessions.set(id,{seen:new Map(arr as [string,number][]),chain:Array.isArray(rec?.chain)?rec.chain as string[]:undefined,lastLen:typeof rec?.lastLen==='number'?rec.lastLen:undefined});}
    }catch(e){ if((e as NodeJS.ErrnoException).code!=='ENOENT') throw e; } } }
  save(){ if(!this.file) return; fs.mkdirSync(path.dirname(this.file),{recursive:true});
    const d:Record<string,{seen:[string,number][];chain?:string[];lastLen?:number}>= {};
    for(const [id,s] of this.sessions) d[id]={seen:[...s.seen],chain:s.chain,lastLen:s.lastLen};
    fs.writeFileSync(this.file,JSON.stringify(d)); }
  resolve(msgs:Msg[]):string{
    const fp=fingerprint(msgs);
    for(const [id,s] of this.sessions){const hits=msgs.filter(m=>m.role!=='system'&&s.seen.has(msgHash(m))).length;
      if(hits>=1)return id;}
    if(!this.sessions.has(fp))this.sessions.set(fp,{seen:new Map()});
    return fp;}
  ensure(id:string){if(!this.sessions.has(id))this.sessions.set(id,{seen:new Map()});return id;}
  fresh(id:string,msgs:Msg[]):Msg[]{this.ensure(id);const s=this.sessions.get(id)!;const now=Date.now();
    const chain=chainOf(msgs),body=bodyOf(msgs);
    /* 前缀命中:上次同步的链严格是新链的前缀 -> 只发尾部(没有新消息就返回空,由调用方决定发不发)。
       编辑/删除/撤回/换线会让前缀断掉,自动落到下面:先看压缩标记,再退回 seen 账本 */
    if(s.chain?.length&&isPrefix(s.chain,chain)){const out=body.slice(s.chain.length);
      s.chain=chain;s.lastLen=msgs.length;this.save();return out;}
    /* 压缩标记:前缀断了但历史里有 pi 的压缩标记 -> 是压缩,不是新会话:保留会话,只发最后一条 */
    if(s.chain?.length&&hasCompactionMark(msgs)){s.chain=chain;s.lastLen=msgs.length;this.save();return msgs.slice(-1);}
    /* 以下为原逻辑,一行没动:冷分片继承 -> 过期清理 -> 上限 -> lastLen 压缩特判 -> seen 去重 */
    if(s.seen.size===0){const body2=msgs.filter(m=>m.role!=='system');let best='';let bestHits=0;
      for(const [oid,os] of this.sessions){if(oid===id)continue;const hits=body2.filter(m=>os.seen.has(msgHash(m))).length;if(hits>bestHits){bestHits=hits;best=oid;}}
      if(best&&bestHits>=Math.max(3,Math.ceil(body2.length/2)))for(const [h,t] of this.sessions.get(best)!.seen)s.seen.set(h,t);}
    for(const [h,t] of s.seen)if(now-t>7*864e5)s.seen.delete(h);const cap=+(process.env.AGENTLINE_SEEN_CAP||5000);if(s.seen.size>cap){const sorted=[...s.seen].sort((a,b)=>a[1]-b[1]);for(const [h] of sorted.slice(0,s.seen.size-cap))s.seen.delete(h)}
    const hits=body.filter(m=>s.seen.has(msgHash(m))).length;
    if(s.lastLen&&msgs.length<s.lastLen*0.5&&hits<body.length*0.5){s.seen.clear();for(const m of msgs)s.seen.set(msgHash(m),now);s.lastLen=msgs.length;s.chain=chain;this.save();return msgs.slice(-1);}
    s.lastLen=msgs.length;
    const out:Msg[]=[];
    for(const m of msgs){const h=msgHash(m);if(!s.seen.has(h))out.push(m);s.seen.set(h,now);}
    s.chain=chain;this.save(); return out;}
}
