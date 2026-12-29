# DevEco 插件服务（9403）

拓扑：pi -> new-api -> 网关进程(meilan:9400；剥增量/按 model 分发/DevecoOperator 带 agent=agentline) -> 华为机 `deveco serve` 9403（0.0.0.0 + Basic）。

## 工具回环
网关把 `[agentline-callback] http://<网关>/tool-call?s=<网关session>` 作为一个 part 放进消息；
插件 `plugin.mjs` 在 `experimental.chat.messages.transform` 摘掉它（模型看不到）并按 session 记住，
工具 execute 时直接回调该地址（读不到入站 HTTP 头，所以地址随消息走）。插件注册 4 个固定工具：
`pi_read/pi_bash/pi_edit/pi_write`，权限只放行这 4 个。

## 剥离 deveco 原生内容
- 默认 build agent 会注入约 45k 字符 ArkTS 系统提示词：用 `deveco-agent-config.json` 的 `agentline` agent
  合并进 `~/.config/deveco/deveco.jsonc`，网关发消息带 `agent=agentline`
- 插件 `experimental.chat.system.transform` 把系统提示词整段替换为 `/root/agentline-system.txt`
  （内容与 `deveco-agent-config.json` 的 `agent.agentline.prompt` 保持一致；无自动写入方，改 prompt 要同步两份）
- environment 块（cwd=/root）插件剥不掉，靠 prompt 忽略、以首轮 pi system state 为准
- 图片：网关转 `FilePart {type:'file',mime,filename,url:'data:...;base64,...'}` 放进 parts

## 配置（gateway `agentline.config.json` deveco 段）
`url=http://<华为机>:9403`、`callback=http://<网关>:9400/tool-call`、`user/token`（Basic 用户名/密码）、
`provider: deveco`、`model: DeepSeek-V4.1-Flash-1214`、`agent: agentline`、`real_usage: true`。
消息体必须显式带 `{"model":{"providerID":"deveco","modelID":"DeepSeek-V4.1-Flash-1214"}}`，否则 500。
`plugin.mjs` 的 `__TOKEN__` 部署时替换为真实 token（仓库用 `CHANGE_ME`，不要提交真值）。

## 华为机启动
`start-deveco-serve.sh`：`deveco serve --port=9403 --hostname=0.0.0.0`，必须设
`DEVECO_SERVER_USERNAME`（默认 agentline）/ `DEVECO_SERVER_PASSWORD`（网关 `deveco[].token` 同值）；
插件放 `~/.config/deveco/plugins/agentline.js`；`~/.config/deveco/tool/` 必须为空（否则遗留工具脚本会冒名顶替 pi_*）。
环境带 `DEVECO_TRUST=1 DEVECO_DISABLE_EXTERNAL_SKILLS=1 DEVECO_DISABLE_CLAUDE_CODE_SKILLS=1
DEVECO_DISABLE_MEMORY=1 DEVECO_DISABLE_MCP_GUIDE=1 DEVECO_DISABLE_ANALYTICS=1 DEVECO_CLI_CLT_PATH=/opt/harmony-clt`。

## 瘦身与技能上下文
- `prune.py`：`deveco.jsonc` 写 `disabled_providers`（331 个禁 330，/provider 9.1MB→~1KB，serve RSS 456→308MB）
  和 `mcp.homegraph.enabled=false`；**不动 skills 目录**
- 内置 skill 文件由 Harness 自动同步到 `~/.config/deveco/skills`（~48M），`DEVECO_DISABLE_DEFAULT_SKILLS` 对 harness 无效；
  但**不会进模型上下文**：agentline agent `tools.skill=false` + `permission.skill=deny`、外部扫描关闭、
  插件 system prompt 整段替换；磁盘保留即可，不用清
- RSS 地板约 296MB（Bun 底座），`--smol` 无收益

## 已知坑
1. **插件只能一个 default export**：还有具名导出会报 `Plugin export is not a function` 导致插件不加载；
   测试用的 MARK/buildPlugin 挂在 default 函数上。
2. **`~/.config/deveco/tool/` 留空**：遗留脚本会冒名顶替插件工具并 POST 到旧地址，导致 66s ETIMEDOUT。
3. 认证是 **HTTP Basic** 不是 Bearer；只绑 127.0.0.1 时远端会 ECONNREFUSED，必须 0.0.0.0。
