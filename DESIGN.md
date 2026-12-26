# AgentLine 设计：让 agent 经 OpenAI 协议接电话

私人项目，不分发。目标：客户端（pi）发标准 OpenAI chat 请求，agent 处理并按 OpenAI 协议回复。
agent 用自己的正常通道工作，**不碰任何上游凭证**——区别于 CPA/CLIProxyAPI 式凭证代理。

## 为什么不是“spawn 一个 CLI 收 stdout”

参考实现（agent-cli-to-api 等）是：HTTP 收请求 → 压文本 → spawn 本机 CLI → 解析 stdout。
问题在于：目标 agent 平台不是本机进程，脚本无法“叫醒”它，只能让 agent 侧挂起等待、被叫醒后作答。

## 现在的架构（术语见 docs/TERMS.md）

```
pi ──OpenAI 协议──▶ new-api ──▶ 网关进程(meilan:9400)
                                   ├─ 增量剥离（role+内容哈希，只留新消息）
                                   ├─ 会话黏性（x-session-id → 下游同一会话）
                                   └─ 路由（model → 线）
                                        ├─ freepi  ──HTTP/SSE──▶ 插件服务进程(华为:9402, free-pi-cli 池)
                                        ├─ deveco  ──HTTP─────▶ 插件服务进程(华为:9403, deveco serve)
                                        └─ muse    ──HTTP─────▶ 插件服务进程(VM:9401, 队列+接线员)
```

- **网关进程**：TypeScript 零运行时依赖（Node ≥22 type stripping），`/v1/models`、`/v1/chat/completions`、
  SSE、`tool_calls`、可选 Bearer token；按 model 就地跑对接代码或转发。
- **插件服务进程**：远端跑 agent 本体，只认“一次输入”，自己管会话与工具；
  接口是资源化的（会话 CRUD + `/session/:id/prompt` SSE + `/event`），见 docs/RPC-SERVICE-API.md。
- **客户端工具回环**：插件服务里的插件把工具调用 POST 回网关 `/tool-call?s=<会话>`，
  网关推给 pi → pi 在自己机器上执行 → 结果回灌 → 模型同一轮继续。
- **保活**：网关进 supervisor 巡检（30s），插件服务各有自己的巡检脚本；不用 systemd。

## 协议映射
- `messages` 原样进下游（不压文本）；增量由网关剥离，插件服务只收“新输入 + 必要时整段历史”。
- 回复 `content` / `reasoning_content` / `tool_calls` / `finish_reason`（含 `length`）原样映射。
- `stream=true` → SSE delta（文本/思考增量 + 心跳）。
- `usage` 全假：真实用量平台侧不可测，走固定锯齿节奏（docs/USAGE.md）。

## 已知限制
- 冷启动：插件服务新会话要 20–30s（ssh 建连/CLI 初始化）；会话活着时后续轮很快。
- 并发：freepi 线受上游账号 4 个会话限制（idle 回收 + LRU 踢人缓解）。
- 采样参数（temperature 等）不透传：宿主协议没有入口（docs/PASSTHROUGH.md）。
