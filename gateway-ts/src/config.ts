import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs'; import {fileURLToPath} from 'node:url';
export const HOME=process.env.AGENTLINE_HOME||path.join(os.homedir(),'workspace/agentline');
export const QUEUE=process.env.AGENTLINE_QUEUE||path.join(HOME,'queue');
export const TOKEN=process.env.AGENTLINE_TOKEN||'';
export const MODEL=process.env.AGENTLINE_MODEL||'agentline-1';
export const TIMEOUT=+(process.env.AGENTLINE_TIMEOUT||600);
export const PORT=+(process.env.AGENTLINE_PORT||8317);
export const PLATFORM_TOKENS=+(process.env.AGENTLINE_PLATFORM_TOKENS||90000);
export const LOGF=path.join(HOME,`agentline-${PORT}.jsonl`);
export const SEENF=path.join(HOME,'seen.json');
export const GROWTHF=path.join(HOME,'operator_growth.json');
export const GROWTH_CAP=+(process.env.AGENTLINE_GROWTH_CAP||660000);
export const IMGDIR=path.join(HOME,'images');
// 一切皆配置:代码同级 agentline.config.json,不新增环境变量。
/* 默认代码同级 agentline.config.json;部署/测试可用 AGENTLINE_CONFIG 指另一份(只指位置,值仍在文件里) */
export const CONFIGF=process.env.AGENTLINE_CONFIG||path.join(path.dirname(fileURLToPath(import.meta.url)),'..','agentline.config.json');
export type RpcRoute={models:string[];url:string;callback?:string;platform_tokens?:number;real_usage?:boolean;usage_mode?:'fake'|'estimate'};
export type DevecoRoute={models:string[];url:string;callback?:string;token?:string;agent?:string;real_usage?:boolean;usage_mode?:'fake'|'estimate'};
export type UsageEstimate={prompt_factor?:number;completion_factor?:number;hidden_prompt_tokens?:number};
export type Config={rpc:RpcRoute[];deveco?:DevecoRoute[];forward_usage?:'upstream'|'estimate';usage_mode?:'fake'|'estimate';usage_estimate?:UsageEstimate};
export function loadConfig(f=CONFIGF):Config{try{const j=JSON.parse(fs.readFileSync(f,'utf8'));return{rpc:Array.isArray(j.rpc)?j.rpc:[],deveco:Array.isArray(j.deveco)?j.deveco:[],forward_usage:j.forward_usage,usage_mode:j.usage_mode,usage_estimate:j.usage_estimate}}catch{return{rpc:[]}}}
export type Msg={role:string;content?:unknown;[k:string]:unknown};
export type Img={type:'image';data:string;mimeType:string};
export type Req={model?:string;messages?:Msg[];tools?:unknown[];stream?:boolean;stream_options?:{include_usage?:boolean};images?:Img[];[k:string]:unknown};
export type Resp={content?:string;tool_calls?:unknown[];reasoning_content?:string;rounds?:number;usage?:unknown;finish?:string;error?:{message:string;code:string}};
