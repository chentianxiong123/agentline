# freepi-rpc operator（支线方法，取代 HTTP 桥）

和 `freepi-bridge` 走两条路，目的相同（让 pi 经网关用上 free-pi），方法不同：

| | freepi-bridge | freepi-rpc |
|---|---|---|
| 入口 | 华为机 free-pi 进程内插件，HTTP 8318 | 网关自己 ssh 起 `free-pi-cli`，stdin/stdout |
| 流式 | 插件拿不到进程外增量，整段返回 | 逐行 JSON 事件，thinking/text 增量实时 |
| 工具回调 | 插件按 `x-agentline-callback` 回网关 | 未接（只做纯问答/流式） |
| 进程归属 | 华为机常驻 tmux | 网关按 session 管，session 结束释放 |

## 协议（stdout 每行一个 JSON）
- 网关 -> CLI（stdin）：`{"id":"<sid>","type":"prompt","message":"..."}` / `{"type":"abort"}`
- CLI -> 网关：`message_update`（`assistantMessageEvent.type` = `text_delta` | `thinking_delta`）、`agent_end`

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
- 一个 session 一条 ssh + 一个 CLI 进程；`abort` 只发消息，不杀进程
- 进程异常退出后，下一条 `prompt` 自动重新拉起（`procs` 里已清）
- 无 tool_calls 批处理、无 usage 透传（用量仍走网关全假节奏，见 docs/USAGE.md）
