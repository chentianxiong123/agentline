# gateway-ts

AgentLine 网关（TypeScript，零运行时依赖，只用 Node 内置 API）。同一份代码 **node 与 bun 都能直接跑**（无运行时分支/两套实现）：开发测试用 `node --test`，meilan 部署用 `bun src/server.ts`（更省内存）。
配置在 `agentline.config.json`，环境变量见 `src/config.ts`。
测试：`AGENTLINE_HOME=/tmp/alhome node --test --test-concurrency=1 test/*.test.ts`。

部署启动（两种运行时都在代码里，同一份实现）：
- `./start-gw.sh` → bun（默认，省内存）
- `./start-gw.sh node` → node（>=22）
- `npm start` = bun；`npm run start:node` = node；`npm test` = node --test
- `start-gw.sh` 里用 `exec -a agentline-gateway`，`ps`/`pgrep -af agentline-gateway`/`htop` 显示的进程名是 `agentline-gateway`（内核 `comm` 仍是 `bun`，`top` 默认列看不到，`top -c` 可见）
