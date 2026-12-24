# 流式 / 取消 / 队列对齐

差距不在 agent，在中间层没透传。agent 本身都有：
- deveco: /event SSE 事件流、session abort
- freepi: message_update 增量、steer/followUp

## 已补
- 思考流 SSE 推送（deveco /event 订阅、freepi thinking_delta 推 /reasoning-partial），不再轮询
- 空 content chunk 心跳防 pi 300 秒超时
- 工具全局批次刷出（sid 对不上时工具不挂）

## 待补（不急部署）
1. 正文流：text delta 同思考流透传
2. 取消透传：pi abort -> 网关 -> deveco session abort / freepi abort，清队列
3. 队列单飞：同 session 只留最新一条，旧请求丢弃，不积压
4. 双向无感：远端系统提示换本地 pi，工具面逐字节一致

参考 pi-remote-exec：大脑本地手脚远端；AgentLine 相反，大脑远端手脚本地。拼起来大脑手脚任意分布。

## 里程碑 2026-12-24
三要素思考/文字/工具全流式，取消透传，ses持久，统一RemoteAgent，tag v-streaming-20261224。多开：deveco可多会话，freepi单进程单会话，多开需多进程多端口。
