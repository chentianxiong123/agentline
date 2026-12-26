# 历史文档（2026-12 之前的设计与探索）

这里的文档描述的是**已经退役或改掉的东西**，保留只为追溯，别照着做：

| 文件 | 当时是什么 | 现在 |
|---|---|---|
| `ADAPTERS.md` | Adapter 接口 + 三个适配器实现 | 接口已删（`adapters.ts`/`remote-agent.ts` 已移除），现在是 `Operator` 接口 |
| `一体模式.md` | 单进程一体化的早期想法 | 已由网关进程 + 插件服务进程实现（见 TERMS.md） |
| `CACHE.md` | 缓存与回退设计 | 增量剥离已在 `session.ts` 落地 |
| `MODES.md` | 两种守线模式 | 只剩 muse 一种（接线员），freepi 已改服务式 |
| `MOTHER-OPERATOR.md` | 母接线员 | 仍属 muse 线（VM），文档未更新 |
| `OPERATOR.md` | 接线员设定 | 同上 |
| `DUAL-GATEWAY.md` | 双网关（客户端网关 + 远端网关） | 已合并成**单网关进程**（9400） |
| `STREAMING-ABORT-QUEUE.md` | 流式/取消/队列对齐 | 三条线都已支持流式；取消按线实现 |
| `EXPLORATION.md` | 2026-12-19 的实测记录 | 结论已吸收进 TERMS/PASSTHROUGH/PORTS |

当前有效文档：`TERMS.md`（术语）、`PORTS.md`（端口）、`RPC-SERVICE-API.md`（插件服务 API）、
`PASSTHROUGH.md`（透传矩阵）、`TOPOLOGY.md`（拓扑）、`SKILL-DEPLOY.md`（部署）。
