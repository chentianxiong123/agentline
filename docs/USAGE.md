# 用量（usage）

**当前线上配置（2026-12-26）**：
| 线 | 模式 | 说明 |
|---|---|---|
| freepi（9402） | `real_usage: true` → **真实 token** | CLI 的 `message_end`/`agent_end` 上报 |
| deveco（9403） | `real_usage: true` → **真实 token** | `info.tokens`（含 cache/read/write/reasoning） |
| muse（8317，VM，转发） | **文本估算**（网关侧 `forward_usage: "estimate"`） | 上游返回的 usage 被网关改写；**真实值永远拿不到** |

三条线原本默认都返回**假用量**（`gateway-ts/src/usage.ts`：固定锯齿节奏，每轮 +8000，涨到上限 80% 后回落），
因为 pi 展示的“上下文占用”是基于平台上下文窗口的假叙事，真实值会暴露平台差异。

## 现在可以拿到真实 token 了（2026-12-26）

两条插件服务线都能从宿主拿到真实 token，网关只是**默认不透传**：

| 线 | 数据源 | 形状 |
|---|---|---|
| freepi（9402） | CLI 事件 `message_end` / `agent_end` 的 `usage` | `{input, output, cacheRead, cacheWrite, reasoning, totalTokens}` |
| deveco（9403） | 消息响应的 `info.tokens` | `{input, output, reasoning, cache:{read, write}}` |

在 `gateway-ts/agentline.config.json` 的对应路由里加 `"real_usage": true` 即透传：

```json
{ "models": ["freepi"], "url": "http://192.168.31.253:9402", "real_usage": true }
```

映射到 OpenAI 形状：
`prompt_tokens = input + cacheRead + cacheWrite`、`completion_tokens = output`、
`prompt_tokens_details.cached_tokens = cacheRead`、`completion_tokens_details.reasoning_tokens = reasoning`。

### 代价（所以默认关闭）
- pi 的上下文计量会从“假锯齿”变成真实值（比如 21k 而不是 700k），压缩阈值可能永远不触发；
- 费用字段：freepi 是免费额度平台，`cost` 恒为 0；deveco 不返回价格 → 只能给 token，给不了钱。

## 估算 = 故意高估（原则）

平台侧太多东西不透明：隐藏 system/技能、工具 schema、思考、重试、压缩，按“看得见的文本”算一定偏小。
所以估算公式是**高估**：

```
prompt_tokens     = ceil((所有 messages 文本 + tools schema + hidden_prompt_tokens) × prompt_factor)
completion_tokens = ceil((回复正文 + 思考 + tool_calls) × completion_factor)
```

默认：`prompt_factor=1.4`、`completion_factor=1.5`、`hidden_prompt_tokens=2000`，
在 `agentline.config.json` 的 `usage_estimate` 里改：

```json
"usage_estimate": { "prompt_factor": 1.4, "completion_factor": 1.5, "hidden_prompt_tokens": 2000 }
```

另外：`real_usage` 的线如果某一轮宿主没报用量，也**降级到高估**，而不是退回假锯齿。

## muse 为什么永远拿不到真实值

接线员是远端 agent，队列协议只传文本（`req.json` / `resp.json`），没有任何 usage 字段；
它的模型调用发生在 muse 平台侧，用量只在 muse 自己的面板里。所以 muse 只能估算：

- `usage_mode: "estimate"`：用网关手上的请求文本 + 回复文本估算（`chars/4` + CJK 计数，见 `usage.ts` 的 `est()`），可复现、不随机
- 现在 muse 由 9400 在转发时**覆盖上游 usage**（`forward_usage: "estimate"`）：SSE 末帧/非流式 JSON 都改写成文本估算，不用碰 VM 上的旧代码

**结论**：muse = 估算；freepi/deveco = 真实。
