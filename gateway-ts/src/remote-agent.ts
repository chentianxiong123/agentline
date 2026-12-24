// 统一远端 agent 接口: 新 agent 只实现这四件事
export interface RemoteAgent {
  submit(sessionId:string, prompt:string):Promise<string>; // 返回 rid
  events(rid:string):AsyncIterable<{type:'reasoning'|'text'|'tool'|'done'|'error', delta?:string, tool?:unknown}>;
  abort(rid:string):Promise<void>;
  toolResult(callId:string, result:string):Promise<void>;
}
