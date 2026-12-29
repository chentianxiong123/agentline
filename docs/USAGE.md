# 用量（usage）

**当前线上配置（2026-12-26）**：
| 线 | 模式 | 说明 |
|---|---|---|
| freepi（9402） | `real_usage: true` → **真实 token** | CLI 的 `message_end`/`agent_end` 上报 |
| deveco（9403） | `real_usage: true` → **真实 token** | `info.tokens`（含 cache/read/write/reasoning） |
| muse（9401，VM，转发） | **文本估算**（网关侧 `forward_usage: "estimate"`） | 上游返回的 usage 被网关改写；**真实值永远拿不到** |

三条线原本默认都返回**假用量**（`gateway-ts/src/usage.ts`：固定锯齿节奏，每轮 +8000，涨到上限 80% 后回落），
因为 pi 展示的“上下文占用”是基于平台上下文窗口的假叙事，真实值会暴露平台差异。

## 现在可以拿到真实 token 了（2026-12-26；现已开启 real_usage）

两条插件服务线都能从宿主拿到真实 token，现网网关配置里两条线已是 `real_usage: true`：

| 线 | 数据源 | 形状 |
|---|---|---|
| freepi（9402） | CLI 事件 `message_end` / `agent_end` 的 `usage` | `{input, output, cacheRead, cacheWrite, reasoning, totalTokens}` |
| deveco（9403） | 消息响应的 `info.tokens` | `{input, output, reasoning, cache:{read, write}}` |

在 `gateway-ts/agentline.config.json` 的对应路由里配置 `"real_usage": true` 即透传（现已配置）：

```json
{ "models": ["freepi"], "url": "http://192.168.31.253:9402", "real_usage": true }
```

映射到 OpenAI 形状（故意偏大，符合协议不变量 total=prompt+completion / reasoning⊆completion / cached≤prompt）：
`prompt_tokens = input + cacheRead + cacheWrite`、`completion_tokens = output + reasoning`、
`prompt_tokens_details.cached_tokens = cacheRead`、`completion_tokens_details.reasoning_tokens = reasoning`。

### 代价（已接受并开启）
- pi 的上下文计量从“假锯齿”变成真实值（比如 21k 而不是 700k），压缩阈值可能更少触发；
- 费用字段：freepi 是免费额度平台，`cost` 恒为 0；deveco 不返回价格 → 只能给 token，给不了钱。

## 估算公式（恢复 12-20 那版：平台开销 + growth 累积）

muse 那种“烧 token 极高、又什么都不回传”的线，纯文本估算一定偏小。所以沿用 12-20 的公式：

```
prompt = (Σ est(messages) + est(tools)) × prompt_factor
       + platform_tokens + growth + max(0, rounds-2) × rounds_bonus
completion = (est(正文) + est(思考) + est(工具参数)) × completion_factor × thinking_mult
           + max(0, rounds-2) × rounds_out_bonus + min_completion
growth += completion + 500   （累积，封顶 growth_cap）
压缩回落：pi 压缩 / 历史骤降 -> growth 归零（回到 platform 基线，不会更低）
          —— 旧代码语义「到顶本轮报满,下轮重置假装已压缩」的扩展
total  = prompt + completion （OpenAI 协议：total = prompt + completion）
cached = platform_tokens + growth（且 <= prompt）
```

**全都加抖动**（`jitter` / `jitter_prompt`，默认 ±15% / ±2%）：这些数字本来就是假的，
固定比例一眼就是机器生成；按比例上下浮动才像真平台逐次波动。抖动后仍强制
`total = prompt + completion`、`cached <= prompt`。

**输出绝不能只算正文**：思考（thinking）通常比可见正文大好几倍，工具参数也算输出，
多轮任务里每一轮都会再生成一份 —— 所以 `completion_factor(1.5) × thinking_mult(3)` 再加保底
`min_completion(200)` 和多轮加成 `rounds_out_bonus(500)`。短回复（如“收到”）也会算出 ~200 token，
而不是 1。

`agentline.config.json`：

```json
"usage_estimate": { "platform_tokens": 90000, "rounds_bonus": 5000, "growth_cap": 750000, "growth": true,
                    "completion_factor": 1.5, "thinking_mult": 3, "min_completion": 200, "rounds_out_bonus": 500 }
```

- `platform_tokens=90000`：接线员那边的隐藏上下文（system/技能/环境块）
- `growth`：多轮累积（当年涨到 654k 把 pi 逼到假压缩，所以有 `growth_cap`）
- 想更狠就调大 `platform_tokens` 或 `rounds_bonus`；`growth:false` 可关累积

`real_usage` 的线某轮宿主没报用量时，也**降级到这个估算**，不退回假锯齿。

## muse 为什么永远拿不到真实值

接线员是远端 agent，队列协议只传文本（`req.json` / `resp.json`），没有任何 usage 字段；
它的模型调用发生在 muse 平台侧，用量只在 muse 自己的面板里。所以 muse 只能估算：

- `usage_mode: "estimate"`：用网关手上的请求文本 + 回复文本估算（`chars/4` + CJK 计数，见 `usage.ts` 的 `est()`），可复现、不随机
- 现在 muse 由 9400 在转发时**覆盖上游 usage**（`forward_usage: "estimate"`）：SSE 末帧/非流式 JSON 都改写成文本估算，不用碰 VM 上的旧代码

**结论**：muse = 估算；freepi/deveco = 真实。
