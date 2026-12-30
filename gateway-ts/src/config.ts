import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs'; import {fileURLToPath} from 'node:url';
export const HOME=process.env.AGENTLINE_HOME||path.join(os.homedir(),'workspace/agentline');
export const QUEUE=process.env.AGENTLINE_QUEUE||path.join(HOME,'queue');
export const TOKEN=process.env.AGENTLINE_TOKEN||'';
export const MODEL=process.env.AGENTLINE_MODEL||'agentline-1';
export const PORT=+(process.env.AGENTLINE_PORT||9400);
export const PLATFORM_TOKENS=+(process.env.AGENTLINE_PLATFORM_TOKENS||90000);
export const LOGF=path.join(HOME,`agentline-${PORT}.jsonl`);
export const GUARD_SEENF=path.join(HOME,'muse.guard.json');
export const GROWTHF=path.join(HOME,'muse.growth.json');
export const GROWTH_ESTF=path.join(HOME,'muse.growth-estimate.json');
export const GROWTH_CAP=+(process.env.AGENTLINE_GROWTH_CAP||660000);
export const IMGDIR=path.join(HOME,'images');
// 一切皆配置:代码同级 agentline.config.json,不新增环境变量。
/* 默认代码同级 agentline.config.json;部署/测试可用 AGENTLINE_CONFIG 指另一份(只指位置,值仍在文件里) */
export const CONFIGF=process.env.AGENTLINE_CONFIG||path.join(path.dirname(fileURLToPath(import.meta.url)),'..','agentline.config.json');
export type RpcRoute={models:string[];model_map?:Record<string,string>;url:string;callback?:string;platform_tokens?:number;real_usage?:boolean;usage_mode?:'fake'|'estimate';ledger?:string};
export type DevecoRoute={models:string[];url:string;callback?:string;token?:string;user?:string;agent?:string;provider?:string;model?:string;real_usage?:boolean;usage_mode?:'fake'|'estimate'};
export type BridgeRoute={models:string[];url:string;callback?:string;model_map?:Record<string,string>;platform_tokens?:number;real_usage?:boolean;usage_mode?:'fake'|'estimate'};
export type UsageEstimate={prompt_factor?:number;completion_factor?:number;hidden_prompt_tokens?:number};
export type LogLevel='debug'|'info'|'warn'|'error'|'off';
export type Config={rpc:RpcRoute[];bridge?:BridgeRoute[];deveco?:DevecoRoute[];forward_usage?:'upstream'|'estimate';usage_mode?:'fake'|'estimate';usage_estimate?:UsageEstimate;log_level?:LogLevel;log_max_mb?:number;max_body_mb?:number};
/* 配置缓存:按文件 mtimeNs+size 判变化,不用每条请求都读盘+解析 */
let _cfgF='',_cfgKey='',_cfg:Config|null=null;
export function loadConfig(f=CONFIGF):Config{
  let key='';try{const st=fs.statSync(f,{bigint:true});key=st.mtimeNs.toString()+':'+st.size.toString()}catch{key=''}
  if(_cfg&&f===_cfgF&&key&&key===_cfgKey)return _cfg;
  try{const j=JSON.parse(fs.readFileSync(f,'utf8'));
    const c:Config={rpc:Array.isArray(j.rpc)?j.rpc:[],bridge:Array.isArray(j.bridge)?j.bridge:[],deveco:Array.isArray(j.deveco)?j.deveco:[],forward_usage:j.forward_usage,usage_mode:j.usage_mode,usage_estimate:j.usage_estimate,log_level:j.log_level,log_max_mb:j.log_max_mb,max_body_mb:j.max_body_mb};
    if(key){_cfgF=f;_cfgKey=key;_cfg=c}return c}catch{return{rpc:[]}}}
export type Msg={role:string;content?:unknown;[k:string]:unknown};
export type Img={type:'image';data:string;mimeType:string};
export type Req={model?:string;messages?:Msg[];tools?:unknown[];stream?:boolean;stream_options?:{include_usage?:boolean};images?:Img[];[k:string]:unknown};
export type Resp={content?:string;tool_calls?:unknown[];reasoning_content?:string;rounds?:number;usage?:unknown;finish?:string;error?:{message:string;code:string}};
