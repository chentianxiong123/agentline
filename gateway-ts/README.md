# gateway-ts

AgentLine 网关（TypeScript，零运行时依赖，只用 Node 内置 API）。同一份代码 **node 与 bun 都能直接跑**（无运行时分支/两套实现）：开发测试用 `node --test`，meilan 部署用 `bun src/server.ts`（更省内存）。
配置在 `agentline.config.json`，环境变量见 `src/config.ts`。
测试：`AGENTLINE_HOME=/tmp/alhome node --test --test-concurrency=1 test/*.test.ts`。

部署启动（两种运行时都在代码里，同一份实现，脚本不带任何站点常量）：
- `./start-gw.sh` → 自动选（有 bun 用 bun，否则 node）
- `./start-gw.sh bun` / `./start-gw.sh node` → 显式指定（node 需要 >=22.18，可直接跑 .ts）
- 站点参数放同目录 `env.sh`（可选，`export AGENTLINE_TOKEN/AGENTLINE_PORT/AGENTLINE_DATA_DIR/AGENTLINE_ROUTES`）
- `npm start` = bun；`npm run start:node` = node；`npm test` = node --test
- 进程名：有 bash 时 `exec -a agentline-gateway`（`sh -> bash -c exec` 只是启动瞬间替换，最终仍是同一个进程，无额外常驻进程/性能开销）；内核 `comm` 仍是 `bun`（15 字符限制），`ps`/`pgrep -af`/`htop`/`top -c` 可见 `agentline-gateway`
