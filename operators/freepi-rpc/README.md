# freepi-rpc（freepi 线，9402）

华为机常驻服务 `service.mjs` 管 free-pi-cli 进程池：

```
pi → new-api → meilan 9400 网关进程(RpcOperator) ──HTTP/SSE──▶ 华为机 :9402 服务 ──stdin/stdout JSON──▶ free-pi-cli × N
                                                                  │
     客户端工具回环：插件代理工具 ──POST──▶ 9400 /tool-call?s=<session> ──▶ pi 在客户端执行
```

## 服务接口（完整规格见 [../../docs/RPC-SERVICE-API.md](../../docs/RPC-SERVICE-API.md)）

会话已资源化（对齐 OpenCode serve：create/list/get/delete/message/stats/abort/compact + 全局 `/event`），底层用 pi RPC 命令。

| 接口 | 说明 |
|---|---|
| `POST /prompt` / `POST /session/:id/prompt` | SSE：`delta` / `thinking` / `done{text,reasoning,gen,error,usage}`；`stream:false` 回 JSON；可带 `model` 按请求切模型（同会话 `set_model`） |
| `POST /abort` / `POST /session/:id/abort` | 中断本轮 |
| `DELETE /session/:id` | 释放会话（关 stdin）→ 槽位立即回收 |
| `GET /session` / `GET /session/:id` | 会话列表 / 详情 + CLI `get_state` |
| `GET /session/:id/message` | 历史（CLI `get_entries`）；`?last=1` 最后一条回复 |
| `GET /session/:id/stats` | CLI `get_session_stats` |
| `POST /session/:id/compact` | CLI `compact`（超时 120s） |
| `GET /event[?since=seq]` | 全局事件流（SSE）：hello/session.spawn/session.exit/delta/thinking/done，20s 心跳 |
| `GET /healthz` / `GET /status` | 健康 / 会话忙碌状态 |

服务内部：每 session 一条 CLI；工具清单或 system 变了才重发 `/agentline-setup`；空闲 `idle_min` 关 stdin；
槽位满（`max_sessions`）踢最久空闲会话；CLI 退出自动清理。

## gen / history
服务给每 session 一个 `gen`（每次拉起新进程 +1）。网关带自己的 `gen` 和整段 `history`：
`gen` 对不上说明服务换过进程 → 服务用 `history` 当 prompt，否则只用增量 `prompt`。

## 会话恢复（resume_flag）
`resume_flag: "--session"`：服务用 `get_state` 记住每个网关 session 的 pi 会话 id/文件（`pi-sessions.json`），
CLI 进程被回收后重拉时带 `--session <pi 会话 id>` **直接续聊**，网关也不发 history 文本；
会话文件没了就回退新会话（网关发 history）。不配 `resume_flag` = 旧行为（每次新 pi 会话 + 重放 history）。

## 按请求切模型
网关把请求 `model` 映射成宿主模型 id（默认去掉 `freepi/`，旧名在 `rpc[].model_map` 配）随 prompt 传给服务；
服务发现与当前会话模型不同，先在原 CLI 进程里 `get_available_models` 找 provider + `set_model`，再投递 prompt；
不新建下游进程、不占新槽位；未知模型回 400。`service.config.json` 的 `model`/`provider` 只决定新进程默认启动模型。

## 部署
```sh
# 华为机
/root/agentline-rpc/{service.mjs,service.config.json,start.sh,supervisor.sh}
setsid nohup /root/agentline-rpc/supervisor.sh >> /tmp/agentline-rpc-sup.log 2>&1 < /dev/null &
# 服务 9402；supervisor 30s 巡检
```
- 网关 `gateway-ts/agentline.config.json`：`rpc[] {models:["freepi/deepseek-v4.1-flash-1214","freepi/glm-5.3-flash","freepi/particle"], model_map:{"freepi/deepseek-v4.1-flash-1214":"deepseek-v4.1-flash"}, url:"http://192.168.31.253:9402", callback:"http://192.168.31.213:9400/tool-call", platform_tokens:12000, real_usage:true}`
- 华为机 `operators/freepi-rpc/service.config.json`：`{port:9402, max_sessions:4, idle_min:10, cli:"free-pi-cli", model:"deepseek-v4.1-flash", cwd:"/root", token:"123456", resume_flag:"--session"}`（可选 `provider`，默认 `free-pi`；`resume_flag` 配了才用 pi 会话恢复，见下）
- 插件 `operators/freepi-rpc/plugin/agentline.js` 部署到华为机 `~/.pi/extensions/agentline.js`

