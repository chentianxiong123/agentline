# AgentLine

私人项目，不分发。下游客户端限定 pi（pi coding-agent），非 pi 客户端不在支持范围。
支持平台（线路）：**muse、freepi、deveco、freebuff**。让 agent 经标准 OpenAI chat 协议“接电话”：客户端发
`POST /v1/chat/completions`，常驻接线员 agent 处理后按 OpenAI 协议回复。
agent 用自己的正常通道工作，不碰任何上游凭证，区别于 CPA/CLIProxyAPI
式凭证代理。

原 MyBilibili 管理后台（2026-03 建库）已封存至 `legacy/mybilibili-admin-web`
分支，本仓库自 2026-12 起改造为 AgentLine。

## 架构

```
pi ──OpenAI 协议──▶ new-api(渠道24) ──▶ 网关进程(meilan:9400:增量剥离/会话黏性/按 model 路由)
  ├─ muse 线 ──▶ 插件服务进程(VM:9401,文件队列+接线员 wait-req/agent-answer)
  ├─ freepi 线 ──▶ 插件服务进程(华为:9402,管 free-pi-cli 池,FREEPI_RPC=1;插件在 CLI 内代理客户端工具)
  ├─ deveco 线 ──▶ 插件服务进程(华为:9403 deveco serve,0.0.0.0+Basic;插件自带回调路由)
  └─ freebuff 线 ──▶ 插件服务进程(华为:9404,复用 freepi service + Freebuff fork --rpc)
各平台独立文档:operators/muse-queue|freepi-rpc|deveco-bridge|freebuff-rpc/README.md;术语 docs/TERMS.md;端口 docs/PORTS.md;插件服务 API docs/RPC-SERVICE-API.md;总部署 docs/SKILL-DEPLOY.md;字段透传矩阵 docs/PASSTHROUGH.md;待办 docs/TODO.md;测试 docs/TESTING.md;muse 长会话降智 docs/MUSE-LONG-SESSION.md
```

- 网关：TypeScript 零运行时依赖(Node>=22 type stripping)，`/v1/models`、`/v1/chat/completions`、`/healthz`，
  支持 SSE 流式、tool_calls、整段一次性流式推送(partial 未启用)，可选 Bearer token。
- 队列：文件队列，请求/回复各一个 JSON，天然持久、好调试。
- 接线员：单个常驻 agent 会话串行作答；动客户端机器时回调 pi 的
  read/bash/edit/write/codemode 工具，独立调用可并行（toolcalls）。
- 保活：网关进 supervisor 巡检，文件全在持久 home，VM 更换后恢复。

## 关键机制

- **增量递交**：网关进程按 x-session-id 记消息哈希链（前缀缓存）：
  缓存链是新链前缀→只发尾部增量；历史出现压缩标记或骤降(<一半)→保留会话只发最后一条；
  其余→新会话发全量。wait-req 直接打印网关递来的内容，不再二次去重，
  按网关带的 `agentline_fresh` / `agentline_compact` 标记走 FRESH/COMPACT；
  TOOLS 清单哈希缓存，未变化只报一行。
- **识图**：网关把 data: 图片解码落盘 `~/workspace/agentline/images/`
  （内容 md5 命名去重），消息里换成路径标记，接线员 read 文件看图。
  注意 pi 压缩后 image_url 部件无 type 字段，提取只认 data:image 前缀。
- **会话隔离**：x-session-id 绑会话(只适配 pi OpenRouter 格式)；wait-req 按 session 过滤；
  识别 pi 压缩摘要标记（The conversation history before this point was compacted…）则走压缩分支。
  压缩摘要请求本身 msgs=2、tools 清空。
- **用量**：freepi / deveco 线 `real_usage: true` → 透传宿主真实 token（freepi `message_end/agent_end` usage；deveco `info.tokens`）；
  muse 线没有 usage 通道 → 网关文本估算（platform + growth 累积 + rounds 加成 + 抖动 + 压缩回落）。
  所有映射满足 OpenAI 协议：`total=prompt+completion`、reasoning∈completion、cached≤prompt。见 docs/USAGE.md。
- **压缩拦截**：pi 压缩请求双特征识别（summarization system + 摘要提示词，覆盖首次/更新/turn-prefix，user content 数组也识别），
  网关拦截回空摘要，pi 本地瘦身、对话不断、摘要不污染；压缩后会话账本保留会话、只转发最新一条。
  真压缩永远不管，远端自压缩是平台自己的事。
- **包体积敏感**：pi 每轮全量重发历史，历史图片 base64 是头号税
  （实测 7 图 628KB）；压缩只摘要旧文本、保留近期图片。保持图片
  能力关闭或新开会话可显著降首字延迟。

## 运行

```bash
node gateway-ts/src/server.ts     # 监听 0.0.0.0:9400
node gateway-ts/src/wait-req.ts   # 接线员侧守队列
node gateway-ts/src/agent-answer.ts answer <id> <回复>
node gateway-ts/src/agent-answer.ts toolcall <id> <工具名> '<json参数>'
echo '[{...},{...}]' | node gateway-ts/src/agent-answer.ts toolcalls <id>
```

环境变量：`AGENTLINE_TOKEN`、`AGENTLINE_PORT`、`AGENTLINE_QUEUE`、
`AGENTLINE_TIMEOUT`、`AGENTLINE_PLATFORM_TOKENS`。

## 已知限制

- 单接线员无兜底，挂了需主 agent 重新派；上下文随会话增长，
  适时换新接线员或客户端压缩。
- 延迟 = 传输 + 推理 + 工具轮次，秒级起步，非实时模型。
- freepi/deveco 透传真实 token；muse 无通道只能估算（不是真实用量）。
- 网关重启/VM换机窗口在飞流会断（Stream ended without finish_reason），优雅退出只救 SIGTERM。

设计见 DESIGN.md；历史文档在 docs/history/；接线员守则见 SKILL.md。
