import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const IS_MAC = process.platform === "darwin";
const IS_WIN = process.platform === "win32";
const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOG_FILE = path.join(BASE_DIR, "relaunch.log");

function getAgyDataDirs() {
  const dirs = [];
  if (IS_MAC) {
    dirs.push(path.join(os.homedir(), "Library", "Application Support", "Antigravity"));
  } else if (IS_WIN) {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    dirs.push(path.join(appData, "Antigravity"));
    dirs.push(path.join(localAppData, "Antigravity"));
  } else {
    const cfg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
    dirs.push(path.join(cfg, "Antigravity"));
  }
  return [...new Set(dirs)];
}

const AGY_DATA_DIRS = getAgyDataDirs();

function log(msg) {
  const ts = new Date().toISOString().replace("T", " ").slice(0, 19);
  try {
    fs.appendFileSync(LOG_FILE, `[${ts}] ${msg}\n`);
  } catch {}
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function detectWindowsRunningExe() {
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; (Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1).Path",
      ],
      { windowsHide: true, timeout: 4000 }
    );
    const p = stdout.trim();
    if (p && fs.existsSync(p)) return p;
  } catch {}
  return "";
}

async function resolveAgyBinary() {
  if (process.env.ANTIGRAVITY_BIN && fs.existsSync(process.env.ANTIGRAVITY_BIN)) {
    return process.env.ANTIGRAVITY_BIN;
  }

  if (IS_MAC) {
    const candidates = [
      "/Applications/Antigravity.app/Contents/MacOS/Antigravity",
      path.join(os.homedir(), "Applications", "Antigravity.app", "Contents", "MacOS", "Antigravity"),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return candidates[0];
  }

  if (IS_WIN) {
    const running = await detectWindowsRunningExe();
    if (running) return running;

    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const programFiles = process.env.PROGRAMFILES || "C:\\Program Files";
    const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
    const candidates = [
      path.join(localAppData, "Programs", "Antigravity", "Antigravity.exe"),
      path.join(localAppData, "Antigravity", "Antigravity.exe"),
      path.join(programFiles, "Antigravity", "Antigravity.exe"),
      path.join(programFilesX86, "Antigravity", "Antigravity.exe"),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }

    // Fallback: search PATH or Windows Start Menu / Registry
    try {
      const { stdout } = await execFileAsync("where.exe", ["Antigravity.exe"], { windowsHide: true, timeout: 3000 });
      const first = stdout.trim().split(/\r?\n/)[0]?.trim();
      if (first && fs.existsSync(first)) return first;
    } catch {}
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; " +
            "$paths = @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'); " +
            "$app = Get-ItemProperty $paths -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*Antigravity*' } | Select-Object -First 1; " +
            "if ($app.DisplayIcon) { $p = ($app.DisplayIcon -split ',')[0].Trim('\"'); if (Test-Path $p) { Write-Output $p; exit } } " +
            "if ($app.InstallLocation) { $p = Join-Path $app.InstallLocation 'Antigravity.exe'; if (Test-Path $p) { Write-Output $p } }",
        ],
        { windowsHide: true, timeout: 5000 }
      );
      const regPath = stdout.trim().split(/\r?\n/)[0]?.trim();
      if (regPath && fs.existsSync(regPath)) return regPath;
    } catch {}
    return "";
  }

  // Linux fallback
  for (const c of ["/usr/bin/antigravity", "/usr/local/bin/antigravity", "/opt/Antigravity/antigravity"]) {
    if (fs.existsSync(c)) return c;
  }
  return "antigravity";
}

async function findRunningAgyPids(agyBin) {
  if (IS_WIN) {
    try {
      const { stdout } = await execFileAsync(
        "tasklist.exe",
        ["/FI", "IMAGENAME eq Antigravity.exe", "/NH"],
        { windowsHide: true, timeout: 3000 }
      );
      return /Antigravity\.exe/i.test(stdout) ? ["win"] : [];
    } catch {
      return [];
    }
  }
  try {
    const psBin = IS_MAC ? "/bin/ps" : "ps";
    const { stdout } = await execFileAsync(psBin, ["-ax", "-o", "pid=,command="], { timeout: 3000 });
    const hits = [];
    for (const line of stdout.split("\n")) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (!m) continue;
      const pid = m[1];
      const cmd = m[2];
      if (IS_MAC) {
        if (/\/Antigravity\.app\/Contents\/MacOS\/Antigravity(?:\s|$)/.test(cmd)) {
          hits.push({ pid, cmd, hasCdpFlag: /--remote-debugging-port=/.test(cmd) });
        }
      } else if (cmd.includes(agyBin) && !/--type=|relaunch-antigravity/.test(cmd)) {
        hits.push({ pid, cmd, hasCdpFlag: /--remote-debugging-port=/.test(cmd) });
      }
    }
    return hits;
  } catch {
    return [];
  }
}

