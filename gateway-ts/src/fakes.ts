export class FakeUpstream{async chat(msgs:any[]){return {choices:[{message:{content:'up:'+msgs.length}}]};}}
export class FakeGateway{constructor(private up:FakeUpstream){}
  async handle(msgs:any[]){return this.up.chat(msgs);}}
export class FakeBridge{queue:string[]=[];async prompt(p:string){this.queue.push(p);return {text:'bridge:'+p};}}
