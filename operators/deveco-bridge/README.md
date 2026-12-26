# DevEco bridge 部署

拓扑: pi -> 本地网关 8327(剥增量+转发 pi system) -> deveco 网关 8329(DevecoOperator,带 agent=agentline 与 x-agentline-callback 头) -> 华为机 bridge 8319(server.mjs) -> deveco serve 127.0.0.1:4096。

工具回调地址(2026-12-26):网关把 `[agentline-callback] http://<网关>/tool-call?s=<网关session>` 作为一个 part 塞进消息,
插件在 `experimental.chat.messages.transform` 里摘掉(模型看不到)并按 session 记住,工具 execute 时回调该地址。
→ 桥(8319)不再是必需,只在插件没收到标记时作兜底(回滚用)。插件读不到入站 HTTP 头(`chat.headers` 只产出出站头),
   所以地址必须随消息走,不能靠头。

图片: 网关把 `data:` 图片转成 FilePart `{type:'file',mime,filename,url:'data:<mime>;base64,<b64>'}` 放进 parts,bridge 原样透传(不再落盘留路径)。
工具回调: 插件 plugin.mjs 只打本机 bridge 127.0.0.1:8319/tool-call 并带 sessionID,bridge 按 sessionID 把 tool-call 转回发请求的网关(哪里请求回包哪里),无映射回退 AGENTLINE_CALLBACK_FALLBACK。

剥离 deveco 原始内容: 默认 build agent 会注入约 45k 字符 ArkTS 系统提示词,插件 system.transform 剥不掉(fork 在钩子后拼回)。必须用 deveco-agent-config.json 里的自定义 agentline agent 合并进 ~/.config/deveco/deveco.jsonc,网关发消息带 agent 字段(AGENTLINE_DEVECO_AGENT 可覆盖)。environment 块(cwd=/root)插件层剥不到,靠 agent prompt 忽略、以首轮 pi system state 为准。

环境变量: 8329 网关 AGENTLINE_CALLBACK_URL=http://<本地网关局域网IP>:8329、AGENTLINE_DEVECO_URL=http://<华为机>:8319、AGENTLINE_DEVECO_MODEL=agentline/DeepSeek-V4.1-Flash-1017。server.mjs/plugin.mjs 里的 __TOKEN__ 部署时替换为真实 token,不要提交真实 token。

华为机启动: deveco serve --port=4096 --hostname=127.0.0.1(带 DEVECO_DISABLE_DEFAULT_SKILLS=1 等),node ~/deveco-bridge.mjs,插件放 ~/.config/deveco/plugins/agentline.js。

内存瘦身: config 加 disabled_providers 禁掉除 deveco 外全部 provider(实测 331 个禁 330),/provider 从 9.1MB 降到约 1KB,serve RSS 456MB 降到 308MB;mcp.homegraph.enabled=false;skills 目录移走。

复现顺序: 合并 deveco-agent-config.json -> 用 start-deveco-serve.sh 起 serve -> 跑 prune.py -> 重启 serve -> 起桥 server.mjs -> 插件 plugin.mjs 放 ~/.config/deveco/plugins/agentline.js。RSS 地板约 296MB(Bun 底座),--smol 无收益。
