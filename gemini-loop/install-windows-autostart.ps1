param(
  [switch]$WithShortcut,
  [switch]$ShortcutOnly,
  [switch]$NoPause
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Test-LaunchedByExplorer {
  if ($NoPause -or -not [Environment]::UserInteractive) { return $false }
  try {
    if ([Console]::IsInputRedirected) { return $false }
    $me = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $PID) -ErrorAction SilentlyContinue
    if (-not $me -or -not $me.ParentProcessId) { return $false }
    $parent = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $me.ParentProcessId) -ErrorAction SilentlyContinue
    return ($parent -and $parent.Name -ieq "explorer.exe")
  } catch {
    return $false
  }
}

$ShouldPauseOnExit = Test-LaunchedByExplorer
$ExitCode = 0

try {
  $ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
  $SilentVbs = Join-Path $ScriptDir "start-windows-silent.vbs"
  if (-not (Test-Path -LiteralPath $SilentVbs -PathType Leaf)) {
    throw "未找到静默启动脚本: $SilentVbs"
  }

  # Clear Mark-of-the-Web (Zone.Identifier) on extracted GitHub release scripts so wscript/PowerShell won't silently block them.
  try {
    Get-ChildItem -LiteralPath $ScriptDir -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Extension -in @(".ps1", ".vbs", ".bat", ".mjs", ".js", ".cs") } |
      ForEach-Object {
        try { Unblock-File -LiteralPath $_.FullName -ErrorAction SilentlyContinue } catch {}
      }
  } catch {}

  $WscriptExe = Join-Path $env:SystemRoot "System32\wscript.exe"
  if (-not (Test-Path -LiteralPath $WscriptExe -PathType Leaf)) {
    $WscriptExe = "wscript.exe"
  }
  $Wsh = New-Object -ComObject WScript.Shell

  $StartupDir = [Environment]::GetFolderPath("Startup")
  if ([string]::IsNullOrWhiteSpace($StartupDir)) {
    throw "无法获取 Windows 启动目录 (Startup)。"
  }
  if (-not (Test-Path -LiteralPath $StartupDir -PathType Container)) {
    New-Item -ItemType Directory -Path $StartupDir -Force | Out-Null
  }
  $StartupLnk = Join-Path $StartupDir "Antigravity Hakimi Theme.lnk"
  $RunRegPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
  $RunRegName = "AntigravityHakimiTheme"
  $TaskName = "AntigravityHakimiTheme"
  $StartPs1 = Join-Path $ScriptDir "start-windows.ps1"
  $PsExe = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  if (-not (Test-Path -LiteralPath $PsExe -PathType Leaf)) {
    $PsExe = "powershell.exe"
  }
  $PsCompanionArgs = "-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$StartPs1`" -CompanionOnly"
  $RunRegCmd = "`"$PsExe`" $PsCompanionArgs"

  # 1. Windows Autostart (Triple-layer resilience: Per-User Logon Scheduled Task + HKCU Run + Startup .lnk)
  #    On Windows 11 with security/startup managers or VBS restrictions, Startup folder .lnk alone may be skipped at boot.
  #    loop-companion's single-instance port lock guarantees zero duplicate processes even when multiple triggers fire.
  if ($ShortcutOnly) {
    if (Test-Path -LiteralPath $StartupLnk) {
      Remove-Item -LiteralPath $StartupLnk -Force -ErrorAction SilentlyContinue
      Write-Host "[Hakimi] 已移除开机自启快捷方式（按需启动模式）" -ForegroundColor Yellow
    }
    try {
      if (Get-ItemProperty -Path $RunRegPath -Name $RunRegName -ErrorAction SilentlyContinue) {
        Remove-ItemProperty -Path $RunRegPath -Name $RunRegName -ErrorAction SilentlyContinue
        Write-Host "[Hakimi] 已移除 HKCU Run 注册表自启项" -ForegroundColor Yellow
      }
    } catch {}
    try {
      if (Get-Command Unregister-ScheduledTask -ErrorAction SilentlyContinue) {
        if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
          Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
          Write-Host "[Hakimi] 已移除计划任务开机自启 ($TaskName)" -ForegroundColor Yellow
        }
      } else {
        & schtasks.exe /Delete /TN $TaskName /F 2>$null | Out-Null
      }
    } catch {}
  } else {
    $installedCount = 0
    # Layer A: HKCU Run Registry (direct hidden PowerShell, immune to Startup folder skip & VBS deprecation)
    try {
      if (-not (Test-Path -LiteralPath $RunRegPath)) {
        New-Item -Path $RunRegPath -Force | Out-Null
      }
      Set-ItemProperty -Path $RunRegPath -Name $RunRegName -Value $RunRegCmd
      $installedCount++
      Write-Host "[Hakimi] 已注册 HKCU Run 开机自启: $RunRegName" -ForegroundColor Green
    } catch {
      Write-Host ("[Hakimi] 提示: 注册 HKCU Run 自启失败: " + $_.Exception.Message) -ForegroundColor Yellow
    }

    # Layer B: Per-user Windows Task Scheduler AtLogOn task (most reliable on Win11 24H2+ / 360 / optimizer setups)
    try {
      if (Get-Command Register-ScheduledTask -ErrorAction SilentlyContinue) {
        $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
        $action = New-ScheduledTaskAction -Execute $PsExe -Argument $PsCompanionArgs -WorkingDirectory $ScriptDir
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
        $principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
        $settings = New-ScheduledTaskSettingsSet -Hidden -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
        Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description "Antigravity Hakimi Theme & Pet Companion" -Force -ErrorAction Stop | Out-Null
        $installedCount++
        Write-Host "[Hakimi] 已注册计划任务开机自启 (AtLogOn): $TaskName" -ForegroundColor Green
      }
    } catch {
      Write-Host ("[Hakimi] 提示: 注册计划任务自启跳过: " + $_.Exception.Message) -ForegroundColor Yellow
    }

    # Layer C: Legacy Startup folder shortcut (Task Manager visibility & fallback)
    try {
      $sc1 = $Wsh.CreateShortcut($StartupLnk)
      $sc1.TargetPath = $WscriptExe
      $sc1.Arguments = "//B //Nologo `"$SilentVbs`" -CompanionOnly"
      $sc1.WorkingDirectory = $ScriptDir
      $sc1.Description = "Antigravity Hakimi Theme & Pet Companion"
      $sc1.Save()
      if (Test-Path -LiteralPath $StartupLnk -PathType Leaf) {
        $installedCount++
        Write-Host "[Hakimi] 已安装 Windows 启动目录快捷方式: $StartupLnk" -ForegroundColor Green
      }
    } catch {
      Write-Host ("[Hakimi] 提示: 写入启动目录快捷方式失败 ($StartupLnk): " + $_.Exception.Message) -ForegroundColor Yellow
    }

    if ($installedCount -eq 0) {
      throw "所有 Windows 开机自启方式均写入失败。如安装了 360 / 火绒 / Windows Defender 受控文件夹保护，请放行后重试。"
    }
  }

  # 2. Desktop shortcut policy (parity with macOS single-icon mode):
  #    Default autostart mode avoids creating a second duplicate Antigravity icon on Desktop
  #    and cleans up any legacy duplicate "Antigravity (哈基米主题).lnk" shortcut.
  #    Clicking the original Antigravity icon auto-attaches the theme via loop-companion's autoAttachTheme watchdog.
  $DesktopDirs = New-Object System.Collections.Generic.List[string]
  $primaryDesktop = [Environment]::GetFolderPath("Desktop")
  if (-not [string]::IsNullOrWhiteSpace($primaryDesktop)) { $DesktopDirs.Add($primaryDesktop) }
  $fallbackDesktop = Join-Path $env:USERPROFILE "Desktop"
  if (-not [string]::IsNullOrWhiteSpace($fallbackDesktop) -and -not ($DesktopDirs -contains $fallbackDesktop)) {
    $DesktopDirs.Add($fallbackDesktop)
  }

  $CreateDesktopShortcut = $ShortcutOnly -or $WithShortcut
  if ($CreateDesktopShortcut) {
    $DesktopDir = if ($DesktopDirs.Count -gt 0) { $DesktopDirs[0] } else { $fallbackDesktop }
    if (-not (Test-Path -LiteralPath $DesktopDir -PathType Container)) {
      throw "未找到桌面目录: $DesktopDir"
    }
    $DesktopLnk = Join-Path $DesktopDir "Antigravity (哈基米主题).lnk"
    try {
      $sc2 = $Wsh.CreateShortcut($DesktopLnk)
      $sc2.TargetPath = $WscriptExe
      $sc2.Arguments = "//B //Nologo `"$SilentVbs`""
      $sc2.WorkingDirectory = $ScriptDir
      $sc2.Description = "一键同时启动 Antigravity、4K 动态壁纸与哈基米桌宠"

      # Use Antigravity.exe icon if installed in standard path or ANTIGRAVITY_BIN
      $IconCandidates = @(
        $env:ANTIGRAVITY_BIN,
        ([Environment]::GetEnvironmentVariable("ANTIGRAVITY_BIN", "User")),
        (Join-Path $env:LOCALAPPDATA "Programs\Antigravity\Antigravity.exe"),
        (Join-Path $env:LOCALAPPDATA "Antigravity\Antigravity.exe"),
        (Join-Path $env:ProgramFiles "Antigravity\Antigravity.exe")
      )
      foreach ($cand in $IconCandidates) {
        if ($cand -and (Test-Path -LiteralPath $cand -PathType Leaf)) {
          $sc2.IconLocation = "$cand,0"
          break
        }
      }
      $sc2.Save()
      Write-Host "[Hakimi] 已创建桌面一键主题快捷方式: $DesktopLnk" -ForegroundColor Green
    } catch {
      throw "创建桌面快捷方式失败 ($DesktopLnk): $($_.Exception.Message)`n如开启了安全软件桌面保护，请放行后重试。"
    }
  } else {
    # Single-icon default: clean up legacy duplicate shortcut so Desktop only keeps the native Antigravity icon.
    foreach ($dir in $DesktopDirs) {
      $legacyDesktopLnk = Join-Path $dir "Antigravity (哈基米主题).lnk"
      if (Test-Path -LiteralPath $legacyDesktopLnk -PathType Leaf) {
        try {
          Remove-Item -LiteralPath $legacyDesktopLnk -Force
          Write-Host "[Hakimi] 已清理旧版重复桌面图标: $legacyDesktopLnk" -ForegroundColor Yellow
        } catch {
          Write-Host "[Hakimi] 提示: 未能自动删除旧桌面图标 ($legacyDesktopLnk)，可手动删除。" -ForegroundColor Yellow
        }
      }
    }
  }

  if ($ShortcutOnly) {
    Write-Host "[Hakimi] 完成！已配置为无开机自启、按需启动模式：双击桌面快捷方式即可同时启动 Antigravity 与哈基米主题（建议在桌宠设置中开启「随 Antigravity 退出自动关闭」）。" -ForegroundColor Cyan
  } else {
    Write-Host "[Hakimi] 正在立即启动后台服务..." -ForegroundColor Cyan
    $global:LASTEXITCODE = 0
    & (Join-Path $ScriptDir "start-windows.ps1") -CompanionOnly
    if ($LASTEXITCODE -ne 0) {
      throw "后台服务启动失败（退出码 $LASTEXITCODE），请确认已安装 Node.js 22+ 并查看 companion.err.log。"
    }
    if ($WithShortcut) {
      Write-Host "[Hakimi] 完成！已安装开机静默自启并创建桌面主题快捷方式。" -ForegroundColor Cyan
    } else {
      Write-Host "[Hakimi] 完成！以后直接点击原版 Antigravity 图标启动即可，后台会自动挂载 4K 动态主题与哈基米桌宠（不会在桌面产生重复图标）。" -ForegroundColor Cyan
    }
  }
} catch {
  $ExitCode = 1
  Write-Host ("[ERROR] " + $_.Exception.Message) -ForegroundColor Red
} finally {
  if ($ShouldPauseOnExit) {
    Write-Host ""
    try { Read-Host "按回车键关闭窗口" | Out-Null } catch {}
  }
}

exit $ExitCode
