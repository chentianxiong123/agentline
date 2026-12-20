export class FakeAgent{
  sessions=new Map<string,string[]>();
  async prompt(sessionId:string,text:string){
    if(!this.sessions.has(sessionId))this.sessions.set(sessionId,[]);
    this.sessions.get(sessionId)!.push(text);
    return {text:'fake:'+text,usage:{input:10,cacheRead:5,cacheWrite:0,output:3}};}
  switch(sessionId:string){if(!this.sessions.has(sessionId))this.sessions.set(sessionId,[]);return sessionId;}
}
