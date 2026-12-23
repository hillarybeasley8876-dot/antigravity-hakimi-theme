param(
  [switch]$CompanionOnly,
  [switch]$ForceRelaunch,
  [switch]$Restart
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CompanionJs = Join-Path $ScriptDir "loop-companion.mjs"
$RelaunchJs = Join-Path $ScriptDir "relaunch-antigravity-themed.mjs"
$OutLog = Join-Path $ScriptDir "companion.log"
$ErrLog = Join-Path $ScriptDir "companion.err.log"
$Port = if ([string]::IsNullOrWhiteSpace($env:HAKIMI_PORT)) { "19829" } else { $env:HAKIMI_PORT.Trim() }
if ($Port -notmatch '^0*[0-9]{1,5}$' -or [int]$Port -lt 1 -or [int]$Port -gt 65535) {
  throw "HAKIMI_PORT 必须为 1 到 65535 之间的整数。"
}
$env:HAKIMI_PORT = $Port = [string][int]$Port
$HealthUrl = "http://127.0.0.1:$Port/health"

# 1. Verify Node.js 22+ (refresh Machine+User PATH and check common Windows install locations for Startup/wscript shells)
$machPath = [Environment]::GetEnvironmentVariable("Path", "Machine")
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$mergedPath = (@($env:Path, $userPath, $machPath) | Where-Object { $_ }) -join ";"
if ($mergedPath) { $env:Path = $mergedPath }

$NodeBin = ""
$NodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
  $NodeCmd = Get-Command node -ErrorAction SilentlyContinue
}
if ($NodeCmd -and $NodeCmd.Source -and (Test-Path -LiteralPath $NodeCmd.Source)) {
  $NodeBin = $NodeCmd.Source
} else {
  $nodeCandidates = @(
    (Join-Path $env:ProgramFiles "nodejs\node.exe"),
    $(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} "nodejs\node.exe" }),
    (Join-Path $env:LOCALAPPDATA "Programs\nodejs\node.exe"),
    (Join-Path $env:LOCALAPPDATA "Programs\DevCLI\node\node.exe"),
    (Join-Path $env:USERPROFILE ".volta\bin\node.exe"),
    (Join-Path $env:APPDATA "nvm\current\node.exe"),
    (Join-Path $env:LOCALAPPDATA "fnm_multishells\node.exe")
  )
  foreach ($cand in $nodeCandidates) {
    if ($cand -and (Test-Path -LiteralPath $cand -PathType Leaf)) {
      $NodeBin = $cand
      break
    }
  }
}
if (-not $NodeBin) {
  $msg = "[ERROR] 未检测到 Node.js，请先安装 Node.js 22+ (https://nodejs.org)"
  Write-Host $msg -ForegroundColor Red
  try { Add-Content -LiteralPath $ErrLog -Value $msg -Encoding UTF8 } catch {}
  exit 1
}
$NodeVerRaw = ([string](& $NodeBin -v)).Trim()
if ($LASTEXITCODE -ne 0 -or $NodeVerRaw -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) {
  $msg = "[ERROR] 当前 Node.js 版本为 $NodeVerRaw，需要 Node.js 22+ 以支持内置 WebSocket (https://nodejs.org)"
  Write-Host $msg -ForegroundColor Red
  try { Add-Content -LiteralPath $ErrLog -Value $msg -Encoding UTF8 } catch {}
  exit 1
}

function Test-CompanionHealth($data) {
  return ($data -is [PSCustomObject] -and $data.ok -is [bool] -and $data.ok -and
    ($data.pid -is [int] -or $data.pid -is [long]) -and $data.pid -gt 0 -and
    $data.platform -eq "win32" -and $data.version -is [string] -and $data.version.Trim() -and
    $data.petHostMode -in @("embedded", "native") -and $data.cdpConnected -is [bool])
}

