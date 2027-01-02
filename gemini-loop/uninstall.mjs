#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { execFileSync, spawn } from "node:child_process";

const IS_MAC = process.platform === "darwin";
const IS_WIN = process.platform === "win32";
const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const THEME_ROOT = path.resolve(BASE_DIR, "..");

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has("--dry-run");
const AUTO_YES = args.has("--yes") || args.has("-y");
let PURGE = args.has("--purge");
const KEEP_FILES = args.has("--keep-files");
const knownFlags = new Set(["--dry-run", "--yes", "-y", "--purge", "--keep-files", "--help", "-h"]);
const invalidArgs = (PURGE && KEEP_FILES) || [...args].some(arg => !knownFlags.has(arg));
if (invalidArgs || args.has("--help") || args.has("-h")) {
  console.log("Usage: node uninstall.mjs [--keep-files | --purge] [--dry-run] [--yes | -y]");
  process.exit(invalidArgs ? 1 : 0);
}

function log(msg) {
  console.log(`[Hakimi Uninstall] ${msg}`);
}

function isSafeThemeRoot(dir) {
  try {
    const resolved = fs.realpathSync.native(dir);
    const home = fs.realpathSync.native(os.homedir());
    if (resolved === home || home.startsWith(resolved + path.sep) || resolved === path.parse(resolved).root) return false;
    const marker = path.join(resolved, "gemini-loop", "loop-companion.mjs");
    return fs.statSync(marker).isFile() && path.dirname(marker) === fs.realpathSync.native(BASE_DIR);
  } catch {
    return false;
  }
}

function getDevToolsPortFiles() {
  if (IS_MAC) {
    return [path.join(os.homedir(), "Library", "Application Support", "Antigravity", "DevToolsActivePort")];
  }
  if (IS_WIN) {
    const list = [];
    if (process.env.APPDATA) list.push(path.join(process.env.APPDATA, "Antigravity", "DevToolsActivePort"));
    if (process.env.LOCALAPPDATA) list.push(path.join(process.env.LOCALAPPDATA, "Antigravity", "DevToolsActivePort"));
    return list;
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return [path.join(xdg, "Antigravity", "DevToolsActivePort")];
}

async function cleanupDomViaCompanion() {
  if (DRY_RUN) {
    log("[dry-run] Would POST /api/cleanup-dom to restore live Antigravity UI");
    return true;
  }
  try {
    // Keep file/shortcut cleanup available even during an incomplete upgrade.
    const { companionPort, probeCompanion } = await import("./companion-http.mjs");
    const port = companionPort();
    if (!await probeCompanion(port)) return false;
    const res = await fetch(`http://127.0.0.1:${port}/api/cleanup-dom`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(2500),
      redirect: "error",
    });
    if (res.ok && (await res.json())?.ok === true) {
      log("Restored live Antigravity UI via companion service.");
      return true;
    }
  } catch {}
  return false;
}

