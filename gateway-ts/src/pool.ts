import {ChainStore,decideChain,fingerprint,type Msg} from './session.ts';
export class SessionPool{
  store=new ChainStore();
  slots=new Map<string,{queue:Msg[][];busy:boolean}>();
  submit(msgs:Msg[],headerSessionId?:string):{sessionId:string;fresh:Msg[]}{
    const sessionId=headerSessionId||fingerprint(msgs);
    const d=decideChain(this.store,sessionId+'|pool',msgs,'pool');
    if(d.mode!=='empty')this.store.set(sessionId+'|pool',d.chain,'pool');
    const fresh=d.delta;
    if(!this.slots.has(sessionId))this.slots.set(sessionId,{queue:[],busy:false});
    this.slots.get(sessionId)!.queue.push(fresh);
    return{sessionId,fresh};}
  stats(){return{sessions:this.slots.size,queued:[...this.slots.values()].reduce((a,s)=>a+s.queue.length,0)}}
}
