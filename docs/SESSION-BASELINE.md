# 会话基准（Session Baseline）

> 状态：**目标基准**（取代旧的哈希链 / 前缀缓存 / compact-miss 修补话题）。  
> 当前代码里仍保留旧实现，迁移完成前旧行为还在；本文件是唯一设计口径，迁移后以本文为准。  
> 其余文档如与本文件冲突，以本文件为准。


## 0. 先分清三个“压缩”（不能混）

1. **pi 摘要请求拦截（网关请求层，永久保留）**：pi 发来 summarization 请求（system 含 `You are a context summarization assistant.` + user 含 `conversation to summarize`/`NEW conversation messages`/`earlier context...`，user content 可能是数组）→ 网关**不转发给任何线**，直接回空摘要（`content:""`、`finish_reason:"stop"`、usage 0，日志 `compaction-intercept`）。pi 自己本地收缩上下文，远端 agent 记忆不受影响。这跟哈希链/会话同步无关，**新方案里照旧保留**。
2. **pi 压缩后的正常请求（会话同步层，旧逻辑删除）**：pi 压缩完本地历史后，下一轮正常 user 请求会带着压缩标记/变短的历史来。旧 `SessionStore` 的 `compact` 分支、`COMPACT` 标记、growth 回落都在处理这个；**新基准不再做**：同 sid 继续复用下游会话，只发最新输入。
3. **远端 agent 自己的上下文压缩**：平台/宿主（deveco/freepi/muse/freebuff）内部行为，网关不管。

## 1. 产品契约：不是通用 OpenAI API

AgentLine 是 **有会话黏性的远端 agent 接线层**，不是无状态通用 chat API。

- **`x-session-id` 就是会话本体**：同一个 sid 对应同一条下游 agent 会话，远端记忆延续。
- 网关只负责“路由 + 把当轮新输入交给下游”，**不负责镜像 pi 的历史、不负责修复下游记忆**。
- 用户自己改历史、分支、回滚、pi 本地压缩后的历史变化、切线路，导致远端记忆与 pi 本地不一致——**这是用户自己的责任**；想干净重来就开新 pi 会话（新 sid）或明确重置。（注意：第 0 节的 pi 摘要请求拦截不在此列，仍由网关回空拦截。）
- 不为下游做过度保护：freepi 只有 4 个上游槽位且冷启动 20–30s，不能因为“历史变了/切模型”就自动新建下游把槽位和延迟炸掉。

## 2. 极简规则（三条）

| 情况 | 动作 |
|---|---|
| 映射存在（同 sid、同线、下游活着） | **复用下游会话**，只发最新这一轮输入（user 消息；工具结果走工具回环） |
| 新 sid / 该线第一次收到这个 sid / 下游真丢了（服务 gen 丢失、deveco 404） | **新建下游会话 + 用当前完整历史初始化一次**；之后只发最新输入 |
| pi 摘要请求（summarization） | **网关双特征识别→拦截回空**（`compaction-intercept`），不转发、不调下游 |
| pi 压缩后的正常请求 / 编辑 / 分支 / 回滚 / 切到别的线 | **网关不修补、不重建**：下游记忆继续；切回原线时下游还活着就复用，不重复冷启动 |

- 不再存每会话消息哈希链，不做前缀比对、不做 compact/miss 三态判定；**但摘要请求拦截（第 0 节）保留**。
- 新下游初始化时：完整历史只放**一次**（格式化为上下文），prompt 只放最新 user，**不要历史 + 所有 user 重复拼**。
- 下游服务真的丢失/重建时按“新下游”处理：建新会话 + 全量历史重放一次（这是不可避的失败代价）。

## 3. 各线落地

### freepi / freebuff / deveco（有状态本地线）
- 持久化/内存保留：`x-session-id → 下游会话` 映射
  - deveco：`deveco-ses.json`（+ 小的 system 已发送哈希 `deveco-ses.json.sent.json`，只跟踪 system/tools，不跟踪消息历史）
  - freepi/freebuff：服务侧 session 状态 / `gen`；映射丢了就按下游丢失重建
- 已有会话：只发最新 user 消息；工具结果通过 pending / tool 回环，不进普通 prompt
- 新会话 / 下游丢失：system + 完整历史文本初始化一次，然后只发最新 user
- system/tools 变化：仍可用小哈希判重后重发 setup（与消息历史无关，保留）

### muse 队列线（文件队列 + 接线员）
- 已有会话：只把最新新增消息交给 wait-req（含 tool 结果）；pi 压缩后的历史变化/编辑不触发重建或换接线员；摘要请求仍由 9400 拦截回空
- 新 sid：才打 `FRESH` 让接线员开新 agent 会话
- 需要一个极小的“已初始化 sid 集合”（或看 queue/<sid> 目录是否存在），**不存消息哈希链**
- 不再需要 `COMPACT` / 前缀 miss 判定（指压缩后的历史同步标记；摘要请求拦截仍在 9400 保留）；旧 `FRESH/COMPACT` 规则随迁移去掉

