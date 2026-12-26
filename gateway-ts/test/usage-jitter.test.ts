import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
/* 数字全假 -> 加抖动:看起来像真平台的逐次波动,但必须守住 OpenAI 协议不变量 */
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'al-jit-'));process.env.AGENTLINE_HOME=TMP;
const CFGF=path.join(TMP,'gw.json');
fs.writeFileSync(CFGF,JSON.stringify({rpc:[],usage_estimate:{platform_tokens:90000,rounds_bonus:5000,growth_cap:750000,growth:false,jitter:0.15,jitter_prompt:0.02}}));
process.env.AGENTLINE_CONFIG=CFGF;
const {estimateUsage}=await import('../src/usage.ts');
const req={messages:[{role:'user',content:'这是一段中文输入'}]} as any;
test('同样输入多次调用:数字不固定(不是每次都一样)',()=>{const set=new Set<number>();
for(let i=0;i<20;i++)set.add(estimateUsage(req,'一段固定长度的回答').completion_tokens);
assert.ok(set.size>5,'应有明显波动, 实际 '+set.size)});
test('抖动幅度受控(completion ±15%, prompt ±2%)',()=>{const cs:number[]=[],ps:number[]=[];
for(let i=0;i<200;i++){const u=estimateUsage(req,'一段固定长度的回答');cs.push(u.completion_tokens);ps.push(u.prompt_tokens)}
const cAvg=cs.reduce((a,b)=>a+b)/cs.length,pAvg=ps.reduce((a,b)=>a+b)/ps.length;
assert.ok(Math.min(...cs)>cAvg*0.8&&Math.max(...cs)<cAvg*1.2,'completion 抖动应在 ±20% 内');
assert.ok(Math.min(...ps)>pAvg*0.97&&Math.max(...ps)<pAvg*1.03,'prompt 抖动应在 ±3% 内')});
test('协议不变量始终成立: total=prompt+completion, cached<=prompt, 都>0',()=>{for(let i=0;i<200;i++){const u=estimateUsage(req,'x'.repeat(300),'思考');
assert.equal(u.total_tokens,u.prompt_tokens+u.completion_tokens);assert.ok(u.prompt_tokens_details.cached_tokens<=u.prompt_tokens);
assert.ok(u.prompt_tokens>0&&u.completion_tokens>0)}});
