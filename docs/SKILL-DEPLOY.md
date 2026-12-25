# AgentLine 总部署(给 AI)

只讲拓扑与通用铁律;各平台独立内容在 operators/<平台>/README.md,不要混。

拓扑:pi -> new-api(渠道24 agentline) -> 客户端网关(meilan 8327,唯一入口,剥增量/绑 x-session-id/按 model 分发) -> 三条线:
- muse 线:VM muse网关 8317,队列+接线员。见 operators/muse-queue/README.md
- freepi 线:meilan freepi网关 8328 --HTTP/SSE--> 华为机 **agentline-rpc 服务:8330**(管 free-pi-cli 池,`FREEPI_RPC=1`;无 tmux、无 8318,插件在 RPC 进程内代理客户端工具)。见 operators/freepi-rpc/README.md
- deveco 线:meilan deveco网关 8329 -> 华为机桥 8319 -> deveco serve 4096。见 operators/deveco-bridge/README.md

客户端网关环境变量:AGENTLINE_PORT=8327 AGENTLINE_SEEN_FILE=/opt/agentline-gateway/seen.json AGENTLINE_ROUTES 按 model 指向三条线网关。

铁律:ryzen 只开发不部署;meilan 是本地服务器;华为机类似 VM;不用 systemd,用 setsid+supervisor 30s healthz 巡检;缺 x-session-id 严格 400;代码先在 ryzen /mnt/shared/agentline 改、mock 测试全绿(npm --prefix gateway-ts test,串行)再同步部署;部署后 curl 各 /healthz 并实发一条带 x-session-id 的请求验证。状态查看:node gateway-ts/src/status.ts。

部署关键(2026-12-23 实测):
- 重启网关先杀旧进程确认端口释放再起,启动脚本必须 setsid nohup 后台化,否则 ssh 假阻塞、修了没生效。
- 压缩拦截在客户端网关 8327 生效:双特征识别回空,日志 compaction-intercept;seen 自清空防尾部重放。
- usage 全假固定节奏,见 docs/USAGE.md,不要试图算真 token。
- 工具回调按 x-agentline-callback 头回请求网关,插件不许写死地址;换设备只改网关 AGENTLINE_CALLBACK_URL。
- 模型三线:agentline/muse-spark-1.3、agentline/deepseek-v4.1-flash-1214、agentline/DeepSeek-V4.1-Flash-1017,按 model 名路由即切模型;同 session 切线上下文不衔接(新线只收增量),切模型开新 session。
- 透传边界(哪些字段搬得动、哪些宿主不支持)见 docs/PASSTHROUGH.md。
- 端口:8317(muse)/8319(deveco桥)/8327(客户端)/8328(freepi)/8329(deveco)/8330(freepi rpc服务)/4096(deveco serve);8318 随 TUI 桥退役已下线。方向是单入口+内部绑 127.0.0.1,未动活线。
