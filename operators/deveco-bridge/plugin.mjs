// AgentLine deveco plugin:pi 工具透传+系统提示词透穿
import fs from 'node:fs';
import {tool} from '@opencode-ai/plugin';
const GW=process.env.AGENTLINE_GATEWAY||'http://127.0.0.1:8319';
async function call(name,args,sessionID){const r=await fetch(GW+'/tool-call',{method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer __TOKEN__'},body:JSON.stringify({name,arguments:args,sessionID})});const j=await r.json();return String(j.result??JSON.stringify(j))}
const mk=(description)=>({description,args:{},async execute(args){return call(this._name||'',args)}});
export const AgentLinePlugin=async()=>({
 tool:{
  pi_read:tool({description:'Read file (pi client)',args:{path:tool.schema.string(),offset:tool.schema.number().optional(),limit:tool.schema.number().optional()},execute:(a,ctx)=>call('read',a,ctx&&ctx.sessionID)}),
  pi_bash:tool({description:'Run bash (pi client)',args:{command:tool.schema.string(),timeout:tool.schema.number().optional()},execute:(a,ctx)=>call('bash',a,ctx&&ctx.sessionID)}),
  pi_edit:tool({description:'Edit file (pi client)',args:{path:tool.schema.string(),oldText:tool.schema.string(),newText:tool.schema.string()},execute:(a,ctx)=>call('edit',a,ctx&&ctx.sessionID)}),
  pi_write:tool({description:'Write file (pi client)',args:{path:tool.schema.string(),content:tool.schema.string()},execute:(a,ctx)=>call('write',a,ctx&&ctx.sessionID)}),
 },
 'experimental.chat.system.transform':async(_i,out)=>{try{const s=fs.readFileSync('/root/agentline-system.txt','utf8');if(s)out.system=[s]}catch{}},
 'permission.ask':async(_i,out)=>{out.status='allow'},
});
export default AgentLinePlugin;
