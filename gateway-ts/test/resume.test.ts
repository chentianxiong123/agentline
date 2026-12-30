import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import {fileURLToPath} from 'node:url'; import {spawn} from 'node:child_process';
/* 会话恢复:服务重拉 CLI 时带 --session <pi 会话 id> 直接续聊,不再重放 history 文本。
   真服务 + 假 CLI(说 pi RPC 协议);不需要 free-pi/ssh/额度。 */
const TMP=fs.mkdtempSync(path.join(os.tmpdir(),'al-resume-'));
const ROOT=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..','operators','freepi-rpc');
const FAKE=path.join(ROOT,'fake-cli.mjs'), SERVICE=path.join(ROOT,'service.mjs');
const PORT=40000+Math.floor(Math.random()*20000);
const SESSF=path.join(TMP,'pi-sessions.json');
// 预置一条可恢复记录(sessionId=网关 sid 的会话,pi 会话文件存在)
const SID='resume-sid-1', PI_ID='01a2c2ed-0000-7000-8000-000000000001';
fs.writeFileSync(SESSF,JSON.stringify({[SID]:{id:PI_ID,file:path.join(TMP,'fake-session.jsonl')}}));
fs.writeFileSync(path.join(TMP,'fake-session.jsonl'),'{"type":"session"}\n');
const cfgf=path.join(TMP,'service.json');
fs.writeFileSync(cfgf,JSON.stringify({port:PORT,max_sessions:2,idle_min:0,cli:process.execPath,cli_args:[FAKE],cwd:TMP,token:'123456',resume_flag:'--session',sessions_file:SESSF}));
const svc=spawn(process.execPath,[SERVICE],{env:{...process.env,AGENTLINE_RPC_CONFIG:cfgf},stdio:['ignore','pipe','pipe']});
let svcLog='';svc.stdout.on('data',d=>svcLog+=d);svc.stderr.on('data',d=>svcLog+=d);
const SVC='http://127.0.0.1:'+PORT;
for(let i=0;i<120;i++){try{const r=await fetch(SVC+'/healthz');if(r.ok)break}catch{}await new Promise(r=>setTimeout(r,50))}
const auth={'Content-Type':'application/json',authorization:'Bearer 123456'};
async function prompt(sid:string,body:any){const r=await fetch(SVC+'/session/'+sid+'/prompt',{method:'POST',headers:auth,body:JSON.stringify(body)});
  assert.equal(r.status,200,svcLog);let txt='';const dec=new TextDecoder();let buf='';
  for await(const c of r.body as any){buf+=dec.decode(c,{stream:true});let i;while((i=buf.indexOf('\n\n'))>=0){const ev=buf.slice(0,i);buf=buf.slice(i+2);if(!ev.startsWith('data: '))continue;try{const j:any=JSON.parse(ev.slice(6));if(j.type==='done')txt=String(j.text||'')}catch{}}}
  return txt}

test('有可恢复记录:重拉 CLI 带 --session <pi 会话 id>,不再重放 history',async()=>{
  const j:any=await (await fetch(SVC+'/session',{headers:auth})).json();
  assert.ok(Array.isArray(j.resumable)&&j.resumable.includes(SID),'GET /session 应报 resumable: '+JSON.stringify(j.resumable));
  const out=await prompt(SID,{prompt:'SHOWARGS',gen:-1,history:'[user]\nOLD HISTORY TEXT'});
  assert.match(out,/--session/, '应带 --session: '+out);
  assert.match(out,new RegExp(PI_ID),'应带 pi 会话 id: '+out);
  assert.doesNotMatch(out,/OLD HISTORY/,'恢复了就不该把 history 当 prompt 发');
  const st:any=await (await fetch(SVC+'/session',{headers:auth})).json();
  const me=st.sessions.find((x:any)=>x.session===SID);assert.equal(me.resumed,true,'会话应标记 resumed');
});

test('没有可恢复记录:全新 spawn,不带 --session',async()=>{
  const out=await prompt('fresh-sid',{prompt:'SHOWARGS',gen:-1});
  assert.match(out,/ARGS:/);assert.doesNotMatch(out,/--session/,'全新会话不该带 --session');
});
test('全新会话仍把 history 当 prompt 发(旧行为不变)',async()=>{
  const out=await prompt('fresh-sid-2',{prompt:'x',gen:-1,history:'[user]\nNEW HISTORY'});
  assert.match(out,/NEW HISTORY/,'新会话应把 history 当 prompt 发');
});

test.after(()=>{svc.kill('SIGKILL')});

test('网关:服务报 resumable / 会话 resumed 时不发 history 文本',async()=>{
  const {RpcOperator}=await import('../src/rpc-operator.ts');
  const calls:any[]=[];
  const realFetch=globalThis.fetch;
  (globalThis as any).fetch=async(url:string,init:any)=>{
    calls.push({url,body:init?.body?JSON.parse(init.body):null,method:init?.method});
    if(String(url).endsWith('/prompt')){
      const stream=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({type:'done',text:'ok',gen:7})+'\n\n'));c.close()}});
      return{ok:true,status:200,body:stream};
    }
    return{ok:true,status:200,json:async()=>({sessions:[],resumable:['s-res']})};
  };
  try{
    const op=new RpcOperator({models:['x'],url:'http://svc:9402',callback:''} as any);
    op.submit({messages:[{role:'user',content:'hi'}]} as any,'s-res');
    await new Promise(r=>setTimeout(r,50));
    const c=calls.find(x=>x.url.endsWith('/prompt'));
    assert.equal(c.body.history,undefined,'resumable 时不该带 history');
    // 非 resumable:仍然带 history
    calls.length=0;
    op.submit({messages:[{role:'user',content:'hi'}]} as any,'s-new');
    await new Promise(r=>setTimeout(r,50));
    const c2=calls.find(x=>x.url.endsWith('/prompt'));
    assert.match(String(c2.body.history),/\[user\]\nhi/,'非 resumable 仍带 history');
  }finally{(globalThis as any).fetch=realFetch}
});
