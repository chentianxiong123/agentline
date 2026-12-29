# 透传矩阵（pi ↔ 远端 agent，2026-12-26）

一句话结论：**请求方向不是全透传**——pi 的 OpenAI 字段里，三条线各自只搬得动自己的宿主能接的部分；
**响应方向基本齐**（content / reasoning / tool_calls / finish_reason / 错误 / 流式）；用量 freepi/deveco 已透传真实 token，muse 无通道走估算。

## 请求方向：pi → 远端 agent

| pi 发来的 | 9400 网关进程 | muse 队列线 | freepi RPC 线 | deveco 线 |
|---|---|---|---|---|
| `model` | 按名分发（未知→400） | 透传给接线员 | 仅路由；CLI 模型由服务 `service.config.json` 定 | 仅路由；模型由 deveco serve 定 |
| `messages` 文本 | 剥增量后转发 | **增量**：9400 已剥，`wait-req` 直接打印收到的内容（不再二次去重） | 增量 `prompt` + 整段 `history`（含工具轨迹） | 增量 `prompt` + **新会话补整段历史** |
| 工具轨迹（assistant.tool_calls / role=tool） | 透传 | 随增量递（`wait-req` 只报工具清单差异） | ✅ 进 `history`（`[tool call x]` / `[tool result]`） | ✅ 新会话时进历史 |
| `system` | 按需注入 | 作为新消息随增量递一次 | ✅ 全部 system 拼接 | ✅ 变了才重发（md5，pi 中途 patch 也能跟上） |
| `tools` 清单 | 透传 | 透传 | ✅ setup 注入，**schema 照抄客户端** | ❌ 插件固定 4 个 `pi_*`，动态工具接不上 |
| 工具回调地址 | — | — | `?s=<session>` | ✅ 随消息带 `[agentline-callback]` 标记，插件自路由 |
| `tool_choice` / `parallel_tool_calls` | 透传 | 透传 | ❌ pi RPC 无此字段 | ❌ deveco 消息 API 无 |
| 图片（`data:`） | — | 落盘 + 路径 | ✅ `prompt.images` | ✅ `FilePart` data URL |
| `reasoning_effort` / `reasoning.effort` | 透传 | 透传 | ✅ → `set_thinking_level`（off/minimal/low/medium/high/xhigh/max） | ❌ |
| `temperature` / `top_p` / `max_tokens` / `stop` / `seed` / `response_format` | 透传 | 透传 | ❌ 宿主无入口（CLI 会话级参数） | ❌ |
| `x-session-id` | 绑定 session | 作 sid | 服务 session + `gen` + history | deveco session（404 自动重建） |
| `authorization` | 透传上游 | — | 服务 token | deveco token |

## “增量”只做一层（澄清）

**网关进程 9400** 用 `SessionStore` 哈希链前缀缓存剥掉已同步历史：命中→只发尾部、压缩→保留会话只发最后一条、其余→全量。
`wait-req.ts` 收到什么打什么（按 session 过滤），不再有 `seen.json` 二次去重；网关附带的 `agentline_fresh`/`agentline_compact` 标记驱动 FRESH/COMPACT。
`QueueOperator` 只是把到达的（已剥增量的）请求原样落盘。

## 响应方向：agent → pi

| 字段 | muse 队列线 | freepi RPC 线 | deveco 线 |
|---|---|---|---|
| `content` | ✅ | ✅ | ✅ |
| `reasoning_content` | ❌（接线员只回文本） | ✅ | ✅ |
| `tool_calls` | ✅ | ✅ | ✅ |
| `finish_reason`（stop / tool_calls / **length**） | ✅ stop | ✅ 含 length | ✅ stop |
| 流式增量 | 文本 partial | ✅ text/thinking + 15s 心跳 | ✅ `/event` 订阅 |
| 错误 | ✅ | ✅ `freepi_error`（含 409 槽位原文） | ✅ `deveco_error` |
| `usage` | 网关估算（platform+growth+rounds+抖动+压缩回落） | 真实 token（real_usage） | 真实 token（real_usage） |

## 为什么这几项故意不透传

1. **采样参数**（temperature/max_tokens…）：pi RPC 的 `prompt` 命令只收 `message` / `images` / `streamingBehavior`；
   CLI 的采样参数是会话级设置。硬塞只能改 CLI 的 settings 文件，会污染其它会话，所以不做。
2. **`tools` 在 deveco 线**：deveco 插件在 serve 进程加载时一次性注册工具，没有"按请求换工具"的入口；
   要透传得给插件加文件通道 + 重载，代价大、收益低（那条线本来就是给 DevEco agent 用的）。
3. **`usage`**：freepi/deveco 宿主可上报真实 token → `real_usage:true` 透传；muse 云端黑盒拿不到，网关用估算（见 docs/USAGE.md）。
4. **muse 线的 reasoning**：队列只回 `{content}`，接线员没有 thinking 输出通道（`agent-answer.ts` 只写 content/tool_calls）。
5. **deveco 的取消**：deveco serve 没有 abort 路由（实测二进制里只有 `/api/session/:id/{message,prompt,compact,context,permission,question,wait}`），
   所以 pi 取消时网关只能本地丢弃结果，服务端那一轮会继续跑完。

## 本轮补上的透传（2026-12-26）

- RPC `history` 带工具调用/结果（进程被回收重拉后，模型仍看得到工具轨迹）
- RPC 多条 `system` 全部拼接（之前只取第一条）
- RPC `reasoning_effort` → CLI `set_thinking_level`（变了才发）
- deveco `system` 变化重发（之前只首轮发一次）
- deveco 新会话（含 404 重建）补全整段历史
- 图片：RPC `prompt.images`、deveco `FilePart`
- RPC `finish_reason` 透传 `length`（CLI 的 stopReason），网关不再一律 stop
- 流式超时改成回 `{error:{code:'timeout'}}`（之前静默 `finish_reason:stop` = 空回复）
- RPC 整段历史超 200k 字符截尾（保最新，带“更早历史已省略”标记）

对应测试：`test/rpc.test.ts`、`test/rpc-e2e.test.ts`、`test/deveco.test.ts`（全套 188 例）。
