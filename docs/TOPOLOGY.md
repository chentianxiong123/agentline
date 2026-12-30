# 拓扑

pi -> new-api(渠道24) -> 网关进程(唯一,meilan:9400) -> 各线插件服务进程

- **网关进程**：只此一个(meilan:9400)。收 pi 全量历史 → checkpoint 哈希缓存判 new/append/changed → 绑 `x-session-id` → 按模型路由。术语见 [TERMS.md](TERMS.md)；端口见 [PORTS.md](PORTS.md)。
- **插件服务进程**：远端跑 agent 本体，只认“一次输入”，自己管会话与工具：
  - muse 线：VM 192.168.123.100:9401（文件队列 + 接线员）
  - freepi 线：华为 192.168.31.253:8318（TUI 桥：tmux 里的 free-pi-cli，插件 `agentline-bridge.js` 在进程内代理客户端工具）
  - deveco 线：华为:9403（`deveco serve`，0.0.0.0 + Basic 认证，插件在 serve 内）
  - freebuff 线(实验)：华为:9404（`operators/freebuff-rpc/service.mjs` + Freebuff fork `--rpc`；未接入网关，待登录/路由）
- 网关里的**对接代码**（Operator：submit/poll/toolCall）负责把请求翻成各线格式。
- 统一：增量、会话绑定、工具回调协议；用量 freepi/deveco 真实 token、muse 估算。

## 部署
- meilan：网关 9400 由 supervisord 托管（`/etc/supervisor/conf.d/agentline-gateway.conf`，`supervisorctl status agentline-gateway`）；new-api 同样由 supervisord 托管
- 华为：`/root/agentline-rpc/supervisor.sh` 30s 巡检 deveco 9403 / freebuff 9404（freepi 9402 已退役）
- VM：`/home/hatch/workspace/supervisor.sh` 30s 巡检 muse 9401（显式 `HOME=/home/hatch AGENTLINE_HOME=/home/hatch/workspace/agentline`）+ watchdog/recover
- ryzen：只开发。
