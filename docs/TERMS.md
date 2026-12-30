# 术语


一句话：**只有“剥增量 + 会话黏性 + 路由”的那个进程才叫网关进程；远端跑 agent 本体的进程一律叫插件服务进程。**

## 网关进程（唯一，meilan:9400）
1. **增量剥离**：pi 每轮全量重发，网关按 `x-session-id` 维护会话 checkpoint（`{len,prefixHash}`）：new 全量初始化/append 只发尾部/changed 只发最新真实输入
2. **会话黏性**：`x-session-id` 绑同一条会话
3. **路由**：按 `model` 名分发到各线

代码：`gateway-ts/src/server.ts`（+ `session.ts`、`client-gateway.ts`）。

## 插件服务进程（远端，跑 agent 本体）
只认一次输入，自己管会话和工具；对外 HTTP/SSE 或文件队列。

| 端口 | 线 | 在哪 | 进程 |
|---|---|---|---|
| 9401 | muse | VM 192.168.123.100 | 文件队列 + 接线员（`wait-req`/`agent-answer`） |
| 8318 | freepi TUI 桥 | 华为 192.168.31.253 | tmux 里的 `free-pi-cli`（TUI 进程内插件 `agentline-bridge.js`） |
| 9403 | deveco | 华为 192.168.31.253 | `deveco serve`（0.0.0.0 + Basic，插件在 serve 内） |
| 9404 | freebuff | 华为 192.168.31.253 | `operators/freebuff-rpc/service.mjs` + Freebuff fork `--rpc`（实验，未接入网关） |

## 其它词
- **Operator**：网关里的对接代码：`QueueOperator`（muse）/`BridgeOperator`（freepi TUI 桥）/`DevecoOperator`（deveco）。
- **线**：pi 到某个 agent 宿主的通路（muse/freepi/deveco/freebuff）。
- **客户端工具回环**：插件把工具调用 POST 回网关 `/tool-call`，网关推给 pi，pi 本机执行，结果回灌同轮继续。
- **用量**：freepi/deveco `real_usage:true` 真实 token；muse 用估算（platform+growth+rounds+抖动）。
