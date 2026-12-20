import fs from 'node:fs';import path from 'node:path';
export function cleanupQueue(dir:string,maxAgeMs=864e5,now=Date.now()):number{
  let n=0;for(const f of fs.readdirSync(dir)){const p=path.join(dir,f);
    if(now-fs.statSync(p).mtimeMs>maxAgeMs){fs.unlinkSync(p);n++;}}return n;}