async function cleanupDomViaDirectCdp() {
  if (DRY_RUN) {
    log("[dry-run] Would check DevToolsActivePort to run __geminiHakimiLoopCleanup()");
    return 0;
  }
  if (typeof globalThis.WebSocket !== "function" || typeof globalThis.fetch !== "function") return 0;
  let cleaned = 0;
  for (const pFile of getDevToolsPortFiles()) {
    try {
      if (!fs.existsSync(pFile)) continue;
      const port = Number(fs.readFileSync(pFile, "utf8").trim().split(/\r?\n/)[0]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
      const { listTargets, cdpSend } = await import("./companion-cdp.mjs");
      const pages = await listTargets(port);
      for (const page of pages || []) {
        if (page.type !== "page" || !page.webSocketDebuggerUrl) continue;
        try {
          const [reply] = await cdpSend(page.webSocketDebuggerUrl, [{
            method: "Runtime.evaluate",
            params: {
              returnByValue: true,
              expression: `if (typeof window.__geminiHakimiLoopCleanup === "function") { window.__geminiHakimiLoopCleanup(); "ok"; } else { "none"; }`,
            },
          }]);
          if (reply?.result?.result?.value === "ok") cleaned += 1;
        } catch {}
      }
    } catch {}
  }
  if (cleaned > 0) log(`Restored ${cleaned} live Antigravity window(s) directly via CDP.`);
  return cleaned;
}

function removeAutostartArtifacts() {
  if (IS_MAC) {
    const laDir = path.join(os.homedir(), "Library", "LaunchAgents");
    if (fs.existsSync(laDir)) {
      const uid = typeof process.getuid === "function" ? process.getuid() : 501;
      for (const name of fs.readdirSync(laDir)) {
        if (!name.endsWith(".plist")) continue;
        const full = path.join(laDir, name);
        let match = /hakimi/i.test(name);
        if (!match) {
          try {
            const raw = fs.readFileSync(full, "utf8");
            if (/loop-companion\.mjs|floating-pet\.js/i.test(raw)) match = true;
          } catch {}
        }
        if (!match) continue;
        if (DRY_RUN) {
          log(`[dry-run] Would unload & remove macOS LaunchAgent: ${full}`);
          continue;
        }
        try {
          execFileSync("/bin/launchctl", ["bootout", `gui/${uid}`, full], { stdio: "ignore" });
        } catch {}
        try {
          fs.unlinkSync(full);
          log(`Removed macOS LaunchAgent: ${name}`);
        } catch {}
      }
    }
    for (const appDir of ["/Applications", path.join(os.homedir(), "Applications")]) {
      const appPath = path.join(appDir, "Antigravity (哈基米).app");
      if (!fs.existsSync(appPath)) continue;
      if (DRY_RUN) {
        log(`[dry-run] Would remove macOS launcher app: ${appPath}`);
        continue;
      }
      try {
        fs.rmSync(appPath, { recursive: true, force: true });
        log(`Removed macOS launcher app: ${appPath}`);
      } catch {}
    }
    return;
  }

  if (IS_WIN) {
    const targets = new Set();
    if (process.env.APPDATA) {
      targets.add(path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Antigravity Hakimi Theme.lnk"));
    }
    targets.add(path.join(os.homedir(), "Desktop", "Antigravity (哈基米主题).lnk"));
    try {
      const out = execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Write-Output ([Environment]::GetFolderPath('Startup')); Write-Output ([Environment]::GetFolderPath('Desktop'))",
        ],
        { encoding: "utf8", windowsHide: true, timeout: 4000 }
      );
      const [startupDir, desktopDir] = out.trim().split(/\r?\n/).map((s) => s.trim());
      if (startupDir) targets.add(path.join(startupDir, "Antigravity Hakimi Theme.lnk"));
      if (desktopDir) targets.add(path.join(desktopDir, "Antigravity (哈基米主题).lnk"));
    } catch {}
    for (const lnk of targets) {
      if (!fs.existsSync(lnk)) continue;
      if (DRY_RUN) {
        log(`[dry-run] Would remove Windows shortcut: ${lnk}`);
        continue;
      }
      try {
        fs.unlinkSync(lnk);
        log(`Removed Windows shortcut: ${lnk}`);
      } catch {}
    }
    if (DRY_RUN) {
      log("[dry-run] Would remove Windows HKCU Run entry & Scheduled Task: AntigravityHakimiTheme");
    } else {
      try {
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "$p='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; if (Get-ItemProperty -Path $p -Name 'AntigravityHakimiTheme' -ErrorAction SilentlyContinue) { Remove-ItemProperty -Path $p -Name 'AntigravityHakimiTheme' -ErrorAction SilentlyContinue }; if (Get-Command Unregister-ScheduledTask -ErrorAction SilentlyContinue) { if (Get-ScheduledTask -TaskName 'AntigravityHakimiTheme' -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName 'AntigravityHakimiTheme' -Confirm:$false -ErrorAction SilentlyContinue } } else { & schtasks.exe /Delete /TN 'AntigravityHakimiTheme' /F 2>$null | Out-Null }",
          ],
          { windowsHide: true, timeout: 6000, stdio: "ignore" }
        );
        log("Removed Windows HKCU Run entry & Scheduled Task: AntigravityHakimiTheme");
      } catch {}
    }
    return;
  }

  // Linux autostart entries
  const autoDir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "autostart");
  if (fs.existsSync(autoDir)) {
    for (const name of fs.readdirSync(autoDir)) {
      if (!/hakimi/i.test(name) || !name.endsWith(".desktop")) continue;
      const full = path.join(autoDir, name);
      if (DRY_RUN) {
        log(`[dry-run] Would remove Linux autostart: ${full}`);
        continue;
      }
      try {
        fs.unlinkSync(full);
        log(`Removed Linux autostart: ${full}`);
      } catch {}
    }
  }
}

