# freepi-bridge operator

把 free-pi TUI 程序化:插件跑在 free-pi 进程内(官方 ExtensionAPI),
开 HTTP 端口收 prompt,sendUserMessage 喂进会话,message_update 收集
流式文本,agent_end 返回。不抓屏、不借凭据、广告/consent 照走。

## 接口
- `GET /healthz` -> `{"ok":true}`
- `POST /prompt` `{"prompt":"..."}` -> `{"text":"..."}`(串行队列)

## 安装(华为机实测)
1. 插件放 `~/.pi/extensions/agentline-bridge.js`(只放一处,多处重复
   加载会端口冲突;扩展名用 .js,.mjs 不识别)
2. tmux 后台起 free-pi-cli,首次确认 Trust this folder
3. curl localhost:8318/healthz 验证

## 系统提示改造
before_agent_start 钩子可替换/追加 systemPrompt、setActiveTools
屏蔽工具、tool_call 拦截。示例已注入回复前缀【桥】验证生效。

## 性能
进程常驻 RSS 约 130MB,两轮对话 +6MB;插件额外几 MB,空闲零 CPU。


## 流式说明

放弃流式增量：pi ExtensionAPI 的 message_update 只在进程内有增量事件，没有官方渠道把增量推到进程外；桥要做流式只能网关轮询 /partial 端点，0.5 秒一次 HTTP 轮询有性能损耗且不是官方渠道，故放弃。当前整段返回，SSE 只发一个内容 chunk。

## 网关侧
meilan freepi网关 8328:AGENTLINE_PORT=8328 AGENTLINE_FREEPI_URL=http://192.168.31.253:8318,模型 agentline/deepseek-v4-flash,动态客户端工具透传。

## Runaway loop pause（必须关）

free-pi 内置防失控熔断（源码 github.com/dennisonbertram/free-pi-cli
`src/loop-guard.ts`）：连续 40 轮无真人输入、或 3 次自动压缩无真人
输入就暂停弹 Continue/Stop。经 AgentLine 发的消息不算真人输入，
长任务干满 40 轮会停在弹窗，pi 侧表现为一直等待模型（2026-12-24 实测）。

关法：启动环境变量 `FREEPI_NO_LOOP_GUARD=1` 全部关掉；
或 `FREEPI_MAX_AUTONOMOUS_TURNS` / `FREEPI_MAX_AUTONOMOUS_COMPACTIONS`
调阈值（<=0 或 off 关闭单项）。华为机启动脚本 `/tmp/start-freepi.sh`
已加 `export FREEPI_NO_LOOP_GUARD=1`。已弹出的会话选
Continue without pausing this session 可会话级放行。
