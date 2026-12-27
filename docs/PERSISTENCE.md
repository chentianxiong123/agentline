# 持久化清单(2026-12-22 双会话实测成功后审计)

## VM(home 持久,系统盘随换机清)
- 代码拷贝 ~/workspace/mybilibili-admin-web(源头是 ryzen /mnt/shared/agentline + GitHub)
- 队列 ~/workspace/agentline/queue/(请求/回复/claim/会话子目录)
- seen ~/workspace/agentline/seen.json;growth operator_growth.json;日志 agentline-<port>.jsonl(按网关端口分文件,5MB 轮转)
- supervisor.sh 30 秒巡检自恢复;recover.sh 一键恢复;watchdog.py 哨兵事件驱动
- 服务二进制全在 home(~/opt),不靠 apt/systemd

## meilan 网关进程
- /opt/agentline-gateway 代码 + seen 落盘(AGENTLINE_SEEN_FILE):rpc 线写 `seen.json.rpc`、deveco 线写 `seen.json.deveco`
  (每条线独立文件,不再共用一个互相整表覆盖);deveco 会话映射 `deveco-ses.json` + `deveco-ses.json.sent.json`
- 进程手动 setsid 启动,重启需重拉(无保活)

## ryzen
- 源码 /mnt/shared/agentline,GitHub mybilibili-project/agentline 同步
- 插件服务·freepi手动 nohup 无保活(待拍板 systemd)

## 不持久/会丢的
- VM 进程(wait-req/网关)换机全死,靠 supervisor+哨兵+接线员重挂恢复
- growth 到顶自动重置是设计行为,不是丢数据
