import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
export type Msg={role:string;content?:unknown};
const textOfContent=(c:unknown)=>typeof c==='string'?c:JSON.stringify(c??'');
export const msgHash=(m:Msg)=>crypto.createHash('md5').update(m.role+textOfContent(m.content)).digest('hex');
/* 没带 x-session-id 时的会话绑定:用"第一条 user 消息"(追加/压缩都不变,换会话才变)。
   不用前 3 条:追加一条就把指纹换了,同一会话会被当成新会话(每次全量,慢) */
export const fingerprint=(msgs:Msg[])=>{const first=msgs.find(m=>m.role==='user')||msgs[0]||{role:'',content:''};
  return crypto.createHash('md5').update(msgHash(first as Msg)).digest('hex').slice(0,16)};
/* pi 压缩后会在历史开头写这句:同一次对话被压缩了,不是新会话 */
export const COMPACT_MARK='The conversation history before this point was compacted';
export const bodyOf=(msgs:Msg[])=>msgs.filter(m=>m.role!=='system');
export const chainOf=(msgs:Msg[])=>bodyOf(msgs).map(msgHash);
export const isPrefix=(a:string[],b:string[])=>a.length>0&&a.length<=b.length&&a.every((h,i)=>b[i]===h);
export const hasCompactionMark=(msgs:Msg[])=>msgs.some(m=>textOfContent(m.content).includes(COMPACT_MARK));
// 会话绑定只认 x-session-id:仅 pi 的 sessionAffinityFormat=openrouter 会发这个头
// (openai 格式发 session_id/x-session-affinity,auto 对自建 baseURL 不发,均不适配,历史见 docs/history/DUAL-GATEWAY.md)。
// 返回 undefined=没带头(调用方走指纹回退并告警);带了但非法直接抛错,不静默吞。
export function sessionIdFromHeaders(headers:Record<string,string|string[]|undefined>):string|undefined{
  const raw=headers['x-session-id']; if(raw===undefined)return undefined;
  const id=Array.isArray(raw)?raw[0]:raw;
  if(!/^[A-Za-z0-9._-]{1,128}$/.test(id))throw new Error('invalid x-session-id header: '+JSON.stringify(id));
  return id;}
/* 一个会话只记两样东西:已同步到下游的消息哈希链 + 上次历史长度(识别压缩)。
 * 判定只有一条:缓存链必须是新链的前缀(逐条严格相等)。
 *   命中 -> 只发尾部(小包,快)
 *   压缩(有压缩标记,或历史骤降) -> 会话保留,只发最后一条
 *   其他 -> 发全量(开新会话)
 * 编辑/删除/撤回会让前缀断掉,自然走全量,不需要专门透传。 */
type Shard={chain:string[];lastLen?:number};
export class SessionStore{
  sessions=new Map<string,Shard>(); file=''; cap=+(process.env.AGENTLINE_SEEN_CAP||200);
  /* suffix:同一网关里 rpc/deveco 各用一份账本(.rpc/.deveco),避免同一个文件互相整表覆盖 */
  constructor(suffix=''){ const base=process.env.AGENTLINE_SEEN_FILE||''; this.file=base?base+suffix:''; if(this.file){ try{ const d=JSON.parse(fs.readFileSync(this.file,'utf8')) as Record<string,any>;
      for(const [id,v] of Object.entries(d)) if(v&&Array.isArray(v.chain))
        this.sessions.set(id,{chain:v.chain as string[],lastLen:typeof v.lastLen==='number'?v.lastLen:undefined});
    }catch(e){ if((e as NodeJS.ErrnoException).code!=='ENOENT') throw e; }
    process.once('exit',()=>this.flushSync()); } }
  dirty=false; timer:any=null;
  /* 防抖落盘:每请求同步写整表会把事件循环卡住(几百 KB 序列化+写盘);
     改为 250ms 合并写,进程退出时补一次。丢窗口只会让下次多带几条(前缀更短),不会串会话 */
  save(){ if(!this.file) return; this.dirty=true; if(this.timer) return;
    this.timer=setTimeout(()=>{this.timer=null;this.flushSync()},250); this.timer.unref?.(); }
  flushSync(){ if(!this.file||!this.dirty) return; this.dirty=false;
    try{ fs.mkdirSync(path.dirname(this.file),{recursive:true});
      const d:Record<string,Shard>={}; for(const [id,s] of this.sessions) d[id]=s;
      fs.writeFileSync(this.file,JSON.stringify(d)); }catch(e){ console.error('session store save failed',e); } }
  private trim(){ if(this.sessions.size<=this.cap) return;
    for(const id of [...this.sessions.keys()].slice(0,this.sessions.size-this.cap)) this.sessions.delete(id); }
  /* 没带 x-session-id:按会话起始指纹绑定(前 3 条;追加/压缩都不变,换会话才变) */
  resolve(msgs:Msg[]):string{ const fp=fingerprint(msgs); this.ensure(fp); return fp; }
  ensure(id:string){if(!this.sessions.has(id)){this.sessions.set(id,{chain:[]});this.trim()}return id;}
  /* 返回"这条请求里还没同步给下游的消息"+判定结果;空数组=没有新消息(调用方决定发不发) */
  freshWith(id:string,msgs:Msg[],onCompact?:()=>void):{msgs:Msg[];mode:'hit'|'compact'|'miss'}{this.ensure(id);const s=this.sessions.get(id)!;
    const chain=chainOf(msgs),body=bodyOf(msgs);
    if(isPrefix(s.chain,chain)){const out=body.slice(s.chain.length);s.chain=chain;s.lastLen=msgs.length;this.save();return{msgs:out,mode:'hit'};}
    const shrink=!!s.lastLen&&msgs.length<s.lastLen*0.5;
    if(s.chain.length&&(hasCompactionMark(msgs)||shrink)){
      /* 压缩后让假上下文回落(旧代码语义:归零回到 platform 基线,不更低)。回落动作由调用方注入,
         session.ts 本身不碰配置和账本 */
      onCompact?.();
      s.chain=chain;s.lastLen=msgs.length;this.save();return{msgs:msgs.slice(-1),mode:'compact'};}
    s.chain=chain;s.lastLen=msgs.length;this.save();return{msgs:body,mode:'miss'};}
  fresh(id:string,msgs:Msg[]):Msg[]{return this.freshWith(id,msgs).msgs}
}
