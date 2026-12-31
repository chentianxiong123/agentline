#!/bin/bash
# AgentLine 网关(唯一入口,9400):本地 operator(freepi 8318 / deveco 9403) + 按 model 转发 muse
# 同一份 TS 代码,两种部署运行时都支持(无两套实现):
#   ./start-gw.sh        # 默认 bun(省内存)
#   ./start-gw.sh node   # node >=22
# 进程名统一为 agentline-gateway(ps/pgrep/htop 可见),便于多 bun 服务时排查。
# 以下为 meilan 生产默认值,可在调用环境里覆盖。
cd "$(dirname "$0")" || exit 1
export AGENTLINE_TOKEN="${AGENTLINE_TOKEN:-123456}"
export AGENTLINE_PORT="${AGENTLINE_PORT:-9400}"
export AGENTLINE_DATA_DIR="${AGENTLINE_DATA_DIR:-$(pwd)}"
export AGENTLINE_ROUTES="${AGENTLINE_ROUTES:-muse/muse-spark-1.3=http://192.168.123.100:9401}"
NAME=agentline-gateway
case "${1:-bun}" in
  bun)  exec -a "$NAME" bun src/server.ts ;;
  node) exec -a "$NAME" node src/server.ts ;;
  *) echo "usage: $0 [bun|node]" >&2; exit 1 ;;
esac
