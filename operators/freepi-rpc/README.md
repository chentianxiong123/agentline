# freepi-rpc（2026-12-26：改成**常驻服务**，freepi 线就是这条）

网关不再 ssh 起进程。华为机上跑一个常驻服务 `service.mjs`，它管 free-pi-cli 进程池：

```
pi → new-api → meilan 9400 网关进程(RpcOperator) ──HTTP/SSE──▶ 华为机 :9402 服务 ──stdin/stdout JSON──▶ free-pi-cli × N
                                                                  │
     客户端工具回环：服务里插件的代理工具 ──POST──▶ 9400 /tool-call?s=<session> ──▶ pi 在客户端执行
```

## 服务接口（完整规格见 [../../docs/RPC-SERVICE-API.md](../../docs/RPC-SERVICE-API.md)）

会话已资源化（对齐 OpenCode serve 的颗粒度：create/list/get/delete/message/stats/abort/compact + 一条全局事件流 `/event`），底层全部用 pi RPC 已有命令，不改 fork、不改插件。

| 接口 | 说明 |
|---|---|
| `POST /prompt {session,id,prompt,history,gen,tools,system,callback,images,stream}` | SSE：`delta` / `thinking` / `done{text,reasoning,gen,error}`；`stream:false` 时回 JSON |
| `POST /abort {session}` | 中断当前轮 |
| `POST /close {session}` | 关 stdin 释放槽位 |
| **`GET /event`** | 全局事件流（SSE）：`hello` / `session.spawn` / `session.exit` / `delta` / `thinking` / `done`，20s 心跳 |
| `GET /healthz` | `{ok,sessions,slots,uptime}` |
| **`GET /session`** | 会话列表（session/gen/pid/busy/idle_ms/tools/thinking） |
| **`POST /session {session?}`** | 建会话（不给 id 就生成），返回 `{session,gen,pid}` |
| **`GET /session/:id`** | 会话详情 + CLI 的 `get_state`（model/thinkingLevel/messageCount…） |
| **`DELETE /session/:id`** | 释放会话（关 stdin），槽位立即回收 |
| **`GET /session/:id/message`** | 历史（CLI `get_entries`）；`?last=1` 只取最后一条回复 |
| **`GET /session/:id/stats`** | CLI `get_session_stats` |
| **`POST /session/:id/abort`** | 中止本轮 |
| **`POST /session/:id/prompt`** | 同 `/prompt`（session 放在路径里） |
| **`POST /session/:id/compact`** | CLI `compact`（超时 120s） |
| `GET /status` | 每个 session 的 busy/idle/pid |

服务内部：每 session 一条 CLI；工具清单或 system 变了才重发 `/agentline-setup`；空闲 `idle_min` 到点关 stdin；
槽位满（`max_sessions`）时**踢最久空闲的会话**再起新的；CLI 退出自动清理。

## gen / history：进程换了上下文不断

服务给每个 session 一个 `gen`（每次拉起新进程 +1）。网关每次都带上自己的 `gen` 和整段 `history`：
`gen` 对不上说明服务那边换过进程 → 服务用 `history` 当 prompt，否则只用增量 `prompt`。这样网关不需要知道进程死活。

## 部署

```sh
# 华为机
/root/agentline-rpc/{service.mjs,service.config.json,start.sh,supervisor.sh}
setsid nohup /root/agentline-rpc/supervisor.sh >> /tmp/agentline-rpc-sup.log 2>&1 < /dev/null &
# 服务:9402;巡检 30s 一次,挂了自动拉起(项目铁律:不用 systemd)

# meilan:网关配置指向服务
gateway-ts/agentline.config.json → rpc[0].url = http://192.168.31.253:9402
```

## 配置（两处，都是文件，没有新环境变量）

- 网关 `gateway-ts/agentline.config.json`：`rpc[] {models, url, callback, platform_tokens?}`
- 华为机 `operators/freepi-rpc/service.config.json`：`{port, max_sessions, idle_min, cli, model, cwd, token}`
- 插件 `operators/freepi-rpc/plugin/agentline.js`（部署到华为机 `~/.pi/extensions/agentline.js`）

## 测试（不碰 free-pi、不花额度、不用 ssh）

- `gateway-ts/test/plugin.test.ts`：假 pi 对象跑插件本体
- `gateway-ts/test/rpc.test.ts`：假服务（SSE 打桩）验网关侧协议
- `gateway-ts/test/rpc-e2e.test.ts`：**真服务 + 真网关 + `fake-cli.mjs`**（严格 pi RPC 协议），覆盖工具回环、槽位 LRU 踢人、图片 inline、`/status`、`stream:false`
- `gateway-ts/test/rpc-chain.test.ts`：**整链**（网关进程 → 插件服务·freepi → 服务 → 假 CLI），覆盖按 model 分发/工具回环/未知模型 400

## 图片

`data:` 图片在 RPC 线走 inline：网关不解码落盘，直接把 `{type:'image',data,mimeType}` 放进 `/prompt`，
服务写进 CLI 的 `prompt.images`（pi 官方 RPC 字段），模型直接看图。队列/桥线仍走“落盘 + 路径标记”。

## 协议（stdout 每行一个 JSON，2026-12-25 华为机 0.6.39 实测）

pi 官方 RPC 协议（`pi-coding-agent/dist/modes/rpc/rpc-mode.js`），不是 free-pi 私有：
- 网关 -> CLI（stdin）：`{"id":"<sid>","type":"prompt","message":"..."}` / `{"type":"abort"}`；stdin EOF 即优雅退出
- CLI -> 网关：先回 `{"type":"response","id":...,"command":"prompt","success":true,"data":{"disposition":"started"}}`，
  然后事件流 `agent_start` → `turn_start` → `message_start` → `message_update`* → `message_end` → `turn_end` → `agent_end` → `agent_settled`
