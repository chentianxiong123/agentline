# 会话基准（Session Baseline）

> 状态：**已落地**（2026-12-29）——代码已按本文迁移，测试 290 全绿；部署重启见各机安排。  
> 本文是 AgentLine 会话同步的唯一口径；旧哈希链/compact-miss 方案作废。

## 0. 先分清三个“压缩”（不能混）

1. **pi 摘要请求拦截（网关请求层，永久保留）**
   - pi 发来 summarization 请求：system 是 `SUMMARIZATION_SYSTEM_PROMPT`（`You are a context summarization assistant.`），user 是 content 数组 `[{type:"text", text: ...}]`，内含 `<conversation>...` + 摘要提示词（首次/更新/turn-prefix/branch）。
   - pi 源码里 `completeSummarization` 设 `cacheRetention:"none"`，所以没有 `x-session-id` 会话亲和头（不是因为它不算普通消息）。
   - 网关按 **system+user 双特征** 识别（`content` 数组也识别），**不转发给任何线**，直接回空摘要：`content:""`、`finish_reason:"stop"`、usage 0，日志 `compaction-intercept`。
   - pi 本地瘦身、对话不断、摘要不污染；远端 agent 记忆不受影响。**和会话同步无关，永远保留。**

2. **pi 压缩后的正常请求（会话同步层）**
   - 压缩后 pi 本地历史带压缩摘要（`compactionSummary` 在 pi 内部转为 role=user，前缀 `The conversation history before this point was compacted into the following summary:`）。
   - 新基准：**不重建下游、不做 compact/miss 修补、不回落 growth**；同 sid 复用下游，只发最新真实输入。
   - 压缩摘要本身是合成 user 消息，发输入时要按前缀跳过（见 `latestPrompt`）。

3. **远端 agent 自己的上下文压缩**
   - deveco/freepi/muse/freebuff 平台/宿主内部行为，网关不管。

## 1. 产品契约：不是通用 OpenAI API

AgentLine 是**有会话黏性的远端 agent 接线层**，不是无状态通用 chat API。

- **`x-session-id` 是会话身份**：同一个 sid 绑定同一个下游会话，远端记忆延续。
- 网关只负责“路由 + 把当轮新输入交给下游”；**不镜像 pi 历史、不自动修复下游记忆**。
- 用户自己改历史、分支、回滚、切线路、pi 本地压缩后的历史变化，导致远端记忆与 pi 本地不一致——**用户自己的责任**；想干净重来就开新 pi 会话（新 sid）或明确重置。
- 不为下游做过度保护：freepi 只有 4 个上游槽位且冷启动 20–30s，不能因“历史变了/切模型”就自动新建下游把槽位和延迟炸掉。

## 2. 网关 checkpoint 哈希缓存（meilan 层）

每会话不存 chain[]，只存一个 checkpoint：

```ts
{ len: number, prefixHash: string }
// len = 上一轮 body(非 system) 消息条数
// prefixHash = 上一轮 body 的整体 md5(含 role/content/tool_calls/tool_call_id/name)
```

- 存内存 LRU（`AGENTLINE_SEEN_CAP` 默认 200），按线分文件持久化到 `AGENTLINE_DATA_DIR` 下的 `<line>.sessions.json`（muse/freepi/deveco；每会话约 100B；250ms 防抖写）。
- 线路名取自 `RpcRoute.ledger`（可选覆盖）或模型前缀（`freepi/particle` → `freepi`），避免多 operator 共用整表互相覆盖。
- 旧版 `{chain,lastLen}` 文件条目加载时只当作“已初始化热会话”：首次按 `changed` 续接（不 FRESH），下一轮覆盖为 `{len,prefixHash}`；摘要请求拦截不依赖它。

### 判定只有三种

| 状态 | 条件 | 本地有状态线（freepi/deveco/freebuff） | muse 队列线 |
|---|---|---|---|
| `new` | 无 checkpoint（新 sid/该线首次/缓存丢失） | 新建下游（若下游已有映射则复用）+ 完整历史初始化一次；prompt 最新真实 user | 全量 body + `agentline_fresh` 开新接线员会话 |
| `append` | 当前 body 前 `len` 条的 hash == `prefixHash` | 复用下游；取尾部第一条真实 user 作 prompt（hook 追加在真 user 后面的 custom 不会误取） | 只发尾部新增消息（含并行 tool 结果全部） |
| `changed` | 前缀 hash 不一致（编辑/分支/回滚/压缩/长度骤变） | **绝不重建下游**；只发最新真实 user（跳过合成摘要） | 只发最新非合成输入，不换接线员、不发 FRESH |

- 新下游/下游丢失（CLI 会话文件不存在、deveco 404）→ 走重建 + 完整历史重放一次（唯一例外；失败代价不可避）。
- 网关重启后 CLI 会话文件仍在（`~/.agentline-bridge.json` 有映射）→ 视为热会话，不重发 history。
- 并发/重试：工具回环 pending 仍按 `call_id` 精确匹配；same sid 由现有 busy/abort 机制串行；checkpoint 只是增量/去重判断，不用于“保护下游状态”。

### 消息选择规则（`latestPrompt` / 尾部 tool）

- 尾部连续 `role:"tool"` 消息全部取出（并行工具结果不能只取最后一条），由 freepi TUI 桥 / Deveco 的 pending 回环 resolve 或 muse 队列转给 wait-req。
- 合成 user 消息跳过（`isSyntheticUser`）：`The conversation history before this point was compacted...`、`The following is a summary of a branch...`。
- 正常 append：用尾部**第一条非合成 user**（避免 `before_agent_start` 等 hook 追加在真 user 后面的 custom 消息被当成用户输入）。
- changed/new：用整段 body 里**最后一条非合成 user**；没有则回退最后一条消息。
- system/tools：本地线每轮带 `system`/`tools`，服务/Deveco 按小 hash 判重后重发 setup（只跟踪 system/tools，不跟踪消息历史）；新下游初始化时必带。
- 图片：随最新 user 的 content 数组 inline（deveco FilePart），不能只取文本。

