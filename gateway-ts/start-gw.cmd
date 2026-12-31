@echo off
rem AgentLine 网关启动器 (Windows CMD)
rem 用法: start-gw.cmd [bun^|node]   不传参自动选（有 bun 用 bun，否则 node）
setlocal
cd /d "%~dp0"
if exist "env.cmd" call "env.cmd"
set "RT=%~1"
if "%RT%"=="" (
  where bun >nul 2>nul
  if not errorlevel 1 (set "RT=bun") else (set "RT=node")
)
if /i "%RT%"=="bun" (
  bun src\server.ts
  exit /b %errorlevel%
)
if /i "%RT%"=="node" (
  node src\server.ts
  exit /b %errorlevel%
)
echo usage: start-gw.cmd [bun^|node] 1>&2
exit /b 1
