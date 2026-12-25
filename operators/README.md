# Operators 适配层

统一接口:每个 operator 接收 OpenAI 风格请求,产出文本/工具调用/完成事件。
网关层(gateway/)只管协议、守卫、识图、用量,按 model 名路由到 operator。

| operator | 形态 | 说明 |
|---|---|---|
| muse-queue | 文件队列 + 常驻 agent | 云端接线员,agent 不能 spawn 时用 |
| freepi-rpc | 常驻服务 + 进程内插件 | 华为机 service.mjs:8330 管 free-pi-cli 池(FREEPI_RPC) |
| deveco-bridge | HTTP 桥 + 插件 + 自定义 agent | deveco serve 4096,桥 8319,回调按 session 路由 |

新增适配器:operators/<name>/ 放实现 + README,网关路由表登记 model 前缀。