function Get-CompanionHealth {
  try {
    # Bypass Windows system/VPN proxy strictly for 127.0.0.1 health checks
    $req = [System.Net.HttpWebRequest]::Create($HealthUrl)
    $req.Method = "GET"
    $req.Timeout = 1800
    $req.ReadWriteTimeout = 1800
    $req.Proxy = $null
    $req.AllowAutoRedirect = $false
    $resp = $req.GetResponse()
    try {
      if ([int]$resp.StatusCode -ne 200 -or $resp.ContentLength -gt 32768) { return $null }
      $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
      try {
        $read = $sr.ReadToEndAsync()
        if (-not $read.Wait(1800)) { return $null }
        $data = ConvertFrom-Json -InputObject $read.Result
        if (Test-CompanionHealth $data) { return $data }
      } finally {
        $sr.Dispose()
      }
    } finally {
      $resp.Close()
    }
  } catch {}
  return $null
}

function Stop-HakimiCompanion {
  $stopScript = Join-Path $ScriptDir "stop-windows.ps1"
  if (Test-Path -LiteralPath $stopScript) {
    & $stopScript -Reason script-restart
    return
  }
  # Mixed-version installs can still have only the original standalone .bat.
  & (Join-Path $ScriptDir "stop-windows.bat")
  if ($LASTEXITCODE -ne 0) { throw "停止后台服务失败。" }
}

function Write-StartErrorLog([string]$message) {
  try {
    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    Add-Content -LiteralPath $ErrLog -Value "[$ts] [start-windows] $message" -Encoding UTF8
  } catch {}
}

