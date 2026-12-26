# 术语（2026-12-26 定）

一句话：**只有“剥增量 + 会话黏性 + 路由”的那个进程才叫网关进程；远端跑 agent 本体的进程一律叫插件服务进程。**

## 网关进程（唯一，meilan:9400）
一个进程干三件事，缺一不可：
1. **增量剥离**：pi 每轮都重发全量历史，网关按 `role+内容` 哈希只留新消息；
2. **会话黏性**：用 `x-session-id` 把请求绑到同一条会话（下游据此复用同一条 agent 会话）；
3. **路由**：按 `model` 名决定这条请求交给哪条线（本地对接代码就地跑，muse 线转发）。

代码：`gateway-ts/src/server.ts`（+ `session.ts` 的剥增量、`client-gateway.ts` 的路由表）。

## 插件服务进程（远端，跑 agent 本体）
不关心 pi 的增量和会话，只认“一次完整输入”，自己管自己的 agent 会话和工具；对外暴露 HTTP/SSE 或队列。

| 端口 | 线 | 在哪 | 进程 |
|---|---|---|---|
| 9401 | muse | VM 192.168.123.100 | 文件队列 + 接线员（`wait-req`/`agent-answer`） |
| 9402 | freepi | 华为 192.168.31.253 | `service.mjs` 管 free-pi-cli 进程池（`FREEPI_RPC=1`，插件在 CLI 内） |
| 9403 | deveco | 华为（127.0.0.1） | `deveco serve`（插件在 serve 内） |

## 其它词
- **对接代码**（代码里叫 `Operator`）：网关进程里那段“把 OpenAI 请求翻成某条线格式、再把结果翻回来”的代码。三个实现：`QueueOperator`（muse）/`RpcOperator`（freepi）/`DevecoOperator`（deveco）。
- **线**：一条从 pi 到某个 agent 宿主的通路（muse 线 / freepi 线 / deveco 线）。
- **客户端工具回环**：插件服务进程里的插件把工具调用 POST 回网关进程 `/tool-call`，网关推给 pi，pi 在自己机器上执行，结果回灌，模型同一轮继续。
- **假用量**：`operator_growth.json` 的锯齿计数器，三线共用；真实用量平台侧不可测。
