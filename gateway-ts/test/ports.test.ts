import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url';
/* 端口一致性:改了一个地方忘了别处,这里直接红 */
const ROOT=path.join(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const cfg=JSON.parse(fs.readFileSync(path.join(ROOT,'gateway-ts/agentline.config.json'),'utf8'));
const svc=JSON.parse(fs.readFileSync(path.join(ROOT,'operators/freepi-rpc/service.config.json'),'utf8'));
const freebuffSvc=JSON.parse(fs.readFileSync(path.join(ROOT,'operators/freebuff-rpc/service.config.json'),'utf8'));
const devecoStart=fs.readFileSync(path.join(ROOT,'operators/deveco-bridge/start-deveco-serve.sh'),'utf8');
const status=fs.readFileSync(path.join(ROOT,'gateway-ts/src/status.ts'),'utf8');
const port=(u:string)=>Number(new URL(u).port);
const cbs=[...cfg.rpc.map((r:any)=>r.callback),...(cfg.bridge||[]).map((r:any)=>r.callback),...cfg.deveco.map((r:any)=>r.callback)].filter(Boolean);
test('入口网关端口:所有 callback 一致且 94xx',()=>{const p1=port(cbs[0]);
for(const c of cbs)assert.equal(port(c),p1,'各线回调必须指同一个网关端口');assert.match(String(p1),/^94\d\d$/);assert.ok(status.includes(':'+p1),'status.ts 要写同一个端口')});
test('freepi 线:配置用 bridge(8318) 时 rpc 不再并存',()=>{const b=(cfg.bridge||[])[0];if(b){assert.equal(cfg.rpc.length,0,'bridge 与 rpc 不并存');assert.equal(port(b.url),8318)}else{assert.equal(port(cfg.rpc[0].url),svc.port)}});
test('deveco serve 端口:config.url 与启动脚本 --port 一致',()=>{const m=devecoStart.match(/--port=(\d+)/);
assert.ok(m,'启动脚本应有 --port');assert.equal(port(cfg.deveco[0].url),Number(m![1]))});
test('端口段统一 94xx',()=>{for(const p of [...cfg.rpc.map((r:any)=>port(r.url)),...(cfg.bridge||[]).filter((b:any)=>!b.url.includes(':8318')).map((b:any)=>port(b.url)),port(cfg.deveco[0].url),svc.port,freebuffSvc.port])assert.match(String(p),/^94\d\d$/,p+' 不在 94xx 段')});
test('freebuff 服务端口独立且 94xx',()=>{assert.match(String(freebuffSvc.port),/^94\d\d$/);assert.notEqual(freebuffSvc.port,svc.port);assert.equal(freebuffSvc.cli_args?.[0],'--rpc')});
