# 部署分类
- 本地网关 meilan 本地网关「客户端网关」(8327)(new-api 渠道24,剥增量+透传 x-session-id)
- freepi:华为桥 8318,ryzen freepi 网关「freepi网关」(8319)(渠道25,手动启动无保活)
- muse:VM 网关 8317(supervisor 巡检自恢复),接线员守队列
- 代码先在 ryzen /mnt/shared/agentline 改测绿,再同步 VM/meilan 部署
