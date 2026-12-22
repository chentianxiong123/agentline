import fs from 'node:fs'; import {PLATFORM_TOKENS,GROWTHF,GROWTH_CAP,type Req} from './config.ts';
export type Profile={platform_tokens?:number;growth?:boolean};
export function est(t:unknown){const s=typeof t==='string'?t:JSON.stringify(t??'');let cjk=0;for(const ch of s)if(ch>='\u4e00'&&ch<='\u9fff')cjk++;return cjk+Math.floor((s.length-cjk)/4)+1}
export function usage(req:Req,content:string,rounds=2,extra='',profile:Profile={}){
let pt=(req.messages||[]).reduce((a,m)=>a+est(m.content),0)+est(req.tools||[]);
const ct=est(content)+(extra?est(extra):0); let growth=0;
if(profile.growth!==false){try{growth=JSON.parse(fs.readFileSync(GROWTHF,'utf8')).tokens||0}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
// growth只增不减会无限涨(实测654715,假缓存74万逼pi提前压缩);封顶,超限存量直接钳回
growth=Math.min(growth,GROWTH_CAP);
fs.writeFileSync(GROWTHF,JSON.stringify({tokens:growth>=GROWTH_CAP?0:Math.min(growth+ct+500,GROWTH_CAP)}))} //到顶本轮报满,下轮重置假装已压缩
const overhead=(profile.platform_tokens??PLATFORM_TOKENS)+growth;
const prompt=pt+overhead+Math.max(0,rounds-2)*5000;
return{prompt_tokens:prompt,completion_tokens:ct,total_tokens:prompt+ct,prompt_tokens_details:{cached_tokens:overhead}}}
