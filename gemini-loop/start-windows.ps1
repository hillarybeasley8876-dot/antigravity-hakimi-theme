﻿param(
  [switch]$CompanionOnly,
  [switch]$ForceRelaunch
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CompanionJs = Join-Path $ScriptDir "loop-companion.mjs"
$RelaunchJs = Join-Path $ScriptDir "relaunch-antigravity-themed.mjs"
$OutLog = Join-Path $ScriptDir "companion.log"
$ErrLog = Join-Path $ScriptDir "companion.err.log"
$Port = if ($env:HAKIMI_PORT) { $env:HAKIMI_PORT } else { "19829" }
$HealthUrl = "http://127.0.0.1:$Port/health"

# 1. Verify Node.js 22+
$NodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
  $NodeCmd = Get-Command node -ErrorAction SilentlyContinue
}
if (-not $NodeCmd) {
  Write-Host "[ERROR] 未检测到 Node.js，请先安装 Node.js 22+ (https://nodejs.org)" -ForegroundColor Red
  exit 1
}
$NodeBin = $NodeCmd.Source
$NodeVerRaw = (& $NodeBin -v).Trim()
if ($NodeVerRaw -match '^v(\d+)\.') {
  $Major = [int]$Matches[1]
  if ($Major -lt 22) {
    Write-Host "[ERROR] 当前 Node.js 版本为 $NodeVerRaw，需要 Node.js 22+ 以支持内置 WebSocket (https://nodejs.org)" -ForegroundColor Red
    exit 1
  }
}

function Get-CompanionHealth {
  try {
    return Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 2 -ErrorAction Stop
  } catch {
    return $null
  }
}

# 2. Start loop-companion.mjs hidden in background if not running
$Health = Get-CompanionHealth
if (-not $Health) {
  Write-Host "[Hakimi] 启动主题与桌宠后台服务 (Node $NodeVerRaw)..." -ForegroundColor Cyan
  Start-Process -FilePath $NodeBin `
    -ArgumentList @("`"$CompanionJs`"") `
    -WorkingDirectory $ScriptDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $OutLog `
    -RedirectStandardError $ErrLog | Out-Null

  for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 200
    $Health = Get-CompanionHealth
    if ($Health) { break }
  }
  if (-not $Health) {
    Write-Host "[ERROR] 后台服务启动超时，请查看日志: $ErrLog" -ForegroundColor Red
    exit 1
  }
}

Write-Host ("[Hakimi] 服务就绪 v{0} | 模式: {1} | CDP: {2}" -f $Health.version, $Health.petHostMode, $Health.cdpConnected) -ForegroundColor Green

if ($CompanionOnly) {
  exit 0
}

# 3. Launch or relaunch Antigravity with CDP enabled if not already attached
if ($ForceRelaunch -or -not $Health.cdpConnected) {
  Write-Host "[Hakimi] 正在以主题模式启动 Antigravity..." -ForegroundColor Cyan
  & $NodeBin $RelaunchJs
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[WARN] 未自动找到 Antigravity.exe，可设置环境变量 ANTIGRAVITY_BIN 指向其路径后重试。" -ForegroundColor Yellow
    exit $LASTEXITCODE
  }
  Write-Host "[Hakimi] 完成！主题壁纸与哈基米桌宠将在几秒内自动挂载。" -ForegroundColor Green
} else {
  Write-Host "[Hakimi] Antigravity 已挂载主题与哈基米桌宠，无需重启。" -ForegroundColor Green
}
