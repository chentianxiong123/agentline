import {spawn,ChildProcess} from 'node:child_process';
import type {RpcRoute,Resp} from './config.ts';
/* RPC 线:每个 session 一条 ssh 常驻 free-pi-cli 进程,stdin 写 prompt,stdout 按行读 JSON 事件。
   主机/命令/model 全部来自 agentline.config.json,代码里不留死地址。 */
export class RpcOperator{guard=false;cfg:RpcRoute;profile;procs=new Map<string,ChildProcess>();done=new Map<string,Resp>();reasoning=new Map<string,string>();textPartial=new Map<string,string>();
constructor(cfg:RpcRoute){this.cfg=cfg;this.profile={platform_tokens:cfg.platform_tokens??12000,growth:true}}
partial(rid:string){return this.textPartial.get(rid)||''}partialReasoning(rid:string){return this.reasoning.get(rid)||''}
/* 一行 stdout -> 状态。message_update 累增量,agent_end 落结果。 */
handleLine(sid:string,line:string){if(!line.trim())return;let ev:any;try{ev=JSON.parse(line)}catch{return}
if(ev.type==='message_update'){const e=ev.assistantMessageEvent;if(e?.type==='text_delta')this.textPartial.set(sid,(this.textPartial.get(sid)||'')+e.delta);if(e?.type==='thinking_delta')this.reasoning.set(sid,(this.reasoning.get(sid)||'')+e.delta)}
else if(ev.type==='agent_end'){const text=this.textPartial.get(sid)||'',reasoning=this.reasoning.get(sid)||'';
this.done.set(sid,{content:text,reasoning_content:(reasoning&&reasoning!==text)?reasoning:undefined})}}
spawnFor(sid:string){return spawn('ssh',[this.cfg.ssh,this.cfg.remote],{stdio:['pipe','pipe','pipe']})}
ensure(sid:string){const old=this.procs.get(sid);if(old&&old.exitCode===null&&!old.killed)return old;const p=this.spawnFor(sid);this.procs.set(sid,p);let buf='';
p.stdout!.on('data',(d:Buffer)=>{buf+=d.toString();let i;while((i=buf.indexOf('\n'))>=0){const line=buf.slice(0,i);buf=buf.slice(i+1);this.handleLine(sid,line)}});
p.on('close',()=>{if(this.procs.get(sid)===p)this.procs.delete(sid)});p.on('error',()=>{if(this.procs.get(sid)===p)this.procs.delete(sid)});return p}
submit(req:any,sessionId='default'){const p=this.ensure(sessionId);this.textPartial.set(sessionId,'');this.reasoning.set(sessionId,'');const msgs=req.messages||[];const last=msgs[msgs.length-1];const prompt=String(last?.content||'');
p.stdin!.write(JSON.stringify({id:sessionId,type:'prompt',message:prompt})+'\n');return sessionId}
poll(rid:string){const v=this.done.get(rid);if(v){this.done.delete(rid);return v}return null}
abort(rid:string){this.procs.get(rid)?.stdin!.write(JSON.stringify({type:'abort'})+'\n')}}
