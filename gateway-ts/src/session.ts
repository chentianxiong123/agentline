import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'; export type Msg={role:string;content?:unknown;[k:string]:unknown};
export const textOfContent=(c:unknown)=>typeof c==='string'?c:JSON.stringify(c??'');
export const msgHash=(m:Msg)=>crypto.createHash('md5').update(m.role+textOfContent(m.content)).digest('hex');
/* 没带 x-session-id 时的会话绑定:用"第一条 user 消息"(追加/压缩都不变,换会话才变) */
export const fingerprint=(msgs:Msg[])=>{const first=msgs.find(m=>m.role==='user')||msgs[0]||{role:'',content:''};
  return crypto.createHash('md5').update(msgHash(first as Msg)).digest('hex').slice(0,16)};
export const COMPACT_MARK='The conversation history before this point was compacted';
const SYNTHETIC_USER_PREFIXES=[COMPACT_MARK,'The following is a summary of a branch that this conversation came back from:'];
export const bodyOf=(msgs:Msg[])=>msgs.filter(m=>m.role!=='system');
export function isSyntheticUser(m:Msg):boolean{
  if(!m||m.role!=='user')return false;
  const c=m.content; let t='';
  if(typeof c==='string')t=c;
  else if(Array.isArray(c))t=(c as any[]).map(x=>typeof x==='string'?x:String(x?.text??x?.content??'')).join('\n');
  else t=String(c??'');
  const s=t.trimStart();
  return SYNTHETIC_USER_PREFIXES.some(p=>s.startsWith(p));
}
/* 消息整体摘要哈希(含 tool_calls/tool_call_id/name,不只 role+content),用于前缀 checkpoint */
const msgDigest=(m:Msg)=>JSON.stringify([m.role,m.content??null,(m as any).tool_calls??null,(m as any).tool_call_id??null,(m as any).name??null]);
export function hashMsgs(msgs:Msg[]):string{const h=crypto.createHash('md5');for(const m of msgs){h.update(msgDigest(m));h.update('\u0001')}return h.digest('hex')}
export function latestPrompt(msgs:Msg[],state:'new'|'append'|'changed',tail:Msg[]):Msg|undefined{
  if(state==='append'){
    const freshUser=tail.find(m=>m.role==='user'&&!isSyntheticUser(m));
    if(freshUser)return freshUser;
  }
  const body=bodyOf(msgs);
  const realUsers=body.filter(m=>m.role==='user'&&!isSyntheticUser(m));
  if(realUsers.length)return realUsers[realUsers.length-1];
  return body.length?body[body.length-1]:undefined;
}
// 会话绑定只认 x-session-id:仅 pi 的 sessionAffinityFormat=openrouter 会发这个头
// (openai 格式发 session_id/x-session-affinity,auto 对自建 baseURL 不发,均不适配)。
// 返回 undefined=没带头(调用方走指纹回退并告警);带了但非法直接抛错,不静默吞。
export function sessionIdFromHeaders(headers:Record<string,string|string[]|undefined>):string|undefined{
  const raw=headers['x-session-id']; if(raw===undefined)return undefined;
  const id=Array.isArray(raw)?raw[0]:raw;
  if(!/^[A-Za-z0-9._-]{1,128}$/.test(id))throw new Error('invalid x-session-id header: '+JSON.stringify(id));
  return id;}
/* 每会话只存一个 checkpoint:已同步的 body 条数 + 上一轮 body 整体哈希。
 * 判定只有三种:
 *   new     -> 没有 checkpoint:按新会话发全量(body)
 *   append  -> 当前 body 前 prev.len 条 hash == 上一轮 hash:只发尾部 tail
 *   changed -> 历史被改/压缩/分支:不重建下游,只取最新输入(由调用方用 latestPrompt 选)
 * 不再存每条消息的 chain[],也不再做 compact/miss 修补/重置。 */
type Checkpoint={len:number;prefixHash:string;legacy?:boolean};
export class SessionStore{
  sessions=new Map<string,Checkpoint>(); file=''; cap=+(process.env.AGENTLINE_SEEN_CAP||200);
  /* suffix:同一网关里 rpc/deveco 各用一份文件。加载时忽略旧版 chain[] 条目,按空壳处理 */
  /* line:线路名(muse/freepi/deveco),落盘统一为 <line>.sessions.json */
  constructor(line='muse'){ const dir=process.env.AGENTLINE_DATA_DIR||''; this.file=dir?path.join(dir,line+'.sessions.json'):''; if(this.file){ try{ const d=JSON.parse(fs.readFileSync(this.file,'utf8')) as Record<string,any>;
      for(const [id,v] of Object.entries(d)){
        if(v&&typeof v.len==='number'&&typeof v.prefixHash==='string')this.sessions.set(id,{len:v.len,prefixHash:v.prefixHash});
        else if(v&&Array.isArray(v.chain))this.sessions.set(id,{len:0,prefixHash:'',legacy:true});
      }
    }catch(e){ if((e as NodeJS.ErrnoException).code!=='ENOENT') throw e; }
    process.once('exit',()=>this.flushSync()); } }
  dirty=false; timer:any=null;
  save(){ if(!this.file) return; this.dirty=true; if(this.timer) return;
    this.timer=setTimeout(()=>{this.timer=null;this.flushSync()},250); this.timer.unref?.(); }
  flushSync(){ if(!this.file||!this.dirty) return; this.dirty=false;
    try{ fs.mkdirSync(path.dirname(this.file),{recursive:true});
      const d:Record<string,{len:number;prefixHash:string}>={}; for(const [id,s] of this.sessions) d[id]={len:s.len,prefixHash:s.prefixHash};
      fs.writeFileSync(this.file,JSON.stringify(d)); }catch(e){ console.error('session store save failed',e); } }
  private trim(){ if(this.sessions.size<=this.cap) return;
    for(const id of [...this.sessions.keys()].slice(0,this.sessions.size-this.cap)) this.sessions.delete(id); }
  resolve(msgs:Msg[]):string{ const fp=fingerprint(msgs); this.ensure(fp); return fp; }
  ensure(id:string){if(!this.sessions.has(id)){this.sessions.set(id,{len:0,prefixHash:''});this.trim()}return id;}
  checkpoint(id:string,msgs:Msg[]):{state:'new'|'append'|'changed';tail:Msg[];body:Msg[]}{
    const body=bodyOf(msgs); const prev=this.sessions.get(id); const curHash=hashMsgs(body);
    let state:'new'|'append'|'changed'; let tail:Msg[];
    if(!prev){ state='new'; tail=body; }
    else if(prev.legacy){ state='changed'; tail=body.length?[body[body.length-1]]:[]; }
    else if(prev.len<=0){ state='new'; tail=body; }
    else if(body.length>=prev.len && hashMsgs(body.slice(0,prev.len))===prev.prefixHash){ state='append'; tail=body.slice(prev.len); }
    else { state='changed'; tail=body.length?[body[body.length-1]]:[]; }
    this.sessions.set(id,{len:body.length,prefixHash:curHash}); this.save();
    return {state,tail,body};
  }
  fresh(id:string,msgs:Msg[]):Msg[]{return this.checkpoint(id,msgs).tail}
  freshWith(id:string,msgs:Msg[]){const r=this.checkpoint(id,msgs);return{msgs:r.tail,mode:r.state}}
}
