# DevEco bridge 部署

拓扑(2026-12-26 合并后): pi -> new-api -> **网关进程 9400**(剥增量+按 model 分发,DevecoOperator 带 agent=agentline) -> 华为机 deveco serve 127.0.0.1:9403(直连,桥 8319 已删)。

工具回调地址(2026-12-26):网关把 `[agentline-callback] http://<网关>/tool-call?s=<网关session>` 作为一个 part 塞进消息,
插件在 `experimental.chat.messages.transform` 里摘掉(模型看不到)并按 session 记住,工具 execute 时回调该地址。
→ 桥(8319)已删除。插件读不到入站 HTTP 头(`chat.headers` 只产出出站头),
   所以地址必须随消息走,不能靠头。

图片: 网关把 `data:` 图片转成 FilePart `{type:'file',mime,filename,url:'data:<mime>;base64,<b64>'}` 放进 parts,bridge 原样透传(不再落盘留路径)。
工具回调: 插件 plugin.mjs 从消息里的 [agentline-callback] 标记取网关地址(按 sessionID 记住)并直接回调,不再经桥(哪里请求回包哪里),无映射回退 AGENTLINE_CALLBACK_FALLBACK。

剥离 deveco 原始内容: 默认 build agent 会注入约 45k 字符 ArkTS 系统提示词,插件 system.transform 剥不掉(fork 在钩子后拼回)。必须用 deveco-agent-config.json 里的自定义 agentline agent 合并进 ~/.config/deveco/deveco.jsonc,网关发消息带 agent 字段(AGENTLINE_DEVECO_AGENT 可覆盖)。environment 块(cwd=/root)插件层剥不到,靠 agent prompt 忽略、以首轮 pi system state 为准。

配置(agentline.config.json 的 deveco 段): url=http://<华为机>:9403、callback=http://<网关>:9400/tool-call、token、agent。8329/8319 已下线。server.mjs/plugin.mjs 里的 __TOKEN__ 部署时替换为真实 token,不要提交真实 token。

华为机启动: deveco serve --port=9403 --hostname=127.0.0.1(带 DEVECO_DISABLE_DEFAULT_SKILLS=1 等),node ~/deveco-bridge.mjs,插件放 ~/.config/deveco/plugins/agentline.js。

内存瘦身: config 加 disabled_providers 禁掉除 deveco 外全部 provider(实测 331 个禁 330),/provider 从 9.1MB 降到约 1KB,serve RSS 456MB 降到 308MB;mcp.homegraph.enabled=false;skills 目录移走。

复现顺序: 合并 deveco-agent-config.json -> 用 start-deveco-serve.sh 起 serve -> 跑 prune.py -> 重启 serve -> 起桥 server.mjs -> 插件 plugin.mjs 放 ~/.config/deveco/plugins/agentline.js。RSS 地板约 296MB(Bun 底座),--smol 无收益。

## 认证(2026-12-27 起)
`deveco serve` 用 **HTTP Basic**,不是 Bearer:
- 服务端:`DEVECO_SERVER_USERNAME`(默认 `agentline`)/`DEVECO_SERVER_PASSWORD`(必设,否则启动时警告 unsecured)
- 客户端:网关配置 `deveco[].user` / `deveco[].token`(token=密码)
- 绑 `0.0.0.0` 才能从别的机器连;只绑 `127.0.0.1` 时远端连接会 `ECONNREFUSED`(对端回 RST,不是超时)

## 两个 2026-12-27 踩过的坑（工具 ETIMEDOUT 的真凶）
1. **插件只能有一个 default export**。模块里还有 `export const MARK` / `export function buildPlugin` 时，
   deveco 插件加载器会报 `failed to load plugin ... Plugin export is not a function`（日志在
   `~/.local/share/deveco/log/deveco.log`），整个插件不加载（工具、transform、permission 全没了）。
   测试需要的 `MARK` / `buildPlugin` 挂在 default 函数上（`AgentLinePlugin.MARK`）。
2. **`~/.config/deveco/tool/*.js` 里遗留的 `pi_bash.js`（12-22 的 8329 桥年代）会冒名顶替插件工具**。
   它 POST 到已下线的 `192.168.123.1:8329/tool-call` → 包被防火墙丢 → 66 秒后
   `ETIMEDOUT: Unable to connect. Is the computer able to access the url?`。
   该目录应为空（插件已接管所有 pi_* 工具）。排查时先看 `/experimental/tool/ids` 有没有重复 pi_bash。

## system prompt 来自 `~/agentline-system.txt`
插件 `experimental.chat.system.transform` 会把 deveco 自带的巨大 ArkTS 系统提示词整段替换成
`/root/agentline-system.txt`（华为机上）。**这个文件没有自动写入方**，内容应与
`operators/deveco-bridge/deveco-agent-config.json` 的 `agent.agentline.prompt` 保持一致
（2026-12-27 已按后者同步过；改 prompt 时记得同时更新华为机那份，否则生效的是旧文本）。
