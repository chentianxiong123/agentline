# 切模型：跟随会话，不重启

## 模型名（实测，旧名错误）

- muse 线：`agentline/muse-spark-1.3`
- freepi 线：CLI 模型名 `deepseek-v4.1-flash`（= DeepSeek V4.1 Flash 1214，Free Unlimited；旧名 `deepseek-v4-flash` 错误），
  已写进华为机 `service.config.json` 的 `model`（仓库默认也已改为它；旧测试模型 `ling-3.1-flash` 不进网关）。
  网关 rpc 路由只留 `agentline/deepseek-v4.1-flash-1214` 一个原名带前缀模型，**不留别名、不按请求切模型**（RpcOperator 不带 model、service 不读 model）→ 请求选它就跑 `service.config.json` 那个。
  纯免费无限量另有 GLM 5.3 Flash、Particle-1；免费日额度 GPT-OSS 20B、Hy4 Flash、
  Ling 3.0/3.1 Flash、Qwen 3.7 Flash、Solar Mini 4；共 37 个，其余要 credits。
- deveco 线：`DeepSeek-V4.1-Flash-1214`（2026-12-27 DevEco 换名，旧 `1017` 已不存在；
  new-api 和网关配置都只留 1214，**不留别名**——模型名就是它真实的 id）

## 设计

模型跟随会话，不改启动参数、不重启进程：

1. 网关进程按 x-session-id 记每会话当前 model，seen 按 session+model 分键。
2. pi 切 model 名，请求到 9400 按名路由到对应线。
3. freepi 桥 /prompt 带 model 字段，插件调 free-pi setModel 切模型。
4. 切线首包整包全量历史发新线建上下文，切回原线增量继续，上下文不丢。

状态：当前支持按 model 名路由到不同线路；同线内按请求切模型未实现（freepi/deveco 服务都是单模型配置）。muse 线走 queue 无切模型。

## deveco 必须显式传 model（2026-12-27 踩坑）
不指定 model 时 `deveco serve` 会抛 `ProviderNoProvidersError`（500，ref err_xxx）——
它的"默认 model"解析在换名后失效。`/provider` 仍显示 `default: {deveco: DeepSeek-V4.1-Flash-1214}`，但消息路径拿不到。

修法：消息体固定带 `{"model":{"providerID":"deveco","modelID":"DeepSeek-V4.1-Flash-1214"}}`，
modelID 取 `deveco[].model`（不是请求里的别名）。实测：显式传 → 正常回；不传 → 500。