async function isAgyRunning(agyBin) {
  const hits = await findRunningAgyPids(agyBin);
  return hits.length > 0;
}

async function quitAntigravity(agyBin) {
  if (IS_MAC) {
    try {
      await execFileAsync("/usr/bin/osascript", ["-e", 'tell application "Antigravity" to quit']);
    } catch (e) {
      log(`osascript quit note: ${e?.message || e}`);
    }
    for (let i = 0; i < 24; i++) {
      if (!(await isAgyRunning(agyBin))) break;
      await sleep(250);
    }
    if (await isAgyRunning(agyBin)) {
      log("Sending SIGTERM to remaining Antigravity process...");
      const rem = await findRunningAgyPids(agyBin);
      for (const p of rem) {
        try { process.kill(Number(p.pid), "SIGTERM"); } catch {}
      }
      for (let i = 0; i < 20; i++) {
        if (!(await isAgyRunning(agyBin))) break;
        await sleep(250);
      }
    }
    return;
  }

  if (IS_WIN) {
    if (await isAgyRunning(agyBin)) {
      try {
        await execFileAsync("taskkill.exe", ["/IM", "Antigravity.exe"], { windowsHide: true, timeout: 4000 });
      } catch (e) {
        log(`taskkill graceful note: ${e?.message || e}`);
      }
      for (let i = 0; i < 20; i++) {
        if (!(await isAgyRunning(agyBin))) break;
        await sleep(250);
      }
    }
    if (await isAgyRunning(agyBin)) {
      log("Force-closing remaining Antigravity.exe process tree...");
      try {
        await execFileAsync("taskkill.exe", ["/F", "/IM", "Antigravity.exe", "/T"], {
          windowsHide: true,
          timeout: 5000,
        });
      } catch {}
      for (let i = 0; i < 16; i++) {
        if (!(await isAgyRunning(agyBin))) break;
        await sleep(250);
      }
    }
    return;
  }

  try {
    await execFileAsync("pkill", ["-TERM", "-f", agyBin]);
  } catch {}
  for (let i = 0; i < 20; i++) {
    if (!(await isAgyRunning(agyBin))) break;
    await sleep(250);
  }
}

function hasAnyLockFile() {
  for (const dir of AGY_DATA_DIRS) {
    for (const name of ["SingletonLock", "lockfile"]) {
      try {
        fs.lstatSync(path.join(dir, name));
        return true;
      } catch {}
    }
  }
  return false;
}

function readDetectedPort() {
  for (const dir of AGY_DATA_DIRS) {
    const portFile = path.join(dir, "DevToolsActivePort");
    try {
      if (fs.existsSync(portFile)) {
        const line = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/)[0];
        if (line && /^\d+$/.test(line)) return { port: line, file: portFile };
      }
    } catch {}
  }
  return null;
}

async function isCdpPortAlive(port) {
  if (!port || typeof globalThis.fetch !== "function") return false;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1200);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: ctrl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(t);
  }
}

async function focusAntigravity(agyBin) {
  if (IS_MAC) {
    const appBundleMatch = agyBin.match(/^(.*\.app)(?:\/Contents\/MacOS\/[^/]+)?$/);
    const appBundle = appBundleMatch ? appBundleMatch[1] : "/Applications/Antigravity.app";
    try {
      await execFileAsync("/usr/bin/open", ["-a", appBundle], { timeout: 6000 });
    } catch {}
  }
}

