import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path';
export type Msg={role:string;content?:unknown};
export const msgHash=(m:Msg)=>crypto.createHash('md5').update(m.role+JSON.stringify(m.content||'')).digest('hex');
/* 没有 x-session-id 时的回落指纹:用"第一条 user 消息"(稳定,压缩/追加都不会变),
   没有 user 消息就用第一条消息。注意:不同会话若首条 user 相同会撞,所以日志里标 prefix-only。 */
export const fingerprint=(msgs:Msg[])=>{const first=msgs.find(m=>m.role==='user')||msgs[0]||{role:'',content:''};
  return crypto.createHash('md5').update(msgHash(first as Msg)).digest('hex').slice(0,16)};
/* 会话绑定只认 x-session-id:仅 pi 的 sessionAffinityFormat=openrouter 会发这个头
 * (openai 格式发 session_id/x-session-affinity,auto 对自建 baseURL 不发,均不适配)。
 * 返回 undefined=没带头(调用方回落指纹);带了但非法直接抛错,不静默吞。 */
export function sessionIdFromHeaders(headers:Record<string,string|string[]|undefined>):string|undefined{
  const raw=headers['x-session-id']; if(raw===undefined)return undefined;
  const id=Array.isArray(raw)?raw[0]:raw;
  if(!/^[A-Za-z0-9._-]{1,128}$/.test(id))throw new Error('invalid x-session-id header: '+JSON.stringify(id));
  return id;}

/* pi 压缩后会在历史开头写这句,用来识别"同一次对话被压缩了",不能当成新会话 */
export const COMPACT_MARK='The conversation history before this point was compacted';
export const bodyOf=(msgs:Msg[])=>msgs.filter(m=>m.role!=='system');
export const chainOf=(msgs:Msg[])=>bodyOf(msgs).map(msgHash);
export const isPrefix=(a:string[],b:string[])=>a.length>0&&a.length<=b.length&&a.every((h,i)=>b[i]===h);
export const hasCompactionMark=(msgs:Msg[])=>msgs.some(m=>JSON.stringify(m.content||'').includes(COMPACT_MARK));

/* 前缀缓存表:key = `sid|线`,value = 已同步的消息哈希链 + 下游会话句柄。
 * 命中判定只有一条:缓存链必须是新请求链的前缀(逐条严格相等),且下游句柄还活着。
 * 命中就发尾部增量;否则开新会话发全量(压缩标记例外:保留会话,只替换链)。 */
export type Entry={chain:string[];handle:string;lastUsed:number;lastReply?:string};
export class ChainStore{
  entries=new Map<string,Entry>(); file=process.env.AGENTLINE_SEEN_FILE||''; cap=+(process.env.AGENTLINE_SEEN_CAP||200);
  constructor(){if(this.file){try{const d=JSON.parse(fs.readFileSync(this.file,'utf8'));
    for(const [k,v] of Object.entries(d as Record<string,Entry>)){if(v&&Array.isArray(v.chain))this.entries.set(k,{chain:v.chain,handle:String(v.handle??''),lastUsed:Number(v.lastUsed||0),lastReply:v.lastReply})}}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}}}
  save(){if(!this.file)return;try{fs.mkdirSync(path.dirname(this.file),{recursive:true});fs.writeFileSync(this.file,JSON.stringify(Object.fromEntries(this.entries)))}catch(e){console.error('chain store save failed',e)}}
  get(key:string){return this.entries.get(key)}
  set(key:string,chain:string[],handle:string,lastReply?:string){this.entries.set(key,{chain,handle,lastUsed:Date.now(),lastReply});
    if(this.entries.size>this.cap){const sorted=[...this.entries].sort((a,b)=>a[1].lastUsed-b[1].lastUsed);for(const [k] of sorted.slice(0,this.entries.size-this.cap))this.entries.delete(k)}
    this.save()}
  drop(key:string){this.entries.delete(key);this.save()}
}
/* 命中判定(三条线共用):返回 mode + 要发给下游的 prompt
 *   compact —— 有压缩标记且同 key 有记录:保留会话,只发最后一条
 *   hit     —— 缓存链是新链前缀且句柄活着:发尾部增量
 *   empty   —— 前缀完全一致、没有新消息:回 no_new_messages,别让下游干等
 *   miss    —— 其他(编辑/删除/跨线/下游被回收/首见):开新会话,发全量文本历史
 */
export type ChainDecision={mode:'compact'|'hit'|'empty'|'miss';delta:Msg[];chain:string[];fresh:boolean};
export function decideChain(store:ChainStore,key:string,msgs:Msg[],handleNow:string,flat?:(m:Msg)=>string):ChainDecision{
  const body=bodyOf(msgs),chain=chainOf(msgs),last=body[body.length-1],e=store.get(key);
  const alive=!!e&&e.handle===handleNow;
  if(e&&hasCompactionMark(msgs)&&e.chain.length)return{mode:'compact',delta:[last],chain,fresh:false};
  if(alive&&isPrefix(e!.chain,chain)){let delta=body.slice(e!.chain.length);
    /* 客户端的 assistant 回合如果正是我们上一轮生成的那条,就是回显,别再发给下游 */
    if(flat&&e!.lastReply!==undefined)while(delta.length&&delta[0].role==='assistant'&&flat(delta[0])===e!.lastReply)delta=delta.slice(1);
    if(!delta.length)return{mode:'empty',delta:[],chain,fresh:false};
    return{mode:'hit',delta,chain,fresh:false}}
  return{mode:'miss',delta:body,chain,fresh:true};
}
export type Decide={mode:ChainDecision['mode'];prompt:string;chain:string[];fresh:boolean};
export function decide(store:ChainStore,key:string,msgs:Msg[],text:{delta:(m:Msg[])=>string;full:(m:Msg[])=>string;flat?:(m:Msg)=>string},handleNow:string):Decide{
  const d=decideChain(store,key,msgs,handleNow,text.flat);
  return{mode:d.mode,chain:d.chain,fresh:d.fresh,prompt:d.mode==='empty'?'':text[d.mode==='miss'?'full':'delta'](d.delta)};
}
