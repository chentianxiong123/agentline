# gateway-ts

AgentLine 网关（TypeScript，零运行时依赖，只用 Node 内置；Node >=22，直接 `node src/server.ts` 运行）。
配置在 `agentline.config.json`，环境变量见 `src/config.ts`。
测试：`AGENTLINE_HOME=/tmp/alhome node --test --test-concurrency=1 test/*.test.ts`。
