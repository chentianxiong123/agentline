# 交流逻辑

## freepi / freebuff 链路
pi 发 OpenAI 协议 -> new-api -> meilan 9400 网关 -> 增量新消息 -> 华为 8318 freepi TUI 桥 / 9403 deveco -> 注入对应会话。
回复经网关拼 OpenAI 协议回 pi。

## 工具回环
插件把客户端工具注册为代理工具，原生工具/skills/上下文文件禁用；工具 execute 时 POST 网关 `/tool-call?s=`，
网关把 tool_calls 下发给 pi，pi 在用户机器执行，结果以 tool 消息回网关，释放回调后模型同轮继续。
多工具按 `tool_call_id` 批处理回灌。

## deveco
插件注册固定 `pi_read/pi_bash/pi_edit/pi_write`；回调地址随消息 `[agentline-callback]` 标记按 session 记住。

## 已知不健壮点
- 工具回调等结果超时 300s 会卡整轮
- 并发消息撞会话忙（429），按 session 串行
- 流式增量 `message_update` 不保证有，最终以 `agent_end` 为准
