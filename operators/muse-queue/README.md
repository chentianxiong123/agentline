# muse-queue operator

常驻 agent 文件队列适配器:网关写 queue/<id>.req.json,接线员
wait-req.ts 按 session 过滤增量守队列,agent-answer.ts 作答/回调客户端工具。
实现位于 gateway-ts/src/transport.ts + wait-req.ts + agent-answer.ts。
