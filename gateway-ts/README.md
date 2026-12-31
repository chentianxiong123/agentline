# gateway-ts

AgentLine 网关（TypeScript，零运行时依赖，只用 Node 内置 API）。同一份代码 **node 与 bun 都能直接跑**（无运行时分支/两套实现）：开发测试用 `node --test`，meilan 部署用 `bun src/server.ts`（更省内存）。
配置在 `agentline.config.json`，环境变量见 `src/config.ts`。
测试：`AGENTLINE_HOME=/tmp/alhome node --test --test-concurrency=1 test/*.test.ts`。
