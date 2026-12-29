# 集成度对比（AgentLine ↔ agent 宿主）

2026-12-26。比的是“网关把客户端（pi）的能力搬进远端 agent”这件事。

**老 TUI 桥（freepi-bridge，8318 + tmux）已退役并从仓库删除**，代码/端点/测试都不在了；下表只比现存两条线。

| 能力 | 华为 OpenCode/DevEco `operators/deveco-bridge/plugin.mjs` | freepi RPC（现网） `operators/freepi-rpc` |
|---|---|---|
| 宿主进程 | deveco serve（OpenCode 插件 API） | free-pi-cli **headless**（`FREEPI_RPC=1`）+ 插件 |
| 网关 → agent | HTTP `POST :9403/session/<id>/message`(直连 serve) | HTTP/SSE `POST :9402/prompt`(华为机服务) |
| agent → 网关 | HTTP 响应，**整段** | 服务把 CLI 的 stdout 事件流转成 SSE 增量 |
| 流式增量 | ✗ | ✓ `text_delta`/`thinking_delta`（provider 给就有；结果以 `agent_end` 为准） |
| 客户端工具 | 4 个 typed（`pi_read/pi_bash/pi_edit/pi_write`） | 请求里的动态工具，**schema 照抄客户端** |
| 工具回调路由 | `ctx.sessionID` 放进 body | `callback?s=<网关session>`，`/tool-call` 精确路由 |
| system prompt 透穿 | ✓ 读 `/root/agentline-system.txt` 覆盖 | ✓ `/agentline-setup {system}` → `before_agent_start` 返回 `systemPrompt` |
| 工具开关 | `permission.ask=allow` + 工具白名单 | `setActiveTools(dynTools)`，**空 tools = 全关** |
| 技能/上下文文件 | — | 清空 |
| 会话切换 | — | ✓ 同命令保留 |
| 取消 | — | `{"type":"abort"}`（不杀进程，槽位靠 idle 回收） |
| 用量 | 全假 | 全假（真 usage 不透传，见 docs/USAGE.md） |
| 进程模型 | 1 个常驻 serve | 常驻服务管 CLI 池（槽位上限 4，满了踢最久空闲会话，`idle_min` 回收） |
| 部署形态 | serve:9403(0.0.0.0 + Basic) + 网关内 operator | 华为机服务:9402 + 30s 巡检脚本，无 tmux |
| 健康检查 | 桥 `/healthz` | 服务 `/healthz` `/status` + supervisor 巡检拉起 |
| 错误透传 | `deveco_error` | `freepi_error`（含 409 槽位原文，不再空回复） |
| 测试手段 | 无 | `test/plugin.test.ts`（假 pi）+ `test/rpc-e2e.test.ts`（假 CLI 跑真网关） |

## 已对齐

- 工具代理语义：注册成宿主工具 → `execute` 回调网关 `/tool-call` → 网关推给 pi → pi 执行 → 结果回灌 → 模型同一轮继续
- 工具清单/开关：`setActiveTools`，技能与上下文文件一律清空
- system prompt 透穿：与 deveco 等价（那边写文件 + `chat.system.transform`，这边命令注入 + 替换 `systemPrompt`）
- session 绑定：`x-session-id` → 网关 session → 回调 `?s=`
- 错误码族与日志事件：`*_error` + `resp-error`
- 全假用量节奏：三线一致

## 图片（2026-12-26：两条线都通了）

`data:` 图片走 inline，网关不解码落盘：
- RPC 线：`{type:'image',data,mimeType}` → 服务 → CLI 的 `prompt.images`（pi 官方 RPC 字段）
- deveco 线：转成 `{type:'file',mime,filename,url:'data:...;base64,...'}`（FilePart，deveco serve 原生支持）

队列/接线员线仍走“落盘 + 路径标记”（operator 与 agent 同机）。测试：`test/rpc-e2e.test.ts`「图片」、
`test/deveco.test.ts`「deveco 图片走 FilePart」。

## 还没对齐（剩余）

2. **并行多 tool_calls**：协议与批处理已支持，缺单测覆盖
3. **槽位**：只有 freepi 线有上游 4 槽上限（deveco/muse 无此限制）；堵住后只能等 30 分钟或临时开 TUI 执行 `/close-other-session`
4. **取消后的槽位释放**：abort 只中断本轮，进程留着（设计如此，靠 `idle_min`）

## 验证策略（不花钱、不烧槽位）

- `gateway-ts/test/plugin.test.ts`：假 pi 对象跑插件本体，验注册的工具/命令/钩子契约
- `gateway-ts/test/rpc-e2e.test.ts`：**真网关** + `operators/freepi-rpc/fake-cli.mjs`（严格按 pi RPC 协议说话），覆盖
  setup 注入 → prompt → `/tool-call?s=` → tool_calls 下发 → 结果回程 → 同轮收尾
- 集成测试用 `service.mjs` + `fake-cli.mjs`（本地进程，不用 ssh/free-pi）；网关只认服务 URL
- `gateway-ts/test/rpc-chain.test.ts`：**合并后拓扑**（网关进程：本地模型→服务→假 CLI；非本地模型→按路由转发），
  覆盖按 model 分发、工具回环、未知模型 400、`/v1/models` 列路由名
- 想用真模型自测：让 fake-cli 调 new-api 的 `agnes/agnes-3.0-flash`（自己的额度，不占 Freepi 槽位）
