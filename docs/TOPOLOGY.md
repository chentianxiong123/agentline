# 拓扑（2026-12-26 按 docs/TERMS.md 的术语更新）

pi 客户端 -> new-api -> 网关进程(唯一,meilan:9400) -> 各线插件服务进程

- **网关进程**:只此一个(meilan:9400)。收 pi 全量历史 → seen 剥增量 → 绑 `x-session-id` → 按模型路由。
  术语见 [TERMS.md](TERMS.md);端口见 [PORTS.md](PORTS.md)。
- **插件服务进程**:远端跑 agent 本体,只认"一次输入",自己管会话与工具:
  - muse 线:VM:9401(文件队列 + 接线员)
  - freepi 线:华为:9402(`service.mjs` 管 free-pi-cli 池,插件在 CLI 内)
  - deveco 线:华为:9403(`deveco serve`,插件在 serve 内,0.0.0.0 + Basic 认证)
  - freebuff 线(实验):华为:9404(复用 freepi 服务 + Freebuff fork `--rpc`,`/agentline-setup` 工具回环)
- 网关进程里的**对接代码**(代码里叫 Operator,submit/poll/toolCall)负责把请求翻成各线格式。
- 内核统一:增量、session 绑定、usage 假缓存、工具回调协议;适配器只管怎么把 prompt 送进 agent、怎么拿回复。

## 落地
- 网关进程多路由:AGENTLINE_ROUTES=model=url,... 按模型分发;未配回退 AGENTLINE_UPSTREAM。
- agentline/muse-spark-1.3 -> 插件服务·muse(VM);agentline/deepseek-v4.1-flash-1214 -> freepi 适配器。

## 部署定版(2026-12-22)
- meilan=本地服务器:网关进程+插件服务·freepi都部署在 meilan,setsid+supervisor.sh 30秒巡检,不用 systemd。
- 华为机=freepi 的 VM(桥);muse VM=插件服务·muse;ryzen=用户电脑,只开发不部署网关。
