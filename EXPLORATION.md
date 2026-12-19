# AgentLine 探索记录（2026-12-19 实测）

私人项目，不分发。目标：agent 经 OpenAI 协议电话线接客，不碰凭证（区别于 CPA 类凭证代理）。

## 架构（最终版）

```
客户端/new-api ──OpenAI协议──▶ 网关 gateway/server.py (:8317, EasyTier可达)
                                 │ 请求落盘 queue/<id>.req.json
常驻接线员（旁聊 fresh 空上下文）─阻塞等 wait_req.py─▶ 作答写 <id>.resp.json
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

常驻原理：接线员跑阻塞脚本 wait_req.py，没请求时挂着 0 token，
请求落盘 0.3s 内返回，作答后继续等。冷启动只付一次。
钩子已禁用（曾作兜底：积压>30s才wake）。

## 标准化

- 模型名用真名 muse-spark-1.3
- 日志 JSONL 一行一事件 ~/workspace/agentline/agentline.jsonl：
  - {"event":"req","id","model","msgs","stream","bytes","ts"}
  - {"event":"pick","id","msgs","cache_new","cache_hit","seen","ts"}
  - {"event":"resp","id","wait_s","chars","ts"} / {"event":"timeout","id","ts"}
- 前缀缓存：messages 内容哈希去重 seen.json，接线员只读新增
- 真流式：partial 分段落盘，网关边读边推 SSE
- 队列文件 >1h 自动清理；usage 字符估算；reasoning_content/tool_calls 透传
- 图片 image_url 标记 [图片:URL] 递交

## 复现步骤

1. 网关：`python3 gateway/server.py`（env: AGENTLINE_PORT/TOKEN/TIMEOUT/QUEUE）
2. 接线员：建 fresh 旁聊，下发指令循环跑 `gateway/wait_req.py` +
   `gateway/agent_answer.py answer <id> <回复>`（长回复先 partial）
3. 客户端 base_url 指网关，model=muse-spark-1.3
4. 验证：发请求看 agentline.jsonl 的 req→pick→resp 与 wait_s

## 已知限制

- 接线员存活/VM更换后重派未验证；无裸模型入口（都带记忆/系统提示）
- 单接线员串行；带宽实测 ~230KB/s（EasyTier单连接），与延迟无关
- 网关默认无 token，仅限私有网络暴露
