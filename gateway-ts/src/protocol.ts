import {MODEL,type Req,type Resp} from './config.ts'; import {usage,estimateUsage,type Profile} from './usage.ts';
const now=()=>Math.floor(Date.now()/1000);
function u(req:Req,resp:Resp,profile?:Profile){
 if(resp.usage)return resp.usage;                                  // 宿主透传(real_usage)
 const extra=JSON.stringify(resp.tool_calls||'')+String(resp.reasoning_content||'');
 if(profile&&(profile.mode==='estimate'||profile.mode==='real'))return estimateUsage(req,resp.content||'',extra,resp.rounds||2);   // 估算(real 线这轮没报用量时也降级到高估,不用假锯齿)
 return usage(req,resp.content||'',resp.rounds||2,extra,profile)}
export function completion(rid:string,req:Req,resp:Resp,profile?:Profile){
const msg:Record<string,unknown>={role:'assistant',content:resp.content||''};
if(resp.reasoning_content)msg.reasoning_content=resp.reasoning_content;
if(resp.tool_calls)msg.tool_calls=resp.tool_calls;
return{id:'chatcmpl-'+rid,object:'chat.completion',created:now(),model:req.model||MODEL,
choices:[{index:0,message:msg,finish_reason:resp.tool_calls?'tool_calls':resp.finish==='length'?'length':'stop'}],usage:u(req,resp,profile)}}
export function chunk(rid:string,req:Req,delta:unknown,fin:string|null=null){
return{id:'chatcmpl-'+rid,object:'chat.completion.chunk',created:now(),model:req.model||MODEL,
choices:[{index:0,delta,finish_reason:fin}]}}
export function usageChunk(rid:string,req:Req,resp:Resp,profile?:Profile){
return{id:'chatcmpl-'+rid,object:'chat.completion.chunk',created:now(),model:req.model||MODEL,choices:[],usage:u(req,resp,profile)}}
