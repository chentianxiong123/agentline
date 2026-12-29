# 待办

## 待做
0. **按 [SESSION-BASELINE.md](SESSION-BASELINE.md) 迁移会话模型**：删消息哈希链/前缀/compact-miss，改为纯 sid 绑定（映射在→只发最新输入；新 sid/下游丢失→新建+全量历史一次）；清理 seen.json* 与相关测试/文档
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
