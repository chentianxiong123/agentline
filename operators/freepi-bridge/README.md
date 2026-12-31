# freepi TUI 桥（freepi-bridge）

把 free-pi **TUI** 程序化：插件跑在官方 free-pi-cli 进程内（ExtensionAPI），开 HTTP **8318** 收 prompt，
`sendUserMessage` 喂进会话，`message_update`/`agent_end` 收集结果。不抓屏、不借凭据、**广告/consent 照走**。

网关侧 `BridgeOperator` 用 HTTP POST 驱动它；客户端工具回调走 `<网关>/tool-call?s=<session>`。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/healthz` | `{"ok":true,"session":"<当前 CLI 会话文件>"}` |
| GET | `/partial` | `{"thinking","text"}` 当前增量 |
| POST | `/abort?s=<session>` | 中止当前 turn（不杀进程） |
| POST | `/prompt` | `{"session","prompt","tools","model","thinking","history","fresh"}` → `{"text","thinking","usage","finish","error","session","new"}` |

- `session` = 网关的 x-session-id；插件按它切 CLI 会话（见下）
- `tools` = 客户端工具清单（pi 的工具），插件注册成代理工具；`execute` 里 POST 网关 `/tool-call?s=<session>`
- `model` = 宿主模型 id（`particle` / `deepseek-v4.1-flash` …），插件 `pi.setModel` 切
- `thinking` = 思考等级，`pi.setThinkingLevel`
- `history` = 仅新会话时带整段历史（网关在没记录过这个 session 时发）

## 会话映射（对齐 RPC 的 `--session` 续聊）

- 文件：`~/.agentline-bridge.json`（`{网关session: {file, id}}`）
- 每个网关 session 对应一个 CLI 会话文件；新 session → 插件用命令 `/agentline-session new` 新建一个，
  已有 → `/agentline-session <file>` 切回去
- 切会话会 dispose 整个 AgentSession 并重建 ExtensionRunner，所以插件的「服务器/队列/映射」都是模块级状态
- 清测试会话：删映射条目 + 删对应 CLI 会话文件（`~/.free-pi/agent/sessions/--root--/*.jsonl`）+ 删网关账本条目

## 安装（华为机）

1. 插件放 `~/.pi/extensions/agentline-bridge.js`（只放一处，`.js` 才识别）
2. tmux 后台起 free-pi-cli：
   ```bash
   FREEPI_NO_LOOP_GUARD=1 FREEPI_NO_CHOICE=1 FREEPI_NO_TIPS=1 \
   AGENTLINE_TOKEN=<网关token> AGENTLINE_CALLBACK=http://192.168.31.213:9400/tool-call \
   free-pi-cli --model particle
   ```
3. 首次会问 `Continue last session / Trust this folder`，确认一次
4. `curl localhost:8318/healthz` 验证

## 网关侧

`gateway-ts/agentline.config.json`：

```json
"bridge": [{ "models": ["freepi/particle", ...], "url": "http://192.168.31.253:8318",
             "callback": "http://192.168.31.213:9400/tool-call", "platform_tokens": 12000, "real_usage": true }]
```

模型清单由 `node scripts/freepi-models.mjs --deploy` 自动刷新（`free_unlimited` + `free` 全上）。

## 为什么用 TUI 不用 RPC

RPC 模式（`FREEPI_RPC=1`）不渲染广告 → 服务端判定「没在看广告」→ 请求被暂停。
TUI 模式广告照走，服务端按 session 记账的广告曝光才有记录。

## CLI 补丁：模型没健康路由时不要弹交互确认框

free-pi-cli 有个服务端实验开关 `no_serving_recovery`（treatment 组）——模型 502 时会在 TUI 弹
`[Enter] Switch to Particle-1 and retry / Esc cancel` 的确认框，**那一轮不结束**（`agent_end` 不触发 → 网关请求一直挂着）。

补丁（`/usr/local/lib/node_modules/free-pi-cli/dist/chunk-xtzem20b.js` 里）：

```js
// 原：noServingRecovery: versionCheck.experiments?.no_serving_recovery?.variant === "treatment",
noServingRecovery: false /* patched: 模型没健康路由时不要弹交互确认框,错误直接透传给客户端 */
```

**升级会覆盖这个补丁，升级后要重打。**

### CLI 自更新会偷偷覆盖补丁 → 必须关掉

free-pi-cli 启动时会自更新：`npm install -g free-pi-cli@<latest>`（除非 `FREEPI_NO_AUTO_UPDATE` 已设置，
或 settings.json 里 `autoUpdate: false`）。它装完会**直接覆盖 `dist/`，把补丁冲掉**。

- **生产启动必须带 `FREEPI_NO_AUTO_UPDATE=1`**（见 `/root/agentline-rpc/start-freepi-tui.sh`）
- 2026-12-31 实测：华为机 npm 12 拒绝按 URL 取包（`EALLOWREMOTE: Fetching packages of type "remote" have been disabled`，
  拒的是 `@anthropic-ai/sdk@https://registry.npmmirror.com/...tgz`）→ 自更新**失败** → 版本仍是 0.6.46 → 补丁**碰巧**还在。
  不能指望这种运气：下次升级成功就会把补丁冲掉。
