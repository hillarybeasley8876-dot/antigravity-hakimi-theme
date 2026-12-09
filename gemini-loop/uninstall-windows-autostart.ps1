﻿$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$StartupLnk = Join-Path ([Environment]::GetFolderPath("Startup")) "Antigravity Hakimi Theme.lnk"
$DesktopLnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "Antigravity (哈基米主题).lnk"

if (Test-Path $StartupLnk) { Remove-Item $StartupLnk -Force; Write-Host "Removed: $StartupLnk" }
if (Test-Path $DesktopLnk) { Remove-Item $DesktopLnk -Force; Write-Host "Removed: $DesktopLnk" }

Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*loop-companion.mjs*' } |
  ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force
    Write-Host ("Stopped Hakimi companion PID=" + $_.ProcessId)
  }

Write-Host "[Hakimi] 已移除 Windows 自启项并停止后台服务。" -ForegroundColor Yellow
