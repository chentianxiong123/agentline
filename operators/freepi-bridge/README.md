# freepi TUI 桥（freepi-bridge）

把 free-pi TUI 程序化：插件跑在官方 free-pi-cli 进程内（ExtensionAPI），开 HTTP 8318 收 prompt，
`sendUserMessage` 喂进会话，`message_update`/`agent_end` 收集结果。不抓屏、不借凭据、**广告/consent 照走**。

## 接口
- `GET /healthz` -> `{"ok":true}`
- `POST /prompt` `{"prompt":"...","tools":[...],"sessionId":"..."}` -> `{"text":"...","thinking":"...","usage":{...}}`
- `GET /partial` -> `{thinking,text}`

网关把 `x-agentline-callback`（`<网关>/tool-call?s=<session>`）传给插件，插件回调用它跑客户端工具。

## 安装（华为机）
1. 插件放 `~/.pi/extensions/agentline-bridge.js`（只放一处，.js 才识别）
2. tmux 后台起 free-pi-cli（`FREEPI_NO_LOOP_GUARD=1 AGENTLINE_TOKEN=<网关token> AGENTLINE_CALLBACK=http://192.168.31.213:9400/tool-call`）
3. 首次会问 Continue last session / Trust this folder，确认一次
4. `curl localhost:8318/healthz` 验证

## 网关侧
`agentline.config.json` 的 `bridge[]`：`url=http://192.168.31.253:8318`，models 三个 freepi 模型。

## 为什么用 TUI 不用 RPC
RPC 模式（`FREEPI_RPC=1`）不渲染广告 → 服务端判定「没在看广告」→ 请求被暂停。
TUI 模式广告照走，服务端按 session 记账的广告曝光才有记录。

## Runaway loop pause（必须关）
free-pi 内置防失控熔断：连续 40 轮无真人输入会暂停弹 Continue/Stop。
关法：启动环境变量 `FREEPI_NO_LOOP_GUARD=1`。
