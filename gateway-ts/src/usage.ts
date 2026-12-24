import fs from 'node:fs'; import {GROWTHF,type Req} from './config.ts';
export type Profile={platform_tokens?:number;growth?:boolean};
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
