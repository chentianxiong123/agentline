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

/* 估算模式(无 usage 通道的线,如 muse):恢复 12-20 那版公式,并对齐 OpenAI 协议
     pt  = Σ est(messages) + est(tools)
     ct  = est(content) + est(extra)
     growth 累积(封顶), overhead = platform_tokens + growth
     prompt = pt + overhead + max(0, rounds-2)*rounds_bonus
   协议要求: total_tokens = prompt_tokens + completion_tokens; cached_tokens <= prompt_tokens */
export function estimateUsage(req:Req,content:string,extra='',rounds=2){
const c=(loadConfig().usage_estimate||{}) as any;
const platform=Number(c.platform_tokens??90000), bonus=Number(c.rounds_bonus??5000), cap=Number(c.growth_cap??750000);
const msgs=(req.messages||[]) as any[];
const pt=msgs.reduce((a:number,m:any)=>a+est(m&&m.content),0)+(req.tools?est(req.tools):0);
const ct=est(content)+(extra?est(extra):0);
let growth=0;
if(c.growth!==false){try{growth=JSON.parse(fs.readFileSync(GROWTHF+'.estimate','utf8')).tokens||0}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
growth=Math.min(Math.max(growth,0),cap);
try{fs.writeFileSync(GROWTHF+'.estimate',JSON.stringify({tokens:growth+ct+500>=cap?0:Math.min(growth+ct+500,cap)}))}catch{}}
const overhead=platform+growth;
const prompt=pt+overhead+Math.max(0,rounds-2)*bonus;
return{prompt_tokens:prompt,completion_tokens:ct,total_tokens:prompt+ct,prompt_tokens_details:{cached_tokens:Math.min(overhead,prompt)}};
}
