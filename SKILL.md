# AgentLine Skill

把常驻 agent 接成 OpenAI 兼容端点(私人自用,下游限定 pi)。总部署与铁律见 docs/SKILL-DEPLOY.md,各平台独立内容见 operators/<平台>/README.md。

## 组件
- gateway-ts/src/server.ts:网关进程 9400 —— 增量剥离+会话黏性+按 model 路由;插件服务进程 freepi:9402 / deveco:9403 / muse:8317(术语见 docs/TERMS.md)
- gateway-ts/src/wait-req.ts:接线员按 session 无限阻塞+增量去重
- gateway-ts/src/agent-answer.ts:answer/toolcalls 写回与客户端工具回调
- operators/:muse-queue、freepi-rpc、deveco-bridge 三个适配层

## 操作
- 代码先改测绿(npm --prefix gateway-ts test,串行)再部署,部署后 curl 各 /healthz 验证
- 日志按端口分文件 `agentline-<port>.jsonl`(req/resp/resp-error/timeout/compaction-intercept/summarization-req/guard-reject/image/no-session-id),超 5MB 轮转 .1;状态 node gateway-ts/src/status.ts
- 慢先查接线员/桥是否在岗,不要闷头重试
