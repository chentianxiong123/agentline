# AgentLine 设计

客户端（pi）发标准 OpenAI chat 请求，agent 处理并按 OpenAI 协议回复。
agent 用自己的正常通道工作，不碰任何上游凭证（区别于凭证代理）。

## 架构（术语见 docs/TERMS.md）

```
pi ──OpenAI 协议──▶ new-api ──▶ 网关进程(meilan:9400)
                                   ├─ 增量剥离（每会话 checkpoint {len,prefixHash}）
                                   ├─ 会话黏性（x-session-id → 下游同一会话）
                                   └─ 路由（model → 线）
                                        ├─ freepi  ──HTTP──▶ TUI 桥(华为:8318, free-pi-cli TUI 进程内插件)
                                        ├─ deveco  ──HTTP─────▶ 插件服务进程(华为:9403, deveco serve)
                                        ├─ freebuff ──HTTP/SSE─▶ 插件服务进程(华为:9404, fork --rpc)
                                        └─ muse    ──HTTP─────▶ 插件服务进程(VM:9401, 队列+接线员)
```

- **网关进程**：TypeScript 零运行时依赖（Node ≥22 type stripping），`/v1/models`、`/v1/chat/completions`、
  SSE、`tool_calls`、可选 Bearer token；按 model 就地跑对接代码或转发。
- **插件服务进程**：远端跑 agent 本体，只认“一次输入”，自己管会话与工具；
  接口是资源化的（会话 CRUD + `/session/:id/prompt` SSE + `/event`），见 docs/RPC-SERVICE-API.md。
- **客户端工具回环**：插件把工具调用 POST 回网关 `/tool-call?s=<会话>`，
  网关推给 pi → pi 在客户端机器执行 → 结果回灌 → 模型同一轮继续。
- **保活**：网关进 supervisor 巡检（30s），插件服务各有自己的巡检脚本；不用 systemd。

## 协议映射
- `messages` 不压文本；增量由网关剥离，插件服务收“新输入 + 必要时整段历史”。
- 回复 `content` / `reasoning_content` / `tool_calls` / `finish_reason`（含 `length`）映射。
- `stream=true` → SSE delta（文本/思考增量 + 心跳）。
- `usage`：freepi/deveco 真实 token；muse 估算（docs/USAGE.md）。

## 已知限制
- 冷启动：插件服务新会话要 20–30s（CLI 初始化）；会话活着时后续轮很快。
- 并发：freepi 线受上游账号 4 个会话限制（idle 回收 + LRU 踢人缓解）。
- 采样参数（temperature 等）不透传：宿主协议没有入口（docs/PASSTHROUGH.md）。
