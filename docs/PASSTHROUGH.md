# 透传矩阵（pi ↔ 远端 agent）

> 会话同步设计以 [SESSION-BASELINE.md](SESSION-BASELINE.md) 为唯一基准（目标：纯 sid 绑定，去掉哈希链/compact-miss）；本文旧实现描述待迁移。


请求方向各线只搬宿主能接的部分；响应方向基本齐；用量 freepi/deveco 真实 token、muse 估算。

## 请求方向：pi → 远端 agent

| pi 发来的 | 9400 网关进程 | muse 队列线 | freepi TUI 桥 | deveco 线 |
|---|---|---|---|---|
| `model` | 按名分发（未知→400） | 透传 | 按请求下发，插件 `pi.setModel` 切当前 CLI 模型（同会话不重建） | 仅路由；模型由 deveco 配置定 |
| `messages` 文本 | 会话账本剥增量后转发 | **增量**：9400 已剥，`wait-req` 直接打印收到的内容 | 增量 `prompt` + 新会话整段 `history`（含工具轨迹） | 增量 `prompt` + 新会话补整段历史 |
| 工具轨迹（tool_calls / role=tool） | 透传 | 随增量递（`wait-req` 只报工具清单差异） | 进 `history`（`[tool call]` / `[tool result]`） | 新会话时进历史 |
| `system` | 按需注入 | 作为新消息随增量递一次 | 不替换（保留 freepi 自己的 preamble/docs/Working rules） | 变了才重发（md5） |
| `tools` 清单 | 透传 | 透传 | 随请求下发，schema 照抄客户端 | 插件固定 4 个 `pi_*` |
| 工具回调地址 | — | — | `?s=<session>` | 随消息带 `[agentline-callback]` 标记，插件自路由 |
| `tool_choice` / `parallel_tool_calls` | 透传 | 透传 | 无字段 | 无字段 |
| 图片（`data:`） | — | 落盘 + 路径 | 不支持（`prompt` 只收文本） | `FilePart` data URL |
| `reasoning_effort` | 透传 | 透传 | → `pi.setThinkingLevel` | 不支持 |
| `temperature`/`top_p`/`max_tokens`/`stop`/`seed`/`response_format` | 透传 | 透传 | 宿主无入口 | 无入口 |
| `x-session-id` | 绑定 session | 作 sid | 网关 session → CLI 会话文件（`~/.agentline-bridge.json`）+ 新会话带 history | deveco session（404 自动重建） |
| `authorization` | 透传上游 | — | 网关 token（回调鉴权） | deveco token |

## “增量”只有一层

**网关进程 9400** 用每会话 checkpoint `{len,prefixHash}`：new→全量并标记 `agentline_fresh`；append→只发尾部；changed（编辑/分支/压缩）→不重建下游、只发最新真实输入。
`wait-req.ts` 收到什么打什么（按 session 过滤），只有 `agentline_fresh`（新会话）驱动 FRESH，`COMPACT` 已移除。
`QueueOperator` 把到达的（已剥增量/已裁剪的）请求原样落盘。

## 响应方向：agent → pi

| 字段 | muse 队列线 | freepi TUI 桥 | deveco 线 |
|---|---|---|---|
| `content` | ✅ | ✅ | ✅ |
| `reasoning_content` | ❌（只回文本） | ✅ | ✅ |
| `tool_calls` | ✅ | ✅ | ✅ |
| `finish_reason` | stop | stop/length | stop |
| 流式增量 | 文本 partial | text/thinking + 15s 心跳 | `/event` 订阅 |
| 错误 | ✅ | `freepi_error`（上游原文透传） | `deveco_error` |
| `usage` | 网关估算 | 真实 token（real_usage） | 真实 token（real_usage） |

## 不透传的字段与原因

1. **采样参数**：CLI 采样参数是会话级设置，网关不传。
2. **tools（deveco）**：插件在 serve 加载时静态注册 4 个 `pi_*`，没有按请求换工具入口。
3. **usage（muse）**：队列协议只传文本，云端平台侧拿不到真实用量，只能估算。
4. **reasoning（muse）**：队列只回 `{content}`，接线员无 thinking 输出通道。
5. **取消（deveco）**：serve 没有 abort 路由，pi 取消时网关本地丢弃结果，服务端那轮继续跑完。

## 已支持的当前事实

- TUI 桥 `history` 带工具调用/结果（不含 system）；`reasoning_effort` → `pi.setThinkingLevel`；按请求 `model` → `pi.setModel`
- deveco `system` 变化重发；新会话（含 404 重建）补全历史
- 图片：deveco `FilePart`（freepi 线暂不支持）
- TUI 桥 `finish_reason` 透传 `length`；无兜底超时（卡住就一直挂着，客户端中止才结束）
- 整段历史超 200k 字符截尾（保最新，带“更早历史已省略”标记）
