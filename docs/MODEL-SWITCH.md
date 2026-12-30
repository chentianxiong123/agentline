# 模型与线路（当前）

| 线 | 网关模型名 | 宿主模型 | 说明 |
|---|---|---|---|
| muse | `muse/muse-spark-1.3` | 接线员 | 转发 VM:9401 |
| freepi | `freepi/particle` | `particle` | free_unlimited；同 session 可按请求切模型 |
| freepi | `freepi/deepseek-v4.1-flash` | `deepseek-v4.1-flash` | free（每日额度，上游偶发 502 无路由） |
| freepi | `freepi/glm-5.3-flash` | `glm-5.3-flash` | free（每日额度） |
| freepi | `freepi/gpt-oss-20b` / `hy4-flash` / `ling-3.1-flash` / `qwen3.7-flash` / `solar-mini-4` | 同名 | free（每日额度） |
| deveco | `deveco/DeepSeek-V4.1-Flash-1214`（大写） | `provider: deveco`, `model: DeepSeek-V4.1-Flash-1214` | 消息体必须显式带 model |
| freebuff | 待定 | fork 默认模型 | 9404 已部署，待登录后定名再登记 |

- 模型名 = 线路名/裸名（`muse/`、`freepi/`、`deveco/`），不留别名；两条 DeepSeek 线靠大小写区分
- freepi 同 session 切模型：网关把请求 `model` 传给 TUI 桥，插件用 `pi.setModel` 在**原 CLI 会话**里切，不新建进程。
  宿主模型 id 默认取网关名去掉线路前缀（`freepi/`）；旧名/特殊名在 `bridge[].model_map` 里配置映射。
- 新增/刷新 freepi 模型：用脚本拉取最新免费列表（`node scripts/freepi-models.mjs --deploy`），自动更新本地配置 + meilan 网关 + new-api 渠道 24；`free_unlimited` + `free`（每日额度）都上，`premium_only` 不暴露
- 脚本凭证：`FREEPI_JWT` 环境变量 → `~/.free-pi/agent/credentials.json` → ssh 华为机读取；源为 `https://api.freepi.ai/client-version`
- deveco 仍单模型（模型由 `deveco[].model` 定），切模型请开新 session
- freebuff 尚未加入网关/new-api，避免未验证就暴露

## deveco 必须显式 model

不指定 model 时 `deveco serve` 抛 `ProviderNoProvidersError`（500）；`/provider` 的 default 不可靠。
消息体固定带 `{"model":{"providerID":"deveco","modelID":"DeepSeek-V4.1-Flash-1214"}}`，modelID 取 `deveco[].model`。
