# Operators 适配层

统一接口:每个 operator 接收 OpenAI 风格请求,产出文本/工具调用/完成事件。
网关层(gateway/)只管协议、守卫、识图、用量,按 model 名路由到 operator。

| operator | 形态 | 说明 |
|---|---|---|
| muse-queue | 文件队列 + 常驻 agent | 云端接线员,agent 不能 spawn 时用 |
| freepi-rpc | 常驻服务 + 进程内插件 | 华为机 service.mjs:9402 管 free-pi-cli 池(FREEPI_RPC) |
| deveco-bridge | 插件 + 自定义 agent(桥已删) | deveco serve 9403(loopback),插件自带回调路由 |
| freebuff-rpc | 复用 freepi service + Freebuff fork RPC | 华为 service:9404,CLI `/root/freebuff-fork/freebuff --rpc` |

新增适配器:operators/<name>/ 放实现 + README,网关路由表登记 model 前缀。
