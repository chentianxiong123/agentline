# muse-queue operator

常驻 agent 文件队列适配器:网关写 queue/<id>.req.json,接线员
wait_req.py 增量去重守队列,agent_answer.py 作答/回调客户端工具。
实现位于 gateway/transport.py + gateway/wait_req.py + gateway/agent_answer.py。
