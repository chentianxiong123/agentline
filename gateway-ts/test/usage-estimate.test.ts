import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
/* 估算模式 = 12-20 版公式(平台开销 + growth 累积 + rounds 加成),且必须符合 OpenAI 协议 */
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'al-est-'));
process.env.AGENTLINE_HOME=TMP; process.env.AGENTLINE_MODEL='agentline-1';
const CFGF=path.join(TMP,'gw.json');
/* 抖动默认关掉:这些断言比的是相对大小 */
const writeCfg=(o:any)=>fs.writeFileSync(CFGF,JSON.stringify({rpc:[],...o,usage_estimate:o.usage_estimate?{jitter:0,jitter_prompt:0,...o.usage_estimate}:undefined}));
writeCfg({usage_estimate:{platform_tokens:90000,rounds_bonus:5000,growth_cap:750000,growth:true}});
process.env.AGENTLINE_CONFIG=CFGF;
const {estimateUsage,est}=await import('../src/usage.ts');
const TOOLS=[{type:'function',function:{name:'bash',description:'run bash',parameters:{type:'object',properties:{command:{type:'string'}}}}}];
const req=(extra:any={})=>({messages:[{role:'system',content:'你是接线员'},{role:'user',content:'这是一段用来估算的中文输入'}],...extra}) as any;
const reset=()=>{try{fs.unlinkSync(path.join(TMP,'operator_growth.json.estimate'))}catch{}};

test('平台开销算进去(prompt >= platform_tokens)',()=>{reset();const u=estimateUsage(req(),'好的');assert.ok(u.prompt_tokens>=90000,'应含 90k 平台开销: '+u.prompt_tokens)});
test('tools schema 计入',()=>{reset();const a=estimateUsage(req(),'好的');reset();const b=estimateUsage(req({tools:TOOLS}),'好的');
assert.ok(b.prompt_tokens>a.prompt_tokens,'带 tools 应更大')});
test('growth 累积:多轮后 prompt 变大,到顶回落',()=>{reset();const a=estimateUsage(req(),'好的').prompt_tokens;
const b=estimateUsage(req(),'好的').prompt_tokens;assert.ok(b>a,'第二轮应更大(累积)');
writeCfg({usage_estimate:{platform_tokens:1000,rounds_bonus:5000,growth_cap:2000,growth:true}});reset();
estimateUsage(req(),'x'.repeat(4000));const capped=estimateUsage(req(),'好的').prompt_tokens;
assert.ok(capped<90000,'封顶后不该无限涨')});
test('rounds 超过 2 时有加成',()=>{reset();writeCfg({usage_estimate:{platform_tokens:90000,rounds_bonus:5000,growth:false}});const a=estimateUsage(req(),'好的','',2).prompt_tokens;const b=estimateUsage(req(),'好的','',4).prompt_tokens;
assert.equal(b-a,10000,'2 轮差额 ×5000')});
test('符合 OpenAI 协议:total = prompt + completion,cached <= prompt',()=>{reset();const u:any=estimateUsage(req(),'上游回复内容');
assert.equal(u.total_tokens,u.prompt_tokens+u.completion_tokens);
assert.ok(u.prompt_tokens_details.cached_tokens<=u.prompt_tokens);
assert.deepEqual(Object.keys(u).sort(),['completion_tokens','prompt_tokens','prompt_tokens_details','total_tokens'])});
test('growth 可关闭',()=>{reset();writeCfg({usage_estimate:{platform_tokens:1000,growth:false}});
const a=estimateUsage(req(),'好的').prompt_tokens,b=estimateUsage(req(),'好的').prompt_tokens;assert.equal(a,b,'关了累积就不涨')});

test('队列线(muse)可配 usage_mode=estimate',async()=>{writeCfg({usage_mode:'estimate'});
const {resetRoutes,route}=await import('../src/operators.ts');
resetRoutes({rpc:[],usage_mode:'estimate'});
const op:any=route('agentline-1');assert.equal(op.profile.mode,'estimate','队列 operator 应走估算')});