## 3. 各线落地

### freepi / freebuff / deveco
- 持久化/内存：`x-session-id → 下游会话` 映射
  - deveco：`deveco.bindings.json` + system 小哈希 `deveco.sent-sys.json`
  - freepi：网关 session → CLI 会话文件（`~/.agentline-bridge.json`）；checkpoint 文件按线路名独立（`<line>.sessions.json`）
- 已有下游 + append/changed：只发最新真实 user（tool 走回环）；不因历史变化重建
- 新下游/下游丢失：system + 完整历史初始化一次（**history 不包含当前最新 user，避免 history + prompt 重复**），prompt 最新 user
- system/tools 变化：服务侧 setup 判重重发

### muse 队列线
- 新 sid → 全量 + `FRESH`；append → 尾部全部新增消息；changed → 最新非合成输入，不发 FRESH、不换接线员
- 去掉 `COMPACT` 标记和前缀 miss 判定（摘要请求仍由 9400 拦截回空）
- `muse.tools.json` 只做工具清单差异打印

### 模型切换
- 映射/checkpoint 按线独立；切到新线：该线无 checkpoint → new → 新下游+全量历史一次；切回旧线：旧下游还活着就复用（checkpoint 仍匹配时可 append，否则 changed 最新 user），不主动杀，靠 idle/LRU 回收。
- 同线内不按请求切模型；切换线路后远端记忆与另一条线的回复不互通 = 用户责任。

## 4. 持久化只剩什么
- meilan：每会话 checkpoint `{len,prefixHash}`（100B 级，`<line>.sessions.json` 分文件）、`deveco.bindings.json`/`deveco.sent-sys.json`、配置/日志/muse.growth*.json 计数
- 下游：deveco SQLite 会话、freepi/freebuff 服务会话状态、VM queue/images、system 小哈希
- **已删除**：`chain[]`/`lastLen` 哈希链、`compact/miss` 三态修补、`COMPACT` 标记、`compact_reset_keep`/压缩 growth 回落、`wait-req` 前缀 miss 文案

## 5. 旧设计为什么被推翻（复杂度记录）

旧方案（作废）为了“保护下游状态一致”：
- 每会话存 600+ 条消息 md5 `chain[]` + `lastLen`（30KB/21KB）；每轮重算全历史哈希
- 三态 hit / compact（压缩标记或长度骤降<50%）/ miss；压缩回落 growth；miss 拼所有 user prompt 修补下游
- 多份账本文件与多 rpc 线共用 `.rpc` 冲突；`FRESH`/`COMPACT` 契约、探针残留清理、映射内存/文件同步……

踩坑：
- 本地有状态线 miss 把全部历史 user 拼给旧会话 → 重复上下文/旧分支残留；新 deveco 会话 history+prompt 重复
- pi 压缩碰不到远端记忆，旧 compact 历史同步判定却引发 growth 回落/标记连锁逻辑
- freepi 4 槽位+20–30s 冷启动下“miss/切模型就新建下游”不可接受
- 真正需要同步的只是“上一轮同步到哪”，不需要保存每条消息哈希

## 6. 旧 vs 新（checkpoint）

| 维度 | 旧（哈希链） | 新（checkpoint 哈希缓存） |
|---|---|---|
| 身份 | x-session-id + 指纹兜底 | x-session-id + 指纹兜底 |
| 每轮决策 | hit/compact/miss 三态 + 修补 | new/append/changed 三态（不重建下游） |
| 存储 | 每会话 20–30KB chain[] | 每会话 ~100B `{len,prefixHash}` |
| CPU | 每轮 md5 全历史 | 每轮 md5 前缀+全量（毫秒级；可接受） |
| 摘要请求拦截 | 双特征→空摘要 `compaction-intercept` | **保留不变** |
| 压缩/编辑/分支 | hash compact/miss 特判、回落、修补 | changed：只发最新真实输入，不重建，用户负责 |
| 下游丢失 | 会话文件丢失/404 重建 | 同左（保留，唯一全量历史初始化场景） |
| freepi 4 槽位 | miss/切模型可能新建踢槽位 | 只有 new sid/下游丢失才新建 |
| 并发/工具 | 尾部连续 tool 消息 + pending | 同左（保留） |

## 7. 实现状态（2026-12-29 已迁移）
- `gateway-ts/src/session.ts`：`SessionStore.checkpoint()` + `latestPrompt` / `isSyntheticUser` / `hashMsgs`；移除 chain[]/compact/miss/onCompact
- `operators.ts`（BridgeOperator）：checkpoint + 最新真实 user prompt；网关重启热会话不重发 history；线路名取 `ledger`（可选覆盖）或模型前缀，落盘 `<line>.sessions.json`
- `operators.ts`（Deveco）：checkpoint + 最新 user prompt；新会话 history 排除最新 user 防重复；system 小哈希保留
- `server.ts`：muse/upstream 走 checkpoint（new→全量+FRESH；append→tail；changed→最新输入）；`agentline_compact` 移除；不再重置 growth
- `wait-req.ts`：FRESH 仅 new；移除 COMPACT；`OPERATOR_PROMPT.md` 同步
- `usage.ts`：移除 `resetGrowth/compact_reset_keep` 路径（growth 仍按 cap 回落）
- 测试：session/upstream 等按新语义更新；删除 `compact-fallback`；290/290 通过
