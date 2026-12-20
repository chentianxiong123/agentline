export class FakeUpstream{async chat(msgs:any[]){return {choices:[{message:{content:'up:'+msgs.length}}]};}}
export class FakeGateway{up:FakeUpstream;constructor(up:FakeUpstream){this.up=up;}
  async handle(msgs:any[]){return this.up.chat(msgs);}}
export class FakeBridge{queue:string[]=[];async prompt(p:string){this.queue.push(p);return {text:'bridge:'+p};}}
