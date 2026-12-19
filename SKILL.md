# AgentLine Skill

把 Muse agent 接成 OpenAI 兼容端点（私人自用）。

## 组件
- gateway/server.py：OpenAI 网关 :8317，请求落盘文件队列
- gateway/wait_req.py：接线员阻塞等待+前缀缓存去重
- gateway/agent_answer.py：list/show/partial/answer 写回
- 常驻接线员：fresh 旁聊循环 wait→answer；钩子兜底已禁用

## 操作
- 启动网关后建 fresh 旁聊，下发循环指令（见 EXPLORATION.md 复现步骤）
- 日志 agentline.jsonl 查 req/pick/resp、cache_hit、wait_s
- 延迟基线：钩子冷启动 38~73s，常驻秒级；慢先查接线员是否在岗
