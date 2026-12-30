import {SessionStore,type Msg} from './session.ts';
export class SessionPool{
  store=new SessionStore('muse');
  slots=new Map<string,{queue:Msg[][];busy:boolean}>();
  submit(msgs:Msg[],headerSessionId?:string):{sessionId:string;fresh:Msg[]}{
    const sessionId=headerSessionId?this.store.ensure(headerSessionId):this.store.resolve(msgs);
    const fresh=this.store.fresh(sessionId,msgs);
    if(!this.slots.has(sessionId))this.slots.set(sessionId,{queue:[],busy:false});
    this.slots.get(sessionId)!.queue.push(fresh);
    return{sessionId,fresh};}
  stats(){return{sessions:this.slots.size,queued:[...this.slots.values()].reduce((a,s)=>a+s.queue.length,0)}}
}
