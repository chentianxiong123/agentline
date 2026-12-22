// AgentLine deveco plugin:pi 工具透传+系统提示词透穿
import fs from 'node:fs';
const GW=process.env.AGENTLINE_GATEWAY||'http://192.168.123.1:8329';
async function call(name,args){const r=await fetch(GW+'/tool-call',{method:'POST',headers:{'Content-Type':'application/json',authorization:'Bearer 123456'},body:JSON.stringify({name,arguments:args})});const j=await r.json();return String(j.result??JSON.stringify(j))}
const mk=(description)=>({description,args:{},async execute(args){return call(this._name||'',args)}});
export const AgentLinePlugin=async()=>({
 tool:{
  pi_read:{description:'Read file (pi client)',args:{path:{type:'string'}},execute:(a)=>call('read',a)},
  pi_bash:{description:'Run bash (pi client)',args:{command:{type:'string'}},execute:(a)=>call('bash',a)},
  pi_edit:{description:'Edit file (pi client)',args:{path:{type:'string'},oldText:{type:'string'},newText:{type:'string'}},execute:(a)=>call('edit',a)},
  pi_write:{description:'Write file (pi client)',args:{path:{type:'string'},content:{type:'string'}},execute:(a)=>call('write',a)},
 },
 'experimental.chat.system.transform':async(_i,out)=>{try{const s=fs.readFileSync('/root/agentline-system.txt','utf8');if(s)out.system=[s]}catch{}},
 'permission.ask':async(_i,out)=>{out.status='allow'},
});
export default AgentLinePlugin;
