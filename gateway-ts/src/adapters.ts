import type {Adapter} from './adapter.ts';
export class BridgeAdapter implements Adapter{
  name='freepi';constructor(private url:string){}
  async submit(sessionId:string,prompt:string){
    const r=await fetch(this.url+'/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt,sessionId})});
    if(!r.ok)throw new Error('bridge '+r.status);return JSON.stringify(await r.json());}
  async poll(rid:string){return rid;}
  async health(){try{return (await fetch(this.url+'/healthz')).ok;}catch{return false;}}
}
export class QueueAdapter implements Adapter{
  name='muse';
  async submit(sessionId:string,prompt:string){return sessionId+':'+prompt;}
  async poll(rid:string){return rid;}
  async health(){return true;}
}
