# AgentLine 部署 Skill(给 AI)
拓扑:pi -> new-api -> 客户端网关(meilan 8327,唯一入口,剥增量/绑 x-session-id/按 model 分发) -> muse网关(VM 8317,队列+接线员) / freepi网关(meilan 8328 -> 华为机 8318 桥)。
铁律:ryzen 只开发不部署;meilan 是本地服务器;华为机类似 VM;不用 systemd,用 setsid+supervisor.sh 30s healthz 巡检;缺 x-session-id 严格 400;代码先在 ryzen /mnt/shared/agentline 改、mock 测试全绿(npm --prefix gateway-ts test,串行)再同步部署;部署后 curl 三处 /healthz 并实发一条带 x-session-id 的请求验证。
环境变量:客户端网关 AGENTLINE_PORT=8327 AGENTLINE_SEEN_FILE=/opt/agentline-gateway/seen.json AGENTLINE_ROUTES="muse-spark-1.3=http://192.168.123.100:8317,agentline/deepseek-v4-flash=http://127.0.0.1:8328";freepi网关 AGENTLINE_PORT=8328 AGENTLINE_FREEPI_URL=http://192.168.31.253:8318。
状态查看:node gateway-ts/src/status.ts。接线员:wait-req --session=<id> 无限阻塞,agent-answer 回复,web 通道静默。
