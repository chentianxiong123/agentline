import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import {QUEUE,type Req} from './config.ts';
fs.mkdirSync(QUEUE,{recursive:true});
export function submit(req:Req,sessionId?:string,extra:Record<string,unknown>={}){const rid=crypto.randomUUID().replace(/-/g,'').slice(0,16);
const sid=sessionId||(req as any).sessionId||'default';
if(!/^[A-Za-z0-9._-]{1,128}$/.test(sid))throw new Error('invalid sessionId: '+JSON.stringify(sid));fs.mkdirSync(path.join(QUEUE,sid),{recursive:true});fs.writeFileSync(path.join(QUEUE,rid+'.req.json'),JSON.stringify({id:rid,sessionId:sid,ts:Date.now()/1000,...extra,request:req}));return rid}
export const respPath=(rid:string)=>path.join(QUEUE,rid+'.resp.json');
export const partialPath=(rid:string)=>path.join(QUEUE,rid+'.partial.txt');
export function cleanupOld(maxAge=3600){for(const n of fs.readdirSync(QUEUE)){if(!n.endsWith('.req.json'))continue;
const f=path.join(QUEUE,n); if(Date.now()-fs.statSync(f).mtimeMs>maxAge*1000)
for(const suf of ['.req.json','.resp.json','.partial.txt'])try{fs.unlinkSync(path.join(QUEUE,n.split('.')[0]+suf))}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e}}}
