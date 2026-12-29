#!/usr/bin/env node
/* 获取 freepi 最新「免费无限」模型列表(free_unlimited),同步到网关配置 + new-api 渠道 24。
 *
 * 用法:
 *   node scripts/freepi-models.mjs            只打印最新列表
 *   node scripts/freepi-models.mjs --json     输出 JSON
 *   node scripts/freepi-models.mjs --apply    写入本地 gateway-ts/agentline.config.json
 *   node scripts/freepi-models.mjs --deploy   同步 meilan 网关配置 + new-api 渠道 24 并重启
 *
 * 凭证来源(依次): FREEPI_JWT 环境变量 → ~/.free-pi/agent/credentials.json → ssh 华为机读取。
 * 只上 free_unlimited(免费无限),其余 free/premium 不暴露;模型名一律 freepi/<裸名>。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CFGF = path.join(ROOT, 'gateway-ts', 'agentline.config.json');
const BASE = process.env.FREEPI_BASE_URL || 'https://api.freepi.ai';
const SSH_HOST = process.env.FREEPI_SSH || 'root@192.168.31.253';
const SSH_PORT = process.env.FREEPI_SSH_PORT || '2022';
const MEILAN = process.env.AGENTLINE_MEILAN || 'root@192.168.123.1';
const args = new Set(process.argv.slice(2));
const apply = args.has('--apply') || args.has('--deploy');
const deploy = args.has('--deploy');
const jsonOut = args.has('--json');

function getJwt() {
  if (process.env.FREEPI_JWT) return process.env.FREEPI_JWT.trim();
  const local = path.join(os.homedir(), '.free-pi', 'agent', 'credentials.json');
  if (fs.existsSync(local)) {
    try { const j = JSON.parse(fs.readFileSync(local, 'utf8')); if (j.token) return j.token; } catch {}
  }
  try {
    const out = execFileSync('ssh', ['-o', 'ConnectTimeout=8', '-p', SSH_PORT, SSH_HOST, 'cat /root/.free-pi/agent/credentials.json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const j = JSON.parse(out); if (j.token) return j.token;
  } catch {}
  throw new Error('no freepi jwt: set FREEPI_JWT, place ~/.free-pi/agent/credentials.json, or allow ssh to huawei');
}

async function fetchModels(jwt) {
  const res = await fetch(BASE + '/client-version', {
    headers: { authorization: 'Bearer ' + jwt, 'x-client-version': '0.6.46' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error('client-version HTTP ' + res.status);
  const d = await res.json();
  return (d.models || []).filter(m => m && !m.unavailable && m.access === 'free_unlimited');
}

function writeLocalConfig(names) {
  const cfg = JSON.parse(fs.readFileSync(CFGF, 'utf8'));
  if (!Array.isArray(cfg.rpc) || !cfg.rpc[0]) throw new Error('config has no rpc[0]');
  cfg.rpc[0].models = names;
  delete cfg.rpc[0].model_map;
  fs.writeFileSync(CFGF, JSON.stringify(cfg, null, 2) + '\n');
  console.log('written', CFGF);
}

function deployMeilan(names) {
  const py = `
import json, sqlite3
p = '/opt/agentline-gateway/agentline.config.json'
d = json.load(open(p))
d['rpc'][0]['models'] = ${JSON.stringify(names)}
d['rpc'][0].pop('model_map', None)
json.dump(d, open(p, 'w'), ensure_ascii=False, indent=2)
all_models = list(d['rpc'][0]['models'])
for r in d.get('deveco', []):
    for m in r.get('models', []):
        if m not in all_models: all_models.append(m)
try:
    for line in open('/opt/agentline-gateway/start-gw.sh'):
        if 'AGENTLINE_ROUTES=' in line:
            for pair in line.split('"')[1].split(','):
                if '=' in pair:
                    m = pair.split('=', 1)[0]
                    if m not in all_models: all_models.append(m)
except Exception:
    pass
c = sqlite3.connect('/opt/new-api/one-api.db')
c.execute('BEGIN IMMEDIATE')
c.execute('update channels set models=? where id=24', (','.join(all_models),))
c.execute('delete from abilities where channel_id=24')
for m in all_models:
    c.execute('insert into abilities ("group",model,channel_id,enabled,priority,weight,tag) values (?,?,?,?,?,?,?)', ('default', m, 24, 1, 0, 0, ''))
c.commit()
print('meilan config + new-api channel24 ->', all_models)
`;
  const out = execFileSync('ssh', ['-o', 'ConnectTimeout=8', MEILAN, 'python3 -'], { input: py, encoding: 'utf8' });
  console.log(out.trim());
  const restart = execFileSync('ssh', ['-o', 'ConnectTimeout=8', MEILAN, 'supervisorctl restart agentline-gateway new-api && sleep 1 && curl -s --max-time 3 http://127.0.0.1:9400/healthz'], { encoding: 'utf8' });
  console.log(restart.trim());
}

const jwt = getJwt();
const models = await fetchModels(jwt);
const names = models.map(m => 'freepi/' + m.id);
if (jsonOut) {
  console.log(JSON.stringify({ base: BASE, models: names, raw: models.map(m => ({ id: m.id, name: m.name, access: m.access })) }, null, 2));
} else {
  console.log('最新免费无限模型 (' + names.length + '):');
  for (const m of models) console.log('  freepi/' + m.id + '   ' + (m.name || ''));
}
if (apply) writeLocalConfig(names);
if (deploy) deployMeilan(names);
