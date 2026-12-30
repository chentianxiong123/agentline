# AgentLine Skill

把常驻 agent 接成 OpenAI 兼容端点(私人自用,下游限定 pi)。总部署见 docs/SKILL-DEPLOY.md,各平台独立内容见 operators/<平台>/README.md。

## 组件
- gateway-ts/src/server.ts:网关进程 9400 —— 增量剥离+会话黏性+按 model 路由;插件服务进程 muse:9401 / freepi TUI 桥:8318 / deveco:9403 / freebuff:9404(术语见 docs/TERMS.md)
- gateway-ts/src/wait-req.ts:接线员按 session 阻塞等待队列请求
- gateway-ts/src/agent-answer.ts:answer/toolcalls 写回与客户端工具回调
- operators/:muse-queue、freepi-bridge、deveco-bridge、freebuff-rpc 适配层

## 操作
- 代码先改测绿（gateway-ts 下 `node --test --test-concurrency=1 test/*.test.ts`）再部署，部署后 curl 各 /healthz 验证
- 日志按端口分文件 `agentline-<port>.jsonl`（5MB 轮转）；状态 `node gateway-ts/src/status.ts`
- 慢先查接线员/对应插件服务是否在岗，不要闷头重试
- 网关账本命名统一 `<line>.<kind>.json`（目录 `AGENTLINE_DATA_DIR`），见 docs/PERSISTENCE.md；新增线路按线名建文件，不要造新后缀
