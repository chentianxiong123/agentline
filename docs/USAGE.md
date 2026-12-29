# 用量（usage）

| 线 | 模式 | 说明 |
|---|---|---|
| freepi（9402） | `real_usage: true` → **真实 token** | CLI 的 `message_end`/`agent_end` 上报 |
| deveco（9403） | `real_usage: true` → **真实 token** | `info.tokens`（含 cache/read/write/reasoning） |
| muse（9401，VM，转发） | **文本估算**（网关侧 `forward_usage: "estimate"`） | 上游返回的 usage 被网关改写；真实值拿不到 |

## 真实用量映射（freepi/deveco）

| 线 | 数据源 | 形状 |
|---|---|---|
| freepi | CLI 事件 `message_end` / `agent_end` 的 `usage` | `{input, output, cacheRead, cacheWrite, reasoning, totalTokens}` |
| deveco | 消息响应的 `info.tokens` | `{input, output, reasoning, cache:{read, write}}` |

`gateway-ts/agentline.config.json` 对应路由配置 `"real_usage": true` 即透传：

```json
{ "models": ["agentline/deepseek-v4.1-flash-1214"], "url": "http://192.168.31.253:9402", "real_usage": true }
```

映射到 OpenAI 形状（故意偏大，协议不变量 `total=prompt+completion` / reasoning⊆completion / cached≤prompt）：
`prompt_tokens = input + cacheRead + cacheWrite`、`completion_tokens = output + reasoning`、
`prompt_tokens_details.cached_tokens = cacheRead`、`completion_tokens_details.reasoning_tokens = reasoning`。
费用：freepi 免费额度平台 cost 恒 0；deveco 不返回价格，只给 token。

## 估算公式（muse）

```
prompt = (Σ est(messages) + est(tools)) × prompt_factor
       + platform_tokens + growth + max(0, rounds-2) × rounds_bonus
completion = (est(正文) + est(思考) + est(工具参数)) × completion_factor × thinking_mult
           + max(0, rounds-2) × rounds_out_bonus + min_completion
growth += completion + 500   （累积，封顶 growth_cap）
压缩回落：pi 压缩 / 历史骤降 -> growth 归零（回到 platform 基线）
total  = prompt + completion
cached = min(platform_tokens + growth, prompt)
```

- 全加抖动（`jitter`/`jitter_prompt`，默认 ±15% / ±2%），抖动后仍强制协议不变量
- 输出包含思考/工具参数；`completion_factor(1.5) × thinking_mult(3)` + `min_completion(200)` + `rounds_out_bonus(500)`

`agentline.config.json`：
```json
"usage_estimate": { "platform_tokens": 90000, "rounds_bonus": 5000, "growth_cap": 750000, "growth": true,
                    "completion_factor": 1.5, "thinking_mult": 3, "min_completion": 200, "rounds_out_bonus": 500 }
```

- `platform_tokens`：接线员的隐藏上下文（system/技能/环境块）；想更狠调大 `platform_tokens`/`rounds_bonus`；`growth:false` 关累积
- `real_usage` 的线某轮宿主没报用量时降级到估算

## muse 为什么拿不到真实值

接线员是远端 agent，队列协议只传文本（`req.json`/`resp.json`），没有 usage 字段；模型调用发生在 muse 平台侧。
网关在转发时用 `forward_usage: "estimate"` 覆盖上游 usage（SSE 末帧/非流式 JSON），模型估算用 `usage.ts` 的 `est()`（CJK 计数 + chars/4）。

**结论**：muse = 估算；freepi/deveco = 真实。
