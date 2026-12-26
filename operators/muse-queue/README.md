# muse-queue operator(muse 线)

常驻 agent 文件队列适配器:VM 插件服务·muse(8317)写 queue/<id>.req.json,接线员 wait-req.ts 按 --session=<id> 过滤无限阻塞守队列,agent-answer.ts 作答/回调客户端工具(read/bash/edit/write 在 pi 客户端执行)。实现位于 gateway-ts/src/transport.ts + wait-req.ts + agent-answer.ts。

部署:VM home 持久,supervisor.sh 30s 巡检自恢复(VM 换机后 recover.sh 一键拉起);母接线员按新 session 产接线员旁聊,接线员只守自己 session、只走协议通道回复,web 旁聊静默。模型 agentline/muse-spark-1.3。
