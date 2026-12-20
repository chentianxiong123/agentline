# 交流逻辑

## freepi 链路
pi 发 OpenAI 协议 -> new-api -> ryzen 8319 网关 -> 增量新 user 消息 -> 华为 8318 桥插件 sendUserMessage 注入 freepi 会话。
freepi 回复文本经网关拼 OpenAI 协议回 pi 显示，不是直达屏幕。

## 工具
不是 MCP。桥插件在 freepi 进程注册同名工具 read/bash/edit/write/codemode，他自己的工具/skills 已禁用。
工具 execute 时回调网关 /tool-call，网关拼 tool_calls 回 pi，pi 在用户电脑执行，结果以 tool 消息回网关，释放回调，他继续。
多工具一批：message_end 数 toolCall 个数报 /batch-count，网关凑齐整批返回。

## 已知不健壮点
工具回调等结果超时 300 秒整轮卡死（2026-12-20 实测 chars0）；并发消息撞 Agent is already processing。