async function main() {
  const smartMode = process.argv.includes("--smart");
  log(`Relaunch requested (platform=${process.platform}, node=${process.version}, smart=${smartMode})`);

  const agyBin = await resolveAgyBinary();
  if (!agyBin || (!IS_WIN && agyBin.startsWith("/") && !fs.existsSync(agyBin))) {
    const msg =
      "ERROR: Antigravity executable not found. Set ANTIGRAVITY_BIN env var to Antigravity.exe / Antigravity binary path.";
    log(msg);
    console.error(msg);
    process.exit(1);
  }
  log(`Resolved Antigravity binary: ${agyBin}`);

  const runningHits = await findRunningAgyPids(agyBin);
  const wasRunning = runningHits.length > 0;
  if (smartMode && wasRunning) {
    const existing = readDetectedPort();
    const portAlive = existing ? await isCdpPortAlive(existing.port) : false;
    const anyHasCdpFlag = runningHits.some((h) => h && typeof h === "object" && h.hasCdpFlag);
    let companionCdpOk = false;
    if (!portAlive && typeof globalThis.fetch === "function") {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 1000);
        const hr = await fetch(`http://127.0.0.1:${Number(process.env.HAKIMI_PORT) || 19829}/health`, { signal: ctrl.signal });
        clearTimeout(t);
        if (hr.ok) {
          const hj = await hr.json();
          companionCdpOk = Boolean(hj?.cdpConnected);
        }
      } catch {}
    }
    if (portAlive || companionCdpOk || anyHasCdpFlag) {
      log(
        `Smart launch: Antigravity already running with active CDP (port=${existing?.port || "cmdline"}, companion=${companionCdpOk}); focusing window.`
      );
      await focusAntigravity(agyBin);
      return;
    }
  }

  // 1 & 2. Gracefully quit Antigravity before relaunching with CDP flags (skip if not running!)
  if (wasRunning) {
    await quitAntigravity(agyBin);
    // 3. Wait for SingletonLock to clear
    for (let i = 0; i < 16; i++) {
      if (!hasAnyLockFile()) break;
      await sleep(250);
    }
  } else {
    log("Antigravity not running; performing direct cold launch with CDP flags.");
  }

  for (const dir of AGY_DATA_DIRS) {
    try {
      fs.unlinkSync(path.join(dir, "DevToolsActivePort"));
    } catch {}
  }

  // 4. Launch Antigravity with exact CDP flags (zero shell globbing!)
  // On macOS, MUST launch the .app bundle via LaunchServices (`/usr/bin/open -n -a ... --args`)
  // instead of directly spawning Contents/MacOS/Antigravity, otherwise macOS TCC attributes
  // Microphone/Camera/Screen permissions to `node` instead of Antigravity.app and silently
  // feeds all-zero PCM silence to every microphone inside Antigravity!
  const args = ["--remote-debugging-port=0", "--remote-allow-origins=*"];
  if (IS_MAC) {
    const appBundleMatch = agyBin.match(/^(.*\.app)(?:\/Contents\/MacOS\/[^/]+)?$/);
    const appBundle = appBundleMatch ? appBundleMatch[1] : "/Applications/Antigravity.app";
    await sleep(350);
    log(`Launching via LaunchServices: /usr/bin/open -n -a "${appBundle}" --args ${args.join(" ")}`);
    await execFileAsync("/usr/bin/open", ["-n", "-a", appBundle, "--args", ...args], {
      timeout: 12000,
      env: { ...process.env, HOME: os.homedir() },
    });
  } else {
    log(`Spawning ${agyBin} ${args.join(" ")}`);
    let errFd = null;
    try {
      if (!IS_WIN) errFd = fs.openSync(LOG_FILE, "a");
    } catch {}
    const child = spawn(agyBin, args, {
      detached: true,
      stdio: errFd !== null ? ["ignore", "ignore", errFd] : "ignore",
      windowsHide: false,
      env: IS_WIN ? { ...process.env } : { ...process.env, HOME: os.homedir() },
    });
    child.unref();
    if (errFd !== null) {
      try { fs.closeSync(errFd); } catch {}
    }
    log(`Spawned Antigravity PID=${child.pid}`);
  }

  // 5. Wait up to 12s for DevToolsActivePort
  for (let i = 0; i < 48; i++) {
    const found = readDetectedPort();
    if (found) {
      log(`SUCCESS: DevToolsActivePort ready on port ${found.port} (${found.file})`);
      return;
    }
    await sleep(250);
  }
  log("Warning: DevToolsActivePort not detected within 12s");
}

main().catch((err) => {
  log(`FATAL: ${err?.stack || err}`);
  process.exit(1);
});
