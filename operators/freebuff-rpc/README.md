# freebuff-rpc（一条新的 AgentLine 线路；服务端口 9404）

Freebuff 官方 CLI/Apache-2.0 的 fork（`chentianxiong123/freebuff` 分支 `fork-server`）加了
headless RPC 模式：跳过 OpenTUI，直接驱动 `@codebuff/sdk`，支持 `/agentline-setup` 工具回环。

```
pi → new-api → meilan 9400 网关进程(RpcOperator) ──HTTP/SSE──▶ 华为机 :9404 服务 ──JSON行──▶ freebuff-fork --rpc
```

## 代码
- fork：`/mnt/shared/freebuff`（华为机二进制：`/root/freebuff-fork/freebuff`）
  - `freebuff --rpc` / `FREEBUFF_RPC=1`
  - `freebuff -p "prompt"` / `FREEBUFF_PRINT`
  - `/agentline-setup {callback,tools,system}`：替换根 agent system prompt + 只保留客户端工具；工具调用 POST 网关 `/tool-call?s=<sid>`
  - 不配置 setup 时可用 `FREEBUFF_SYSTEM_PROMPT` / `FREEBUFF_INSTRUCTIONS_PROMPT` / `FREEBUFF_DISABLE_TOOLS` 改根 agent
- 服务本体复用 `../freepi-rpc/service.mjs`（`AGENTLINE_RPC_CONFIG` 指向本目录 `service.config.json`）
- 配置：`service.config.json`（port 9404 / cli / cli_args / env / token）

## 华为机部署（待登录后启用）
1. 拷贝 fork 的 arm64 二进制 + `tree-sitter.wasm` 到 `/root/freebuff-fork/`
2. `cd /root && /root/freebuff-fork/freebuff login` 完成一次登录（token 落 `~/.config/manicode/credentials.json`，无 keychain 的 headless Linux 用文件）
3. 拷贝 `operators/freepi-rpc/service.mjs` 到 `/root/agentline-rpc-freebuff/` 或复用已有 `/root/agentline-rpc/service.mjs`，用 `AGENTLINE_RPC_CONFIG=/root/agentline-freebuff/service.config.json` 启动
4. 网关与 new-api 的模型名/路由等 smoke 通过后再在 `gateway-ts/agentline.config.json` 的 `rpc[]` 增加一条（需要先确定模型名）

## 原生内容精简（对齐 freepi/deveco）
- `--rpc`/`-p` 在 entry.ts 就分流，不加载 React/OpenTUI、主题、analytics、崩溃上报、log shipper、终端 watchdog
- `/agentline-setup` 模式：根 agent 只留客户端工具（清空 systemPrompt/instructionsPrompt/spawnableAgents/mcpServers/handleSteps），并跳过本机 `/root` 的项目扫描（projectFiles/knowledgeFiles/agentDirs/skills 全空），不会把华为机文件带进上下文
- 登录/会话之外：analytics 在 headless 下是 no-op；agent/skill registry 仅在非 setup 模式下懒加载
- 实测华为机：fork RPC 空转 RSS ~95MB，9404 服务空载 ~40MB，1 个会话子进程 ~100MB（优化前 111/40/129MB）

## 注意
- Freebuff 的免费档有 `FREE_MODE_AGENT_MODELS` 白名单（agent id ↔ model），自定义 root 必须覆盖同名 bundled root 或用 BYOK/付费；本服务走默认 root 不受影响
- 免费会话 admission 每次 prompt 复用当前 `cli:` instance，`idle_min` 到点回收进程/槽位；免费档有每日小时额度与地区/VPN 档位
- 不配置 setup 时 Freebuff SDK 内置工具在华为机本地执行；配置 setup 后只保留客户端工具（AgentLine 标准回环）
