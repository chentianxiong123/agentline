#!/bin/sh
# DevEco serve 启动(宿主机):关默认 skills/memory/mcp 指南/外部 skills/埋点
# BUN_OPTIONS=--smol 实测无内存收益,不加。
export DEVECO_TRUST=1 DEVECO_DISABLE_DEFAULT_SKILLS=1 DEVECO_DISABLE_MEMORY=1 DEVECO_DISABLE_MCP_GUIDE=1 DEVECO_DISABLE_EXTERNAL_SKILLS=1 DEVECO_DISABLE_ANALYTICS=1 DEVECO_CLI_CLT_PATH=/opt/harmony-clt
exec deveco serve --port=4096 --hostname=127.0.0.1
