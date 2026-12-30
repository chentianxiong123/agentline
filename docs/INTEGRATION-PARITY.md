# 集成度对比（AgentLine ↔ agent 宿主）

| 能力 | deveco `operators/deveco-bridge/plugin.mjs` | freepi `operators/freepi-bridge` | freebuff `operators/freebuff-rpc` |
|---|---|---|---|
| 宿主进程 | deveco serve（OpenCode 插件 API） | free-pi-cli TUI（tmux）+ 插件（ExtensionAPI） | Freebuff fork headless（`--rpc`）+ SDK |
| 网关 → agent | HTTP `POST :9403/session/<id>/message` | HTTP `POST :8318/prompt` | HTTP/SSE `POST :9404/prompt` |
| 流式增量 | ✗ | `text_delta`/`thinking_delta`（推 `/text-partial`、`/reasoning-partial`） | `text_delta`/`thinking_delta` |
| 客户端工具 | 4 个 typed（`pi_read/pi_bash/pi_edit/pi_write`） | 动态工具，schema 照抄客户端 | 动态工具，schema 照抄客户端 |
| 工具回调路由 | `ctx.sessionID` 放进 body | `callback?s=<网关session>` | `callback?s=<网关session>` |
| system prompt | 读 `/root/agentline-system.txt` 覆盖 | 不替换（保留 freepi 自己的 preamble/docs/Working rules） | `/agentline-setup {system}` 替换 |
| 工具开关 | `permission.ask=allow` + 工具白名单 | `setActiveTools(dynTools)`，空 tools = 全关 | 根 agent toolNames 只留客户端工具 |
| 技能/上下文 | system 覆盖 + skill deny | 清空 skills/contextFiles | 清空 skills/contextFiles/本机项目扫描 |
| 取消 | 无 abort 路由（本地丢弃） | `POST /abort?s=<session>`（不杀进程） | `{"type":"abort"}`（不杀进程） |
| 用量 | 真实（info.tokens） | 真实（CLI usage） | 真实（SDK onUsage） |
| 进程模型 | 1 个常驻 serve | 1 个 tmux TUI 进程 + 插件 HTTP 8318；每个 gateway session 一个 CLI 会话文件 | 服务管 fork 池（槽位上限 4，idle/LRU） |
| 部署 | serve:9403（0.0.0.0+Basic） | 华为机 TUI 桥:8318 | 华为机服务:9404（待登录/路由） |
| 健康检查 | serve `/global/health` | `/healthz` | `/healthz` + `/status` + supervisor |
| 错误透传 | `deveco_error` | `freepi_error` | `freepi_error` |

## 已对齐
- 工具代理语义：注册宿主工具 → `execute` 回调网关 `/tool-call` → 网关推给 pi → pi 执行 → 结果回灌 → 同轮继续
- system prompt 替换、技能/上下文禁用、session 绑定、错误码族 `*_error` + `resp-error`、真实用量
- 图片 inline：RPC `prompt.images`、deveco `FilePart`；队列线走落盘+路径标记
- 测试：`server` / `operators` / `adversarial` / `deveco` 全 mock，不花钱、不烧槽位

## 还没对齐
- 并行多 tool_calls：协议与批处理支持，缺单测覆盖
- 槽位：freepi 上游账号 4 会话上限；堵住需等回收或交互会话关闭
- 取消后的槽位释放：abort 只中断本轮，进程留着（靠 `idle_min` 回收）
