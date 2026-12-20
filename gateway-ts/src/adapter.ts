export interface Adapter{
  name:string;
  submit(sessionId:string,prompt:string):Promise<string>;
  poll(rid:string):Promise<unknown>;
  health():Promise<boolean>;
}
export class AdapterRegistry{
  adapters=new Map<string,Adapter>();
  register(a:Adapter){this.adapters.set(a.name,a);}
  get(name:string){const a=this.adapters.get(name);if(!a)throw new Error('unknown adapter '+name);return a;}
}
