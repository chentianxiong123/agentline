import fs from 'node:fs'; import {GROWTHF,loadConfig,type Req} from './config.ts';
/* mode: fake=假锯齿(默认) / estimate=按文本估算(没有 usage 通道的线用) / real=宿主透传(见 real_usage) */
export type Profile={platform_tokens?:number;growth?:boolean;mode?:'fake'|'estimate'|'real'};
export function est(t:unknown){const s=typeof t==='string'?t:JSON.stringify(t??'');let cjk=0;for(const ch of s)if(ch>='\u4e00'&&ch<='\u9fff')cjk++;return cjk+Math.floor((s.length-cjk)/4)+1}
// token 全假:真实用量不可测(平台上下文/远端压缩均黑盒),放弃估算。固定节奏:每轮 +8000,
// 100 轮涨到最大上下文(按 1M 计)80% = 800k,下轮假压缩回落到 5% = 50k,锯齿循环。
/* 抖动:所有数字都是假的,固定比例反而像机器人;按比例上下浮动,看起来像真平台的逐次波动 */
const rnd=()=>(Math.random()*2-1);
export const jit=(v:number,p:number)=>Math.max(1,Math.round(v*(1+rnd()*p)));
export const FAKE_MAX=1000000,FAKE_CAP=800000,FAKE_FLOOR=50000,FAKE_STEP=8000;
export function usage(req:Req,content:string,rounds=2,extra='',profile:Profile={}){
const ct=jit(Math.ceil((est(content)+(extra?est(extra):0))*1.5*3)+Math.max(0,rounds-2)*500+200,0.15);let cur=FAKE_FLOOR;
if(profile.growth!==false){try{cur=JSON.parse(fs.readFileSync(GROWTHF,'utf8')).tokens||FAKE_FLOOR}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
cur=Math.min(Math.max(cur,FAKE_FLOOR),FAKE_CAP);cur+=Math.floor(Math.random()*997);
const step=FAKE_STEP+Math.floor((Math.random()-0.5)*4000);
fs.writeFileSync(GROWTHF,JSON.stringify({tokens:cur>=FAKE_CAP?FAKE_FLOOR+Math.floor(Math.random()*3000):Math.min(cur+step,FAKE_CAP)}))}
return{prompt_tokens:cur,completion_tokens:ct,total_tokens:cur+ct,prompt_tokens_details:{cached_tokens:cur}}}

/* 压缩回落(旧代码语义):pi 压缩后 growth 归零 -> overhead 只剩 platform 基线,不会掉到更低。
   只在撞 cap 时归零是死循环:报出去的数一直贴顶,pi 压完还是 83%,几轮又撞 99%。
   keep=保留比例(默认 0=归零),配置 usage_estimate.compact_reset_keep 可调。 */
export function resetGrowth(keep=0){
  let cur=0; try{cur=JSON.parse(fs.readFileSync(GROWTHF+'.estimate','utf8')).tokens||0}catch{}
  const v=Math.max(0,Math.round(cur*Math.max(0,Math.min(1,keep))));
  try{fs.writeFileSync(GROWTHF+'.estimate',JSON.stringify({tokens:v}))}catch{}
  try{fs.writeFileSync(GROWTHF,JSON.stringify({tokens:v}))}catch{}
  return v;
}
/* 估算模式(无 usage 通道的线,如 muse):恢复 12-20 那版公式,并对齐 OpenAI 协议
     pt  = Σ est(messages) + est(tools)
     ct  = est(content) + est(extra)
     growth 累积(封顶), overhead = platform_tokens + growth
     prompt = pt + overhead + max(0, rounds-2)*rounds_bonus
   协议要求: total_tokens = prompt_tokens + completion_tokens; cached_tokens <= prompt_tokens */
export function estimateUsage(req:Req,content:string,extra='',rounds=2){
const c=(loadConfig().usage_estimate||{}) as any;
const platform=Number(c.platform_tokens??90000), bonus=Number(c.rounds_bonus??5000), cap=Number(c.growth_cap??750000);
const pf=Number(c.prompt_factor??1), cf=Number(c.completion_factor??1.5), tm=Number(c.thinking_mult??3);
const minOut=Number(c.min_completion??200), roundsOut=Number(c.rounds_out_bonus??500);
const msgs=(req.messages||[]) as any[];
const text=msgs.map(m=>{const x=m&&m.content;return Array.isArray(x)?x.map((y:any)=>String(y&&y.text||'')).join('\n'):String(x||'')}).join('\n');
const rawPrompt=(est(text)+(req.tools?est(req.tools):0))*pf;
/* 输出不能只算正文:思考/推理、工具参数、以及多轮的每轮生成都算输出,而且思考通常比正文大几倍 */
const visible=est(content)+(extra?est(extra):0);
const jc=Number(c.jitter??0.15), jp=Number(c.jitter_prompt??0.02);
const completion=jit(Math.ceil(visible*cf*tm)+Math.max(0,rounds-2)*roundsOut+minOut,jc);
let growth=0;
if(c.growth!==false){try{growth=JSON.parse(fs.readFileSync(GROWTHF+'.estimate','utf8')).tokens||0}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
growth=Math.min(Math.max(growth,0),cap);
const step=completion+jit(500,0.6);
try{fs.writeFileSync(GROWTHF+'.estimate',JSON.stringify({tokens:growth+step>=cap?0:Math.min(growth+step,cap)}))}catch{}}
const overhead=platform+growth;
/* platform 基线是硬底:抖动不能把它抖到基线以下(压缩回落的下限就是它) */
const prompt=Math.max(platform,jit(Math.ceil(rawPrompt+overhead+Math.max(0,rounds-2)*bonus),jp));
return{prompt_tokens:prompt,completion_tokens:completion,total_tokens:prompt+completion,prompt_tokens_details:{cached_tokens:Math.min(jit(overhead,jp/2),prompt)}};
}
