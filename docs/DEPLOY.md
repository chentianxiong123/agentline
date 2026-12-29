# 部署分类
- 网关进程：meilan 9400（new-api 渠道24，剥增量+透传 x-session-id+按 model 分发）
- muse 线：插件服务进程 VM 9401（supervisor 巡检自恢复），接线员守队列。operators/muse-queue/README.md
- freepi 线：网关 9400 内 RpcOperator -> 华为机 rpc 服务 9402。operators/freepi-rpc/README.md
- deveco 线：网关 9400 内 DevecoOperator -> 华为机 deveco serve 9403（0.0.0.0 + Basic）。operators/deveco-bridge/README.md
- freebuff 线（实验）：网关 RpcOperator -> 华为机 9404（Freebuff fork --rpc；待 login/路由）。operators/freebuff-rpc/README.md
- 代码先在 ryzen /mnt/shared/agentline 改测绿，再同步 meilan/VM/华为；总纲见 docs/SKILL-DEPLOY.md
