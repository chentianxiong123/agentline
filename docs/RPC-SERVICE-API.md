# 插件服务 API（9402/9404，`operators/freepi-rpc/service.mjs`）

插件服务进程：跑 agent 本体（freepi: free-pi-cli 池；freebuff: fork `--rpc` 池），只认一次输入，
不碰增量剥离和会话黏性（那是网关进程的事，见 [TERMS.md](TERMS.md)）。

- 地址：`http://192.168.31.253:9402`（freebuff 9404 同 API）
- 鉴权：除 `/healthz` 外都要 `authorization: Bearer <token>`（token 在 `service.config.json`）
- 响应：JSON；流式接口为 SSE（`text/event-stream`）

## 会话

| 方法 路径 | 说明 |
|---|---|
| `GET /session` | `{slots, sessions:[{session,gen,pid,busy,idle_ms,tools,thinking,model,resumed}], resumable:[sid...]}` |
| `POST /session {session?}` | 建会话（不给 id 自动生成）→ `{session,gen,pid}` |
| `GET /session/:id` | 详情 + CLI `get_state` |
| `DELETE /session/:id` | 释放（关 stdin）→ 槽位立即回收 |
| `GET /session/:id/message` | 历史（CLI `get_entries`）→ `{entries,leafId}`；`?last=1` → `{text}` |
| `GET /session/:id/stats` | CLI `get_session_stats` |
| `POST /session/:id/prompt` | 投递一轮（SSE）；会话不存在会自动建 |
| `POST /session/:id/abort` | 中止本轮 |
| `POST /session/:id/compact` | 压缩（超时 120s） |

## 事件流

`GET /event[?since=<seq>]` → SSE

```
retry: 3000
data: {"type":"hello","seq":42,"sessions":[...]}
data: {"type":"session.spawn","session":"x","gen":1,"pid":123,"seq":43}
data: {"type":"delta","session":"x","text":"...","seq":44}
data: {"type":"thinking","session":"x","text":"...","seq":45}
data: {"type":"done","session":"x","gen":1,"text":"...","reasoning":"","finish":"stop","error":"","usage":{...},"seq":46}
data: {"type":"session.exit","session":"x","reason":"close|cli-exit","seq":47}
: ping                     ← 20s 心跳
```

- 每条事件带全局递增 `seq`；服务保留最近 200 条；`?since=<seq>` 补发断线期间事件；断开自动清理

## 投递请求体

```json
{ "prompt": "文本", "history": "整段历史（gen 对不上时用）", "gen": 3,
  "tools": [ /* OpenAI tool 定义 */ ],
  "system": "pi 的 system prompt（freepi 插件不再替换，保留宿主自己的）",
  "callback": "http://网关/tool-call?s=<会话>",
  "images": [{"type":"image","data":"<base64>","mimeType":"image/png"}],
  "thinking": "high", "model": "glm-5.3-flash", "stream": true }
```

- `usage`：`done` 带 CLI 上报的真实用量（`{input,output,cacheRead,cacheWrite,reasoning,totalTokens}`）；网关按 `real_usage` 决定透传
- `model`：宿主模型 id（网关按 `model_map`/去掉 `freepi/` 得到）；与会话当前模型不同时，服务在**原 CLI 会话**内
  发 `get_available_models` 找 provider + `set_model`，成功后再投递 prompt；未知模型回 400，不新建进程
- `gen`：网关上次收到的会话代号；和服务 `gen` 不一致（进程被回收重拉）→ 服务改用 `history`
- `messages` 也可代替 `prompt`（取最后一条 user 内容）

## 会话恢复（`resume_flag`）
`service.config.json` 配了 `resume_flag`（如 `--session`）时：服务记住每个网关 session 的 pi 会话
（`get_state` 的 `sessionId`/`sessionFile`，落盘 `pi-sessions.json`）；CLI 进程被回收后重拉时带
`--session <pi 会话 id>` 恢复原对话，**不再重放 history 文本**。`GET /session` 的 `resumable` 列出可恢复的
session；live 会话带 `resumed: true`。会话文件不存在时回退为新会话（网关仍发 history）。

## 错误

| 码 | 含义 |
|---|---|
| 400 | 参数错误 / 切模型失败（如 `Model not found`） |
| 401 | 缺/错 token |
| 404 | 会话或子资源不存在 |
| 429 | 槽位满（`max_sessions`）或该会话正忙 |
| 502 | CLI 命令失败/超时（如 `get_entries` 15s、`compact` 120s） |

## 额外接口
`POST /prompt`、`POST /abort`、`POST /close`、`GET /status` 保留，行为与资源接口一致。

## 换后端
只要新实现提供上面这套资源 API（会话 CRUD + `/session/:id/prompt` SSE + `/event`），网关 `RpcOperator` 不需要改；
freebuff 线复用本服务 + fork RPC 就是这样接的。
