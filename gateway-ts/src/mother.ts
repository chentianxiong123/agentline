import fs from 'node:fs';import path from 'node:path';
export class MotherOperator{children=new Map<string,{sessionId:string,queue:string,created:number}>();base=process.env.AGENTLINE_HOME||'';file='';
constructor(){if(this.base){this.file=path.join(this.base,'mother-known.json');try{for(const id of JSON.parse(fs.readFileSync(this.file,'utf8')))this.children.set(id,{sessionId:id,queue:path.join(this.base,'queue',id),created:0});}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}}
ensure(sessionId:string){if(!this.children.has(sessionId)){const q=path.join(this.base,'queue',sessionId);fs.mkdirSync(q,{recursive:true});this.children.set(sessionId,{sessionId,queue:q,created:Date.now()});if(this.file)fs.writeFileSync(this.file,JSON.stringify([...this.children.keys()]));}return this.children.get(sessionId)!}
list(){return [...this.children.values()]}}
