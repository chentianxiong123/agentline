import fs from 'node:fs'; import crypto from 'node:crypto';
import {SEENF,type Msg} from './config.ts'; import {log} from './log.ts';
const MARK='The conversation history before this point was compacted';
function text(c:unknown):string{if(Array.isArray(c))return c.map(p=>{const o=p as Record<string,unknown>;return String(o.text||(o.type==='image_url'?`[图片:${String((o.image_url as Record<string,unknown>)?.url||'').slice(0,80)}]` :''))}).join(' ');return String(c||'')}
export function msgHash(m:Msg){return crypto.createHash('md5').update(String(m.role)+text(m.content)).digest('hex')}
export function check(msgs:Msg[]):boolean{if(msgs.length<=4)return true;
let seen=new Set<string>(); try{seen=new Set(JSON.parse(fs.readFileSync(SEENF,'utf8')))}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}
const hits=msgs.filter(m=>seen.has(msgHash(m))).length;
const compacted=msgs.some(m=>String(m.content||'').startsWith(MARK));
log('cacheguard',{msgs:msgs.length,hits,ratio:+(hits/msgs.length).toFixed(3),compacted});
if(hits/msgs.length<0.5&&!compacted){log('reject',{msgs:msgs.length,hits});return false} return true}
