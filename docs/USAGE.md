# 用量（usage）

三条线默认都返回**假用量**（`gateway-ts/src/usage.ts`：固定锯齿节奏，每轮 +8000，涨到上限 80% 后回落），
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

muse 线拿不到（接线员只回文本，没有 usage 通道）。
