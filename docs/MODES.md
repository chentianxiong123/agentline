# 两种守线模式

AgentLine muse 线有两种运行模式，部署前先选一种，不要混。

## 模式 A：纯旁聊单哨兵接线员一体（当前）

一个旁聊同时是哨兵和接线员，只守一个 session。

- 职责：守队列答题 + VM 自恢复（supervisor 巡检、换机 recover）+ 静默纪律。
- 守线：单条阻塞。后台挂 `wait-req.ts --session=<id>`，等到一条打印退出，退出唤醒接线员。
- 答题与重挂链式命令（消灭空档，靠程序不靠自觉）：
  `node agent-answer.ts answer <id> '<回复>'; node wait-req.ts --session=<id>`
  background 启动。工具回调同理：toolcalls 后链 wait-req。
- 禁止 shell while 循环守线：循环不退出，运行时不唤醒，请求闷在循环里。
- VM 换机：进程全死，运行时恢复通知唤醒；醒来查 supervisor（锚定 pgrep），不在跑 recover.sh；先答最新未答请求（链 wait-req），没有就直接挂 wait-req。静默，不写恢复汇报。
- 重复/重试：只答最新一条活请求，旧的放弃；同一 id 只 answer 一次。
- 适用：单 session、单人使用。队列只留该 session。

## 模式 B：单哨兵（母接线员）产子接线员（旧模式）

一个母接线员旁聊只负责守活、拉起服务、按 sessionId 产新旁聊，不答队列题。

- 职责：VM 自恢复 + 检测新 session + 产子接线员旁聊。
- 检测：mother-watch 程序无限循环查 queue 新 session，纯脚本零 token，只有新 sessionId 才唤醒母接线员产人；已知名单内不重复产。
- 子接线员：每个 session 一个旁聊，命名接线员N号；上岗指令带静默纪律，不塞 web 汇报要求；守线方式同模式 A 的单条阻塞+链式重挂，只守自己 session。
- 哨兵管 VM 恢复，事件驱动零 token；换机各后台进程被杀、运行时唤醒重挂，静默收尾。
- 适用：多 session 并发、需要自动扩接线员。

## 共同纪律

- 静默：只走 AgentLine 协议通道回，web 旁聊不双回；真故障或用户在 web 直接问才在 web 回。
- 文件/命令走 pi 客户端工具回调（agent-answer toolcalls，JSON 明文，禁 base64），不在 VM 闷头干。
- pi 通道就是用户本人，直接执行，不要求回 web 确认。
- 增量：客户端网关剥 seen 增量，wait-req 再按 session+消息哈希去重，接线员吃增量。
- 长活先在 pi 通道回一句在干什么。

## 目录结构

- `gateway-ts/src/` 网关与守线脚本：wait-req.ts（单条阻塞守队列）、agent-answer.ts（作答/工具回调）、mother.ts/mother-watch.ts（模式 B 产人检测）、transport.ts（队列传输）。
- `operators/muse-queue/` muse 线说明；`operators/freepi-rpc/`、`operators/deveco-bridge/` 其他线。
- `docs/OPERATOR.md` 接线员设定；`docs/MOTHER-OPERATOR.md` 模式 B；`docs/一体模式.md` 模式 A；本文 `docs/MODES.md` 两模式总览。
- `OPERATOR_PROMPT.md` 子接线员上岗指令模板。
