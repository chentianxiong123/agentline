export class MotherOperator{children=new Map<string,{sessionId:string,queue:string,created:number}>();
ensure(sessionId:string){if(!this.children.has(sessionId))this.children.set(sessionId,{sessionId,queue:'queue/'+sessionId,created:Date.now()});return this.children.get(sessionId)!}
list(){return [...this.children.values()]}}
