# 持久化清单

## VM（home=/home/hatch，home 持久、系统盘随换机清）
- 代码/服务：`/home/hatch/workspace/agentline`（源码 + queue + 日志）
- 队列 `queue/`（请求/回复/claim/会话子目录）、`agentline-9401.jsonl`、`gateway.log`
- `muse.growth.json` / `muse.growth-estimate.json`（用量计数）、`muse.tools.json`（工具清单差异）
- supervisor 30s 巡检；recover.sh 一键恢复；watchdog 哨兵

## meilan 网关进程
- `/opt/agentline-gateway`：代码 + `agentline.config.json` + `start-gw.sh`
- 网关数据目录 `AGENTLINE_DATA_DIR=/opt/agentline-gateway`，文件命名统一 `<line>.<kind>.json`：
  - `muse.sessions.json` / `freepi.sessions.json` / `deveco.sessions.json`：每会话 checkpoint `{len,prefixHash}`
  - `deveco.bindings.json`：网关 sid → deveco serve 会话 id；`deveco.sent-sys.json`：已发过 system 的 sid
- 日志 `agentline-9400.jsonl`（5MB 轮转）；由 supervisord 托管（`/etc/supervisor/conf.d/agentline-gateway.conf`，自动拉起）

## 华为机
- TUI 桥：`~/.pi/extensions/agentline-bridge.js`（插件）、`~/.agentline-bridge.json`（网关 session → CLI 会话文件映射）、tmux 会话 `freepi` 里的 `free-pi-cli`、CLI 会话文件 `~/.free-pi/agent/sessions/--root--/*.jsonl`
- 启动/巡检：`/root/agentline-rpc/start-freepi-tui.sh`（起 tmux `freepi`，带 `FREEPI_NO_AUTO_UPDATE=1`）、`supervisor.sh`（deveco 9403 / freebuff 9404）
- `/root/agentline-freebuff`（freebuff 9404 服务）、`/root/freebuff-fork`（fork 二进制）
- deveco serve 9403、插件 `~/.config/deveco/plugins/agentline.js`、系统提示词 `/root/agentline-system.txt`
- 数据库：无；配置都在文件；无 systemd（setsid+supervisor/手动）

## ryzen
- 源码 `/mnt/shared/agentline`（GitHub `chentianxiong123/agentline`），只开发不部署

## 不持久/会丢的
- VM 进程换机全死，靠 supervisor+哨兵+接线员重挂恢复
- growth 到顶回落是设计行为
