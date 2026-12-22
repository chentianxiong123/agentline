# AgentLine Skill

把常驻 agent 接成 OpenAI 兼容端点（私人自用）。

## 组件
- gateway-ts/src/server.ts：OpenAI 网关 :8317，请求落盘文件队列
- gateway-ts/src/wait-req.ts：接线员按 session 无限阻塞+增量去重
- gateway-ts/src/agent-answer.ts：answer/toolcalls 写回与客户端工具回调
- 常驻接线员：fresh 旁聊循环 wait→answer；钩子兜底已禁用

## 操作
- 启动网关后建 fresh 旁聊，下发循环指令（见 EXPLORATION.md 复现步骤）
- 日志 agentline.jsonl 查 req/pick/resp、cache_hit、wait_s
- 延迟基线：钩子冷启动 38~73s，常驻秒级；慢先查接线员是否在岗
