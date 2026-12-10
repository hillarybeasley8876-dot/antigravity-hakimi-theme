$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$SilentVbs = Join-Path $ScriptDir "start-windows-silent.vbs"
$Wsh = New-Object -ComObject WScript.Shell

# 1. Register Windows Startup shortcut (starts companion silently on login, zero CMD flash)
$StartupDir = [Environment]::GetFolderPath("Startup")
$StartupLnk = Join-Path $StartupDir "Antigravity Hakimi Theme.lnk"
$sc1 = $Wsh.CreateShortcut($StartupLnk)
$sc1.TargetPath = "wscript.exe"
$sc1.Arguments = "//B //Nologo `"$SilentVbs`" -CompanionOnly"
$sc1.WorkingDirectory = $ScriptDir
$sc1.Description = "Antigravity Hakimi Theme & Pet Companion"
$sc1.Save()

# 2. Create Desktop shortcut for 1-click themed Antigravity launch
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$DesktopLnk = Join-Path $DesktopDir "Antigravity (哈基米主题).lnk"
$sc2 = $Wsh.CreateShortcut($DesktopLnk)
$sc2.TargetPath = "wscript.exe"
$sc2.Arguments = "//B //Nologo `"$SilentVbs`""
$sc2.WorkingDirectory = $ScriptDir
$sc2.Description = "启动带 4K 动态壁纸与哈基米桌宠的 Antigravity"

# Use Antigravity.exe icon if installed in standard path or ANTIGRAVITY_BIN
$IconCandidates = @(
  $env:ANTIGRAVITY_BIN,
  ([Environment]::GetEnvironmentVariable("ANTIGRAVITY_BIN", "User")),
  (Join-Path $env:LOCALAPPDATA "Programs\Antigravity\Antigravity.exe"),
  (Join-Path $env:LOCALAPPDATA "Antigravity\Antigravity.exe"),
  (Join-Path $env:ProgramFiles "Antigravity\Antigravity.exe")
)
foreach ($cand in $IconCandidates) {
  if ($cand -and (Test-Path $cand)) {
    $sc2.IconLocation = "$cand,0"
    break
  }
}
$sc2.Save()

Write-Host "[Hakimi] 已安装 Windows 开机静默自启: $StartupLnk" -ForegroundColor Green
Write-Host "[Hakimi] 已创建桌面一键主题快捷方式: $DesktopLnk" -ForegroundColor Green
Write-Host "[Hakimi] 正在立即启动后台服务..." -ForegroundColor Cyan
& (Join-Path $ScriptDir "start-windows.ps1") -CompanionOnly
