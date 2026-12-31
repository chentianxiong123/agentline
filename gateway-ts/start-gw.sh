#!/bin/sh
# AgentLine 网关启动器(发行用,可移植):
#   运行时:./start-gw.sh [bun|node],不带参数时自动(bun 优先,没有 bun 用 node)
#   站点参数:同目录 env.sh(可选,里面 export AGENTLINE_*),脚本本身不含任何站点常量
# 进程名:有 bash 时用 exec -a 起名为 agentline-gateway(只改 argv[0],不增加进程)
set -e
cd "$(dirname "$0")" || exit 1
if [ -f ./env.sh ]; then . ./env.sh; fi
case "${1:-auto}" in
  bun) RT=bun ;;
  node) RT=node ;;
  auto) if command -v bun >/dev/null 2>&1; then RT=bun; else RT=node; fi ;;
  *) echo "usage: $0 [bun|node]" >&2; exit 1 ;;
esac
NAME=agentline-gateway
if command -v bash >/dev/null 2>&1; then
  exec bash -c 'exec -a "$0" "$@"' "$NAME" "$RT" src/server.ts
else
  exec "$RT" src/server.ts
fi