function Start-CompanionDetached {
  param([switch]$ForceStartProcess)
  # Only the companion that successfully binds the port may clear the shutdown marker.
  if ($env:HAKIMI_WIN_WATCHDOG -eq "1") {
    $markerPath = Join-Path $ScriptDir ".companion-shutdown"
    $age = ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($markerPath)).TotalSeconds
    if ([Math]::Abs($age) -le 35) { exit 0 }
  }
  # Forward current session proxy/cert/Antigravity env vars across WMI Win32_Process.Create
  # (WmiPrvSE.exe otherwise drops all active shell/session proxy variables!)
  $forwardKeys = @(
    "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy",
    "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy",
    "AGY_PROXY_URL", "AGY_PROXY_STRICT_SSL", "AGY_CA_CERT",
    "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "ANTIGRAVITY_BIN", "HAKIMI_PORT",
    "PET_HOST_MODE", "HAKIMI_UPDATE_CHANNEL"
  )
  $envMap = @{}
  if ($env:HAKIMI_WIN_WATCHDOG -eq "1") { $envMap["HAKIMI_WIN_WATCHDOG"] = "1" }
  if ($env:HAKIMI_RESTART_PID) { $envMap["HAKIMI_RESTART_PID"] = $env:HAKIMI_RESTART_PID }
  foreach ($k in $forwardKeys) {
    $v = [Environment]::GetEnvironmentVariable($k, "Process")
    if (-not $v) { $v = [Environment]::GetEnvironmentVariable($k, "User") }
    if (-not $v) { $v = [Environment]::GetEnvironmentVariable($k, "Machine") }
    if ($v) { $envMap[$k] = [string]$v }
  }
  $envB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes(($envMap | ConvertTo-Json -Compress)))

  # Use Win32_Process.Create so loop-companion.mjs runs in WMI's process tree, completely outside
  # any parent Windows Job Object (survives terminal close, IDE task runner exit, or wrapper exit).
  $bootCode = "const fs=require('node:fs'),{spawn}=require('node:child_process');const open=p=>{try{return fs.openSync(p,'a')}catch{return 'ignore'}};const [js,out,err,cwd,b64]=process.argv.slice(1);const env={...process.env,...JSON.parse(Buffer.from(b64,'base64').toString('utf8'))};const c=spawn(process.execPath,[js],{cwd,env,detached:true,windowsHide:true,stdio:['ignore',open(out),open(err)]});c.once('error',e=>{try{fs.appendFileSync(err,String(e)+'\n')}catch{}process.exitCode=1});c.unref();"
  $bootArgs = '-e "' + $bootCode + '" "' + $CompanionJs + '" "' + $OutLog + '" "' + $ErrLog + '" "' + $ScriptDir + '" "' + $envB64 + '"'
  $cmdLine = '"' + $NodeBin + '" ' + $bootArgs
  if (-not $ForceStartProcess) {
    try {
      $startup = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly
      $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine = $cmdLine
        CurrentDirectory = $ScriptDir
        ProcessStartupInformation = $startup
      } -ErrorAction Stop
      if ($res -and $res.ReturnValue -eq 0) {
        return
      }
      Write-StartErrorLog ("WMI Win32_Process.Create returned code=" + ($res.ReturnValue))
    } catch {
      Write-StartErrorLog ("WMI Win32_Process.Create failed, falling back to Start-Process: " + $_.Exception.Message)
    }
  }

  # Reuse append-mode log handles when WMI is unavailable or still warming up right after Windows logon.
  Start-Process -FilePath $NodeBin `
    -ArgumentList $bootArgs `
    -WorkingDirectory $ScriptDir `
    -WindowStyle Hidden | Out-Null
}

try {
  if ($Restart) {
    Write-Host "[Hakimi] 正在重启主题与桌宠后台服务..." -ForegroundColor Cyan
    Stop-HakimiCompanion
  }

  # 2. Start loop-companion.mjs hidden in background if not running
  $Health = Get-CompanionHealth
  if (-not $Health) {
    Write-Host "[Hakimi] 启动主题与桌宠后台服务 (Node $NodeVerRaw)..." -ForegroundColor Cyan
    Start-CompanionDetached

    $retriedFallback = $false
    $startupTimer = [Diagnostics.Stopwatch]::StartNew()
    while ($startupTimer.ElapsedMilliseconds -lt 14000) {
      Start-Sleep -Milliseconds 250
      $Health = Get-CompanionHealth
      if ($Health) { break }
      if (-not $retriedFallback -and $startupTimer.ElapsedMilliseconds -ge 4500) {
        $retriedFallback = $true
        Write-StartErrorLog "Companion did not report healthy within 4.5s; retrying via Start-Process fallback."
        Start-CompanionDetached -ForceStartProcess
      }
    }
    if (-not $Health) {
      Write-StartErrorLog "后台服务启动超时（14s 内未响应 $HealthUrl）"
      Write-Host "[ERROR] 后台服务启动超时，请查看日志: $ErrLog" -ForegroundColor Red
      exit 1
    }
  }

  Write-Host ("[Hakimi] 服务就绪 v{0} | 模式: {1} | CDP: {2}" -f $Health.version, $Health.petHostMode, $Health.cdpConnected) -ForegroundColor Green

  if ($CompanionOnly) {
    exit 0
  }

  # 3. Smart-launch or force-relaunch Antigravity with live CDP check (never trust stale /health cdpConnected after a recent quit!)
  if ($ForceRelaunch) {
    Write-Host "[Hakimi] 正在以主题模式重启 Antigravity..." -ForegroundColor Cyan
    & $NodeBin $RelaunchJs
  } else {
    Write-Host "[Hakimi] 正在以主题模式启动/聚焦 Antigravity..." -ForegroundColor Cyan
    & $NodeBin $RelaunchJs --smart
  }
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[WARN] 未自动找到 Antigravity.exe，可设置环境变量 ANTIGRAVITY_BIN 指向其路径后重试。" -ForegroundColor Yellow
    exit $LASTEXITCODE
  }
  Write-Host "[Hakimi] 完成！主题壁纸与哈基米桌宠将在几秒内自动挂载。" -ForegroundColor Green
} catch {
  Write-StartErrorLog ("Unhandled startup error: " + $_.Exception.Message)
  Write-Host ("[ERROR] " + $_.Exception.Message) -ForegroundColor Red
  exit 1
}
