import fs from 'node:fs'; import {LOGF} from './config.ts';
/* JSONL 事件日志:按端口分文件(agentline-<port>.jsonl),超 5MB 轮转成 .1。
   只记有用的:req/resp/resp-error/timeout/compaction-intercept/summarization-req/guard-reject/image。 */
let n=0;
function rotate(){try{const s=fs.statSync(LOGF);if(s.size>5*1024*1024)fs.renameSync(LOGF,LOGF+'.1')}catch{}}
export function log(event:string,kw:Record<string,unknown>={}){try{if(++n%200===0)rotate();fs.appendFileSync(LOGF,JSON.stringify({...kw,event,ts:Date.now()/1000})+'\n')}catch(e){console.error('log write failed',e)}}