- `message_update.assistantMessageEvent.type` = `text_delta` / `thinking_delta`（流式增量，**不保证有**）
- **`agent_end.messages` 带完整消息**，最后一条 assistant 的 `content[]` 里 `{type:'text'}` / `{type:'thinking'}` 才是权威结果；
  模型报错时 `content` 为空、错误在 `errorMessage`。本实现以 `agent_end`/`agent_settled` 为准，增量只做 partial 直播
- 这行 JSON 可能极大（`agent_end` 里含全量 system + tools schema，单行几十 KB），解析要按行切

## 现状：已全量迁移（2026-12-26 实测通过）

- 华为机：只留 `~/.pi/extensions/agentline.js`（本目录 plugin/ 的副本，60 行，**只在 `FREEPI_RPC=1` 生效**，无 HTTP 端口）；tmux、`agentline-bridge.js`、8318 都已删除
- meilan：`/opt/agentline-gateway` 部署本仓库 src + `agentline.config.json`（rpc 已启用，idle_min=10），`start-freepi.sh` 去掉 `AGENTLINE_FREEPI_URL`
- 9400 的 `/v1/models`：`agentline/freepi-rpc`、`freepi`、`agentline/deepseek-v4-flash`、`agentline/deepseek-v4.1-flash-1214` 全部指向 RpcOperator（同名桥路由被取代）
- 端到端（mock pi 客户端打 9400）：第 1 轮模型发 `bash` 工具调用 -> 网关推 tool_calls -> 客户端执行 -> 结果回灌 -> 模型继续同一轮 -> 最终文本 `AGENTLINE_OK`（t+30s）；第 2 轮同 session 追问上一条命令，正确答出 `echo AGENTLINE_OK`（t+35s）

## 工具回环（RPC 模式，插件仍在进程内）

1. 网关每轮先发 `/agentline-setup {callback,tools}`（pi RPC 认斜杠命令，回 `disposition:"handled"`，**不启动 turn**、不污染对话）
2. 插件把客户端工具 `registerTool` 成代理工具，`before_agent_start` 里 `setActiveTools(dynTools)` 关掉 free-pi 自己的工具
3. 模型调工具 -> 插件 `POST callback? s=<网关session>` -> 网关 `/tool-call` 按 `?s=` 精确路由到该 session 的 RpcOperator
4. 网关把 tool_call 塞进 batch，`poll()` 吐给 pi -> pi 在客户端机器执行 -> 下一轮请求带 tool 消息
5. 网关 `submit` 看到 role=tool：不新开 prompt，直接 resolve 插件里等着的代理工具 -> 模型在同一 CLI 轮里继续

## 槽位与上下文

- 每 session 一个 CLI = 一个 Freepi 会话槽位（上游账号上限 4）；`max_sessions` 满了踢最久空闲会话，`idle_min`（默认 10 分钟）到点关 stdin 释放
- 进程被回收/崩溃后，网关靠 `gen` 对不上改发整段 `history`，上下文不断（代价一次 20-30s 冷启动）
- 服务不再需要 ssh：网关只认 `:9402`，华为机换 IP 只改 config

## 实测要点（meilan -> huawei-debian3）
- 链路通：`RpcOperator` 在 meilan 上 ssh 起 CLI，prompt 约 20-30s 出字，`content` 正确回填
- 增量不保证：同一条命令有时 22 条 `message_update`，有时一条没有（provider/错误路径）；别把流式当契约
- **工具跑在华为机上**，不是回调客户端（与 bridge 的语义差别：bridge 把工具回调给 pi）
- Freepi 账号并发上限 **4 个 CLI/Handoff 会话**；进程被强杀后槽位占 30 分钟，
  需在交互会话里 `/close-other-session`（RPC 模式不认斜杠命令，只能由 TUI 发）
- 因此每 session 一条常驻 CLI 的模型有上限：4 个并发 session 封顶，僵尸进程会堵线

## 配置：只改 `gateway-ts/agentline.config.json`，不加环境变量

```json
{ "rpc": [ { "models": ["agentline/freepi-rpc", "freepi"],
             "ssh": "huawei-debian3",
             "remote": "cd /root; FREEPI_RPC=1 FREEPI_NO_LOOP_GUARD=1 exec free-pi-cli --model ling-3.1-flash",
             "platform_tokens": 12000 } ] }
```

- `rpc` 留空数组 = 不生效，现网 freepi 桥照旧
- `models` 里写了的模型名后注册即**取代**同名桥路由（同一个 `freepi` 名可无缝切换）
- `ssh` 用 `~/.ssh/config` 里的主机别名；`remote` 是远端命令串（`ssh` 单参数形式，由远端 shell 执行）
- `FREEPI_NO_LOOP_GUARD=1` 必须带，否则 40 轮无真人输入会停在弹窗
- 改完重启网关（setsid nohup 后台起），curl `/healthz` + 实发一条带 `x-session-id` 验证

## 已知约束
- 一个 session 一条 ssh + 一个 CLI 进程（占一个 Freepi 槽位，上限 4）
- `abort` 只发消息，不杀进程；进程异常退出后下一条 `prompt` 自动重新拉起（`procs` 里已清）
- 无 tool_calls 批处理、无 usage 透传（用量仍走网关全假节奏，见 docs/USAGE.md）
- 冷启动成本：ssh 建连 + CLI 初始化约 20-30s，长驻进程复用才有意义
