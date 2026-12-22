# 双网关结构

本地网关（meilan 剥增量网关 / ryzen 8319）：收 pi 全量历史，seen 哈希剥增量，只发小包。
远端网关（VM 8317 / huawei 8318）：按会话 id 分槽，muse 走队列+接线员，freepi 走桥。
工具回调带会话 id，结果不回错槽。

## 会话绑定：只认 x-session-id（2026-12-22 起）

会话 id 的唯一权威来源是请求头 `x-session-id`，替代旧的「前 3 条消息 md5 指纹绑会话」。

**明确的问题（只适配 pi 的 OpenRouter 格式）：**

- pi 只有 `compat: {sendSessionAffinityHeaders: true, sessionAffinityFormat: "openrouter"}`
  才发 `x-session-id`。
- `sessionAffinityFormat: "openai"` 发的是 `session_id` + `x-client-request-id` +
  `x-session-affinity`，本网关**不认**，不会拿它们绑会话。
- 不设（auto）时 pi 对自建 baseURL 判定「不需要亲和头」，**什么都不发**。
- DSH 同理：provider 名必须叫 `openrouter` 才触发 pi-ai 的亲和默认值。
- 其它 OpenAI 兼容客户端默认不发会话头，接入本网关前必须自己加 `x-session-id`，
  否则只能走指纹回退（见下），多会话隔离不保证。

参考：桌面《newapi渠道黏性-最终方案-20261222.md》——newapi 侧同样统一只认
`x-session-id` 做 channel affinity，会话→渠道→key 三级固定吃 prompt cache；
AgentLine 与之对齐，同一个头贯穿 pi → newapi → 本地网关 → 远端网关。

## 行为

- 带 `x-session-id`：直接用它绑会话。本地网关 seen 按该 id 分片剥增量，
  转发远端时透传同名头；远端队列文件 `sessionId` 就是它，接线员按
  `wait-req --session=<id>` 独家 claim；freepi 桥 `sessionId` 也是它。
- id 格式：`[A-Za-z0-9._-]{1,128}`。带了但非法直接抛错（500），不静默吞、
  不降级，错误大胆暴露。
- 没带头：指纹回退（前 3 条消息哈希）+ 日志 `session-id-missing` 告警。
  这是兼容旧客户端的兜底，不是正式路径；压缩后指纹变化、首条消息相同等
  情况下可能串话或误分会话，正式使用必须发头。
- 压缩：pi 压缩后 `x-session-id` 不变，会话绑定天然延续，不再靠
  「命中率过半迁移原 id」猜。压缩时机仍由 pi 决定，网关只被动接收。
- seen 仍是消息哈希去重（增量剥离），与会话绑定是两件事：绑定靠头，
  剥离靠哈希，不要混。

## 待验证

- newapi 已透传 `x-session-id`(2026-12-22 实测 source=x-session-id);复查方法:网关日志
  `local-inc` 的 `source` 字段可查，`x-session-id`=透传成功，
  `fingerprint`=被 newapi 剥掉，需在 newapi 侧开透传或改直连本地网关。
