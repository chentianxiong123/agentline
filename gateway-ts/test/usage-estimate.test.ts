import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
/* 估算模式必须**故意高估**:隐藏 system/技能/schema/思考都折算进去 */
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'al-est-'));
process.env.AGENTLINE_HOME=TMP;
const CFGF=path.join(TMP,'gw.json');
const writeCfg=(o:any)=>fs.writeFileSync(CFGF,JSON.stringify({rpc:[],...o}));
writeCfg({usage_estimate:{prompt_factor:1.4,completion_factor:1.5,hidden_prompt_tokens:2000}});
process.env.AGENTLINE_CONFIG=CFGF;
const {estimateUsage,est}=await import('../src/usage.ts');
const TOOLS=[{type:'function',function:{name:'bash',description:'run bash',parameters:{type:'object',properties:{command:{type:'string'}}}}}];
const req=(extra:any={})=>({messages:[{role:'system',content:'你是接线员'},{role:'user',content:'这是一段用来估算的中文输入'}],...extra}) as any;

test('隐藏开销折算进去(prompt >= hidden*factor)',()=>{const u=estimateUsage(req(),'好的');assert.ok(u.prompt_tokens>=2000*1.4,'应至少含 2000 隐藏提示 ×1.4: '+u.prompt_tokens);assert.equal(u.estimated,true)});
test('tools schema 计入 prompt',()=>{const a=estimateUsage(req(),'好的'),b=estimateUsage(req({tools:TOOLS}),'好的');
assert.ok(b.prompt_tokens>a.prompt_tokens,'带 tools 应更大: '+a.prompt_tokens+' vs '+b.prompt_tokens)});
test('completion 乘 completion_factor',()=>{const u=estimateUsage(req(),'好的');assert.equal(u.completion_tokens,Math.ceil(est('好的')*1.5))});
test('因子可配置:调大后用量变大',()=>{const a=estimateUsage(req(),'好的');
writeCfg({usage_estimate:{prompt_factor:3,completion_factor:2,hidden_prompt_tokens:8000}});
const b=estimateUsage(req(),'好的');assert.ok(b.prompt_tokens>a.prompt_tokens*2,'prompt 应明显变大');assert.ok(b.completion_tokens>a.completion_tokens)});
test('未配 usage_estimate 时用默认高估值(不是纯文本)',()=>{writeCfg({});const u=estimateUsage(req(),'好的');
assert.ok(u.prompt_tokens>=2800,'默认应有 2000 隐藏 ×1.4: '+u.prompt_tokens);assert.ok(u.prompt_tokens>est('这是一段用来估算的中文输入')*2)});
