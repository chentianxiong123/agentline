# 端口表（唯一来源，2026-12-26）

规则：**94xx 一段，`00` = 入口，之后按线号递增**。每加一条线 +1。

| 端口 | 角色 | 机器 | 谁在监听 |
|---|---|---|---|
| 9400 | **入口网关**（剥增量/绑 session/按 model 分发，本地 operator + 转发 muse） | meilan | `node src/server.ts`（start-gw.sh） |
| 9401 | muse 网关（队列 + 接线员） | VM 192.168.123.100 | **待切**：VM 现仍 8317，等能连上再改 |
| 9402 | free-pi CLI 池服务（RPC） | 华为 192.168.31.253 | `node service.mjs`（/root/agentline-rpc） |
| 9403 | deveco serve | 华为（只绑 127.0.0.1） | `deveco serve --port=9403` |

不动的端口：**3000** new-api（外部系统，改它要动 pi 配置）；**22/2022/10022** ssh。

## 已退役
8318（老 TUI 桥）、8319（deveco 桥）、8328（freepi 网关）、8329（deveco 网关）。

## 改端口要一起改的地方
1. `gateway-ts/agentline.config.json`：`rpc[].url` / `rpc[].callback` / `deveco[].url` / `deveco[].callback`
2. 监听方自己的启动参数：`service.config.json` 的 `port`、`start-deveco-serve.sh` 的 `--port`、meilan 的 `start-gw.sh` 的 `AGENTLINE_PORT`
3. new-api 渠道 24 的 `base_url`（指向入口网关）
4. 本文件 + `status.ts`
5. 一致性测试会拦漏：`gateway-ts/test/ports.test.ts`
