# 测试（全 mock，不花钱、不连真 agent）

```sh
cd gateway-ts && node --test --test-concurrency=1 test/*.test.ts
# 需要可写的 HOME 时：AGENTLINE_HOME=/tmp/alhome ...
```

**34 个测试文件 / 282 例**，全部本地进程内跑完。不需要真 free-pi、deveco、模型额度。

## 分层

| 层 | 文件 | 覆盖 |
|---|---|---|
| **协议/工具函数** | `protocol` `usage` `usage-estimate` `session` `media` `guard` `ports` `log` | SSE 形状、真实用量映射/估算公式（平台开销/growth/rounds/抖动）、消息哈希、图片落盘与 inline、端口表一致性、日志轮转 |
| **插件（进程内）** | `plugin` `deveco-plugin` | 假 pi / 假 OpenCode 宿主：命令注册、工具 schema 照抄、`setActiveTools`、system 替换、marker 摘除与按会话记回调 |
| **插件服务** | `rpc-e2e` | 真 `service.mjs` + 假 CLI：会话 CRUD、历史（含 `?since`/`?last`）、stats、abort/compact/thinking、`/event`（含 `?since` 补发）、429 busy、CLI 被杀→404、槽位 LRU、图片、真实 usage |
| **网关** | `rpc` `deveco` `server` `client-gateway` `rpc-chain` `forward-usage` `forward-errors` `timeout` | 资源路径、SSE 增量、工具回环、混合路由、未知模型 400、转发用量改写、上游 5xx/不可达、客户端断开、超时 |
| **安全** | `toolcall-auth` | `/tool-call` 必须带 token；会话对不上立即 404（不挂 300s） |
| **健壮性** | `adversarial` `concurrent` `many` `pool` `deveco-sync` `dual-agent` | 双会话工具批次不串、乱序结果、空消息、超长 prompt、并发 |

## 关键替身
- `operators/freepi-rpc/fake-cli.mjs`：严格说 pi RPC 协议（含 `get_state/get_entries/compact/set_thinking_level`），可模拟工具回调、`LONGOUT`（length）、图片
- 假 OpenCode 宿主：直接 import `operators/deveco-bridge/plugin.mjs`，用假 `tool()` 跑 hook
- 假上游：`http.createServer` 模拟 muse 网关（SSE/非流式/5xx/挂住）

## 没覆盖（需要人工）
- 真模型 / 真 free-pi-cli / 真 deveco serve / 真 freebuff（需登录）
- 真实 pi 客户端端到端（模型名 → new-api → 9400 → 插件服务 → 工具回环）
- 类型检查：项目零依赖，Node 直接 strip TS，**没有 tsc**（见 docs/TODO.md）
