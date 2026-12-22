# AgentLine 设计：让 agent 经 OpenAI 协议接电话

私人项目，不分发。目标：客户端发标准 OpenAI chat 请求，agent 处理并按
OpenAI 协议回复。agent 用自己的正常通道工作，不碰任何凭证——区别于
CPA/CLIProxyAPI 式凭证代理。

## 为什么不能照抄 agent-cli-to-api

参考项目 leeguooooo/agent-cli-to-api 的行为：HTTP 收请求 → messages
压成文本 → spawn 本机 agent CLI 子进程（codex exec 等）→ 解析 stdout
→ 包装成 chat.completion。它一半是 spawn，一半是 OAuth 凭证直连。

目标 agent 平台不是本机进程：脚本无法直接调用/叫醒 agent（单向：大脑指挥
手脚）。所以 agent 侧不能 spawn，只能「挂起等待 + 被叫醒后作答」。

## 架构

```
客户端 ──POST /v1/chat/completions──▶ 网关 gateway-ts/src/server.ts (VM:8317)
                                        │ 写 queue/<id>.req.json，HTTP 挂起
钩子脚本轮询队列 ──发现未答请求──▶ wake 叫醒 agent
agent 读请求、处理 ──写 queue/<id>.resp.json──▶ 网关包装标准响应返回
```

- 网关：TypeScript 零运行时依赖，/v1/models + /v1/chat/completions，
  支持 stream(SSE) 与 tool_calls 字段，Bearer token 可选。
- 队列：文件队列，请求/回复各一个 JSON，天然持久、好调试。
- 钩子：agent 平台的 wake/hook 机制（若有）——Bash 轮询脚本（0 token）发现条件
  后 wake agent（此时才费 token）。轮询间隔最小 5 秒。
- 保活：网关进 supervisor 巡检；全部文件在持久 home，VM 更换后
  agent 醒来第一件事拉起 supervisor（见 AGENTS.md 约定）。

## 协议映射

- model 字段 = agent 名（AGENTLINE_MODEL 配置，默认 agentline-1），/v1/models 列出可用 agent。
- messages 原样进队列（不压文本），agent 自行理解角色与上下文。
- 回复 content → choices[0].message.content；tool_calls 透传，
  finish_reason 相应为 tool_calls / stop。
- stream=true 时网关把完整回复切成 SSE delta（真流式需 agent
  增量写回复文件，后续迭代）。

## 已知限制

- 延迟 = 钩子轮询间隔 + agent 唤醒/处理时间，秒级起步，非实时模型。
- agent 不醒则请求挂起至超时（默认 600s 返回 504）。
- 并发请求排队由 agent 逐个处理。
