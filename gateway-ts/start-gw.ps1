# AgentLine 网关启动器 (Windows PowerShell)
# 用法: .\start-gw.ps1 [-Runtime auto|bun|node]   不传参自动选（有 bun 用 bun，否则 node）
# 站点参数: 同目录 env.ps1（可选，设置 $env:AGENTLINE_*）
param([ValidateSet('auto', 'bun', 'node')][string]$Runtime = 'auto')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$envFile = Join-Path $PSScriptRoot 'env.ps1'
if (Test-Path -LiteralPath $envFile) { . $envFile }
if ($Runtime -eq 'auto') {
  $Runtime = if (Get-Command bun -ErrorAction SilentlyContinue) { 'bun' } else { 'node' }
}
& $Runtime (Join-Path $PSScriptRoot 'src/server.ts')
exit $LASTEXITCODE
