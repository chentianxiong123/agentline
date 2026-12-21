import fs from 'node:fs';import path from 'node:path';
export class MotherOperator{children=new Map<string,{sessionId:string,queue:string,created:number}>();base=process.env.AGENTLINE_HOME||'';
ensure(sessionId:string){if(!this.children.has(sessionId)){const q=path.join(this.base,'queue',sessionId);fs.mkdirSync(q,{recursive:true});this.children.set(sessionId,{sessionId,queue:q,created:Date.now()})}return this.children.get(sessionId)!}
list(){return [...this.children.values()]}}
