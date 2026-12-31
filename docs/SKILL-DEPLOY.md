# AgentLine 总部署(给 AI)

拓扑：pi -> new-api(渠道24) -> **网关进程(meilan 9400)**；网关按 model 分发：
- freepi：网关内 BridgeOperator --> 华为机 **TUI 桥 8318**（插件 `~/.pi/extensions/agentline-bridge.js` 跑在官方 free-pi-cli TUI 进程内，tmux 后台；广告照走）
- deveco：网关内 DevecoOperator -> 华为机 **插件服务进程 9403**（deveco serve，0.0.0.0+Basic，插件在 serve 内）
- freebuff（实验）：未接入网关（freepi RPC 退役后 RpcOperator 已删；待登录/路由）
- 其余按 model 转发 muse：VM **插件服务进程 9401**（文件队列 + 接线员）

各平台细节见 `operators/<平台>/README.md`。

## 铁律与关键
- ryzen 只开发不部署；meilan 是本地服务器；华为机类似 VM；不用 systemd。meilan 网关用 supervisord（`/etc/supervisor/conf.d/agentline-gateway.conf`），华为 `supervisor.sh` 巡检 9403/9404，VM `supervisor.sh` 巡检 9401（显式 HOME/AGENTLINE_HOME）；启动脚本用 setsid nohup 后台化
- 运行时：网关同一份 TS 代码 node/bun 兼容（无两套实现）；`gateway-ts/start-gw.sh|start-gw.cmd|start-gw.ps1 [bun|node]` 选运行时（Linux/macOS/Windows；自动优先 bun，进程名 `agentline-gateway`；站点参数放同目录 env.sh/env.cmd/env.ps1），部署在 meilan 用 bun，测试仍用 `node --test`；接线员脚本 `wait-req`/`agent-answer`/`status` 仍 node 跑
- 缺 x-session-id 严格 400；代码先在 ryzen `/mnt/shared/agentline` 改、mock 测试全绿再同步部署；部署后 curl /healthz 并实发一条带 x-session-id 请求
- 重启服务先确认旧进程端口释放；启动脚本必须 setsid nohup 后台化，否则 ssh 假阻塞
- 摘要请求拦截在网关 9400 生效：双特征识别回空日志 `compaction-intercept`（永久保留）；会话同步用 checkpoint `{len,prefixHash}`（new/append/changed；changed 不重建下游）
- 用量：freepi/deveco `real_usage:true` 真实 token；muse 走估算（platform+growth+rounds+抖动），见 docs/USAGE.md
- 工具回调：freepi TUI 桥由网关请求头 `x-agentline-callback`（`/tool-call?s=<session>`）传回调；deveco 随消息 `[agentline-callback]` 标记由插件按 session 记住；不写死地址
- 在线模型：`muse/muse-spark-1.3`、`deveco/DeepSeek-V4.1-Flash-1214`（大写）、freepi 上**全部免费模型**（`free_unlimited` + `free`，8 个，见 `docs/MODEL-SWITCH.md`，`node scripts/freepi-models.mjs --deploy` 刷新；premium_only 不暴露；同 session 可按请求切模型）；按 model 路由，不留别名；不同线之间切换开新 session
- 端口：3000 new-api / **9400 网关** / 9401 muse(VM) / 8318 freepi TUI 桥(华为) / 9403 deveco / 9404 freebuff(实验)
- 账本命名统一 `<line>.<kind>.json`（`AGENTLINE_DATA_DIR=/opt/agentline-gateway`）：`<line>.sessions.json`（checkpoint）、`deveco.bindings.json`（sid→deveco 会话）、`deveco.sent-sys.json`、`muse.growth*.json`（HOME）、`muse.tools.json`（VM HOME）；不要再用 `seen.json`/`.rpc`/`.deveco` 这类旧名
- freepi TUI 桥：华为机 tmux `freepi` 里的 `free-pi-cli` + `~/.pi/extensions/agentline-bridge.js`（启动脚本 `/root/agentline-rpc/start-freepi-tui.sh`，**必须带 `FREEPI_NO_AUTO_UPDATE=1`**，否则 CLI 启动自更新会覆盖补丁）；会话映射 `~/.agentline-bridge.json`；**CLI 补丁**：`noServingRecovery: false`（否则模型 502 时弹交互确认框卡死，`npm i -g free-pi-cli` 升级要重打）；详见 `operators/freepi-bridge/README.md`
