# 流式 / 取消 / 队列对齐

差距不在 agent，在中间层没透传。agent 本身都有：
- deveco: /event SSE 事件流、session abort
- freepi: message_update 增量、steer/followUp

## 已补
- 思考流 SSE 推送（deveco /event 订阅、freepi 服务把 thinking_delta 转成 SSE thinking 事件），不再轮询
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

## 2026-12-25 deveco 同步修复实测
- 根因链:华为桥把 GET /event 转 POST 且缓冲到结束,SSE 永不流;桥部署 token 与仓库占位不同,覆盖部署会 401,须保留部署 token;abort 不清 done/batch/partial,残留下一轮才吐;同 session 无 latest-wins;tool-call 回调可能被 freepi operator 抢;partial() 重复定义覆盖。
- 修复:桥流式代理保留 method 逐块透传+flushHeaders+Accept,GET 不带 Content-Length,断开用 res close 销毁上游;网关 abort 全清+同 session 新请求先 abort 旧的+事件按 session 路由+回调按 sessionID 路由;真 usage 不透传保持全假节奏。
- 实测:150/150 测试;真请求简单回复 3.8s,工具往返首轮 3.13s(修前 71.76s 且无 partial),文本逐块流出,usage 假节奏 60 万级。
