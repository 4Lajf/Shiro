@echo off
setlocal
title Shiro Dev (master)
set "ELECTRON_RUN_AS_NODE="
set "SHIRO_ELECTRON_DIR=%~dp0electron"

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -Command "Set-Location -LiteralPath $env:SHIRO_ELECTRON_DIR; Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; $env:NODE_ENV = 'development'; Write-Host 'Building Shiro (development)...' -ForegroundColor Cyan; pnpm exec webpack build; if ($LASTEXITCODE -ne 0) { Write-Host 'Build failed.' -ForegroundColor Red; exit $LASTEXITCODE }; Write-Host 'Starting Shiro with hot reload + remote debugging on port 9222...' -ForegroundColor Green; pnpm exec concurrently --kill-others 'pnpm run web:watch' 'pnpm exec electron ./build/main.js --remote-debugging-port=9222'; exit $LASTEXITCODE"

if errorlevel 1 (
  echo.
  pause
)
