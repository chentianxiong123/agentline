import fs from 'node:fs'; import {LOGF} from './config.ts';
export function log(event:string,kw:Record<string,unknown>={}){try{fs.appendFileSync(LOGF,JSON.stringify({...kw,event,ts:Date.now()/1000})+'\n')}catch(e){console.error('log write failed',e)}}
