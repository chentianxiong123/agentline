# 端口表（唯一来源，2026-12-26）

规则：**94xx 一段，`00` = 入口，之后按线号递增**。每加一条线 +1。

| 端口 | 角色 | 机器 | 谁在监听 |
|---|---|---|---|
| 9400 | **网关进程**（增量剥离 + 会话黏性 + 路由，唯一） | meilan | `node src/server.ts`（start-gw.sh） |
| 9401 | **插件服务进程**·muse（队列 + 接线员） | VM 192.168.123.100 | 已切换（8317 已关） |
| 9402 | **插件服务进程**·freepi（free-pi-cli 进程池） | 华为 192.168.31.253 | `node service.mjs`（/root/agentline-rpc） |
| 9403 | **插件服务进程**·deveco | 华为（`0.0.0.0` + Basic 认证） | `deveco serve --port=9403 --hostname=0.0.0.0` + `DEVECO_SERVER_USERNAME/PASSWORD` |
| 9404 | **插件服务进程**·freebuff（实验，待登录上线） | 华为 | 复用 `service.mjs` + `service.config.json`，CLI 为 fork `/root/freebuff-fork/freebuff --rpc` |

不动的端口：**3000** new-api（外部系统，改它要动 pi 配置）；**22/2022/10022** ssh。

## 已退役
8318（老 TUI 桥）、8319（deveco 桥）、8328（插件服务·freepi）、8329（插件服务·deveco）。

## 改端口要一起改的地方
1. `gateway-ts/agentline.config.json`：`rpc[].url` / `rpc[].callback` / `deveco[].url` / `deveco[].callback`（freebuff 线同样走 rpc[]，启用时加）
2. 监听方自己的启动参数：`service.config.json` 的 `port`、`start-deveco-serve.sh` 的 `--port`、meilan 的 `start-gw.sh` 的 `AGENTLINE_PORT`
3. new-api 渠道 24 的 `base_url`（指向入口网关）
4. 本文件 + `status.ts`
5. 一致性测试会拦漏：`gateway-ts/test/ports.test.ts`
