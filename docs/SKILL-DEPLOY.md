# AgentLine 总部署(给 AI)

只讲拓扑与通用铁律;各平台独立内容在 operators/<平台>/README.md,不要混。

拓扑:pi -> new-api(渠道24 agentline) -> 客户端网关(meilan 8327,唯一入口,剥增量/绑 x-session-id/按 model 分发) -> 三条线:
- muse 线:VM muse网关 8317,队列+接线员。见 operators/muse-queue/README.md
- freepi 线:meilan freepi网关 8328 -> 华为机桥 8318。见 operators/freepi-bridge/README.md
- deveco 线:meilan deveco网关 8329 -> 华为机桥 8319 -> deveco serve 4096。见 operators/deveco-bridge/README.md

客户端网关环境变量:AGENTLINE_PORT=8327 AGENTLINE_SEEN_FILE=/opt/agentline-gateway/seen.json AGENTLINE_ROUTES 按 model 指向三条线网关。

铁律:ryzen 只开发不部署;meilan 是本地服务器;华为机类似 VM;不用 systemd,用 setsid+supervisor 30s healthz 巡检;缺 x-session-id 严格 400;代码先在 ryzen /mnt/shared/agentline 改、mock 测试全绿(npm --prefix gateway-ts test,串行)再同步部署;部署后 curl 各 /healthz 并实发一条带 x-session-id 的请求验证。状态查看:node gateway-ts/src/status.ts。
