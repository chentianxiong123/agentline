#!/usr/bin/env python3
# DevEco 瘦身:禁掉除 deveco 外全部 provider、禁 homegraph MCP。
# 不移动/删除 skills:harness 每次加载会重新同步 ~/.config/deveco/skills,
# 且技能上下文已被 agentline agent(tools.skill=false/permission skill deny) +
# 插件 system.transform 覆盖挡住,磁盘保留不影响上下文。
# 在 deveco 宿主机上跑(serve 需先在 4096 监听以枚举 provider),跑完重启 serve。
import json, os, urllib.request
j = json.load(urllib.request.urlopen('http://127.0.0.1:4096/provider', timeout=10))
ids = [p['id'] for p in j['all'] if p['id'] != 'deveco']
p = os.path.expanduser('~/.config/deveco/deveco.jsonc')
c = json.load(open(p))
c['disabled_providers'] = ids
c.setdefault('mcp', {})['homegraph'] = {'enabled': False}
open(p, 'w').write(json.dumps(c, ensure_ascii=False, indent=2))
print('providers', len(j['all']), 'disabled', len(ids))