## 4. 持久化只剩什么
- `x-session-id → 下游会话` 映射（deveco-ses、RPC service 侧 session/gen、muse 已初始化标记）
- system/tools 小哈希（可选，仅用于 setup 判重）
- 下游自己的持久状态：deveco SQLite 会话、freepi CLI 会话、VM queue 文件/图片、freebuff 本地配置
- 配置、日志（`log_level`）、估算用 growth 计数
- **删除**：`seen.json*` 里的 `chain[]` / `lastLen` 哈希账本，以及围绕它的 compact/miss/FRESH 修补逻辑（摘要请求拦截 `compaction-intercept` 不删）

## 5. 旧设计为什么被推翻（复杂度记录）

旧方案（作废）为了“保护下游状态一致”，做了：

- 每会话存 600+ 条消息的 md5 `chain[]` + `lastLen`（30KB/21KB/会话）
- 每轮请求对完整历史（600+ 条、1.7MB）重算所有消息哈希
- 三态判定：前缀命中 hit / 压缩后历史同步 compact（压缩标记或长度骤降<50%）/ 未命中 miss（注意：这是压缩后的历史同步分支，**不是**摘要请求回空拦截）
- 压缩后历史同步 compact 时回退 `usage_estimate` growth；miss 时尝试拼历史修补下游（摘要请求拦截 `compaction-intercept` 是另一条独立逻辑，保留）
- 多份账本文件 `seen.json` / `.rpc` / `.deveco`；多 rpc 线还会共用 `.rpc` 互相覆盖
- `FRESH` / `COMPACT` 标记、wait-req 契约、账本探针残留清理、映射删除/内存旧表同步……

实际踩到的困难：
- 本地有状态线 miss 时把全部历史 user 消息拼成 prompt 发给旧会话——重复上下文、旧分支记忆还在；新 deveco 会话还可能 history + prompt 重复拼一遍
- pi 压缩其实碰不到远端 agent 记忆（摘要请求回空拦截负责让 pi 本地压缩不断线），旧 SessionStore 的 compact 历史同步判定却仍引发 growth 回落/标记等连锁逻辑
- 下游会话重启/账本丢失/映射不同步等边界层出不穷，为了“保下游”反而让网关更脆弱
- freepi 4 槽位 + 20–30s 冷启动下，“miss 就新建下游”代价不可接受；为了省哈希而重建会话完全本末倒置
- 账本文件只是历史哈希，不是会话身份；会话身份本来就是 `x-session-id`

## 6. 旧 vs 新

| 维度 | 旧（哈希链） | 新（纯 sid 绑定） |
|---|---|---|
| 身份 | x-session-id + 指纹兜底 | x-session-id |
| 每轮决策 | hit/compact/miss 三态 | 映射在→复用发最新；不在→新建+全量初始化 |
| 存储 | 每会话 20–30KB chain | 映射/初始化标记，几十字节 |
| CPU | 每轮 md5 全历史 | 无消息哈希 |
| 摘要请求拦截 | 双特征 → 回空 `compaction-intercept` | **保留不变** |
| 压缩后历史/编辑/分支 | hash compact/miss 特判、回落、修补 | 不处理，用户负责；要干净开新 session |
| 下游丢失 | gen/404 重建 | 同左（保留） |
| freepi 4 槽位 | miss/切模型可能新建踢槽位 | 只有新 sid/下游丢失才新建 |
| 代码/文档复杂度 | 高（大量边界/标记/账本文件） | 低（三条规则） |

## 7. 迁移清单（待代码执行）

1. 删除 `SessionStore` 的消息哈希链/前缀/compact/miss 逻辑；保留/改为极简 sid 映射或 initialized 集合；**保留网关摘要请求拦截 `compaction-intercept`**
2. RpcOperator / DevecoOperator：
   - 已有下游会话 → 只发最新 user（tool 结果走 pending 回环）
   - 新 sid / 下游丢失 → 建会话 + full history 初始化一次，prompt 只留最新 user
   - 删除“miss 把所有 user 消息拼 prompt”、避免 history+prompt 重复
   - 保留 system/tools 小哈希判重或按需发送
3. muse 队列线：FRESH 仅由新 sid 触发；去掉压缩后历史同步的 COMPACT/前缀判定（摘要请求仍在 9400 回空拦截）；wait-req/OPERATOR_PROMPT 同步
4. 删除 `seen.json*` 哈希账本文件及清理逻辑；相关测试（session/log/rpc/deveco/forward 等）改测新语义
5. 清理文档中旧的“前缀缓存/哈希链/compact/miss”描述，本文为唯一基准；压缩拦截文档保留