function stopRunningProcesses() {
  if (DRY_RUN) {
    log("[dry-run] Would stop running floating-pet & loop-companion processes.");
    return;
  }
  if (IS_WIN) {
    const stopScript = path.join(BASE_DIR, "stop-windows.ps1");
    const options = { cwd: BASE_DIR, windowsHide: true, timeout: 15000 };
    if (fs.existsSync(stopScript)) {
      execFileSync("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
        "-File", stopScript, "-Reason", "uninstall",
      ], options);
    } else {
      execFileSync("cmd.exe", ["/d", "/c", "stop-windows.bat"], options);
    }
    log("Stopped Windows Hakimi background processes.");
    return;
  }

  // macOS / Linux
  try {
    const psBin = IS_MAC ? "/bin/ps" : "ps";
    const psArgs = IS_MAC ? ["-awwx", "-o", "pid=,command="] : ["-axww", "-o", "pid=,args="];
    const loopPath = path.join(BASE_DIR, "loop-companion.mjs");
    const petPath = path.join(BASE_DIR, "floating-pet.js");
    const out = execFileSync(psBin, psArgs, { encoding: "utf8" });
    for (const line of out.split("\n")) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (!m) continue;
      const pid = Number(m[1]);
      const cmd = m[2];
      if (!pid || pid === process.pid) continue;
      const isCompanion =
        /(?:^|\/)node(?:js)?\s/.test(cmd) &&
        (cmd.includes(" " + loopPath) && (cmd.endsWith(" " + loopPath) || cmd.includes(" " + loopPath + " ")));
      const isMacPet = IS_MAC && cmd === "/usr/bin/osascript -l JavaScript " + petPath;
      if (isCompanion || isMacPet) {
        try {
          process.kill(pid, "SIGTERM");
          log(`Stopped process PID=${pid}`);
        } catch {}
      }
    }
  } catch {}
}

function cleanCachesAndTemp() {
  const toRemove = [];
  if (IS_WIN) {
    if (process.env.LOCALAPPDATA) toRemove.push(path.join(process.env.LOCALAPPDATA, "AntigravityHakimiPet"));
    toRemove.push(path.join(BASE_DIR, "floating-pet-win.exe"));
    toRemove.push(path.join(BASE_DIR, ".floating-pet-win.sha256"));
  }
  toRemove.push(path.join(BASE_DIR, "floating-pet.pid"));
  // Keep the shutdown marker for any watchdog already in flight. The next
  // successful manual start retires it, or --purge removes the whole tree.

  // A second installation may currently be staging its own update.
  try {
    const tmpDir = os.tmpdir();
    for (const entry of fs.readdirSync(tmpDir)) {
      if (!/^hakimi-update-[a-zA-Z0-9]{6}$/.test(entry)) continue;
      const target = path.join(tmpDir, entry);
      const info = fs.lstatSync(target, { throwIfNoEntry: false });
      if (info?.isDirectory() && Date.now() - info.mtimeMs > 86400000) toRemove.push(target);
    }
  } catch {}

  for (const target of toRemove) {
    if (!fs.existsSync(target)) continue;
    if (DRY_RUN) {
      log(`[dry-run] Would remove cache/temp: ${target}`);
      continue;
    }
    try {
      fs.rmSync(target, { recursive: true, force: true });
      log(`Cleaned: ${target}`);
    } catch {}
  }
}

