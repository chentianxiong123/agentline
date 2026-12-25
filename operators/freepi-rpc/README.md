# freepi-rpc operator（2026-12-25 全量迁移：freepi 线就是这条）

和 `freepi-bridge` 走两条路，目的相同（让 pi 经网关用上 free-pi），方法不同：

| | freepi-bridge | freepi-rpc |
|---|---|---|
| 入口 | 华为机 free-pi 进程内插件，HTTP 8318 | 网关自己 ssh 起 `free-pi-cli`，stdin/stdout |
| 流式 | 插件拿不到进程外增量，整段返回 | 逐行 JSON 事件，thinking/text 增量实时 |
| 工具回调 | 插件按 `x-agentline-callback` 回网关 | 未接（只做纯问答/流式） |
| 进程归属 | 华为机常驻 tmux | 网关按 session 管，session 结束释放 |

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

- 华为机：tmux 已停、`agentline-bridge.js` 已移除，只留 `~/.pi/extensions/agentline.js`（本目录 plugin/ 的副本）；8318 不再监听
- meilan：`/opt/agentline-gateway` 部署本仓库 src + `agentline.config.json`（rpc 已启用，idle_min=10），`start-freepi.sh` 去掉 `AGENTLINE_FREEPI_URL`
- 8328 的 `/v1/models`：`agentline/freepi-rpc`、`freepi`、`agentline/deepseek-v4-flash`、`agentline/deepseek-v4.1-flash-1214` 全部指向 RpcOperator（同名桥路由被取代）
- 端到端（mock pi 客户端打 8328）：第 1 轮模型发 `bash` 工具调用 -> 网关推 tool_calls -> 客户端执行 -> 结果回灌 -> 模型继续同一轮 -> 最终文本 `AGENTLINE_OK`（t+30s）；第 2 轮同 session 追问上一条命令，正确答出 `echo AGENTLINE_OK`（t+35s）

## 工具回环（RPC 模式，插件仍在进程内）

1. 网关每轮先发 `/agentline-setup {callback,tools}`（pi RPC 认斜杠命令，回 `disposition:"handled"`，**不启动 turn**、不污染对话）
2. 插件把客户端工具 `registerTool` 成代理工具，`before_agent_start` 里 `setActiveTools(dynTools)` 关掉 free-pi 自己的工具
3. 模型调工具 -> 插件 `POST callback? s=<网关session>` -> 网关 `/tool-call` 按 `?s=` 精确路由到该 session 的 RpcOperator
4. 网关把 tool_call 塞进 batch，`poll()` 吐给 pi -> pi 在客户端机器执行 -> 下一轮请求带 tool 消息
5. 网关 `submit` 看到 role=tool：不新开 prompt，直接 resolve 插件里等着的代理工具 -> 模型在同一 CLI 轮里继续

## 槽位与上下文

- 每 session 一条 ssh + 一个 CLI = 一个 Freepi 会话槽位（账号上限 4）；`idle_min`（默认 10 分钟）到点关 stdin 让 CLI 优雅退出，槽位释放
- 进程被回收/崩溃后，下一次 submit 自动补全**整段历史**（`[user]/[assistant]` 文本），上下文不断
- 实测该 CLI 一轮结束后也可能自行退出，靠上面的补历史逻辑兜底（代价是一次 20-30s 冷启动）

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
             "remote": "cd /root; FREEPI_NO_BRIDGE=1 FREEPI_RPC=1 FREEPI_NO_LOOP_GUARD=1 exec free-pi-cli --model ling-3.1-flash",
             "platform_tokens": 12000 } ] }
```

- `rpc` 留空数组 = 不生效，现网 freepi 桥照旧
- `models` 里写了的模型名后注册即**取代**同名桥路由（同一个 `freepi` 名可无缝切换）
- `ssh` 用 `~/.ssh/config` 里的主机别名；`remote` 是远端命令串（`ssh` 单参数形式，由远端 shell 执行）
- `FREEPI_NO_LOOP_GUARD=1` 必须带，否则 40 轮无真人输入会停在弹窗（见 freepi-bridge README）
- 改完重启网关（setsid nohup 后台起），curl `/healthz` + 实发一条带 `x-session-id` 验证

## 已知约束
- 一个 session 一条 ssh + 一个 CLI 进程（占一个 Freepi 槽位，上限 4）
- `abort` 只发消息，不杀进程；进程异常退出后下一条 `prompt` 自动重新拉起（`procs` 里已清）
- 无 tool_calls 批处理、无 usage 透传（用量仍走网关全假节奏，见 docs/USAGE.md）
- 冷启动成本：ssh 建连 + CLI 初始化约 20-30s，长驻进程复用才有意义
