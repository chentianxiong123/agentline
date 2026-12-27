# 部署分类
- 网关进程:meilan 9400(new-api 渠道24 agentline,剥增量+透传 x-session-id,按 model 分发)
- muse 线:插件服务进程(VM 9401)(supervisor 巡检自恢复),接线员守队列。operators/muse-queue/README.md
- freepi 线:网关进程(9400)内 RpcOperator -> 华为机 rpc 服务 9402。operators/freepi-rpc/README.md
- deveco 线:网关进程(9400)内 DevecoOperator -> deveco serve 9403(0.0.0.0 + Basic 认证,用户名/密码对应 config 里 deveco[].user/token);8319 桥已删。operators/deveco-bridge/README.md
- 代码先在 ryzen /mnt/shared/agentline 改测绿,再同步 VM/meilan/华为部署
- 总纲与铁律见 docs/SKILL-DEPLOY.md
