# 拓扑(2026-12-22 定版)

pi 客户端 -> new-api -> 客户端网关(客户端网关,唯一) -> 上游适配器

- 客户端网关:只此一个。收 pi 全量历史,seen 剥增量,绑 x-session-id,按模型分发。
  现状 meilan(客户端网关)+ryzen(freepi网关)两处是历史遗留,收敛为一个。
- 上游适配器:一套内核(Operator 接口 submit/poll/toolCall),不同实现:
  - muse 适配器:muse网关(VM)+接线员旁聊
  - freepi 适配器:freepi 桥(华为)插件注入
  - deveco 适配器:serve 多会话(规划)
- 内核统一:增量、session 绑定、usage 假缓存、工具回调协议;适配器只管怎么把 prompt 送进 agent、怎么拿回复。

## 落地
- 客户端网关多路由:AGENTLINE_ROUTES=model=url,... 按模型分发;未配回退 AGENTLINE_UPSTREAM。
- muse-spark-1.3 -> muse网关(VM);agentline/deepseek-v4-flash -> freepi 适配器。

## 部署定版(2026-12-22)
- meilan=本地服务器:客户端网关+freepi网关都部署在 meilan,setsid+supervisor.sh 30秒巡检,不用 systemd。
- 华为机=freepi 的 VM(桥);muse VM=muse网关;ryzen=用户电脑,只开发不部署网关。
