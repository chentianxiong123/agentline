# AgentLine 总部署(给 AI)

只讲拓扑与通用铁律;各平台独立内容在 operators/<平台>/README.md,不要混。

拓扑:pi -> new-api(渠道24) -> **网关进程(meilan 9400)**;网关按 model 分发:本地 operator(freepi→华为:9402、deveco→华为:9403、freebuff→华为:9404 待登录启用)就地跑,其余转发 muse(VM:9401)。见 operators/muse-queue/README.md
- freepi 线:网关进程内 RpcOperator --HTTP/SSE--> 华为机 **插件服务进程:9402**(管 free-pi-cli 池,`FREEPI_RPC=1`;无 tmux、无 8318,插件在 RPC 进程内代理客户端工具)。见 operators/freepi-rpc/README.md
- deveco 线:网关进程内 DevecoOperator -> 华为机 **插件服务进程:9403**(deveco serve,0.0.0.0+Basic);工具回调由插件自带路由。见 operators/deveco-bridge/README.md
- freebuff 线:网关进程内 RpcOperator -> 华为机 **插件服务进程:9404**(复用 service.mjs + Freebuff fork --rpc;`/agentline-setup` 工具回环;待 login/路由启用)。见 operators/freebuff-rpc/README.md

网关进程环境变量:AGENTLINE_PORT=9400 AGENTLINE_SEEN_FILE=/opt/agentline-gateway/seen.json AGENTLINE_ROUTES 按 model 指向三条线网关。

铁律:ryzen 只开发不部署;meilan 是本地服务器;华为机类似 VM;不用 systemd,用 setsid+supervisor 30s healthz 巡检;缺 x-session-id 严格 400;代码先在 ryzen /mnt/shared/agentline 改、mock 测试全绿(npm --prefix gateway-ts test,串行)再同步部署;部署后 curl 各 /healthz 并实发一条带 x-session-id 的请求验证。状态查看:node gateway-ts/src/status.ts。

部署关键(2026-12-23 实测):
- 重启网关先杀旧进程确认端口释放再起,启动脚本必须 setsid nohup 后台化,否则 ssh 假阻塞、修了没生效。
- 压缩拦截在网关进程 9400 生效:双特征识别回空(content 数组也识别),日志 compaction-intercept;会话账本按压缩判定保留会话、只发最新一条。
- 用量:freepi/deveco 走真实 token(real_usage:true);muse 无通道走估算(platform+growth+rounds+抖动),见 docs/USAGE.md。
- 工具回调:freepi/freebuff 由网关 `/agentline-setup` 注入 callback;deveco 随消息带 `[agentline-callback]` 标记由插件按 session 记住;换网关只改对应配置/回调地址,不要写死。
- 在线三线模型:agentline/muse-spark-1.3、agentline/deepseek-v4.1-flash-1214(freepi 小写)、agentline/DeepSeek-V4.1-Flash-1214(deveco 大写),按 model 名路由;同 session 切线上下文不衔接,切模型开新 session。freebuff 线 9404 已部署骨架,待登录后定模型名再加网关/new-api。
- 透传边界(哪些字段搬得动、哪些宿主不支持)见 docs/PASSTHROUGH.md。
- 端口(2026-12-29):3000 new-api / **9400 网关进程** / 9401 muse(VM) / 9402 freepi 服务 / 9403 deveco serve(华为 0.0.0.0+Basic) / 9404 freebuff 服务(实验)。8317/8318/8319/8328/8329 已全部下线。
