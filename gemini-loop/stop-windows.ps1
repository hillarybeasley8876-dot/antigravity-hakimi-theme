param(
  [switch]$PetOnly,
  [switch]$RestoreHiddenAgy,
  [ValidateRange(1, 65535)][int]$Port = 19829,
  [ValidateSet("stop-windows-bat", "script-restart", "uninstall")][string]$Reason = "stop-windows-bat"
)

$ErrorActionPreference = "Stop"
$CompanionJs = Join-Path $PSScriptRoot "loop-companion.mjs"
$PetExe = Join-Path $PSScriptRoot "floating-pet-win.exe"

function Restore-TrayHiddenAntigravityWindows {
  try {
    $agyProcs = @(Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue)
    if ($agyProcs.Count -eq 0) { return }
    $pidSet = New-Object 'System.Collections.Generic.HashSet[uint32]'
    foreach ($p in $agyProcs) { [void]$pidSet.Add([uint32]$p.Id) }
    if (-not ('HakimiTrayWindowRescuer' -as [type])) {
      Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class HakimiTrayWindowRescuer {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", EntryPoint="GetWindowTextLengthW", CharSet=CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", EntryPoint="GetClassNameW", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  public static int RestoreHidden(HashSet<uint> pids) {
    int count = 0;
    EnumWindows(delegate(IntPtr h, IntPtr lp) {
      try {
        if (IsWindowVisible(h)) return true;
        if (GetWindow(h, 4) != IntPtr.Zero) return true;
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        if (!pids.Contains(pid)) return true;
        if (GetWindowTextLength(h) <= 0) return true;
        var cls = new StringBuilder(64);
        if (GetClassName(h, cls, cls.Capacity) <= 0) return true;
        if (!string.Equals(cls.ToString(), "Chrome_WidgetWin_1", StringComparison.OrdinalIgnoreCase)) return true;
        ShowWindow(h, 5); // SW_SHOW
        if (IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE
        count++;
      } catch {}
      return true;
    }, IntPtr.Zero);
    return count;
  }
}
"@ -ErrorAction Stop
    }
    $restored = [HakimiTrayWindowRescuer]::RestoreHidden($pidSet)
    if ($restored -gt 0) {
      Write-Host "Restored tray-hidden Antigravity window(s): $restored"
    }
  } catch {}
}

function Test-HakimiProcess($proc) {
  $cmd = ([string]$proc.CommandLine).Replace('/', '\')
  if ($proc.Name -eq "floating-pet-win.exe") {
    if ($proc.ExecutablePath -ne $PetExe) { return $false }
    if (-not $PetOnly) { return $true }
    return ($cmd -match ('(?:^|\s)"?--port"?\s+"?' + $Port + '"?(?:\s|$)'))
  }
  # Match the script argument itself. Editors, diagnostic commands and other installs
  # can all mention loop-companion.mjs elsewhere in their command line.
  if ($PetOnly -or $proc.Name -ne "node.exe") { return $false }
  return ($cmd -match ('^\s*(?:"[^"]+"|[^\s"]+)\s+(?:--\s+)?"?' +
    [regex]::Escape($CompanionJs) + '"?(?:\s|$)'))
}

function Stop-HakimiProcess([string]$name) {
  foreach ($proc in Get-CimInstance Win32_Process -Filter "Name='$name'") {
    if (-not (Test-HakimiProcess $proc)) { continue }
    $target = Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue
    if (-not $target -or $target.ProcessName + ".exe" -ne $name) { continue }
    try {
      Stop-Process -InputObject $target -Force
      if (-not $target.WaitForExit(2000)) { throw "Timed out stopping PID=$($target.Id)" }
      Write-Host "Stopped Hakimi $name PID=$($target.Id)"
    } catch {
      if (-not $target.HasExited) { throw }
    } finally {
      $target.Dispose()
    }
  }
}

$shouldRestoreHidden = $RestoreHiddenAgy -or (-not $PetOnly -and $Reason -ne "script-restart")
if ($shouldRestoreHidden) {
  Restore-TrayHiddenAntigravityWindows
}
if (-not $PetOnly) {
  # Stop the parent first so its watcher cannot respawn the pet mid-shutdown.
  $marker = @{ ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); reason = $Reason }
  [IO.File]::WriteAllText((Join-Path $PSScriptRoot ".companion-shutdown"),
    ($marker | ConvertTo-Json -Compress) + "`n", [Text.UTF8Encoding]::new($false))
  Stop-HakimiProcess "node.exe"
}
Stop-HakimiProcess "floating-pet-win.exe"