async function schedulePurgeThemeRoot() {
  if (!isSafeThemeRoot(THEME_ROOT)) {
    throw new Error(`Safety guard refused to delete unexpected path: ${THEME_ROOT}`);
  }
  if (DRY_RUN) {
    log(`[dry-run] Would remove entire theme directory: ${THEME_ROOT}`);
    return;
  }
  // Pass the path as a literal argument. Recheck directory identity after the
  // delay, since a replacement installation must never be purged.
  const root = fs.realpathSync.native(THEME_ROOT);
  const id = fs.statSync(root, { bigint: true }).ino.toString();
  const cleanup = `
    const fs = require("node:fs"), path = require("node:path");
    const [root, id] = process.argv.slice(1);
    setTimeout(() => {
      if (fs.realpathSync.native(root) !== root || fs.statSync(root, { bigint: true }).ino.toString() !== id) return;
      if (!fs.statSync(path.join(root, "gemini-loop", "loop-companion.mjs")).isFile()) return;
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
    }, 1000);
  `;
  const child = spawn(process.execPath, ["-e", cleanup, "--", root, id], {
    cwd: path.dirname(root), detached: true, stdio: "ignore", windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", resolve);
  });
  child.unref();
  log(`Scheduled full directory removal: ${THEME_ROOT}`);
}

async function promptModeIfInteractive() {
  if (AUTO_YES || DRY_RUN || PURGE || KEEP_FILES || !process.stdin.isTTY) return true;
  console.log("");
  console.log("==================================================");
  console.log("  Antigravity 哈基米主题与桌宠 · 卸载工具");
  console.log(`  当前目录: ${THEME_ROOT}`);
  console.log("==================================================");
  console.log("  [1] 还原 Antigravity 原生界面并移除自启（保留本地文件，推荐）");
  console.log("  [2] 彻底卸载（还原原生 + 移除自启与缓存 + 删除整个主题目录）");
  console.log("  [0] 取消退出");
  console.log("");

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((resolve) => rl.question(q, resolve));
  try {
    const ans = (await ask("请选择 [1 / 2 / 0] (默认 1): ")).trim() || "1";
    if (ans !== "1" && ans !== "2") {
      log("已取消卸载。");
      return false;
    }
    if (ans === "2") {
      const confirm = (await ask(`确认删除整个目录 "${THEME_ROOT}" 吗？输入 YES 确认: `)).trim();
      if (confirm !== "YES") {
        log("未输入 YES，已取消删除目录。");
        return false;
      }
      PURGE = true;
    }
    return true;
  } finally {
    rl.close();
  }
}

async function main() {
  const proceed = await promptModeIfInteractive();
  if (!proceed) return;

  log(`开始卸载 (${DRY_RUN ? "DRY-RUN" : PURGE ? "彻底卸载 PURGE" : "还原并停止服务 KEEP-FILES"})...`);
  const cleanedByCompanion = await cleanupDomViaCompanion();
  if (!cleanedByCompanion) {
    await cleanupDomViaDirectCdp();
  }
  removeAutostartArtifacts();
  stopRunningProcesses();
  // Wait briefly so Windows WebView2 file locks release before removing %LOCALAPPDATA%\AntigravityHakimiPet
  if (!DRY_RUN) await new Promise((r) => setTimeout(r, 600));
  cleanCachesAndTemp();
  if (PURGE) {
    await schedulePurgeThemeRoot();
  }
  log(
    DRY_RUN
      ? "模拟检查完成（未修改任何文件或进程）。"
      : PURGE
        ? "已安排在 1 秒后清理本地主题目录。"
        : "已停止所有后台服务、移除开机自启并将 Antigravity 还原为原生外观（本地主题文件已保留）。"
  );
}

main().catch((err) => {
  console.error("[Hakimi Uninstall] Error:", err?.message || err);
  process.exit(1);
});
