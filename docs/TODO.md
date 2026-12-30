# 待办

> 会话同步已按 [SESSION-BASELINE.md](SESSION-BASELINE.md) 迁移为 checkpoint 哈希缓存（2026-12-29）。

## 待做
1. **freebuff 线（9404）**：服务+arm64 fork 已部署，但网关侧 RpcOperator 已随 freepi RPC 退役删除；待华为机 `/root/freebuff-fork/freebuff login` 后定接入方式（TUI 桥 or 新 operator）再上
2. **deveco 动态客户端工具**：插件加载时静态注册，当前固定 4 个 `pi_*`；要动态需插件文件通道/重载

## 可选
- 重拉进程时结构化补历史（现在文本化 `[tool call]` / `[tool result]`）

- 采样参数透传（宿主无入口，不做）
- freepi TUI 桥单进程单 CLI 会话，切会话要重建 ExtensionRunner（不同网关 session 靠切会话文件隔离）

## 已知取舍
- 用量：freepi/deveco `real_usage:true` 真实 token；muse 无通道走估算
- 类型检查：Node 直接 strip TS，无 tsc
