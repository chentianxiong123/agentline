# muse-queue operator（muse 线）

muse 线的**插件服务进程**：VM 上的 agentline 网关（端口 **9401**）把请求写成文件队列
`queue/<id>.req.json`，接线员用 `wait-req.ts --session=<id>` 无限阻塞守队列，
用 `agent-answer.ts` 作答 / 回调客户端工具（工具在 pi 客户端执行）。

- 术语见 [docs/TERMS.md](../../docs/TERMS.md)：网关进程（meilan:9400，增量剥离+会话黏性+路由）/
  插件服务进程（muse:9401、freepi:9402、deveco:9403）
- 实现：`gateway-ts/src/transport.ts` + `wait-req.ts` + `agent-answer.ts`
- 模型：`agentline/muse-spark-1.3`
- **长会话降智**（短会话正常，几百轮后必然敷衍，已知手段全无效，唯一解=交接会话）：见
  [docs/MUSE-LONG-SESSION.md](../../docs/MUSE-LONG-SESSION.md)

## 部署（一体模式，2026-12-26）
- 端口 **9401**（8317 已废弃）；supervisor 30s 巡检 9401；VM 换机后 `recover.sh` 一键拉起
- **不再有“母接线员产子接线员”**：一个接线员守一个 session，答完用**链式命令**重挂：
  ```sh
  node ~/workspace/agentline/src/agent-answer.ts answer <id> '<回复>'; \
  node ~/workspace/agentline/src/wait-req.ts --session=<id>
  ```
- 用量：`usage_mode: "estimate"`（接线员没有 usage 通道，按高估公式算，见 [docs/USAGE.md](../../docs/USAGE.md)）
- 完整上岗提示词：[OPERATOR_PROMPT.md](../../OPERATOR_PROMPT.md)

## 接线员纪律（摘要）
1. 上岗先挂 wait，再在 pi 协议通道报到，然后才干活
2. 答完**链式重挂**（answer; wait-req 同一条 background 命令），不要结束回合后手动重挂、不要自创循环
3. 长活先在 pi 回一句“在做什么、大概多久”
4. pi 重试的多条请求**每条都答**，只对最新活请求做实质工作，已中止的不回
5. 只走协议通道，web 旁聊静默（双回烧 token）
6. 客户端工具必须回调 pi 执行，不要用内置工具代替
7. 同一 session 只允许一个接线员
