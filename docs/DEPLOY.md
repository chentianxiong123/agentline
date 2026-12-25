# 部署分类
- 客户端网关:meilan 8327(new-api 渠道24 agentline,剥增量+透传 x-session-id,按 model 分发)
- muse 线:VM 网关 8317(supervisor 巡检自恢复),接线员守队列。operators/muse-queue/README.md
- freepi 线:meilan 网关 8328 -> 华为机 rpc 服务 8330。operators/freepi-rpc/README.md
- deveco 线:meilan 网关 8329 -> 华为桥 8319 -> deveco serve 4096。operators/deveco-bridge/README.md
- 代码先在 ryzen /mnt/shared/agentline 改测绿,再同步 VM/meilan/华为部署
- 总纲与铁律见 docs/SKILL-DEPLOY.md
