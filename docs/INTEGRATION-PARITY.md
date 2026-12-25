# 三个环境的集成度对比（AgentLine ↔ 各 agent 宿主）

2026-12-26。比的是“网关把客户端（pi）的能力搬进远端 agent”这件事，三个宿主各自的插件实现。

| 能力 | 老 TUI 桥 `operators/freepi-bridge` | 华为 OpenCode/DevEco `operators/deveco-bridge/plugin.mjs` | freepi RPC（现网） `operators/freepi-rpc` |
|---|---|---|---|
| 宿主进程 | free-pi **TUI**（tmux 常驻）+ 插件 | deveco serve（OpenCode 插件 API） | free-pi-cli **headless**（`FREEPI_RPC=1`）+ 插件 |
| 网关 → agent | HTTP `POST :8318/prompt` | HTTP `POST :8319/session/<id>/message` | HTTP/SSE `POST :8330/prompt`(华为机服务) |
| agent → 网关 | HTTP 响应，**整段** | HTTP 响应，**整段** | 服务把 CLI 的 stdout 事件流转成 SSE 增量 |
| 流式增量 | ✗（官方无进程外增量，README 已放弃） | ✗ | ✓ `text_delta`/`thinking_delta`（provider 给就有；结果以 `agent_end` 为准） |
| 客户端工具 | 4 个通用（read/bash/edit/write）+ 请求里的动态工具 | 4 个 typed（`pi_read/pi_bash/pi_edit/pi_write`） | 请求里的动态工具，**schema 照抄客户端** |
| 工具回调路由 | 全局单 pending（单会话） | `ctx.sessionID` 放进 body | `callback?s=<网关session>`，`/tool-call` 精确路由 |
| system prompt 透穿 | ✗ | ✓ 读 `/root/agentline-system.txt` 覆盖 | ✓ `/agentline-setup {system}` → `before_agent_start` 返回 `systemPrompt` |
| 工具开关 | `setActiveTools(dynTools)` | `permission.ask=allow` + 工具白名单 | `setActiveTools(dynTools)`，**空 tools = 全关** |
| 技能/上下文文件 | 清空 | — | 清空 |
| 会话切换 | `/agentline-session` 命令 | — | ✓ 同命令保留 |
| 取消 | 断 HTTP 连接 | — | `{"type":"abort"}`（不杀进程，槽位靠 idle 回收） |
| 用量 | 全假（固定节奏） | 全假 | 全假（真 usage 不透传，见 docs/USAGE.md） |
| 进程模型 | 1 个常驻 TUI | 1 个常驻 serve | 常驻服务管 CLI 池（槽位上限 4，满了踢最久空闲会话，`idle_min` 回收） |
| 部署形态 | tmux + 端口 8318 | serve:4096 + 桥:8319 | 华为机服务:8330 + 30s 巡检脚本，无 tmux |
| 健康检查 | 插件 `/healthz` | 桥 `/healthz` | 服务 `/healthz` `/status` + supervisor 巡检拉起 |
| 错误透传 | `bridge_error` | `deveco_error` | `freepi_error`（含 409 槽位原文，不再空回复） |
| 测试手段 | 无（靠真跑） | 无 | `test/plugin.test.ts`（假 pi）+ `test/rpc-e2e.test.ts`（假 CLI 跑真网关） |

## 已对齐

- 工具代理语义：注册成宿主工具 → `execute` 回调网关 `/tool-call` → 网关推给 pi → pi 执行 → 结果回灌 → 模型同一轮继续
- 工具清单/开关：`setActiveTools`，技能与上下文文件一律清空
- system prompt 透穿：与 deveco 等价（那边写文件 + `chat.system.transform`，这边命令注入 + 替换 `systemPrompt`）
- session 绑定：`x-session-id` → 网关 session → 回调 `?s=`
- 错误码族与日志事件：`*_error` + `resp-error`
- 全假用量节奏：三线一致

## 图片（2026-12-26：RPC 线已通，另两条仍是缺的）

`data:` 图片在 RPC 线走 inline：网关不解码落盘，直接把 `{type:'image',data,mimeType}` 塞进服务请求 →
服务转给 CLI 的 `prompt.images`（pi 官方 RPC 字段）。老 TUI 桥/deveco 线仍只能落盘留路径（operator 与
agent 不在同一台机时读不到）。测试见 `test/rpc-e2e.test.ts`「图片」用例。

## 还没对齐（剩余）

1. **图片（TUI 桥 / deveco）**：两条老线仍只有路径标记，没通
2. **并行多 tool_calls**：协议与批处理已支持，缺单测覆盖
3. **槽位**：只有 freepi 线有上游 4 槽上限（deveco/muse 无此限制）；堵住后只能等 30 分钟或临时开 TUI 执行 `/close-other-session`
4. **取消后的槽位释放**：abort 只中断本轮，进程留着（设计如此，靠 `idle_min`）

## 验证策略（不花钱、不烧槽位）

- `gateway-ts/test/plugin.test.ts`：假 pi 对象跑插件本体，验注册的工具/命令/钩子契约
- `gateway-ts/test/rpc-e2e.test.ts`：**真网关** + `operators/freepi-rpc/fake-cli.mjs`（严格按 pi RPC 协议说话），覆盖
  setup 注入 → prompt → `/tool-call?s=` → tool_calls 下发 → 结果回程 → 同轮收尾
- 配置里 `ssh: ""` 即本地起进程（不用 ssh、不用 free-pi），集成测试就是这么跑的
- `gateway-ts/test/rpc-chain.test.ts`：**整链**（客户端网关 8327 形态 → freepi 网关 8328 形态 → 服务 → 假 CLI），
  覆盖按 model 分发、工具回环、未知模型 400、`/v1/models` 列路由名
- 想用真模型自测：让 fake-cli 调 new-api 的 `agnes/agnes-3.0-flash`（自己的额度，不占 Freepi 槽位）
