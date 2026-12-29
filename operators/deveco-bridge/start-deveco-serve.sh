#!/bin/sh
# deveco serve(插件服务进程):绑 0.0.0.0 + Basic 认证(用户名/密码与网关 deveco[].user/token 对应)
# 没设密码时 deveco 会警告 unsecured,局域网任何人都能驱动 —— 所以必须带密码
export DEVECO_TRUST=1 DEVECO_DISABLE_DEFAULT_SKILLS=1 DEVECO_DISABLE_MEMORY=1 DEVECO_DISABLE_MCP_GUIDE=1 \
       DEVECO_DISABLE_EXTERNAL_SKILLS=1 DEVECO_DISABLE_CLAUDE_CODE_SKILLS=1 DEVECO_DISABLE_ANALYTICS=1 DEVECO_CLI_CLT_PATH=/opt/harmony-clt
: "${DEVECO_SERVER_USERNAME:=agentline}"
: "${DEVECO_SERVER_PASSWORD:?必须设置 DEVECO_SERVER_PASSWORD(网关配置里的 deveco[].token)}"
export DEVECO_SERVER_USERNAME DEVECO_SERVER_PASSWORD
cd /root
setsid nohup deveco serve --port=9403 --hostname=0.0.0.0 --log-level=ERROR >> /tmp/deveco.log 2>&1 < /dev/null &
