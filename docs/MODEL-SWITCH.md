# 切模型：跟随会话，不重启

## 模型名（实测，旧名错误）

- muse 线：`agentline/muse-spark-1.3`
- freepi 线：真名 DeepSeek V4.1 Flash 1214（Free Unlimited），旧名 `deepseek-v4-flash` 错误。
  纯免费无限量另有 GLM 5.3 Flash、Particle-1；免费日额度 GPT-OSS 20B、Hy4 Flash、
  Ling 3.0/3.1 Flash、Qwen 3.7 Flash、Solar Mini 4；共 37 个，其余要 credits。
- deveco 线：`DeepSeek-V4.1-Flash-1017`（deveco /provider 实测，只此一个）

## 设计

模型跟随会话，不改启动参数、不重启进程：

1. 客户端网关按 x-session-id 记每会话当前 model，seen 按 session+model 分键。
2. pi 切 model 名，请求到 8327 按名路由到对应线。
3. freepi 桥 /prompt 带 model 字段，插件调 free-pi setModel 切模型。
4. 切线首包整包全量历史发新线建上下文，切回原线增量继续，上下文不丢。

状态：设计已定，代码未部署。
