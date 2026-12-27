import test from 'node:test'; import assert from 'node:assert';
/* 假 OpenCode 插件宿主:只提供 tool()/schema,把 plugin.mjs 的 hook 直接拿来跑 */
process.env.AGENTLINE_GATEWAY='http://gw-default:9000';
const {default:plugin}=await import('../../operators/deveco-bridge/plugin.mjs');
const {buildPlugin,MARK}=(plugin as any);
const schema={string:()=>({t:'s'}),number:()=>({t:'n',optional:()=>({t:'n?'})})};
const tool:any=(def:any)=>def; tool.schema=schema;
const stubFetch=()=>{const calls:any[]=[];(globalThis as any).fetch=async(url:string,init:any)=>{calls.push({url,body:JSON.parse(init.body)});return{json:async()=>({result:'R'})}};return calls};
const load=async()=>await buildPlugin(tool)();

test('标记 part 被摘掉,并按 session 记住回调地址',async()=>{const api:any=await load();const calls=stubFetch();
const out={messages:[{info:{role:'user',sessionID:'S1'},parts:[{type:'text',text:'hi'},{type:'text',text:MARK+' http://gw:8329/tool-call?s=G1'}]}]};
await api['experimental.chat.messages.transform']({},out);
assert.equal(out.messages[0].parts.length,1,'标记 part 应被删除,模型看不到');
await api.tool.pi_bash.execute({command:'ls'},{sessionID:'S1'});
assert.equal(calls[0].url,'http://gw:8329/tool-call?s=G1');
assert.deepEqual(calls[0].body,{name:'bash',arguments:{command:'ls'},sessionID:'S1'})});
test('不同 session 各用各的回调,不串',async()=>{const api:any=await load();const calls=stubFetch();
await api['experimental.chat.messages.transform']({},{messages:[{info:{sessionID:'A'},parts:[{type:'text',text:MARK+' http://gw:8329/tool-call?s=SA'}]}]});
await api['experimental.chat.messages.transform']({},{messages:[{info:{sessionID:'B'},parts:[{type:'text',text:MARK+' http://gw:8329/tool-call?s=SB'}]}]});
await api.tool.pi_read.execute({path:'/x'},{sessionID:'A'});await api.tool.pi_read.execute({path:'/y'},{sessionID:'B'});
assert.equal(calls[0].url,'http://gw:8329/tool-call?s=SA');assert.equal(calls[1].url,'http://gw:8329/tool-call?s=SB')});
test('没有标记时回落到默认网关(桥,便于回滚)',async()=>{const api:any=await load();const calls=stubFetch();
await api['experimental.chat.messages.transform']({},{messages:[{info:{sessionID:'X'},parts:[{type:'text',text:'普通消息'}]}]});
await api.tool.pi_write.execute({path:'/a',content:'b'},{sessionID:'X'});
assert.equal(calls[0].url,'http://gw-default:9000/tool-call')});
test('拿不到 sessionID 用最近一次的地址兜底',async()=>{const api:any=await load();const calls=stubFetch();
await api['experimental.chat.messages.transform']({},{messages:[{parts:[{type:'text',text:MARK+' http://gw:8329/tool-call?s=L'}]}]});
await api.tool.pi_edit.execute({path:'/a',oldText:'1',newText:'2'},{});
assert.equal(calls[0].url,'http://gw:8329/tool-call?s=L')});
test('system.transform 读不到文件不抛错',async()=>{const api:any=await load();const out:any={system:['x']};
await api['experimental.chat.system.transform']({},out);assert.ok(Array.isArray(out.system))});
test('permission.ask 一律放行',async()=>{const api:any=await load();const out:any={};await api['permission.ask']({},out);assert.equal(out.status,'allow')});

