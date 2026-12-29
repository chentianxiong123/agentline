# 模型与线路（当前）

| 线 | 网关模型名 | 宿主模型 | 说明 |
|---|---|---|---|
| muse | `agentline/muse-spark-1.3` | 接线员 | 转发 VM:9401 |
| freepi | `agentline/deepseek-v4.1-flash-1214`（小写） | `service.config.json` 的 `deepseek-v4.1-flash` | 单模型，不按请求切 |
| deveco | `agentline/DeepSeek-V4.1-Flash-1214`（大写） | `provider: deveco`, `model: DeepSeek-V4.1-Flash-1214` | 消息体必须显式带 model |
| freebuff | 待定 | fork 默认模型 | 9404 已部署，待登录后定名再登记 |

- 模型名 = 真实 id 带 `agentline/` 前缀，不留别名；两条 DeepSeek 线靠大小写区分
- 按请求 `model` 名路由到对应线路；同线内不切模型；切模型请开新 session
- freebuff 尚未加入网关/new-api，避免未验证就暴露

## deveco 必须显式 model（2026-12-27 踩坑）

不指定 model 时 `deveco serve` 抛 `ProviderNoProvidersError`（500）；`/provider` 的 default 不可靠。
消息体固定带 `{"model":{"providerID":"deveco","modelID":"DeepSeek-V4.1-Flash-1214"}}`，modelID 取 `deveco[].model`。