## 工具回环（RPC 模式，插件在进程内）
1. 网关每轮先发 `/agentline-setup {callback,tools,system}`（pi RPC 认斜杠命令，不启动 turn、不污染对话；`system` 保留在 payload 里但插件不替换宿主 system prompt）
2. 插件把客户端工具 `registerTool` 成代理工具；`before_agent_start` 里 `setActiveTools(dynTools)` 关掉原生工具，
   `o.skills=[]`、`o.contextFiles=[]`；工具 promptSnippet 用官方文本；`systemPrompt` 不替换
3. 模型调工具 → 插件 `POST callback?s=<网关session>` → 网关 `/tool-call` 按 `?s=` 路由到该 session 的 RpcOperator
4. 网关把 tool_call 塞进 batch，`poll()` 吐给 pi → pi 在客户端机器执行 → 下一轮请求带 tool 消息
5. 网关 `submit` 看到 role=tool：不新开 prompt，直接 resolve 插件里等着的代理工具 → 模型在同一轮继续

## 协议（stdout 每行一个 JSON）
pi 官方 RPC 协议（`pi-coding-agent/dist/modes/rpc/rpc-mode.js`）：
- 网关 → CLI：`{"id":"<sid>","type":"prompt","message":"..."}` / `{"type":"abort"}`；stdin EOF 优雅退出
- CLI → 网关：先回 `response`，然后 `agent_start` → … → `message_update`* → `message_end` → `agent_end` / `agent_settled`
- `message_update.assistantMessageEvent.type` = `text_delta` / `thinking_delta`（不保证有）
- `agent_end.messages` 带完整消息，最后一条 assistant 的 `content[]`（text/thinking）是权威结果；报错在 `errorMessage`
- 单行 JSON 可能几十 KB，解析按行切

## 图片
`data:` 图片走 inline：网关不解码落盘，直接把 `{type:'image',data,mimeType}` 放进 `/prompt`，
服务写进 CLI 的 `prompt.images`，模型直接看图。队列线走“落盘 + 路径标记”。

## 槽位与上下文
- 每 session 一个 CLI = 一个 Freepi 槽位（上游上限 4）；`max_sessions` 满踢最久空闲，`idle_min`（默认 10 分钟）关 stdin
- 进程被回收/崩溃后网关靠 `gen` 对不上改发整段 `history`，上下文不断（代价一次 20-30s 冷启动）
- 网关只认 `:9402`，华为机换 IP 只改配置

## 运行注意
- free-pi-cli 需 >= 0.6.45（旧版会被版本门禁拒绝拉起）
- prompt 约 20–30s 出字；流式增量不保证，最终以 `agent_end` 为准
- 工具由插件代理回客户端 pi 执行；原生工具/skills/contextFiles 全禁
- 上游 4 会话上限；进程被强杀后槽位占 30 分钟，需交互会话 `/close-other-session`
- abort 只中止本轮不杀进程；进程异常退出后下一条自动重拉起
- `real_usage: true` 透传真实 usage（映射见 docs/USAGE.md）

## 测试（不碰 free-pi、不花额度）
- `plugin.test.ts` 假 pi 对象跑插件；`rpc.test.ts` 假服务验网关协议
- `rpc-e2e.test.ts` 真服务+真网关+`fake-cli.mjs`（工具回环/槽位 LRU/图片/status/stream:false）
- `rpc-chain.test.ts` 整链（网关→服务→假 CLI；按 model 分发/工具回环/未知模型 400）
