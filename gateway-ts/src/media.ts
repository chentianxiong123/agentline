import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import {IMGDIR,type Req} from './config.ts'; import {log} from './log.ts';
export function extractImages(req:Req){
 for(const m of req.messages||[]){
  if(!Array.isArray(m.content))continue;
  for(const part of m.content as Record<string,unknown>[]){
   if(!part||typeof part!=='object')continue;
   const url=String((part.image_url as Record<string,unknown>)?.url||part.url||'');
   if(!url.startsWith('data:image/'))continue;
   const mm=url.match(/^data:image\/(\w+);base64,(.*)$/s); if(!mm)continue;
   const data=Buffer.from(mm[2],'base64'); fs.mkdirSync(IMGDIR,{recursive:true});
   const ext=['jpeg','jpg'].includes(mm[1])?'jpg':mm[1];
   const f=path.join(IMGDIR,crypto.createHash('md5').update(data).digest('hex').slice(0,16)+'.'+ext);
   if(!fs.existsSync(f)){fs.writeFileSync(f,data);log('image',{file:f,bytes:data.length})}
   for(const k of Object.keys(part))delete part[k];
   part.type='text'; part.text='[图片文件:'+f+' 用read工具看这张图]';
  }
 }
}
