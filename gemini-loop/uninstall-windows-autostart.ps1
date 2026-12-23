param(
  [switch]$Purge
)

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ThemeRoot = Split-Path -Parent $ScriptDir
$Port = if ([string]::IsNullOrWhiteSpace($env:HAKIMI_PORT)) { "19829" } else { $env:HAKIMI_PORT.Trim() }
if ($Port -notmatch '^0*[0-9]{1,5}$' -or [int]$Port -lt 1 -or [int]$Port -gt 65535) {
  throw "HAKIMI_PORT 必须为 1 到 65535 之间的整数。"
}

# 1. Restore live Antigravity DOM immediately before stopping companion (bypass system proxy for 127.0.0.1)
try {
  $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/api/cleanup-dom")
  $req.Method = "POST"
  $req.ContentType = "application/json"
  $req.Timeout = 2000
  $req.Proxy = $null
  $req.AllowAutoRedirect = $false
  $bytes = [System.Text.Encoding]::UTF8.GetBytes("{}")
  $req.ContentLength = $bytes.Length
  $st = $req.GetRequestStream()
  $st.Write($bytes, 0, $bytes.Length)
  $st.Close()
  $resp = $req.GetResponse()
  $resp.Close()
  Write-Host "[Hakimi] 已即时还原运行中的 Antigravity 原生界面。" -ForegroundColor Cyan
} catch {}

# 2. Remove Startup shortcut, HKCU Run registry entry, Scheduled Task & Desktop shortcut
$StartupLnk = Join-Path ([Environment]::GetFolderPath("Startup")) "Antigravity Hakimi Theme.lnk"
$DesktopLnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "Antigravity (哈基米主题).lnk"
$RunRegPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$RunRegName = "AntigravityHakimiTheme"
$TaskName = "AntigravityHakimiTheme"

if (Test-Path -LiteralPath $StartupLnk) { Remove-Item -LiteralPath $StartupLnk -Force; Write-Host "Removed: $StartupLnk" }
if (Test-Path -LiteralPath $DesktopLnk) { Remove-Item -LiteralPath $DesktopLnk -Force; Write-Host "Removed: $DesktopLnk" }
if (Get-ItemProperty -Path $RunRegPath -Name $RunRegName -ErrorAction SilentlyContinue) {
  Remove-ItemProperty -Path $RunRegPath -Name $RunRegName -ErrorAction SilentlyContinue
  Write-Host "Removed HKCU Run: $RunRegName"
}
if (Get-Command Unregister-ScheduledTask -ErrorAction SilentlyContinue) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Removed ScheduledTask: $TaskName"
  }
} else {
  & schtasks.exe /Delete /TN $TaskName /F 2>$null | Out-Null
}

# 3. Stop floating-pet-win & loop-companion
$stopScript = Join-Path $ScriptDir "stop-windows.ps1"
if (Test-Path -LiteralPath $stopScript) {
  & $stopScript -Reason uninstall
} else {
  & (Join-Path $ScriptDir "stop-windows.bat")
  if (-not $?) { throw "停止后台服务失败，已取消清理。" }
}

Start-Sleep -Milliseconds 500

# 4. Clean WebView2 user-data cache & compiled exe & temp update folders
$WebViewCache = Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "AntigravityHakimiPet"
if (Test-Path -LiteralPath $WebViewCache) {
  Remove-Item -LiteralPath $WebViewCache -Recurse -Force
  Write-Host "Removed WebView2 cache: $WebViewCache"
}
$PetExe = Join-Path $ScriptDir "floating-pet-win.exe"
if (Test-Path -LiteralPath $PetExe) { Remove-Item -LiteralPath $PetExe -Force }
$PetSha = Join-Path $ScriptDir ".floating-pet-win.sha256"
if (Test-Path -LiteralPath $PetSha) { Remove-Item -LiteralPath $PetSha -Force }
$PetPid = Join-Path $ScriptDir "floating-pet.pid"
if (Test-Path -LiteralPath $PetPid) { Remove-Item -LiteralPath $PetPid -Force }
Get-ChildItem -Path ([System.IO.Path]::GetTempPath()) -Filter "hakimi-update-*" -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -cmatch '^hakimi-update-[a-zA-Z0-9]{6}$' -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $_.LastWriteTimeUtc -lt [DateTime]::UtcNow.AddDays(-1) } |
  ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }

# 5. Optional full purge of theme directory
if ($Purge) {
  $root = Get-Item -LiteralPath $ThemeRoot -Force -ErrorAction Stop
  if ($null -eq $root.Parent -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      ($HOME + '\').StartsWith($root.FullName + '\', [StringComparison]::OrdinalIgnoreCase) -or
      -not (Test-Path -LiteralPath (Join-Path $root.FullName "gemini-loop\loop-companion.mjs") -PathType Leaf)) {
    throw "拒绝清理异常目录: $ThemeRoot"
  }
  # Pass the full path as data. cmd.exe would expand %...% and other metacharacters.
  $env:HAKIMI_PURGE_ROOT = $root.FullName
  $env:HAKIMI_PURGE_CREATED = $root.CreationTimeUtc.Ticks
  $cleanup = @'
Start-Sleep -Seconds 1
$dir = Get-Item -LiteralPath $env:HAKIMI_PURGE_ROOT -Force -ErrorAction Stop
if ($dir.CreationTimeUtc.Ticks -eq $env:HAKIMI_PURGE_CREATED -and
    -not ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
    (Test-Path -LiteralPath (Join-Path $dir.FullName 'gemini-loop\loop-companion.mjs') -PathType Leaf)) {
  Remove-Item -LiteralPath $dir.FullName -Recurse -Force
}
'@
  Start-Process -FilePath "$PSHOME\powershell.exe" -ArgumentList @("-NoProfile", "-NonInteractive", "-Command", $cleanup) -WorkingDirectory $root.Parent.FullName -WindowStyle Hidden -ErrorAction Stop
  Write-Host "[Hakimi] 已安排在 1 秒后删除主题目录: $ThemeRoot" -ForegroundColor Yellow
} else {
  Write-Host "[Hakimi] 已还原 Antigravity 原生界面、移除自启/快捷方式/WebView2 缓存并停止后台服务（本地文件已保留）。" -ForegroundColor Yellow
}
