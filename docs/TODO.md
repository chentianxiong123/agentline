# 待办

> 会话同步已按 [SESSION-BASELINE.md](SESSION-BASELINE.md) 迁移为 checkpoint 哈希缓存（2026-12-29）。

## 待做
1. **freebuff 线（9404）**：服务+arm64 fork 已部署；待华为机 `/root/freebuff-fork/freebuff login` 后真机 smoke，再定模型名并加网关 rpc 路由 + new-api 渠道24（原名带 `agentline/` 前缀，不留别名）
2. **同线按请求切模型**：freepi/deveco 服务都是单模型配置，未实现；需要时另设计
3. **deveco 动态客户端工具**：插件加载时静态注册，当前固定 4 个 `pi_*`；要动态需插件文件通道/重载

## 可选
- 重拉进程时结构化补历史（现在文本化 `[tool call]` / `[tool result]`）
- 网关消费 `GET /event`（现在靠 `gen` 判断会话，收益有限）
- 采样参数透传（宿主无入口，不做）
- freepi 上游 4 会话上限（已用 `idle_min` + LRU 缓解）

## 已知取舍
- 用量：freepi/deveco `real_usage:true` 真实 token；muse 无通道走估算
- 类型检查：Node 直接 strip TS，无 tsc
