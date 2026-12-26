import fs from 'node:fs'; import {GROWTHF,loadConfig,type Req} from './config.ts';
/* mode: fake=假锯齿(默认) / estimate=按文本估算(没有 usage 通道的线用) / real=宿主透传(见 real_usage) */
export type Profile={platform_tokens?:number;growth?:boolean;mode?:'fake'|'estimate'|'real'};
export function est(t:unknown){const s=typeof t==='string'?t:JSON.stringify(t??'');let cjk=0;for(const ch of s)if(ch>='\u4e00'&&ch<='\u9fff')cjk++;return cjk+Math.floor((s.length-cjk)/4)+1}
// token 全假:真实用量不可测(平台上下文/远端压缩均黑盒),放弃估算。固定节奏:每轮 +8000,
// 100 轮涨到最大上下文(按 1M 计)80% = 800k,下轮假压缩回落到 5% = 50k,锯齿循环。
export const FAKE_MAX=1000000,FAKE_CAP=800000,FAKE_FLOOR=50000,FAKE_STEP=8000;
export function usage(req:Req,content:string,rounds=2,extra='',profile:Profile={}){
const ct=est(content)+(extra?est(extra):0);let cur=FAKE_FLOOR;
if(profile.growth!==false){try{cur=JSON.parse(fs.readFileSync(GROWTHF,'utf8')).tokens||FAKE_FLOOR}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
cur=Math.min(Math.max(cur,FAKE_FLOOR),FAKE_CAP);cur+=Math.floor(Math.random()*997);
const step=FAKE_STEP+Math.floor((Math.random()-0.5)*4000);
fs.writeFileSync(GROWTHF,JSON.stringify({tokens:cur>=FAKE_CAP?FAKE_FLOOR+Math.floor(Math.random()*3000):Math.min(cur+step,FAKE_CAP)}))}
return{prompt_tokens:cur,completion_tokens:ct,total_tokens:cur+ct,prompt_tokens_details:{cached_tokens:cur}}}

/* 估算模式(拿不到宿主 usage 的线,如 muse):
   原则是**故意高估**——平台侧太多东西不透明(隐藏系统提示/技能、工具 schema、思考、重试、压缩),
   按"看得见的文本"算一定偏小。所以:
     prompt  = (所有 messages 文本 + tools schema + hidden_prompt_tokens) * prompt_factor
     completion = (回复正文 + 思考 + tool_calls) * completion_factor
   因子可在 agentline.config.json 的 usage_estimate 里改。 */
export function estimateUsage(req:Req,content:string,extra=''){
const c=(loadConfig().usage_estimate||{}) as any;
const pf=Number(c.prompt_factor??1.4),cf=Number(c.completion_factor??1.5),hidden=Number(c.hidden_prompt_tokens??2000);
const msgs=(req.messages||[]) as any[];
const text=msgs.map(m=>{const x=m&&m.content;return Array.isArray(x)?x.map((y:any)=>String(y&&y.text||'')).join('\n'):String(x||'')}).join('\n');
const rawPrompt=est(text)+(req.tools?est(req.tools):0)+hidden;          // 工具 schema 与平台隐藏提示也算进去
const rawCompletion=est(content)+(extra?est(extra):0);
const prompt_tokens=Math.ceil(rawPrompt*pf),completion_tokens=Math.ceil(rawCompletion*cf);
return{prompt_tokens,completion_tokens,total_tokens:prompt_tokens+completion_tokens,prompt_tokens_details:{cached_tokens:0},estimated:true};
}