- 手动升级流程：`npm i -g free-pi-cli@<版本>` → `grep -n "noServingRecovery" .../dist/chunk-xtzem20b.js`
  确认没有 `false` 补丁 → 重打上面那一行 → 重启 tmux `freepi`

## 环境变量

| 变量 | 作用 |
|---|---|
| `AGENTLINE_BRIDGE_PORT` | 插件 HTTP 端口（默认 8318） |
| `AGENTLINE_CALLBACK` | 默认回调地址（网关 `/tool-call`） |
| `AGENTLINE_TOKEN` | 回调鉴权 Bearer |
| `AGENTLINE_BRIDGE_MAP` | 会话映射文件（默认 `~/.agentline-bridge.json`） |
| `FREEPI_NO_LOOP_GUARD=1` | 关 runaway 熔断（连续 40 轮无真人输入会弹 Continue/Stop） |
| `FREEPI_NO_CHOICE=1` / `FREEPI_NO_TIPS=1` | 关交互提示 |

## 回调地址契约

- 工具回调地址只认当前请求的 `x-agentline-callback`（带 `?s=<网关session>`，由网关随 `/prompt` 下发）
- 插件里 `S.pending` 为空（轮次错位）时**绝不**回退到无 `?s=` 的环境变量 `AGENTLINE_CALLBACK`——那会打到网关 `404 no operator with toolCall`；改为返回错误文本给模型收尾并记日志 `toolcall no pending`
- 网关侧 `BridgeOperator.toolCall` **没有兜底超时**；只有客户端 abort 时由 `abort()` 把所有挂起的工具回调 resolve 成 `aborted by user`

## 两个坑(已修)

1. **工具结果后面跟着用户 steer 消息**:pi 会把用户中途输入的消息追加在同一条请求里
   (`…assistant(tool_calls), tool(结果), user(steer)`)。网关 `submit()` 只认"最后一条是 tool" →
   挂起的工具回调永远不释放 → TUI 那轮卡死。现在先剥掉尾部 user 再收 tool(且必须紧跟带 tool_calls 的 assistant)，
   纯工具回程直接返回，带 steer 的继续走 prompt 路径。
2. **`sendUserMessage` 的选项名是 `deliverAs`**:pi 内部把它映射成 `streamingBehavior`;传 `streamingBehavior`
   会在 agent 还在流式时抛 "Agent is already processing..."，任务永远不 resolve → 插件 `S.busy` 卡死。

## 已知限制

- 一个 TUI 进程 = 一个 CLI 会话上下文；不同网关 session 靠切会话文件隔离（切一次要重建 ExtensionRunner）
- 工具别名冲突警告（内置 `free-pi-tool-aliases` 与代理工具重名）——我们的代理工具先注册，生效的是代理工具
