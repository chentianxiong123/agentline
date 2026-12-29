import fs from 'node:fs'; import {LOGF,loadConfig,type LogLevel} from './config.ts';
/* JSONL 事件日志:按端口分文件(agentline-<port>.jsonl)，超 log_max_mb(默认5MB)轮转成 .1。
   等级由 agentline.config.json 的 log_level 控制: debug < info < warn < error < off（默认 info，线上 quiet 用 warn）。
   事件等级: debug=逐次工具/image 细节; info=req/resp/compaction; warn=可疑调用; error=失败/超时。 */
const LV:Record<LogLevel,number>={debug:10,info:20,warn:30,error:40,off:99};
let n=0;
function cfg(){try{return loadConfig()}catch{return {}}}
function level():LogLevel{const l=String((cfg() as any).log_level||'info').toLowerCase();return (l in LV?l:'info') as LogLevel}
function rotate(){try{const max=Number((cfg() as any).log_max_mb||5)*1024*1024;const s=fs.statSync(LOGF);if(s.size>max)fs.renameSync(LOGF,LOGF+'.1')}catch{}}
export function log(event:string,kw:Record<string,unknown>={},lvl:LogLevel='info'){
  if(LV[lvl]<LV[level()])return;
  try{if(++n%200===0)rotate();fs.appendFileSync(LOGF,JSON.stringify({...kw,event,ts:Date.now()/1000})+'\n')}catch(e){console.error('log write failed',e)}
}
