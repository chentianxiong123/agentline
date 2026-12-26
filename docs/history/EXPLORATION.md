# AgentLine 探索记录（2026-12-19 实测）

私人项目，不分发。目标：agent 经 OpenAI 协议电话线接客，不碰凭证（区别于 CPA 类凭证代理）。

## 架构（最终版）

```
客户端/new-api ──OpenAI协议──▶ 网关 gateway-ts/src/server.ts (:8317, EasyTier可达)
                                 │ 请求落盘 queue/<id>.req.json
常驻接线员（旁聊 fresh 空上下文）─阻塞等 wait-req.ts─▶ 作答写 <id>.resp.json
                                 │ 网关轮询50ms，包装 chat.completion / SSE 返回
```

## 唤醒机制探索（关键结论）

平台唤醒只有三条：用户消息、定时任务、钩子轮询。无 webhook/事件/API 入口。
钩子是轮询不是事件（官方文档确认）。

| 方案 | 实测延迟 | 问题 |
|---|---|---|
| 钩子 wake 新 worker | 38~73s | 冷启动+多轮工具推理；重复 wake 烧额度 |
| 钩子+payload直达 | 73s | 省工具轮次救不回冷启动 |
| 常驻子agent(fork上下文) | 1.29s | 背主会话上下文 |
| 常驻旁聊(fresh空上下文) | 秒级 | 当前方案 |

常驻原理：接线员跑阻塞脚本 wait-req.ts，没请求时挂着 0 token，
请求落盘 0.3s 内返回，作答后继续等。冷启动只付一次。
钩子已禁用（曾作兜底：积压>30s才wake）。

## 标准化

- 模型名可配置（AGENTLINE_MODEL）
- 日志 JSONL 一行一事件 ~/workspace/agentline/agentline-<port>.jsonl(按网关端口分文件)：
  - {"event":"req","id","model","msgs","stream","bytes","ts"}
  - {"event":"pick","id","msgs","cache_new","cache_hit","seen","ts"}
  - {"event":"resp","id","wait_s","chars","ts"} / {"event":"timeout","id","ts"}
- 前缀缓存：messages 内容哈希去重 seen.json，接线员只读新增
- 真流式：partial 分段落盘，网关边读边推 SSE
- 队列文件 >1h 自动清理；usage 字符估算；reasoning_content/tool_calls 透传
- 图片 image_url 标记 [图片:URL] 递交

## 复现步骤

1. 网关：`node gateway-ts/src/server.ts`（env: AGENTLINE_PORT/TOKEN/TIMEOUT/QUEUE）
2. 接线员：建 fresh 旁聊，下发指令循环跑 `gateway/wait-req.ts` +
   `gateway-ts/src/agent-answer.ts answer <id> <回复>`
3. 客户端 base_url 指网关，model=<AGENTLINE_MODEL>
4. 验证：发请求看 agentline-<port>.jsonl 的 req→resp 与 wait_s(muse 线另有 wait-req 的 pick 事件在 agentline.jsonl)

## 已知限制

- 接线员存活/VM更换后重派未验证；无裸模型入口（都带记忆/系统提示）
- 单接线员串行；带宽实测 ~230KB/s（EasyTier单连接），与延迟无关
- 网关默认无 token，仅限私有网络暴露

## 2026-12-19 下午增补（实测后）

- 客户端工具回调: toolcall 单个 / toolcalls 并行多个(stdin JSON数组), 流式 delta 带 tool_calls
- 缓存三件套: seen.json 消息哈希前缀缓存(命中95%+), tools.seen.json 逐工具差异增量,
  operator_growth.json 上下文增长账; 均在 ~/workspace/agentline/ 持久化(home)
- 缓存守卫: msgs>4 且命中率<50% 返回 409 session_not_cached 拒接陌生会话防串话;
  压缩(compaction)特征=条数骤降+尾部命中, 放行逻辑待加(抓特征中)
- usage 估算(虚账,平台无per-request账单): prompt=基线90000+增长+客户端文本+max(0,轮次-2)*5000,
  cached_tokens=基线+增长; 接线员 AGENTLINE_ROUNDS 自报轮次, 网关增量计入不翻倍
- 真实推理量≈基线×轮次(18~45万/条), 平台KV缓存使真扣额度远小于此(一下午0%)
- 记忆交错是单接线员架构天花板: 多会话需隔离(一会话一接线员+亲和路由), 程序不能自动扩容
- 接线员提示词见 OPERATOR_PROMPT.md; VM工具token估算表同文件

## 推广方法

1. 目标用户: 有常驻 agent 账号+私有组网(EasyTier/Tailscale)的个人开发者
2. 交付物: 本仓库 gateway/ 三件套 + OPERATOR_PROMPT.md + 本文档
3. 上手路径: 起网关→建fresh旁聊发提示词→客户端base_url指向网关→new-api加渠道
4. 卖点: 不用梯子(EasyTier内网)、agent能力(工具回调)、真模型名、缓存防串话
5. 边界声明: 私人单会话、usage为估算、记忆交错、接线员需手动轮换/重派
