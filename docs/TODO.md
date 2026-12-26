# 待办（2026-12-26）

## 阻塞
| # | 事项 | 卡在哪 |
|---|---|---|
| 1 | muse 插件服务 `8317 → 9401` | VM `192.168.123.100` 从 meilan 和 ryzen 都连不上（TCP 超时），需先确认 VM/VPN |
| 2 | new-api 渠道 24 的 `base_url` 已改 `127.0.0.1:9400` | 已改 DB；若 new-api 只在启动时读 channel 缓存，需要重启它（没找到它的启动脚本，未动） |

## 可选（做与不做都有理由）
| # | 事项 | 说明 |
|---|---|---|
| 3 | 重拉进程时**结构化补历史** | 现在补的是文本化历史（`[tool call x]` / `[tool result]`）。要真结构化得逐条重放 prompt（多轮），成本高，暂不做 |
| 4 | 网关消费 `GET /event` | 现在网关靠 `gen` 判断会话是否被回收；订阅 `/event` 能更早发现 `session.exit`，收益有限 |
| 5 | deveco 线**动态客户端工具** | OpenCode 插件在加载时静态注册工具，没有按请求换工具的入口 → 只支持固定 4 个 `pi_*` |
| 6 | 采样参数透传（temperature/max_tokens…） | pi RPC 的 `prompt` 命令没有这些字段；会话级设置会污染其它会话，不做 |
| 7 | freepi 上游 4 会话上限 | 账号级限制；已用 `idle_min` + LRU 踢人缓解，堵住要等 30 分钟 |

## 安全/运维已补（2026-12-26）
- `/tool-call` 强制 token（之前局域网内任何人伪造回调就能让 pi 执行命令）；且必须能对上具体会话，否则立即 404（不再挂 300s）
- 华为机巡检扩到 **9402 + 9403**（deveco serve 之前挂了不会自动拉起），日志轮转覆盖 deveco.log

## 测试（2026-12-26 增强）
- 254 例 / 31 文件，全 mock；新增：上游 5xx 透传、上游不可达 502、客户端断开不断服务、
  服务 500、SSE 无 done 报错、两会话并发不串、会话 busy 429、abort 释放会话、CLI 被杀→404、
  media 非 inline 路径、`/tool-call` 鉴权。详见 docs/TESTING.md

## 已完成（本轮）
- 端口统一 94xx（9400 网关 / 9402 freepi / 9403 deveco；9401 muse 待切）
- 网关进程 + 插件服务进程术语与文档（TERMS/PORTS/RPC-SERVICE-API）
- freepi 插件去 TUI 死代码（120→60 行）
- 插件服务会话资源化（CRUD/message/stats/abort/compact/thinking）+ `/event`（含 `?since=` 断点补发）
- 网关改用资源化路径；网关退出时释放会话
- 死代码清理（adapters/forward/remote-agent）、历史文档归档（docs/history/）
