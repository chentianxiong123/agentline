# 交流逻辑

## freepi 链路
pi 发 OpenAI 协议 -> new-api -> ryzen 8319 网关 -> 增量新 user 消息 -> 华为 8330 rpc 服务 sendUserMessage 注入 freepi 会话。
freepi 回复文本经网关拼 OpenAI 协议回 pi 显示，不是直达屏幕。

## 工具
不是 MCP。桥插件在 freepi 进程注册同名工具 read/bash/edit/write/codemode，他自己的工具/skills 已禁用。
工具 execute 时回调网关 /tool-call，网关拼 tool_calls 回 pi，pi 在用户电脑执行，结果以 tool 消息回网关，释放回调，他继续。
多工具一批：网关把 batch 里的 tool_calls 一次下发，结果按 tool_call_id 回灌。

## 已知不健壮点
工具回调等结果超时 300 秒整轮卡死（2026-12-20 实测 chars0）；并发消息撞 Agent is already processing。

## 首字延迟(2026-12-22 实测)
- 网关流式首帧立即发空 role chunk;可见首字约等于整段回复完成时间(接线员一次性写完整回复,partial 分段未启用),增量小包下约 2.5-7 秒。
- 冷启动全量包曾达 23.8 秒。真首字优化需接线员边生成边写 partial(网关已支持 50ms 轮询推送),代价是多轮工具调用烧 token。
