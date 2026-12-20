import fs from 'node:fs'; import {PLATFORM_TOKENS,GROWTHF,type Req} from './config.ts';
export type Profile={platform_tokens?:number;growth?:boolean};
export function est(t:unknown){const s=typeof t==='string'?t:JSON.stringify(t??'');let cjk=0;for(const ch of s)if(ch>='\u4e00'&&ch<='\u9fff')cjk++;return cjk+Math.floor((s.length-cjk)/4)+1}
export function usage(req:Req,content:string,rounds=2,extra='',profile:Profile={}){
let pt=(req.messages||[]).reduce((a,m)=>a+est(m.content),0)+est(req.tools||[]);
const ct=est(content)+(extra?est(extra):0); let growth=0;
if(profile.growth!==false){try{growth=JSON.parse(fs.readFileSync(GROWTHF,'utf8')).tokens||0}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
fs.writeFileSync(GROWTHF,JSON.stringify({tokens:growth+ct+500}))}
const overhead=(profile.platform_tokens??PLATFORM_TOKENS)+growth;
const prompt=pt+overhead+Math.max(0,rounds-2)*5000;
return{prompt_tokens:prompt,completion_tokens:ct,total_tokens:prompt+ct,prompt_tokens_details:{cached_tokens:overhead}}}
