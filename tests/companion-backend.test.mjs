// node --test tests/companion-backend.test.mjs
import test from "node:test";
import "./companion-panel.cases.mjs";
import { splashCases } from "./companion-splash.cases.mjs";
import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import i18n from "../gemini-loop/i18n.js";
import { acceptStartup, readShutdownMarker, trimAppendLog } from "../gemini-loop/companion-lifecycle.mjs";
import { createEventStreamHub, localRequestUrl, probeCompanion } from "../gemini-loop/companion-http.mjs";
import { listTargets, cdpSend, cdpProbeAndMount } from "../gemini-loop/companion-cdp.mjs";
import {
  createTranscriptReader,
  createBrainDirResolver,
  sanitizeWslDistroName,
  sanitizeWslUserName,
  parseWslStateJson,
} from "../gemini-loop/companion-transcripts.mjs";
import { applyUpdateFromUrl, checkRemoteVersion, DEFAULT_REPO, compareVersions, copyTreeSafe, validateStagedUpdateTree } from "../gemini-loop/updater.mjs";

const source = fileURLToPath(new URL("../gemini-loop/", import.meta.url));
function temporary(t, beforeRemove) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "companion-test-"));
  t.after(async () => {
    await beforeRemove?.();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return dir;
}

async function listen(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return server;
}

async function unusedPort(t) {
  const reserved = await listen(t, (_, res) => res.end());
  const { port } = reserved.address();
  reserved.close();
  await once(reserved, "close");
  return port;
}

test("manual startup, watchdog, interrupted writes and restart ownership", t => {
  const file = path.join(temporary(t), ".companion-shutdown");
  const recent = { ts: Date.now(), reason: "update-restart", pid: 42 };
  fs.writeFileSync(file, JSON.stringify(recent));
  assert.equal(acceptStartup({ watchdog: true }, file), false);
  assert.equal(acceptStartup({ restartPid: 41 }, file), false);
  assert.equal(acceptStartup({ startedAt: recent.ts - 500 }, file), false);
  assert.equal(acceptStartup({ restartPid: 42 }, file), true);
  assert.equal(fs.existsSync(file), false);
  fs.writeFileSync(file, "{");
  assert.ok(readShutdownMarker(file));
  assert.equal(acceptStartup({ startedAt: Date.now() + 500 }, file), true);
  fs.writeFileSync(file, "1");
  fs.utimesSync(file, 1, 1);
  assert.equal(readShutdownMarker(file), null);
  assert.equal(acceptStartup({ watchdog: true }, file), true);
});

test("trim preserves the active append descriptor and UTF-8 tail", t => {
  const file = path.join(temporary(t), "companion.log");
  fs.writeFileSync(file, "多字节\n".repeat(500000) + "最后一行\n");
  const fd = fs.openSync(file, "a");
  try {
    trimAppendLog(file);
    fs.writeSync(fd, "after\n");
  } finally { fs.closeSync(fd); }
  assert.ok(fs.statSync(file).size < 270000);
  const tail = fs.readFileSync(file, "utf8");
  assert.ok(!tail.includes("�") && tail.endsWith("最后一行\nafter\n"));
});

test("SSE backpressure, errors and shutdown remove each subscription once", () => {
  const hub = createEventStreamHub();
  let drops = 0;
  const client = Object.assign(new EventEmitter(), { writableLength: 0, write(s) { this.data = s; },
    destroy() { this.emit("close"); } });
  hub.subscribe(client, () => drops++);
  hub.broadcast("work-state", { state: "idle" });
  assert.equal(client.data, 'event: work-state\ndata: {"state":"idle"}\n\n');
  client.writableLength = 300000;
  hub.broadcast("quota", {});
  client.emit("error", new Error("socket closed"));
  assert.equal(drops, 1);
  assert.equal(hub.size, 0);
  hub.close();
});

test("local policy distinguishes native, opaque workbench and cross-site requests", () => {
  const allow = (origin, url, host = "127.0.0.1:19829") =>
    localRequestUrl({ headers: { origin, host }, method: "GET", url }, 19829, "test-key");
  for (const origin of [undefined, "file://", "vscode-file://vscode-app", "http://localhost:3000"]) {
    assert.equal(allow(origin, "/health").pathname, "/health");
  }
  assert.ok(allow("null", "/api/events?workbenchKey=test-key"));
  assert.throws(() => allow("null", "/api/events"));
  assert.throws(() => allow(undefined, "//elsewhere/health"));
  assert.throws(() => allow(undefined, "/health", "localhost:10000"));
});

test("CDP list discovery coalesces concurrent requests and filters endpoints", async t => {
  let hits = 0;
  const server = await listen(t, (req, res) => {
    hits++;
    res.end(JSON.stringify(["ws://127.0.0.1:" + port, "ws://example.invalid:" + port, "ws://127.0.0.1:1"]
      .map(s => ({ webSocketDebuggerUrl: s + "/devtools/page/1" }))));
  });
  const { port } = server.address();
  const [a, b] = await Promise.all([listTargets(port), listTargets(port)]);
  assert.equal(hits, 1);
  assert.equal(a.length, 1);
  assert.equal(a, b);
  await listTargets(port);
  assert.equal(hits, 2);
});

test("CDP late, duplicate and out-of-order responses do not remount", async t => {
  let socket;
  class Socket extends EventTarget {
    sent = [];
    constructor() { super(); socket = this; queueMicrotask(() => this.dispatchEvent(new Event("open"))); }
    send(s) { this.sent.push(JSON.parse(s)); }
    close() { this.dispatchEvent(new Event("close")); }
    reply(id) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ id }) })); }
  }
  const original = globalThis.WebSocket;
  globalThis.WebSocket = Socket;
  t.after(() => { globalThis.WebSocket = original; });
  const batch = cdpSend("mock", [{ method: "first" }, { method: "second" }]);
  await Promise.resolve();
  socket.reply(2);
  socket.reply(1);
  assert.deepEqual((await batch).map(r => r.id), [1, 2]);
  const mount = cdpProbeAndMount("mock", "probe", () => ({ mount: true, script: "mount" }));
  await Promise.resolve();
  for (const id of [2, 1, 1, 2, 2]) socket.reply(id);
  assert.equal((await mount).mounted, true);
  assert.equal(socket.sent.length, 2);
  const interrupted = cdpSend("mock", [{ method: "third" }]);
  socket.close();
  await assert.rejects(interrupted, /closed/);
  assert.equal(socket.sent.length, 0);
});

test("transcript reads are shared and pick up new tail lines", async t => {
  const root = temporary(t);
  const dir = path.join(root, "session", ".system_generated", "logs");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "transcript.jsonl");
  fs.writeFileSync(file, '{"type":"USER_INPUT"}\n');
  const reader = createTranscriptReader(root);
  const [a, b] = await Promise.all([reader.latest(), reader.latest()]);
  assert.equal(a, b);
  assert.equal(a.entry.type, "USER_INPUT");
  assert.equal((await reader.today()).turns, 1);
  fs.appendFileSync(file, JSON.stringify({ type: "PLANNER_RESPONSE", text: "文".repeat(20000) }));
  assert.equal((await reader.latest()).entry.type, "PLANNER_RESPONSE");
});

test("staged updates install modules before entry and preserve local state", async t => {
  assert.ok(compareVersions("11.30-dev.10", "11.30-dev.5") > 0);
  assert.ok(compareVersions("11.30", "11.30-dev.10") > 0);
  const root = temporary(t);
  const copySrc = path.join(root, "stage"), copyDest = path.join(root, "install");
  const stage = path.join(copySrc, "gemini-loop");
  fs.mkdirSync(stage, { recursive: true });
  for (const name of fs.readdirSync(source).filter(n => n.endsWith(".mjs") || n === "version.json")) {
    fs.copyFileSync(path.join(source, name), path.join(stage, name));
  }
  for (const name of ["start-windows.ps1", "stop-windows.ps1", "stop-windows.bat"]) {
    const text = fs.readFileSync(path.join(source, name), "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    fs.writeFileSync(path.join(stage, name), text);
  }
  for (const name of ["prefs.json", ".companion-shutdown"]) fs.writeFileSync(path.join(stage, name), "{}");
  const validation = await validateStagedUpdateTree({ copySrc, copyDest, targetRoot: copyDest });
  assert.deepEqual(validation.errors, []);
  const { copiedFiles, skippedFiles } = copyTreeSafe(copySrc, copyDest);
  assert.equal(skippedFiles.length, 2);
  assert.deepEqual(copiedFiles.slice(-2), ["gemini-loop/loop-companion.mjs", "gemini-loop/version.json"]);
  assert.ok(copiedFiles.includes("gemini-loop/companion-http.mjs"));
  for (const name of ["start-windows.ps1", "stop-windows.ps1", "stop-windows.bat"]) {
    const installed = fs.readFileSync(path.join(copyDest, "gemini-loop", name), "utf8");
    assert.equal(installed.startsWith("\uFEFF"), name.endsWith(".ps1"));
    assert.doesNotMatch(installed.replaceAll("\r\n", ""), /[\r\n]/);
  }
  const delta = path.join(root, "delta");
  fs.mkdirSync(delta);
  const entry = path.join(delta, "loop-companion.mjs");
  const checkDelta = () => validateStagedUpdateTree({
    copySrc: delta, copyDest: path.join(copyDest, "gemini-loop"), targetRoot: copyDest,
  });
  fs.writeFileSync(entry, 'import { companionPort } from "./companion-http.mjs";');
  assert.equal((await checkDelta()).ok, true);
  fs.writeFileSync(entry, 'import { missing } from "./not-in-package.mjs";');
  assert.match((await checkDelta()).errors.join(" "), /missing module/);
});

test("offline Dev and Stable deltas verify blobs and leave large unchanged media alone", async t => {
  const root = temporary(t);
  const origin = process.env.NO_PROXY;
  process.env.NO_PROXY = "*";
  t.after(() => {
    if (origin === undefined) delete process.env.NO_PROXY;
    else process.env.NO_PROXY = origin;
  });
  const commits = { main: "1".repeat(40), dev: "2".repeat(40) };
  const media = Buffer.alloc(5 * 1024 * 1024, 13);
  const assets = { "themes/custom/bg.mp4": media, "themes/custom/bg.jpg": Buffer.from("jpg"),
    "gemini-loop/sheets/manifest.json": Buffer.from("{}") };
  for (const [file, data] of Object.entries(assets)) {
    const local = path.join(root, file);
    fs.mkdirSync(path.dirname(local), { recursive: true });
    fs.writeFileSync(local, data);
  }
  const module = "gemini-loop/companion-http.mjs";
  const tree = data => Object.entries(data).map(([file, buf]) => ({
    type: "blob", path: file, size: buf.length,
    sha: createHash("sha1").update("blob " + buf.length + "\0").update(buf).digest("hex"),
  }));
  let current;
  const downloads = [];
  t.mock.method(https, "get", (url, _opts, callback) => {
    let body;
    if (url.pathname.endsWith("/info/refs")) {
      body = Buffer.from(Object.entries(commits).map(([b, sha]) => sha + " refs/heads/" + b).join("\n"));
    } else if (url.pathname.endsWith("/git/trees/" + commits[current])) {
      body = Buffer.from(JSON.stringify({ tree: tree({ ...assets, [module]: Buffer.from("export default '" + current + "';") }) }));
    } else if (url.pathname.endsWith("/" + commits[current] + "/" + module)) {
      downloads.push(current);
      body = Buffer.from("export default '" + current + "';");
    } else {
      throw Error("Unexpected offline request: " + url.pathname);
    }
    const res = Object.assign(Readable.from([body]), { statusCode: 200, complete: true, headers: {} });
    queueMicrotask(() => callback(res));
    return Object.assign(new EventEmitter(), { setTimeout() {} });
  });
  for (current of ["dev", "main", "main"]) {
    const result = await applyUpdateFromUrl({
      branch: current, targetRoot: root, zipUrl: "https://github.com/" + DEFAULT_REPO + "/archive/refs/heads/" + current + ".zip",
    });
    assert.equal(result.method, "delta");
    assert.equal(result.commitSha, commits[current]);
    assert.equal(fs.readFileSync(path.join(root, module), "utf8"), "export default '" + current + "';");
  }
  assert.deepEqual(downloads, ["dev", "main"]);
});

// Run the real entry point only from a disposable copy. Block all OS probes
// and child launches before importing it. No real CDP, pet or updater traffic.
function isolatedCompanion(t, port, extra = {}, args = []) {
  const dir = temporary(t, async () => {
    if (child.exitCode === null && !child.signalCode) child.kill();
    await closed;
  });
  for (const name of fs.readdirSync(source).filter(n => /\.(m?js)$/.test(n) || n === "version.json")) {
    fs.copyFileSync(path.join(source, name), path.join(dir, name));
  }
  fs.writeFileSync(path.join(dir, "prefs.json"), '{"autoAttachTheme":false,"petVisible":true}');
  fs.writeFileSync(path.join(dir, ".companion-shutdown"), JSON.stringify({ ts: Date.now() }));
  fs.writeFileSync(path.join(dir, "guard.mjs"), [
    'import cp from "node:child_process";',
    'import { syncBuiltinESMExports } from "node:module";',
    'import { EventEmitter } from "node:events";',
    'import { promisify } from "node:util";',
    'cp.execFile = cp.execFileSync = cp.spawn = () => { console.error("blocked subprocess"); throw Error("blocked"); };',
    ...(extra.PET_HOST_MODE === "native" ? [
      'import fs from "node:fs";',
      'const exists = fs.existsSync;',
      'fs.existsSync = file => String(file).endsWith("floating-pet-win.exe") || exists(file);',
      'cp.execFile[promisify.custom] = async () => ({ stdout: "" });',
      'let pet, launches = 0;',
      'cp.spawn = exe => {',
      '  if (!exe.endsWith("floating-pet-win.exe")) throw Error("blocked");',
      '  console.log("mock pet spawn", ++launches);',
      '  return pet = Object.assign(new EventEmitter(), { pid: 10, exitCode: null, signalCode: null, unref() {} });',
      '};',
      'process.on("message", code => { pet.emit("exit", code, null); process.send("exited"); });',
      'const interval = globalThis.setInterval;',
      'globalThis.setInterval = (fn, ms, ...args) => interval(fn, ms === 15000 ? 100 : ms, ...args);',
    ] : []),
    'syncBuiltinESMExports();',
    'globalThis.fetch = async () => { throw Error("no remote traffic"); };',
    'globalThis.WebSocket = class { constructor() { throw Error("no CDP"); } };',
  ].join("\n"));
  const child = spawn(process.execPath, ["--import", "./guard.mjs", "loop-companion.mjs", ...args], {
    cwd: dir, windowsHide: true, timeout: 12000,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { ...process.env, APPDATA: dir, LOCALAPPDATA: dir, USERPROFILE: dir, HOME: dir, XDG_CONFIG_HOME: dir,
      HAKIMI_PORT: String(port), PET_HOST_MODE: "embedded", HAKIMI_WIN_WATCHDOG: "", HAKIMI_RESTART_PID: "", ...extra },
  });
  let errors = "";
  child.stderr.on("data", d => { errors += d; });
  const closed = once(child, "close").then(([code]) => code);
  return { child, closed, dir, errors: () => errors };
}

test("all five languages name the four material presets in the picker, toast and sidebar", () => {
  const daylight = {
    "zh-CN": ["星昼", "星昼浅瓷"],
    "zh-TW": ["星晝", "星晝淺瓷"],
    en: ["Daylight", "Daylight Porcelain"],
    ja: ["星昼", "星昼ポーセリン"],
    ko: ["별낮", "별낮 포슬린"],
  };
  for (const [lang, [short, full]] of Object.entries(daylight)) {
    const { wp, sidebar } = i18n.getPack(lang);
    assert.equal(wp.presets.daylight, short);
    assert.equal(wp.presetsFull.daylight, full);
    assert.ok(i18n.t(lang, "toast.presetToast", { name: full }).includes(full), lang);
    for (const id of ["crystal", "velvet", "aurora", "daylight"]) {
      assert.ok(wp.presets[id] && wp.presetsFull[id] && sidebar.matTitle.includes(wp.presets[id]), lang + "/" + id);
    }
  }
});

test("check-injection does not clear markers, write logs, or start OS probes", async t => {
  const run = isolatedCompanion(t, 1, {}, ["--check-injection"]);
  let out = "";
  run.child.stdout.on("data", d => { out += d; });
  assert.equal(await run.closed, 0, run.errors());
  assert.match(out, /OK \(6\/6 variants compiled/);
  assert.equal(run.errors(), "");
  assert.ok(fs.existsSync(path.join(run.dir, ".companion-shutdown")));
  assert.ok(!fs.readdirSync(run.dir).some(n => n.endsWith(".log")));
});

test("EADDRINUSE starts no worker and distinguishes a companion from arbitrary 200", async t => {
  const health = { ok: true, pid: process.pid, platform: process.platform, version: "test", petHostMode: "native", cdpConnected: true };
  const servers = await Promise.all([health, { ok: true }].map(value =>
    listen(t, (req, res) => res.end(JSON.stringify(value)))));
  const runs = servers.map(server => isolatedCompanion(t, server.address().port));
  assert.deepEqual(await Promise.all(runs.map(r => r.closed)), [0, 1]);
  for (const run of runs) {
    assert.doesNotMatch(run.errors(), /blocked subprocess/);
    assert.ok(fs.existsSync(path.join(run.dir, ".companion-shutdown")));
  }
});

async function readyCompanion(t, port) {
  const run = isolatedCompanion(t, port);
  const base = "http://127.0.0.1:" + port;
  let health;
  for (let attempt = 0; attempt < 100 && !health; attempt++) {
    await delay(40);
    health = await probeCompanion(port);
  }
  assert.equal(health?.pid, run.child.pid, run.errors());
  return { run, base, health };
}

test("wallpaper and theme-preset share Daylight, persist it and cycle back to Crystal", async t => {
  const { run, base, health } = await readyCompanion(t, await unusedPort(t));
  assert.equal(health.themePreset, "crystal");
  const post = async (endpoint, body) => {
    const res = await fetch(base + "/api/" + endpoint, { method: "POST", body: JSON.stringify(body) });
    assert.equal(res.status, 200, endpoint);
    return res.json();
  };
  const events = await fetch(base + "/api/events", { signal: AbortSignal.timeout(5000) });
  const wallpaper = await post("wallpaper", { themePreset: "daylight" });
  assert.equal(wallpaper.themePreset, "daylight");
  assert.equal((await (await fetch(base + "/api/theme-preset")).json()).themePreset, "daylight");
  assert.equal(JSON.parse(fs.readFileSync(path.join(run.dir, "prefs.json"), "utf8")).themePreset, "daylight");
  await post("splash-preview");
  let stream = "";
  for await (const text of events.body.pipeThrough(new TextDecoderStream())) {
    stream += text;
    if (/event: splash\ndata: .*\n\n/.test(stream)) break;
  }
  assert.match(stream, /event: prefs\ndata: .*"themePreset":"daylight"/);
  assert.match(stream, /event: splash\ndata: .*"preset":"daylight"/);
  for (const expected of ["crystal", "velvet", "aurora", "daylight", "crystal"]) {
    assert.equal((await post("theme-preset")).themePreset, expected);
  }
  assert.equal((await post("theme-preset", { themePreset: "daylight" })).themePreset, "daylight");
  assert.equal((await (await fetch(base + "/api/wallpaper")).json()).themePreset, "daylight");
});

test("isolated listener serves health, SSE and JSON without toggling prefs on invalid input", async t => {
  const port = await unusedPort(t);
  const cancelled = isolatedCompanion(t, port, { HAKIMI_WIN_WATCHDOG: "1" });
  assert.equal(await cancelled.closed, 0);
  assert.ok(fs.existsSync(path.join(cancelled.dir, ".companion-shutdown")));
  const { run, base, health } = await readyCompanion(t, port);
  assert.equal(health.sseClients, 0);
  assert.ok(!fs.existsSync(path.join(run.dir, ".companion-shutdown")));
  const post = (body, headers = {}) => fetch(base + "/api/pet-toggle", { method: "POST", headers, body });
  assert.equal((await post("{")).status, 400);
  assert.equal((await post("null")).status, 400);
  assert.equal((await post("汉".repeat(12000))).status, 413);
  assert.equal((await post("{}", { Origin: "https://example.invalid" })).status, 403);
  assert.equal((await post("{}", { Origin: "null" })).status, 403);
  assert.equal((await probeCompanion(port)).petVisible, true);
  const config = async (apiUrl, apiKey) => (await (await fetch(base + "/api/quota-config", {
    method: "POST", body: JSON.stringify({ apiUrl, apiKey }),
  })).json()).quotaConfig;
  assert.equal((await config("https://one.invalid/api", "test-secret")).hasApiKey, true);
  assert.equal((await config("https://one.invalid/daily", "__KEEP__")).hasApiKey, true);
  assert.equal((await config("https://two.invalid/api", "__KEEP__")).hasApiKey, false);
  const res = await fetch(base + "/api/events", { signal: AbortSignal.timeout(5000) });
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  const reader = res.body.getReader();
  let snapshot = "";
  while (!snapshot.includes("event: update-status")) {
    const { done, value } = await reader.read();
    assert.ok(!done);
    snapshot += Buffer.from(value).toString();
  }
  assert.match(snapshot, /^event: cdp-status\ndata: {"connected":false}\n\nevent: visibility/);
  assert.equal((await probeCompanion(port)).sseClients, 1);
  assert.equal((await post('{"visible":false,"quitHost":true}')).status, 200);
  assert.equal((await probeCompanion(port)).petVisible, false);
  await reader.cancel();
  for (let i = 0; i < 30 && (await probeCompanion(port)).sseClients; i++) await delay(20);
  assert.equal((await probeCompanion(port)).sseClients, 0);
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("Windows native watchdog handles crashes, rate limits and explicit quit", {
  skip: process.platform !== "win32",
}, async t => {
  const port = await unusedPort(t);
  const run = isolatedCompanion(t, port, { PET_HOST_MODE: "native" });
  let output = "";
  run.child.stdout.on("data", d => { output += d; });
  const launches = () => (output.match(/mock pet spawn/g) || []).length;
  async function waitForLaunch(n) {
    for (let i = 0; i < 80 && launches() < n; i++) await delay(40);
    assert.equal(launches(), n, run.errors());
  }
  async function exit(code) {
    const message = once(run.child, "message", { signal: AbortSignal.timeout(1500) });
    run.child.send(code);
    await message;
  }
  const toggle = async visible => {
    const res = await fetch("http://127.0.0.1:" + port + "/api/pet-toggle",
      { method: "POST", body: JSON.stringify({ visible }) });
    assert.equal(res.status, 200);
  };
  await waitForLaunch(1);
  await exit(3);
  await waitForLaunch(2);
  await exit(4);
  await delay(350);
  assert.equal(launches(), 2);
  assert.equal((await probeCompanion(port)).petVisible, true);
  await Promise.all([toggle(true), toggle(true)]);
  await waitForLaunch(3);
  await toggle(false);
  await exit(0);
  await delay(350);
  assert.equal(launches(), 3);
  await toggle(true);
  await waitForLaunch(4);
  await exit(11);
  assert.equal((await probeCompanion(port)).petVisible, true);
});

test("bundled wallpaper is universal H.264 and unsupported video fallback avoids CDP re-injection loop", () => {
  const repoRoot = path.resolve(source, "..");
  const bgMp4 = fs.readFileSync(path.join(repoRoot, "themes", "custom", "bg.mp4"));
  const headerSlice = bgMp4.subarray(0, Math.min(bgMp4.length, 512 * 1024));
  assert.ok(headerSlice.includes(Buffer.from("avc1")), "bundled themes/custom/bg.mp4 should be H.264 (avc1) for universal Windows compatibility");
  assert.ok(!headerSlice.includes(Buffer.from("hvc1")) && !headerSlice.includes(Buffer.from("hev1")), "bundled bg.mp4 must not require HEVC Video Extensions");

  const src = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(src, /data-gh-video-fallback="1"/, "video error fallback must tag static fallback node");
  assert.match(src, /hasVideoFallback:\s*Boolean\(/, "WORKBENCH_PROBE_EXPR must report hasVideoFallback");
  assert.match(src, /info\.hasVideo\s*\|\|\s*info\.hasVideoFallback/, "domIntact must accept static fallback after video error");
});

test("stroll pauses while settings panel is open across Windows, macOS and pet WebView", () => {
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");

  assert.match(winCs, /if \(_nativeStrolling && !_isPanelOpen && !_isOrbMode/);
  assert.match(winCs, /__petPanelOpenChanged/);
  assert.match(macJs, /if \(nativeStrolling && !isPanelOpen && !isOrbMode/);
  assert.match(macJs, /__petPanelOpenChanged/);
  assert.match(petHtml, /let strollPausedByPanel = false/);
  assert.match(petHtml, /window\.__petPanelOpenChanged = syncPanelOpenState/);
  assert.match(petHtml, /es\.addEventListener\("panel-state"/);
});

test("daylight Sky-Crystal theme blocks dark-host composer black frame and avoids overexposure", () => {
  const src = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(src, /--onyx-frame:\s*rgba\(/, "daylight must override dark-host --onyx-frame");
  assert.match(src, /html\[data-gh-preset="daylight"\] body\[data-agy-theme\]\.dark \.surface-composer[\s\S]{0,600}box-shadow:[\s\S]{0,260}!important;/);
  assert.doesNotMatch(src, /html\[data-gh-preset="daylight"\] \[data-testid="agent-response"\]:not\(:empty\)\s*\{/, "daylight should keep borderless chat flow without boxed agent cards");
  // Verify brightness(calc(a + var(--gh-bg-dim) * b)) stays <= 1.0 even at max DIM_LEVEL (0.78)
  const m = src.match(/html\[data-gh-preset="daylight"\] #\\\$\{BG_LAYER_ID\} \.gh-bg-media-stage[\s\S]{0,240}brightness\(calc\(([0-9.]+)\s*\+\s*var\(--gh-bg-dim,\s*[0-9.]+\)\s*\*\s*([0-9.]+)\)\)/);
  assert.ok(m, "daylight media-stage brightness formula should be present");
  const maxBrightness = Number(m[1]) + 0.78 * Number(m[2]);
  assert.ok(maxBrightness <= 1.0, `daylight max brightness at bgDim=0.78 must stay <= 1.0 (got ${maxBrightness})`);
  assert.doesNotMatch(src, /pre code span\[style\*="color"\]/, "daylight syntax rule must not depend on a <code> tag omitted by Antigravity CodeBlock");
  assert.match(src, /html\[data-gh-preset="daylight"\]\[data-gh-native-theme="dark"\][\s\S]{0,360}\.code-block[\s\S]{0,280}span\[style\*="color"\][\s\S]{0,160}invert\(0\.88\)\s+hue-rotate\(180deg\)/);
  assert.match(src, /html\[data-gh-preset="daylight"\]\s*:is\(\.theme-dark,\s*\.dark,\s*\.dark-theme\)[\s\S]{0,320}--syntax-default-fg:\s*#182342\s*!important;/);
  assert.match(src, /html\[data-gh-preset="daylight"\] :is\(input:not\(\[type="button"\], \[type="submit"\], \[type="reset"\]\), textarea, \[contenteditable="true"\]\):not\(\.text-transparent\)/);
  assert.match(src, /html \.text-transparent::selection,\s*html\[data-gh-preset="daylight"\] \.text-transparent::selection[\s\S]{0,160}color:\s*transparent\s*!important;/);
});

test("action theater grid prevents button squishing and black focus ring", () => {
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.match(petHtml, /\.qp-body > \* \{ flex-shrink: 0; \}/);
  assert.match(petHtml, /#quick-panel button \{ outline: none; \}/);
  assert.match(petHtml, /\.qp-actions-grid \{[\s\S]{0,260}grid-auto-rows:\s*28px;/);
  assert.match(petHtml, /\.qp-act-btn \{[\s\S]{0,260}min-height:\s*28px;/);
});

test("all Easter eggs, kwClips and mini-spells map to valid 106-action clips with broad diversity", () => {
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const dialogueJs = fs.readFileSync(path.join(source, "dialogue-bank.js"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const manifestClips = new Set(Object.keys(manifest.clips || {}));

  const extractBlock = (src, startMarker, endMarker) => {
    const start = src.indexOf(startMarker);
    assert.ok(start >= 0, `missing marker: ${startMarker}`);
    const end = src.indexOf(endMarker, start);
    assert.ok(end > start, `missing end marker: ${endMarker}`);
    return src.slice(start, end);
  };

  const sandbox = {};
  vm.runInNewContext(
    extractBlock(petHtml, "const EASTER_EGGS = [", "const EGG_MAP =") +
      "\n" +
      extractBlock(petHtml, "const SPELL_ALIASES = [", "const IS_EMBEDDED_HOST =") +
      "\n" +
      extractBlock(petHtml, "const CLIP_META = {", "const ALL_CATALOG_CLIP_KEYS =") +
      "\nglobalThis.OUT = { EASTER_EGGS, SPELL_ALIASES, CLIP_META };",
    sandbox
  );
  const { EASTER_EGGS, SPELL_ALIASES, CLIP_META } = sandbox.OUT;
  const clipKeys = new Set(Object.keys(CLIP_META));
  assert.equal(clipKeys.size, 106, "CLIP_META should define all 106 actions");
  assert.equal(manifestClips.size, 106, "manifest.json should list all 106 actions");
  for (const key of clipKeys) {
    assert.ok(manifestClips.has(key), `manifest.json missing CLIP_META clip: ${key}`);
    assert.ok(clipKeys.has(CLIP_META[key].fallback), `invalid fallback for ${key}: ${CLIP_META[key].fallback}`);
  }

  const aliasesByEgg = new Map();
  for (const sp of SPELL_ALIASES) {
    if (!aliasesByEgg.has(sp.eggId)) aliasesByEgg.set(sp.eggId, new Set());
    aliasesByEgg.get(sp.eggId).add(String(sp.kw).toLowerCase());
  }

  const eggPrimaryClips = new Set();
  const eggAllClips = new Set();
  for (const egg of EASTER_EGGS) {
    assert.ok(clipKeys.has(egg.clip), `Easter egg '${egg.id}' references unknown clip '${egg.clip}'`);
    eggPrimaryClips.add(egg.clip);
    eggAllClips.add(egg.clip);
    if (egg.kwClips) {
      const validKws = aliasesByEgg.get(egg.id) || new Set();
      for (const [kw, kwClip] of Object.entries(egg.kwClips)) {
        assert.equal(kw, kw.toLowerCase(), `kwClips key '${kw}' in '${egg.id}' must be lowercase`);
        assert.ok(validKws.has(kw), `kwClips key '${kw}' in '${egg.id}' does not match SPELL_ALIASES for '${egg.id}'`);
        assert.ok(clipKeys.has(kwClip), `kwClips['${kw}'] in '${egg.id}' references unknown clip '${kwClip}'`);
        eggAllClips.add(kwClip);
      }
    }
  }
  assert.match(petHtml, /egg\.kwClips && kwNorm && egg\.kwClips\[kwNorm\]/, "triggerEasterEgg must consult egg.kwClips");
  assert.ok(eggPrimaryClips.size >= 45, `EASTER_EGGS should use >=45 distinct primary clips (got ${eggPrimaryClips.size})`);
  assert.ok(eggAllClips.size >= 65, `EASTER_EGGS + kwClips should use >=65 distinct clips (got ${eggAllClips.size})`);

  const dbSandbox = { window: {} };
  vm.runInNewContext(dialogueJs, dbSandbox);
  const miniSpells = dbSandbox.window.HAKIMI_DIALOGUE?.MINI_SPELLS || [];
  assert.ok(miniSpells.length >= 220, `expected >=220 MINI_SPELLS (got ${miniSpells.length})`);
  const miniClips = new Set();
  for (const ms of miniSpells) {
    if (ms.action === "nap") continue;
    assert.ok(clipKeys.has(ms.clip), `MINI_SPELLS '${ms.kw}' references unknown clip '${ms.clip}'`);
    miniClips.add(ms.clip);
  }
  assert.ok(miniClips.size >= 70, `MINI_SPELLS should use >=70 distinct clips across 106 catalog (got ${miniClips.size})`);
});

test("106-pack v5 cache-buster stamps and dev-branch pack lookup stay consistent", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const versionMeta = JSON.parse(fs.readFileSync(path.join(source, "version.json"), "utf8"));
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const companionSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const updaterSrc = fs.readFileSync(path.join(source, "updater.mjs"), "utf8");

  assert.equal(manifest.layoutVersion, "wide-3x2-esrgan10");
  assert.match(petHtml, /const STATIC_SHEET_VER = "esrgan10";/);
  assert.match(companionSrc, /\.pack106-esrgan10\.stamp/);
  assert.match(updaterSrc, /\.pack106-esrgan10\.stamp/);
  assert.match(versionMeta.pack106ZipUrl, /antigravity-hakimi-106-pack-v5\.zip$/);
  assert.ok(companionSrc.includes('const VERSION = "' + versionMeta.version + '";'));
  for (const lang of i18n.SUPPORTED_LANGS) {
    assert.ok(versionMeta.notes[lang].includes(versionMeta.displayVersion), lang);
    assert.ok(versionMeta.notes[lang].includes(versionMeta.version), lang);
  }
  assert.match(companionSrc, /branch:\s*activeBranch/);
  assert.ok(compareVersions(versionMeta.version, "11.31") > 0, `version ${versionMeta.version} should exceed 11.31`);
});

test("glass, focus glow, visible wallpaper and sidebar retain original quality while preventing GPU thrash", () => {
  const src = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const values = name => [...src.matchAll(new RegExp("--gh-" + name + ": (\\d+)", "g"))].map(m => +m[1]);
  assert.deepEqual(values("blur-panel"), [30, 36, 26, 28]);
  assert.deepEqual(values("blur-card"), [22, 26, 20, 22]);
  assert.deepEqual(values("sat-panel"), [185, 148, 215, 180]);
  assert.deepEqual(values("sat-card"), [165, 142, 195, 168]);
  assert.match(src, /backdrop-filter: blur\(42px\) saturate\(170%\)/);
  assert.match(src, /backdrop-filter: blur\(var\(--gh-blur-card\)\)/);
  assert.doesNotMatch(src, /\\filter:/);
  assert.match(src, /html\[data-gh-bg-mounted="1"\]::before\s*\{\s*display:\s*none\s*!important;/);
  assert.match(src, /html\[data-gh-blur-half="1"\] #\\\$\{BG_LAYER_ID\} \.gh-bg-media-stage[\s\S]{0,400}transform: scale\(2\) translateZ\(0\);[\s\S]{0,200}blur\(calc\(var\(--gh-bg-blur, 0px\) \* 0\.5\)\)/);
  assert.match(src, /html \.surface-composer:focus-within\s*\{[\s\S]{0,420}0 0 28px rgba\(146, 184, 255, 0\.22\)/);
  assert.doesNotMatch(src, /\.surface-composer:focus-within::after\s*\{[^}]*animation:\s*ghComposerBreathe/);
  assert.match(src, /if \(cfg\.framing === "canvas-fit" \|\| cfg\.framing === "canvas-cover"\) \{[\s\S]{0,200}amb\.id = "gemini-hakimi-bg-ambient"/);
  assert.match(src, /if \(initAmb\) bgLayer\.appendChild\(initAmb\);/);
  assert.match(src, /\[role="listbox"\]:not\(:empty\)/);
  assert.doesNotMatch(src, /workbenchUnfocusedIdle|CanvasRenderingContext2D\.prototype\.(?:fill|stroke)\s*=/);
  assert.match(src, /Math\.min\(2\.5, window\.devicePixelRatio/);
  assert.match(src, /const artStepMs = artActive \? 20 : 48;/);
  assert.match(src, /geo\.gradient = g/);
});

test("pet animation still runs physics but only paints changed workloop cels", () => {
  const html = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  for (const [, script] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(script);
  const ctx = { save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, drawImage() {}, setTransform() {},
    clearRect() { this.clears = (this.clears || 0) + 1; } };
  const canvas = { width: 360, height: 240, style: { removeProperty(k) { delete this[k]; } } };
  const env = {
    ctx, canvas, viewW: 360, viewH: 240, prefs: { care: {}, petShadow: false },
    mode: "workloop", activeClip: "work_tool", frameIdx: 0, facingLeft: false,
    dragging: false, nativeDragActive: false, wandMode: false, catHovered: false, strollActive: false,
    floatOffsetCur: 0, activeEggFx: {}, microFloatBlend: 1, clipXfade: {}, hasDrawnFrame: false,
    paintedBitmap: null, paintedClip: null, paintedFrame: -1, paintedLeft: false,
    contactShown: false, contactPaintedW: 0, contactPaintedH: 0, contactPaintedY: 9999,
    compositeY: 0, IS_WIN_WEBVIEW: true, IS_PANEL_VIEW: false,
    shownRest: null, restLayer: { isConnected: true, style: {}, replaceChildren() {} },
    curRestSway: 0, curRestBreathY: 0, curRestBreathScaleY: 1,
    performance: { now: () => 0 }, getActiveCareBuff() {}, getEffectiveAura() { return "none"; },
    drawAccessoryBehind() {}, drawAccessoryFront() {}, curFrameCtx: { ...ctx },
    prevFrameCanvas: canvas, curFrameCanvas: canvas, HAS_PLUS_LIGHTER: true,
  };
  const part = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
  const draw = vm.runInNewContext(part("let physLastNow", "function impulseJelly") +
    part("function drawContactShadow", "function pickRestPoseSource") + "\ndrawTransformed", env);
  const bitmap = {};
  const paint = (time, img = bitmap) => draw(time, () => {}, img);
  for (let i = 0; i < 60; i++) {
    env.frameIdx = Math.floor(i / 5);
    paint(1000 + i * 1000 / 60);
  }
  assert.equal(ctx.clears, 12);
  assert.ok(env.compositeY && env.compositeY === env.lastRenderOffY);
  env.facingLeft = true;
  paint(2000);
  env.activeClip = "work_think";
  paint(2016);
  paint(2032, {}); // replacement sheet
  paint(2048, null); // in-cel blend
  paint(2064);
  assert.equal(ctx.clears, 17);
  env.prefs.care.equippedAcc = "halo";
  paint(2080);
  paint(2096);
  assert.equal(ctx.clears, 19);
  assert.equal(env.compositeY, 0);
  env.prefs.care.equippedAcc = "none";
  env.clipXfade = { active: true, start: 2100, duration: 80 };
  paint(2116);
  paint(2132);
  paint(2200);
  assert.equal(ctx.clears, 22);
  env.mode = "rest";
  env.facingLeft = false;
  env.microFloatBlend = 0;
  const pose = () => ({ naturalWidth: 600, naturalHeight: 400, style: {}, remove() {} });
  const open = pose(), blink = pose();
  const rest = (time, img) => draw(time, () => assert.fail("settled rest painted twice"), null, img);
  rest(2220, open);
  const initial = open.style.transform;
  env.curRestBreathY = -2;
  env.curRestBreathScaleY = 1.017;
  rest(2270, open);
  assert.notEqual(open.style.transform, initial);
  rest(2320, blink);
  assert.equal(env.shownRest, blink);
  assert.equal(ctx.clears, 23);
  env.catHovered = true;
  paint(2336, null);
  assert.equal(env.shownRest, null);
  assert.equal(ctx.clears, 24);
});

test("alpha probes reuse one read per sprite and keep strict and forgiving thresholds", () => {
  const html = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  let reads = 0;
  const hitCtx = { clearRect() {}, drawImage() {}, getImageData() {
    reads++;
    const data = new Uint8Array(8 * 8 * 4);
    data[(4 * 8 + 4) * 4 + 3] = 32;
    data[(0 * 8 + 0) * 4 + 3] = 36;
    return { data };
  } };
  const sample = vm.runInNewContext(html.slice(html.indexOf("function sampleHitAlpha"), html.indexOf("function isPointOnCat")) +
    "\nsampleHitAlpha", { HIT_W: 8, HIT_H: 8, hitCtx, hitCacheKey: "", hitCacheSource: null, hitPixels: null });
  const src = {};
  const hit = (x, y, pad, key = "rest") => sample(src, 0, 0, 8, 8, key, x, y, pad);
  assert.equal(hit(0, 0, false), true);
  assert.equal(hit(0.5, 0.5, false), false);
  assert.equal(hit(0.5, 0.5, true), true);
  assert.equal(hit(1, 1, false), false);
  assert.equal(reads, 1);
  hit(0, 0, false, "work:1");
  assert.equal(reads, 2);
});

test("versioned WebP sheets support immutable hits, conditional reloads and ranges", async t => {
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const dir = path.join(run.dir, "sheets");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "work_tool_0.webp");
  fs.writeFileSync(file, "test sheet");
  const url = base + "/sheets/work_tool_0.webp?v=esrgan7";
  const res = await fetch(url);
  assert.equal(await res.text(), "test sheet");
  assert.match(res.headers.get("cache-control"), /max-age=31536000, immutable/);
  const tag = res.headers.get("etag");
  assert.ok(tag);
  const get = headers => fetch(url, { headers });
  const cached = await get({ "If-None-Match": '"older", ' + tag });
  assert.equal(cached.status, 304);
  assert.equal(await cached.text(), "");
  const partial = await get({ Range: "bytes=1-3" });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("etag"), tag);
  assert.equal(await partial.text(), "est");
  fs.writeFileSync(file, "replacement");
  const updated = await get({ "If-None-Match": tag });
  assert.equal(await updated.text(), "replacement");
  assert.notEqual(updated.headers.get("etag"), tag);
});

test("front-only particles never clear the back layer, and both layers clear once on expiry", () => {
  const html = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const layer = () => ({
    clears: 0, clearRect() { this.clears++; }, save() {}, restore() {}, beginPath() {},
    stroke() {}, ellipse() {}, fillText() {}, translate() {}, scale() {}, arc() {}, fill() {},
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; },
  });
  const bgFxCtx = layer(), fxCtx = layer();
  const env = { bgFxCtx, fxCtx, mode: "rest", pomoEndAt: 0, activeEggFx: {}, wandMode: false, wandTrail: [],
    drawFourPointStar() {}, forEachDepthEllipseSubArc() {},
    particles: [], floatingTexts: [], thrownTreat: null, shockwaves: [], viewW: 360, viewH: 240 };
  const fx = vm.runInNewContext(html.slice(html.indexOf("let backFxDirty"), html.indexOf("function syncCanvasSize")) +
    "\nrenderFx", env);
  fx(1, "none");
  env.floatingTexts.push({ text: "test", alpha: 1, decay: 0.1, vy: 0, y: 10 });
  fx(20, "none");
  fx(40, "none");
  assert.deepEqual([bgFxCtx.clears, fxCtx.clears], [0, 1]);
  env.floatingTexts.length = 0;
  fx(60, "aurora_ring");
  fx(80, "none");
  fx(100, "none");
  assert.deepEqual([bgFxCtx.clears, fxCtx.clears], [1, 3]);
  env.pomoTotalMs = 60000;
  env.pomoEndAt = Date.now() + env.pomoTotalMs;
  fx(120, "none");
  env.pomoEndAt = 0;
  fx(140, "none");
  fx(160, "none");
  assert.deepEqual([bgFxCtx.clears, fxCtx.clears], [2, 4]);
});

test("holiday drawing wrappers are local to their canvas and detach on removal", () => {
  const src = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const proto = { fill() {}, stroke() {} };
  const snow = Object.create(proto), unrelated = Object.create(proto);
  const cv = { isConnected: true, parentElement: { getAttribute: () => "holiday-snow-overlay" }, getContext: () => snow };
  const hooks = new Map();
  const sync = vm.runInNewContext(src.slice(src.indexOf("function syncSnowCanvases"), src.indexOf("window.__ghSnowState =")) +
    "\nsyncSnowCanvases", { Path2D: class {}, snowHooks: hooks, document: {
      querySelectorAll: () => cv.isConnected ? [{ getContext() { throw Error('transferred'); } }, cv] : [],
    } });
  const wrapped = snow.fill;
  sync();
  assert.equal(wrapped, snow.fill);
  assert.notEqual(wrapped, unrelated.fill);
  assert.equal(hooks.size, 1);
  cv.isConnected = false;
  sync();
  assert.equal(snow.fill, proto.fill);
  assert.equal(snow.stroke, proto.stroke);
  assert.equal(hooks.size, 0);
});

test("native hosts pace idle timers and recheck stationary hover", () => {
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");
  assert.match(winCs, /private void UpdateFastTimerPace\(bool active\)/);
  assert.match(winCs, /relTopX == _lastProbeMouseX/);
  assert.match(winCs, /nowProbeMs - _probeHitLastSent < 80/);
  assert.match(winCs, /_cachedAgyScanAt/);
  assert.match(macJs, /cachedAgyAppAt/);
  assert.match(macJs, /relTopX === lastProbeMx/);
  assert.match(macJs, /nowProbeMs - probeHitLastSent < 80/);
  assert.match(macJs, /NSWorkspaceScreensDidSleepNotification/);
  assert.match(macJs, /setWantsLayer\(true\)/);
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.match(petHtml, /function drawGlowStarCached\(/);
  assert.match(petHtml, /const minFrameGap = needsHighFps \? 15 : \(mode === "rest" \? 41 : 32\);/);
  assert.match(petHtml, /#pet-bubble\.show\s*\{[\s\S]{0,220}backdrop-filter:\s*blur\(26px\)/);
  assert.doesNotMatch(petHtml, /#pet-bubble\s*\{[^}]*backdrop-filter:/);
});

test("adaptive wallpaper transcoder, smooth cross-fade switching, and Win/Mac hide-stop-timer work across all 5 languages", async t => {
  const { readMp4Dimensions, computeAdaptiveVideoTarget, normalizeScreenMetrics } = await import("../gemini-loop/wallpaper-transcoder.mjs");
  const customBg = path.join(source, "..", "themes", "custom", "bg.mp4");
  if (fs.existsSync(customBg)) {
    const dims = readMp4Dimensions(customBg);
    assert.deepEqual(dims, { width: 3840, height: 2160 });
  }

  assert.deepEqual(normalizeScreenMetrics(2560, 1600), { width: 2560, height: 1600 });
  assert.equal(normalizeScreenMetrics(100, 100), null);

  const t1080 = computeAdaptiveVideoTarget({ srcW: 3840, srcH: 2160, srcFps: 60, screenW: 1920, screenH: 1080, resMode: "auto" });
  assert.equal(t1080.needTranscode, true);
  assert.equal(t1080.targetW, 1920);
  assert.equal(t1080.targetH, 1080);
  assert.equal(t1080.targetFps, 30);

  const t2560x1600 = computeAdaptiveVideoTarget({ srcW: 3840, srcH: 2160, srcFps: 24, screenW: 2560, screenH: 1600, resMode: "auto" });
  assert.equal(t2560x1600.needTranscode, true);
  assert.equal(t2560x1600.targetW, 2560);
  assert.equal(t2560x1600.targetH, 1440);
  assert.equal(t2560x1600.targetFps, 24);

  const t4k = computeAdaptiveVideoTarget({ srcW: 3840, srcH: 2160, srcFps: 60, screenW: 3840, screenH: 2160, resMode: "auto" });
  assert.equal(t4k.needTranscode, false);

  const tOrig = computeAdaptiveVideoTarget({ srcW: 3840, srcH: 2160, srcFps: 60, screenW: 1920, screenH: 1080, resMode: "original" });
  assert.equal(tOrig.needTranscode, false);

  const { base } = await readyCompanion(t, await unusedPort(t));
  const scRes = await (await fetch(base + "/api/screen-metrics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ width: 2560, height: 1440, dpr: 1.5 }),
  })).json();
  assert.equal(scRes.ok, true);
  assert.deepEqual(scRes.screen, { w: 2560, h: 1440 });

  const wpRes = await (await fetch(base + "/api/wallpaper", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bgVideoRes: "1080p" }),
  })).json();
  assert.equal(wpRes.ok, true);
  const h1 = await (await fetch(base + "/health")).json();
  assert.equal(h1.bgVideoRes, "1080p");
  assert.deepEqual(h1.detectedScreen, { w: 2560, h: 1440 });

  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrc, /function crossfadeWallpaper\(payload\)/);
  assert.match(lcSrc, /addEventListener\("wallpaper-swap"/);
  assert.match(lcSrc, /function freezeStageFramingInline\(/);
  assert.match(lcSrc, /#\\\$\{BG_LAYER_ID\} \.gh-bg-media-stage\[data-gh-framing="canvas-cover"\] \.gh-bg-media-el/);
  assert.match(lcSrc, /\/api\/screen-metrics/);

  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  assert.match(winCs, /SetProcessWorkingSetSize/);
  assert.match(winCs, /TrimWorkingSetAsync\(\)/);
  assert.match(winCs, /_wv2MaxPrivateMb = ComputeAdaptiveWv2MaxMb\(_gpuAcceleration\)/);
  assert.match(winCs, /int targetMs = active \? 8 : 33;/);
  assert.match(winCs, /HidePetWindow\(\)[\s\S]{0,420}_fastTimer\.Stop\(\)/);

  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");
  assert.match(macJs, /if \(\(!isShowingOnScreen && !isPanelOpen\) \|\| hostPowerSuspended\) \{[\s\S]{0,120}fastTimer\.invalidate/);

  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.match(petHtml, /data-wp-vres=/);
  assert.match(petHtml, /\.qp-theme-veil\s*\{/);
  assert.match(petHtml, /function flashPanelThemeVeil\(/);
  assert.doesNotMatch(petHtml, /@property --panel-a/);
  assert.match(lcSrc, /function applyThemePresetSmooth\(rawPreset\)/);
  assert.match(lcSrc, /window\.__ghApplyThemePreset = applyThemePresetSmooth;/);
  assert.match(lcSrc, /const THEME_VEIL_ID = "gemini-hakimi-theme-veil";/);
  assert.doesNotMatch(lcSrc, /document\.startViewTransition/);

  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    for (const key of ["wp.videoResLabel", "wp.videoResOpts.auto", "wp.videoResOpts.r1440", "wp.videoResOpts.r1080", "wp.videoResOpts.original", "toast.wpVideoRes"]) {
      const text = i18n.t(lang, key);
      assert.ok(typeof text === "string" && text.length > 0 && text !== key, `Missing ${lang} key ${key}`);
    }
  }
});

test("gpuAcceleration preference persists, syncs across Win/Mac hosts & launcher, and localizes in all 5 languages", async t => {
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const h0 = await (await fetch(base + "/health")).json();
  assert.equal(h0.gpuAcceleration, true);

  const postPrefs = async (patch) => {
    const res = await fetch(base + "/api/pet-prefs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    assert.equal(res.status, 200);
    return res.json();
  };

  const offRes = await postPrefs({ gpuAcceleration: false });
  assert.equal(offRes.gpuAcceleration, false);
  const hOff = await (await fetch(base + "/health")).json();
  assert.equal(hOff.gpuAcceleration, false);
  const savedOff = JSON.parse(fs.readFileSync(path.join(run.dir, "prefs.json"), "utf8"));
  assert.equal(savedOff.gpuAcceleration, false);

  const onRes = await postPrefs({ gpuAcceleration: true });
  assert.equal(onRes.gpuAcceleration, true);
  const hOn = await (await fetch(base + "/health")).json();
  assert.equal(hOn.gpuAcceleration, true);

  const relaunchSrc = fs.readFileSync(path.join(source, "relaunch-antigravity-themed.mjs"), "utf8");
  const gpuHelpers = vm.runInNewContext(
    relaunchSrc.slice(relaunchSrc.indexOf("function tokenizeCommandLine"), relaunchSrc.indexOf("function registerCustomUserDataDirFromArgs")) +
    "\n({ extractPreservedUserArgs, applyGpuAccelerationArgs, readGpuAccelerationPref })",
    { fs, path, BASE_DIR: run.dir, IS_WIN: true }
  );
  const preserved = Array.from(gpuHelpers.extractPreservedUserArgs(
    '"C:\\Antigravity.exe" --disable-gpu --disable-accelerated-2d-canvas --user-data-dir=C:\\tmp --remote-debugging-port=9222'
  ));
  assert.deepEqual(preserved, ["--user-data-dir=C:\\tmp"]);
  assert.deepEqual(
    Array.from(gpuHelpers.applyGpuAccelerationArgs(["--remote-debugging-port=0", "--disable-gpu", "--foo"], true)),
    ["--remote-debugging-port=0", "--foo"]
  );
  assert.deepEqual(
    Array.from(gpuHelpers.applyGpuAccelerationArgs(["--remote-debugging-port=0", "--foo"], false)),
    ["--remote-debugging-port=0", "--foo", "--disable-gpu"]
  );
  const tmpPrefs = path.join(run.dir, "gpu-test-prefs.json");
  assert.equal(gpuHelpers.readGpuAccelerationPref(tmpPrefs), true);
  fs.writeFileSync(tmpPrefs, JSON.stringify({ gpuAcceleration: false }));
  assert.equal(gpuHelpers.readGpuAccelerationPref(tmpPrefs), false);
  fs.writeFileSync(tmpPrefs, JSON.stringify({ gpuAcceleration: true }));
  assert.equal(gpuHelpers.readGpuAccelerationPref(tmpPrefs), true);

  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  assert.match(winCs, /StripWebView2GpuDisableFlags/);
  assert.match(winCs, /useGpuAccel \? "WebView2" : "WebView2-sw"/);
  assert.match(winCs, /ScheduleCleanSelfRestart\("gpu-mode-toggle", true\)/);
  assert.match(winCs, /HAKIMI_REOPEN_SETTINGS/);

  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");
  assert.match(macJs, /HAKIMI_GPU_ACCEL/);
  assert.match(macJs, /if \(initialPrefs\.gpuAcceleration !== false\) \{ try \{ wv\.setWantsLayer\(true\); \}/);
  assert.match(macJs, /window\.__petSetGpuAccel/);
  assert.match(macJs, /stationaryProbeGap/);
  assert.match(macJs, /cursorMovingInside/);

  const macGpuHelpers = vm.runInNewContext(
    relaunchSrc.slice(relaunchSrc.indexOf("function tokenizeCommandLine"), relaunchSrc.indexOf("function registerCustomUserDataDirFromArgs")) +
    "\n({ applyGpuAccelerationArgs })",
    { fs, path, BASE_DIR: run.dir, IS_WIN: false, IS_MAC: true, process: { platform: "darwin", env: {} } }
  );
  assert.deepEqual(
    Array.from(macGpuHelpers.applyGpuAccelerationArgs(["--remote-debugging-port=0", "--disable-gpu", "--foo"], false)),
    ["--remote-debugging-port=0", "--foo"]
  );

  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.match(petHtml, /data-opt="gpuAcceleration"/);
  assert.match(petHtml, /dataset\.ghGpu\s*=/);
  assert.match(petHtml, /window\.__petSetGpuAccel\s*=\s*function/);
  assert.match(petHtml, /const settled = \(prefs\.gpuAcceleration !== false \|\| !IS_WIN_WEBVIEW\) &&/);
  assert.match(petHtml, /const effAuraLoop = prefs\.gpuAcceleration === false \? "none" : getEffectiveAura\(prefs\.care\);/);
  assert.doesNotMatch(petHtml, /#pet-canvas\s*\{[^}]*drop-shadow/);
  assert.doesNotMatch(petHtml, /restLayer\.style\.filter\s*=\s*[^;]*drop-shadow/);

  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrc, /html\[data-gh-blur-quarter="1"\] #\\\$\{BG_LAYER_ID\} \.gh-bg-media-stage[\s\S]{0,400}transform: scale\(4\) translateZ\(0\)/);
  assert.match(lcSrc, /window\.__ghSyncBgVideoState\s*=\s*syncBgVideoState/);
  assert.match(lcSrc, /:not\(\[data-testid="media-modal"\]\)/);
  assert.match(lcSrc, /--glass:\s*rgba\(248,\s*251,\s*255,\s*0\.92\)\s*!important/);
  assert.match(lcSrc, /\.agy-selection-pill,\s*\.selection-popup\s+\.surface-glass/);
  assert.match(lcSrc, /window\.__ghWebglThemeHookInstalled\s*=\s*true/);
  assert.match(lcSrc, /origUniform1f\.call\(this,\s*info\.uDark,\s*preset\s*===\s*"daylight"\s*\?\s*0\s*:\s*1\)/);
  assert.match(lcSrc, /html\[data-gh-preset="daylight"\]\s*\[data-testid="live-docked"\]/);

  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    for (const key of ["set.gpuAccelLabel", "set.gpuAccelHint", "set.gpuRelaunchBtn", "toast.gpuAccelOn", "toast.gpuAccelOff"]) {
      const text = i18n.t(lang, key);
      assert.ok(typeof text === "string" && text.length > 0 && text !== key, `Missing ${lang} key ${key}`);
    }
  }
});

test("Codex animation audit invariants: Peek 96-frame inheritance, HEAD_TRACK_B64 sync, pack106 downgrade guard & fxDur bounds", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const updaterSrc = fs.readFileSync(path.join(source, "updater.mjs"), "utf8");

  // 1. Peek inherits top-level 96-frame / frameW / frameH defaults and loads both sheets for 2-sheet clips
  assert.match(lcSrc, /Number\(meta\?\.framesPerSheet\)\s*\|\|\s*Number\(root\.framesPerSheet\)/);
  assert.match(lcSrc, /Number\(meta\?\.frames\)\s*\|\|\s*Number\(root\.frames\)/);
  assert.match(lcSrc, /Number\(meta\?\.frameW\s*\|\|\s*meta\?\.frameWidth\)\s*\|\|\s*Number\(root\.frameW\)/);
  assert.match(lcSrc, /sidebarEs\.addEventListener\("manifest-updated"/);
  assert.match(lcSrc, /Boolean\(peekActiveClip\.loop\)\s*!==\s*Boolean\(cfg\.loop\)/);
  for (const [k, m] of Object.entries(manifest.clips)) {
    const perSheet = Number(m.framesPerSheet) || Number(manifest.framesPerSheet) || 48;
    const total = Math.min(
      Number(m.frames) || Number(manifest.frames) || m.files.length * perSheet,
      m.files.length * perSheet
    );
    const expectedFrames = m.pack === "ext106" && Number(m.cols) === 6 ? 72 : 96;
    if (m.files.length === 2) assert.equal(total, expectedFrames, `${k} should resolve to ${expectedFrames} playable frames in Peek`);
    const fw = Number(m.frameW || manifest.frameW);
    const fh = Number(m.frameH || manifest.frameH);
    const isStudioCompact450 = m.files.length === 1 && ["act_code", "play_magic_flower", "sea_fu"].includes(k);
    if (isStudioCompact450) {
      assert.equal(fw, 450, `${k} studio-rebuilt single sheet must match 450px tile width`);
      assert.equal(fh, 300, `${k} studio-rebuilt single sheet must match 300px tile height`);
    } else {
      assert.equal(fw, 600, `${k} must use uniform 600px HD tile width`);
      assert.equal(fh, 400, `${k} must use uniform 400px HD tile height`);
    }
  }

  // 2. HEAD_TRACK_B64 remapped click_tsundere cycles share identical anchors across repeated poses & calibrated front landing
  const b64Match = petHtml.match(/const HEAD_TRACK_B64 = "([^"]+)";/);
  assert.ok(b64Match, "HEAD_TRACK_B64 must exist");
  const trackBuf = Buffer.from(b64Match[1], "base64");
  assert.equal(trackBuf.length, 16 * 96 * 4);
  const tsBase = 4 * 96 * 4;
  for (let offset = 0; offset < 8; offset++) {
    const ref = trackBuf.subarray(tsBase + (25 + offset) * 4, tsBase + (25 + offset + 1) * 4);
    for (const cycle of [1, 2, 3]) {
      const cur = trackBuf.subarray(tsBase + (25 + cycle * 8 + offset) * 4, tsBase + (25 + cycle * 8 + offset + 1) * 4);
      assert.deepEqual(Array.from(cur), Array.from(ref), `click_tsundere wag offset ${offset} cycle ${cycle} must match cycle 0`);
    }
  }
  for (const fi of [66, 67, 68, 69, 70]) {
    assert.equal(trackBuf[tsBase + fi * 4], 119, `click_tsundere f${fi} front eye X must be calibrated to center (119)`);
  }

  // 3. Pack106 installer protects core 16 clips, enforces exact expectedWebps whitelist (>= 92), and prevents esrgan8+ FPS downgrade
  assert.match(updaterSrc, /CORE_16_CLIPS\.has/);
  assert.match(updaterSrc, /const minExpectedWebps = extGen >= 10 \? minClips \* 2 : 92;/);
  assert.match(updaterSrc, /!Array\.isArray\(localMan\.clips\)|Array\.isArray\(localMan\.clips\)/);
  assert.match(updaterSrc, /foundFiles\.length !== expectedWebps\.size/);
  assert.match(updaterSrc, /protectHigherLocalGen/);
  assert.match(petHtml, /purgeDecodedSheetsOnVerChange/);
  assert.match(petHtml, /activeClip === "act_spin" && frameIdx >= 9 && frameIdx <= 23/);

  // 4. Fast expansion Easter egg fxDur stays within clip duration
  for (const [eggId, clipKey] of [
    ["zerog", "act_spin"],
    ["rickroll_never", "play_idol_dance"],
    ["midnight", "play_swing"],
    ["grand_constellation", "play_gemini_stars"],
    ["ai_girls_party", "play_waltz"],
  ]) {
    const re = new RegExp(`id:\\s*"${eggId}"[^\\n]*?fxDur:\\s*(\\d+)`);
    const em = petHtml.match(re);
    assert.ok(em, `Missing ${eggId} definition`);
    const fxDur = Number(em[1]);
    const clipDurMs = Math.round((manifest.clips[clipKey].duration || 6.26) * 1000);
    assert.ok(fxDur <= clipDurMs, `${eggId} fxDur ${fxDur}ms should not exceed ${clipKey} duration ${clipDurMs}ms`);
  }
});

test("high/medium/low hardware presets and custom optimization parameters persist, auto-derive custom tier, compile inline scripts, and localize in all 5 languages", async t => {
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const themeRoot = path.resolve(run.dir, "..");
  const customThemeDir = path.join(themeRoot, "themes", "custom");
  fs.mkdirSync(customThemeDir, { recursive: true });
  fs.writeFileSync(path.join(customThemeDir, "bg.jpg"), Buffer.alloc(2048, 7));
  fs.writeFileSync(path.join(customThemeDir, "bg.mp4"), Buffer.alloc(70000, 9));

  const postPrefs = async (patch) => {
    const res = await fetch(base + "/api/pet-prefs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    assert.equal(res.status, 200);
    return res.json();
  };
  const postWp = async (patch) => {
    const res = await fetch(base + "/api/wallpaper", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    assert.equal(res.status, 200);
    return res.json();
  };

  // 1. Default High tier state
  const h0 = await (await fetch(base + "/health")).json();
  assert.equal(h0.perfPreset, "high");
  assert.equal(h0.perfGlassQuality, "high");
  assert.equal(h0.perfVideoPauseUnfocused, false);
  assert.equal(h0.perfPetFps, 60);
  assert.equal(h0.perfSidebarArt, "full");
  assert.equal(h0.perfAuraParticles, "full");
  assert.equal(h0.perfSnowFx, true);
  assert.equal(h0.gpuAcceleration, true);

  // 2. Switch to Medium tier -> updates all 11 knobs while preserving gpuAcceleration
  const medRes = await postPrefs({ perfPreset: "medium" });
  assert.equal(medRes.perfPreset, "medium");
  assert.equal(medRes.bgMode, "video");
  assert.equal(medRes.perfVideoPauseUnfocused, true);
  assert.equal(medRes.perfGlassQuality, "lite");
  assert.equal(medRes.perfPetFps, 30);
  assert.equal(medRes.perfSidebarArt, "eco");
  assert.equal(medRes.perfAuraParticles, "lite");
  assert.equal(medRes.specularGlow, false);
  assert.equal(medRes.textureEnabled, true);
  assert.equal(medRes.petShadow, true);
  assert.equal(medRes.perfSnowFx, true);
  assert.equal(medRes.splashMode, "fast");
  assert.equal(medRes.splashEnabled, true);
  assert.equal(medRes.gpuAcceleration, true);

  // 3. Tweak a single custom parameter -> auto-derives "custom"; revert -> snaps back to "medium"
  const customRes = await postPrefs({ perfGlassQuality: "off" });
  assert.equal(customRes.perfPreset, "custom");
  assert.equal(customRes.perfGlassQuality, "off");
  const snapBackRes = await postPrefs({ perfGlassQuality: "lite" });
  assert.equal(snapBackRes.perfPreset, "medium");

  // 4. Switch to Low tier -> switches wallpaper to 2K static ("image") and turns off heavy FX
  const lowRes = await postPrefs({ perfPreset: "low" });
  assert.equal(lowRes.perfPreset, "low");
  assert.equal(lowRes.bgMode, "image");
  assert.equal(lowRes.perfVideoPauseUnfocused, true);
  assert.equal(lowRes.perfGlassQuality, "off");
  assert.equal(lowRes.perfPetFps, 20);
  assert.equal(lowRes.perfSidebarArt, "off");
  assert.equal(lowRes.perfAuraParticles, "off");
  assert.equal(lowRes.specularGlow, false);
  assert.equal(lowRes.textureEnabled, false);
  assert.equal(lowRes.petShadow, false);
  assert.equal(lowRes.perfSnowFx, false);
  assert.equal(lowRes.splashMode, "off");
  assert.equal(lowRes.splashEnabled, false);
  assert.equal(lowRes.gpuAcceleration, true);
  const savedLow = JSON.parse(fs.readFileSync(path.join(run.dir, "prefs.json"), "utf8"));
  assert.equal(savedLow.perfPreset, "low");
  assert.equal(savedLow.bgMode, "image");

  // 5. Switch back to High tier -> restores 4K video decoding ("video") when wallpaper hasVideo=true
  const highRes = await postPrefs({ perfPreset: "high" });
  assert.equal(highRes.perfPreset, "high");
  assert.equal(highRes.bgMode, "video");
  assert.equal(highRes.perfGlassQuality, "high");
  assert.equal(highRes.perfPetFps, 60);
  assert.equal(highRes.perfSidebarArt, "full");
  assert.equal(highRes.perfAuraParticles, "full");
  assert.equal(highRes.perfSnowFx, true);
  assert.equal(highRes.splashMode, "full");

  // 6. Changing bgMode to "image" via /api/wallpaper while active wallpaper hasVideo=true derives "custom"
  await postWp({ bgMode: "image" });
  const hAfterImg = await (await fetch(base + "/health")).json();
  assert.equal(hAfterImg.bgMode, "image");
  assert.equal(hAfterImg.perfPreset, "custom");

  // 6b. Rotating from an image-only wallpaper (high + image) to a video wallpaper reconciles bgMode="video" & stays "high"
  const galleryDir = path.join(themeRoot, "themes", "gallery");
  fs.mkdirSync(galleryDir, { recursive: true });
  fs.writeFileSync(path.join(galleryDir, "img_only.jpg"), Buffer.alloc(2048, 3));
  fs.writeFileSync(path.join(galleryDir, "catalog.json"), JSON.stringify({
    wallpapers: [
      { id: "default", builtin: true, bundledVideo: true, imageRelPath: "themes/custom/bg.jpg", videoRelPath: "themes/custom/bg.mp4" },
      { id: "img_only", builtin: true, bundledVideo: false, imageRelPath: "themes/gallery/img_only.jpg", videoRelPath: "" },
    ],
  }));
  await postWp({ bgWallpaperId: "img_only", bgMode: "image" });
  await postPrefs({ perfPreset: "high" });
  const hImgHigh = await (await fetch(base + "/health")).json();
  assert.equal(hImgHigh.perfPreset, "high");
  assert.equal(hImgHigh.bgMode, "image");
  const rotRes = await (await fetch(base + "/api/wallpaper/rotate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order: "sequential" }),
  })).json();
  assert.equal(rotRes.ok, true);
  assert.equal(rotRes.nextId, "default");
  const hAfterRot = await (await fetch(base + "/health")).json();
  assert.equal(hAfterRot.bgMode, "video");
  assert.equal(hAfterRot.perfPreset, "high");

  // 6c. Upgrade-era prefs.json without perfPreset preserves all existing user fields (no TDZ reset),
  // and mismatched persisted perfPreset="high" with low knobs validates to "custom".
  const upgPort = await unusedPort(t);
  const upgRun = isolatedCompanion(t, upgPort, { HAKIMI_WIN_WATCHDOG: "1" });
  await upgRun.closed;
  fs.unlinkSync(path.join(upgRun.dir, ".companion-shutdown"));
  fs.writeFileSync(path.join(upgRun.dir, "prefs.json"), JSON.stringify({
    language: "en",
    sizePx: 320,
    bgWallpaperId: "default",
    perfPreset: "high",
    perfPetFps: 20,
    perfGlassQuality: "off",
  }));
  const upgChild = spawn(process.execPath, ["--import", "./guard.mjs", "loop-companion.mjs"], {
    cwd: upgRun.dir,
    windowsHide: true,
    timeout: 12000,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: { ...process.env, APPDATA: upgRun.dir, LOCALAPPDATA: upgRun.dir, USERPROFILE: upgRun.dir, HOME: upgRun.dir,
      HAKIMI_PORT: String(upgPort), PET_HOST_MODE: "embedded", HAKIMI_WIN_WATCHDOG: "", HAKIMI_RESTART_PID: "" },
  });
  t.after(() => { try { upgChild.kill(); } catch {} });
  let upgHealth = null;
  for (let i = 0; i < 80 && !upgHealth; i++) {
    await delay(40);
    upgHealth = await probeCompanion(upgPort);
  }
  assert.ok(upgHealth);
  assert.equal(upgHealth.language, "en");
  assert.equal(upgHealth.perfPreset, "custom");
  const upgPrefs = await (await fetch(`http://127.0.0.1:${upgPort}/api/pet-prefs`)).json();
  assert.equal(upgPrefs.sizePx, 320);
  upgChild.kill();
  await once(upgChild, "close");

  // 7. Compile pet-window.html inline <script> via vm.Script & verify DPR / particle gating / 4-button sidebar
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const scriptBlocks = [...petHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptBlocks.length >= 1, "Expected inline script in pet-window.html");
  for (const [, code] of scriptBlocks) {
    assert.doesNotThrow(() => new vm.Script(code, { filename: "pet-window-inline.js" }));
  }
  assert.equal((petHtml.match(/\bparticles\.push\(/g) || []).length, 2);
  const dprHelper = vm.runInNewContext(
    petHtml.slice(petHtml.indexOf("function resolvePetMaxDpr"), petHtml.indexOf("function applyMaterialAttrs")) +
    "\nresolvePetMaxDpr",
    { prefs: { gpuAcceleration: false, perfPetFps: 20 } }
  );
  assert.equal(dprHelper({ gpuAcceleration: false, perfPetFps: 20 }), 1);
  assert.equal(dprHelper({ gpuAcceleration: false, perfPetFps: 60 }), 1.5);
  assert.equal(dprHelper({ gpuAcceleration: true, perfPetFps: 60 }), 2);

  assert.match(petHtml, /data-perf-tier=/);
  assert.match(petHtml, /data-perf-glass=/);
  assert.match(petHtml, /data-perf-fps=/);
  assert.match(petHtml, /data-perf-art=/);
  assert.match(petHtml, /data-perf-fx=/);
  assert.match(petHtml, /data-perf-bool=/);

  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrc, /html\[data-gh-glass="lite"\]/);
  assert.match(lcSrc, /html\[data-gh-glass="off"\]/);
  assert.match(lcSrc, /dataset\.ghVidUnfocus/);
  assert.match(lcSrc, /window\.__ghSyncPerfPipelines/);
  assert.match(lcSrc, /SIDEBAR_STYLE_POP_ID/);
  assert.match(lcSrc, /styleBtn\.dataset\.ghRole = "style"/);
  assert.match(lcSrc, /cfgBtn\.dataset\.ghRole = "settings"/);
  assert.match(lcSrc, /openPeekPanel\(true, \{ anchor: "sidebar", tab: "settings" \}\)/);
  assert.doesNotMatch(lcSrc, /row\.appendChild\(matBtn\)/);
  assert.doesNotMatch(lcSrc, /row\.appendChild\(blurBtn\)/);
  assert.doesNotMatch(lcSrc, /row\.appendChild\(dimBtn\)/);

  // 8. Verify 5-language localization coverage for all new performance preset & custom keys
  const perfI18nKeys = [
    "set.perfTitle",
    "set.perfQuickLabel",
    "set.perfMoreBtn",
    "set.perfExpandBtn",
    "set.perfFoldBtn",
    "set.perfTiers.high",
    "set.perfTiers.medium",
    "set.perfTiers.low",
    "set.perfTiers.custom",
    "set.perfDescHigh",
    "set.perfDescMedium",
    "set.perfDescLow",
    "set.perfDescCustom",
    "set.perfBgDecodeLabel",
    "set.perfBgVideo",
    "set.perfBgImage",
    "set.perfVidUnfocusLabel",
    "set.perfGlassLabel",
    "set.perfGlassOpts.high",
    "set.perfGlassOpts.lite",
    "set.perfGlassOpts.off",
    "set.perfFpsLabel",
    "set.perfFpsOpts.f60",
    "set.perfFpsOpts.f30",
    "set.perfFpsOpts.f20",
    "set.perfSidebarArtLabel",
    "set.perfArtOpts.full",
    "set.perfArtOpts.eco",
    "set.perfArtOpts.off",
    "set.perfAuraFxLabel",
    "set.perfFxOpts.full",
    "set.perfFxOpts.lite",
    "set.perfFxOpts.off",
    "set.perfSnowLabel",
    "toast.perfHigh",
    "toast.perfMedium",
    "toast.perfLow",
    "toast.perfCustomUpdated",
    "toast.wpVideoMode",
    "toast.wpImageMode",
    "sidebar.styleTitle",
    "sidebar.settingsTitle",
    "sidebar.stylePresetLabel",
    "sidebar.styleBlurLabel",
    "sidebar.styleDimLabel",
  ];
  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    for (const key of perfI18nKeys) {
      const text = i18n.t(lang, key);
      assert.ok(typeof text === "string" && text.length > 0 && text !== key, `Missing ${lang} key ${key}`);
    }
  }
});

test("model selector menu and nested submenus ship optical glass tokens across all 4 presets and no-blur fallback", () => {
  const src = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  // All 4 presets define dedicated translucent menu tokens (--gh-menu-a/b/c/solid/item-hover/bar/check)
  const menuATokens = [...src.matchAll(/--gh-menu-a:\s*rgba\(/g)];
  assert.equal(menuATokens.length, 4, "all 4 material presets must define --gh-menu-a");
  assert.match(src, /html:is\(\[data-gh-glass="off"\], \[data-gh-gpu="0"\]\) :is\(\[role="menu"\]/);
  assert.match(src, /html \[role="menu"\]\.agy-overlay:has\(\[data-testid="model-selector-panel"\]\)/);
  assert.match(src, /html \[role="menu"\]\.agy-overlay:has\(\[data-testid="orchestrator-picker-row"\]\)/);
  assert.match(src, /html \[role="menu"\]\.agy-overlay:has\(:is\(\[data-testid="model-selector-effort-header"\], \[data-testid="model-selector-effort-option"\], \[data-testid="orchestrator-picker-effort"\]\)\)/);
  assert.match(src, /html \[role="menu"\]\.agy-overlay:has\(\[data-testid="model-quota-panel"\]\)/);
  assert.match(src, /\[data-testid="model-selector-orchestrator"\] > span:first-child > span\[data-icon\]:empty/);
  assert.match(src, /\[data-testid="model-selector-trigger"\]\[data-model-label\^="Orchestrator" i\]:not\(:has\(\[data-icon\], img\[data-testid="model-selector-icon"\]\)\)::before/);
  assert.match(src, /:is\(\[data-testid="model-selector-effort-option"\], \[data-testid="orchestrator-picker-effort"\]\):is\(\[data-effort="xhigh"\], \[data-effort="max"\]\)/);
  // Daylight overrides live inside @layer ghDaylightSurfaces so layered !important beats unlayered dark rules
  const layerStart = src.indexOf("@layer ghDaylightSurfaces {");
  const layerEnd = src.indexOf("\n    }\n    html[data-gh-preset=\"daylight\"] body :is(.agy-dialog", layerStart);
  assert.ok(layerStart > 0 && layerEnd > layerStart, "@layer ghDaylightSurfaces bounds should exist");
  const layerSlice = src.slice(layerStart, layerEnd);
  assert.match(layerSlice, /html\[data-gh-preset="daylight"\] :is\(\[role="menu"\], \[role="listbox"\]:not\(:empty\)/);
  assert.match(layerSlice, /html\[data-gh-preset="daylight"\] \[data-testid="model-selector-orchestrator"\] > span:first-child > span\[data-icon\]:empty/);
  assert.match(layerSlice, /html\[data-gh-preset="daylight"\] \[data-testid="model-quota-panel"\] \.grid/);
  assert.match(src, /html:has\(\[data-testid="model-selector-effort-group-row"\]\.text-secondary-foreground:is\(\[data-popup-open\], \[aria-expanded="true"\]\)\) \[role="menu"\]\.agy-overlay \[role="menuitemradio"\]:is\(\[data-checked\], \[aria-checked="true"\]\):has\(\[data-testid="model-selector-effort-option"\]\)/);
  assert.match(layerSlice, /html\[data-gh-preset="daylight"\]:has\(\[data-testid="model-selector-effort-group-row"\]\.text-secondary-foreground:is\(\[data-popup-open\], \[aria-expanded="true"\]\)\) \[role="menu"\]\.agy-overlay \[role="menuitemradio"\]:is\(\[data-checked\], \[aria-checked="true"\]\):has\(\[data-testid="model-selector-effort-option"\]\)/);
});

test("dev and stable updates check remote metadata and verify local Git SHA-1 hashes before pulling (no force-pull bypass)", async t => {
  const root = temporary(t);
  const origNoProxy = process.env.NO_PROXY;
  process.env.NO_PROXY = "*";
  t.after(() => {
    if (origNoProxy === undefined) delete process.env.NO_PROXY;
    else process.env.NO_PROXY = origNoProxy;
  });
  const compBuf = Buffer.from('const VERSION = "11.33-dev.4";\nexport default true;\n');
  const verBuf = Buffer.from(JSON.stringify({ version: "11.33-dev.4", branch: "dev" }));
  const assets = {
    "gemini-loop/loop-companion.mjs": compBuf,
    "gemini-loop/version.json": verBuf,
    "gemini-loop/sheets/manifest.json": Buffer.from('{"clips":{}}'),
    "themes/custom/bg.mp4": Buffer.alloc(64, 1),
    "themes/custom/bg.jpg": Buffer.alloc(32, 2),
  };
  for (const [rel, buf] of Object.entries(assets)) {
    const dest = path.join(root, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
  }
  const sha = b => createHash("sha1").update("blob " + b.length + "\0").update(b).digest("hex");
  const makeTree = files => Object.entries(files).map(([p, b]) => ({ type: "blob", mode: "100644", path: p, sha: sha(b), size: b.length }));

  const shaSame = "a".repeat(40);
  const shaChanged = "b".repeat(40);
  let activeSha = shaSame;
  let remoteFiles = { ...assets, ".gitignore": Buffer.from("node_modules/\n"), ".github/ISSUE_TEMPLATE/bug_report.yml": Buffer.from("name: Bug\n") };
  let treeFetches = 0;
  let blobDownloads = 0;

  t.mock.method(https, "get", (url, opts, callback) => {
    let body;
    if (url.pathname.endsWith("/info/refs")) {
      body = Buffer.from(`${activeSha} refs/heads/dev\n`);
    } else if (url.pathname.endsWith("/" + activeSha + "/gemini-loop/version.json")) {
      body = remoteFiles["gemini-loop/version.json"];
    } else if (url.pathname.endsWith("/" + activeSha + "/gemini-loop/loop-companion.mjs")) {
      if (opts?.headers?.Range) body = remoteFiles["gemini-loop/loop-companion.mjs"];
      else { blobDownloads += 1; body = remoteFiles["gemini-loop/loop-companion.mjs"]; }
    } else if (url.pathname.endsWith("/git/trees/" + activeSha)) {
      treeFetches += 1;
      body = Buffer.from(JSON.stringify({ tree: makeTree(remoteFiles) }));
    } else {
      throw new Error("Unexpected offline request: " + url.pathname);
    }
    const res = Object.assign(Readable.from([body]), { statusCode: 200, complete: true, headers: {} });
    queueMicrotask(() => callback(res));
    return Object.assign(new EventEmitter(), { setTimeout() {} });
  });

  // 1. Even with empty currentCommitSha & root .gitignore/.github absent locally, matching hashes => hasUpdate: false
  const resMatch = await checkRemoteVersion({
    currentVersion: "11.33-dev.4",
    currentCommitSha: "",
    branch: "dev",
    targetRoot: root,
    verifyHashes: true,
    includeTreeDiff: true,
  });
  assert.equal(resMatch.hashVerified, true);
  assert.equal(resMatch.changedFiles, 0);
  assert.equal(resMatch.hasUpdate, false);
  assert.equal(resMatch.devCommitUpdated, false);
  assert.equal(blobDownloads, 0);

  // 1b. Newer local dev build must never be downgraded to older remote dev HEAD
  const resNewerLocal = await checkRemoteVersion({
    currentVersion: "11.33-dev.5",
    currentCommitSha: "",
    branch: "dev",
    targetRoot: root,
    verifyHashes: true,
  });
  assert.equal(resNewerLocal.hasUpdate, false);
  assert.equal(resNewerLocal.devCommitUpdated, false);

  // 2. When a tracked file changes on dev (even WITHOUT bumping version!), hash verification flags hasUpdate: true
  activeSha = shaChanged;
  const updatedComp = Buffer.from('const VERSION = "11.33-dev.4";\nexport default "patched";\n');
  remoteFiles = { ...remoteFiles, "gemini-loop/loop-companion.mjs": updatedComp };
  const prevTrees = treeFetches;
  const resDiff = await checkRemoteVersion({
    currentVersion: "11.33-dev.4",
    currentCommitSha: shaSame,
    branch: "dev",
    targetRoot: root,
    verifyHashes: true,
    includeTreeDiff: true,
  });
  assert.equal(resDiff.hashVerified, true);
  assert.equal(resDiff.changedFiles, 1);
  assert.equal(resDiff.hasUpdate, true);
  assert.equal(resDiff.devCommitUpdated, true);
  assert.equal(treeFetches, prevTrees + 1);

  // 3. Passing prefetchedTreeDiff into applyUpdateFromUrl reuses verified diff without a duplicate /git/trees call
  const applyRes = await applyUpdateFromUrl({
    branch: "dev",
    targetRoot: root,
    zipUrl: "https://github.com/" + DEFAULT_REPO + "/archive/refs/heads/dev.zip",
    prefetchedTreeDiff: resDiff.treeDiff,
  });
  assert.equal(applyRes.method, "delta");
  assert.equal(applyRes.changedCount, 1);
  assert.equal(treeFetches, prevTrees + 1, "prefetchedTreeDiff must avoid redundant tree API request");
  assert.equal(blobDownloads, 1);
  assert.equal(fs.readFileSync(path.join(root, "gemini-loop/loop-companion.mjs"), "utf8"), updatedComp.toString("utf8"));

  // 4. Verify UI & companion removed dev force-pull bypass and localized all 5 languages
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const petSrc = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.doesNotMatch(lcSrc, /isDevDirectPull/);
  assert.match(lcSrc, /if \(!checkRes\.hasUpdate \|\| \(checkRes\.hashVerified && Number\(checkRes\.changedFiles \|\| 0\) === 0\)\)/);
  assert.match(petSrc, /const updShowInstall = Boolean\(upd\.hasUpdate && !upd\.installing && !updReadyRestart && !updRestarting\);/);
  assert.doesNotMatch(petSrc, /upd\.hasUpdate \|\| updChannel === "dev"/);
  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    for (const key of ["set.channelHintDev", "set.verifyingHash", "set.upToDateVerified", "set.devCommitHashFound", "set.updateFoundHash"]) {
      const text = i18n.t(lang, key);
      assert.ok(typeof text === "string" && text.length > 0 && text !== key, `Missing ${lang} key ${key}`);
    }
  }
});

test("composer status bar widgets (effort slider & context/compact dock) default ON, toggle independently, persist, and localize in all 5 languages", async t => {
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const health0 = await (await fetch(base + "/health")).json();
  assert.equal(health0.codexEffortSlider, true);
  assert.equal(health0.contextMeterDock, true);

  const postPrefs = async (payload) => {
    const r = await fetch(base + "/api/pet-prefs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(r.status, 200);
    return r.json();
  };

  // Toggle contextMeterDock OFF while keeping codexEffortSlider ON
  const p1 = await postPrefs({ contextMeterDock: false });
  assert.equal(p1.contextMeterDock, false);
  assert.equal(p1.codexEffortSlider, true);
  const h1 = await (await fetch(base + "/health")).json();
  assert.equal(h1.contextMeterDock, false);
  assert.equal(h1.codexEffortSlider, true);

  // Toggle codexEffortSlider OFF as well and check persistence in prefs.json
  const p2 = await postPrefs({ codexEffortSlider: false });
  assert.equal(p2.codexEffortSlider, false);
  assert.equal(p2.contextMeterDock, false);
  const saved = JSON.parse(fs.readFileSync(path.join(run.dir, "prefs.json"), "utf8"));
  assert.equal(saved.codexEffortSlider, false);
  assert.equal(saved.contextMeterDock, false);

  // Restore both to ON
  const p3 = await postPrefs({ codexEffortSlider: true, contextMeterDock: true });
  assert.equal(p3.codexEffortSlider, true);
  assert.equal(p3.contextMeterDock, true);

  // Verify injected script guards, sidebar quick popover stays decluttered, pet-window Settings switches, and inline JS syntax
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrc, /let contextMeterDockEnabled = \$\{currentPrefs\.contextMeterDock !== false \? "true" : "false"\};/);
  assert.match(lcSrc, /const needsMeter = contextMeterDockEnabled && !document\.getElementById\(CTX_DOCK_ID\);/);
  assert.match(lcSrc, /if \(!contextMeterDockEnabled\) \{[\s\S]{0,240}cleanupContextMeterDock\(\);/);
  assert.doesNotMatch(lcSrc, /data-sp-toggle="codexEffortSlider"/);
  assert.doesNotMatch(lcSrc, /data-sp-toggle="contextMeterDock"/);
  assert.match(lcSrc, /if \(typeof p\?\.contextMeterDock === "boolean"\)/);

  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.match(petHtml, /contextMeterDock: true,/);
  assert.match(petHtml, /data-opt="codexEffortSlider"/);
  assert.match(petHtml, /data-opt="contextMeterDock"/);
  const scriptBlocks = [...petHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, code] of scriptBlocks) {
    assert.doesNotThrow(() => new vm.Script(code, { filename: "pet-window-inline.js" }));
  }

  // Verify 5-language localization coverage
  const keys = [
    "set.composerBarTitle",
    "set.composerBarHint",
    "set.codexSliderLabel",
    "set.contextDockLabel",
    "toast.codexSliderOn",
    "toast.codexSliderOff",
    "toast.contextDockOn",
    "toast.contextDockOff",
  ];
  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    for (const key of keys) {
      const text = i18n.t(lang, key);
      assert.ok(typeof text === "string" && text.length > 0 && text !== key, `Missing ${lang} key ${key}`);
    }
  }
});

test("custom accent colors (Issue #17) separate light/dark presets, reject invalid hex, variableize Daylight th, persist, and localize in all 5 languages", async t => {
  const { run, base } = await readyCompanion(t, await unusedPort(t));

  const initPrefs = await (await fetch(base + "/api/pet-prefs")).json();
  assert.deepEqual(initPrefs.accentColors, {
    light: { strongInk: "", codeInk: "", linkInk: "", syncTableHeader: true },
    dark: { strongInk: "", codeInk: "", linkInk: "", syncTableHeader: true },
  });

  // Update light (Daylight) palette via /api/wallpaper including 3-digit shorthand hex
  const wpRes = await fetch(base + "/api/wallpaper", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accentColors: {
        light: { strongInk: "#b45309", codeInk: "#36c", linkInk: "0369a1", syncTableHeader: false },
      },
    }),
  });
  assert.equal(wpRes.status, 200);
  const wpJson = await wpRes.json();
  assert.deepEqual(wpJson.accentColors.light, {
    strongInk: "#b45309",
    codeInk: "#3366cc",
    linkInk: "#0369a1",
    syncTableHeader: false,
  });
  assert.deepEqual(wpJson.accentColors.dark, {
    strongInk: "",
    codeInk: "",
    linkInk: "",
    syncTableHeader: true,
  });

  // Update dark palette via /api/pet-prefs independently without clobbering light
  const pDark = await (await fetch(base + "/api/pet-prefs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accentColors: {
        dark: { strongInk: "#ffd27d", codeInk: "#e8f1ff", linkInk: "#7dd3fc", syncTableHeader: true },
      },
    }),
  })).json();
  assert.equal(pDark.accentColors.light.strongInk, "#b45309");
  assert.equal(pDark.accentColors.dark.strongInk, "#ffd27d");
  assert.equal(pDark.accentColors.dark.linkInk, "#7dd3fc");

  // Reject malformed / CSS-injection strings without corrupting stored values
  const pBad = await (await fetch(base + "/api/pet-prefs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accentColors: {
        light: { strongInk: "red; background:url(evil)", codeInk: "#zzzzzz", linkInk: 12345 },
        dark: "not-an-object",
      },
    }),
  })).json();
  assert.equal(pBad.accentColors.light.strongInk, "#b45309");
  assert.equal(pBad.accentColors.light.codeInk, "#3366cc");
  assert.equal(pBad.accentColors.light.linkInk, "#0369a1");
  assert.equal(pBad.accentColors.dark.strongInk, "#ffd27d");

  // Reset only light bucket via null while keeping dark intact
  const pResetLight = await (await fetch(base + "/api/wallpaper", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accentColors: { light: null } }),
  })).json();
  assert.deepEqual(pResetLight.accentColors.light, {
    strongInk: "",
    codeInk: "",
    linkInk: "",
    syncTableHeader: true,
  });
  assert.equal(pResetLight.accentColors.dark.strongInk, "#ffd27d");

  const saved = JSON.parse(fs.readFileSync(path.join(run.dir, "prefs.json"), "utf8"));
  assert.equal(saved.accentColors.dark.strongInk, "#ffd27d");
  assert.equal(saved.accentColors.light.strongInk, "");

  // Verify Daylight & Dark th CSS variableization and cleanup hooks in loop-companion.mjs
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrc, /html\[data-gh-preset="daylight"\] :is\(\.md-table-host, \.agy-md-table\) th \{\s*color: var\(--gh-th-ink, #39288a\) !important;/);
  assert.match(lcSrc, /html :is\(\.md-table-host, \.agy-md-table\) th \{\s*color: var\(--gh-th-ink, var\(--gh-strong-ink, #fff1d4\)\) !important;/);
  assert.match(lcSrc, /window\.__ghApplyAccentColors =/);
  assert.match(lcSrc, /clearAccentColorInlineVars\(\);/);

  // Verify pet-window.html Theme tab accent color UI & script syntax
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.match(petHtml, /class="accent-card"/);
  assert.match(petHtml, /data-accent-picker=/);
  assert.match(petHtml, /data-accent-hex=/);
  assert.match(petHtml, /data-accent-sync-th="1"/);
  assert.match(petHtml, /data-accent-reset="1"/);
  const scriptBlocks = [...petHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, code] of scriptBlocks) {
    assert.doesNotThrow(() => new vm.Script(code, { filename: "pet-window-accent.js" }));
  }

  // Verify 5-language localization coverage
  const keys = [
    "wp.accentTitle",
    "wp.accentModeLight",
    "wp.accentModeDark",
    "wp.accentResetBtn",
    "wp.accentStrongLabel",
    "wp.accentCodeLabel",
    "wp.accentLinkLabel",
    "wp.accentSyncThLabel",
    "wp.accentHint",
    "wp.accentDefaultPh",
    "wp.accentPalettesLight.default",
    "wp.accentPalettesLight.amber",
    "wp.accentPalettesDark.default",
    "wp.accentPalettesDark.gold",
    "toast.accentUpdated",
    "toast.accentReset",
    "toast.accentInvalidHex",
  ];
  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    for (const key of keys) {
      const text = i18n.t(lang, key);
      assert.ok(typeof text === "string" && text.length > 0 && text !== key, `Missing ${lang} key ${key}`);
    }
  }
});

test("desktop side-edge dock/peek animation & double-click/middle-click focus Antigravity (Issue #16) persist, keep Win/Mac parity, and localize in all 5 languages", async t => {
  const { run, base } = await readyCompanion(t, await unusedPort(t));

  const initPrefs = await (await fetch(base + "/api/pet-prefs")).json();
  assert.equal(initPrefs.petDblClickAction, "focusAgy");

  // Toggle petDblClickAction and reject invalid values
  const pPanel = await (await fetch(base + "/api/pet-prefs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ petDblClickAction: "panel" }),
  })).json();
  assert.equal(pPanel.petDblClickAction, "panel");

  const pInvalid = await (await fetch(base + "/api/pet-prefs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ petDblClickAction: "shell-exec" }),
  })).json();
  assert.equal(pInvalid.petDblClickAction, "panel");

  const saved = JSON.parse(fs.readFileSync(path.join(run.dir, "prefs.json"), "utf8"));
  assert.equal(saved.petDblClickAction, "panel");

  // /api/focus-agy responds cleanly on POST and rejects GET with 405
  const getFocus = await fetch(base + "/api/focus-agy");
  assert.equal(getFocus.status, 405);
  const postFocus = await fetch(base + "/api/focus-agy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trigger: "dblclick" }),
  });
  assert.equal(postFocus.status, 200);
  const focusJson = await postFocus.json();
  assert.equal(focusJson.ok, true);
  assert.equal(typeof focusJson.focused, "boolean");
  assert.equal(typeof focusJson.cdpTargetsFocused, "number");

  // Verify Windows & macOS native host parity for Desktop side-edge dock/peek + reliable Antigravity focus
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  assert.match(winCs, /GetDesktopPetBounds\(/);
  assert.match(winCs, /HasAdjacentMonitorOnSide\(/);
  assert.match(winCs, /NotifySideDockState\(/);
  assert.match(winCs, /window\.__petOnSideDock/);
  assert.match(winCs, /DockToSideEdge\(/);
  assert.match(winCs, /FindAntigravityWindowForFocus\(/);
  assert.match(winCs, /FocusAntigravityMainWindow\(/);
  assert.match(winCs, /AttachThreadInput\(/);
  assert.match(winCs, /window\.__petOnFocusAgyResult/);
  assert.match(winCs, /else if \(type == "dockSideEdge"\)/);

  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");
  assert.match(macJs, /function getDesktopPetBoundsAppKit\(/);
  assert.match(macJs, /function hasAdjacentScreenOnSide\(/);
  assert.match(macJs, /function notifySideDockState\(/);
  assert.match(macJs, /window\.__petOnSideDock/);
  assert.match(macJs, /function dockToSideEdge\(/);
  assert.match(macJs, /else if \(type === "dockSideEdge"\)/);
  assert.match(macJs, /NSApplicationActivateAllWindows/);
  assert.match(macJs, /window\.__petOnFocusAgyResult/);
  // Ensure desktop mode syncBindingTick does NOT clear side dock every 350ms
  assert.doesNotMatch(macJs, /if \(!boundToAgy\) \{\s*clearSideDock\(\);/);

  // Verify pet-window.html visual state, middle-click, double-click, and settings UI
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.match(petHtml, /window\.__petOnSideDock = function/);
  assert.match(petHtml, /window\.__petOnFocusAgyResult = function/);
  assert.match(petHtml, /function summonAntigravity\(/);
  assert.match(petHtml, /body\.side-docked\.side-dock-peeking #canvas-box/);
  assert.match(petHtml, /e\.button === 1/);
  assert.match(petHtml, /data-dblclick-act=/);
  assert.match(petHtml, /data-cmd="focus-agy"/);
  assert.match(petHtml, /data-cmd="edge-dock-right"/);

  // Verify 5-language localization coverage
  const keys = [
    "sc.focusAgy",
    "sc.edgeDockRight",
    "sc.edgeUndock",
    "set.dblClickLabel",
    "set.dblClickHint",
    "set.dblClickOpts.focusAgy",
    "set.dblClickOpts.panel",
    "set.dblClickOpts.pat",
    "toast.dblClickFocusAgy",
    "toast.dblClickPanel",
    "toast.dblClickPat",
    "toast.focusAgyOk",
    "toast.focusAgyRestored",
    "toast.focusAgyNotFound",
    "toast.sideDockRight",
    "toast.sideDockLeft",
    "toast.sideUndock",
  ];
  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    for (const key of keys) {
      const text = i18n.t(lang, key);
      assert.ok(typeof text === "string" && text.length > 0 && text !== key, `Missing ${lang} key ${key}`);
    }
  }
});

test("Codex audit behavioral regressions: rapid preset reversal, sparse accent merge, non-recursive focus, reqId dedupe, triple-click timing & left-undock", () => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");

  // 1) Simulate applyThemePresetSmooth rapid reversal (crystal -> daylight -> crystal within 40ms)
  const swapMatch = lcSrc.match(/let themeSwapSeq = 0;[\s\S]*?window\.__ghApplyThemePreset = applyThemePresetSmooth;/);
  assert.ok(swapMatch, "applyThemePresetSmooth block must exist");
  let nextTimerId = 1;
  const timers = new Map();
  let nowFake = 0;
  const appliedAccentPresets = [];
  const docEl = { dataset: { ghPreset: "crystal" } };
  const veilNode = { id: "gemini-hakimi-theme-veil", style: {}, removed: false, remove() { this.removed = true; } };
  const swapCtx = {
    instanceDisposed: false,
    THEME_VEIL_ID: "gemini-hakimi-theme-veil",
    currentAccentColors: { light: { strongInk: "#b45309" }, dark: { strongInk: "#ffd27d" } },
    document: {
      documentElement: docEl,
      body: { appendChild() {} },
      getElementById: (id) => (id === "gemini-hakimi-theme-veil" && !veilNode.removed ? veilNode : null),
      createElement: () => { veilNode.removed = false; return veilNode; },
    },
    window: { matchMedia: () => ({ matches: false }), __ghSplashActive: false },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    setTimeout: (fn, ms) => { const id = nextTimerId++; timers.set(id, { fn, at: nowFake + ms }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    isWorkbenchMinimized: () => false,
    applyAccentColorsToRoot: (preset) => { appliedAccentPresets.push(preset); },
    syncNativeTitleBarOverlay: () => {},
  };
  vm.runInNewContext(swapMatch[0], swapCtx);
  swapCtx.window.__ghApplyThemePreset("daylight");
  nowFake = 40;
  swapCtx.window.__ghApplyThemePreset("crystal");
  // Flush all remaining timers up to t=1000ms
  for (const [, entry] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
    nowFake = entry.at;
    entry.fn();
  }
  assert.equal(docEl.dataset.ghPreset, "crystal", "rapid crystal->daylight->crystal reversal must remain crystal");
  assert.equal(appliedAccentPresets.at(-1), "crystal", "final accent palette must match crystal");

  // 2) Simulate focusAntigravityWindowViaCdp rejecting CDP protocol error objects
  const focusCdpMatch = lcSrc.match(/async function focusAntigravityWindowViaCdp\(\) \{[\s\S]*?\n\}/);
  assert.ok(focusCdpMatch, "focusAntigravityWindowViaCdp must exist");
  const cdpCtx = {
    verifiedTargetMap: new Map([["ws://err1", 1], ["ws://ok1", 2]]),
    cdpSend: async (wsUrl) => {
      if (wsUrl === "ws://err1") return [{ error: { code: -32000, message: "denied" } }, { result: {} }];
      return [{ result: {} }, { result: { result: { value: "ok" } } }];
    },
  };
  vm.runInNewContext(focusCdpMatch[0] + "; globalThis.__run = focusAntigravityWindowViaCdp;", cdpCtx);
  return cdpCtx.__run().then((focusedCount) => {
    assert.equal(focusedCount, 1, "CDP protocol errors must not count as focused targets");

    // 3) Simulate pet-window.html focus dispatch (composer peek non-recursive, separate panel single dispatch, stale reqId ignored)
    const focusBlock = petHtml.match(/function settleFocusAgyResult\([\s\S]*?function summonAntigravity\([\s\S]*?\n    \}/);
    assert.ok(focusBlock, "focus dispatch block must exist");
    const runFocusScenario = ({ isPanel, isPeek, hasNative }) => {
      const sentNative = [];
      const sentCmd = [];
      const apiCalls = [];
      const bubbles = [];
      const pendingFetches = [];
      let tId = 1;
      const tMap = new Map();
      const ctx = {
        IS_PANEL_VIEW: isPanel,
        IS_EMBEDDED_HOST: false,
        BASE: "http://127.0.0.1:19829",
        prefs: { sizePx: 240 },
        canvasBox: { clientWidth: 360, clientHeight: 240 },
        window: hasNative ? { chrome: { webview: { postMessage() {} } } } : {},
        focusAgyReqSeq: 0,
        activeFocusAgyReqId: 0,
        focusAgySettled: true,
        pendingFocusAgyFallbackTimer: null,
        touchUserActivity: () => {},
        isPeekAuthoritative: () => isPeek,
        setPanelOpen: () => {},
        postNative: (m) => sentNative.push(m),
        sendPetCmd: (cmd, arg) => {
          sentCmd.push({ cmd, arg });
          if (isPeek) ctx.executeLocalFocusAgy(arg);
        },
        impulseJelly: () => {},
        spawnBurst: () => {},
        synthPlay: () => {},
        showBubble: (text, tone) => bubbles.push({ text, tone }),
        tt: (k) => k,
        setTimeout: (fn, ms) => { const id = tId++; tMap.set(id, { fn, ms }); return id; },
        clearTimeout: (id) => { tMap.delete(id); },
        fetch: (url) => {
          apiCalls.push(url);
          return new Promise((resolve) => pendingFetches.push(resolve));
        },
      };
      vm.runInNewContext(focusBlock[0], ctx);
      return { ctx, sentNative, sentCmd, apiCalls, bubbles, pendingFetches, tMap };
    };

    // 3a) Composer peek panel must NOT recurse infinitely
    const peekSc = runFocusScenario({ isPanel: true, isPeek: true, hasNative: false });
    assert.doesNotThrow(() => peekSc.ctx.summonAntigravity("shortcut"));
    assert.equal(peekSc.sentNative.length, 1);
    assert.equal(peekSc.sentCmd.length, 0);
    assert.equal(peekSc.apiCalls.length, 1);

    // 3b) Separate panel must dispatch ONCE (via sendPetCmd only, not also postNative)
    const panelSc = runFocusScenario({ isPanel: true, isPeek: false, hasNative: true });
    panelSc.ctx.summonAntigravity("shortcut");
    assert.equal(panelSc.sentNative.length, 0);
    assert.equal(panelSc.sentCmd.length, 1);
    assert.equal(panelSc.sentCmd[0].cmd, "focusAgy");

    // 3c) Desktop pet: untagged reqId=0 reply (from runAgvShortcut) must be ignored, and timeout fallback settles once
    const petSc = runFocusScenario({ isPanel: false, isPeek: false, hasNative: true });
    petSc.ctx.summonAntigravity("dblclick");
    assert.equal(petSc.sentNative.length, 1);
    const reqId = petSc.sentNative[0].reqId;
    assert.ok(reqId > 0);
    // Untagged legacy reply (reqId=0) must NOT settle active request or cancel fallback
    petSc.ctx.window.__petOnFocusAgyResult(true, "focused", 0);
    assert.equal(petSc.bubbles.length, 0, "untagged reqId=0 focus reply must be ignored");
    // Fire timeout fallback
    for (const [, t] of [...petSc.tMap.entries()]) t.fn();
    assert.equal(petSc.apiCalls.length, 1);
    petSc.pendingFetches[0]({ json: async () => ({ focused: false }) });
    return Promise.resolve().then(() => Promise.resolve()).then(() => {
      assert.equal(petSc.bubbles.length, 1);
      assert.equal(petSc.bubbles[0].text, "toast.focusAgyNotFound");
      // Late native reply arrives after settlement -> must be ignored!
      petSc.ctx.window.__petOnFocusAgyResult(true, "focused", reqId);
      assert.equal(petSc.bubbles.length, 1, "late native reply after fallback settlement must not emit second bubble");

      // 4) Sparse accent delta merge, card-bound mode preservation, and forced commit rerender / deferred blur rerender
      const accentFnMatch = petHtml.match(/function flushPendingAccentDeltas\(\)[\s\S]*?function commitAccentBucketPatch\([\s\S]*?\n    \}/);
      assert.ok(accentFnMatch, "sparse accent merge functions must exist");
      const postedPayloads = [];
      const rerenderCalls = [];
      const accCtx = {
        BASE: "http://127.0.0.1:19829",
        prefs: { accentColors: { light: { strongInk: "", codeInk: "", linkInk: "", syncTableHeader: true }, dark: { strongInk: "", codeInk: "", linkInk: "", syncTableHeader: true } } },
        accentLivePostTimer: null,
        accentRerenderDeferred: false,
        pendingAccentDeltas: { light: {}, dark: {} },
        getAccentBucket: (m) => ({ ...accCtx.prefs.accentColors[m] }),
        enqueueCompanionPost: (_u, body) => postedPayloads.push(body),
        showBubble: () => {},
        renderQuickPanel: (force = false) => { rerenderCalls.push(force); },
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout: () => {},
      };
      vm.runInNewContext(accentFnMatch[0], accCtx);
      accCtx.commitAccentBucketPatch("dark", { codeInk: "#aabbcc" }, { rerender: false });
      assert.deepEqual(JSON.parse(JSON.stringify(postedPayloads[0])), { accentColors: { dark: { codeInk: "#aabbcc" } } }, "must post sparse delta only so concurrent strongInk edits are never clobbered");
      accCtx.commitAccentBucketPatch("dark", { strongInk: "#ffd27d" }, { forceRerender: true });
      assert.equal(rerenderCalls.at(-1), true, "final picker/hex commit must force panel rerender");
      assert.match(petHtml, /function renderQuickPanel\(force = false\)[\s\S]{0,800}accentRerenderDeferred = true;/);

      // 5) Timing boundary invariant, left-undock, composer edge transfer, physical monitor bounds, Windows verified focus & macOS visible check
      assert.match(petHtml, /const TAP_STREAK_WINDOW_MS = 280;[\s\S]*?TAP_STREAK_WINDOW_MS \+ 20/);
      assert.match(petHtml, /const reqEdge = sideDockState\.edge \? "clear" : "right";/);
      assert.match(petHtml, /cmd === "wand" \|\| cmd === "stroll" \|\| cmd === "dock" \|\| cmd === "dockSideEdge"/);
      assert.match(petHtml, /data-accent-mode="\$\{curAccentMode\}"/);
      assert.match(winCs, /Screen curSc = FindScreenForWorkArea\(curWa\);[\s\S]*?screens\[i\]\.Bounds/);
      assert.match(winCs, /GetOutermostWorkAreaForSide\(/);
      assert.match(winCs, /bool verifiedFg = !stillIconic && \(nowFg == agyHwnd/);
      assert.match(winCs, /private void DockToAntigravity\(\)\s*\{\s*ClearSideDock\(\);/);
      assert.match(macJs, /var curPhys = curSc \? curSc\.frame : curVf;/);
      assert.match(macJs, /getOutermostScreenVisibleFrame\(/);
      assert.match(macJs, /cachedAgyTopRect\.visible === false/);
      assert.match(macJs, /var okFocus = needReopen \? reopened : \(activated \|\| reopened\);/);
      assert.match(macJs, /function dockToAntigravity\(\) \{\s*clearSideDock\(\);/);
    });
  });
});

test("side-edge docking, macOS 125Hz zero-stall drag, uncut 64-frame side_peek + detach hop & double-Hakimi immunity (Win/Mac)", () => {
  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const manifestJson = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const sidePeekPath = path.join(source, "sheets", "side_peek.webp");

  // 0) Dedicated uncut 64-frame (8x8) side_peek.webp exists, is valid RIFF/WEBP, and preserves exact 106-clip catalog invariant
  assert.equal(Object.keys(manifestJson.clips).length, 106, "manifest.clips must preserve exact 106-clip catalog count");
  assert.equal(manifestJson.sidePeekFile, "side_peek.webp");
  assert.equal(manifestJson.sidePeekVer, "v6-aa10");
  assert.ok(fs.existsSync(sidePeekPath), "sheets/side_peek.webp must exist");
  const spBuf = fs.readFileSync(sidePeekPath);
  const spHead = spBuf.subarray(0, 12);
  assert.equal(spHead.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(spHead.subarray(8, 12).toString("ascii"), "WEBP");
  assert.ok(spBuf.length > 200 * 1024, "side_peek.webp v2 must be a full-resolution 64-frame sprite sheet");
  if (spBuf.subarray(12, 16).toString("ascii") === "VP8X") {
    const spW = 1 + (spBuf[24] | (spBuf[25] << 8) | (spBuf[26] << 16));
    const spH = 1 + (spBuf[27] | (spBuf[28] << 8) | (spBuf[29] << 16));
    assert.equal(spW, 4800, "side_peek.webp v2 must be 8x600=4800px wide");
    assert.equal(spH, 3200, "side_peek.webp v2 must be 8x400=3200px tall (64 frames)");
  }

  // 1) Wait-for-cursor-leave suppresses immediate post-drop bounce-out while keeping click/panel/wand wake instant
  assert.match(macJs, /var sideDockWaitCursorLeave = false;/);
  assert.match(macJs, /if \(sideDockWaitCursorLeave && !hoverOnPeek && \(!wasInsideWin \|\| lastIgnoresMouse\)\)/);
  assert.match(macJs, /var intentionalWake =[\s\S]{0,160}isPanelOpen \|\|[\s\S]{0,80}wandActive/);
  assert.match(winCs, /private bool _sideDockWaitCursorLeave = false;/);
  assert.match(winCs, /if \(_sideDockWaitCursorLeave && !hoverOnPeek && \(!_wasInsideWin \|\| _lastIgnoresMouse\)\)/);
  assert.match(winCs, /bool intentionalWake = _isPanelOpen \|\| _wandActive/);

  // 2) macOS zero-stall drag parity: 0ms in-memory snap zone (no sync HTTP, no 30s expiry cliff, async WKWebView occlusion probe for windowed mode), trackpad/3-finger dragSawNativeBtnDown guard, 125Hz instant boost
  const macSnapFnMatch = macJs.match(/function computeAppKitComposerSnapZone\([^)]*\) \{[\s\S]*?\n  \}/);
  assert.ok(macSnapFnMatch, "computeAppKitComposerSnapZone must exist");
  assert.doesNotMatch(macSnapFnMatch[0], /fetchComposerRectSync|fetchAgyWindowRectSync|isComposerOccludedByOtherApp|sendSynchronousRequest/, "beginNativeDrag snap-zone must never block on sync HTTP");
  assert.doesNotMatch(macSnapFnMatch[0], /composerRectReceivedAt\s*>\s*30000/, "windowed-mode composer snap must never expire after 30s of stillness");
  assert.match(macSnapFnMatch[0], /if \(!allowUnfocused && !frontIsAgy\) return null;/, "windowed-mode unfocused Antigravity must allow async occlusion verification");
  assert.match(macJs, /window\.__petRefreshSnapZone && window\.__petRefreshSnapZone\(/);
  assert.match(macJs, /else if \(type === "snapZoneProbe"\)/);
  assert.match(petHtml, /window\.__petRefreshSnapZone = \(seq, agyPid, cgX, cgY, checkOcc, needComposer\) =>/);
  const lcSrcSnap = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrcSnap, /if \(checkOcc && !sawAgyFront\) occluded = true;/);
  assert.match(lcSrcSnap, /const wantFresh = reqUrl\.searchParams\.get\("fresh"\) === "1";/);
  assert.match(macJs, /var dragSawNativeBtnDown = false;/);
  assert.match(macJs, /var dragArmSawNativeBtnDown = false;/);
  assert.match(macJs, /if \(nativeBtnDown\) \{\s*dragSawNativeBtnDown = true;\s*\} else if \(dragSawNativeBtnDown\) \{\s*finishNativeDrag\(\);/);
  assert.match(macJs, /var next = active \? 0\.008 : 0\.033;/);
  assert.match(macJs, /if \(type === "dragArm"\)[\s\S]{0,1100}updateMotionTimer\(\);/);

  // 3) Directional dragBrokeOutEdge, snappy 14/16px pull-out with detached=true, forced state sync before __petDragEnd
  assert.match(macJs, /var dragBrokeOutEdge = "";/);
  assert.match(macJs, /var magnetReleasePx = useIdeEnd \? 30 : 26;/);
  assert.match(macJs, /var snapInPx = useIdeDrag \? 30 : 26;\s*var breakOutPx = useIdeDrag \? 40 : 34;\s*var undockPullPx = useIdeDrag \? 16 : 14;/);
  assert.match(macJs, /if \(dragBrokeOutEdge === "right" && rawNx < db\.maxX - rearmClearPx\) dragBrokeOutEdge = "";/);
  assert.match(macJs, /dragBrokeOutEdge !== "right" && dRightM <= snapInPx/);
  assert.match(macJs, /if \(type === "dragArm"\)[\s\S]{0,420}sideDockAnimActive = false;/);
  assert.match(macJs, /dragDetachedFromEdge = "left";\s*clearSideDock\(true, true\);/);
  assert.match(macJs, /dragDetachedFromEdge = "right";\s*clearSideDock\(true, true\);/);
  assert.match(macJs, /if \(snappedSide\) notifySideDockState\(true, false\);\s*evalPetJs\("window\.__petDragEnd/);

  assert.match(winCs, /private string _dragBrokeOutEdge = "";/);
  assert.match(winCs, /int magnetReleasePx = useIdeEnd \? ScalePx\(30, scaleEnd\) : ScalePx\(26, scaleEnd\);/);
  assert.match(winCs, /int snapInPx = ScalePx\(useIdeDrag \? 30 : 26, scale\);\s*int breakOutPx = ScalePx\(useIdeDrag \? 40 : 34, scale\);\s*int undockPullPx = ScalePx\(useIdeDrag \? 16 : 14, scale\);/);
  assert.match(winCs, /if \(_dragBrokeOutEdge == "right" && rawNx < snapMaxX - rearmClearPx\) _dragBrokeOutEdge = "";/);
  assert.match(winCs, /_dragBrokeOutEdge != "right" && dRight <= snapInPx/);
  assert.match(winCs, /if \(type == "dragArm"\)[\s\S]{0,360}_sideDockAnimActive = false;/);
  assert.match(winCs, /_dragDetachedFromEdge = "left";\s*ClearSideDock\(true, true\);/);
  assert.match(winCs, /_dragDetachedFromEdge = "right";\s*ClearSideDock\(true, true\);/);
  assert.match(winCs, /if \(snappedSide\) NotifySideDockState\(true, false\);\s*EvalPetJs\(\s*"window\.__petDragEnd/);

  // 4) Koala pole-hug v5-hug64 size-invariant bezel alignment (catX0 + catW * bezelFrac), matched 0.36/0.38 hover hitbox & generous undock step-in (>=72px / 22%)
  assert.match(macJs, /var bezelFrac = peeking \? 0\.281 : 0\.286;\s*var dockInset = Math\.round\(catX0 \+ catW \* bezelFrac\);/);
  assert.match(macJs, /var edgePad = 12;\s*var visibleInset = Math\.round\(f\.size\.width \* \(sideDockPeeking \? 0\.36 : 0\.38\)\);/);
  assert.match(macJs, /var stepIn = Math\.max\(72, Math\.round\(cur\.size\.width \* 0\.22\)\);/);
  assert.match(winCs, /double bezelFrac = peeking \? 0\.281 : 0\.286;\s*int dockInset = \(int\)Math\.Round\(catX0 \+ catW \* bezelFrac\);/);
  assert.match(winCs, /int edgePad = ScalePx\(12, scale\);\s*int visibleInset = \(int\)Math\.Round\(f\.Width \* \(_sideDockPeeking \? 0\.36 : 0\.38\)\);/);
  assert.match(winCs, /int stepIn = Math\.Max\(ScalePx\(72, scale\), \(int\)Math\.Round\(cur\.Width \* 0\.22\)\);/);

  // 5) Stale side-dock cleared on hide & composer pop-out, and sideDockAnimX synced on IDE move
  assert.match(macJs, /if \(isFreshPop\) \{\s*lastPopOutTs = pop\.ts;\s*composerSnapCooldownUntil = Date\.now\(\) \+ 1400;\s*clearSideDock\(\);/);
  assert.match(macJs, /sideDockAnimX = Math\.round\(nx\);/);
  // Intentional change: the Windows pop-out handler now records popTs, bails out during a native drag, and only then arms the cooldown + clears the dock.
  assert.match(winCs, /_lastPopOutTs = popTs;\s*(?:if \(_nativeDragging\)\s*\{[\s\S]{0,120}?return;\s*\}\s*)?_composerSnapCooldownUntil = NowMs\(\) \+ 1400;\s*ClearSideDock\(\);/);
  assert.match(winCs, /_sideDockAnimX = nx;/);

  // 6) Dedicated 64-frame mode==="sidedock" + smooth mode==="sidedetach" pop-out, double-Hakimi immunity & unclipped bubbles
  assert.match(petHtml, /const SIDE_PEEK_META = \{[\s\S]{0,260}file: "side_peek\.webp"[\s\S]{0,220}rows: 8,\s*frames: 64,[\s\S]{0,320}detachStart: 48,\s*detachEnd: 63,/);
  assert.match(petHtml, /function publishSideDockAlphaMask\(/);
  assert.match(petHtml, /function enterSideDockMode\(/);
  assert.match(petHtml, /function enterSideDetachMode\(/);
  assert.match(petHtml, /if \(mode === "sidedetach"\) \{/);
  assert.match(petHtml, /if \(mode === "sidedock"\) \{/);
  assert.match(petHtml, /if \(dragging \|\| nativeDragActive \|\| pendingTransition\?\.mode === "drag"\)/);
  assert.match(petHtml, /if \(!shownRest \|\| hadSprite \|\| shadow !== restShadow\) \{\s*ctx\.save\(\);\s*ctx\.setTransform\(1, 0, 0, 1, 0, 0\);\s*ctx\.clearRect\(0, 0, canvas\.width, canvas\.height\);/);
  assert.match(petHtml, /if \(settled && still && mode === "rest" && !isSideDockedNow && !facingLeft/);
  assert.match(petHtml, /if \(isSleepy && mode !== "sidedock" && mode !== "sidedetach" && !sideDockState\.edge/);
  assert.match(petHtml, /if \(!suppressLandBubble && \(sideDockState\.edge \|\| document\.body\.classList\.contains\("side-docked"\)\)\)/);
  assert.match(petHtml, /if \(suppressLandBubble\) \{\s*landAnim\.active = false;/);
  assert.match(petHtml, /if \(mode === "drag" \|\| mode === "sidedetach"\) \{\s*mode = "rest";\s*\}\s*\/\/ When snapped directly onto a side edge/);
  assert.match(petHtml, /if \(!sidePeekBitmap\) requestSidePeekBitmap\(\);/);
  assert.match(petHtml, /if \(mode !== "rest"\) resetCompositeMotion\(\);/);
  assert.match(macJs, /if \(hostPowerSuspended && isShowingOnScreen\)/);
  assert.match(macJs, /if \(isToggleReq && !hasAdjacentScreenOnSide\(curVf, altEdge, refY\)\)/);
  assert.match(winCs, /if \(isToggleReq && !HasAdjacentMonitorOnSide\(curWa, altEdge, refY\)\)/);
  assert.match(petHtml, /--side-bezel-tuck:\s*calc\(\(100% - var\(--pet-w\)\) \/ 2 \+ var\(--pet-w\) \* 0\.286\);/);
  assert.match(petHtml, /body\.side-dock-right #pet-bubble,[\s\S]{0,180}right: calc\(var\(--side-bezel-tuck\) \+ 8px\);\s*max-width: calc\(100% - var\(--side-bezel-tuck\) - 16px\);/);
  assert.match(petHtml, /body\.side-dock-left #pet-bubble,[\s\S]{0,180}left: calc\(var\(--side-bezel-tuck\) \+ 8px\);\s*right: auto;\s*max-width: calc\(100% - var\(--side-bezel-tuck\) - 16px\);/);
  assert.match(petHtml, /function isSidePeekEyeKeyFrame\(idx\)/);
  assert.match(petHtml, /function pickSideDockBlinkFrame\(now\)/);
  assert.match(petHtml, /!isSidePeekEyeKeyFrame\(sidePeekPrevFrameIdx\) &&\s*!isSidePeekEyeKeyFrame\(sidePeekFrameIdx\)/);
  assert.match(petHtml, /const isRestBlinking =/);
  assert.match(petHtml, /img\.style\.transform = "translate3d\("[\s\S]{0,180}if \(shownRest !== img\)/);
  assert.match(petHtml, /const controlsHiddenByDock =/);

  // 7) Inline scripts in pet-window.html and floating-pet.js compile cleanly
  assert.doesNotThrow(() => new vm.Script(macJs, { filename: "floating-pet.js" }));
  const scriptBlocks = [...petHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, code] of scriptBlocks) {
    assert.doesNotThrow(() => new vm.Script(code, { filename: "pet-window-inline.js" }));
  }
});

test("Windows autostart uses resilient 3-layer logon setup, early-boot retry, legacy self-heal, and full uninstall cleanup", () => {
  const installPs1 = fs.readFileSync(path.join(source, "install-windows-autostart.ps1"), "utf8");
  const uninstallPs1 = fs.readFileSync(path.join(source, "uninstall-windows-autostart.ps1"), "utf8");
  const startPs1 = fs.readFileSync(path.join(source, "start-windows.ps1"), "utf8");
  const uninstallMjs = fs.readFileSync(path.join(source, "uninstall.mjs"), "utf8");
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");

  // 1) install-windows-autostart.ps1 installs & cleans all 3 layers (HKCU Run + AtLogOn ScheduledTask + Startup .lnk)
  assert.match(installPs1, /HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run/);
  assert.match(installPs1, /Set-ItemProperty -Path \$RunRegPath -Name \$RunRegName -Value \$RunRegCmd/);
  assert.match(installPs1, /New-ScheduledTaskTrigger -AtLogOn -User/);
  assert.match(installPs1, /New-ScheduledTaskPrincipal -UserId .* -LogonType Interactive -RunLevel Limited/);
  assert.match(installPs1, /New-ScheduledTaskSettingsSet -Hidden -AllowStartIfOnBatteries/);
  assert.match(installPs1, /Register-ScheduledTask -TaskName \$TaskName/);
  assert.match(installPs1, /if \(\$ShortcutOnly\)[\s\S]{0,1400}Remove-ItemProperty -Path \$RunRegPath -Name \$RunRegName[\s\S]{0,600}Unregister-ScheduledTask -TaskName \$TaskName/);
  assert.match(installPs1, /\$installedCount -eq 0/);

  // 2) Both PowerShell uninstaller & Node uninstall.mjs clean up HKCU Run and Scheduled Task
  assert.match(uninstallPs1, /HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run/);
  assert.match(uninstallPs1, /Remove-ItemProperty -Path \$RunRegPath -Name \$RunRegName/);
  assert.match(uninstallPs1, /Unregister-ScheduledTask -TaskName \$TaskName/);
  assert.match(uninstallMjs, /HKCU:\\\\Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Run/);
  assert.match(uninstallMjs, /Remove-ItemProperty -Path \$p -Name 'AntigravityHakimiTheme'/);
  assert.match(uninstallMjs, /Unregister-ScheduledTask -TaskName 'AntigravityHakimiTheme'/);

  // 3) start-windows.ps1 has timestamped error logging, top-level catch, and 4.5s WMI->Start-Process fallback retry
  assert.match(startPs1, /function Write-StartErrorLog/);
  assert.match(startPs1, /param\(\[switch\]\$ForceStartProcess\)/);
  assert.match(startPs1, /Start-CompanionDetached -ForceStartProcess/);
  assert.match(startPs1, /Unhandled startup error:/);

  // 4) loop-companion.mjs self-heals legacy Windows Startup-only installs while respecting temp test dirs & opt-out users
  assert.match(lcSrc, /function migrateLegacyWindowsAutostart\(\)/);
  assert.match(lcSrc, /if \(!IS_WIN \|\| CHECK_INJECTION_ONLY \|\| USE_EMBEDDED_PET \|\| process\.env\.HAKIMI_DISABLE_AUTOSTART_HEAL === "1"\) return;/);
  assert.match(lcSrc, /if \(resolvedBase\.startsWith\(resolvedTmp\)\) return;/);
  assert.match(lcSrc, /if \(!fs\.existsSync\(startupLnk\) \|\| !fs\.existsSync\(startPs1\)\) return;/);
  assert.match(lcSrc, /New-ScheduledTaskPrincipal -UserId \$u -LogonType Interactive -RunLevel Limited/);
  assert.match(lcSrc, /setTimeout\(migrateLegacyWindowsAutostart, 3500\)\.unref\(\);/);
});

test("Windows asks the profile lockfile before starting a PowerShell process scan", async () => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const gate = lcSrc.match(/const UNGATED_SCAN_EVERY_MS = [\s\S]*?function worthScanningProcesses\([\s\S]*?\n\}/);
  assert.ok(gate, "process scan gate must exist");
  let openError = "ENOENT";
  let closedFds = 0;
  const load = (IS_WIN) => vm.runInNewContext(gate[0] + "\n({ held: windowsAgyLockHeld, worth: worthScanningProcesses })", {
    IS_WIN, path, DEVTOOLS_ACTIVE_PORT_FILES: [path.join("roaming", "DevToolsActivePort"), path.join("local", "DevToolsActivePort")],
    fs: {
      openSync(file) {
        assert.equal(path.basename(file), "lockfile");
        if (openError) throw Object.assign(new Error(openError), { code: openError });
        return 7;
      },
      closeSync() { closedFds++; },
    },
  });

  // Closed: at most one full scan per caller every 3 minutes, for installs with a custom --user-data-dir
  const win = load(true);
  assert.equal(win.held(), false);
  assert.equal(win.worth("ports", 1e9), true);
  assert.equal(win.worth("ports", 1e9 + 500), false);
  assert.equal(win.worth("main-pid", 1e9 + 500), true);
  assert.equal(win.worth("ports", 1e9 + 180000), true);

  // A stale file left behind by a crash can be opened, so it does not count as running
  openError = "";
  assert.equal(win.held(), false);
  assert.equal(closedFds, 2);

  // Running: Chromium keeps the file open without sharing, and every scan goes ahead as before
  for (openError of ["EBUSY", "EPERM", "EACCES"]) {
    assert.equal(win.held(), true, openError);
    assert.equal(win.worth("ports", 1e9 + 180001), true, openError);
  }

  // Other platforms are not gated
  openError = "ENOENT";
  const mac = load(false);
  assert.equal(mac.worth("ports", 1), true);
  assert.equal(mac.worth("ports", 2), true);

  // Both scans go through the gate, skipped scans preserve auto-attach confirmation, and auto-exit looks properly once more before quitting
  assert.match(lcSrc, /now - lastProcScanAt > procScanThrottleMs && worthScanningProcesses\("ports", now\)/);
  assert.match(lcSrc, /if \(!force && !worthScanningProcesses\("main-pid"\)\) return \{ pid: "", skipped: true \};/);
  assert.match(lcSrc, /const needsConfirmScan = Boolean\(autoAttachNoCdpPid \|\| cdpFlagUnreachablePid\);/);
  assert.match(lcSrc, /const scan = await detectVanillaAntigravityMainPid\(needsConfirmScan\);/);
  assert.match(lcSrc, /if \(scan\?\.skipped\) return undefined;/);
  assert.match(lcSrc, /if \(!scan \|\| scan\.skipped \|\| uninstallingPauseTick/);
  assert.match(lcSrc, /\(!IS_WIN \|\| windowsAgyLockHeld\(\) \|\| \(lastConfirmedAgyProcAt > 0 && Date\.now\(\) - lastConfirmedAgyProcAt < 210000\)\)/);
  assert.match(lcSrc, /const sure = await detectVanillaAntigravityMainPid\(true\);/);
  // The pet host's /health polls replace the "is the pet alive?" scan, and child exit invalidates stale heartbeats (P2-09)
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  assert.match(winCs, /req\.Headers\["X-Hakimi-Pet"\]/);
  assert.match(lcSrc, /if \(req\.headers\["x-hakimi-pet"\]\) recordPetHostPing\(req\.headers\["x-hakimi-pet"\]\);/);
  assert.match(lcSrc, /invalidatePetHostPing\(child\?\.pid \|\| 0\);/);

  // Behavioral check (P1-05): Windows auto-exit still fires at ~8s grace deadline even with no lockfile or a prior ungated scan, while staying gated when idle
  const autoExitBlock = lcSrc.match(/const AUTO_EXIT_GRACE_MS = 8000;[\s\S]*?async function maybeAutoExitWithAntigravity\(preScan\) \{[\s\S]*?\n\}/);
  assert.ok(autoExitBlock, "maybeAutoExitWithAntigravity block must exist");
  const runAutoExitSim = async ({ priorScanAt = -1, sawRunning = true } = {}) => {
    let simNow = 1_000_000;
    let shutdownReason = "";
    let procAlive = false;
    let scanCalls = 0;
    const simGate = gate[0];
    const simCtx = vm.runInNewContext(
      `${simGate}
       let cdpConnected = false, uninstallingPauseTick = false, lastConfirmedAgyProcAt = 0, relaunchInFlightUntil = 0;
       const currentPrefs = { autoExitWithAgy: true };
       const updateRuntime = { installing: false, restarting: false };
       async function detectVanillaAntigravityMainPid(force = false) {
         if (!force && !worthScanningProcesses("main-pid", Date.now())) return { pid: "", skipped: true };
         scanCalls++;
         return procAlive ? { pid: "99", hasCdpFlag: false } : { pid: "" };
       }
       function shutdownCompanionAndPet(reason) { shutdownReason = reason; }
       ${autoExitBlock[0]}
       if (priorScanAt >= 0) ungatedScanAt.set("main-pid", priorScanAt);
       autoExitSawAgyRunning = sawRunning;
       ({
         step: async (ms) => { simNow = ms; await maybeAutoExitWithAntigravity(); },
         setAlive: (v) => { procAlive = v; },
         state: () => ({ shutdownReason, scanCalls, autoExitAgyGoneSince }),
       })`,
      {
        IS_WIN: true,
        path,
        DEVTOOLS_ACTIVE_PORT_FILES: [path.join("roaming", "DevToolsActivePort")],
        fs: { openSync() { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); }, closeSync() {} },
        Date: { now: () => simNow },
        get simNow() { return simNow; },
        set simNow(v) { simNow = v; },
        get shutdownReason() { return shutdownReason; },
        set shutdownReason(v) { shutdownReason = v; },
        get procAlive() { return procAlive; },
        set procAlive(v) { procAlive = v; },
        get scanCalls() { return scanCalls; },
        set scanCalls(v) { scanCalls = v; },
        priorScanAt,
        sawRunning,
      }
    );
    return simCtx;
  };
  // Case 1: Antigravity closes, no lockfile, first scan available -> exits right at 8s
  const ae1 = await runAutoExitSim({ priorScanAt: -1, sawRunning: true });
  await ae1.step(1_000_000);
  assert.equal(ae1.state().shutdownReason, "");
  await ae1.step(1_007_000);
  assert.equal(ae1.state().shutdownReason, "");
  await ae1.step(1_008_000);
  assert.match(ae1.state().shutdownReason, /^antigravity-exited-8s$/, "must confirm & exit at 8s, not 180s");

  // Case 2: Previous ungated scan ran 2s earlier -> still exits in ~10s, not 358s
  const ae2 = await runAutoExitSim({ priorScanAt: 998_000, sawRunning: true });
  await ae2.step(1_000_000);
  await ae2.step(1_002_000);
  await ae2.step(1_010_000);
  assert.match(ae2.state().shutdownReason, /^antigravity-exited-/, "prior ungated scan must not push auto-exit to 358s");

  // Case 3: Idle (never saw Antigravity running) -> stays throttled to 1 scan per 180s
  const aeIdle = await runAutoExitSim({ priorScanAt: -1, sawRunning: false });
  await aeIdle.step(1_000_000);
  await aeIdle.step(1_010_000);
  await aeIdle.step(1_060_000);
  assert.equal(aeIdle.state().scanCalls, 1, "idle auto-exit must preserve 3-minute throttling");
  assert.equal(aeIdle.state().shutdownReason, "");

  // Behavioral check (P2-09): a recorded ping is cleared on confirmed child exit so nativePetRunning() never masks a crash
  const pingBlock = lcSrc.match(/let lastPetHostPing = \{ pid: 0, at: 0 \};[\s\S]*?function invalidatePetHostPing\([\s\S]*?\n\}/);
  assert.ok(pingBlock, "pet host ping helpers must exist");
  const pingCtx = vm.runInNewContext(
    `${pingBlock[0]}
     function isPingAlive(nowMs) {
       return lastPetHostPing.at > 0 && nowMs - lastPetHostPing.at < 12000 && (!lastPetHostPing.pid || !deadPetHostPids.has(lastPetHostPing.pid));
     }
     ({ recordPetHostPing, invalidatePetHostPing, isPingAlive })`,
    { Date: { now: () => 10000 } }
  );
  pingCtx.recordPetHostPing("4242");
  assert.equal(pingCtx.isPingAlive(11800), true);
  pingCtx.invalidatePetHostPing(4242);
  assert.equal(pingCtx.isPingAlive(11800), false, "confirmed exit must immediately invalidate matching heartbeat PID");
  pingCtx.recordPetHostPing("4242");
  assert.equal(pingCtx.isPingAlive(11800), false, "late ping from dead PID must be ignored");
  pingCtx.recordPetHostPing("5151");
  assert.equal(pingCtx.isPingAlive(11800), true, "new PID ping becomes alive");
});

test("Issue #18 wide non-browser side panel stays transparent & PR #15 Linux embedded drag + Wayland splash fixes stay intact", () => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const splashJs = fs.readFileSync(path.join(source, "splash-choreography.js"), "utf8");

  // Issue #18: updateBgFraming must NOT fall back to [data-side-panel-body] width > 420
  const framingMatch = lcSrc.match(/function updateBgFraming\(\) \{[\s\S]*?const nextBgW =/);
  assert.ok(framingMatch, "updateBgFraming must exist");
  assert.doesNotMatch(framingMatch[0], /\[data-side-panel-body\]/, "updateBgFraming must not truncate wallpaper for wide non-browser side panels");
  assert.doesNotMatch(framingMatch[0], /sr\.width > 420/, "legacy 420px side-panel fallback must stay removed");
  assert.match(lcSrc, /document\.querySelectorAll\('\[data-browser-hole\]:not\(\[data-browser-hole="false"\]\)'\)/, "real browser hole detection must remain intact");

  // PR #15: Linux embedded OOPIF dragMove relay, no-drag CSS, __petSetSnapPreview bridge & Wayland focus-deferral guard
  assert.match(lcSrc, /const applyEmbDragClientPos = \(clientX, clientY\) => \{/);
  assert.match(lcSrc, /else if \(type === "dragMove"\) \{[\s\S]{0,180}applyEmbDragClientPos\(dragStartClientX \+ Number\(msg\.dx\), dragStartClientY \+ Number\(msg\.dy\)\);/);
  assert.match(lcSrc, /dragGrabTopY = Number\.isFinite\(Number\(msg\.grabTop\)\) \? Number\(msg\.grabTop\) : \(curH - rawGrabY\);/);
  assert.match(lcSrc, /-webkit-app-region:no-drag;app-region:no-drag;/);
  assert.match(petHtml, /d\.call === "__petSetSnapPreview" && typeof window\.__petSetSnapPreview === "function"/);
  assert.match(petHtml, /if \(IS_EMBEDDED_HOST\) \{\s*postNative\(\{ type: "dragMove", dx: e\.screenX - downSX, dy: e\.screenY - downSY \}\);/);
  assert.match(petHtml, /if \(IS_EMBEDDED_HOST\) \{\s*postNative\(\{ type: "dragMove", dx: e\.screenX - orbStartX, dy: e\.screenY - orbStartY \}\);/);
  assert.match(splashJs, /const isLinuxHost =\s*!\/Mac\|Win\/i\.test\(navigator\.platform \|\| ""\) &&\s*\(\/Linux\|X11\/i\.test\(navigator\.platform \|\| ""\) \|\| \/Linux\/i\.test\(navigator\.userAgent \|\| ""\)\);/);
  assert.match(splashJs, /if \(!isLinuxHost && typeof document\.hasFocus === "function" && !document\.hasFocus\(\)\)/);
  // Codex P1/P2 hardening: Linux-only single-sample splash debounce & bounded fastBoot process scan deferral
  assert.match(lcSrc, /const IS_LINUX = process\.platform === "linux";/);
  assert.match(lcSrc, /entry\.hiddenStreak >= \(IS_LINUX \? 1 : 2\)/);
  assert.match(lcSrc, /const skipProcForFastBoot = now < fastBootUntil && \(ports\.size > 0 \|\| fastBootUntil - now > 6500\);/);
  // Side-edge zero-rocking bezel-anchored magnetic snap-in animation (Win + Mac + WebView parity)
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");
  assert.match(winCs, /window\.__petSetSideMagnet && window\.__petSetSideMagnet/);
  assert.match(winCs, /bool movingTilt = string\.IsNullOrEmpty\(_dragMagnetEdge\)/);
  assert.match(macJs, /window\.__petSetSideMagnet && window\.__petSetSideMagnet/);
  assert.match(macJs, /var movingTilt = !dragMagnetEdge &&/);
  assert.match(petHtml, /const sideDockSnapAnim = \{ active: false, start: 0, dur: 320, edge: "" \};/);
  assert.match(petHtml, /const bezelPivotX = facingLeft \? W \* 0\.72 : W \* 0\.28;/);
  assert.doesNotMatch(petHtml, /tiltVel \+= nextEdge === "right" \? -52 : 52;/);
});

test("Epoch-2 & release/v2.x updater migration bridge smoothly upgrades legacy v11.x without downgrades", async (t) => {
  const upd = await import(new URL("../gemini-loop/updater.mjs", import.meta.url).href);

  // 1) Epoch-aware SemVer comparison: Epoch 2 (v2.3) > Epoch 1 (v11.34) and never downgrades back
  assert.equal(upd.compareVersionEpochs("2.3", 2, "11.34", 1), 1);
  assert.equal(upd.compareVersionEpochs("11.34", 1, "2.3", 2), -1);
  assert.equal(upd.compareVersionEpochs("2.4", 2, "2.3", 2), 1);
  assert.equal(upd.compareVersionEpochs("2.3", 2, "2.3-dev.2", 2), 1);
  assert.equal(upd.compareVersionEpochs("2.3", 2, "11.34-dev.5", 1), 1);

  // 2) Stable branch recognition & slash-safe URL ref encoding
  assert.equal(upd.isStableBranch("main"), true);
  assert.equal(upd.isStableBranch("release/v2.1"), true);
  assert.equal(upd.isStableBranch("release/v2.3"), true);
  assert.equal(upd.isStableBranch("dev"), false);
  assert.equal(upd.isValidStableBranchName("release/v2.1"), true);
  assert.equal(upd.isValidStableBranchName("release/v2.3.1"), true);
  assert.equal(upd.isValidStableBranchName("release/../../evil"), false);
  assert.equal(upd.encodeBranchRefPath("release/v2.1"), "release/v2.1");

  // 3) Live local HTTP checkRemoteVersion test: v11.34 (epoch 1) upgrades to v2.3 (epoch 2, release/v2.3),
  //    while a client already on v2.3 (epoch 2) refuses to downgrade to v11.34 (epoch 1).
  let servedPayload = {
    version: "2.3",
    versionEpoch: 2,
    displayVersion: "2.3",
    branch: "release/v2.3",
    stableBranch: "release/v2.3",
    zipUrl: "http://127.0.0.1:1/v2.3.zip",
    notes: { "zh-CN": "Epoch-2 pure v2.3 release" },
  };
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(servedPayload));
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  t.after(() => srv.close());
  const port = srv.address().port;
  const mockUrl = `http://127.0.0.1:${port}/version.json`;

  const migUp = await upd.checkRemoteVersion({
    currentVersion: "11.34",
    currentEpoch: 1,
    repo: "test/repo",
    branch: "main",
    versionApiUrl: mockUrl,
    versionJsonUrl: mockUrl,
    companionRawUrl: mockUrl,
    defaultZipUrl: `http://127.0.0.1:${port}/fallback.zip`,
  });
  assert.equal(migUp.hasUpdate, true);
  assert.equal(migUp.remoteVersion, "2.3");
  assert.equal(migUp.remoteEpoch, 2);
  assert.equal(migUp.displayVersion, "2.3");
  assert.equal(migUp.stableBranch, "release/v2.3");

  servedPayload = {
    version: "11.34",
    versionEpoch: 1,
    displayVersion: "2.2",
    branch: "main",
    stableBranch: "release/v2.2",
    zipUrl: `http://127.0.0.1:${port}/v11.34.zip`,
  };
  const noDowngrade = await upd.checkRemoteVersion({
    currentVersion: "2.3",
    currentEpoch: 2,
    repo: "test/repo",
    branch: "release/v2.3",
    versionApiUrl: mockUrl,
    versionJsonUrl: mockUrl,
    companionRawUrl: mockUrl,
    defaultZipUrl: `http://127.0.0.1:${port}/fallback.zip`,
  });
  assert.equal(noDowngrade.hasUpdate, false);
  assert.equal(noDowngrade.remoteEpoch, 1);
});

test("Windows Antigravity minimize-to-tray on close persists prefs, exposes tray API, renders modal/settings & compiles in all 5 languages", async (t) => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const i18nSrc = fs.readFileSync(path.join(source, "i18n.js"), "utf8");

  // 1) Injected Windows close-button interceptor + confirmation dialog + cleanup
  assert.match(lcSrc, /const WIN_CLOSE_MODAL_ID = "gh-win-close-tray-modal";/);
  assert.match(lcSrc, /closest\('\[data-testid="window-control-close"\]'\)/);
  assert.match(lcSrc, /function showWinCloseModal\(btn\)/);
  assert.match(lcSrc, /document\.removeEventListener\("click", onWinCloseBtnClick, true\);/);
  assert.match(lcSrc, /closeWinCloseModal\(\);/);

  // 2) Win32 native tray hide/restore, anti-orphan restore on quit, tray toggle & health fallback
  assert.match(winCs, /private bool HideAntigravityWindowToTray\(/);
  assert.match(winCs, /private void RestoreAllTrayHiddenAntigravityWindows\(\)/);
  assert.match(winCs, /private bool HasTrayHiddenAntigravityWindow\(\)/);
  assert.match(winCs, /if \(HasTrayHiddenAntigravityWindow\(\)\)\s*\{\s*_lastTrayRestoreAgyMs = NowMs\(\);\s*FocusAntigravityMainWindow\(\);/);
  assert.match(winCs, /else if \(type == "hideAgyToTray"\)/);
  assert.match(winCs, /_lastTrayBalloonKind == "tray_minimized"/);

  // 3) Pet Settings toggles + instant SSE bridge even when pet is hidden/perched
  assert.match(petHtml, /data-opt="winCloseToTray"/);
  assert.match(petHtml, /data-opt="winCloseAsk"/);
  assert.match(petHtml, /d\?\.cmd === "hideAgyToTray" \|\| d\?\.cmd === "restoreAgyFromTray"/);

  // 4) All languages include winClose strings
  for (const key of ["winCloseTitle", "winCloseToTrayLabel", "winCloseAskLabel", "winCloseHint", "winCloseToTrayOn", "winCloseAskOn"]) {
    const matches = i18nSrc.match(new RegExp(`\\b${key}:`, "g")) || [];
    assert.ok(matches.length >= 4, `i18n.js should localize ${key} across all base language packs (found ${matches.length})`);
  }

  // 5) Live isolated companion HTTP persistence & /api/agy-hide-to-tray endpoint
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const h0 = await (await fetch(base + "/health")).json();
  assert.equal(h0.winCloseToTray, true);
  assert.equal(h0.winCloseAsk, true);

  const pRes = await fetch(base + "/api/pet-prefs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ winCloseToTray: true, winCloseAsk: false }),
  });
  assert.equal(pRes.status, 200);
  const h1 = await (await fetch(base + "/health")).json();
  assert.equal(h1.winCloseToTray, true);
  assert.equal(h1.winCloseAsk, false);

  // Embedded test companion has no Windows native tray host -> must report trayHostAvailable=false & not queue stale hide cmd
  const hideNoHostRes = await fetch(base + "/api/agy-hide-to-tray", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Antigravity Test Window", notify: true }),
  });
  assert.equal(hideNoHostRes.status, 200);
  const hideNoHostJson = await hideNoHostRes.json();
  assert.equal(hideNoHostJson.ok, false);
  assert.equal(hideNoHostJson.trayHostAvailable, false);
  assert.equal(hideNoHostJson.reason, "no-tray-host");
  const h2 = await (await fetch(base + "/health")).json();
  assert.equal(h2.winTrayHostAvailable, false);
  assert.equal(h2.agyTrayCmd, null);

  // Restore command always succeeds so recovery paths remain unconditional
  const restoreRes = await fetch(base + "/api/agy-restore-from-tray", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(restoreRes.status, 200);
  const restoreJson = await restoreRes.json();
  assert.equal(restoreJson.ok, true);
  assert.equal(restoreJson.action, "restore");
  assert.ok(restoreJson.seq >= 1);
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("a fully covered Antigravity window pauses decorative work and can never stay frozen", async t => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");

  // 1) Page: covered -> asleep, keyboard focus or remaining ttlMs without a new report -> awake, only endless animations are held
  const block = lcSrc.match(/let ghCoveredUntil = 0;[\s\S]*?function releaseHeldAnimations\(\) \{[\s\S]*?\n  \}/);
  assert.ok(block, "covered-window block must exist");
  let now = 1000;
  let focused = false;
  let timer = null;
  const animation = (iterations) => ({
    playState: "running",
    effect: { target: { isConnected: true }, getTiming: () => ({ iterations }) },
    pause() { this.playState = "paused"; },
    play() { this.playState = "running"; },
  });
  const spinner = animation(Infinity);
  const fadeIn = animation(1);
  const page = vm.runInNewContext(
    "let workbenchSleeping = false;" +
    "function syncWorkbenchSleepState() { workbenchSleeping = isWorkbenchUnseen(); if (!workbenchSleeping) releaseHeldAnimations(); }" +
    block[0] + "\n({ set: setWorkbenchCovered, sync: syncWorkbenchSleepState, asleep: () => workbenchSleeping })", {
      Date: { now: () => now },
      document: { hasFocus: () => focused, getAnimations: () => [spinner, fadeIn] },
      isWorkbenchMinimized: () => false,
      setTimeout: (fn, ms) => { timer = { fn, at: now + ms }; return 1; },
      clearTimeout: () => { timer = null; },
    });
  page.set(true);
  assert.equal(page.asleep(), true);
  assert.equal(spinner.playState, "paused");
  assert.equal(fadeIn.playState, "running", "the app may be waiting for the end of finite animations");
  focused = true;
  page.sync();
  assert.equal(page.asleep(), false, "whoever has the keyboard focus is visible");
  assert.equal(spinner.playState, "running");
  focused = false;
  // Remaining TTL from late SSE subscriber is honored rather than resetting to a fresh 45 s
  page.set(true, 3000);
  assert.equal(page.asleep(), true);
  assert.equal(timer.at, now + 3200);
  now = timer.at; // the pet host died and never reports again
  timer.fn();
  assert.equal(page.asleep(), false);
  page.set(true);
  page.set(false);
  assert.equal(page.asleep(), false);

  // 1b) Covered -> minimized still applies ghMinimized & drops caches, and wake routes through syncBgVideoState() (P2-10)
  const sleepFnBlock = lcSrc.match(/function syncWorkbenchSleepState\(\) \{[\s\S]*?\n  \}/);
  assert.ok(sleepFnBlock, "syncWorkbenchSleepState must exist");
  let minFlag = false;
  let covFlag = false;
  let disposedCount = 0;
  let purgedCount = 0;
  let videoSyncCount = 0;
  let videoPaused = false;
  const docDataset = {};
  const sleepCtx = vm.runInNewContext(
    `let instanceDisposed = false, workbenchSleeping = false, workbenchMinimizedApplied = false, peekRequest = 0;
     let BG_ENABLED = false, artRaf = 0, peekActiveClip = null, peekClipRaf = 0, peekNapUntil = 0, COMPOSER_PEEK_ID = "p";
     let window = { __ghSplashActive: false };
     const bgVideo = { get paused() { return videoPaused; }, pause() { videoPaused = true; }, play() { throw new Error("must use syncBgVideoState"); } };
     const pauseBgForSleep = () => bgVideo.pause();
     const document = { documentElement: { dataset: docDataset }, getElementById: () => null };
     const isWorkbenchMinimized = () => minFlag;
     const isWorkbenchUnseen = () => minFlag || covFlag;
     const cancelArtSchedule = () => {};
     const cancelPeekFrame = () => {};
     const reportComposerRect = () => {};
     const disposeSidebarArtCaches = () => { disposedCount++; };
     const purgePeekWebpSheets = () => { purgedCount++; };
     const releaseHeldAnimations = () => {};
     const syncBgVideoState = () => { videoSyncCount++; };
     const ensureSidebarArtMounted = () => {};
     const playPeekClip = () => {};
     const drawPeekStill = () => {};
     const scheduleBgFraming = () => {};
     const detectTaskState = () => {};
     ${sleepFnBlock[0]}
     ({ sync: syncWorkbenchSleepState, setFlags: (c, m) => { covFlag = c; minFlag = m; }, getStats: () => ({ disposedCount, purgedCount, videoSyncCount, ghMinimized: docDataset.ghMinimized }) })`,
    {
      get videoPaused() { return videoPaused; },
      set videoPaused(v) { videoPaused = v; },
      get minFlag() { return minFlag; },
      set minFlag(v) { minFlag = v; },
      get covFlag() { return covFlag; },
      set covFlag(v) { covFlag = v; },
      get disposedCount() { return disposedCount; },
      set disposedCount(v) { disposedCount = v; },
      get purgedCount() { return purgedCount; },
      set purgedCount(v) { purgedCount = v; },
      get videoSyncCount() { return videoSyncCount; },
      set videoSyncCount(v) { videoSyncCount = v; },
      docDataset,
    }
  );
  sleepCtx.setFlags(true, false);
  sleepCtx.sync();
  assert.equal(sleepCtx.getStats().ghMinimized, undefined, "covered alone must not set ghMinimized");
  assert.equal(sleepCtx.getStats().disposedCount, 0);
  sleepCtx.setFlags(true, true);
  sleepCtx.sync();
  assert.equal(sleepCtx.getStats().ghMinimized, "1", "covered -> minimized must apply ghMinimized");
  assert.equal(sleepCtx.getStats().disposedCount, 1, "covered -> minimized must dispose sidebar caches");
  assert.equal(sleepCtx.getStats().purgedCount, 1, "covered -> minimized must purge peek sheets");
  sleepCtx.setFlags(false, false);
  sleepCtx.sync();
  assert.equal(sleepCtx.getStats().ghMinimized, undefined);
  assert.equal(sleepCtx.getStats().videoSyncCount, 1, "wake must route through syncBgVideoState()");

  // 2) Host: walks the real window stack, rejects empty/complex/partial window regions, renews its report well within 45 s, and covers locked screen
  assert.match(winCs, /private bool ComputeAgyCovered\(IntPtr foreground\)/);
  assert.match(winCs, /int rgnType = Native\.GetWindowRgnBox\(h, out box\);[\s\S]{0,220}if \(rgnType == 1 \|\| rgnType == 3\) return false;[\s\S]{0,180}if \(rgnType == 2 && \(box\.Left > 4 \|\| box\.Top > 4 \|\| box\.Right < r\.Width - 4 \|\| box\.Bottom < r\.Height - 4\)\) return false;/);
  assert.match(winCs, /covered == _agyCovered && \(!covered \|\| now - _agyCoverPostedAt < 15000\)/);
  assert.match(winCs, /bool covered = _hostPowerSuspended \|\| ComputeAgyCovered\(fg\);/);

  // 3) Companion: relays reports over SSE, ignores posts that were overtaken, and tells late subscribers with remaining ttlMs
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const post = async (body) => {
    const res = await fetch(base + "/api/agy-covered", { method: "POST", body: JSON.stringify(body) });
    assert.equal(res.status, 200);
  };
  const listen = async (last) => {
    const events = await fetch(base + "/api/events", { signal: AbortSignal.timeout(5000) });
    const seen = (async () => {
      let stream = "";
      for await (const text of events.body.pipeThrough(new TextDecoderStream())) {
        stream += text;
        if (last.test(stream)) break;
      }
      return [...stream.matchAll(/event: agy-covered\ndata: (.*)\n\n/g)].map(m => JSON.parse(m[1]));
    })();
    return { seen }; // subscribed; the caller decides when to wait for the reports
  };
  const early = await listen(/event: agy-covered\ndata: \{"covered":false\}\n\n/);
  await post({ covered: true, ts: 20 });
  await post({ covered: false, ts: 10 }); // overtaken: must not wake a covered window
  const late = await listen(/event: agy-covered\ndata: \{"covered":true,"ttlMs":\d+\}\n\n/);
  const lateEvents = await late.seen;
  assert.equal(lateEvents.length, 1);
  assert.equal(lateEvents[0].covered, true);
  assert.ok(lateEvents[0].ttlMs > 200 && lateEvents[0].ttlMs <= 45000, "late subscriber must receive bounded remaining ttlMs");
  await post({ covered: false, ts: 30 });
  assert.deepEqual((await early.seen).map((e) => e.covered), [true, false]);
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("Issue #19 work_tool per-clip cache-buster refreshes WebView2 & Peek sheets without bumping layoutVersion", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");

  assert.equal(manifest.layoutVersion, "wide-3x2-esrgan10");
  assert.equal(manifest.clips.work_tool.ver, "v4");
  assert.match(petHtml, /const reqVer = clipMeta\?\.ver \? `\$\{baseVer\}-\$\{clipMeta\.ver\}` : baseVer;/);
  assert.match(lcSrc, /const clipVer = clipKey \? \(peekManifestCache\?\.clips\?\.?\[clipKey\]\?\.ver \|\| ""\) : "";/);
  assert.match(lcSrc, /baseAssetVer \+ "-" \+ clipVer/);
});

test("sidebar crystal monolith feathers top/bottom container mask and mist canvas edges to prevent rectangular seams", () => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrc, /#gemini-hakimi-sidebar-art\s*\{[\s\S]{0,420}mask-image:\s*linear-gradient\(180deg,\s*transparent 0%/);
  assert.match(lcSrc, /function buildAkMist\([\s\S]{0,1800}edgeY \* edgeX/);
  assert.match(lcSrc, /mc\.globalCompositeOperation = "destination-in";[\s\S]{0,400}mGradY\.addColorStop\(0\.08, "rgba\(0,0,0,0\)"\)/);
});

test("resting sidebar sculpture is blitted from cached sprites and still drawn stroke by stroke when touched", () => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrc, /const atRest = hov === 0 && bloom === 0 && gl === 1 && !pointerInside && artParX === 0 && artParY === 0;/);
  assert.match(lcSrc, /const stillKey = \[W, H, artDpr, S, akLight\]\.join\("\|"\);/);
  assert.match(lcSrc, /if \(atRest && !useStill\) buildArtStill\(stillKey, akLight\);/);
  // One painter for both paths, so the cached look cannot drift away from the live one
  assert.equal((lcSrc.match(/\bpaintPlate\(/g) || []).length, 3);
  assert.equal((lcSrc.match(/strokeStyle = geo\.hatchColor/g) || []).length, 1);
  // The sheets are given back when the window is minimized, the art is switched off (both visibility & pref pipeline), or unmounted
  assert.match(lcSrc, /function disposeSidebarArtCaches\(\) \{\s*cancelArtSchedule\(\);\s*dropArtStill\(\);/);
  assert.match(lcSrc, /dataset\.ghArt === "off"\) \{\s*disposeSidebarArtCaches\(\);/);
  assert.match(lcSrc, /if \(document\.documentElement\.dataset\.ghArt === "off"\) \{\s*disposeSidebarArtCaches\(\);/);
  assert.match(lcSrc, /disposeSidebarArtCaches\(\);\s*artObserver\?\.disconnect\(\);/);
});

test("Issues #20/#21/#25: multi-wallpaper announcement dismissal persists as union set, syncs sessionDismissed cross-window, and releases click-capture on ×", async t => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");

  // 1) Companion API merges multiple dismissed IDs, sets companion-wide sessionDismissed, and broadcasts over SSE (P2-01)
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const evStream = await fetch(base + "/api/events", { signal: AbortSignal.timeout(5000) });
  const galleryEvents = [];
  const sseDone = (async () => {
    let buf = "";
    for await (const chunk of evStream.body.pipeThrough(new TextDecoderStream())) {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (/^event:\s*wallpaper-gallery$/m.test(frame)) {
          const dm = frame.match(/^data:\s*(.+)$/m);
          if (dm) {
            const payload = JSON.parse(dm[1]);
            galleryEvents.push(payload);
            if (payload.sessionDismissed === true && payload.dismissedWpAnnounceIds?.includes("shattered_prism")) return;
          }
        }
      }
    }
  })();

  let res = await fetch(base + "/api/pet-prefs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dismissedWpAnnounceId: "christmas_belltower", wpAnnounceSessionDismissed: true }),
  });
  assert.equal(res.status, 200);
  res = await fetch(base + "/api/pet-prefs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dismissedWpAnnounceId: "shattered_prism" }),
  });
  assert.equal(res.status, 200);
  await sseDone;
  const wpRes = await fetch(base + "/api/wallpapers");
  assert.equal(wpRes.status, 200);
  const wpJson = await wpRes.json();
  assert.ok(Array.isArray(wpJson.dismissedWpAnnounceIds), "dismissedWpAnnounceIds array must be returned");
  assert.ok(wpJson.dismissedWpAnnounceIds.includes("christmas_belltower"), "first dismissed wallpaper must be retained");
  assert.ok(wpJson.dismissedWpAnnounceIds.includes("shattered_prism"), "second dismissed wallpaper must be retained");
  assert.equal(wpJson.dismissedWpAnnounceId, "shattered_prism");
  assert.equal(wpJson.sessionDismissed, true, "companion-wide sessionDismissed must propagate to other renderers/reloads");
  assert.ok(galleryEvents.some((g) => g.sessionDismissed === true), "dismissal must broadcast wallpaper-gallery over SSE");

  // 2) Pet UI getFeaturedNewWallpaper + dismissWpAnnounce + session close never ping-pong between 2+ un-downloaded wallpapers
  const fnBlock = petHtml.match(/let wpAnnounceReady = false;[\s\S]*?function dismissWpAnnounce\(wpId\) \{[\s\S]*?\n    \}/);
  assert.ok(fnBlock, "pet-window.html wallpaper announce helpers must exist");
  const storage = new Map();
  const patches = [];
  const ctx = vm.runInNewContext(
    `const prefs = { dismissedWpAnnounceId: "", dismissedWpAnnounceIds: [] };
     let wallpaperGalleryState = {
       items: [
         { id: "christmas_belltower", bundledImage: false, bundledVideo: false, isCustom: false, canDownloadVideo: true, hasVideo: false, hasImage: false, download: {} },
         { id: "shattered_prism", bundledImage: false, bundledVideo: false, isCustom: false, canDownloadVideo: true, hasVideo: false, hasImage: false, download: {} },
       ]
     };
     function savePrefsPatch(p) { patches.push(p); }
     ${fnBlock[0]}
     ({ getFeaturedNewWallpaper, dismissWpAnnounce, getDismissedWpAnnounceSet, mergeDismissedWpAnnounceIds, prefs, patches })`,
    {
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
      },
      patches,
    }
  );
  assert.equal(ctx.getFeaturedNewWallpaper()?.id, "christmas_belltower");
  ctx.dismissWpAnnounce("christmas_belltower");
  assert.equal(ctx.patches.at(-1).wpAnnounceSessionDismissed, true);
  assert.equal(ctx.getFeaturedNewWallpaper()?.id, "shattered_prism");
  ctx.dismissWpAnnounce("shattered_prism");
  assert.equal(ctx.getFeaturedNewWallpaper(), null, "dismissing both wallpapers must leave none featured (no infinite loop)");
  assert.deepEqual(Array.from(ctx.getDismissedWpAnnounceSet()), ["christmas_belltower", "shattered_prism"]);
  assert.deepEqual([...ctx.patches.at(-1).dismissedWpAnnounceIds], ["christmas_belltower", "shattered_prism"]);

  // 3) Cross-window dismissal & hit-test release across Windows/macOS/embedded (P2-01 & P2-02)
  assert.match(petHtml, /if \(payload\.sessionDismissed === true\) \{\s*wpAnnounceDismissedSession = true;\s*\}/);
  assert.match(petHtml, /if \(dlg\?\.dataset\.mode === "wp-announce"\) \{\s*wpAnnounceDismissedSession = true;\s*dismissWpAnnounce\(dlg\.dataset\.wpId \|\| ""\);/);
  assert.match(petHtml, /const featWp = \(!showRestart && !showAvail && wpAnnounceReady && !wpAnnounceDismissedSession\) \? getFeaturedNewWallpaper\(\) : null;/);
  assert.match(petHtml, /payload:\s*\{\s*type:\s*"probeHit",\s*hit:\s*hit === 1\s*\}/);
  assert.match(petHtml, /if \(!show\) \{\s*if \(wasShowing\) \{\s*try \{ postNative\(\{ type: "probeHit", hit: false \}\); \} catch \{\}\s*\}/);
  assert.match(winCs, /else if \(trimmed == "0" \|\| trimmed == "2"\) SetWinIgnoresMouse\(true\);/);
  assert.match(winCs, /else if \(type == "probeHit"\)/);
  assert.match(macJs, /else if \(type === "probeHit"\)/);
  assert.match(lcSrc, /setPetInteractive\(msg\.hit === true \|\| msg\.hit === 1\);/);
  assert.match(lcSrc, /if \(window\.__ghWpPeekSessionDismissed \|\| !document\.getElementById\(COMPOSER_PEEK_ID\)\) return;/);
  assert.match(lcSrc, /if \(!d \|\| !Array\.isArray\(d\.items\) \|\| d\.sessionDismissed\) return;/);
  assert.match(lcSrc, /sidebarEs\.addEventListener\("wallpaper-gallery"/);
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("Issues #21/#22/#24: bug report strips labels & diagnostics from URLs, redacts secrets/paths, handles lone surrogates/EPIPE, avoids explorer.exe, preserves clipboard on open-url, and surfaces honest fallback UI", async t => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const i18nSrc = fs.readFileSync(path.join(source, "i18n.js"), "utf8");

  // 1) Extract & verify sanitizeDiagnosticText + stripLoneSurrogates (each case tested independently, zero masking, linear performance, P1-R4-03)
  const sanitizeBlock = lcSrc.match(/function stripLoneSurrogates\(input\) \{[\s\S]*?function sanitizeDiagnosticText\(input\) \{[\s\S]*?\n\}/);
  assert.ok(sanitizeBlock, "sanitizeDiagnosticText must exist");
  const { sanitizeDiagnosticText } = vm.runInNewContext(sanitizeBlock[0] + "\n({ sanitizeDiagnosticText })");
  assert.doesNotMatch(sanitizeDiagnosticText('{"apiKey":"EXAMPLE_123456"}'), /EXAMPLE_123456/);
  assert.doesNotMatch(sanitizeDiagnosticText('{"token":"secret_xyz"}'), /secret_xyz/);
  assert.doesNotMatch(sanitizeDiagnosticText('{"password":"a\'bc1234"}'), /a'bc1234/);
  assert.doesNotMatch(sanitizeDiagnosticText('{"sessionToken":123456789}'), /123456789/, "JSON numeric sessionToken must be redacted");
  assert.doesNotMatch(sanitizeDiagnosticText("GITHUB_TOKEN=ABC123456"), /ABC123456/);
  assert.doesNotMatch(sanitizeDiagnosticText("GITHUB_TOKEN=ABC123456]DEF789012"), /ABC123456|DEF789012/, "embedded closing bracket in token must not leak suffix");
  assert.equal(sanitizeDiagnosticText("[token=ABC123456]"), "[token=<redacted>]", "trailing wrapper bracket is preserved");
  assert.doesNotMatch(sanitizeDiagnosticText("OPENAI_API_KEY=DEF789012"), /DEF789012/);
  assert.doesNotMatch(sanitizeDiagnosticText("AZURE_API_KEY=GHI345678"), /GHI345678/);
  assert.doesNotMatch(sanitizeDiagnosticText("authToken=JKL901234"), /JKL901234/);
  assert.doesNotMatch(sanitizeDiagnosticText("sessionToken=MNO567890"), /MNO567890/);
  assert.doesNotMatch(sanitizeDiagnosticText("password=a'bc1234"), /a'bc1234/, "standalone unquoted apostrophe password must be redacted");
  assert.doesNotMatch(sanitizeDiagnosticText('token="TRUNC999'), /TRUNC999/, "standalone truncated quoted token must be redacted");
  assert.doesNotMatch(sanitizeDiagnosticText('token="abc\\"SECRET'), /SECRET/, "truncated quoted token containing escaped quote must not leak suffix");
  assert.equal(
    sanitizeDiagnosticText('token="SECRET" then clicked Save'),
    'token="<redacted>" then clicked Save',
    "terminated quoted token must NOT consume subsequent diagnostic text"
  );
  assert.doesNotMatch(sanitizeDiagnosticText("Cookie: sid=COOKIE_SECRET; theme=dark"), /COOKIE_SECRET/);
  assert.doesNotMatch(sanitizeDiagnosticText("Authorization: Basic EXAMPLEBASE64"), /EXAMPLEBASE64/);
  assert.match(sanitizeDiagnosticText("C:\\Users\\Jane Doe\\AppData\\file.txt"), /C:\\Users\\<user>\\AppData\\file\.txt/);
  assert.doesNotMatch(sanitizeDiagnosticText('"C:\\\\Users\\\\Jane Doe\\\\file.txt"'), /Jane|Doe/);
  assert.equal(sanitizeDiagnosticText('"/Users/Jane O\'Connor/Documents/file"'), '"/Users/<user>/Documents/file"', "apostrophe in username must be redacted");
  assert.equal(sanitizeDiagnosticText("'/Users/alice' and '/Users/bob/bar'"), "'/Users/<user>' and '/Users/<user>/bar'", "single-quoted paths must not over-redact across delimiters");
  assert.equal(sanitizeDiagnosticText("in /Users/alice and /Users/bob/bar"), "in /Users/<user> and /Users/<user>/bar", "unquoted path pair must preserve intervening prose");
  assert.equal(sanitizeDiagnosticText("/Users/Jane Mary Doe"), "/Users/<user>");
  assert.equal(sanitizeDiagnosticText("in /Users/alice and then clicked"), "in /Users/<user> and then clicked");
  assert.doesNotMatch(sanitizeDiagnosticText("_alice@example.com_"), /alice@example\.com/, "underscore-wrapped email must be redacted");
  assert.doesNotMatch(sanitizeDiagnosticText("alice@example.com_profile.json"), /alice@example\.com/, "email followed by underscore must be redacted");
  const perfT0 = performance.now();
  sanitizeDiagnosticText("a".repeat(32000));
  assert.ok(performance.now() - perfT0 < 50, "32000-char sanitization must stay linear-time (<50ms)");

  // 1b) Clipboard stdin EPIPE + exit 0 must report failure (P2-03)
  const clipBlock = lcSrc.match(/function runClipboardCommand\([\s\S]*?\n\}/);
  assert.ok(clipBlock, "runClipboardCommand must exist");
  const fakeEpipeSpawn = () => {
    const procHandlers = {};
    const stdinHandlers = {};
    return {
      stdin: {
        on(ev, fn) { stdinHandlers[ev] = fn; },
        end() {
          queueMicrotask(() => {
            stdinHandlers.error?.(Object.assign(new Error("EPIPE"), { code: "EPIPE" }));
            procHandlers.close?.(0, null);
          });
        },
      },
      on(ev, fn) { procHandlers[ev] = fn; },
      kill() {},
    };
  };
  const { runClipboardCommand } = vm.runInNewContext(clipBlock[0] + "\n({ runClipboardCommand })", {
    spawn: fakeEpipeSpawn,
    setTimeout,
    clearTimeout,
  });
  assert.equal(await runClipboardCommand("pbcopy", [], "hello", 2000), false, "stdin EPIPE followed by exit 0 must return false");

  // 2) Extract & verify openExternalUrl across Windows/macOS/Linux (including slow-failing xdg-open at 1300ms, P2-05)
  const openBlock = lcSrc.match(/function sanitizeExternalGithubUrl\([\s\S]*?async function openExternalUrl\([\s\S]*?\n\}/);
  assert.ok(openBlock, "openExternalUrl helper block must exist");
  assert.doesNotMatch(openBlock[0], /["']explorer\.exe["']/, "Windows URL launcher must not invoke explorer.exe");
  assert.doesNotMatch(openBlock[0], /-ExecutionPolicy/, "inline Start-Process command does not need -ExecutionPolicy Bypass");
  const { openExternalUrl } = vm.runInNewContext(openBlock[0] + "\n({ openExternalUrl })", {
    process: { platform: "win32", env: { PATH: "C:\\Windows" } },
    spawn: () => { throw new Error("unexpected real spawn"); },
    setTimeout,
    clearTimeout,
  });

  // Rejects non-GitHub or control-char URLs
  assert.equal(await openExternalUrl("https://evil.example/issues/new", "", { platform: "win32", runner: async () => true }), false);
  assert.equal(await openExternalUrl("https://github.com/a/b/issues/new\nfoo", "", { platform: "win32", runner: async () => true }), false);

  // Windows passes query-string URL via env.HAKIMI_OPEN_URL to PowerShell Start-Process
  const winCalls = [];
  const qUrl = "https://github.com/hillarybeasley8876-dot/antigravity-hakimi-theme/issues/new?title=hi&body=test%26a%3D1";
  const shortUrl = "https://github.com/hillarybeasley8876-dot/antigravity-hakimi-theme/issues/new?title=hi";
  const plainUrl = "https://github.com/hillarybeasley8876-dot/antigravity-hakimi-theme/issues/new";
  const okPs = await openExternalUrl(qUrl, [shortUrl, plainUrl], {
    platform: "win32",
    runner: async (cmd, args, opts) => {
      winCalls.push({ cmd, args, urlEnv: opts?.env?.HAKIMI_OPEN_URL });
      return true;
    },
  });
  assert.equal(okPs, true);
  assert.equal(winCalls.length, 1);
  assert.equal(winCalls[0].cmd, "powershell.exe");
  assert.equal(winCalls[0].urlEnv, qUrl);

  // Windows falls back to rundll32 if PowerShell fails, and tries plainNewIssueUrl before returning false
  const fbCalls = [];
  const okRd = await openExternalUrl(qUrl, [shortUrl, plainUrl], {
    platform: "win32",
    runner: async (cmd, args) => {
      fbCalls.push({ cmd, args });
      return cmd === "rundll32.exe";
    },
  });
  assert.equal(okRd, true);
  assert.deepEqual(fbCalls.map((c) => c.cmd), ["powershell.exe", "rundll32.exe"]);
  assert.equal(fbCalls[1].args[0], "url.dll,FileProtocolHandler");
  assert.equal(fbCalls[1].args[1], qUrl);

  const failCalls = [];
  const allFail = await openExternalUrl(qUrl, [shortUrl, plainUrl], {
    platform: "win32",
    runner: async (cmd) => { failCalls.push(cmd); return false; },
  });
  assert.equal(allFail, false);
  assert.ok(failCalls.length >= 6, "must try primary, short, and plain URLs before returning false");

  // macOS & Linux paths; verify Linux settleAliveMs >= 2000 so a 1300ms exit-4 failure returns false (P2-05)
  let macCmd = "";
  assert.equal(await openExternalUrl(qUrl, "", { platform: "darwin", runner: async (cmd) => { macCmd = cmd; return true; } }), true);
  assert.equal(macCmd, "/usr/bin/open");
  let linOpts = null;
  assert.equal(await openExternalUrl(qUrl, "", { platform: "linux", runner: async (cmd, args, opts) => { linOpts = { cmd, opts }; return true; } }), true);
  assert.equal(linOpts.cmd, "xdg-open");
  assert.ok(linOpts.opts.settleAliveMs >= 2000, "Linux xdg-open settle window must exceed 1300ms slow exit");

  const fakeSlowFailSpawn = () => {
    const handlers = {};
    const timer = setTimeout(() => handlers.exit?.(4, null), 1300);
    return {
      on(ev, fn) { handlers[ev] = fn; },
      kill() { clearTimeout(timer); },
      unref() {},
    };
  };
  const { runExternalLauncher } = vm.runInNewContext(openBlock[0] + "\n({ runExternalLauncher })", {
    spawn: fakeSlowFailSpawn,
    setTimeout,
    clearTimeout,
  });
  const slowFailOk = await runExternalLauncher("xdg-open", [qUrl], { timeoutMs: 5000, settleAliveMs: linOpts.opts.settleAliveMs });
  assert.equal(slowFailOk, false, "xdg-open exiting with code 4 at 1300ms must report failure");

  // 3) Companion preview endpoint: NO labels=, NO diagnostic/log leakage in URLs, prefixed/truncated credential redaction in URLs & fullMarkdown, safe Unicode & lone surrogates
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const secretProbeDesc = 'GITHUB_TOKEN=GH_LEAK_111 OPENAI_API_KEY=OA_LEAK_222 authToken=AT_LEAK_333 token="TR_LEAK_444 Authorization: Basic BAS_LEAK_555';
  const prevRes = await fetch(base + "/api/bug-report/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category: "windows", title: "a".repeat(118) + "\uD800😀", description: secretProbeDesc + " " + "a".repeat(500) + "\uD800😀" }),
  });
  assert.equal(prevRes.status, 200, "emoji & lone surrogate at UTF-16 boundary must not trigger URIError 500");
  const prevJson = await prevRes.json();
  for (const key of ["issueUrl", "compactIssueUrl", "shortIssueUrl", "plainNewIssueUrl"]) {
    const u = prevJson[key];
    assert.ok(u?.startsWith("https://github.com/"), `${key} must be a GitHub URL`);
    assert.doesNotMatch(u, /[?&]labels=/i, `${key} must not include permission-gated labels=`);
    assert.doesNotMatch(u, /hakimi-bug-report-v1|recentErrors|companionLog/i, `${key} must not transmit diagnostics/logs in URL`);
    const decoded = decodeURIComponent(u);
    assert.doesNotMatch(decoded, /GH_LEAK_111|OA_LEAK_222|AT_LEAK_333|TR_LEAK_444|BAS_LEAK_555/, `decoded ${key} must redact prefixed/truncated/Basic secrets`);
  }
  assert.doesNotMatch(prevJson.fullMarkdown, /GH_LEAK_111|OA_LEAK_222|AT_LEAK_333|TR_LEAK_444|BAS_LEAK_555/, "fullMarkdown must redact all probed secrets");
  assert.ok(prevJson.compactIssueUrl.length <= 1950, "compactIssueUrl must stay within rundll32-safe length");
  assert.ok(prevJson.fullMarkdown.includes("hakimi-bug-report-v1"), "fullMarkdown must retain complete local diagnostic bundle");

  // 600-character Chinese description must keep a bounded body with paste guidance rather than collapsing to title-only
  const cjkRes = await fetch(base + "/api/bug-report/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category: "ui", title: "中文标题", description: "中".repeat(600) }),
  });
  assert.equal(cjkRes.status, 200);
  const cjkJson = await cjkRes.json();
  assert.ok(cjkJson.issueUrl.includes("&body="), "CJK description must preserve a bounded body parameter");
  assert.ok(cjkJson.issueUrl.length <= 3600);
  assert.ok(cjkJson.compactIssueUrl.includes("&body="));
  assert.ok(cjkJson.compactIssueUrl.length <= 1950);

  // 3b) open-url mode must run BEFORE buildBugDiagnosticBundle & copyTextToClipboard so manual fallback never clobbers reviewed clipboard
  const submitRoute = lcSrc.match(/if \(reqUrl\.pathname === "\/api\/bug-report\/submit"\) \{[\s\S]{0,1200}const copied = await copyTextToClipboard/);
  assert.ok(submitRoute, "submit route must exist");
  assert.ok(submitRoute[0].indexOf('if (mode === "open-url")') > 0 && submitRoute[0].indexOf('if (mode === "open-url")') < submitRoute[0].indexOf("buildBugDiagnosticBundle"), "open-url must return before building or copying a diagnostic bundle");
  const manualLinkBlock = petHtml.match(/#bug-manual-url-link[\s\S]{0,900}\}\);/);
  assert.ok(manualLinkBlock, "manual link click handler must exist");
  assert.doesNotMatch(manualLinkBlock[0], /clipboard\.writeText/, "manual link fallback must never overwrite reviewed diagnostic bundle in clipboard");

  // 3c) Behavioral VM test (P1-R3-03 & P1-R4-01): toggling includeLogs during fetch OR during pending clipboard write must NEVER restore excluded logs, and busy DOM disables even if renderQuickPanel skips due to focused input
  const bugUiBlock = petHtml.match(/let bugDraftRev = 0;[\s\S]*?async function submitBugReport\(mode\) \{[\s\S]*?\n    \}/);
  assert.ok(bugUiBlock, "pet-window.html bug preview & submit functions must exist");
  for (const testMode of ["github", "copy"]) {
    let rejectPendingClip = null;
    const mockControls = [{ disabled: false }, { disabled: false }, { disabled: false }];
    let forcedRerenders = 0;
    const uiCtx = vm.runInNewContext(
      `const BASE = "http://127.0.0.1:1";
       const bugReportDraft = { category: "ui", title: "t", description: "d", includeConfig: true, includeLogs: true, previewText: "INITIAL", errorCount: 1, statusMsg: "", statusTone: "", manualUrl: "", copyFallbackText: "", busy: false };
       const qpBody = { querySelector: () => null, querySelectorAll: () => mockControls };
       const tt = (k) => k;
       const showBubble = () => {};
       // Simulate focused-input guard: non-forced renderQuickPanel() is a no-op!
       const renderQuickPanel = (force = false) => { if (force) forcedRerenders++; };
       const navigator = {
         clipboard: {
           writeText: () => new Promise((_, rej) => { onClipPending(() => rej(new Error("denied"))); }),
         },
       };
       ${bugUiBlock[0]}
       ({ bugReportDraft, markBugDraftMutated, refreshBugReportPreview, submitBugReport, getForcedRerenders: () => forcedRerenders })`,
      {
        mockControls,
        onClipPending: (fn) => { rejectPendingClip = fn; },
        get forcedRerenders() { return forcedRerenders; },
        set forcedRerenders(v) { forcedRerenders = v; },
        fetch: (url) => {
          if (url.endsWith("/submit")) {
            return Promise.resolve({
              status: 200,
              json: async () => ({
                ok: true,
                copied: false,
                opened: true,
                fullMarkdown: "STALE_BUNDLE_WITH_LOGS",
                plainNewIssueUrl: "https://github.com/hillarybeasley8876-dot/antigravity-hakimi-theme/issues/new",
              }),
            });
          }
          return Promise.resolve({
            status: 200,
            json: async () => ({ ok: true, errorCount: 0, fullMarkdown: "FRESH_PREVIEW_NO_LOGS" }),
          });
        },
        setTimeout,
        clearTimeout,
      }
    );
    const submitP = uiCtx.submitBugReport(testMode);
    // Busy controls must be disabled IMMEDIATELY even though renderQuickPanel(false) was a no-op
    assert.ok(mockControls.every((c) => c.disabled === true), `${testMode}: controls must disable immediately despite focused-input render guard`);
    // Wait until backend response arrives and clipboard writeText is pending
    for (let i = 0; i < 10 && !rejectPendingClip; i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(rejectPendingClip, `${testMode}: clipboard writeText should be pending`);
    // User disables logs & fresh preview completes WHILE clipboard promise is still pending
    uiCtx.bugReportDraft.includeLogs = false;
    uiCtx.markBugDraftMutated();
    await uiCtx.refreshBugReportPreview();
    assert.equal(uiCtx.bugReportDraft.previewText, "FRESH_PREVIEW_NO_LOGS");
    // Pending clipboard promise now rejects
    rejectPendingClip();
    await submitP;
    assert.equal(uiCtx.bugReportDraft.previewText, "FRESH_PREVIEW_NO_LOGS", `${testMode}: clipboard rejection must not restore stale logs in preview`);
    assert.equal(uiCtx.bugReportDraft.copyFallbackText, "", `${testMode}: clipboard rejection must not populate copyFallbackText with excluded logs`);
    assert.ok(mockControls.every((c) => c.disabled === false), `${testMode}: controls must re-enable in finally`);
    assert.ok(uiCtx.getForcedRerenders() >= 1, `${testMode}: finally must force panel rerender`);
  }

  // 3d) P1-R5-01: toggling privacy clears rendered #bug-copy-fallback-ta DOM and invalidates stale preview even if refresh fails
  let fbRemoved = false;
  const mockFbTa = { value: "STALE_LOGS", remove() { fbRemoved = true; } };
  const mockPre = { textContent: "OLD_WITH_LOGS" };
  const privacyCtx = vm.runInNewContext(
    `const BASE = "http://127.0.0.1:1";
     const bugReportDraft = { category: "ui", title: "t", description: "d", includeConfig: true, includeLogs: true, previewText: "OLD_WITH_LOGS", errorCount: 1, statusMsg: "", statusTone: "", manualUrl: "", copyFallbackText: "STALE_LOGS", busy: false };
     const qpBody = { querySelector: (s) => (s === "#bug-copy-fallback-ta" ? mockFbTa : s === "#bug-preview-pre" ? mockPre : null), querySelectorAll: () => [] };
     const tt = (k) => k;
     const showBubble = () => {};
     const renderQuickPanel = () => {};
     const navigator = {};
     ${bugUiBlock[0]}
     ({ bugReportDraft, markBugDraftMutated, refreshBugReportPreview })`,
    {
      mockFbTa,
      mockPre,
      fetch: () => Promise.reject(new Error("offline")),
      setTimeout,
      clearTimeout,
    }
  );
  privacyCtx.bugReportDraft.includeLogs = false;
  privacyCtx.markBugDraftMutated(true);
  assert.equal(fbRemoved, true, "fallback textarea DOM must be removed immediately on privacy mutation");
  assert.equal(mockFbTa.value, "");
  assert.equal(privacyCtx.bugReportDraft.previewText, "Loading…");
  await privacyCtx.refreshBugReportPreview();
  assert.equal(privacyCtx.bugReportDraft.previewText, "", "failed refresh must not keep old preview containing excluded logs");
  assert.equal(mockPre.textContent, "");

  // 4) Frontend tracks 4 outcomes, freezes controls while busy, and localizes 5 languages (including pure Traditional Chinese)
  assert.match(lcSrc, /opened = await openExternalUrl\(bundle\.issueUrl, \[\s*bundle\.compactIssueUrl,\s*bundle\.shortIssueUrl,\s*bundle\.plainNewIssueUrl,\s*\]\);/);
  assert.match(petHtml, /if \(reqSeq !== bugPreviewReqSeq \|\| reqRev !== bugDraftRev\) return;/);
  assert.match(petHtml, /clipboard-timeout/);
  assert.match(petHtml, /bugReportDraft\.previewText = String\(d\.fullMarkdown \|\| JSON\.stringify\(d\.diagnostic \|\| \{\}, null, 2\)\);/);
  assert.match(petHtml, /if \(finalCopied && d\.opened\)[\s\S]{0,260}else if \(finalCopied && !d\.opened\)[\s\S]{0,260}else if \(!finalCopied && d\.opened\)[\s\S]{0,260}else \{/);
  assert.match(petHtml, /id="bug-manual-url-link"/);
  assert.match(petHtml, /bugReportDraft\.copyFallbackText \? `<textarea id="bug-copy-fallback-ta" readonly/);
  const i18nCtx = { window: {} };
  vm.runInNewContext(i18nSrc, i18nCtx);
  const i18n = i18nCtx.window.HAKIMI_I18N;
  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    const tFn = (k, vars) => i18n.t(lang, k, vars);
    assert.ok(tFn("set.bugOpenFail", { url: "https://example.com" }).includes("https://example.com"), `${lang} bugOpenFail`);
    assert.ok(tFn("set.bugCopyAndOpenFail", { url: "https://example.com" }).includes("https://example.com"), `${lang} bugCopyAndOpenFail`);
    assert.ok(tFn("set.bugCopyFail").length > 4, `${lang} bugCopyFail`);
    assert.ok(tFn("set.bugCopyFailOpened").length > 4, `${lang} bugCopyFailOpened`);
    assert.ok(tFn("set.bugSubmitGh").length > 4, `${lang} bugSubmitGh`);
    assert.notEqual(tFn("set.bugSubmitGh"), "提交到 GitHub Issues", `${lang} must clarify it opens GitHub rather than auto-submitting`);
  }
  const twBugAll = ["bugTitle", "bugHint", "bugDescPh", "bugPreview", "bugSubmitGh", "bugSubmitted", "bugOpenFail", "bugCopyFail", "bugCopyFailOpened", "bugCopyAndOpenFail", "bugCopied"]
    .map((k) => i18n.t("zh-TW", "set." + k, { url: "U", n: 1 }))
    .join(" ");
  assert.doesNotMatch(twBugAll, /[钥浏览访预类]/, "zh-TW bug copy must not retain simplified characters");
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("Issues #21/#22: thinking-effort animations strictly require trusted user-originated same-model same-conversation changes (P1-01/P1-02/P2-08)", async t => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const events = await fetch(base + "/api/events", { signal: AbortSignal.timeout(6000) });
  const received = [];
  const readerDone = (async () => {
    let buf = "";
    for await (const chunk of events.body.pipeThrough(new TextDecoderStream())) {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const evM = frame.match(/^event:\s*(.+)$/m);
        const daM = frame.match(/^data:\s*(.+)$/m);
        if (evM && daM) {
          try { received.push({ event: evM[1].trim(), data: JSON.parse(daM[1]) }); } catch {}
        }
      }
      if (received.filter((e) => (e.event === "pet-cmd" && e.data?.cmd === "effortCameo") || (e.event === "easter-egg" && /^effort_/.test(String(e.data?.eggId || "")))).length >= 1) {
        break;
      }
    }
  })();

  const postSnap = async (payload) => {
    const r = await fetch(base + "/api/quota-snapshot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ windowId: "win-effort-test", ...payload }),
    });
    assert.equal(r.status, 200);
  };

  // 1) First snapshot on fresh windowId must NOT throw prevWinState.effort TypeError
  await postSnap({ activeModel: "Gemini Neon Extra High", thinkingEffort: "xhigh", conversationId: "conv-1" });
  // 2) Switching model within same family (Neon xhigh -> Carbon high, even with explicitEffortClick) must NOT trigger effort animation
  await postSnap({ activeModel: "Gemini Carbon High", thinkingEffort: "high", conversationId: "conv-1", explicitEffortClick: true });
  // 3) Passive DOM changes without explicitEffortClick (P1-02): Neon High -> Neon Low, Neon High -> Neon (suffix lost), conv switch
  await postSnap({ activeModel: "Gemini Neon High", thinkingEffort: "high", conversationId: "conv-2", recentConvSwitch: true });
  await postSnap({ activeModel: "Gemini Neon Low", thinkingEffort: "low", conversationId: "conv-2", explicitEffortClick: false });
  await postSnap({ activeModel: "Gemini Neon High", thinkingEffort: "high", conversationId: "conv-2", explicitEffortClick: false });
  await postSnap({ activeModel: "Gemini Neon", thinkingEffort: "", conversationId: "conv-2", explicitEffortClick: false });
  // 4) Conversation switch with delayed effort arrival (>2.2s, no explicit click) must NOT fire
  await postSnap({ activeModel: "Gemini Neon Extra High", thinkingEffort: "xhigh", conversationId: "conv-3" });
  await postSnap({ activeModel: "Gemini Neon High", thinkingEffort: "high", conversationId: "conv-4", explicitEffortClick: false });
  // 5) Distinct decimal-versioned models must NOT share base (P2-08)
  await postSnap({ activeModel: "Gemini 3.5 Neon High", thinkingEffort: "high", conversationId: "conv-4" });
  await postSnap({ activeModel: "Gemini 3.1 Carbon Low", thinkingEffort: "low", conversationId: "conv-4", explicitEffortClick: true });
  await new Promise((r) => setTimeout(r, 120));
  const falseEffortEvents = received.filter(
    (e) =>
      (e.event === "pet-cmd" && e.data?.cmd === "effortCameo") ||
      (e.event === "easter-egg" && /^effort_/.test(String(e.data?.eggId || "")))
  );
  assert.equal(falseEffortEvents.length, 0, "model switch, passive shifts & conversation switches must not trigger effort animations");

  // 6) Execute ACTUAL production onModelEffortInteract + checkModelSelectorFast + scanVisibleQuotaDom (P1-01, P1-02, P1-R3-02, P2-08)
  const domHelpers = lcSrc.match(/function parseDomEffortToken\(raw\) \{[\s\S]*?const onModelEffortInteract = \(ev\) => \{[\s\S]*?\n  \};/);
  const prodScanFn = lcSrc.match(/function scanVisibleQuotaDom\(force = false, snapshot = null\) \{[\s\S]*?\n  \}/);
  assert.ok(domHelpers && prodScanFn, "production DOM model/effort parser, interact handler, and scanVisibleQuotaDom must exist");
  const mkBtn = (aria, label = "", hidden = false) => ({
    _hidden: hidden,
    getAttribute: (k) => (k === "aria-label" ? aria : k === "data-model-label" ? label : null),
    querySelectorAll: () => [],
    closest: (sel) => (hidden && sel.includes("data-split-overlaid") ? {} : null),
    getBoundingClientRect: () => (hidden ? { width: 0, height: 0 } : { width: 120, height: 24 }),
    textContent: label || aria,
  });
  let vmNow = 50000;
  let currentBtn = mkBtn("", "Gemini Neon Low");
  let activeCompVisible = true;
  const postedToBackend = [];
  const vmTimers = [];
  const runDueTimers = (upTo) => {
    for (let guard = 0; guard < 16; guard++) {
      const due = vmTimers.filter((x) => !x.cancelled && !x.ran && x.at <= upTo);
      if (!due.length) break;
      due.sort((a, b) => a.at - b.at);
      for (const tObj of due) {
        tObj.ran = true;
        tObj.fn();
      }
    }
  };
  const prodScanSource = prodScanFn[0]
    .replace(/\$\{PORT\}/g, "19999")
    .replace(/\\\\/g, "\\");
  const interactCtx = vm.runInNewContext(
    `let lastFastModelKey = "", pendingEffortIntent = null, lastQuotaConvSwitchAt = 0, ctxLastUserModelInteractAt = 0;
     let effortCheckTimer1 = null, effortCheckTimer2 = null, lastQuotaScanAt = 0, lastQuotaSig = "";
     const WINDOW_ID = "win-vm";
     const clearPendingEffortIntent = () => { pendingEffortIntent = null; };
     const readActiveQuotaConversationKey = () => "conv-vm";
     const noteQuotaConversationSwitch = () => false;
     const isElementOverlaidOrHidden = (el) => Boolean(el?._hidden);
     const findActiveComposer = () => (activeCompVisible ? { querySelectorAll: () => [currentBtn] } : null);
     const readModelEffortReactContext = () => null;
     const syncCodexEffortSlider = () => {};
     const syncContextMeterDock = () => {};
     const getAntigravityReduxStore = () => null;
     const formatDurationZhFromSec = () => "";
     const normalizeResetStringZh = (s) => s;
     const fetch = (url, opts) => {
       try { postedToBackend.push({ ...JSON.parse(opts.body), at: Date.now() }); } catch {}
       return Promise.resolve({ ok: true });
     };
     ${domHelpers[0].replace(/\\\\/g, "\\")}
     ${prodScanSource}
     ({
       readActiveModelAndEffortDom,
       checkModelSelectorFast,
       onModelEffortInteract,
       scanVisibleQuotaDom,
       getIntent: () => pendingEffortIntent,
       resetFast: () => { lastFastModelKey = ""; lastQuotaSig = ""; lastQuotaScanAt = 0; },
     })`,
    {
      document: { querySelectorAll: () => [currentBtn], querySelector: () => null, body: { innerText: "" } },
      Date: { now: () => vmNow },
      setTimeout: (fn, ms) => { const tObj = { fn, at: vmNow + ms, cancelled: false, ran: false }; vmTimers.push(tObj); return tObj; },
      clearTimeout: (tObj) => { if (tObj) tObj.cancelled = true; },
      get currentBtn() { return currentBtn; },
      set currentBtn(v) { currentBtn = v; },
      get activeCompVisible() { return activeCompVisible; },
      set activeCompVisible(v) { activeCompVisible = v; },
      postedToBackend,
    }
  );
  // 6a) Decimal ARIA & full-width parens & hidden global selector exclusion (P2-08)
  const dec1 = interactCtx.readActiveModelAndEffortDom({ querySelectorAll: () => [mkBtn("Select model, current: Gemini 3.5 Neon. Click to change")] });
  const dec2 = interactCtx.readActiveModelAndEffortDom({ querySelectorAll: () => [mkBtn("Select model, current: Gemini 3.1 Carbon. Click to change")] });
  assert.equal(dec1.modelBaseId, "gemini 3.5 neon");
  assert.equal(dec2.modelBaseId, "gemini 3.1 carbon");
  const fw = interactCtx.readActiveModelAndEffortDom({ querySelectorAll: () => [mkBtn("", "Gemini Neon（超高）")] });
  assert.equal(fw.thinkingEffort, "xhigh");
  assert.equal(fw.modelBaseId, "gemini neon");
  activeCompVisible = false;
  currentBtn = mkBtn("", "Hidden Overlaid Model High", true);
  assert.equal(interactCtx.readActiveModelAndEffortDom().activeModel, "", "global fallback must never read hidden selector");

  // 6b) Synthetic click & selector-trigger click & no-op menu item click must NOT create pendingEffortIntent (P1-02/P1-R3-02)
  activeCompVisible = true;
  currentBtn = mkBtn("", "Gemini Neon Low");
  interactCtx.checkModelSelectorFast();
  postedToBackend.length = 0;
  const fakeEffortTarget = {
    getAttribute: (k) => (k === "data-effort" ? "high" : null),
    closest: (sel) => (sel.includes("model-selector-effort-option") ? fakeEffortTarget : null),
    textContent: "High",
  };
  interactCtx.onModelEffortInteract({ type: "click", isTrusted: false, target: fakeEffortTarget });
  assert.equal(interactCtx.getIntent(), null, "synthetic click must be rejected");
  const fakeTriggerTarget = {
    closest: (sel) => (sel.includes("model-selector-trigger") ? fakeTriggerTarget : null),
    textContent: "Gemini Neon Low",
  };
  interactCtx.onModelEffortInteract({ type: "click", isTrusted: true, target: fakeTriggerTarget });
  assert.equal(interactCtx.getIntent(), null, "clicking model-selector-trigger must not create effort intent");
  // P1-R3-02: Clicking already-selected "Gemini Neon Low" menuitem is a no-op and must NOT authorize a later passive "Gemini Neon Medium"
  const fakeNoOpMenuItem = {
    closest: (sel) => (sel.includes('role="menuitem"') ? fakeNoOpMenuItem : null),
    querySelector: () => null,
    textContent: "Gemini Neon Low",
  };
  interactCtx.onModelEffortInteract({ type: "click", isTrusted: true, target: fakeNoOpMenuItem });
  assert.equal(interactCtx.getIntent(), null, "no-op click on already-selected model menu item must not create intent");
  vmNow += 500;
  currentBtn = mkBtn("", "Gemini Neon Medium");
  interactCtx.checkModelSelectorFast();
  assert.equal(postedToBackend.filter((p) => p.explicitEffortClick).length, 0, "passive Medium after no-op Low click must NOT emit explicitEffortClick");

  // 6c) Unattributed effort option NEVER creates false animation at ANY commit delay (+160ms, +201ms, +240ms, +441ms, +500ms, P1-R4-02)
  for (const commitDelayMs of [160, 201, 240, 441, 500]) {
    postedToBackend.length = 0;
    vmTimers.length = 0;
    currentBtn = mkBtn("", "Gemini Neon Low");
    interactCtx.resetFast();
    interactCtx.checkModelSelectorFast();
    postedToBackend.length = 0;
    const t0 = vmNow;
    interactCtx.onModelEffortInteract({ type: "click", isTrusted: true, target: fakeEffortTarget });
    assert.equal(interactCtx.getIntent(), null, "unattributed effort option must not create speculative intent");
    vmNow = t0 + 40;
    currentBtn = mkBtn("", "Gemini Neon High");
    interactCtx.checkModelSelectorFast();
    runDueTimers(vmNow);
    vmNow = t0 + commitDelayMs;
    currentBtn = mkBtn("", "Gemini Carbon High");
    interactCtx.checkModelSelectorFast();
    vmNow = t0 + commitDelayMs + 300;
    runDueTimers(vmNow);
    assert.equal(postedToBackend.filter((p) => p.explicitEffortClick).length, 0, `+${commitDelayMs}ms Carbon High commit must NOT emit explicitEffortClick`);
  }

  // 6d) Attributed tier-suffixed model ID (gemini-neon-high vs gemini-neon) & interrupted-stability reset (P1-R4-02)
  const fakeAttributedNeonHigh = {
    getAttribute: (k) => (k === "data-effort" ? "high" : k === "data-model-id" ? "gemini-neon-high" : null),
    closest: (sel) =>
      sel.includes("model-selector-effort-option") || sel.includes("data-model-id") ? fakeAttributedNeonHigh : null,
    textContent: "High",
  };
  postedToBackend.length = 0;
  vmTimers.length = 0;
  currentBtn = mkBtn("", "gemini-neon-low");
  interactCtx.resetFast();
  interactCtx.checkModelSelectorFast();
  postedToBackend.length = 0;
  const tAttr = vmNow;
  interactCtx.onModelEffortInteract({ type: "click", isTrusted: true, target: fakeAttributedNeonHigh });
  assert.equal(interactCtx.getIntent()?.effort, "high", "tier-suffixed gemini-neon-high must match gemini-neon base");
  // Interrupted stability: match High at +40ms, drop back to Low at +120ms (resets firstMatchedAt), return to High at +190ms -> must NOT emit at +200ms!
  vmNow = tAttr + 40;
  currentBtn = mkBtn("", "gemini-neon-high");
  interactCtx.checkModelSelectorFast();
  vmNow = tAttr + 120;
  currentBtn = mkBtn("", "gemini-neon-low");
  interactCtx.checkModelSelectorFast();
  assert.equal(interactCtx.getIntent()?.firstMatchedAt, 0, "intervening mismatch must reset stability timestamp");
  vmNow = tAttr + 190;
  currentBtn = mkBtn("", "gemini-neon-high");
  interactCtx.checkModelSelectorFast();
  vmNow = tAttr + 200;
  runDueTimers(vmNow);
  assert.equal(postedToBackend.filter((p) => p.explicitEffortClick).length, 0, "must wait continuous 120ms hold after mismatch reset");
  vmNow = tAttr + 350;
  runDueTimers(vmNow);
  assert.ok(postedToBackend.some((p) => p.explicitEffortClick === true && p.explicitEffortTarget === "high"), "attributed same-model click past continuous hold must emit explicitEffortClick");

  // 6e) P1-R5-02: compound hyphen/underscore tiers (extra-high/extra_high), React modelId > label priority, and missing selector resets thinking stability
  const compHyphen = interactCtx.readActiveModelAndEffortDom({ querySelectorAll: () => [mkBtn("", "gemini-neon-extra-high")] });
  const compUnder = interactCtx.readActiveModelAndEffortDom({ querySelectorAll: () => [mkBtn("", "gemini_neon_extra_high")] });
  assert.equal(compHyphen.thinkingEffort, "xhigh", "gemini-neon-extra-high must parse xhigh");
  assert.equal(compUnder.thinkingEffort, "xhigh", "gemini_neon_extra_high must parse xhigh");
  // Conflicting React metadata: label says Neon, explicit modelId says Carbon -> must NOT create Neon intent!
  currentBtn = mkBtn("", "gemini-neon-low");
  interactCtx.resetFast();
  interactCtx.checkModelSelectorFast();
  const conflictOpt = {
    getAttribute: (k) => (k === "data-effort" ? "high" : null),
    closest: (sel) => (sel.includes("model-selector-effort-option") ? conflictOpt : null),
    textContent: "High",
    __reactFiber$test: { memoizedProps: { option: { label: "Gemini Neon High", modelId: "gemini-carbon-high" } } },
  };
  interactCtx.onModelEffortInteract({ type: "click", isTrusted: true, target: conflictOpt });
  assert.equal(interactCtx.getIntent(), null, "explicit Carbon modelId must override conflicting Neon label");
  // Conflicting DOM data-model-label + ancestor React fiber explicit modelId: explicit ID MUST beat DOM label AND nearer React label (P1-R6-01)
  const conflictDomAndAncestorOpt = {
    getAttribute: (k) => (k === "data-effort" ? "xhigh" : k === "data-model-label" ? "Gemini Neon Extra High" : null),
    closest: (sel) =>
      sel.includes("model-selector-effort-option") || sel.includes("data-model-label") ? conflictDomAndAncestorOpt : null,
    textContent: "Extra High",
    __reactFiber$test: {
      memoizedProps: { modelLabel: "Gemini Neon Extra High" },
      return: { memoizedProps: { option: { modelId: "gemini-carbon-extra-high" } } },
    },
  };
  interactCtx.onModelEffortInteract({ type: "click", isTrusted: true, target: conflictDomAndAncestorOpt });
  assert.equal(interactCtx.getIntent(), null, "ancestor React explicit Carbon modelId must override DOM data-model-label & nearer React label");
  // Missing selector during Thinking downshift must reset stability timer
  postedToBackend.length = 0;
  vmTimers.length = 0;
  currentBtn = mkBtn("", "Claude 3.7 Sonnet (Thinking)");
  interactCtx.resetFast();
  interactCtx.checkModelSelectorFast();
  postedToBackend.length = 0;
  const plainMenuItem = {
    closest: (sel) => (sel.includes('role="menuitem"') ? plainMenuItem : null),
    querySelector: () => null,
    textContent: "Claude 3.7 Sonnet",
  };
  const tThink = vmNow;
  interactCtx.onModelEffortInteract({ type: "click", isTrusted: true, target: plainMenuItem });
  assert.equal(interactCtx.getIntent()?.source, "menu_thinking");
  vmNow = tThink + 40;
  activeCompVisible = false;
  currentBtn = mkBtn("", "", true); // temporarily missing selector
  interactCtx.checkModelSelectorFast();
  assert.equal(interactCtx.getIntent()?.firstMatchedAt, 0, "missing selector must reset stability timestamp during Thinking downshift");
  vmNow = tThink + 185;
  activeCompVisible = true;
  currentBtn = mkBtn("", "Claude 3.7 Sonnet");
  interactCtx.checkModelSelectorFast();
  vmNow = tThink + 195;
  runDueTimers(vmNow);
  assert.equal(postedToBackend.filter((p) => p.explicitEffortClick).length, 0, "must wait full continuous hold after missing selector recovers");
  vmNow = tThink + 350;
  runDueTimers(vmNow);
  assert.ok(postedToBackend.some((p) => p.explicitEffortClick === true && p.explicitEffortTarget === "low"), "Thinking downshift emits after continuous hold");

  // 6f) Fallback to document trigger when composer has no nested trigger, and Redux modelSelection fallback when DOM trigger is unmounted
  const reduxState = {
    modelSelection: {
      default: { model: 1402 },
      byConversation: { "conv-claude": { model: 1402 } },
    },
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: "Gemini Neon (XHigh)", modelOrAlias: { choice: { case: "model", value: 1535 } } },
          { label: "Claude Opus 5.5 (High)", modelOrAlias: { choice: { case: "model", value: 1402 } } },
        ],
      },
    },
  };
  let docBtns = [mkBtn("", "Claude Opus 5.5 High")];
  const fallbackCtx = vm.runInNewContext(
    `let pendingEffortIntent = null, lastFastModelKey = "", lastQuotaConvSwitchAt = 0, ctxLastUserModelInteractAt = 0, effortCheckTimer1 = null, effortCheckTimer2 = null;
     const clearPendingEffortIntent = () => { pendingEffortIntent = null; };
     const readActiveQuotaConversationKey = () => "conv-claude";
     const noteQuotaConversationSwitch = () => false;
     const isElementOverlaidOrHidden = (el) => Boolean(el?._hidden);
     const findActiveComposer = () => ({ querySelectorAll: () => [] });
     const readModelEffortReactContext = () => null;
     const syncCodexEffortSlider = () => {};
     const syncContextMeterDock = () => {};
     const scanVisibleQuotaDom = () => {};
     const getAntigravityReduxStore = () => ({ getState: () => reduxState });
     ${domHelpers[0].replace(/\\\\/g, "\\")}
     ({ readActiveModelAndEffortDom })`,
    {
      document: { querySelectorAll: () => docBtns, querySelector: () => null },
      Date: { now: () => 60000 },
      setTimeout: () => 0,
      clearTimeout: () => {},
      reduxState,
    }
  );
  assert.equal(fallbackCtx.readActiveModelAndEffortDom().activeModel, "Claude Opus 5.5 High", "must fall back to document trigger when composer lacks nested trigger");
  docBtns = [];
  assert.equal(fallbackCtx.readActiveModelAndEffortDom().activeModel, "Claude Opus 5.5 (High)", "must fall back to Redux modelSelection when DOM trigger is unmounted");

  // 7) Actively changing effort on the SAME model (even underscore -> hyphen base) in the SAME conversation MUST trigger effort reaction on backend
  await postSnap({ activeModel: "gemini_neon_low", conversationId: "conv-4" });
  await postSnap({ activeModel: "gemini-neon-extra-high", conversationId: "conv-4", explicitEffortClick: true, explicitEffortTarget: "xhigh" });
  await Promise.race([readerDone, new Promise((r) => setTimeout(r, 1200))]);
  const realEffortEvents = received.filter(
    (e) =>
      (e.event === "pet-cmd" && e.data?.cmd === "effortCameo") ||
      (e.event === "easter-egg" && /^effort_/.test(String(e.data?.eggId || "")))
  );
  assert.ok(realEffortEvents.length >= 1, "active same-model same-conversation effort change must trigger effort reaction");
  assert.doesNotMatch(run.errors(), /Cannot read properties of undefined \(reading 'effort'\)/);
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("Issue #23: maximized side panel hides overlaid/restoring panes and unifies injected, CDP, resize-callback, and browser-hole visibility (P2-06/P2-07/P2-R3-01..03/P2-R4-01)", async () => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(
    lcSrc,
    /html body \[data-split-root="true"\] > \[data-split-overlaid="true"\],\s*html body \[data-split-root="true"\]\[data-split-transition="restoring"\] > \[data-split-fill-edge\] \{\s*visibility: hidden !important;\s*opacity: 0 !important;\s*pointer-events: none !important;\s*\}/
  );

  // Behavioral check: injected findActiveComposer(), reportComposerRect(), CDP readComposerRectViaCdp(), and getActiveBrowserHoleRects() agree
  const selMatch = lcSrc.match(/const SPLIT_HIDDEN_CLOSEST_SELECTOR =[\s\S]*?const SPLIT_RESTORING_PANE_SELECTOR =[\s\S]*?;/);
  const cdpExprMatch = lcSrc.match(/async function readComposerRectViaCdp\(\) \{[\s\S]*?const expr = `([\s\S]*?)`;/);
  const visHoleMatch = lcSrc.match(/function isSplitPaneHidden\(el\) \{[\s\S]*?function getActiveBrowserHoleRects\(\) \{[\s\S]*?\n  \}/);
  const findCompMatch = lcSrc.match(/function findActiveComposer\(\) \{[\s\S]*?\n  \}/);
  const reportCompFull = lcSrc.match(/function reportComposerRect\(force = false, composer = undefined\) \{[\s\S]*?\n  \}/);
  assert.ok(selMatch && cdpExprMatch && visHoleMatch && findCompMatch && reportCompFull, "split visibility, browser-hole & composer helpers must exist");

  const mkNode = (rect, matchesSet, style = {}, parentElement = null) => ({
    tagName: "DIV",
    isConnected: true,
    parentElement,
    _style: style,
    querySelector: () => null,
    getBoundingClientRect: () => rect,
    closest: (sel) => {
      for (const key of matchesSet) {
        if (sel.includes(key)) return { matched: key };
      }
      return null;
    },
  });
  const overlaidMain = mkNode({ left: 50, top: 620, width: 500, height: 80, right: 550, bottom: 700 }, ['data-split-overlaid="true"']);
  const restoringPane = mkNode({ left: 80, top: 620, width: 500, height: 80, right: 580, bottom: 700 }, ['data-split-transition="restoring"']);
  const zeroOpacityParent = mkNode({ left: 0, top: 0, width: 800, height: 800 }, [], { display: "block", visibility: "visible", opacity: "0" });
  const hiddenByAncestorComp = mkNode({ left: 90, top: 620, width: 420, height: 80, right: 510, bottom: 700 }, [], { display: "block", visibility: "visible", opacity: "1" }, zeroOpacityParent);
  const exact120Composer = mkNode({ left: 200, top: 620, width: 120, height: 80, right: 320, bottom: 700 }, []);
  const visibleFloating = mkNode({ left: 610, top: 640, width: 420, height: 76, right: 1030, bottom: 716 }, ['data-side-panel-maximized="true"']);
  const cssHiddenHole = mkNode({ left: 10, top: 10, width: 400, height: 400 }, [], { visibility: "hidden" });
  const ancestorHiddenHole = mkNode({ left: 20, top: 20, width: 400, height: 400 }, [], { visibility: "visible", opacity: "1" }, zeroOpacityParent);
  const visibleHole = mkNode({ left: 420, top: 10, width: 400, height: 400 }, [], { visibility: "visible", opacity: "1" });
  const mockGetComputedStyle = (el) => el?._style || { display: "block", visibility: "visible", opacity: "1" };
  const mockDoc = {
    hidden: false,
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel === ".surface-composer") return [overlaidMain, restoringPane, hiddenByAncestorComp, exact120Composer, visibleFloating];
      if (sel.includes("data-browser-hole")) return [cssHiddenHole, ancestorHiddenHole, visibleHole];
      return [];
    },
  };

  const splitVals = vm.runInNewContext(selMatch[0] + "\n({ SPLIT_HIDDEN_CLOSEST_SELECTOR, SPLIT_RESTORING_PANE_SELECTOR })");
  const injectedCode = `${visHoleMatch[0]}\n${findCompMatch[0]}\n${reportCompFull[0].replace(/\$\{PORT\}/g, "19999")}`
    .replace(/\$\{JSON\.stringify\(SPLIT_HIDDEN_CLOSEST_SELECTOR\)\}/g, JSON.stringify(splitVals.SPLIT_HIDDEN_CLOSEST_SELECTOR))
    .replace(/\$\{JSON\.stringify\(SPLIT_RESTORING_PANE_SELECTOR\)\}/g, JSON.stringify(splitVals.SPLIT_RESTORING_PANE_SELECTOR));
  const postedRects = [];
  const injCtx = vm.runInNewContext(
    `const WINDOW_ID = "test-window"; const screen = { availLeft: 0, availTop: 0, width: 1200, height: 800 };
     let workbenchSleeping = false, rectComposer = null, composerResize = null, lastComposerRectSig = "", lastComposerRectSentAt = 0;
     const fetch = (url, opts) => { postedRects.push(JSON.parse(opts.body)); return Promise.resolve({ ok: true }); };
     ${injectedCode}
     ({ findActiveComposer, getActiveBrowserHoleRects, reportComposerRect })`,
    {
      document: mockDoc,
      getComputedStyle: mockGetComputedStyle,
      window: { screenX: 0, screenY: 0, innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1 },
      postedRects,
    }
  );
  assert.equal(injCtx.findActiveComposer(), visibleFloating, "injected findActiveComposer must skip zero-opacity ancestor & overlaid composers");
  const holes = injCtx.getActiveBrowserHoleRects();
  assert.equal(holes.length, 1, "CSS-hidden & zero-opacity-ancestor browser holes must be excluded");
  assert.equal(holes[0].left, 420);

  // P2-R3-02: Cached composer shrinking to 120px falls back to second visible 420px composer instead of reporting hidden!
  injCtx.reportComposerRect(true, exact120Composer);
  assert.equal(postedRects.length, 1);
  assert.equal(postedRects[0].visible, true, "shrunk 120px cached composer must fall back to visibleFloating");
  assert.equal(postedRects[0].left, 610);

  // Run actual CDP expression
  const cdpCode = cdpExprMatch[1]
    .replace(/\$\{JSON\.stringify\(SPLIT_HIDDEN_CLOSEST_SELECTOR\)\}/g, JSON.stringify(splitVals.SPLIT_HIDDEN_CLOSEST_SELECTOR))
    .replace(/\$\{JSON\.stringify\(SPLIT_RESTORING_PANE_SELECTOR\)\}/g, JSON.stringify(splitVals.SPLIT_RESTORING_PANE_SELECTOR));
  const cdpChosen = vm.runInNewContext(cdpCode, {
    // CDP probe now reports screen.avail*/size for multi-monitor; provide a stub.
    screen: { availLeft: 0, availTop: 0, width: 1200, height: 800 },
    document: mockDoc,
    getComputedStyle: mockGetComputedStyle,
    window: { screenX: 0, screenY: 0, outerWidth: 1200, outerHeight: 800, innerWidth: 1200, innerHeight: 800, __ghWorkbenchSleeping: false },
  });
  assert.equal(cdpChosen.visible, true);
  assert.equal(cdpChosen.left, 610, "CDP fallback must select the exact same visible composer (610, 640)");
  assert.equal(cdpChosen.top, 640);

  // Exact 120px boundary rejected identically by BOTH injected & CDP; covered workbench returns visible: false in CDP (P2-06)
  const boundaryDoc = { hidden: false, querySelectorAll: () => [exact120Composer, hiddenByAncestorComp] };
  assert.equal(
    vm.runInNewContext(injectedCode + "\nfindActiveComposer()", {
      document: boundaryDoc,
      getComputedStyle: mockGetComputedStyle,
      window: { screenX: 0, screenY: 0, innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1 },
    }),
    null
  );
  assert.equal(
    vm.runInNewContext(cdpCode, {
      document: boundaryDoc,
      getComputedStyle: mockGetComputedStyle,
      window: { screenX: 0, screenY: 0, outerWidth: 1200, outerHeight: 800, innerWidth: 1200, innerHeight: 800, __ghWorkbenchSleeping: false },
    }).visible,
    false,
    "exact 120px & zero-opacity-ancestor composers must be rejected identically by CDP"
  );
  assert.equal(
    vm.runInNewContext(cdpCode, {
      document: mockDoc,
      getComputedStyle: mockGetComputedStyle,
      window: { screenX: 0, screenY: 0, outerWidth: 1200, outerHeight: 800, innerWidth: 1200, innerHeight: 800, __ghWorkbenchSleeping: true },
    }).visible,
    false,
    "covered/sleeping workbench must report visible: false via CDP"
  );

  // P2-R4-01: Execute ACTUAL asynchronous readComposerRectViaCdp() wrapper across same-ms updates, rejected/invalidated targets & mid-await coverage
  const cdpFullFn = lcSrc.match(/async function readComposerRectViaCdp\(\) \{[\s\S]*?\n\}/);
  assert.ok(cdpFullFn, "readComposerRectViaCdp function must exist");
  const runCdpWrapper = async (scenario) => {
    let fixedNow = 777777;
    const broadcasts = [];
    const targetMap = new Map([["ws://t1", { id: 1 }], ["ws://t2", { id: 2 }]]);
    let cdpImpl = null;
    const ctx = vm.runInNewContext(
      `${selMatch[0]}
       let agyCovered = { covered: false, at: 0 };
       let cdpConnected = true;
       let latestComposerRect = { visible: true, left: 10, right: 210, updatedAt: 777777 };
       let composerRectRev = 1;
       const verifiedTargetMap = targetMap;
       const broadcastEvent = (ev, d) => broadcasts.push({ ev, d });
       const updateLatestAgyWindowRect = () => {};
       const cdpSend = (wsUrl) => cdpImpl(wsUrl, ctxApi);
       ${cdpFullFn[0]}
       const ctxApi = {
         setCovered: (c) => { agyCovered = { covered: c, at: fixedNow }; },
         setRect: (r, bumpRev = true) => { if (bumpRev) composerRectRev++; latestComposerRect = r; },
         invalidateTarget: (ws) => targetMap.delete(ws),
         getRect: () => latestComposerRect,
         run: readComposerRectViaCdp,
       };
       ctxApi`,
      {
        targetMap,
        broadcasts,
        Date: { now: () => fixedNow },
        get fixedNow() { return fixedNow; },
        get cdpImpl() { return cdpImpl; },
      }
    );
    cdpImpl = scenario;
    const res = await ctx.run();
    return { res, finalRect: ctx.getRect(), broadcasts };
  };

  // Case A: Newer rect arrives in the SAME millisecond as probe start -> stale CDP visible reply must NOT win
  const cdpSameMs = await runCdpWrapper(async (_ws, api) => {
    api.setRect({ visible: false, left: 10, right: 210, updatedAt: 777777 }, true);
    return [{ result: { result: { value: { visible: true, left: 50, right: 550, winW: 1200, winH: 800 } } } }];
  });
  assert.equal(cdpSameMs.finalRect.visible, false, "same-ms newer hidden rect must not be overwritten by stale CDP visible reply");

  // Case B: Target 1 reports hidden, Target 2 rejects AFTER newer visible rect arrives -> final sawHidden must NOT overwrite newer visible rect
  const cdpRejectAfterVisible = await runCdpWrapper(async (ws, api) => {
    if (ws === "ws://t1") return [{ result: { result: { value: { visible: false } } } }];
    api.setRect({ visible: true, left: 610, right: 1030, updatedAt: 777777 }, true);
    throw new Error("target closed");
  });
  assert.equal(cdpRejectAfterVisible.finalRect.visible, true, "sawHidden from t1 must not clobber newer visible rect after t2 rejects");
  assert.equal(cdpRejectAfterVisible.finalRect.left, 610);

  // Case C: Target 1 reports hidden, Target 2 invalidated AFTER newer visible rect arrives -> final sawHidden must NOT overwrite newer visible rect
  const cdpInvalidAfterVisible = await runCdpWrapper(async (ws, api) => {
    if (ws === "ws://t1") return [{ result: { result: { value: { visible: false } } } }];
    api.setRect({ visible: true, left: 620, right: 1040, updatedAt: 777777 }, true);
    api.invalidateTarget("ws://t2");
    return [{ result: { result: { value: { visible: false } } } }];
  });
  assert.equal(cdpInvalidAfterVisible.finalRect.visible, true, "sawHidden must not clobber newer visible rect after t2 invalidation");
  assert.equal(cdpInvalidAfterVisible.finalRect.left, 620);

  // Case D: Workbench becomes covered mid-await across success, target rejection & target invalidation -> ALL publish hidden (P2-R5-01)
  const cdpCoveredMidAwait = await runCdpWrapper(async (_ws, api) => {
    api.setCovered(true);
    return [{ result: { result: { value: { visible: true, left: 610, right: 1030, winW: 1200, winH: 800 } } } }];
  });
  assert.equal(cdpCoveredMidAwait.finalRect.visible, false, "mid-await coverage on success must publish hidden");

  const cdpCoveredOnReject = await runCdpWrapper(async (_ws, api) => {
    api.setCovered(true);
    throw new Error("socket closed");
  });
  assert.equal(cdpCoveredOnReject.finalRect.visible, false, "mid-await coverage on rejection must still publish hidden");

  const cdpCoveredOnInvalidate = await runCdpWrapper(async (ws, api) => {
    api.setCovered(true);
    api.invalidateTarget(ws);
    return [{ result: { result: { value: { visible: true, left: 610, right: 1030, winW: 1200, winH: 800 } } } }];
  });
  assert.equal(cdpCoveredOnInvalidate.finalRect.visible, false, "mid-await coverage on target invalidation must still publish hidden");

  // P2-R3-03 & P2-R3-05 guards
  assert.match(lcSrc, /const activeCompForQuota = typeof findActiveComposer === "function" \? findActiveComposer\(\) : null;/);
  assert.match(lcSrc, /const btn = composer \? findVisibleModelSelector\(composer\) : null;/);
  assert.match(lcSrc, /if \(!composer\) \{\s*if \(existing\) cleanupComposerPeek\(\);\s*return;\s*\}/);
  assert.match(lcSrc, /"data-split-overlaid",\s*"data-split-transition",\s*"data-side-panel-maximized"/);
});

test("Windows tray-close resilience, double-click debounce, tray-hidden occlusion sleep, stop-script rescue & DPI-adaptive WebView2 watchdog", async t => {
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const stopPs1 = fs.readFileSync(path.join(source, "stop-windows.ps1"), "utf8");

  // 1) Tray-close live-host verification & renderer fallback minimize (no dead × button when pet host quit/embedded)
  assert.match(lcSrc, /function hasLiveWindowsTrayHostSync\(\)/);
  assert.match(lcSrc, /async function hasLiveWindowsTrayHost\(\)/);
  assert.match(lcSrc, /winTrayHostAvailable: hasLiveWindowsTrayHostSync\(\)/);
  assert.match(lcSrc, /if \(action === "hide"\) \{\s*const trayHostAvailable = await hasLiveWindowsTrayHost\(\);\s*if \(!trayHostAvailable\)/);
  assert.match(lcSrc, /function fallbackMinimizeAgyWindow\(\)/);
  assert.match(lcSrc, /if \(!d \|\| d\.ok !== true \|\| d\.trayHostAvailable === false\) \{\s*fallbackMinimizeAgyWindow\(\);/);

  // 2) stop-windows.ps1 & shutdownCompanionAndPet rescue SW_HIDE tray-hidden Antigravity windows (while skipping hot-restarts)
  assert.match(stopPs1, /\[switch\]\$RestoreHiddenAgy/);
  assert.match(stopPs1, /function Restore-TrayHiddenAntigravityWindows/);
  assert.match(stopPs1, /Chrome_WidgetWin_1/);
  assert.match(stopPs1, /\$shouldRestoreHidden = \$RestoreHiddenAgy -or \(-not \$PetOnly -and \$Reason -ne "script-restart"\)/);
  assert.match(lcSrc, /\[\.\.\.stopPetArgs\(PORT\), "-RestoreHiddenAgy"\]/);

  // 3) DPI & 2K/4K resolution-adaptive WebView2 memory watchdog + 3-strike confirmation + active-interaction deferral
  assert.match(winCs, /private int ComputeAdaptiveWv2MaxMb\(bool gpuAccel\)/);
  assert.match(winCs, /maxPixels >= 3840L \* 2160L/);
  assert.match(winCs, /maxPixels >= 2560L \* 1440L/);
  assert.match(winCs, /_wv2MaxPrivateMb = ComputeAdaptiveWv2MaxMb\(_gpuAcceleration\);/);
  assert.match(winCs, /strike=" \+ _memHighStrikes \+ "\/3\)"\)/);
  assert.match(winCs, /bool userInteracting = _nativeDragging \|\| _dragArmed \|\| _isPanelOpen \|\| _wandActive \|\| _wasInsideWin;/);
  assert.match(winCs, /Deferring WebView2 memory self-restart while user is actively interacting/);

  // 4) NotifyIcon double-click debounce prevents Click #2 from accidentally hiding pet right after restoring Antigravity
  assert.match(winCs, /private long _lastTrayRestoreAgyMs = 0;/);
  assert.match(winCs, /else if \(NowMs\(\) - _lastTrayRestoreAgyMs >= 650\)\s*\{\s*TogglePetFromTray\(\);/);

  // 5) Tray-hidden (SW_HIDE) Antigravity triggers PR #26 occlusion sleep + instant 0ms sync on hide, restore & unlock
  assert.match(winCs, /PruneTrayHiddenAgyHwnds\(\);\s*bool hasTrayHidden = _trayHiddenAgyHwnds\.Count > 0;/);
  assert.match(winCs, /return \(sawAgy \|\| hasTrayHidden\) && !seen;/);
  assert.match(winCs, /Minimized Antigravity window to Windows system tray[\s\S]{0,180}_agyCoverCheckedAt = 0;\s*SyncAgyCoverage\(\);/);
  assert.match(winCs, /if \(wasHiddenInTray\)\s*\{\s*_lastTrayRestoreAgyMs = NowMs\(\);[\s\S]{0,360}_agyCoverCheckedAt = 0;\s*SyncAgyCoverage\(\);/);

  // 6) Live native-Windows companion test: /api/agy-hide-to-tray succeeds while mock native pet lives & rejects once pet exits
  if (process.platform === "win32") {
    const port = await unusedPort(t);
    const run = isolatedCompanion(t, port, { PET_HOST_MODE: "native" });
    const base = "http://127.0.0.1:" + port;
    let health;
    for (let i = 0; i < 100 && !health; i++) {
      await delay(40);
      health = await probeCompanion(port);
    }
    assert.equal(health?.pid, run.child.pid, run.errors());
    // Wait until mock native pet spawns (or ping via X-Hakimi-Pet)
    for (let i = 0; i < 50 && !health.winTrayHostAvailable; i++) {
      await delay(50);
      health = await (await fetch(base + "/health")).json();
    }
    assert.equal(health.winTrayHostAvailable, true, "native Windows companion with live pet child must report winTrayHostAvailable=true");

    const hideLive = await (await fetch(base + "/api/agy-hide-to-tray", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Antigravity Live Tray Window", notify: true }),
    })).json();
    assert.equal(hideLive.ok, true);
    assert.equal(hideLive.trayHostAvailable, true);
    assert.equal(hideLive.action, "hide");
    assert.ok(hideLive.seq >= 1);

    const hLive = await (await fetch(base + "/health")).json();
    assert.equal(hLive.agyTrayCmd?.action, "hide");
    assert.equal(hLive.agyTrayCmd?.title, "Antigravity Live Tray Window");
    assert.equal(hLive.agyTrayCmd?.seq, hideLive.seq);

    // Simulate user quitting pet host via /api/pet-toggle quitHost=true -> tray hide must immediately refuse
    await fetch(base + "/api/pet-toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visible: false, quitHost: true }),
    });
    const hideAfterQuit = await (await fetch(base + "/api/agy-hide-to-tray", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Antigravity After Quit", notify: true }),
    })).json();
    assert.equal(hideAfterQuit.ok, false);
    assert.equal(hideAfterQuit.trayHostAvailable, false);
    assert.equal(hideAfterQuit.reason, "no-tray-host");
  }
});

test("Issue #28: pet action start/end crossfade preserves shownRest snapshot, repaints canvas, wakes loop, sync-decodes rest poses, and falls back to Canvas2D lighter on Edge WebView2", () => {
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");

  // 1) Inline scripts in pet-window.html compile cleanly
  const scriptBlocks = [...petHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const [, code] of scriptBlocks) {
    assert.doesNotThrow(() => new vm.Script(code, { filename: "pet-window-issue28.js" }));
  }

  // 2) PLUS_LIGHTER_OP probe falls back from "plus-lighter" (WebKit) to "lighter" (Edge WebView2 / Chromium)
  const probeMatch = petHtml.match(/const PLUS_LIGHTER_OP = \(\(\) => \{[\s\S]*?const HAS_PLUS_LIGHTER = Boolean\(PLUS_LIGHTER_OP\);/);
  assert.ok(probeMatch, "PLUS_LIGHTER_OP probe block must exist");
  const runProbe = (acceptedOps) => {
    let curOp = "source-over";
    const ctxMock = {
      get globalCompositeOperation() { return curOp; },
      set globalCompositeOperation(v) { if (v === "source-over" || acceptedOps.includes(v)) curOp = v; },
    };
    const box = { ctx: ctxMock };
    vm.runInNewContext(probeMatch[0] + "; globalThis.__out = { op: PLUS_LIGHTER_OP, has: HAS_PLUS_LIGHTER };", box);
    return { op: box.__out.op, has: box.__out.has };
  };
  assert.deepEqual(runProbe(["plus-lighter", "lighter"]), { op: "plus-lighter", has: true }, "WebKit must prefer plus-lighter");
  assert.deepEqual(runProbe(["lighter"]), { op: "lighter", has: true }, "Edge WebView2 must fall back to lighter");
  assert.deepEqual(runProbe([]), { op: "", has: false }, "Unsupported canvas must report empty op & false");

  // No hardcoded = "plus-lighter" assignments remain outside the probe array
  const rawPlusAssigns = petHtml.match(/globalCompositeOperation\s*=\s*"plus-lighter"/g) || [];
  assert.equal(rawPlusAssigns.length, 0, "all composite sites must use PLUS_LIGHTER_OP instead of hardcoded plus-lighter");

  // 3) Simulate commitClipState from composite rest: snapshot MUST see shownRest BEFORE resetCompositeMotion, repaint prevFrameCanvas & wake loop
  const commitMatch = petHtml.match(/function commitClipState\(nextMode, clipName, opts = \{\}\) \{[\s\S]*?\n    \}/);
  assert.ok(commitMatch, "commitClipState must exist");
  const events = [];
  let drawnPrev = false;
  const simCtx = {
    shownRest: { id: "rest-img-node" },
    facingLeft: false,
    mode: "rest",
    activeClip: null,
    prevClip: null,
    sideDetachForDrag: false,
    sideDetachEdge: "",
    frameIdx: 5,
    prevFrameIdx: 4,
    lastTick: 0,
    lastAmbientAt: 0,
    canvasHasSpritePaint: false,
    clipXfade: { active: false },
    canvas: { width: 360, height: 240 },
    prevFrameCanvas: { width: 360, height: 240 },
    manifest: { clips: {} },
    performance: { now: () => 1234 },
    ctx: {
      save() {},
      restore() {},
      setTransform() {},
      clearRect() { events.push("clearCanvas"); },
      drawImage(img) { if (img === simCtx.prevFrameCanvas) { drawnPrev = true; events.push("paintPrev"); } },
    },
    snapshotCurrentCanvas(ms) {
      events.push("snapshot:shownRest=" + Boolean(simCtx.shownRest) + ":" + ms);
      simCtx.clipXfade = { active: true, start: 1234, duration: ms };
    },
    resetCompositeMotion() {
      events.push("reset");
      simCtx.shownRest = null;
    },
    impulseJelly() {},
    evictLruSheets() {},
    requestSheetBitmap() {},
    wakeLoopNow() { events.push("wake"); },
  };
  vm.runInNewContext(commitMatch[0] + "; commitClipState('oneshot', 'click_wave', { xfadeMs: 90 });", simCtx);
  assert.equal(events[0], "snapshot:shownRest=true:90", "snapshotCurrentCanvas must run while shownRest is still mounted");
  assert.equal(events[1], "reset", "resetCompositeMotion must run AFTER snapshotCurrentCanvas");
  assert.equal(drawnPrev, true, "prevFrameCanvas must be immediately repainted onto #pet-canvas after unmounting shownRest");
  assert.equal(simCtx.canvasHasSpritePaint, true);
  assert.equal(events.at(-1), "wake", "commitClipState must call wakeLoopNow()");

  // 4) transitionToRest wakes loop, enterSideDockMode snapshots before reset on fallback, and rest/drowsy/sleep imgs use decoding='sync'
  assert.match(petHtml, /function transitionToRest\(xfadeMs = 120\)[\s\S]{0,650}evictLruSheets\(\);\s*wakeLoopNow\(\);/);
  assert.match(petHtml, /function enterSideDockMode\(xfadeMs = 100\)[\s\S]{0,420}if \(willFallbackRest\) \{\s*snapshotCurrentCanvas\(xfadeMs\);\s*\}\s*resetCompositeMotion\(\);/);
  assert.match(petHtml, /restImg\.decoding = "sync";/);
  assert.match(petHtml, /drowsyImg\.decoding = "sync";/);
  assert.match(petHtml, /sleepImg\.decoding = "sync";/);
});

test("Issue #27: Antigravity permission approval & ask_question prompts surface live as distinct permission/question pet states (DOM + transcript + companion API + 5 languages)", async t => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");

  // 1) Extract & execute DOM prompt classifier against realistic Antigravity permission, ask_question, normal turn & generic modal trees
  const promptBlock = lcSrc.match(/const PROMPT_PERMISSION_STRONG_RE =[\s\S]*?function detectActivePromptState\([\s\S]*?\n  \}/);
  assert.ok(promptBlock, "DOM prompt classification block must exist in loop-companion.mjs");
  const unescapedBlock = promptBlock[0].replace(/\\\\/g, "\\");

  const makeEl = ({ tag = "DIV", text = "", attrs = {}, rect = { left: 100, top: 400, right: 500, bottom: 520, width: 400, height: 120 }, children = [], parent = null } = {}) => {
    const el = {
      tagName: tag,
      isConnected: true,
      disabled: Boolean(attrs.disabled),
      parentElement: parent,
      children: [],
      _attrs: { ...attrs },
      get textContent() { return text || this.children.map((c) => c.textContent).join(" "); },
      get innerText() { return this.textContent; },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; },
      hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); },
      getBoundingClientRect() { return rect; },
      contains(other) {
        if (other === this) return true;
        return this.children.some((c) => c.contains(other));
      },
      matches(sel) {
        return sel.split(",").map((s) => s.trim()).some((part) => {
          if (part === "button") return this.tagName === "BUTTON";
          if (part === '[role="button"]') return this._attrs.role === "button";
          if (part === 'input[type="radio"]') return this.tagName === "INPUT" && this._attrs.type === "radio";
          if (part === 'input[type="checkbox"]') return this.tagName === "INPUT" && this._attrs.type === "checkbox";
          if (part === '[role="radio"]') return this._attrs.role === "radio";
          if (part === '[role="checkbox"]') return this._attrs.role === "checkbox";
          if (part === '[role="radiogroup"]') return this._attrs.role === "radiogroup";
          if (part === '[role="option"]') return this._attrs.role === "option";
          if (part === '[aria-checked]') return Object.prototype.hasOwnProperty.call(this._attrs, "aria-checked");
          if (part === '[data-turn-content]') return Object.prototype.hasOwnProperty.call(this._attrs, "data-turn-content");
          if (part === '[role="alertdialog"]') return this._attrs.role === "alertdialog";
          if (part.startsWith('[role="dialog"]')) return this._attrs.role === "dialog" && !this._attrs["data-hover-card-popup"] && !this._attrs["cmdk-dialog"];
          return false;
        });
      },
      closest(sel) {
        let cur = this;
        while (cur && typeof cur.matches === "function") {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const ch of node.children) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
    };
    for (const ch of children) {
      ch.parentElement = el;
      el.children.push(ch);
    }
    return el;
  };

  let mockDialogs = [];
  const domEnv = {
    window: { innerHeight: 900, getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }) },
    document: { body: {}, querySelectorAll: () => mockDialogs },
    isPeekOwnThemeEl: () => false,
    isSplitPaneHidden: () => false,
    isPeekControlDisabled: (el) => Boolean(el.disabled),
    readPeekControlLabel: (el) => String(el.textContent || "").replace(/\s+/g, " ").trim(),
    findActiveComposer: () => null,
  };
  vm.runInNewContext(unescapedBlock + "; globalThis.__detect = detectActivePromptState;", domEnv);

  const composerRect = { left: 100, top: 620, right: 700, bottom: 720, width: 600, height: 100 };
  const makeComposerWithDock = (dockCard) => {
    const composer = makeEl({ rect: composerRect });
    const wrapper = makeEl({ children: dockCard ? [dockCard, composer] : [composer] });
    wrapper.parentElement = domEnv.document.body;
    return composer;
  };

  // 1a) Composer-docked permission approval banner -> "permission" (both awake & sleeping)
  const permCard = makeEl({
    text: "Allow this command to run in terminal?",
    rect: { left: 100, top: 500, right: 700, bottom: 610, width: 600, height: 110 },
    children: [
      makeEl({ tag: "BUTTON", text: "Allow Once", rect: { left: 120, top: 560, right: 220, bottom: 592, width: 100, height: 32 } }),
      makeEl({ tag: "BUTTON", text: "Deny", rect: { left: 230, top: 560, right: 310, bottom: 592, width: 80, height: 32 } }),
    ],
  });
  assert.equal(domEnv.__detect(makeComposerWithDock(permCard), null, true, false), "permission");
  assert.equal(domEnv.__detect(makeComposerWithDock(permCard), null, true, true), "permission", "must still detect permission while window is covered/minimized");

  // 1b) Inline latestTurn Run + Reject command approval -> "permission" (even with keyboard shortcut suffix)
  const inlineRunTurn = makeEl({
    attrs: { "data-turn-content": "latest" },
    children: [
      makeEl({ tag: "BUTTON", text: "Run Alt+⏎", rect: { left: 120, top: 420, right: 210, bottom: 452, width: 90, height: 32 } }),
      makeEl({ tag: "BUTTON", text: "Reject", rect: { left: 220, top: 420, right: 290, bottom: 452, width: 70, height: 32 } }),
    ],
  });
  assert.equal(domEnv.__detect(makeComposerWithDock(null), inlineRunTurn, true, false), "permission");
  assert.equal(domEnv.__detect(makeComposerWithDock(null), inlineRunTurn, false, false), "", "stale inline buttons must not trigger when turn is not running");

  // 1c) Composer-docked ask_question card (radio options + Submit/Skip) -> "question" (even if cancel button vanished)
  const questionCard = makeEl({
    text: "Question 1 of 2: Which branch should we target?",
    rect: { left: 100, top: 470, right: 700, bottom: 612, width: 600, height: 142 },
    children: [
      makeEl({ tag: "INPUT", attrs: { type: "radio" }, rect: { left: 116, top: 510, right: 132, bottom: 526, width: 16, height: 16 } }),
      makeEl({ tag: "BUTTON", text: "Submit", rect: { left: 500, top: 572, right: 580, bottom: 602, width: 80, height: 30 } }),
      makeEl({ tag: "BUTTON", text: "Skip", rect: { left: 590, top: 572, right: 660, bottom: 602, width: 70, height: 30 } }),
    ],
  });
  assert.equal(domEnv.__detect(makeComposerWithDock(questionCard), null, false, false), "question");
  assert.equal(domEnv.__detect(makeComposerWithDock(questionCard), null, true, true), "question");

  // 1d) Normal turn with Copy / Retry buttons & generic Settings dialog -> "" (zero false positives)
  const normalTurn = makeEl({
    attrs: { "data-turn-content": "latest" },
    children: [
      makeEl({ tag: "BUTTON", text: "Copy code", rect: { left: 120, top: 420, right: 210, bottom: 448, width: 90, height: 28 } }),
      makeEl({ tag: "BUTTON", text: "Retry", rect: { left: 220, top: 420, right: 280, bottom: 448, width: 60, height: 28 } }),
    ],
  });
  mockDialogs = [
    makeEl({
      attrs: { role: "dialog" },
      text: "Theme Preferences",
      children: [makeEl({ tag: "BUTTON", text: "Confirm", rect: { left: 200, top: 300, right: 280, bottom: 332, width: 80, height: 32 } })],
    }),
  ];
  assert.equal(domEnv.__detect(makeComposerWithDock(null), normalTurn, true, false), "");

  // 1e) AlertDialog asking browser permission -> "permission"
  mockDialogs = [
    makeEl({
      attrs: { role: "alertdialog" },
      text: "Allow browser access to example.com?",
      children: [
        makeEl({ tag: "BUTTON", text: "Allow Once", rect: { left: 200, top: 300, right: 290, bottom: 332, width: 90, height: 32 } }),
        makeEl({ tag: "BUTTON", text: "Deny", rect: { left: 300, top: 300, right: 370, bottom: 332, width: 70, height: 32 } }),
      ],
    }),
  ];
  assert.equal(domEnv.__detect(makeComposerWithDock(null), normalTurn, false, false), "permission");
  mockDialogs = [];

  // 2) Live companion API accepts permission & question states, prioritizes them above think/tool, and broadcasts via SSE
  const { base } = await readyCompanion(t, await unusedPort(t));
  const postState = async (state, windowId = "win-a") => {
    const r = await fetch(base + "/api/work-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state, source: "dom", windowId }),
    });
    assert.equal(r.status, 200);
    return r.json();
  };
  await postState("think", "win-a");
  assert.equal((await (await fetch(base + "/health")).json()).workState, "think");
  await postState("permission", "win-a");
  assert.equal((await (await fetch(base + "/health")).json()).workState, "permission");
  // Concurrent tool state in another window must not downgrade permission
  await postState("tool", "win-b");
  assert.equal((await (await fetch(base + "/health")).json()).workState, "permission");
  await postState("question", "win-a");
  assert.equal((await (await fetch(base + "/health")).json()).workState, "question");
  await postState("idle", "win-a");
  assert.equal((await (await fetch(base + "/health")).json()).workState, "tool");

  // 3) Pet UI config, distinct dark/daylight bubble tones, nap wake-up, transcript fallback & 5-language localization
  assert.match(petHtml, /permission: \{ clip: "work_wait", mode: "workloop".*tone: "permission", sound: "alert" \}/);
  assert.match(petHtml, /question: \{ clip: "work_wait", mode: "workloop".*tone: "question", sound: "alert" \}/);
  assert.match(petHtml, /#pet-bubble\[data-tone="permission"\]/);
  assert.match(petHtml, /#pet-bubble\[data-tone="question"\]/);
  assert.match(petHtml, /if \(state === "permission" \|\| state === "question"\) \{\s*wakeFromNap\(false\);/);
  assert.match(lcSrc, /setWorkState\("permission", "transcript"\)/);
  assert.match(lcSrc, /setWorkState\(hasAsk \? "question"/);
  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    for (const key of ["work.permission", "work.question", "work.wait"]) {
      const text = i18n.t(lang, key);
      assert.ok(typeof text === "string" && text.length > 0 && text !== key, `Missing ${lang} key ${key}`);
    }
  }
});

test("side-dock canvas aura, orbiting stars, pomodoro ring and egg FX align to Hakimi's bezel body axis", () => {
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.match(petHtml, /function getPetFxMetrics\(W\)/);
  assert.match(petHtml, /const \{ cx: petCx, rxScale: petRxScale \} = getPetFxMetrics\(W\);/);
  assert.match(petHtml, /const \{ cx: moteCx, rxScale: moteRx \} = getPetFxMetrics\(W\);/);
  assert.match(petHtml, /curAura === "aurora_ring"[\s\S]{0,140}const cx = petCx, cy = H \* 0\.918, rx = W \* 0\.195 \* petRxScale/);
  assert.match(petHtml, /curAura === "cyber_pulse"[\s\S]{0,200}const cx = petCx, cy = H \* 0\.56, rx = W \* 0\.225 \* petRxScale/);
  assert.match(petHtml, /curAura === "royal_prism"[\s\S]{0,140}const cx = petCx, cy = H \* 0\.50, rx = W \* 0\.235 \* petRxScale/);
  assert.match(petHtml, /curAura === "supernova_halo"[\s\S]{0,360}const cx = petCx, cy = H \* 0\.56;[\s\S]{0,320}H \* 0\.34 \* petRxScale, H \* 0\.34[\s\S]{0,360}W \* 0\.24 \* petRxScale/);
  assert.match(petHtml, /curAura === "dimension_grid"[\s\S]{0,220}const cx = petCx, cy = H \* 0\.916, rx = W \* 0\.24 \* petRxScale/);
  assert.match(petHtml, /curAura === "antigravity_god"[\s\S]{0,320}const cx = petCx, cy = H \* 0\.916;[\s\S]{0,260}\* petRxScale/);
  assert.match(petHtml, /if \(pomoRemain > 0\)[\s\S]{0,180}const cx = petCx, cy = H \* 0\.926, rx = W \* 0\.215 \* petRxScale/);
  assert.match(petHtml, /const eggShiftX = petCx - W \* 0\.5;[\s\S]{0,120}bgFxCtx\.translate\(eggShiftX, 0\);[\s\S]{0,80}fxCtx\.translate\(eggShiftX, 0\);/);

  const fnMatch = petHtml.match(/function getPetFxMetrics\(W\) \{[\s\S]*?\n    \}/);
  assert.ok(fnMatch, "Could not extract getPetFxMetrics");
  const evalMetrics = (state) => {
    const ctx = vm.createContext({
      mode: state.mode,
      sideDockState: state.sideDockState || { edge: "" },
      sideDockSnapAnim: state.sideDockSnapAnim || { active: false },
      lastRenderOffX: state.lastRenderOffX ?? 0,
      sideDetachEdge: state.sideDetachEdge || "",
      sidePeekFrameIdx: state.sidePeekFrameIdx ?? 48,
      SIDE_PEEK_META: { detachStart: 48 },
    });
    return vm.runInContext(`${fnMatch[0]}\ngetPetFxMetrics(${state.W || 360});`, ctx);
  };

  const rest = evalMetrics({ mode: "rest", W: 360 });
  assert.equal(rest.cx, 180);
  assert.equal(rest.cxFrac, 0.5);
  assert.equal(rest.rxScale, 1.0);

  const leftDock = evalMetrics({ mode: "sidedock", sideDockState: { edge: "left" }, W: 360 });
  assert.equal(leftDock.cx, 144);
  assert.equal(leftDock.cxFrac, 0.4);
  assert.equal(leftDock.rxScale, 0.76);

  const rightDock = evalMetrics({ mode: "sidedock", sideDockState: { edge: "right" }, W: 360 });
  assert.equal(rightDock.cx, 216);
  assert.equal(rightDock.cxFrac, 0.6);
  assert.equal(rightDock.rxScale, 0.76);

  const leftSnap = evalMetrics({
    mode: "sidedock",
    sideDockState: { edge: "left" },
    sideDockSnapAnim: { active: true },
    lastRenderOffX: 12.5,
    W: 360,
  });
  assert.equal(leftSnap.cx, 156.5);
  assert.equal(leftSnap.rxScale, 0.76);

  const detachMid = evalMetrics({
    mode: "sidedetach",
    sideDetachEdge: "left",
    sidePeekFrameIdx: 52,
    W: 360,
  });
  assert.ok(Math.abs(detachMid.cx - 162) < 1e-6);
  assert.ok(Math.abs(detachMid.cxFrac - 0.45) < 1e-6);
  assert.ok(Math.abs(detachMid.rxScale - 0.88) < 1e-6);

  const detachEnd = evalMetrics({
    mode: "sidedetach",
    sideDetachEdge: "right",
    sidePeekFrameIdx: 56,
    W: 360,
  });
  assert.ok(Math.abs(detachEnd.cx - 180) < 1e-6);
  assert.ok(Math.abs(detachEnd.cxFrac - 0.5) < 1e-6);
  assert.ok(Math.abs(detachEnd.rxScale - 1.0) < 1e-6);
});

test("106-action esrgan10 clip scale/baseline normalization keeps cat size uniform across desktop, composer peek, hit-testing, and pack installs", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const upSrc = fs.readFileSync(path.join(source, "updater.mjs"), "utf8");

  // 1) Manifest carries accurate uniform 600x400 normalization metadata relative to canonical rest.png
  assert.equal(Object.keys(manifest.clips).length, 106);
  assert.ok(manifest.clips.idle.renderScale > 1.10 && manifest.clips.idle.renderScale < 1.16, "idle must compensate ~1.13x shrinkage");
  assert.ok(manifest.clips.play_gift.renderScale > 1.33 && manifest.clips.play_gift.renderScale < 1.41, "play_gift must compensate ~1.37x shrinkage");
  assert.ok(manifest.clips.play_gift.renderOffsetY < -0.20, "play_gift must align feet back to rest baseline");
  assert.ok(manifest.clips.work_wait.renderOffsetY < -0.10, "work_wait must lift feet back to rest baseline");
  assert.ok(Math.abs(manifest.clips.eat_hotpot.renderOffsetX) > 0.08, "eat_hotpot must recenter Hakimi horizontally");
  assert.ok(manifest.clips.work_tool.renderScale > 1.05 && manifest.clips.work_tool.renderScale < 1.25, "esrgan10 work_tool must align character height to rest.png");
  assert.ok(manifest.clips.act_hum.renderScale > 1.05 && manifest.clips.act_hum.renderScale < 1.25, "esrgan10 act_hum must align character height to rest.png");
  assert.ok(manifest.clips.act_spin.renderScale > 0.95 && manifest.clips.act_spin.renderScale < 1.05, "studio-rebuilt act_spin_0.webp must stay aligned at ~1.0x");

  // 2) Extract & run getClipRenderBox in VM to verify exact normalized draw geometry
  const fnMatch = petHtml.match(/function getClipRenderBox\(clipName, W, H\) \{[\s\S]*?\n    \}/);
  assert.ok(fnMatch, "getClipRenderBox must exist in pet-window.html");
  const boxCtx = vm.createContext({ manifest });
  const getBox = vm.runInContext(`${fnMatch[0]}\ngetClipRenderBox;`, boxCtx);

  const toolBox = getBox("work_tool", 360, 240);
  assert.ok(Math.abs(toolBox.s - manifest.clips.work_tool.renderScale) < 1e-6);

  const giftBox = getBox("play_gift", 360, 240);
  assert.ok(Math.abs(giftBox.s - manifest.clips.play_gift.renderScale) < 1e-6);
  assert.ok(giftBox.dw > 480 && giftBox.dh > 320);
  // Check that play_gift f0Bot (0.955 in esrgan10 600x400) maps right onto rest.png baseline (~0.9521 * 240 = 228.5)
  const giftFootY = giftBox.dy + 0.955 * giftBox.dh;
  assert.ok(Math.abs(giftFootY - 0.9521 * 240) < 2.0, `play_gift foot baseline must match rest.png (got ${giftFootY})`);

  const hotpotBox = getBox("eat_hotpot", 360, 240);
  const hotpotCx = hotpotBox.dx + 0.3975 * hotpotBox.dw;
  assert.ok(Math.abs(hotpotCx - 0.5028 * 360) < 4.5, `eat_hotpot center must match rest.png (got ${hotpotCx})`);

  // 3) Desktop pet uses padded overflow canvas + getClipRenderBox across clip render, drag->rest crossfade & alpha hit-testing
  assert.match(petHtml, /context\.setTransform\(dpr, 0, 0, dpr, petPadX \* dpr, petPadTop \* dpr\);/);
  assert.match(petHtml, /const dBox = getClipRenderBox\("drag", W, H\);/);
  assert.match(petHtml, /const box = getClipRenderBox\(activeClip, W, H\);/);
  assert.match(petHtml, /const invNx = \(nx - 0\.5 - box\.ox\) \/ box\.s \+ 0\.5;/);

  // 4) Composer perch (loop-companion.mjs) normalizes crops through renderScale/OffsetX/OffsetY and updater preserves them
  assert.match(lcSrc, /const rawScale = Number\(meta\?\.renderScale\);[\s\S]{0,1100}const dstX = \(\(cSu0 - su0\)/);
  assert.match(upSrc, /for \(const rk of \["renderScale", "renderOffsetX", "renderOffsetY"\]\)/);
});

test("pet sprite rendering self-heals against vanished cat (Win WebView2 rest canvas, missing sheet fallback, closed bitmap, decode timeout, contextlost & NaN physics)", async () => {
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");

  // 1) Windows WebView2 renders rest directly on #pet-canvas (avoids DirectComposition promoted-<img> vanish after SessionLock)
  assert.match(petHtml, /const still = !sleeping && mode === "rest" && !IS_WIN_WEBVIEW/);

  // 2) isLiveDrawable rejects detached/closed 0-dim ImageBitmaps and unloaded HTMLImageElements
  const liveMatch = petHtml.match(/function isLiveDrawable\(src\) \{[\s\S]*?\n    \}/);
  assert.ok(liveMatch, "isLiveDrawable must exist");
  const isLiveDrawable = vm.runInNewContext(`${liveMatch[0]}\nisLiveDrawable;`, {});
  assert.equal(isLiveDrawable(null), false);
  assert.equal(isLiveDrawable({ width: 0, height: 0 }), false, "closed/detached ImageBitmap must be rejected");
  assert.equal(isLiveDrawable({ width: 720, height: 480 }), true);

  // 3) Structural invariants for zero-vanish recovery:
  //    - decodeBlobOffThread 6s worker timeout
  //    - requestSheetBitmap caches blob only AFTER valid decode + evicts corrupt cached blob
  //    - !curBmp falls back to drawRest(now) instead of returning with blank canvas
  //    - loop() wraps sprite drawing in try/catch with fallback to restImg
  //    - contextlost / contextrestored & resumeFromHostOrVisibility refresh bitmaps & transforms
  //    - restImg/drowsyImg/sleepImg retry on load error
  assert.match(petHtml, /const timer = setTimeout\(\(\) => \{[\s\S]{0,280}decodeWorker\?\.terminate\(\);[\s\S]{0,260}\}, 6000\);/);
  assert.match(petHtml, /\/\/ Cache blob ONLY after confirming it decodes cleanly into a valid non-empty ImageBitmap/);
  assert.match(petHtml, /\/\/ Never leave #pet-canvas completely invisible while waiting for a purged\/reloading sheet\s*if \(!canvasHasSpritePaint && !shownRest\) \{\s*drawRest\(now\);/);
  assert.match(petHtml, /\/\/ Isolate any transient Canvas2D \/ detached-ImageBitmap exception so orbiting FX never outlive a vanished sprite!/);
  assert.match(petHtml, /cEl\.addEventListener\("contextlost"/);
  assert.match(petHtml, /cEl\.addEventListener\("contextrestored"/);
  assert.match(petHtml, /function resumeFromHostOrVisibility\(\) \{[\s\S]{0,460}refreshRestBitmaps\(\);/);
  assert.match(petHtml, /entry\.img\.addEventListener\("error"/);

  // 4) Behavioral VM test: NaN physics poisoning self-recovers cleanly in drawTransformed without leaving NaN transforms
  const ctx = { save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, drawImage() {}, setTransform() {}, clearRect() {} };
  const canvas = { width: 360, height: 240, style: { removeProperty(k) { delete this[k]; } } };
  const env = {
    ctx, canvas, viewW: 360, viewH: 240, prefs: { care: {}, petShadow: false },
    mode: "rest", activeClip: null, frameIdx: 0, facingLeft: false,
    dragging: false, nativeDragActive: false, wandMode: false, catHovered: false, strollActive: false,
    floatOffsetCur: 0, activeEggFx: {}, microFloatBlend: 0, clipXfade: {}, hasDrawnFrame: false,
    paintedBitmap: null, paintedClip: null, paintedFrame: -1, paintedLeft: false,
    contactShown: false, contactPaintedW: 0, contactPaintedH: 0, contactPaintedY: 9999,
    compositeY: 0, IS_WIN_WEBVIEW: true, IS_PANEL_VIEW: false,
    shownRest: null, restLayer: { isConnected: true, style: {}, replaceChildren() {} },
    curRestSway: 0, curRestBreathY: 0, curRestBreathScaleY: 1,
    performance: { now: () => 0 }, getActiveCareBuff() {}, getEffectiveAura() { return "none"; },
    drawAccessoryBehind() {}, drawAccessoryFront() {}, curFrameCtx: { ...ctx },
    prevFrameCanvas: canvas, curFrameCanvas: canvas, HAS_PLUS_LIGHTER: true,
  };
  const part = (a, b) => petHtml.slice(petHtml.indexOf(a), petHtml.indexOf(b, petHtml.indexOf(a)));
  const draw = vm.runInNewContext(
    part("let physLastNow", "function impulseJelly") +
    part("function drawContactShadow", "function getClipRenderBox") +
    "\n({ drawTransformed, poison: () => { squashX = NaN; squashY = NaN; tiltDeg = NaN; bodyOffX = NaN; bodyOffY = NaN; pivotNormY = NaN; } })",
    env
  );
  draw.poison();
  let drewSprite = false;
  draw.drawTransformed(1000, () => { drewSprite = true; }, null, null);
  assert.equal(drewSprite, true, "drawTransformed must still paint sprite after NaN spring poison");
  assert.ok(Number.isFinite(env.lastRenderScaleX) && env.lastRenderScaleX === 1);
  assert.ok(Number.isFinite(env.lastRenderScaleY) && env.lastRenderScaleY === 1);
  assert.ok(Number.isFinite(env.lastRenderOffX) && Number.isFinite(env.lastRenderOffY));
});

test("sidebar settings gear button does not self-close via /api/panel-close SSE broadcast", async (t) => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");

  // 1) Structural invariants: sidebar gear & pointerdown send scope:"native" + sourceWindowId;
  //    sidebarEs & peek-hosted pet-window.html ignore native-scoped panel-close so opening never self-cancels,
  //    while native/embedded panels still close and openTab("settings") refreshes update status.
  assert.match(lcSrc, /cfgBtn\.addEventListener\("click",[\s\S]{0,700}scope:\s*"native",\s*sourceWindowId:\s*WINDOW_ID[\s\S]{0,220}openPeekPanel\(true,\s*\{\s*anchor:\s*"sidebar",\s*tab:\s*"settings"\s*\}\);/);
  assert.match(lcSrc, /const hadHost = Boolean\(\(peekPanelHost && peekPanelHost\.isConnected\) \|\| document\.getElementById\(PEEK_PANEL_HOST_ID\)\);/);
  assert.match(lcSrc, /sidebarEs\.addEventListener\("panel-close",\s*\(ev\)\s*=>\s*\{[\s\S]{0,360}if \(d\?\.scope === "native"\) return;[\s\S]{0,120}if \(d\?\.sourceWindowId && d\.sourceWindowId === WINDOW_ID\) return;[\s\S]{0,80}closePeekPanel\(false\);/);
  assert.match(lcSrc, /sidebarEs\.addEventListener\("panel-state",\s*\(ev\)\s*=>\s*\{[\s\S]{0,260}if \(d\.open && peekPanelOpen\) closePeekPanel\(false\);/);
  assert.match(petHtml, /es\.addEventListener\("panel-close",\s*\(ev\)\s*=>\s*\{[\s\S]{0,220}if \(IS_PEEK_PANEL_HOST && \(d\?\.scope === "native" \|\| d\?\.sourceWindowId\)\) return;/);
  assert.match(petHtml, /else if \(cmd === "openTab"[\s\S]{0,360}if \(activeTab === "settings"\) maybeSilentRefreshUpdate\(\);/);

  // 2) Live HTTP + SSE test against isolated companion server:
  //    Verify /api/panel-close forwards scope:"native" + sourceWindowId, and empty-body POST defaults to scope:"all".
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const abortCtrl = new AbortController();
  const sseRes = await fetch(base + "/api/events?client=workbench", { signal: abortCtrl.signal });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  let sseBuf = "";
  t.after(async () => {
    try { abortCtrl.abort(); } catch {}
    await reader.cancel().catch(() => {});
  });

  const waitEvent = async (eventName, predicate = () => true, timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      let sep;
      while ((sep = sseBuf.indexOf("\n\n")) !== -1) {
        const frame = sseBuf.slice(0, sep);
        sseBuf = sseBuf.slice(sep + 2);
        let evType = "";
        let dataLine = "";
        for (const ln of frame.split(/\r?\n/)) {
          if (ln.startsWith("event:")) evType = ln.slice(6).trim();
          else if (ln.startsWith("data:")) dataLine += ln.slice(5).trim();
        }
        if (evType === eventName && dataLine) {
          const parsed = JSON.parse(dataLine);
          if (predicate(parsed)) return parsed;
        }
      }
      const remaining = Math.max(20, deadline - Date.now());
      const chunk = await Promise.race([
        reader.read(),
        new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), remaining)),
      ]);
      if (chunk.timeout || chunk.done) break;
      sseBuf += decoder.decode(chunk.value, { stream: true });
    }
    throw new Error(`Timed out waiting for SSE event "${eventName}"`);
  };

  // Native-scoped close from sidebar gear must preserve scope="native" and sourceWindowId
  const nativeCloseRes = await fetch(base + "/api/panel-close", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scope: "native", sourceWindowId: "win-test-sidebar" }),
  });
  assert.equal(nativeCloseRes.status, 200);
  const nativeEv = await waitEvent("panel-close", (d) => d.sourceWindowId === "win-test-sidebar");
  assert.equal(nativeEv.scope, "native");
  assert.equal(nativeEv.sourceWindowId, "win-test-sidebar");

  // Legacy empty-body POST must stay backwards-compatible and default to scope="all"
  const legacyCloseRes = await fetch(base + "/api/panel-close", { method: "POST" });
  assert.equal(legacyCloseRes.status, 200);
  const legacyEv = await waitEvent("panel-close", (d) => d.scope === "all");
  assert.equal(legacyEv.scope, "all");
  assert.equal(legacyEv.sourceWindowId, "");

  // Close SSE cleanly before companion shutdown in readyCompanion's after hook
  await reader.cancel().catch(() => {});
  abortCtrl.abort();
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("left-edge / top-left side-docked pet stays alive across bitmap loss, wakeLoopNow, context restore, hide-others & unfocused window reports", async (t) => {
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const macJs = fs.readFileSync(path.join(source, "floating-pet.js"), "utf8");
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");

  // 1) VM behavioral test: wakeLoopNow() must restart requestAnimationFrame even when loopWakeTimer === 0 && rafId === 0
  const wakeMatch = petHtml.match(/function wakeLoopNow\(\) \{[\s\S]*?\n    \}/);
  assert.ok(wakeMatch, "Could not extract wakeLoopNow from pet-window.html");
  let rafCalls = 0;
  let clearedTimer = null;
  const wakeEnv = vm.createContext({
    loopWakeTimer: 0,
    rafId: 0,
    isRenderPaused: () => false,
    loop: () => {},
    clearTimeout: (id) => { clearedTimer = id; },
    requestAnimationFrame: (fn) => { rafCalls++; return rafCalls; },
  });
  vm.runInContext(`${wakeMatch[0]}\nwakeLoopNow();`, wakeEnv);
  assert.equal(rafCalls, 1, "wakeLoopNow must start rAF when both loopWakeTimer and rafId are 0");
  assert.equal(wakeEnv.rafId, 1);
  // Calling again while rafId is already running must not double-schedule rAF
  vm.runInContext("wakeLoopNow();", wakeEnv);
  assert.equal(rafCalls, 1, "wakeLoopNow must not duplicate an already-scheduled rAF");
  // When a throttled timer is pending, wakeLoopNow cancels it and starts rAF immediately
  wakeEnv.loopWakeTimer = 99;
  wakeEnv.rafId = 0;
  vm.runInContext("wakeLoopNow();", wakeEnv);
  assert.equal(clearedTimer, 99);
  assert.equal(rafCalls, 2);

  // 2) VM behavioral test: getLiveSidePeekBitmap clears detached/closed 0x0 ImageBitmaps
  const liveMatch = petHtml.match(/function isLiveDrawable\(src\) \{[\s\S]*?\n    \}/);
  const peekLiveMatch = petHtml.match(/function getLiveSidePeekBitmap\(\) \{[\s\S]*?\n    \}/);
  assert.ok(liveMatch && peekLiveMatch, "Could not extract isLiveDrawable / getLiveSidePeekBitmap");
  const bmpEnv = vm.createContext({ sidePeekBitmap: { width: 0, height: 0 } });
  const closedRes = vm.runInContext(`${liveMatch[0]}\n${peekLiveMatch[0]}\ngetLiveSidePeekBitmap();`, bmpEnv);
  assert.equal(closedRes, null, "Closed 0x0 sidePeekBitmap must be treated as dead");
  assert.equal(bmpEnv.sidePeekBitmap, null, "Dead sidePeekBitmap reference must be cleared to null");
  const validBmp = { width: 4800, height: 3200 };
  bmpEnv.sidePeekBitmap = validBmp;
  const validRes = vm.runInContext("getLiveSidePeekBitmap();", bmpEnv);
  assert.equal(validRes, validBmp, "Valid 4800x3200 sidePeekBitmap must be preserved");

  // 3) VM behavioral test: drawTransformed never emits floatOffset while side-docked
  const postedNative = [];
  const ctxStub = {
    clearRect() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    drawImage() {}, beginPath() {}, ellipse() {}, fill() {},
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  const canvasStub = { width: 360, height: 240, style: {} };
  const dtEnv = {
    ctx: ctxStub, canvas: canvasStub, viewW: 360, viewH: 240,
    prefs: { care: {}, petShadow: false },
    mode: "sidedock", activeClip: null, frameIdx: 0, facingLeft: false,
    dragging: false, nativeDragActive: false, wandMode: false, catHovered: false, strollActive: false,
    sideDockState: { edge: "left", peeking: false },
    sideDockSnapAnim: { active: false },
    sidePeekBitmap: { width: 4800, height: 3200 },
    napUntil: 0,
    floatOffsetCur: 0, activeEggFx: {}, microFloatBlend: 0, clipXfade: {}, hasDrawnFrame: false,
    paintedBitmap: null, paintedClip: null, paintedFrame: -1, paintedLeft: false,
    contactShown: false, contactPaintedW: 0, contactPaintedH: 0, contactPaintedY: 9999,
    compositeY: 0, IS_WIN_WEBVIEW: false, IS_PANEL_VIEW: false,
    shownRest: null, restLayer: { isConnected: true, style: {}, replaceChildren() {} },
    curRestSway: 0, curRestBreathY: 0, curRestBreathScaleY: 1,
    performance: { now: () => 1000 },
    getActiveCareBuff: () => ({ kind: "float", remainMs: 8000 }),
    getEffectiveAura: () => "none",
    drawAccessoryBehind() {}, drawAccessoryFront() {},
    curFrameCtx: { ...ctxStub }, prevFrameCanvas: canvasStub, curFrameCanvas: canvasStub, HAS_PLUS_LIGHTER: true,
    postNative: (msg) => postedNative.push(msg),
  };
  const part = (a, b) => petHtml.slice(petHtml.indexOf(a), petHtml.indexOf(b, petHtml.indexOf(a)));
  const drawMod = vm.runInNewContext(
    part("let physLastNow", "function impulseJelly") +
    part("function drawContactShadow", "function getClipRenderBox") +
    "\n({ drawTransformed })",
    dtEnv
  );
  drawMod.drawTransformed(1000, () => {}, null, null);
  assert.equal(
    postedNative.filter((m) => m.type === "floatOffset").length,
    0,
    "drawTransformed must not emit floatOffset while side-docked"
  );

  // 4) Structural & Win/Mac parity assertions for left-edge / top-left side-dock survival
  assert.match(petHtml, /contextrestored[\s\S]{0,600}releaseSidePeekBitmap\(false\)[\s\S]{0,200}requestSidePeekBitmap\(\)/);
  assert.match(petHtml, /releaseSidePeekBitmap\(!sideDockState\.edge\)/);
  assert.match(petHtml, /if \(!IS_PANEL_VIEW && sideDockState\.edge && !opts\.exactOnly && !wandMode\)/);
  assert.match(petHtml, /sidePeekBitmap = bmp;[\s\S]{0,360}wakeLoopNow\(\);/);

  assert.match(macJs, /w\.setCanHide\(false\)/);
  assert.match(macJs, /w\.setHidesOnDeactivate\(false\)/);
  assert.match(macJs, /winHiddenExternally = !Boolean\(win\.isVisible\)/);
  assert.match(macJs, /winHiddenExternallyBound = !Boolean\(win\.isVisible\)/);
  assert.match(macJs, /if \(!dragMagnetEdge && nowMs - lastEdgeNotifyAt > 2200\)/);
  assert.match(macJs, /if \(isOrbMode \|\| nativeDragging \|\| sideDockEdge\) return;/);
  assert.match(macJs, /if \(!findAntigravityApp\(\)\) cachedAgyTopRect = null;/);
  assert.match(macJs, /var dxAnchor = curCenterX < lastAgyRect\.x \+ lastAgyRect\.w \* 0\.5 \? dLeft : dRight;/);
  assert.match(macJs, /var dyAnchor = curCenterY > lastAgyRect\.y \+ lastAgyRect\.h \* 0\.5 \? dTop : dBottom;/);

  assert.match(winCs, /bool winHiddenExternally = _petWin\.IsHandleCreated && !Native\.IsWindowVisible\(_petWin\.Handle\);/);
  assert.match(winCs, /bool winHiddenExternallyBound = _petWin\.IsHandleCreated && !Native\.IsWindowVisible\(_petWin\.Handle\);/);
  assert.match(winCs, /if \(string\.IsNullOrEmpty\(_dragMagnetEdge\) && nowMs - _lastEdgeNotifyAt > 2200\)/);
  assert.match(winCs, /if \(_isOrbMode \|\| _nativeDragging \|\| !string\.IsNullOrEmpty\(_sideDockEdge\)\) return;/);
  assert.match(winCs, /int dxAnchor = curCenterX < _lastAgyRect\.Left \+ _lastAgyRect\.Width \/ 2 \? dLeft : dRight;/);
  assert.match(winCs, /int dyAnchor = curCenterY < _lastAgyRect\.Top \+ _lastAgyRect\.Height \/ 2 \? dTop : dBottom;/);

  // 5) VM behavioral test of updateLatestAgyWindowRect: unfocused hidden secondary window must NOT clobber focused visible window
  const rectFnMatch = lcSrc.match(/function updateLatestAgyWindowRect\(raw, source = "cdp"\) \{[\s\S]*?\n\}/);
  assert.ok(rectFnMatch, "Could not extract updateLatestAgyWindowRect");
  let mockNow = 1_000_000;
  const rectBroadcasts = [];
  const rectEnv = vm.createContext({
    latestAgyWindowRect: null,
    Date: { now: () => mockNow },
    broadcastEvent: (ev, data) => rectBroadcasts.push({ ev, data }),
    // New global used by updateLatestAgyWindowRect (per-window metrics); stubbed since this test only checks rect arbitration.
    recordWindowMetrics: () => null,
    // Pet-owner arbitration (multi-monitor) is covered elsewhere; no-op here.
    setPetOwnerWindowId: () => {},
    currentPrefs: {},
    petOwnerWindowId: "",
  });
  vm.runInContext(rectFnMatch[0], rectEnv);
  const rMain = vm.runInContext(
    `updateLatestAgyWindowRect({ windowId: "win-main", focused: true, visible: true, x: 0, y: 0, w: 1600, h: 1000 }, "dom")`,
    rectEnv
  );
  assert.equal(rMain.windowId, "win-main");
  assert.equal(rMain.visible, true);

  // 15s later (> old 2s window, < 18s protection, and unfocused visible:false is ALWAYS ignored against a focused visible primary)
  mockNow += 15000;
  const rUnfocusedHidden = vm.runInContext(
    `updateLatestAgyWindowRect({ windowId: "win-aux", focused: false, visible: false, x: 100, y: 100, w: 900, h: 700 }, "dom")`,
    rectEnv
  );
  assert.equal(rUnfocusedHidden.windowId, "win-main");
  assert.equal(rUnfocusedHidden.visible, true);
  assert.equal(rectEnv.latestAgyWindowRect.windowId, "win-main");
  assert.equal(rectEnv.latestAgyWindowRect.visible, true);

  // Even 30s later, an unfocused secondary window reporting visible:false must NOT hide the active primary window
  mockNow += 20000;
  vm.runInContext(
    `updateLatestAgyWindowRect({ windowId: "win-aux", focused: false, visible: false, x: 100, y: 100, w: 900, h: 700 }, "dom")`,
    rectEnv
  );
  assert.equal(rectEnv.latestAgyWindowRect.windowId, "win-main");
  assert.equal(rectEnv.latestAgyWindowRect.visible, true);
  assert.equal(rectBroadcasts.length, 1, "Rejected unfocused secondary reports must not broadcast");

  // Focused secondary window taking focus DOES take over normally
  const rTakeover = vm.runInContext(
    `updateLatestAgyWindowRect({ windowId: "win-aux", focused: true, visible: true, x: 100, y: 100, w: 900, h: 700 }, "dom")`,
    rectEnv
  );
  assert.equal(rTakeover.windowId, "win-aux");
  assert.equal(rectBroadcasts.length, 2);
});

// Shared VM harness builder for detectTaskState() and pollTranscriptTaskState() behavioral tests
function buildDomTaskWatcherHarness(lcSrc) {
  const startA = lcSrc.indexOf("  const TASK_IDLE_CONFIRM_MS =");
  const endA = lcSrc.indexOf("  // --- Passive Antigravity Active Model", startA);
  const startB = lcSrc.indexOf("  function findVisibleTaskSignal(", endA);
  const endB = lcSrc.indexOf("  // --- Cross-Platform Embedded Floating Pet", startB);
  assert.ok(startA > 0 && endA > startA && startB > endA && endB > startB, "Could not slice DOM task watcher");
  const slice = lcSrc.slice(startA, endA) + "\n" + lcSrc.slice(startB, endB);
  // Build injection source via unescaping template literal sequences that appear in this slice
  const code = slice
    .replace(/\$\{PORT\}/g, "19829")
    .replace(/\\\\b/g, "\\b")
    .replace(/\\\\s/g, "\\s");

  let nowMs = 10_000;
  let activeConvId = "conv-alpha-1234";
  let pathname = "/workbench.html";
  const pushed = [];
  const docState = {
    cancelBtn: null,
    subagentBtn: null,
    latestTurn: null,
    activeSidebarRow: null,
    promptState: "",
  };
  const winListeners = new Map();
  const docListeners = new Map();

  const mkEl = ({ matches = [], queryMap = {}, attrs = {}, textContent = "" } = {}) => ({
    isConnected: true,
    textContent,
    classList: { contains: (c) => matches.includes("." + c) },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    closest: (sel) => {
      for (const tok of matches) {
        if (sel.includes(tok)) return {};
      }
      return null;
    },
    querySelector: (sel) => {
      for (const [k, v] of Object.entries(queryMap)) {
        if (sel.includes(k)) return Array.isArray(v) ? v[0] || null : v;
      }
      return null;
    },
    querySelectorAll: (sel) => {
      const out = [];
      for (const [k, v] of Object.entries(queryMap)) {
        if (sel.includes(k)) {
          if (Array.isArray(v)) out.push(...v);
          else if (v) out.push(v);
        }
      }
      return out;
    },
  });

  const composerEl = mkEl({
    queryMap: {},
  });
  Object.defineProperty(composerEl, "querySelectorAll", {
    value: (sel) => (sel.includes("input-cancel-button") && docState.cancelBtn ? [docState.cancelBtn] : []),
  });

  const env = vm.createContext({
    Date: { now: () => nowMs },
    setTimeout: () => 0,
    clearTimeout: () => {},
    NodeFilter: { SHOW_TEXT: 4 },
    location: { get pathname() { return pathname; } },
    window: {
      addEventListener: (t, fn) => winListeners.set(t, fn),
      removeEventListener: (t) => winListeners.delete(t),
      getSelection: () => "",
      __ghSplashActive: false,
    },
    document: {
      addEventListener: (t, fn) => docListeners.set(t, fn),
      removeEventListener: (t) => docListeners.delete(t),
      getElementById: () => ({ id: "ok" }),
      createTreeWalker: () => ({ lastChild: () => null, previousNode: () => null }),
      querySelector: (sel) => {
        if (sel.includes('data-turn-content="latest"')) return docState.latestTurn;
        if (sel.includes("conversation-row-sidebar")) return docState.activeSidebarRow;
        return null;
      },
      querySelectorAll: (sel) => {
        if (sel.includes("input-cancel-button")) return docState.cancelBtn ? [docState.cancelBtn] : [];
        if (sel.includes("Stop subagent")) return docState.subagentBtn ? [docState.subagentBtn] : [];
        if (sel.includes('data-turn-content="latest"')) return docState.latestTurn ? [docState.latestTurn] : [];
        if (sel.includes("conversation-row-sidebar")) return docState.activeSidebarRow ? [docState.activeSidebarRow] : [];
        return [];
      },
    },
    instanceDisposed: false,
    workbenchSleeping: false,
    petDockMode: "desktop",
    sidebarVisible: false,
    SIDEBAR_CTRL_ID: "gh-sb",
    COMPOSER_PEEK_ID: "gh-peek",
    syncWorkbenchSleepState() {},
    isWorkbenchMinimized: () => false,
    isWorkbenchCovered: () => false,
    holdEndlessAnimations() {},
    ensureComposerObserver() {},
    checkModelSelectorFast: () => null,
    ensureSidebarControl() {},
    findActiveComposer: () => composerEl,
    isEligibleComposer: (c) => Boolean(c),
    getActiveComposerConversationId: () => activeConvId,
    ensureComposerPeek() {},
    syncComposerPeekDodge() {},
    syncCodexEffortSlider() {},
    syncContextMeterDock() {},
    reportComposerRect() {},
    ensureSidebarArtMounted() {},
    scanVisibleQuotaDom() {},
    scheduleSilentWeeklySync() {},
    isPeekOwnThemeEl: () => false,
    isSplitPaneHidden: () => false,
    isPromptNodeVisible: (el) => Boolean(el),
    detectActivePromptState: () => docState.promptState,
    WINDOW_ID: "win-test-dom",
    fetch: async (_url, opts) => {
      const body = JSON.parse(opts.body);
      pushed.push({ state: body.state, source: body.source, windowId: body.windowId, at: nowMs });
      return { ok: true };
    },
  });

  vm.runInContext(code, env);
  return {
    env,
    mkEl,
    docState,
    pushed,
    setNow: (ms) => { nowMs = ms; },
    advance: (ms) => { nowMs += ms; },
    setConv: (id) => { activeConvId = id; },
    setPath: (p) => { pathname = p; },
    poll: () => vm.runInContext("detectTaskState()", env),
    triggerNavSwitch: () => vm.runInContext("noteTaskConversationSwitch()", env),
  };
}

function buildTranscriptPollHarness(lcSrc) {
  const start = lcSrc.indexOf("const TRANSCRIPT_DONE_QUIET_MS =");
  const sliceEnd = lcSrc.indexOf("\nif (CHECK_INJECTION_ONLY)", start);
  assert.ok(start > 0 && sliceEnd > start, "Could not slice pollTranscriptTaskState");
  const code = lcSrc.slice(start, sliceEnd);

  let nowMs = 100_000;
  let nextLatest = null;
  const emitted = [];
  const env = vm.createContext({
    Date: { now: () => nowMs },
    uninstallingPauseTick: false,
    cdpConnected: false,
    verifiedTargetMap: new Map(),
    lastDomWorkAt: 0,
    IS_WIN: false,
    windowsAgyLockHeld: () => true,
    lastConfirmedAgyProcAt: 100_000,
    transcriptPollInFlight: false,
    transcripts: { latest: async () => nextLatest },
    setWorkState: (state, source) => { emitted.push({ state, source, at: nowMs }); },
  });
  vm.runInContext(code, env);
  return {
    emitted,
    setNow: (ms) => { nowMs = ms; },
    advance: (ms) => { nowMs += ms; },
    setLatest: (v) => { nextLatest = v; },
    poll: () => vm.runInContext("pollTranscriptTaskState()", env),
  };
}

test("subtask, subagent & background command completion never prematurely fires task-done chime (DOM + transcript)", async (t) => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");

  // 1) DOM watcher: subtask handoff gap (<2s) must NOT emit "success"
  {
    const h = buildDomTaskWatcherHarness(lcSrc);
    h.setConv("conv-main-1001");
    h.docState.cancelBtn = h.mkEl();
    h.setNow(20_000); h.poll();
    h.advance(500); h.poll();
    h.advance(500); h.poll(); // runningConfirmed = true (>=700ms, 3 polls)

    // Brief 1.9s handoff gap (<2s) resets cleanly when parent resumes (two separate 1.9s gaps never accumulate!)
    h.docState.cancelBtn = null;
    h.advance(500); h.poll();
    h.advance(700); h.poll();
    h.advance(700); h.poll(); // 1400ms since first idle poll (<2000ms)
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 0, "Sub-2s subtask handoff gap must not emit success");

    // Parent resumes -> resets idle confirmation timer completely
    h.docState.cancelBtn = h.mkEl();
    h.advance(500); h.poll();
    h.docState.cancelBtn = null;
    h.advance(500); h.poll();
    h.advance(1000); h.poll(); // only 1000ms since new idle start
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 0, "Previous idle timer must reset once parent resumes");

    // Multi-second (>3.5s, crossing 2s threshold!) cancelBtn absence while latestTurn spinner/running indicator stays live
    h.docState.latestTurn = h.mkEl({ queryMap: { ".animate-spin": h.mkEl() } });
    h.advance(1200); h.poll();
    h.advance(1200); h.poll();
    h.advance(1200); h.poll(); // 3600ms without cancelBtn!
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 0, "3.6s gap with active latestTurn spinner must suppress success");
    assert.equal(h.pushed.at(-1).state, "tool");
    h.docState.latestTurn = null;

    // Multi-second (>3s) cancelBtn absence while Stop subagent button is visible -> must keep emitting "tool"
    h.docState.subagentBtn = h.mkEl();
    h.advance(1100); h.poll();
    h.advance(1100); h.poll();
    h.advance(1100); h.poll();
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 0, "Active Stop subagent button must suppress success across >3s");
    assert.equal(h.pushed.at(-1).state, "tool");

    // Multi-second (>3s) cancelBtn absence while selected sidebar row spinner is active -> must keep emitting "tool"
    h.docState.subagentBtn = null;
    h.docState.activeSidebarRow = h.mkEl({ queryMap: { ".animate-spin": h.mkEl() } });
    h.advance(1100); h.poll();
    h.advance(1100); h.poll();
    h.advance(1100); h.poll();
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 0, "Active sidebar spinner must suppress success across >3s");

    // Overall task genuinely finishes (even if completed tool-group-elapsed remains in DOM!)
    h.docState.activeSidebarRow = h.mkEl({ queryMap: {} });
    h.docState.latestTurn = h.mkEl({ queryMap: { "tool-group-elapsed": h.mkEl() } });
    h.advance(500); h.poll(); // idle poll 1 (since = t)
    h.advance(1000); h.poll(); // idle poll 2 (1000ms < 2000ms)
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 0, "Must wait full 2s continuous idle confirmation");
    h.advance(1100); h.poll(); // idle poll 3 (2100ms >= 2000ms) -> fires success!
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 1, "Genuine task completion must fire success once");
    h.advance(1000); h.poll();
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 1, "Completion must not fire twice");
  }

  // 2) Real filesystem createTranscriptReader: discovers subagent created AFTER initial scan & detects RUNNING + invoke_subagent
  {
    const root = temporary(t);
    const parentFile = path.join(root, "parent-conv", ".system_generated", "logs", "transcript.jsonl");
    const subFile = path.join(root, "subagent-conv", ".system_generated", "logs", "transcript.jsonl");
    fs.mkdirSync(path.dirname(parentFile), { recursive: true });
    fs.mkdirSync(path.dirname(subFile), { recursive: true });

    // Initial state: ONLY parentFile exists when reader performs its initial directory scan
    fs.writeFileSync(parentFile, [
      JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", content: "build app" }),
    ].join("\n") + "\n");
    const reader = createTranscriptReader(root);
    const got0 = await reader.latest();
    assert.equal(got0.file, parentFile);
    assert.equal(got0.hasActiveSubagent, false);

    // AFTER initial scan (within the fast-path cache window!):
    // Create a brand-new subagent transcript (>2KB line 0) AND append an interim parent DONE without invoke_subagent in tail.
    fs.writeFileSync(subFile, [
      JSON.stringify({ step_index: 0, source: "SYSTEM", type: "SYSTEM_MESSAGE", status: "DONE", content: "Task prompt ".repeat(220) }),
      JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [], content: "Subagent finished." }),
    ].join("\n") + "\n");
    fs.appendFileSync(parentFile, [
      JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [], content: "Interim status while child works..." }),
    ].join("\n") + "\n");
    const gotAfterSub = await reader.latest();
    assert.equal(gotAfterSub.file, parentFile, "createTranscriptReader must keep parentFile selected over newer subagent");
    assert.equal(gotAfterSub.hasActiveSubagent, true, "Newly created subagent after initial scan must be discovered immediately on candidate DONE");

    // Parent invokes a subagent explicitly and prints an interim status line -> flags recentAsyncDispatch
    fs.appendFileSync(parentFile, [
      JSON.stringify({ step_index: 2, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "invoke_subagent" }] }),
      JSON.stringify({ step_index: 3, type: "GENERIC", status: "DONE" }),
      JSON.stringify({ step_index: 4, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [], content: "Waiting for subagent..." }),
    ].join("\n") + "\n");
    const got1 = await reader.latest();
    assert.equal(got1.file, parentFile);
    assert.equal(got1.recentAsyncDispatch, true, "Interim reply right after invoke_subagent must flag recentAsyncDispatch");
    assert.equal(got1.hasActiveSubagent, true, "Recent subagent transcript write must flag hasActiveSubagent");

    // Background command still RUNNING in parent tail before interim PLANNER_RESPONSE DONE
    fs.appendFileSync(parentFile, [
      JSON.stringify({ step_index: 5, type: "GENERIC", status: "RUNNING" }),
      JSON.stringify({ step_index: 6, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [], content: "Build running in background..." }),
    ].join("\n") + "\n");
    const got2 = await reader.latest();
    assert.equal(got2.hasRunningStep, true, "Tail GENERIC RUNNING behind interim DONE must flag hasRunningStep");
  }

  // 3) Transcript fallback watcher: holds "tool" during subagent/RUNNING & requires quiet window before "success"
  {
    const th = buildTranscriptPollHarness(lcSrc);
    const fParent = "/tmp/brain/parent/transcript.jsonl";
    // Seed
    th.setNow(100_000);
    th.setLatest({ file: fParent, mtimeMs: 99_500, entry: { step_index: 0, type: "USER_INPUT", status: "DONE" } });
    await th.poll();
    // Active turn
    th.advance(500);
    th.setLatest({ file: fParent, mtimeMs: 100_400, entry: { step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [{ name: "invoke_subagent" }] } });
    await th.poll();
    // Interim DONE with recentAsyncDispatch=true -> must stay "tool", NEVER "success"
    th.advance(800);
    th.setLatest({ file: fParent, mtimeMs: 101_200, entry: { step_index: 3, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [] }, recentAsyncDispatch: true, hasActiveSubagent: true });
    await th.poll();
    th.advance(3000);
    await th.poll();
    assert.equal(th.emitted.filter((e) => e.state === "success").length, 0, "Interim DONE with recentAsyncDispatch must not chime");

    // Subagent wakes parent -> parent runs tool -> genuine final PLANNER_RESPONSE DONE
    th.advance(1000);
    th.setLatest({ file: fParent, mtimeMs: 105_200, entry: { step_index: 4, type: "SYSTEM_MESSAGE", status: "DONE" } });
    await th.poll();
    th.advance(800);
    th.setLatest({ file: fParent, mtimeMs: 106_000, entry: { step_index: 5, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [] }, hasRunningStep: false, recentAsyncDispatch: false, hasActiveSubagent: false });
    await th.poll(); // arms pendingTranscriptSuccess
    th.advance(1500);
    await th.poll(); // < 2400ms quiet window -> still waiting
    assert.equal(th.emitted.filter((e) => e.state === "success").length, 0, "Must wait 2.4s quiet window before success");
    th.advance(1100);
    await th.poll(); // >= 2400ms -> emits success ONCE!
    assert.equal(th.emitted.filter((e) => e.state === "success").length, 1, "Genuine parent completion must emit success once");
    th.advance(1000);
    await th.poll();
    assert.equal(th.emitted.filter((e) => e.state === "success").length, 1, "Already-announced step must never double-fire");
  }
});

test("clicking into an old completed conversation never replays completion chime (DOM + transcript)", async () => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");

  // 1) Switching from actively running Conv A to old completed Conv B (via convKey change) -> emits "idle", NEVER "success"
  {
    const h = buildDomTaskWatcherHarness(lcSrc);
    h.setConv("conv-running-A");
    h.docState.cancelBtn = h.mkEl();
    h.setNow(30_000); h.poll();
    h.advance(500); h.poll();
    h.advance(500); h.poll(); // runningConfirmed = true on Conv A

    // User clicks into old completed Conv B
    h.setConv("conv-old-done-B");
    h.docState.cancelBtn = null;
    for (let i = 0; i < 8; i++) {
      h.advance(800);
      h.poll();
    }
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 0, "Switching from running Conv A to old Conv B must never emit success");
    assert.equal(h.pushed.at(-1).state, "idle", "Switching to idle Conv B must reset pet to idle");
  }

  // 2) Clicking from Home (empty convKey) or Conv A into old completed Conv B with 1-2 poll hydration flicker -> NEVER "success"
  {
    const h = buildDomTaskWatcherHarness(lcSrc);
    h.setConv("");
    h.setNow(60_000); h.poll(); // idle on Home for a while
    h.advance(30_000); h.poll();

    // User clicks into old completed Conv B; hydration briefly shows cancelBtn for 2 polls / 900ms (< 1800ms post-switch confirm)
    h.triggerNavSwitch();
    h.setConv("conv-old-archived-C");
    h.docState.cancelBtn = h.mkEl();
    h.advance(300); h.poll();
    h.advance(600); h.poll();
    // Hydration finishes, old conversation settles to idle
    h.docState.cancelBtn = null;
    for (let i = 0; i < 6; i++) {
      h.advance(800);
      h.poll();
    }
    assert.equal(h.pushed.filter((p) => p.state === "success").length, 0, "Hydration flicker on old completed conversation must never emit success");
  }

  // 3) Transcript fallback: switching from active File A to old completed File B must NEVER emit "success"
  {
    const th = buildTranscriptPollHarness(lcSrc);
    const fA = "/tmp/brain/conv-A/transcript.jsonl";
    const fB = "/tmp/brain/conv-old-B/transcript.jsonl";
    th.setNow(200_000);
    th.setLatest({ file: fA, mtimeMs: 199_500, entry: { step_index: 0, type: "USER_INPUT", status: "DONE" } });
    await th.poll(); // seed
    th.advance(500);
    th.setLatest({ file: fA, mtimeMs: 200_400, entry: { step_index: 1, type: "PLANNER_RESPONSE", status: "RUNNING", tool_calls: [] } });
    await th.poll(); // File A active

    // Latest switches to old completed File B whose last entry is PLANNER_RESPONSE DONE (even with fresh mtime)
    th.advance(500);
    th.setLatest({ file: fB, mtimeMs: 200_900, entry: { step_index: 9, type: "PLANNER_RESPONSE", status: "DONE", tool_calls: [] } });
    for (let i = 0; i < 6; i++) {
      th.advance(1000);
      await th.poll();
    }
    assert.equal(th.emitted.filter((e) => e.state === "success").length, 0, "Switching transcript files must never fire completion chime for old completed file");
  }
});

test("Issue #31: Windows WSL brain discovery validates wsl_state.json, falls back \\\\wsl.localhost -> \\\\wsl$, scans multi-root transcripts & restores /api/context-usage", async (t) => {
  // 1) Distro / username allowlist & wsl_state.json parsing (rejects path traversal & disabled states)
  assert.equal(sanitizeWslDistroName("Ubuntu"), "Ubuntu");
  assert.equal(sanitizeWslDistroName("Ubuntu-24.04"), "Ubuntu-24.04");
  assert.equal(sanitizeWslDistroName("Arch_WSL.1"), "Arch_WSL.1");
  assert.equal(sanitizeWslDistroName("../Windows"), "");
  assert.equal(sanitizeWslDistroName("Ubuntu\\..\\System32"), "");
  assert.equal(sanitizeWslDistroName("Ubuntu/etc"), "");
  assert.equal(sanitizeWslDistroName("Ubuntu 24"), "");
  assert.equal(sanitizeWslDistroName(".hidden"), "");
  assert.equal(sanitizeWslUserName("alice-dev_1"), "alice-dev_1");
  assert.equal(sanitizeWslUserName(".."), "");
  assert.equal(sanitizeWslUserName("alice/bob"), "");

  assert.deepEqual(parseWslStateJson('\uFEFF{"distro":"Ubuntu"}'), { distro: "Ubuntu", user: "" });
  assert.deepEqual(parseWslStateJson('{"distro":"Debian","username":"devuser"}'), { distro: "Debian", user: "devuser" });
  assert.equal(parseWslStateJson('{"distro":"Ubuntu","enabled":false}'), null);
  assert.equal(parseWslStateJson('{"distro":"Ubuntu","mode":"windows"}'), null);
  assert.equal(parseWslStateJson('{"distro":"../evil"}'), null);
  assert.equal(parseWslStateJson("not-json"), null);

  // 2) Resolver: primary -> \\wsl.localhost -> \\wsl$ fallback, /home/<user> + /root, cache invalidation on wsl_state.json change
  const sandbox = temporary(t);
  const nativeBrain = path.join(sandbox, "win-home", ".gemini", "antigravity", "brain");
  const wslLocalhost = path.join(sandbox, "unc-wsl-localhost");
  const wslDollar = path.join(sandbox, "unc-wsl-dollar");
  const agyProfile = path.join(sandbox, "appdata", "Antigravity");
  const wslStateFile = path.join(agyProfile, "wsl_state.json");
  fs.mkdirSync(nativeBrain, { recursive: true });
  fs.mkdirSync(agyProfile, { recursive: true });

  // Non-WSL case (no wsl_state.json): returns only native brain dir
  let fakeNow = 10_000;
  const resolver = createBrainDirResolver({
    primaryBrainDir: nativeBrain,
    platform: "win32",
    getWslStatePaths: () => [wslStateFile],
    wslUncPrefixes: [wslLocalhost, wslDollar],
    preferredUser: "alice",
    cacheTtlMs: 15000,
    stateCheckTtlMs: 4000,
    readEnv: false,
    now: () => fakeNow,
  });
  assert.deepEqual(await resolver.resolve(), [nativeBrain]);

  // Legacy Win10 fallback: \\wsl.localhost\Ubuntu does NOT exist, \\wsl$\Ubuntu\home\alice\.gemini\antigravity\brain DOES exist
  const legacyBrain = path.join(wslDollar, "Ubuntu", "home", "alice", ".gemini", "antigravity", "brain");
  fs.mkdirSync(legacyBrain, { recursive: true });
  fs.writeFileSync(wslStateFile, JSON.stringify({ distro: "Ubuntu" }));
  fakeNow += 5000; // past stateCheckTtlMs -> detects new wsl_state.json immediately
  const dirsFallback = await resolver.resolve();
  assert.deepEqual(dirsFallback, [nativeBrain, legacyBrain]);

  // Modern Win11 primary: once \\wsl.localhost\Ubuntu is reachable, it takes precedence and does NOT duplicate \\wsl$
  const modernAliceBrain = path.join(wslLocalhost, "Ubuntu", "home", "alice", ".gemini", "antigravity", "brain");
  const modernRootBrain = path.join(wslLocalhost, "Ubuntu", "root", ".gemini", "antigravity", "brain");
  fs.mkdirSync(modernAliceBrain, { recursive: true });
  fs.mkdirSync(modernRootBrain, { recursive: true });
  fakeNow += 20000; // past cacheTtlMs
  const dirsModern = await resolver.resolve();
  assert.deepEqual(dirsModern, [nativeBrain, modernAliceBrain, modernRootBrain]);

  // Switching distro in wsl_state.json invalidates cache on next state check without waiting for full cacheTtlMs
  const debianBrain = path.join(wslLocalhost, "Debian", "home", "bob", ".gemini", "antigravity", "brain");
  fs.mkdirSync(debianBrain, { recursive: true });
  fs.writeFileSync(wslStateFile, JSON.stringify({ distro: "Debian" }));
  const bumped = new Date(Date.now() + 5000);
  fs.utimesSync(wslStateFile, bumped, bumped);
  fakeNow += 4500;
  const dirsSwitched = await resolver.resolve();
  assert.deepEqual(dirsSwitched, [nativeBrain, debianBrain]);

  // Disabling WSL mode drops WSL brain dirs cleanly
  fs.writeFileSync(wslStateFile, JSON.stringify({ distro: "Debian", enabled: false }));
  const bumped2 = new Date(Date.now() + 10000);
  fs.utimesSync(wslStateFile, bumped2, bumped2);
  fakeNow += 4500;
  assert.deepEqual(await resolver.resolve(), [nativeBrain]);

  // Non-Windows platforms ignore wsl_state.json unless explicitly enabled
  const macResolver = createBrainDirResolver({
    primaryBrainDir: nativeBrain,
    platform: "darwin",
    getWslStatePaths: () => [wslStateFile],
    wslUncPrefixes: [wslLocalhost],
    readEnv: false,
  });
  assert.deepEqual(await macResolver.resolve(), [nativeBrain]);

  // 3) Multi-root createTranscriptReader: picks newest across native + WSL and deduplicates today() across roots
  const winCid = "conv-win-11111111";
  const wslCid = "conv-wsl-22222222";
  const winTranscript = path.join(nativeBrain, winCid, ".system_generated", "logs", "transcript.jsonl");
  const wslTranscript = path.join(modernAliceBrain, wslCid, ".system_generated", "logs", "transcript.jsonl");
  const dupTranscript = path.join(modernRootBrain, wslCid, ".system_generated", "logs", "transcript.jsonl");
  fs.mkdirSync(path.dirname(winTranscript), { recursive: true });
  fs.mkdirSync(path.dirname(wslTranscript), { recursive: true });
  fs.mkdirSync(path.dirname(dupTranscript), { recursive: true });
  fs.writeFileSync(winTranscript, JSON.stringify({ step_index: 0, type: "USER_INPUT", status: "DONE" }) + "\n");
  const older = new Date(Date.now() - 10_000);
  fs.utimesSync(winTranscript, older, older);
  fs.writeFileSync(wslTranscript, [
    JSON.stringify({ step_index: 0, type: "USER_INPUT", status: "DONE" }),
    JSON.stringify({ step_index: 1, type: "USER_INPUT", status: "DONE" }),
  ].join("\n") + "\n");
  fs.writeFileSync(dupTranscript, JSON.stringify({ step_index: 0, type: "USER_INPUT", status: "DONE" }) + "\n");
  fs.utimesSync(dupTranscript, older, older);

  const multiReader = createTranscriptReader(() => [nativeBrain, modernAliceBrain, modernRootBrain]);
  const latestRec = await multiReader.latest();
  assert.equal(latestRec.file, wslTranscript, "multi-root reader must select newer WSL transcript over older Windows transcript");
  const todayStats = await multiReader.today();
  assert.equal(todayStats.conversations, 2, "today() must count native + WSL conversations and deduplicate identical cid across roots");
  assert.equal(todayStats.turns, 3, "today() must aggregate turns across native + WSL using newest copy per cid");

  // 4) Live isolated companion HTTP test: /api/context-usage & /api/quota read WSL transcript via wsl_state.json
  const wslSimRoot = temporary(t);
  const wslSimLocalhost = path.join(wslSimRoot, "wsl-localhost");
  const wslSimDollar = path.join(wslSimRoot, "wsl-dollar");
  const liveCid = "wsl-live-cid-98765432";
  const liveWslTranscript = path.join(
    wslSimLocalhost,
    "Ubuntu",
    "home",
    "wslcoder",
    ".gemini",
    "antigravity",
    "brain",
    liveCid,
    ".system_generated",
    "logs",
    "transcript.jsonl"
  );
  fs.mkdirSync(path.dirname(liveWslTranscript), { recursive: true });
  const makeUsageLine = (stepIndex, inputTokens, cacheReadTokens, outputTokens) =>
    JSON.stringify({
      step_index: stepIndex,
      type: "PLANNER_RESPONSE",
      status: "DONE",
      model: "Gemini Neon",
      input_tokens: inputTokens,
      cache_read_tokens: cacheReadTokens,
      output_tokens: outputTokens,
    });
  fs.writeFileSync(
    liveWslTranscript,
    [
      JSON.stringify({ step_index: 0, type: "USER_INPUT", status: "DONE" }),
      makeUsageLine(1, 20000, 100000, 8000),
    ].join("\n") + "\n"
  );

  // Write wsl_state.json inside APPDATA\Antigravity BEFORE starting the isolated companion
  const testAppData = path.join(wslSimRoot, "appdata");
  const isoAgyDir = path.join(testAppData, "Antigravity");
  fs.mkdirSync(isoAgyDir, { recursive: true });
  fs.writeFileSync(path.join(isoAgyDir, "wsl_state.json"), JSON.stringify({ distro: "Ubuntu" }));

  const port = await unusedPort(t);
  const run = isolatedCompanion(t, port, {
    APPDATA: testAppData,
    LOCALAPPDATA: testAppData,
    HAKIMI_WSL_UNC_PREFIXES: [wslSimLocalhost, wslSimDollar].join(path.delimiter),
  });

  const base = "http://127.0.0.1:" + port;
  let health;
  for (let attempt = 0; attempt < 100 && !health; attempt++) {
    await delay(40);
    health = await probeCompanion(port);
  }
  assert.equal(health?.pid, run.child.pid, run.errors());

  const ctx1 = await (await fetch(`${base}/api/context-usage?cid=${liveCid}&model=Gemini%20Neon`)).json();
  assert.equal(ctx1.ok, true);
  assert.equal(ctx1.hasData, true, "context-usage must find WSL transcript via wsl_state.json");
  assert.equal(ctx1.usage.contextTokens, 128000);
  assert.equal(ctx1.usage.usedPct, 25);
  assert.equal(ctx1.cache.latestPct, 83.3);

  // Append a new turn to WSL transcript and verify incremental async tail reading updates occupancy accurately
  fs.appendFileSync(
    liveWslTranscript,
    [
      JSON.stringify({ step_index: 2, type: "USER_INPUT", status: "DONE" }),
      makeUsageLine(3, 16000, 224000, 16000),
    ].join("\n") + "\n"
  );
  const ctx2 = await (await fetch(`${base}/api/context-usage?cid=${liveCid}&model=Gemini%20Neon`)).json();
  assert.equal(ctx2.hasData, true);
  assert.equal(ctx2.usage.contextTokens, 256000);
  assert.equal(ctx2.usage.usedPct, 50);
  assert.equal(ctx2.usage.turns, 2);

  // Quota endpoint must also count today's WSL conversations/turns
  const quotaRes = await (await fetch(`${base}/api/quota`)).json();
  assert.equal(quotaRes?.todayConversations, 1, "quota todayConversations must include WSL conversations");
  assert.equal(quotaRes?.todayTurns, 2, "quota todayTurns must include WSL turns");
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("perched sidebar/composer pet never vanishes on conversation switch (full production mount/unmount, async images, dodge reconciliation, hung-load cap, covered wake & side-dock bubble race)", async () => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");

  // 1) Behavioral VM test: findActiveComposer() + readComposerRectViaCdp() reject offscreen & [inert] old composers and prefer focused/visible active composer
  const selMatch = lcSrc.match(/const SPLIT_HIDDEN_CLOSEST_SELECTOR =[\s\S]*?const SPLIT_RESTORING_PANE_SELECTOR =[\s\S]*?;/);
  const cdpExprMatch = lcSrc.match(/async function readComposerRectViaCdp\(\) \{[\s\S]*?const expr = `([\s\S]*?)`;/);
  const visMatch = lcSrc.match(/function isSplitPaneHidden\(el\) \{[\s\S]*?function isEligibleComposer\(el\) \{[\s\S]*?\n  \}/);
  const findCompMatch = lcSrc.match(/function findActiveComposer\(\) \{[\s\S]*?\n  \}/);
  assert.ok(selMatch && cdpExprMatch && visMatch && findCompMatch, "Could not extract composer selection helpers");

  const splitVals = vm.runInNewContext(selMatch[0] + "\n({ SPLIT_HIDDEN_CLOSEST_SELECTOR, SPLIT_RESTORING_PANE_SELECTOR })");
  const fillSplit = (s) =>
    s
      .replace(/\$\{JSON\.stringify\(SPLIT_HIDDEN_CLOSEST_SELECTOR\)\}/g, JSON.stringify(splitVals.SPLIT_HIDDEN_CLOSEST_SELECTOR))
      .replace(/\$\{JSON\.stringify\(SPLIT_RESTORING_PANE_SELECTOR\)\}/g, JSON.stringify(splitVals.SPLIT_RESTORING_PANE_SELECTOR))
      .replace(/\$\{PORT\}/g, "19829")
      .replace(/\\\\s/g, "\\s")
      .replace(/\\\\u200B/g, "\\u200B")
      .replace(/\\\\w/g, "\\w")
      .replace(/\\\\d/g, "\\d")
      .replace(/\\\\\//g, "\\/");

  const mkComp = (rect, closestTokens = [], hasFocus = false) => ({
    tagName: "DIV",
    isConnected: true,
    parentElement: null,
    getBoundingClientRect: () => rect,
    closest: (sel) => {
      for (const tok of closestTokens) {
        if (sel.includes(tok)) return { tok };
      }
      return null;
    },
    contains: (node) => Boolean(hasFocus && node === activeChild),
  });
  const activeChild = { id: "active-editor" };
  const offscreenOld = mkComp({ left: -900, top: 640, width: 420, height: 80, right: -480, bottom: 720 });
  const inertOld = mkComp({ left: 40, top: 640, width: 420, height: 80, right: 460, bottom: 720 }, ["[inert]"]);
  const ariaHiddenOld = mkComp({ left: 40, top: 640, width: 480, height: 80, right: 520, bottom: 720 }, ['aria-hidden="true"']);
  const visibleInactive = mkComp({ left: 40, top: 640, width: 400, height: 80, right: 440, bottom: 720 });
  const visibleFocused = mkComp({ left: 520, top: 660, width: 320, height: 70, right: 840, bottom: 730 }, [], true);

  const mockDoc1 = {
    hidden: false,
    activeElement: activeChild,
    querySelectorAll: (sel) =>
      sel === ".surface-composer" ? [offscreenOld, inertOld, ariaHiddenOld, visibleInactive, visibleFocused] : [],
  };
  const winStub1 = { screenX: 0, screenY: 0, outerWidth: 1200, outerHeight: 800, innerWidth: 1200, innerHeight: 800, __ghWorkbenchSleeping: false };
  const styleStub1 = () => ({ display: "block", visibility: "visible", opacity: "1" });

  const chosenDom = vm.runInNewContext(fillSplit(visMatch[0] + "\n" + findCompMatch[0]) + "\nfindActiveComposer()", {
    document: mockDoc1,
    window: winStub1,
    getComputedStyle: styleStub1,
  });
  assert.equal(chosenDom, visibleFocused, "findActiveComposer must skip offscreen/[inert], deprioritize aria-hidden, and prefer focused active composer");

  const chosenCdp = vm.runInNewContext(fillSplit(cdpExprMatch[1]), {
    document: mockDoc1,
    window: winStub1,
    // CDP probe now reads screen.avail*/size; provide a stub.
    screen: { availLeft: 0, availTop: 0, width: 1200, height: 800 },
    getComputedStyle: styleStub1,
  });
  assert.equal(chosenCdp.visible, true);
  assert.equal(chosenCdp.left, 520, "CDP composer probe must select the exact same focused active composer");

  const deadDoc = { hidden: false, activeElement: null, querySelectorAll: () => [offscreenOld, inertOld] };
  assert.equal(
    vm.runInNewContext(fillSplit(visMatch[0] + "\n" + findCompMatch[0]) + "\nfindActiveComposer()", {
      document: deadDoc,
      window: winStub1,
      getComputedStyle: styleStub1,
    }),
    null,
    "Offscreen and [inert] composers must not be selected"
  );

  // 2) Full-production behavioral VM test covering all real functions (zero reconstructed mount tails!):
  //    loadPeekAsset, drawPeekStill, stopPeekClip, playPeekClip, applyPeekWorkState, syncWorkbenchSleepState,
  //    isPeekDodgeVisible, shouldComposerPeekDodge, syncComposerPeekDodge, scheduleComposerPeekConversationSync,
  //    reconcilePeekPlayback, cleanupComposerPeek, and COMPLETE ensureComposerPeek!
  const peekCoreStart = lcSrc.indexOf("  let peekWrapEl = null;");
  const peekCoreEnd = lcSrc.indexOf("  // Parent-window WebAudio player", peekCoreStart);
  const applyWorkStart = lcSrc.indexOf("  function applyPeekWorkState(state, meta = null)");
  const applyWorkEnd = lcSrc.indexOf("  let peekNapUntil = 0;", applyWorkStart);
  const sleepStart = lcSrc.indexOf("  function syncWorkbenchSleepState()");
  const sleepEnd = lcSrc.indexOf("  function reportAgyWindowRect(", sleepStart);
  const dodgeAndMountStart = lcSrc.indexOf("  let peekDodgeActive = false;");
  const dodgeAndMountEnd = lcSrc.indexOf("  let sidebarEs = null;", dodgeAndMountStart);
  assert.ok(
    peekCoreStart > 0 && peekCoreEnd > peekCoreStart &&
    applyWorkStart > 0 && applyWorkEnd > applyWorkStart &&
    sleepStart > 0 && sleepEnd > sleepStart &&
    dodgeAndMountStart > 0 && dodgeAndMountEnd > dodgeAndMountStart,
    "Could not slice full production composer-peek subsystem"
  );

  let nowMs = 50_000;
  let nextTimerId = 1;
  let nextRafId = 1;
  const timers = new Map();
  const rafs = new Map();
  const pendingImages = [];
  let autoSettleMode = "manual"; // "manual" | "hang"
  let drawLog = [];
  let workbenchCovered = false;
  let workbenchMinimized = false;

  class MockEl {
    constructor(tag, opts = {}) {
      this.tagName = tag.toUpperCase();
      this.id = opts.id || "";
      this.className = opts.className || "";
      this.children = [];
      this.parentElement = null;
      this.dataset = {};
      this.attrs = { ...(opts.attrs || {}) };
      this.width = 0;
      this.height = 0;
      this.innerHTML = "";
      this.textContent = opts.textContent || "";
      this._rect = opts.rect || { left: 400, top: 640, width: 460, height: 80, right: 860, bottom: 720 };
      this._style = { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto", ...(opts.style || {}) };
      this.style = {
        props: {},
        setProperty(k, v) { this.props[k] = v; },
      };
      this.classList = {
        set: new Set(this.className ? this.className.split(/\s+/).filter(Boolean) : []),
        add: (c) => this.classList.set.add(c),
        remove: (c) => this.classList.set.delete(c),
        toggle: (c, force) => {
          const next = force === undefined ? !this.classList.set.has(c) : Boolean(force);
          if (next) this.classList.set.add(c);
          else this.classList.set.delete(c);
          return next;
        },
        contains: (c) => this.classList.set.has(c),
      };
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === docRoot) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    hasAttribute(k) { return k in this.attrs; }
    addEventListener() {}
    getBoundingClientRect() { return this._rect; }
    matches(sel) {
      if (sel.includes("#" + this.id) && this.id) return true;
      for (const cls of this.classList.set) {
        if (sel.includes("." + cls)) return true;
      }
      if (this.attrs.role && sel.includes(`[role="${this.attrs.role}"]`)) return true;
      if (sel.includes("[inert]") && "inert" in this.attrs) return true;
      if (sel.includes('[aria-hidden="true"]') && this.attrs["aria-hidden"] === "true") return true;
      if (sel.includes('[data-split-overlaid="true"]') && this.attrs["data-split-overlaid"] === "true") return true;
      if (sel.includes('[data-turn-content="latest"]') && this.attrs["data-turn-content"] === "latest") return true;
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    appendChild(child) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement = null;
      }
    }
    _walk(out = []) {
      for (const c of this.children) {
        out.push(c);
        c._walk(out);
      }
      return out;
    }
    querySelectorAll(sel) {
      return this._walk().filter((n) => n.matches(sel));
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    getContext() {
      const cvs = this;
      return {
        setTransform() {},
        clearRect() {},
        drawImage: (img) => { drawLog.push({ canvas: cvs, src: img._src, at: nowMs }); },
      };
    }
  }

  const docRoot = new MockEl("body", { id: "root" });
  const composerA = new MockEl("div", { className: "surface-composer", rect: { left: 400, top: 640, width: 460, height: 80, right: 860, bottom: 720 } });
  const composerB = new MockEl("div", { className: "surface-composer", rect: { left: 400, top: 640, width: 460, height: 80, right: 860, bottom: 720 } });
  docRoot.appendChild(composerA);

  class AsyncMockImage {
    constructor() {
      this.complete = false;
      this.naturalWidth = 0;
      this._listeners = { load: [], error: [] };
    }
    addEventListener(type, fn) {
      (this._listeners[type] || []).push(fn);
    }
    set src(val) {
      this._src = val;
      if (val) pendingImages.push(this);
    }
    get src() { return this._src; }
    settleLoad(w = 720) {
      this.complete = true;
      this.naturalWidth = w;
      this.naturalHeight = w === 4800 ? 2400 : 480;
      const fns = this._listeners.load.splice(0);
      for (const fn of fns) fn();
    }
    settleError() {
      this.complete = false;
      this.naturalWidth = 0;
      const fns = this._listeners.error.splice(0);
      for (const fn of fns) fn();
    }
  }
  const settlePendingImages = (filter = () => true, mode = "load") => {
    for (let i = pendingImages.length - 1; i >= 0; i--) {
      const im = pendingImages[i];
      if (!filter(im)) continue;
      pendingImages.splice(i, 1);
      if (mode === "error") im.settleError();
      else im.settleLoad(im._src.endsWith(".webp") || im._src.includes(".webp?") ? 4800 : 720);
    }
  };
  const stepRaf = (dt = 20) => {
    nowMs += dt;
    const batch = Array.from(rafs.entries());
    rafs.clear();
    for (const [, fn] of batch) fn(nowMs);
  };
  const runDueTimers = (advanceMs) => {
    nowMs += advanceMs;
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const [id, rec] of Array.from(timers.entries())) {
        if (rec.at <= nowMs) {
          timers.delete(id);
          rec.fn();
          progressed = true;
        }
      }
    }
  };

  const fullCode =
    fillSplit(visMatch[0]) + "\n" +
    fillSplit(lcSrc.slice(peekCoreStart, peekCoreEnd)) + "\n" +
    fillSplit(lcSrc.slice(applyWorkStart, applyWorkEnd)) + "\n" +
    fillSplit(findCompMatch[0]) + "\n" +
    fillSplit(lcSrc.slice(sleepStart, sleepEnd)) + "\n" +
    fillSplit(lcSrc.slice(dodgeAndMountStart, dodgeAndMountEnd)) + "\n" +
    `globalThis.__api = {
      ensureComposerPeek,
      cleanupComposerPeek,
      applyPeekWorkState,
      playPeekClip,
      stopPeekClip,
      syncComposerPeekDodge,
      shouldComposerPeekDodge,
      syncWorkbenchSleepState,
      scheduleComposerPeekConversationSync,
      drawPeekStill,
      getState: () => ({
        peekWrapEl, peekCanvas, peekActiveClip, peekPendingWorkClip, peekPendingWorkClipAt,
        peekHasPainted, peekDodgeActive, peekClipRaf, peekFrameTimer,
        peekWorkState, workbenchSleeping, peekImgCache,
      }),
    };`;

  const winObj = {
    innerWidth: 1200,
    innerHeight: 800,
    __ghKeepPeekPanelOnRemount: false,
    __ghWpPeekSessionDismissed: true,
    __ghSplashActive: false,
    __ghWorkbenchSleeping: false,
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: (el) => el?._style || { display: "block", visibility: "visible", opacity: "1", pointerEvents: "auto" },
  };
  const docObj = {
    hidden: false,
    body: docRoot,
    documentElement: { dataset: {} },
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    createElement: (tag) => new MockEl(tag),
    getElementById: (id) => docRoot._walk().find((n) => n.id === id) || null,
    querySelectorAll: (sel) => docRoot.querySelectorAll(sel),
    querySelector: (sel) => docRoot.querySelector(sel),
    elementsFromPoint: () => [],
  };
  const env = vm.createContext({
    Date: { now: () => nowMs },
    performance: { now: () => nowMs },
    Image: AsyncMockImage,
    setTimeout: (fn, delay = 0) => {
      const id = nextTimerId++;
      timers.set(id, { fn, at: nowMs + Math.max(0, Number(delay) || 0) });
      return id;
    },
    clearTimeout: (id) => { timers.delete(id); },
    requestAnimationFrame: (fn) => {
      const id = nextRafId++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => { rafs.delete(id); },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ cols: 8, frameW: 600, frameH: 400, framesPerSheet: 48, frames: 48, fps: 12, clips: {} }) }),
    window: winObj,
    document: docObj,
    getComputedStyle: winObj.getComputedStyle,
    COMPOSER_PEEK_ID: "gemini-hakimi-composer-peek",
    COMPOSER_SNAP_ID: "gemini-hakimi-composer-snap",
    SIDEBAR_CTRL_ID: "gh-sb",
    SIDEBAR_STYLE_POP_ID: "gh-sb-pop",
    CTX_DOCK_ID: "gh-ctx-dock",
    CTX_POPOVER_ID: "gh-ctx-pop",
    CODEX_SLIDER_ID: "gh-slider",
    PEEK_PANEL_HOST_ID: "gh-peek-panel-host",
    PEEK_TOAST_ID: "gh-peek-toast",
    FILE_CTX_MENU_ID: "gh-file-menu",
    PEEK_SHEETS_BASE: "http://127.0.0.1:19829/sheets/",
    WINDOW_ID: "win-1",
    // New multi-window ownership gate: this single-window test is always the owner.
    isPetOwnerWindow: () => true,
    BG_ENABLED: false,
    WORK_I18N: {},
    SIDEBAR_I18N: {},
    sidebarLang: "zh-CN",
    sidebarVisible: true,
    sidebarUpdateState: {},
    petDockMode: "composer",
    petPerchPct: 50,
    peekSizePx: 240,
    peekPanelOpen: false,
    peekPanelAnchor: "",
    peekPanelHost: null,
    peekDragWinCleanup: null,
    peekIsSliding: false,
    peekCloseTimer: null,
    peekHopTimer: null,
    peekBlinkTimer: null,
    peekClipRaf: 0,
    peekFrameTimer: null,
    peekNapUntil: 0,
    peekWorkState: "idle",
    peekPatCount: 0,
    peekQuotaData: null,
    splashMode: "full",
    lastPeekWorkSeq: 0,
    workbenchSleeping: false,
    workbenchMinimizedApplied: false,
    instanceDisposed: false,
    bgVideo: null,
    artRaf: 0,
    isWorkbenchUnseen: () => workbenchCovered || workbenchMinimized,
    isWorkbenchMinimized: () => workbenchMinimized,
    cancelArtSchedule() {},
    disposeSidebarArtCaches() {},
    releaseHeldAnimations() {},
    ensureSidebarArtMounted() {},
    scheduleBgFraming() {},
    detectTaskState() {},
    reportComposerRect() {},
    cancelPeekFrame: () => {
      if (env.peekClipRaf) { rafs.delete(env.peekClipRaf); env.peekClipRaf = 0; }
      if (env.peekFrameTimer) { timers.delete(env.peekFrameTimer); env.peekFrameTimer = null; }
    },
    renderComposerSnapPreview() {},
    closePeekPanel() {},
    positionPeekPanel() {},
    syncPeekPanelOrbState() {},
    applyComposerPeekI18n() {},
    schedulePeekBlink() {},
    nudgeComposerPeekHop() {},
    playPeekWav() {},
    showPeekBubble() {},
    dispatchToPeekEngine() {},
    popOutComposerPet() {},
    triggerThemeResonance() {},
  });
  vm.runInContext(fullCode, env);
  const api = env.__api;
  await new Promise((r) => setImmediate(r)); // flush ensurePeekManifest() .then chain completely

  // (A) Mount on Conversation A with async rest.png delivery — proves real production ensureComposerPeek attaches wrap BEFORE drawPeekStill!
  api.ensureComposerPeek(composerA);
  const wrapA = docObj.getElementById("gemini-hakimi-composer-peek");
  assert.ok(wrapA && wrapA.parentElement === composerA, "Production ensureComposerPeek must attach wrap to composerA");
  assert.equal(drawLog.length, 0, "Async image has not settled yet");
  settlePendingImages((im) => im._src.includes("rest.png"));
  assert.equal(drawLog.length, 1, "Connected canvas must paint rest.png once async load settles");
  assert.equal(api.getState().peekHasPainted, true);

  // Start real work_tool clip via real playPeekClip() + async webp + real step() rAF!
  api.applyPeekWorkState("tool");
  settlePendingImages((im) => im._src.includes("work_tool_0.webp"));
  stepRaf(20);
  assert.equal(api.getState().peekActiveClip?.name, "work_tool");
  assert.ok(drawLog.at(-1).src.includes("work_tool_0.webp"), "Real playPeekClip must paint work_tool frame");

  // (B) Codex P2 #2 + Stale Clip: React detaches composerA (while work_tool is running!) -> composerB mounts ->
  //     conversation-switch timers fire -> stale peekActiveClip cleared, detached wrapA removed from composerA so reattaching composerA NEVER creates duplicate IDs!
  composerA.remove();
  runDueTimers(90); // real cel-pacing peekFrameTimer fires -> schedules step() rAF
  stepRaf(20); // step() runs while disconnected -> clears peekActiveClip cleanly!
  assert.equal(api.getState().peekActiveClip, null, "Disconnected step() must clear zombie peekActiveClip");
  docRoot.appendChild(composerB);
  env.peekWorkState = "idle";
  drawLog = [];
  api.scheduleComposerPeekConversationSync();
  runDueTimers(70); // real 60ms conversation-switch timer fires!
  const wrapB = docObj.getElementById("gemini-hakimi-composer-peek");
  assert.ok(wrapB && wrapB.parentElement === composerB, "Conversation-switch timer must remount Hakimi on composerB");
  assert.equal(drawLog.length, 1, "Cached rest.png must paint immediately on new conversationB canvas");
  // Now simulate React reintroducing retained composerA alongside composerB -> wrapA was already stripped from composerA!
  docRoot.appendChild(composerA);
  assert.equal(docObj.querySelectorAll("#gemini-hakimi-composer-peek").length, 1, "Detached cleanup must remove retained wrapper so no duplicate IDs appear");
  composerA.remove();

  // (C) Codex P2 #1: Dodging wrapper temporarily detaches -> syncComposerPeekDodge resets flag -> React reattaches SAME wrapper ->
  //     gh-peek-dodge class MUST be reconciled & removed so cat is visible (not stuck opacity:0)!
  const activePopup = new MockEl("div", {
    attrs: { role: "dialog" },
    rect: { left: 420, top: 560, width: 320, height: 120, right: 740, bottom: 680 },
  });
  docRoot.appendChild(activePopup);
  api.syncComposerPeekDodge(true, composerB);
  assert.equal(wrapB.classList.contains("gh-peek-dodge"), true, "Overlapping visible dialog must engage dodge");
  // React temporarily detaches composerB while dodging; syncComposerPeekDodge runs while detached
  composerB.remove();
  activePopup.remove();
  api.syncComposerPeekDodge(true);
  assert.equal(api.getState().peekDodgeActive, false);
  // React reattaches same composerB (even if something re-added gh-peek-dodge before reuse!)
  wrapB.classList.add("gh-peek-dodge");
  docRoot.appendChild(composerB);
  api.ensureComposerPeek(composerB);
  assert.equal(wrapB.classList.contains("gh-peek-dodge"), false, "Reattached wrapper must never stay stuck with gh-peek-dodge when flag is false");

  // (D) Codex P2 #3: Outgoing popup inside an opacity:0 ancestor must NOT trigger dodge!
  const hiddenParent = new MockEl("div", {
    rect: { left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800 },
    style: { opacity: "0" },
  });
  const ghostPopup = new MockEl("div", {
    attrs: { role: "dialog" },
    rect: { left: 420, top: 560, width: 320, height: 120, right: 740, bottom: 680 },
    style: { opacity: "1" },
  });
  hiddenParent.appendChild(ghostPopup);
  docRoot.appendChild(hiddenParent);
  api.syncComposerPeekDodge(true, composerB);
  assert.equal(wrapB.classList.contains("gh-peek-dodge"), false, "Popup inside opacity:0 outgoing ancestor must never trigger dodge");
  hiddenParent.remove();

  // (E) Codex P2 #5: Transient detach + reattach of already-painted canvas resumes peekWorkState,
  //     AND switching tool -> question while covered wakes directly into work_wait (NOT stale work_tool)!
  api.applyPeekWorkState("tool");
  settlePendingImages((im) => im._src.includes("work_tool_0.webp"));
  stepRaf(20);
  composerB.remove();
  runDueTimers(90);
  stepRaf(20); // clears peekActiveClip while peekHasPainted stays true
  assert.equal(api.getState().peekActiveClip, null);
  docRoot.appendChild(composerB);
  api.ensureComposerPeek(composerB);
  assert.equal(api.getState().peekActiveClip?.name, "work_tool", "Reattaching already-painted canvas while peekWorkState=tool must resume work_tool");

  // Now cover workbench, switch tool -> question while covered, then uncover -> MUST wake into work_wait!
  workbenchCovered = true;
  api.syncWorkbenchSleepState();
  api.applyPeekWorkState("question");
  assert.equal(api.getState().peekActiveClip?.name, "work_wait");
  workbenchCovered = false;
  api.syncWorkbenchSleepState();
  settlePendingImages((im) => im._src.includes("work_wait_0.webp"));
  stepRaf(20);
  assert.equal(api.getState().peekActiveClip?.name, "work_wait", "Uncovering after tool->question change while covered must run work_wait, not stale work_tool");
  assert.ok(drawLog.at(-1).src.includes("work_wait_0.webp"));

  // (F) Codex P2 #4: Hung rest.png request must NOT accumulate listeners over 30 polls & recovers after 8s timeout!
  api.applyPeekWorkState("idle");
  api.getState().peekImgCache.clear();
  env.peekHasPainted = false;
  // Reset canvas paint flag cleanly via remount
  composerB.remove();
  api.ensureComposerPeek(null);
  docRoot.appendChild(composerB);
  drawLog = [];
  api.ensureComposerPeek(composerB); // kicks off rest.png which we intentionally leave HUNG
  const hungImg = pendingImages.find((im) => im._src.includes("rest.png"));
  assert.ok(hungImg, "Hung rest.png request started");
  for (let i = 0; i < 30; i++) {
    nowMs += 200;
    api.ensureComposerPeek(composerB);
  }
  assert.equal(hungImg._listeners.load.length, 1, "Single native load listener per Image — zero listener accumulation across 30 polls");
  assert.equal(hungImg.__waiters.size, 1, "Deduplicated still waiter slot must stay size 1");
  // Advance past 8s pending timeout -> hung request evicted and fresh retry paints cleanly!
  nowMs += 3000;
  api.ensureComposerPeek(composerB);
  settlePendingImages((im) => im !== hungImg && im._src.includes("rest.png"));
  assert.equal(drawLog.length, 1, "After 8s hung timeout, fresh rest.png retry must paint cleanly");
  assert.equal(api.getState().peekHasPainted, true);

  // (F2) Hung work-sheet request (work_tool_0.webp) must recover after 8s timeout (alreadyLoading must not block indefinitely!),
  //      AND minimizing while a work-sheet request is in-flight must clear peekPendingWorkClip so restore resumes cleanly!
  api.getState().peekImgCache.clear();
  pendingImages.length = 0;
  drawLog = [];
  api.applyPeekWorkState("tool"); // work_tool_0.webp starts loading and stays HUNG
  const hungWorkImg = pendingImages.find((im) => im._src.includes("work_tool_0.webp"));
  assert.ok(hungWorkImg, "Hung work_tool_0.webp started");
  assert.equal(api.getState().peekPendingWorkClip, "work_tool");
  nowMs += 8500; // past 8s timeout!
  api.ensureComposerPeek(composerB);
  settlePendingImages((im) => im !== hungWorkImg && im._src.includes("work_tool_0.webp"));
  stepRaf(20);
  assert.equal(api.getState().peekActiveClip?.name, "work_tool", "Hung work_tool_0.webp must recover after 8s timeout");
  assert.ok(drawLog.some((d) => d.src.includes("work_tool_0.webp")));

  // Minimize mid-load of work_think_0.webp, then restore -> peekPendingWorkClip must be cleared on minimize so restore paints!
  api.getState().peekImgCache.clear();
  pendingImages.length = 0;
  drawLog = [];
  api.applyPeekWorkState("think");
  assert.equal(api.getState().peekPendingWorkClip, "work_think");
  workbenchMinimized = true;
  api.syncWorkbenchSleepState();
  assert.equal(api.getState().peekPendingWorkClip, "", "Minimize must clear peekPendingWorkClip");
  workbenchMinimized = false;
  api.syncWorkbenchSleepState();
  settlePendingImages((im) => im._src.includes("work_think_0.webp"));
  stepRaf(20);
  assert.equal(api.getState().peekActiveClip?.name, "work_think", "Restoring after mid-load minimize must start work_think cleanly");

  // (F3) Intentional nap & active live one-shot animation must NOT be clobbered by ensureComposerPeek() while peekWorkState === "tool"!
  //      Also verify hung work-sheet recovery after a one-shot finishes, and remounting during an intentional nap!
  api.applyPeekWorkState("tool");
  settlePendingImages((im) => im._src.includes("work_tool_0.webp"));
  stepRaf(20);
  api.getState().peekImgCache.clear();
  pendingImages.length = 0;
  api.playPeekClip("click_happy", false, false);
  settlePendingImages((im) => im._src.includes("click_happy_0.webp"));
  stepRaf(20);
  assert.equal(api.getState().peekActiveClip?.name, "click_happy");
  api.ensureComposerPeek(composerB);
  assert.equal(api.getState().peekPendingWorkClip, "", "Active live one-shot must not queue a competing work clip");
  settlePendingImages((im) => im._src.includes("work_tool_0.webp"));
  assert.equal(api.getState().peekActiveClip?.name, "click_happy", "Active live one-shot clip must not be interrupted by reconciliation");

  // One-shot finishes naturally while peekWorkState === "tool", then work_tool_0.webp hangs -> must recover after 8s timeout!
  pendingImages.length = 0;
  drawLog = [];
  runDueTimers(4500); // advances past 48 frames @ 12fps (4000ms) -> fires peekFrameTimer -> schedules step()
  stepRaf(20); // one-shot completes, clears peekClipRaf & peekActiveClip, calls applyPeekWorkState("tool")
  const hungAfterOneshot = pendingImages.find((im) => im._src.includes("work_tool_0.webp"));
  assert.ok(hungAfterOneshot, "Completed one-shot must kick off work_tool_0.webp");
  assert.equal(api.getState().peekActiveClip, null, "Finished one-shot must clear peekActiveClip before loading work sheet");
  assert.equal(api.getState().peekClipRaf, 0, "Finished one-shot must clear peekClipRaf");
  nowMs += 8500;
  api.ensureComposerPeek(composerB);
  settlePendingImages((im) => im !== hungAfterOneshot && im._src.includes("work_tool_0.webp"));
  stepRaf(20);
  assert.equal(api.getState().peekActiveClip?.name, "work_tool", "Hung work sheet after finished one-shot must recover after 8s timeout");

  // Intentional nap (30s remaining): both in-place reconcile AND full composer remount must preserve nap!
  api.stopPeekClip(false);
  api.getState().peekImgCache.clear();
  pendingImages.length = 0;
  env.peekWorkState = "tool";
  env.peekNapUntil = nowMs + 30_000;
  api.ensureComposerPeek(composerB);
  assert.equal(api.getState().peekPendingWorkClip, "", "In-place reconcile during nap must not queue work_tool");
  settlePendingImages((im) => im._src.includes("work_tool_0.webp"));
  assert.equal(api.getState().peekActiveClip, null, "Intentional nap must not be replaced by work_tool on reconciliation");
  // Remount during intentional nap (conversation switch while napping): must stay asleep, NOT start work_tool!
  composerB.remove();
  api.ensureComposerPeek(null);
  docRoot.appendChild(composerB);
  api.ensureComposerPeek(composerB);
  assert.equal(api.getState().peekPendingWorkClip, "", "Remount during intentional nap must not queue work_tool");
  settlePendingImages((im) => im._src.includes("work_tool_0.webp"));
  assert.equal(api.getState().peekActiveClip, null, "Remount during intentional nap must keep Hakimi asleep");
  env.peekNapUntil = 0;

  // (G) Codex P2 #6: pet-window.html side-dock bitmap-loading race clears sticky work bubble on idle even while mode === "rest",
  //     AND workloop idle transition preserves replacement non-work toast bubbles via workBubbleOwned!
  const bubbleStart = petHtml.indexOf("    let workBubbleOwned = false;");
  const bubbleEnd = petHtml.indexOf("    // --- Rich Canvas FX", bubbleStart);
  const applyStart = petHtml.indexOf("    function applyWorkState(nextState, meta = {}) {");
  const applyEnd = petHtml.indexOf("    // === Unified 51-Egg", applyStart);
  assert.ok(bubbleStart > 0 && bubbleEnd > bubbleStart && applyStart > 0 && applyEnd > applyStart);
  let bubbleShown = false;
  let bubbleText = "";
  const petEnv = vm.createContext({
    Date: { now: () => 10_000 },
    IS_PANEL_VIEW: false,
    prefs: { showBubbles: true, petDockMode: "desktop", care: {} },
    updateDialogEl: null,
    bubbleTimer: null,
    bubbleTextEl: { classList: { remove() {} } },
    bubbleTrackEl: { style: {}, set textContent(v) { bubbleText = v; } },
    bubbleEl: {
      dataset: {},
      classList: {
        add: () => { bubbleShown = true; },
        remove: () => { bubbleShown = false; },
      },
      removeAttribute() {},
      setAttribute() {},
    },
    manifest: { clips: {} },
    mode: "rest", // side_peek.webp still decoding!
    sideDockState: { edge: "left", peeking: false },
    pendingTransition: null,
    landAnim: { active: false },
    napUntil: 0,
    currentWorkState: "idle",
    lastHandledWorkSeq: 0,
    desktopFloatingActive: true,
    WORK_STATE_CONFIG: { tool: { clip: "work_tool", mode: "workloop", tone: "work", label: "工具运行中" } },
    setTimeout: () => 1,
    clearTimeout() {},
    touchUserActivity() {},
    stopStroll() {},
    tt: () => "工具运行中",
    playSound() {},
    enterSideDockMode() {},
    impulseJelly() {},
    transitionToRest() {},
    playWorkLoop() {},
    playClipOnce() {},
    wakeFromNap() {},
    relayToPerchedPet() {},
    isPeekAuthoritative: () => false,
    sendPetCmd() {},
  });
  vm.runInContext(
    petHtml.slice(bubbleStart, bubbleEnd) +
      "\n" +
      petHtml.slice(applyStart, applyEnd) +
      "\napplyWorkState('tool', { seq: 1 });",
    petEnv
  );
  assert.equal(bubbleShown, true, "Work bubble shown while side_peek.webp is still loading (mode=rest)");
  assert.equal(bubbleText, "工具运行中");
  vm.runInContext("applyWorkState('idle', { seq: 2 });", petEnv);
  assert.equal(bubbleShown, false, "Idle transition during side-dock bitmap-loading race must clear owned work bubble");
  // Also verify non-work bubble (e.g. toast) is NOT clobbered by idle transition in BOTH rest and workloop modes!
  petEnv.mode = "workloop";
  vm.runInContext("showBubble('Toast hello', 'success', 3000); applyWorkState('idle', { seq: 3 });", petEnv);
  assert.equal(bubbleShown, true, "Non-work replacement toast bubble must not be cleared by workloop idle transition");
  assert.equal(bubbleText, "Toast hello");
});

test("Issue #32: casual cat pat never opens Model Selector & silent quota sync suppresses trigger highlight", () => {
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");

  // 1. Desktop cat handleZonePoke must NOT call showQuotaOnPat(true, ...) or force refresh=1 on casual pats
  const pokeStart = petHtml.indexOf("function handleZonePoke(zone, clientX, clientY)");
  const pokeEnd = petHtml.indexOf("function handleFeed(", pokeStart);
  assert.ok(pokeStart > 0 && pokeEnd > pokeStart);
  const pokeBody = petHtml.slice(pokeStart, pokeEnd);
  assert.match(pokeBody, /showQuotaOnPat\(false,\s*false\)/, "handleZonePoke must read cached/live quota without forcing Model Selector DOM refresh");
  assert.doesNotMatch(pokeBody, /shouldForceQuotaRefresh|showQuotaOnPat\(true/, "handleZonePoke must not force refresh=1 on casual pats");

  // 2. Composer-perched cat click must NOT call /api/quota?refresh=1
  const peekClickStart = lcSrc.indexOf('catBtn.addEventListener("click", (e) => {');
  const peekClickEnd = lcSrc.indexOf('catBtn.addEventListener("contextmenu"', peekClickStart);
  assert.ok(peekClickStart > 0 && peekClickEnd > peekClickStart);
  const peekClickBody = lcSrc.slice(peekClickStart, peekClickEnd);
  assert.doesNotMatch(peekClickBody, /\/api\/quota\?refresh=1/, "Composer perched cat click must never invoke ?refresh=1");
  assert.match(peekClickBody, /window\.__ghScanQuotaNow/, "Composer perched cat click should scan Redux memory silently");
  assert.match(peekClickBody, /\/api\/quota"/, "Composer perched cat click should fetch /api/quota without refresh=1");

  // 3. Silent quota refresh locks trigger resting styles, marks data-gh-silent-quota, hides Base-UI portal & disables blur
  assert.match(lcSrc, /html:not\(\[data-gh-silent-quota="1"\]\)\s+:is\(\[data-testid="model-selector-trigger"/);
  assert.match(lcSrc, /html\[data-gh-preset="daylight"\]:not\(\[data-gh-silent-quota="1"\]\)\s+:is\(\[data-testid="model-selector-trigger"/);
  const silentStart = lcSrc.indexOf("async function refreshAntigravityQuotaSilent(opts = {})");
  const silentEnd = lcSrc.indexOf("window.__ghRefreshQuotaSilent = refreshAntigravityQuotaSilent;", silentStart);
  assert.ok(silentStart > 0 && silentEnd > silentStart);
  const silentBody = lcSrc.slice(silentStart, silentEnd);
  assert.match(silentBody, /data-gh-silent-quota-trigger/, "refreshAntigravityQuotaSilent must pin trigger resting appearance");
  assert.match(silentBody, /dataset\.ghSilentQuota = "1"/, "refreshAntigravityQuotaSilent must mark html during silent sync");
  assert.match(silentBody, /delete document\.documentElement\.dataset\.ghSilentQuota/, "refreshAntigravityQuotaSilent must clean up dataset in finally");
  assert.match(silentBody, /\[data-base-ui-portal\]/, "hideStyle must hide Base-UI portals too");
  assert.match(silentBody, /backdrop-filter: none !important/, "hideStyle must disable backdrop-filter on hidden portals to prevent compositor stutter");
});

test("gallery wallpaper uninstall reclaims 4K/2K + adapted cache, keeps preview & protects default", async (t) => {
  const port = await unusedPort(t);
  const run = isolatedCompanion(t, port, { HAKIMI_WIN_WATCHDOG: "1" });
  await run.closed;
  try { fs.unlinkSync(path.join(run.dir, ".companion-shutdown")); } catch {}

  const themeRoot = path.resolve(run.dir, "..");
  const customDir = path.join(themeRoot, "themes", "custom");
  const galleryDir = path.join(themeRoot, "themes", "gallery");
  const bellDir = path.join(galleryDir, "christmas_belltower");
  const cacheDir = path.join(run.dir, ".video-cache");
  fs.mkdirSync(customDir, { recursive: true });
  fs.mkdirSync(bellDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  // Seed default assets (must stay protected)
  const defImg = path.join(customDir, "bg.jpg");
  const defVid = path.join(customDir, "bg.mp4");
  fs.writeFileSync(defImg, Buffer.alloc(4096, 1));
  fs.writeFileSync(defVid, Buffer.alloc(120000, 2));

  // Seed downloadable gallery wallpaper assets (preview + 2K + 4K + adapted cache)
  const bellPreview = path.join(bellDir, "preview.jpg");
  const bellImg = path.join(bellDir, "bg.jpg");
  const bellVid = path.join(bellDir, "bg.mp4");
  const bellAdapted = path.join(cacheDir, "christmas_belltower-150000-12345-1920x1080-30fps.mp4");
  const defAdapted = path.join(cacheDir, "default-120000-12345-1920x1080-30fps.mp4");
  fs.writeFileSync(bellPreview, Buffer.alloc(2048, 3));
  fs.writeFileSync(bellImg, Buffer.alloc(8192, 4));
  fs.writeFileSync(bellVid, Buffer.alloc(150000, 5));
  fs.writeFileSync(bellAdapted, Buffer.alloc(70000, 6));
  fs.writeFileSync(defAdapted, Buffer.alloc(60000, 7));

  // Seed local_custom wallpaper
  const userImg = path.join(customDir, "user_bg.jpg");
  const userVid = path.join(customDir, "user_bg.mp4");
  fs.writeFileSync(userImg, Buffer.alloc(4096, 8));
  fs.writeFileSync(userVid, Buffer.alloc(90000, 9));

  fs.writeFileSync(path.join(galleryDir, "catalog.json"), JSON.stringify({
    wallpapers: [
      {
        id: "default",
        builtin: true,
        bundledImage: true,
        bundledVideo: true,
        imageRelPath: "themes/custom/bg.jpg",
        videoRelPath: "themes/custom/bg.mp4",
        previewRelPath: "themes/custom/bg.jpg",
      },
      {
        id: "christmas_belltower",
        builtin: true,
        bundledImage: false,
        bundledVideo: false,
        imageRelPath: "themes/gallery/christmas_belltower/bg.jpg",
        videoRelPath: "themes/gallery/christmas_belltower/bg.mp4",
        previewRelPath: "themes/gallery/christmas_belltower/preview.jpg",
        imageDownloadUrl: "https://github.com/hillarybeasley8876-dot/antigravity-hakimi-theme/releases/download/wallpaper-packs-v1/christmas_belltower_2k.jpg",
        videoDownloadUrl: "https://github.com/hillarybeasley8876-dot/antigravity-hakimi-theme/releases/download/wallpaper-packs-v1/christmas_belltower_4k_60fps.mp4",
      },
    ],
  }));

  const child = spawn(process.execPath, ["--import", "./guard.mjs", "loop-companion.mjs"], {
    cwd: run.dir,
    windowsHide: true,
    timeout: 15000,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...process.env,
      APPDATA: run.dir,
      LOCALAPPDATA: run.dir,
      USERPROFILE: run.dir,
      HOME: run.dir,
      HAKIMI_PORT: String(port),
      PET_HOST_MODE: "embedded",
      HAKIMI_WIN_WATCHDOG: "",
      HAKIMI_RESTART_PID: "",
    },
  });
  t.after(() => { try { child.kill(); } catch {} });
  let ready = null;
  for (let i = 0; i < 80 && !ready; i++) {
    await delay(40);
    ready = await probeCompanion(port);
  }
  assert.ok(ready, "isolated companion should start");
  const base = `http://127.0.0.1:${port}`;

  // 1. Check initial gallery payload: default is NOT uninstallable, belltower & local_custom ARE uninstallable with exact diskBytes
  const g0 = await (await fetch(`${base}/api/wallpapers`)).json();
  const defItem = g0.items.find((x) => x.id === "default");
  const bellItem = g0.items.find((x) => x.id === "christmas_belltower");
  const customItem = g0.items.find((x) => x.id === "local_custom");
  assert.equal(defItem.canUninstall, false, "Default wallpaper must never be uninstallable");
  assert.equal(bellItem.canUninstall, true, "Downloaded gallery wallpaper must be uninstallable");
  assert.equal(bellItem.diskBytes, 8192 + 150000 + 70000, "diskBytes must include 2K + 4K + adapted video cache");
  assert.equal(customItem.canUninstall, true, "local_custom must be uninstallable");

  // 2. Attempting to uninstall "default" returns HTTP 400 and leaves default files intact
  const delDefResp = await fetch(`${base}/api/wallpaper/uninstall`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "default" }),
  });
  assert.equal(delDefResp.status, 400);
  const delDefJson = await delDefResp.json();
  assert.equal(delDefJson.ok, false);
  assert.equal(delDefJson.code, "protected_default");
  assert.equal(fs.existsSync(defImg), true);
  assert.equal(fs.existsSync(defVid), true);

  // 3. Switch active wallpaper to christmas_belltower, then uninstall it -> falls back to default, deletes 4K+2K+cache, keeps preview.jpg & default cache
  await fetch(`${base}/api/wallpaper`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bgWallpaperId: "christmas_belltower" }),
  });
  const delBellResp = await fetch(`${base}/api/wallpaper/uninstall`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "christmas_belltower" }),
  });
  assert.equal(delBellResp.status, 200);
  const delBell = await delBellResp.json();
  assert.equal(delBell.ok, true);
  assert.equal(delBell.switchedToDefault, true, "Uninstalling active wallpaper must fall back to default");
  assert.equal(delBell.freedBytes, 8192 + 150000 + 70000);
  assert.equal(fs.existsSync(bellPreview), true, "Preview thumbnail must be preserved so user can re-download later");
  assert.equal(fs.existsSync(bellImg), false, "2K static file must be deleted");
  assert.equal(fs.existsSync(bellVid), false, "4K video file must be deleted");
  assert.equal(fs.existsSync(bellAdapted), false, "Adapted transcoded cache for uninstalled wallpaper must be deleted");
  assert.equal(fs.existsSync(defAdapted), true, "Other wallpapers' adapted cache must stay untouched");
  const bellAfter = delBell.gallery.items.find((x) => x.id === "christmas_belltower");
  assert.equal(bellAfter.hasImage, false);
  assert.equal(bellAfter.hasVideo, false);
  assert.equal(bellAfter.canUninstall, false);
  assert.equal(delBell.gallery.selectedId, "default");

  // 4. Uninstall local_custom -> removes user-bg.* and removes local_custom card from gallery
  const delCustomResp = await fetch(`${base}/api/wallpaper/uninstall`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "local_custom" }),
  });
  assert.equal(delCustomResp.status, 200);
  const delCustom = await delCustomResp.json();
  assert.equal(delCustom.ok, true);
  assert.equal(delCustom.freedBytes, 4096 + 90000);
  assert.equal(fs.existsSync(userImg), false);
  assert.equal(fs.existsSync(userVid), false);
  assert.equal(delCustom.gallery.items.some((x) => x.id === "local_custom"), false);

  // 5. Verify 5-language i18n keys for wallpaper uninstall
  const i18nSrc = fs.readFileSync(path.join(source, "i18n.js"), "utf8");
  const i18nCtx = { window: {} };
  vm.runInNewContext(i18nSrc, i18nCtx);
  const i18nApi = i18nCtx.window.HAKIMI_I18N;
  for (const lang of ["zh-CN", "zh-TW", "en", "ja", "ko"]) {
    for (const k of ["wp.diskUsed", "wp.uninstallBtn", "wp.uninstallConfirmBtn", "wp.uninstalledToast", "wp.uninstalledFallbackToast", "wp.uninstallFail"]) {
      const val = i18nApi.t(lang, k, { name: "Test", size: "37 MB", err: "E" });
      assert.ok(val && val !== k, `Missing i18n key ${k} for ${lang}`);
    }
  }

  child.kill();
  await once(child, "close");
});

test("Codex P1/P2 audit hardening: transcoder cancel, fallback reconcile, stream teardown, fallback trigger lock, scoped menu hide & UI confirm cleanup", async (t) => {
  // 1. P1 #1: Running transcoder job aborted/cancelled by purgeForWallpaper MUST NEVER rename output or fire onReady
  const { createWallpaperTranscoder } = await import("../gemini-loop/wallpaper-transcoder.mjs");
  const tcTmp = fs.mkdtempSync(path.join(os.tmpdir(), "hakimi-tc-cancel-"));
  t.after(() => { try { fs.rmSync(tcTmp, { recursive: true, force: true }); } catch {} });
  const cacheDir = path.join(tcTmp, ".video-cache");
  fs.mkdirSync(cacheDir, { recursive: true });
  // Build minimal valid MP4 with moov->trak->tkhd 3840x2160 + ftyp so readMp4Dimensions returns 3840x2160
  const tkhd = Buffer.alloc(92);
  tkhd.writeUInt32BE(92, 0);
  tkhd.write("tkhd", 4, "ascii");
  tkhd.writeUInt32BE(3840 * 65536, 8 + 76);
  tkhd.writeUInt32BE(2160 * 65536, 8 + 80);
  const trak = Buffer.alloc(8 + tkhd.length);
  trak.writeUInt32BE(trak.length, 0);
  trak.write("trak", 4, "ascii");
  tkhd.copy(trak, 8);
  const moov = Buffer.alloc(8 + trak.length);
  moov.writeUInt32BE(moov.length, 0);
  moov.write("moov", 4, "ascii");
  trak.copy(moov, 8);
  const ftyp = Buffer.alloc(40960);
  ftyp.writeUInt32BE(ftyp.length, 0);
  ftyp.write("ftyp", 4, "ascii");
  const fakeSrc = path.join(tcTmp, "src4k.mp4");
  fs.writeFileSync(fakeSrc, Buffer.concat([ftyp, moov]));

  let runnerStartedResolve;
  const runnerStarted = new Promise((r) => { runnerStartedResolve = r; });
  let releaseRunner;
  const runnerGate = new Promise((r) => { releaseRunner = r; });
  let onReadyCalls = 0;
  let receivedSignalAborted = false;

  const tc = createWallpaperTranscoder({
    cacheDir,
    onReady: () => { onReadyCalls += 1; },
    transcodeRunner: async ({ tmpOut, signal }) => {
      // Simulate transcoder already writing a valid MP4 tmp file right as purge hits!
      fs.writeFileSync(tmpOut, Buffer.concat([ftyp, moov]));
      runnerStartedResolve();
      await runnerGate;
      receivedSignalAborted = Boolean(signal?.aborted);
    },
  });

  const serve1 = tc.resolveVideoForServing({
    wpId: "shattered_prism",
    srcPath: fakeSrc,
    screenW: 1920,
    screenH: 1080,
    resMode: "1080p",
    triggerBackground: true,
  });
  assert.equal(serve1.pending, true);
  await runnerStarted;

  // Trigger purge WHILE transcode is mid-flight, then release the runner
  const purgePromise = tc.purgeForWallpaper("shattered_prism", { waitMs: 2000 });
  await delay(30);
  releaseRunner();
  const purgeRes = await purgePromise;
  assert.equal(receivedSignalAborted, true, "Active transcoder must receive AbortSignal abort on purge");
  assert.equal(onReadyCalls, 0, "Cancelled transcoder must NEVER invoke onReady");
  assert.equal(fs.readdirSync(cacheDir).filter((f) => f.startsWith("shattered_prism-")).length, 0, "Cancelled transcoder must NEVER leave or recreate output file");
  assert.equal((purgeRes.errors || []).length, 0);

  // 2. P1 #2/#3 + P2 #6/#8/#9: Live isolated companion test for:
  //    - active image-only wallpaper fallback reconciling bgMode="video" + perfPreset="high"
  //    - bgRotateMode auto-disabling when rotatable count drops below 2
  //    - gallery item WITHOUT dedicated previewRelPath still deleting bg.jpg honestly
  //    - active HTTP range stream torn down cleanly without failing uninstall
  const port = await unusedPort(t);
  const run = isolatedCompanion(t, port, { HAKIMI_WIN_WATCHDOG: "1" });
  await run.closed;
  try { fs.unlinkSync(path.join(run.dir, ".companion-shutdown")); } catch {}

  const themeRoot = path.resolve(run.dir, "..");
  const customDir = path.join(themeRoot, "themes", "custom");
  const galleryDir = path.join(themeRoot, "themes", "gallery");
  const imgOnlyDir = path.join(galleryDir, "img_shared_preview");
  fs.mkdirSync(customDir, { recursive: true });
  fs.mkdirSync(imgOnlyDir, { recursive: true });
  fs.writeFileSync(path.join(customDir, "bg.jpg"), Buffer.alloc(4096, 1));
  fs.writeFileSync(path.join(customDir, "bg.mp4"), Buffer.alloc(120000, 2));
  const sharedImg = path.join(imgOnlyDir, "bg.jpg");
  fs.writeFileSync(sharedImg, Buffer.alloc(16384, 5));

  fs.writeFileSync(path.join(galleryDir, "catalog.json"), JSON.stringify({
    wallpapers: [
      { id: "default", builtin: true, bundledImage: true, bundledVideo: true, imageRelPath: "themes/custom/bg.jpg", videoRelPath: "themes/custom/bg.mp4", previewRelPath: "themes/custom/bg.jpg" },
      // Intentionally omits previewRelPath so previewPath falls back to imagePath (P2 #9)
      { id: "img_shared_preview", builtin: true, bundledImage: false, bundledVideo: false, imageRelPath: "themes/gallery/img_shared_preview/bg.jpg", videoRelPath: "" },
    ],
  }));

  const child = spawn(process.execPath, ["--import", "./guard.mjs", "loop-companion.mjs"], {
    cwd: run.dir,
    windowsHide: true,
    timeout: 15000,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...process.env,
      APPDATA: run.dir,
      LOCALAPPDATA: run.dir,
      USERPROFILE: run.dir,
      HOME: run.dir,
      HAKIMI_PORT: String(port),
      PET_HOST_MODE: "embedded",
      HAKIMI_WIN_WATCHDOG: "",
      HAKIMI_RESTART_PID: "",
    },
  });
  t.after(() => { try { child.kill(); } catch {} });
  let ready = null;
  for (let i = 0; i < 80 && !ready; i++) {
    await delay(40);
    ready = await probeCompanion(port);
  }
  assert.ok(ready);
  const base = `http://127.0.0.1:${port}`;

  // Select img_shared_preview (image mode) with perfPreset=high and bgRotateMode=interval
  await fetch(`${base}/api/wallpaper`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bgWallpaperId: "img_shared_preview", bgMode: "image", bgRotateMode: "interval" }),
  });
  await fetch(`${base}/api/pet-prefs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ perfPreset: "high" }),
  });
  const hBefore = await (await fetch(`${base}/health`)).json();
  assert.equal(hBefore.bgMode, "image");
  assert.equal(hBefore.perfPreset, "high");

  // Uninstall active img_shared_preview: must delete sharedImg (P2 #9), restore bgMode="video" + perfPreset="high" (P2 #6), AND disable bgRotateMode="off"!
  const delRes = await fetch(`${base}/api/wallpaper/uninstall`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "img_shared_preview" }),
  });
  assert.equal(delRes.status, 200);
  const delJson = await delRes.json();
  assert.equal(delJson.ok, true);
  assert.equal(delJson.switchedToDefault, true);
  assert.equal(fs.existsSync(sharedImg), false, "Non-dedicated fallback previewPath must not block deleting 2K image");
  assert.equal(delJson.gallery.bgRotateMode, "off", "Auto-rotate must turn off when fewer than 2 wallpapers remain");
  const hAfter = await (await fetch(`${base}/health`)).json();
  assert.equal(hAfter.bgMode, "video", "Falling back to default under high tier must reconcile bgMode back to video");
  assert.equal(hAfter.perfPreset, "high");

  child.kill();
  await once(child, "close");

  // 3. P1 #4 & P2 #5: Non-testid fallback model trigger inline !important lock + pre-existing menu preservation
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrc, /html:not\(\[data-gh-silent-quota="1"\]\) :is\(\[data-testid="model-selector-trigger"\], button\[aria-label\^="Select model, current:"\]/);
  assert.match(lcSrc, /trigger\.style\.setProperty\(prop,\s*lockValues\[prop\],\s*"important"\)/);
  assert.match(lcSrc, /data-gh-quota-preserve/);
  assert.match(lcSrc, /normalizeFsKey/);
  assert.match(lcSrc, /wallpaperUninstallingSet/);
  assert.match(lcSrc, /closeActiveStreamsForPaths/);
  assert.match(lcSrc, /partial_unlink_failed/);

  // 4. P2 #7: pet-window.html clears wpUninstallConfirmId on panel close / tab switch & validates wpPreviewFocusId on SSE gallery removal
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const helperStart = petHtml.indexOf("    function clearWpUninstallConfirm()");
  const helperEnd = petHtml.indexOf("    function formatWpDiskSize(", helperStart);
  const applyGalStart = petHtml.indexOf("    function applyWallpaperGalleryPayload(payload)");
  const applyGalEnd = petHtml.indexOf("      if (payload.selectedId) prefs.bgWallpaperId = payload.selectedId;", applyGalStart);
  assert.ok(helperStart > 0 && helperEnd > helperStart && applyGalStart > 0 && applyGalEnd > applyGalStart);
  let clearedTimerId = 0;
  const uiCtx = vm.createContext({
    wpUninstallConfirmId: "local_custom",
    wpUninstallConfirmTimer: 42,
    wpPreviewFocusId: "local_custom",
    wpPrevDownloadingIds: new Set(),
    wallpaperGalleryState: { selectedId: "local_custom", items: [{ id: "default" }, { id: "local_custom", canUninstall: true }] },
    prefs: { bgWallpaperId: "local_custom" },
    clearTimeout: (id) => { clearedTimerId = id; },
    showBubble() {},
    tt: (k) => k,
  });
  vm.runInContext(
    petHtml.slice(helperStart, helperEnd) +
      "\n" +
      petHtml.slice(applyGalStart, applyGalEnd) +
      "\n}\napplyWallpaperGalleryPayload({ selectedId: 'default', items: [{ id: 'default', canUninstall: false }] });",
    uiCtx
  );
  assert.equal(uiCtx.wpPreviewFocusId, "", "SSE gallery removal must clear stale wpPreviewFocusId");
  assert.equal(uiCtx.wpUninstallConfirmId, "", "SSE gallery removal must clear stale wpUninstallConfirmId");
  assert.equal(clearedTimerId, 42, "Clearing confirmation must cancel pending auto-reset timer");
  assert.match(petHtml, /function setPanelOpen\(open\)[\s\S]{0,220}clearWpUninstallConfirm\(\)/);
  assert.match(petHtml, /function syncPanelOpenState\(nextOpen\)[\s\S]{0,220}clearWpUninstallConfirm\(\)/);
  assert.match(petHtml, /document\.querySelectorAll\("\.qp-tab"\)[\s\S]{0,220}clearWpUninstallConfirm\(\)/);
});

test("meme & song expansion covers 眩晕瘫坐, 大睡理论, 我要打十个, 鸡你太美, 雨爱, 希望之花, 群青 & 2026 hits across pet, chat, synth & 5 languages", () => {
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const dbSrc = fs.readFileSync(path.join(source, "dialogue-bank.js"), "utf8");
  const i18nSrc = fs.readFileSync(path.join(source, "i18n.js"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));

  const extract = (src, a, b) => {
    const s = src.indexOf(a);
    const e = src.indexOf(b, s);
    assert.ok(s >= 0 && e > s, `missing markers ${a} .. ${b}`);
    return src.slice(s, e);
  };

  const petSb = {};
  vm.runInNewContext(
    extract(petHtml, "const EASTER_EGGS = [", "const EGG_MAP =") + "\n" +
    extract(petHtml, "const SPELL_ALIASES = [", "const IS_EMBEDDED_HOST =") + "\n" +
    extract(petHtml, "const PURR_SCALE = [", "function renderTonesToWavBase64") + "\n" +
    "globalThis.OUT = { EASTER_EGGS, SPELL_ALIASES, buildSynthTones };",
    petSb
  );
  const { EASTER_EGGS, SPELL_ALIASES, buildSynthTones } = petSb.OUT;

  const i18nSb = { window: {} };
  vm.runInNewContext(i18nSrc, i18nSb);
  const I18N = i18nSb.window.HAKIMI_I18N;

  const dbSb = { window: { HAKIMI_I18N: I18N } };
  vm.runInNewContext(dbSrc, dbSb);
  const DB = dbSb.window.HAKIMI_DIALOGUE;

  const lcSb = {};
  vm.runInNewContext(
    extract(lcSrc, "const VALID_EGG_IDS = new Set([", "let lastDetectedModelFamily =") + "\n" +
    extract(lcSrc, "const AGY_SPELLS = [", "let konamiIdx =") + "\n" +
    "globalThis.OUT = { VALID_EGG_IDS, AGY_SPELLS, AGY_CN_CAMEOS, AGY_CN_MINISPELLS };",
    lcSb
  );
  const { VALID_EGG_IDS, AGY_SPELLS, AGY_CN_CAMEOS, AGY_CN_MINISPELLS } = lcSb.OUT;

  const requiredNewEggs = [
    "dizzy_slump",
    "big_sleep_theory",
    "yip_man_ten",
    "ikun_jntm",
    "rain_love",
    "flower_of_hope",
    "gunjou_blue",
    "bilibili_2026_meta",
  ];
  assert.equal(EASTER_EGGS.length, VALID_EGG_IDS.size, "EASTER_EGGS and VALID_EGG_IDS must stay in strict 1:1 sync");
  assert.ok(EASTER_EGGS.length >= 87, `expected >=87 Easter eggs (got ${EASTER_EGGS.length})`);
  assert.ok(DB.MINI_SPELLS.length >= 280, `expected >=280 MINI_SPELLS (got ${DB.MINI_SPELLS.length})`);

  const eggById = new Map(EASTER_EGGS.map((e) => [e.id, e]));
  for (const id of requiredNewEggs) {
    const egg = eggById.get(id);
    assert.ok(egg, `missing required Easter egg: ${id}`);
    assert.ok(VALID_EGG_IDS.has(id), `missing in VALID_EGG_IDS: ${id}`);
    const clipDurMs = Math.round((manifest.clips[egg.clip].duration || 6.26) * 1000);
    assert.ok(egg.fxDur <= clipDurMs, `${id} fxDur ${egg.fxDur}ms exceeds ${egg.clip} duration ${clipDurMs}ms`);
    assert.ok(buildSynthTones(egg.sfx).length >= 5, `${id} synth melody '${egg.sfx}' must produce >=5 tones`);
    for (const lang of ["en", "ja", "ko"]) {
      assert.ok(I18N.EGGS_I18N[lang][id], `missing EGGS_I18N.${lang}.${id}`);
      DB.setLang(lang);
      assert.ok(DB.pickAiCameo(id).length > 4, `missing ${lang} dialogue for ${id}`);
    }
    DB.setLang("zh-CN");
    assert.ok(DB.pickAiCameo(id).length > 4, `missing zh-CN dialogue for ${id}`);
  }

  // Verify every required Chinese keyword is wired in BOTH pet SPELL_ALIASES and Antigravity live chat watcher
  const petAliasSet = new Set(SPELL_ALIASES.map((s) => s.kw));
  const agyWatcherSet = new Set([...AGY_SPELLS, ...AGY_CN_CAMEOS].map((s) => s.kw));
  for (const kw of ["眩晕瘫坐", "大睡理论", "我要打十个", "鸡你太美", "雨爱", "希望之花", "不要停下来啊", "群青", "懂你意思"]) {
    assert.ok(petAliasSet.has(kw), `pet SPELL_ALIASES missing '${kw}'`);
    assert.ok(agyWatcherSet.has(kw), `Antigravity chat watcher missing '${kw}'`);
  }

  // Verify all 52 newly added meme songs & fresh hits exist in MINI_SPELLS, AGY_CN_MINISPELLS & EN/JA/KO i18n
  const miniMap = new Map(DB.MINI_SPELLS.map((m) => [m.kw, m]));
  const agyMiniSet = new Set(AGY_CN_MINISPELLS);
  const newMiniKws = [
    "极乐净土", "千本樱", "恋爱循环", "青鸟", "红莲华", "butterfly", "无限大", "孤勇者",
    "好运来", "爱如火", "科目三", "一笑江湖", "unravel", "打上花火", "夜驱", "向夜晚奔去", "blingbangbangborn",
    "反方向的钟", "稻香", "一路向北", "搁浅", "晴天", "七里香", "青花瓷", "兰亭序", "发如雪",
    "江南", "曹操", "修炼爱情", "可惜没如果", "不为谁而作的歌", "不为谁而作", "那些你很冒险的梦", "冒险的梦",
    "练薄肌", "你没事吧", "蓝瘦香菇", "芜湖起飞", "格局打开",
    "奥利给", "芭比q", "栓q", "yyds", "awsl", "爷青回", "好活当赏", "纯路人", "就这",
    "确实", "懂王", "疯狂打call", "电子木鱼", "功德加一", "我裂开了", "下次还敢", "发癫",
    "躺平", "摆烂", "内卷", "社恐", "显眼包", "city不city", "已购买小孩爱吃", "那我问你",
    "包的", "稳了", "寄了", "卡顿", "丝滑",
  ];
  const jayJjKws = [
    "一路向北", "搁浅", "晴天", "七里香", "青花瓷", "兰亭序", "发如雪",
    "江南", "曹操", "修炼爱情", "可惜没如果", "不为谁而作的歌", "不为谁而作", "那些你很冒险的梦", "冒险的梦",
  ];
  for (const kw of newMiniKws) {
    const ms = miniMap.get(kw);
    assert.ok(ms, `MINI_SPELLS missing '${kw}'`);
    assert.ok(agyMiniSet.has(kw), `AGY_CN_MINISPELLS missing '${kw}'`);
    if (ms.sfx) assert.ok(buildSynthTones(ms.sfx).length > 0, `MINI_SPELLS '${kw}' has empty sfx '${ms.sfx}'`);
    for (const lang of ["en", "ja", "ko"]) {
      DB.setLang(lang);
      const line = DB.pickMiniSpellLine(ms);
      assert.ok(line && !line.startsWith("✨ Spell triggered") && !line.startsWith("✨ 魔法発動") && !line.startsWith("✨ 주문 발동"), `missing ${lang} MINI_SPELLS_I18N for '${kw}'`);
      if (jayJjKws.includes(kw)) {
        const pop = DB.pickMiniSpellPopup(ms);
        assert.ok(pop && pop !== ms.popup, `missing ${lang} MINI_SPELLS_POPUPS_I18N for '${kw}'`);
      }
    }
  }
  // Verify zh-CN keeps Simplified popups while zh-TW converts accurately (擱淺 / 七里香 / 髮如雪 / 冒險的夢 / 蘭亭序)
  DB.setLang("zh-CN");
  assert.equal(DB.pickMiniSpellPopup(miniMap.get("搁浅")), "🌊 搁浅 · 读着对白♪");
  assert.equal(DB.pickMiniSpellPopup(miniMap.get("发如雪")), "❄️ 你发如雪 · 凄美了离别♪");
  assert.equal(DB.pickMiniSpellPopup(miniMap.get("那些你很冒险的梦")), "✈️ 那些你很冒险的梦♪");
  DB.setLang("zh-TW");
  assert.equal(DB.pickMiniSpellPopup(miniMap.get("搁浅")), "🌊 擱淺 · 讀著對白♪");
  assert.equal(DB.pickMiniSpellPopup(miniMap.get("七里香")), "🌸 雨下整夜 · 七里香♪");
  assert.equal(DB.pickMiniSpellPopup(miniMap.get("发如雪")), "❄️ 你髮如雪 · 淒美了離別♪");
  assert.equal(DB.pickMiniSpellPopup(miniMap.get("那些你很冒险的梦")), "✈️ 那些你很冒險的夢♪");
  assert.equal(DB.pickMiniSpellPopup(miniMap.get("不为谁而作的歌")), "🌟 夢為努力澆了水♪");
  assert.ok(DB.pickMiniSpellLine(miniMap.get("发如雪")).includes("《髮如雪》"));
  assert.ok(DB.pickMiniSpellLine(miniMap.get("七里香")).includes("《七里香》"));
  assert.ok(DB.pickMiniSpellLine(miniMap.get("搁浅")).includes("《擱淺》"));
  assert.ok(DB.pickMiniSpellLine(miniMap.get("那些你很冒险的梦")).includes("冒險的夢"));
  DB.setLang("zh-CN");
  // Verify Traditional Chinese triggers normalize cleanly to Simplified in i18n.toSimpZh and loop-companion normalizeCameoText
  const tradPairs = [
    ["擱淺", "搁浅"], ["蘭亭序", "兰亭序"], ["髮如雪", "发如雪"], ["修煉愛情", "修炼爱情"],
    ["可惜沒如果", "可惜没如果"], ["不為誰而作的歌", "不为谁而作的歌"], ["不為誰而作", "不为谁而作"],
    ["那些你很冒險的夢", "那些你很冒险的梦"], ["冒險的夢", "冒险的梦"], ["反方向的鐘", "反方向的钟"],
  ];
  for (const [trad, simp] of tradPairs) {
    assert.equal(I18N.toSimpZh(trad), simp, `toSimpZh('${trad}') must equal '${simp}'`);
  }
  const cameoNormSb = {};
  vm.runInNewContext(
    extract(lcSrc, "const CAMEO_T_SRC =", "let observedComposerEl =") + "\nglobalThis.normalizeCameoText = normalizeCameoText;",
    cameoNormSb
  );
  for (const [trad, simp] of tradPairs) {
    assert.equal(cameoNormSb.normalizeCameoText(trad), simp, `normalizeCameoText('${trad}') must normalize to '${simp}'`);
  }
  assert.match(petHtml, /I18N && typeof I18N\.toSimpZh === "function" \? I18N\.toSimpZh\(rawClean\) : rawClean/);
  assert.match(lcSrc, /const SONG_MINI_GROUP = \{[\s\S]{0,400}"不为谁而作": "buweishui", "不为谁而作的歌": "buweishui"[\s\S]{0,200}"冒险的梦": "maoxian", "那些你很冒险的梦": "maoxian"/);
  assert.match(lcSrc, /const seenKey = "mini:" \+ \(SONG_MINI_GROUP\[kw\] \|\| kw\);/);

  // Verify v4->v5 upgrade hardening (legacy 1-sheet detection, busy reschedule, pack version guard, strict esrgan10 stamp)
  const upSrc = fs.readFileSync(path.join(source, "updater.mjs"), "utf8");
  assert.match(lcSrc, /function hasLegacyPack106OnDisk\(/);
  assert.match(lcSrc, /\(dyn\.pack106Installed \|\| hasLegacyPack106OnDisk\(\)\) && !fs\.existsSync\(PACK106_HD_STAMP\)/);
  assert.match(lcSrc, /function parsePack106ArchiveVer\(/);
  assert.match(lcSrc, /if \(busyAttempt < 6\) schedulePackRefresh\(busyAttempt \+ 1, errAttempt\)/);
  assert.match(lcSrc, /if \(st\?\.stage === "error" && !fs\.existsSync\(PACK106_HD_STAMP\) && errAttempt < 2\)/);
  assert.match(upSrc, /if \(localGen >= 10 && extGen < 10\)/);
  assert.match(upSrc, /Post-install verification failed:/);

  // Verify physical dizzy_slump choreography & nap rising Zzz particles exist in pet-window.html,
  // while shaking Hakimi left/right ("dizzy") preserves the classic spinning-top gyroscope (play_top + dizzyWhirl + dizzy FX)
  assert.match(petHtml, /activeEggFx\.kind === "dizzy_slump"/);
  assert.equal(eggById.get("dizzy")?.clip, "play_top", "shake-dizzy egg must preserve classic play_top spinning-top animation");
  assert.equal(eggById.get("dizzy")?.sfx, "dizzyWhirl", "shake-dizzy egg must use dizzyWhirl sound");
  assert.equal(eggById.get("dizzy")?.fxKind, "dizzy", "shake-dizzy egg must use clean dizzy gyroscope FX, not dizzy_slump");
  assert.match(petHtml, /k === "sleep_theory"/);
  assert.match(petHtml, /k === "hope_flower"/);
  assert.match(petHtml, /k === "gunjou_blue"/);
  assert.match(petHtml, /window\.__lastNapZzzAt/);

  // Verify authentic real-MIDI 8-bit NES chiptune engine (pulse25 lead + tri8 bass + noise + WAV renderer + Peek parity + song interrupt)
  const wavSb = { btoa: (s) => Buffer.from(s, "binary").toString("base64") };
  vm.runInNewContext(
    extract(petHtml, "const PURR_SCALE = [", "function synthPlay(") +
    "\nglobalThis.OUT = { buildSynthTones, renderTonesToWavBase64, REAL_CHIP_SONGS };",
    wavSb
  );
  const chipSongs = [
    "freesiaHopeMelody", "gunjouChorusSynth", "rainLoveMelody", "ikunBeat", "kungfuGong",
    "rickrollSynth", "haruhikageMelody", "hakimiMambo", "senbonzakura8bit", "renai8bit",
    "bluebird8bit", "butterfly8bit", "gokuraku8bit", "gurenge8bit", "unravel8bit",
    "guyongzhe8bit", "yoru8bit", "uchiage8bit", "clock8bit", "daoxiang8bit",
    "haoyunlai8bit", "bbbb8bit", "airuhuo8bit", "kemusan8bit", "kaikai8bit", "nyancat8bit",
    "yiluxiangbei8bit", "geqian8bit", "qingtian8bit", "qilixiang8bit", "qinghuaci8bit",
    "lantingxu8bit", "faruxue8bit", "jiangnan8bit", "caocao8bit", "xiulian8bit",
    "kexi8bit", "buweishui8bit", "maoxian8bit",
  ];
  assert.equal(Object.keys(wavSb.OUT.REAL_CHIP_SONGS).length, chipSongs.length, `REAL_CHIP_SONGS must contain all ${chipSongs.length} audited tracks`);
  for (const sfxName of chipSongs) {
    assert.ok(wavSb.OUT.REAL_CHIP_SONGS[sfxName]?.l?.length >= 16, `REAL_CHIP_SONGS.${sfxName} must carry >=16 transcribed lead notes`);
    const tones = wavSb.OUT.buildSynthTones(sfxName);
    assert.ok(tones.length >= 28, `8-bit track '${sfxName}' should have multi-channel arrangement (got ${tones.length} events)`);
    const waves = new Set(tones.map((t) => t[4]));
    assert.ok(waves.has("pulse25"), `8-bit track '${sfxName}' must use NES 25% pulse lead`);
    assert.ok(waves.has("tri8"), `8-bit track '${sfxName}' must use 4-bit quantized NES triangle bass`);
    assert.ok(waves.has("noise"), `8-bit track '${sfxName}' must use LFSR noise percussion`);
    const maxEnd = Math.max(...tones.map((t) => t[1] + t[2]));
    const minDur = 9.4;
    assert.ok(maxEnd >= minDur && maxEnd <= 21.5, `8-bit track '${sfxName}' duration ${maxEnd.toFixed(2)}s must play a complete un-chopped chorus (${minDur}..21.5s)`);
  }
  // Verify authentic opening pitch motifs for key audited tracks so regressions cannot slip back in
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.ikunBeat.l.slice(0, 5), (n) => n[0]), [65, 65, 72, 72, 65], "ikunBeat must open with F4-F4-C5-C5-F4 ('只因你太美')");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.freesiaHopeMelody.l.slice(0, 5), (n) => n[0]), [64, 71, 69, 71, 73], "freesiaHopeMelody must open with E4-B4-A4-B4-C#5 ('希望の花')");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.kungfuGong.l.slice(0, 5), (n) => n[0]), [69, 72, 69, 72, 69], "kungfuGong must open with A4-C5-A4-C5-A4 ('男儿当自强')");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.airuhuo8bit.l.slice(0, 5), (n) => n[0]), [83, 81, 83, 81, 83], "airuhuo8bit must open with B5-A5-B5-A5-B5 ('心在跳是爱情如烈火')");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.gokuraku8bit.l.slice(0, 5), (n) => n[0]), [76, 76, 79, 79, 81], "gokuraku8bit must open with E5-E5-G5-G5-A5 (极乐净土 chorus)");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.yiluxiangbei8bit.l.slice(0, 5), (n) => n[0]), [72, 72, 79, 79, 77], "yiluxiangbei8bit must open with C5-C5-G5-G5-F5 ('我一路向北')");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.geqian8bit.l.slice(0, 5), (n) => n[0]), [69, 72, 79, 77, 70], "geqian8bit must open with A4-C5-G5-F5-Bb4 ('我只能永远读着对白')");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.qingtian8bit.l.slice(0, 5), (n) => n[0]), [71, 69, 72, 71, 71], "qingtian8bit must open with B4-A4-C5-B4-B4 ('刮风这天')");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.caocao8bit.l.slice(0, 5), (n) => n[0]), [79, 78, 76, 71, 74], "caocao8bit must open with G5-F#5-E5-B4-D5 ('东汉末年分三国')");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.jiangnan8bit.l.slice(0, 5), (n) => n[0]), [72, 74, 76, 77, 76], "jiangnan8bit must open with C5-D5-E5-F5-E5 ('不懂爱恨情愁')");
  assert.deepEqual(Array.from(wavSb.OUT.REAL_CHIP_SONGS.maoxian8bit.l.slice(0, 5), (n) => n[0]), [78, 78, 74, 71, 71], "maoxian8bit must open with F#5-F#5-D5-B4-B4 ('那些你很冒险的梦')");
  assert.equal(miniMap.get("一路向北")?.sfx, "yiluxiangbei8bit", "一路向北 must play yiluxiangbei8bit");
  assert.equal(miniMap.get("搁浅")?.sfx, "geqian8bit", "搁浅 must play geqian8bit");
  assert.equal(miniMap.get("晴天")?.sfx, "qingtian8bit", "晴天 must play qingtian8bit");
  assert.equal(miniMap.get("七里香")?.sfx, "qilixiang8bit", "七里香 must play qilixiang8bit");
  assert.equal(miniMap.get("青花瓷")?.sfx, "qinghuaci8bit", "青花瓷 must play qinghuaci8bit");
  assert.equal(miniMap.get("兰亭序")?.sfx, "lantingxu8bit", "兰亭序 must play lantingxu8bit");
  assert.equal(miniMap.get("发如雪")?.sfx, "faruxue8bit", "发如雪 must play faruxue8bit");
  assert.equal(miniMap.get("江南")?.sfx, "jiangnan8bit", "江南 must play jiangnan8bit");
  assert.equal(miniMap.get("曹操")?.sfx, "caocao8bit", "曹操 must play caocao8bit");
  assert.equal(miniMap.get("修炼爱情")?.sfx, "xiulian8bit", "修炼爱情 must play xiulian8bit");
  assert.equal(miniMap.get("可惜没如果")?.sfx, "kexi8bit", "可惜没如果 must play kexi8bit");
  assert.equal(miniMap.get("不为谁而作的歌")?.sfx, "buweishui8bit", "不为谁而作的歌 must play buweishui8bit");
  assert.equal(miniMap.get("不为谁而作")?.sfx, "buweishui8bit", "不为谁而作 alias must play buweishui8bit");
  assert.equal(miniMap.get("那些你很冒险的梦")?.sfx, "maoxian8bit", "那些你很冒险的梦 must play maoxian8bit");
  assert.equal(miniMap.get("冒险的梦")?.sfx, "maoxian8bit", "冒险的梦 alias must play maoxian8bit");
  assert.equal(miniMap.get("爱如火")?.sfx, "airuhuo8bit", "爱如火 must play airuhuo8bit, not hakimiMambo");
  assert.equal(miniMap.get("科目三")?.sfx, "kemusan8bit", "科目三 must play kemusan8bit (一笑江湖 DJ)");
  assert.equal(miniMap.get("nyancat")?.sfx, "nyancat8bit", "nyancat must play nyancat8bit");
  assert.equal(miniMap.get("跳舞")?.sfx, "konamiFanfare", "generic 跳舞 verb must not hijack active songs with hakimiMambo");
  assert.equal(eggById.get("jjk_domain")?.sfx, "kaikai8bit", "jjk_domain must play kaikai8bit (廻廻奇谭)");
  assert.equal(agyMiniSet.has("深度思考"), false, "深度思考 must not collide between AGY_CN_CAMEOS and AGY_CN_MINISPELLS");
  const sampleWav = Buffer.from(wavSb.OUT.renderTonesToWavBase64(wavSb.OUT.buildSynthTones("ikunBeat")), "base64");
  assert.equal(sampleWav.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(sampleWav.subarray(8, 12).toString("ascii"), "WAVE");
  assert.ok(sampleWav.length > 750000, "renderTonesToWavBase64 must render full 19s+ 8-bit WAV without 9.5s truncation");
  assert.match(petHtml, /if \(isSong && !forceRestart && now < activeSongUntilMs\)/, "synthPlay must guard against same-song & queued-combo song cutoffs unless forceRestart");
  assert.match(petHtml, /let inQueuedComboReaction = false;/, "scheduleComboReaction must mark queued combo callbacks to protect playing songs");
  assert.match(lcSrc, /SONG_EGG_IDS\.has\(sp\.eggId\) \? 3600 : 650/, "scanComposerCameo must prevent IME sub-keywords from restarting song eggs");
  assert.match(lcSrc, /"jjk_domain", "big_sleep_theory", "meme_2026_life"/, "SONG_EGG_IDS must cover jjk_domain & all song eggs");
  assert.match(lcSrc, /SONG_MINI_KWS\.has\(kw\) \? 3600 : 2600/, "scanComposerCameo must extend cooldown for song mini-spells");
  // Verify wallpaper long-run GPU anti-lag hardening (chat card backdrop-filter removal without paint-clipping,
  // non-destructive frame-matched D3D11 video recycle, strong-blur 1080p bounding-box cap, real MO IDs & /api/bg-blur parity)
  assert.match(lcSrc, /function resolveEffectiveAdaptiveScreen\(/);
  assert.match(lcSrc, /Math\.min\(1920 \/ w, 1080 \/ h\)/, "strong-blur auto cap must bound both width<=1920 and height<=1080");
  assert.match(lcSrc, /function recycleBgVideoIfStale\(/);
  assert.match(lcSrc, /const abortRecycle = \(\) =>/, "failed video recycle must abort cleanly without disabling live playback");
  assert.match(lcSrc, /const bgSwapTimers = new Set\(\);/);
  assert.match(lcSrc, /triggerWallpaperTransitionOrRemount\("blur-adapt", true\)/, "/api/bg-blur must trigger adaptive swap across 16px threshold");
  assert.match(lcSrc, /#gemini-hakimi-bg-layer, #gemini-hakimi-sidebar-art[\s\S]{0,180}#gh-ctx-dock, #gh-ctx-popover[\s\S]{0,80}#gh-codex-effort/, "MutationObserver must exclude actual mounted Hakimi DOM IDs");
  assert.match(lcSrc, /html\[data-gh-preset="daylight"\] \.gh-bg-ambient-el\.gh-bg-stage-incoming\s*\{\s*opacity:\s*0;\s*\}/, "daylight ambient crossfade must preserve opacity 0 incoming state");
  assert.match(lcSrc, /\[data-main-content-body\], \[data-testid="agent-response"\][\s\S]{0,520}backdrop-filter: none !important;/);
  assert.doesNotMatch(lcSrc, /\[data-main-content-body\], \[data-testid="agent-response"\][\s\S]{0,520}contain:\s*paint/, "chat .bg-card rule must not set contain:paint which could clip overflowing popovers/children");
  assert.match(petHtml, /function stopActiveSongs\(/);
  assert.match(petHtml, /osc\.onended = \(\) => \{ trackSet\.delete\(stopFn\); \};/);
  assert.match(petHtml, /clipXfade = \{ active: true, start: performance\.now\(\), duration: Math\.min\(54, Math\.max\(36, dur\)\) \};/);
  assert.match(lcSrc, /function getPeekChipPulseWave\(/);
  assert.match(lcSrc, /function stopPeekActiveSongs\(/);
  assert.match(lcSrc, /osc\.onended = \(\) => \{ peekActiveSongStops\.delete\(stopFn\); \};/);

  // Verify Rain Love × Jujutsu Kaisen crossover, Traditional/Japanese aliases & zero hard rectangular FX canvas fills
  assert.doesNotMatch(petHtml, /(?:bgFxCtx|fxCtx)\.fillRect\(\s*0\s*,\s*0\s*,\s*W\s*,\s*H\s*\)/, "pet FX overlays must never paint full-canvas fillRect(0,0,W,H) hard window edges");
  assert.match(petHtml, /const drawSoftRadialWash = \(ctx, cx, cy, rx, ry, stops\) =>/);
  assert.match(petHtml, /body:not\(\.side-docked\) #bg-fx-canvas/);
  const petAliasMap = new Map(SPELL_ALIASES.map((s) => [s.kw, s.eggId]));
  const agyCameoMap = new Map(AGY_CN_CAMEOS.map((s) => [s.kw, s.eggId]));
  assert.ok(petAliasMap.get("怀玉玉折") === "rain_love" && agyCameoMap.get("怀玉玉折") === "rain_love", "rain_love must trigger on JJK Hidden Inventory keywords");
  assert.ok(petAliasMap.get("廻廻奇譚") === "jjk_domain" && agyCameoMap.get("廻廻奇譚") === "jjk_domain", "jjk_domain must support Japanese kanji 廻廻奇譚");
  assert.ok(petAliasMap.get("男兒當自強") === "yip_man_ten" && agyCameoMap.get("男兒當自強") === "yip_man_ten", "yip_man_ten must support Traditional Chinese 男兒當自強");
  assert.ok(petAliasMap.get("將軍令") === "yip_man_ten" && agyCameoMap.get("將軍令") === "yip_man_ten", "yip_man_ten must support Traditional Chinese 將軍令");
  assert.equal(eggById.get("rain_love")?.kwClips?.["一滴滴清晰"], "play_flute");
  assert.match(DB.pickAiCameo("rain_love", "雨爱"), /咒术回战|虚式|怀玉/);
  DB.setLang("ja");
  assert.match(DB.pickMiniSpellLine(miniMap.get("nyancat")), /Nyan|ポップタルト/);
  assert.match(DB.pickMiniSpellPopup(miniMap.get("科目三")), /科目三ステップ/);
  DB.setLang("ko");
  assert.match(DB.pickMiniSpellLine(miniMap.get("nyancat")), /Nyan|냥캣/);
  DB.setLang("zh-CN");
});

test("enlarged floating pat-quota popup (Gemini-only default + Full toggle), sleek #quota-pill, and auto-scrolling long meme bubbles work end-to-end", async (t) => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");

  // 1) Inline <script> in pet-window.html compiles cleanly without syntax errors
  const scriptBlocks = [...petHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scriptBlocks.length >= 1, "pet-window.html must contain main inline script");
  for (const [, code] of scriptBlocks) {
    new vm.Script(code, { filename: "pet-window-inline.js" });
  }

  // 2) #quota-pill stays sleek/compact (no bulky tile card) while floating pat-quota popup above Hakimi is enlarged & outlined
  assert.doesNotMatch(petHtml, /id="quota-cards"/, "bulky multi-tile #quota-cards grid must remain reverted");
  assert.doesNotMatch(petHtml, /#quota-pill \.q-tile-pct/, "bulky .q-tile card rules must remain reverted");
  assert.match(petHtml, /<button id="quota-pill" type="button"/);
  assert.match(petHtml, /function buildQuotaViewSummary\(data\)/);
  assert.match(petHtml, /function spawnQuotaFloatingPopup\(data, W, H\)/);
  assert.match(petHtml, /Math\.max\(12\.5,\s*Math\.min\(14,\s*W \* 0\.033\)\)/);
  assert.match(petHtml, /holdFrames:\s*68/);
  assert.match(petHtml, /replaceTag:\s*"quota"/);
  assert.match(petHtml, /fxCtx\.strokeText\(/);
  assert.match(petHtml, /data-quota-mode="gemini"/);
  assert.match(petHtml, /data-quota-mode="all"/);
  assert.match(petHtml, /quotaPill\.addEventListener\("pointerenter"/);
  assert.match(petHtml, /quotaPill\.addEventListener\("pointerleave"/);

  // 3) Auto-scrolling bubbles on BOTH desktop pet (#pet-bubble) & composer peek (.gh-peek-bubble / PEEK_TOAST_ID)
  assert.doesNotMatch(petHtml, /#bubble-text\s*\{[^}]*-webkit-line-clamp\s*:/, "#bubble-text must not hard-clamp long meme lines with -webkit-line-clamp");
  assert.match(petHtml, /id="bubble-track"/);
  assert.match(petHtml, /showBubble\._scrollRaf = requestAnimationFrame\(/);
  assert.match(petHtml, /bubbleTrackEl\.style\.transform = `translate3d\(0, \$\{-overflow\}px, 0\)`/);
  assert.match(lcSrc, /function setPeekBubbleTextWithScroll\(/);
  assert.match(lcSrc, /\.gh-bub-vp\.gh-bub-scrolling/);
  assert.match(lcSrc, /clearPeekBubbleScroll\(\);/);

  // 4) All tracked sprite sheets match manifest.json pixel geometry (prevents row-split double-pet & deprecated _1.webp regressions)
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const readWebpDims = (filePath) => {
    const buf = fs.readFileSync(filePath);
    assert.equal(buf.toString("ascii", 0, 4), "RIFF", `Invalid RIFF header: ${filePath}`);
    assert.equal(buf.toString("ascii", 8, 12), "WEBP", `Invalid WEBP header: ${filePath}`);
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8X") {
      return { width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)), height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)) };
    }
    if (chunk === "VP8L") {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8 ") {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    throw new Error(`Unsupported WebP chunk ${chunk} in ${filePath}`);
  };
  for (const [clipName, expFiles, expCols, expRows, expFw, expFh] of [
    ["act_code", ["act_code_0.webp"], 9, 8, 450, 300],
    ["act_spin", ["act_spin_0.webp"], 8, 9, 600, 400],
    ["play_magic_flower", ["play_magic_flower_0.webp"], 9, 8, 450, 300],
    ["sea_fu", ["sea_fu_0.webp"], 9, 8, 450, 300],
  ]) {
    const meta = manifest.clips[clipName];
    assert.deepEqual(meta.files, expFiles, `${clipName} must reference only studio-rebuilt single sheet`);
    assert.equal(meta.cols, expCols);
    assert.equal(meta.rows, expRows);
    assert.equal(meta.frameW, expFw);
    assert.equal(meta.frameH, expFh);
    assert.equal(meta.framesPerSheet, 72);
    const dims = readWebpDims(path.join(source, "sheets", expFiles[0]));
    assert.deepEqual(dims, { width: expCols * expFw, height: expRows * expFh }, `${clipName} pixel size must match manifest grid`);
  }
  const onDiskSheets = fs.readdirSync(path.join(source, "sheets"))
    .filter((f) => f.endsWith(".webp") && f !== "side_peek.webp");
  assert.ok(onDiskSheets.length >= 34, "sheets directory must contain tracked WebP sheets");
  for (const baseName of onDiskSheets) {
    const clipName = baseName.replace(/_[01]\.webp$/, "");
    const meta = manifest.clips[clipName];
    assert.ok(meta, `Sheet ${baseName} must exist in manifest.json`);
    const cols = meta.cols || manifest.cols;
    const rows = meta.rows || manifest.rows;
    const fw = meta.frameW || manifest.frameW;
    const fh = meta.frameH || manifest.frameH;
    const dims = readWebpDims(path.join(source, "sheets", baseName));
    assert.deepEqual(dims, { width: cols * fw, height: rows * fh }, `Sheet ${baseName} dims must match manifest ${cols}x${rows}@${fw}x${fh}`);
  }
  // Defensive runtime grid guard + updater studio-clip protection
  assert.match(petHtml, /const resolveSheetFrameGrid = \(bmp, cols, rows, fw, fh\) =>/);
  const upSrc = fs.readFileSync(path.join(source, "updater.mjs"), "utf8");
  assert.match(upSrc, /const BUNDLED_STUDIO_CLIPS = new Set\(\["act_code", "act_spin", "play_magic_flower", "sea_fu"\]\)/);

  for (const lang of i18n.SUPPORTED_LANGS) {
    for (const key of [
      "set.quotaDisplayLabel",
      "set.quotaDisplayGemini",
      "set.quotaDisplayAll",
      "quotaSrv.weekly",
      "set.quotaWinWeekly",
      "set.quotaWin5h",
      "toast.quotaModeGemini",
      "toast.quotaModeAll",
    ]) {
      const val = i18n.t(lang, key);
      assert.ok(typeof val === "string" && val.length > 0 && val !== key, `Missing i18n key ${key} for ${lang}`);
    }
  }

  // 4) Live isolated companion HTTP test: default quotaDisplayMode="all" shows BOTH Gemini & Claude/GPT (reflecting active Claude model),
  //    and switching to "gemini" filters headline/tapSummary to Gemini while keeping full models array intact.
  const { run, base, health } = await readyCompanion(t, await unusedPort(t));
  assert.equal(health.quotaDisplayMode, "all");

  // Seed both Gemini & Claude/GPT quota buckets via /api/quota-snapshot
  const snapRes = await fetch(`${base}/api/quota-snapshot`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      activeModel: "Claude Opus 5.5",
      planName: "Google AI Ultra",
      models: [
        { name: "Gemini · 周额度", group: "Gemini", window: "weekly", pct: 90, reset: "4天13小时后刷新" },
        { name: "Gemini · 5h额度", group: "Gemini", window: "5h", pct: 97, reset: "4小时7分后刷新" },
        { name: "Claude/GPT · 周额度", group: "Claude/GPT", window: "weekly", pct: 45, reset: "6天17小时后刷新" },
        { name: "Claude/GPT · 5h额度", group: "Claude/GPT", window: "5h", pct: 60, reset: "4小时14分后刷新" },
      ],
    }),
  });
  assert.equal(snapRes.status, 200);

  // Default mode ("all"): shows BOTH models with active Claude/GPT FIRST on headline, exclusive Claude/GPT on tapSummary, and Claude remainingPct (45%)
  const qAll = await (await fetch(`${base}/api/quota`)).json();
  assert.equal(qAll.quotaDisplayMode, "all");
  assert.equal(qAll.remainingPct, 45, "default full mode with Claude active must reflect Claude remainingPct");
  assert.match(qAll.headline, /^Claude\/GPT 周 45% · 5h 60% \| Gemini 周 90% · 5h 97%$/);
  assert.equal(qAll.tapSummary, "⚡ Claude/GPT 周 45% · 5h 60%");
  assert.equal(qAll.models.length, 4, "models array must stay complete for instant mode switching");

  // Invalid mode rejected safely (stays at default "all")
  await fetch(`${base}/api/pet-prefs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quotaDisplayMode: "invalid-mode" }),
  });
  assert.equal((await (await fetch(`${base}/health`)).json()).quotaDisplayMode, "all");

  // Optional switch to "gemini" -> persists & filters headline/tapSummary to Gemini only
  const pGem = await (await fetch(`${base}/api/pet-prefs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ quotaDisplayMode: "gemini" }),
  })).json();
  assert.equal(pGem.quotaDisplayMode, "gemini");
  assert.equal((await (await fetch(`${base}/health`)).json()).quotaDisplayMode, "gemini");

  const qGem = await (await fetch(`${base}/api/quota`)).json();
  assert.equal(qGem.quotaDisplayMode, "gemini");
  assert.equal(qGem.remainingPct, 90);
  assert.match(qGem.headline, /Gemini/);
  assert.doesNotMatch(qGem.headline, /Claude\/GPT/);
  assert.match(qGem.tapSummary, /Gemini.*90%.*97%/);
  assert.doesNotMatch(qGem.tapSummary, /Claude\/GPT/);
  assert.equal(qGem.models.length, 4);
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("quota summaries agree with the live quota and preference events in every language", async t => {
  const { run, base } = await readyCompanion(t, await unusedPort(t));
  const post = async (endpoint, payload) => {
    const response = await fetch(base + "/api/" + endpoint, { method: "POST", body: JSON.stringify(payload) });
    assert.equal(response.status, 200);
    return response.json();
  };
  const events = await fetch(base + "/api/events", { signal: AbortSignal.timeout(10000) });
  const models = [
    { name: "Claude/GPT · 5h额度", group: "Claude/GPT", window: "5h", pct: 17, reset: "4小时7分后刷新" },
    { name: "Gemini · 周额度", group: "Gemini", window: "weekly", pct: 93, reset: "3天2小时后刷新" },
    { name: "Claude/GPT · 周额度", window: "weekly", pct: null },
    { name: "Gemini · 5h额度", window: "5h", pct: "" },
    { name: "Gemini · 5h额度", window: "5h", pct: false },
  ];
  await post("quota-snapshot", { activeModel: "Gemini Pro", credits: "321", models });
  const weekly = ["周", "週", "Weekly", "週間", "주간"];
  const reset = ["3天2小时后刷新", "3天2小時後重設", "Resets in 3d 2h", "3日2時間後に更新", "3일 2시간 후 초기화"];
  const html = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const prefs = {};
  const summarize = vm.runInNewContext(html.slice(html.indexOf("function getQuotaDisplayMode("), html.indexOf("function spawnQuotaFloatingPopup(")) +
    "\nbuildQuotaViewSummary", { prefs, I18N: i18n, curLang: () => prefs.language, tt: (key, vars) => i18n.t(prefs.language, key, vars) });
  for (const [index, lang] of i18n.SUPPORTED_LANGS.entries()) {
    for (const mode of ["gemini", "all"]) {
      Object.assign(prefs, { language: lang, quotaDisplayMode: mode });
      await post("pet-prefs", prefs);
      const data = await (await fetch(base + "/api/quota")).json();
      const head = `Gemini ${weekly[index]} 93%` + (mode === "all" ? " | Claude/GPT 5h 17%" : "");
      assert.equal(data.headline, head);
      assert.equal(data.tapSummary, `⚡ Gemini ${weekly[index]} 93%`);
      assert.equal(data.remainingPct, 93, "never mix windows of different providers");
      assert.equal(data.models.length, 2);
      assert.equal(data.subline, weekly[index] + " " + reset[index] + " · AI Credits 321");
      const view = summarize(data);
      assert.equal(view.headline, data.headline);
      assert.equal(view.pct, data.remainingPct);
      assert.equal(view.subline, data.subline);
      assert.equal(view.tapLines.join(" | "), data.tapSummary);
      assert.equal(view.tapLines.length, 1);
      if (index >= 2) assert.doesNotMatch(JSON.stringify(data.models), /[额額]度|后刷新/);
      prefs.quotaDisplayMode = "gemini";
      assert.doesNotMatch(summarize(data).headline, /Claude/);
      assert.equal(summarize(null).headline, i18n.t(lang, "set.quotaTitle"));
      assert.equal(summarize({ source: "manual", remainingPct: 0, models }).tapLines[0], i18n.t(lang, "toast.quotaTapRemain", { n: 0 }));
    }
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(run.dir, "prefs.json"))).quotaDisplayMode, "all");
  let stream = "";
  for await (const chunk of events.body.pipeThrough(new TextDecoderStream())) {
    stream += chunk;
    if (/event: quota\ndata: .*"quotaDisplayMode":"all".*주간.*\n\n/.test(stream)) break;
  }
  assert.match(stream, /event: prefs\ndata: .*"quotaDisplayMode":"all"/);
  assert.match(stream, /event: quota\ndata: .*Gemini 주간 93% \| Claude\/GPT 5h 17%/);
  // Switching activeModel to Claude immediately puts Claude/GPT first in headline & exclusive on tapSummary,
  // while an unfocused Gemini window's passive tick must not overwrite the focused Claude window.
  await post("pet-prefs", { language: "zh-CN", quotaDisplayMode: "all" });
  const switchedClaude = await post("quota-snapshot", {
    activeModel: "Claude Opus 5.5 (High)",
    windowId: "win-claude",
    focused: true,
    modelChanged: true,
    models,
  });
  assert.equal(switchedClaude.quota.headline, "Claude/GPT 5h 17% | Gemini 周 93%");
  assert.equal(switchedClaude.quota.tapSummary, "⚡ Claude/GPT 5h 17%");
  assert.equal(switchedClaude.quota.remainingPct, 17);
  assert.match(switchedClaude.quota.subline, /5h 4小时7分后刷新/);
  // Unfocused background Gemini window posts a passive tick -> Claude remains active!
  await post("quota-snapshot", { activeModel: "Gemini Neon Extra High", windowId: "win-gem", focused: false, modelChanged: false });
  const stillClaude = await (await fetch(base + "/api/quota")).json();
  assert.equal(stillClaude.activeModel, "Claude Opus 5.5 (High)");
  assert.equal(stillClaude.tapSummary, "⚡ Claude/GPT 5h 17%");
  // Focusing the Gemini window switches back to Gemini, and Orchestrator (Neon) maps to Gemini.
  await post("quota-snapshot", { activeModel: "Orchestrator (Neon)", windowId: "win-gem", focused: true });
  const backGem = await (await fetch(base + "/api/quota")).json();
  assert.equal(backGem.headline, "Gemini 周 93% | Claude/GPT 5h 17%");
  assert.equal(backGem.tapSummary, "⚡ Gemini 周 93%");
  // Explicit "gemini" mode still pins to Gemini even when activeModel is Claude.
  assert.equal(i18n.summarizeQuotaModels("zh-CN", {
    activeModel: "Claude Opus 5.5 (High)", models,
  }, "gemini").tapSummary, "⚡ Gemini 周 93%");
  const onlyClaude = await post("quota-snapshot", { activeModel: "Claude", focused: true, models: [
    { name: "Claude/GPT · 周额度", window: "weekly", pct: 2, resetEpochSec: Math.floor(Date.now() / 1000) - 1 },
  ] });
  assert.equal(onlyClaude.quota.remainingPct, 100);
  assert.equal(onlyClaude.quota.models[0].reset, "");
  assert.equal(onlyClaude.quota.tapSummary, "⚡ Claude/GPT 周 100%");
  assert.equal(i18n.formatQuotaReset("en", "", 120, 0), "Resets in 2m");
  assert.equal(i18n.formatQuotaReset("ko", "即将刷新"), "곧 초기화");
  assert.equal(i18n.summarizeQuotaModels("en", {
    models: [{ name: "Gemini", window: "weekly", pct: 1, resetEpochSec: 100 }],
  }, "gemini").remainingPct, 100);
});

test("pat popup fits the FX canvas, wakes idle rendering with particles off, and tracks the compact pill", async () => {
  const html = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.doesNotMatch(html, /quota-mode-btn|quota-cards|quotaModeBtn|quotaCardsEl|\.q-tile|\.q-mode-btn/);
  assert.match(html, /#quota-head\s*\{[^}]*text-overflow:\s*ellipsis/);
  assert.match(html, /#pet-stage:has\(#quota-pill.show\) #pet-bubble\s*\{\s*top: 3px/);
  assert.match(html, /prefs\.perfAuraParticles === "off" \? "none" : effAuraLoop;\s*renderFx\(now, activeAuraLoop\)/);
  assert.match(html, /escapeHtmlText\(m\.reset \|\| tt\(m\.pct >= 100/);
  for (const field of ["m.name", "q.headline", "q.subline"]) assert.ok(html.includes("escapeHtmlText(" + field));
  const part = (start, end) => {
    const a = html.indexOf(start), b = html.indexOf(end, a);
    assert.ok(a >= 0 && b > a, start);
    return html.slice(a, b);
  };
  const timers = new Map(), events = {}, writes = [], pending = [], shown = new Set();
  const quotaPill = {
    classList: { add: k => shown.add(k), remove: k => shown.delete(k), contains: k => shown.has(k) },
    dataset: {}, addEventListener: (type, cb) => { events[type] = cb; },
  };
  const draws = [];
  const prefs = { language: "en", quotaDisplayMode: "all", perfAuraParticles: "off", sizePx: 180 };
  const env = {
    BASE: "", prefs, I18N: i18n, IS_PANEL_VIEW: false, panelOpen: false, DB: null, dragging: false, napUntil: 0, manifest: null,
    curLang: () => prefs.language, tt: (key, vars) => i18n.t(prefs.language, key, vars),
    document: { documentElement: { dataset: { ghPreset: "daylight" } } },
    bgFxCtx: {}, fxCtx: {
      clearRect() {}, save() {}, restore() {},
      strokeText(...args) { draws.push(["stroke", this.strokeStyle, ...args]); },
      fillText(...args) { draws.push(["fill", this.fillStyle, ...args]); },
    },
    mode: "rest", pomoEndAt: 0, activeEggFx: {}, wandMode: false, wandTrail: [], particles: [],
    floatingTexts: [], thrownTreat: null, shockwaves: [], viewW: 270, viewH: 180,
    canvasBox: {}, sideDockState: { edge: "" }, quotaPill, quotaHeadEl: {}, quotaSubEl: { style: {} }, quotaBarFill: { style: {} },
    isRenderPaused: () => false, wakes: 0, wakeLoopNow() { env.wakes++; },
    setTimeout: (fn, ms) => { timers.set(fn, ms); return fn; }, clearTimeout: fn => timers.delete(fn),
    fetch: url => new Promise(resolve => pending.push({ url, send: value => resolve({ ok: true, json: async () => value }) })),
    qpBody: { querySelectorAll: () => ["gemini", "all"].map(quotaMode => ({
      dataset: { quotaMode }, addEventListener: (_, handler) => { events[quotaMode] = handler; },
    })) },
    savePrefsPatch: patch => { writes.push(patch.quotaDisplayMode); Object.assign(prefs, patch); },
    showBubble() {}, renderQuickPanel() {}, synthPlay() {}, pillSuppressClickUntil: 0,
  };
  const api = vm.runInNewContext([
    part("let quotaInfo = null;", "    prefs = {"),
    part("function spawnTextPopup(", "function spawnShockwave("),
    part("let backFxDirty", "function syncCanvasSize"),
    part('quotaPill.addEventListener("pointerenter"', 'document.getElementById("btn-feed").addEventListener'),
    part('qpBody.querySelectorAll("[data-quota-mode]")', 'qpBody.querySelectorAll("[data-lang]")'),
    "({ renderFx, showQuotaOnPat, spawnQuotaFloatingPopup, refreshVisibleQuota, renderQuotaPill })",
  ].join("\n"), env);
  const data = {
    source: "antigravity", activeModel: "Claude", remainingPct: 15, headline: "old headline",
    models: [{ group: "Gemini", window: "weekly", pct: 88 }, { group: "Claude/GPT", window: "5h", pct: 15 }],
  };
  for (const h of [180, 200, 240, 280, 340]) {
    for (const edge of ["", "left", "right"]) {
      env.sideDockState.edge = edge;
      const w = 1.5 * h;
      const ft = api.spawnQuotaFloatingPopup(data, w, h);
      assert.ok(ft.fontSize >= 12.5 && ft.fontSize <= 14);
      assert.equal(ft.lines.length, 1);
      assert.equal(ft.lines[0], "⚡ Claude/GPT 5h 15%");
      assert.ok(ft.minY - ft.fontSize / 2 >= 2);
      assert.ok(ft.y + ft.fontSize / 2 + 2 <= h * 0.22, h);
      assert.ok(ft.x - ft.maxWidth / 2 >= (edge === "left" ? 0.286 * w : 0));
      assert.ok(ft.x + ft.maxWidth / 2 <= w * (edge === "right" ? 0.714 : 1));
      assert.equal(env.floatingTexts.length, 1);
    }
  }
  env.sideDockState.edge = "";
  const first = api.showQuotaOnPat();
  const latest = api.showQuotaOnPat();
  assert.equal(pending[0].url, "/api/quota");
  pending[1].send(data);
  await latest;
  pending[0].send({ source: "manual", remainingPct: 3 });
  await first;
  assert.equal(env.quotaBarFill.style.width, "15%");
  assert.equal(env.quotaHeadEl.textContent, "Claude/GPT 5h 15% | Gemini Weekly 88%");
  assert.equal(quotaPill.dataset.level, "low");
  assert.equal(env.floatingTexts.length, 1);
  assert.ok(env.wakes > 0);
  api.renderFx(16, "none");
  assert.equal(draws.length, 2);
  assert.match(draws[0][1], /255, 255, 255/);
  assert.deepEqual(draws[1].slice(0, 3), ["fill", "#b31136", "⚡ Claude/GPT 5h 15%"]);
  assert.equal(env.fxCtx.textBaseline, "middle");
  events.pointerenter();
  assert.equal(timers.size, 0);
  events.gemini();
  assert.equal(env.quotaBarFill.style.width, "88%");
  assert.equal(env.floatingTexts[0].lines.length, 1);
  assert.equal(env.floatingTexts[0].lines[0], "⚡ Gemini Weekly 88%");
  assert.deepEqual(writes, ["gemini"]);
  events.pointerleave();
  assert.deepEqual([...timers.values()], [2200]);
  prefs.language = "ko";
  env.document.documentElement.dataset.ghPreset = "crystal";
  api.refreshVisibleQuota();
  assert.deepEqual([...timers.values()], [2200]);
  assert.equal(env.quotaHeadEl.textContent, "Gemini 주간 88%");
  assert.equal(env.floatingTexts[0].color, "#6ee7b7");
  api.spawnQuotaFloatingPopup({ source: "session" }, 270, 180);
  assert.equal(env.floatingTexts.length, 0, "a session-only response must clear the previous percentage");
  events.click({ stopPropagation() {} });
  assert.equal(pending[2].url, "/api/quota?refresh=1");
  pending[2].send(data);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(env.floatingTexts.length, 1);
  for (let i = 2; i <= 65; i++) api.renderFx(i * 16.67, "none");
  assert.equal(env.floatingTexts[0].alpha, 1);
  for (let i = 66; i <= 210; i++) api.renderFx(i * 16.67, "none");
  assert.equal(env.floatingTexts.length, 0);
  const wakes = env.wakes;
  env.isRenderPaused = () => true;
  api.spawnQuotaFloatingPopup(data, 360, 240);
  assert.equal(env.wakes, wakes);
  assert.equal(env.floatingTexts.length, 0);
  [...timers.keys()][0]();
  assert.equal(shown.has("show"), false);
});

// Small stored ZIP fixtures exercise the platform extractor without third-party tools.
async function packTestZip(files) {
  const { crc32 } = await import("node:zlib");
  let offset = 0;
  const data = [], directory = [];
  for (const [name, bytes] of Object.entries(files)) {
    const header = Buffer.alloc(30), central = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(bytes), 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(name.length, 26);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    header.copy(central, 6, 4);
    central.writeUInt32LE(offset, 42);
    data.push(header, Buffer.from(name), bytes);
    directory.push(central, Buffer.from(name));
    offset += header.length + name.length + bytes.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...data, ...directory, end]);
}

function offlineStudioRequests(t, reply) {
  const oldProxy = process.env.NO_PROXY;
  process.env.NO_PROXY = "*";
  t.after(() => {
    if (oldProxy === undefined) delete process.env.NO_PROXY;
    else process.env.NO_PROXY = oldProxy;
  });
  t.mock.method(https, "get", (url, _opts, cb) => {
    const bytes = reply(url.pathname);
    assert.ok(Buffer.isBuffer(bytes), "Unexpected request: " + url.pathname);
    const res = Object.assign(Readable.from([bytes]), { statusCode: 200, complete: true, headers: {} });
    queueMicrotask(() => cb(res));
    return Object.assign(new EventEmitter(), { setTimeout() {} });
  });
}

test("v5 pack validates the effective catalog, repairs stale studio blobs before publishing and preserves calibrated metadata", async t => {
  const { installPack106FromUrl } = await import("../gemini-loop/updater.mjs");
  const sheetsDir = temporary(t);
  const file = name => path.join(sheetsDir, name);
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json")));
  const manifestFile = file("manifest.json");
  const stamp = file(".pack106-esrgan10.stamp");
  const studio = ["act_code", "act_spin", "play_magic_flower", "sea_fu"];
  const bundled = [...studio, "move_run", "move_crab"];
  const originals = {};
  for (const name of bundled) {
    for (const fn of manifest.clips[name].files) {
      originals[fn] = fs.readFileSync(path.join(source, "sheets", fn));
      fs.writeFileSync(file(fn), originals[fn]);
    }
  }
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  // VP8X headers stand in for the 3600x2400 (6x6) archive grids.
  const legacy = Buffer.alloc(8192);
  legacy.write("RIFF");
  legacy.writeUInt32LE(legacy.length - 8, 4);
  legacy.write("WEBPVP8X", 8);
  legacy.writeUInt32LE(10, 16);
  legacy.writeUIntLE(3599, 24, 3);
  legacy.writeUIntLE(2399, 27, 3);
  const clips = {}, archive = {};
  for (const [name, meta] of Object.entries(manifest.clips)) {
    if (meta.pack !== "ext106") continue;
    const files = [name + "_0.webp", name + "_1.webp"];
    clips[name] = { ...manifest.clips.act_hum, files, renderScale: 9, renderOffsetY: 9, ver: "v2" };
    for (const fn of files) archive["sheets/" + fn] = legacy;
  }
  const zipped = () => packTestZip({
    ...archive, "expansion-manifest.json": Buffer.from(JSON.stringify({ layoutVersion: manifest.layoutVersion, clips })),
  });
  let zip = await zipped();
  const repairs = [];
  let badBlob = false;
  offlineStudioRequests(t, url => {
    if (url.endsWith(".zip")) return zip;
    const fn = path.posix.basename(url);
    repairs.push(fn);
    return badBlob ? Buffer.alloc(originals[fn].length) : originals[fn];
  });
  const install = () => installPack106FromUrl({
    sheetsDir, packUrl: "https://github.com/" + DEFAULT_REPO + "/releases/download/wallpaper-packs-v1/antigravity-hakimi-106-pack-v5.zip",
  });
  assert.equal((await install()).copied, 168);
  assert.deepEqual(repairs, []);
  assert.equal(fs.readFileSync(manifestFile, "utf8"), JSON.stringify(manifest));
  assert.ok(fs.existsSync(stamp));
  for (const [fn, data] of Object.entries(originals)) assert.ok(fs.readFileSync(file(fn)).equals(data), fn);

  // A pack may omit protected sheets. A damaged local file must never be
  // mistaken for an original, even with a plausible header and byte count.
  for (const name of bundled) {
    for (const fn of clips[name].files) delete archive["sheets/" + fn];
    delete clips[name];
  }
  zip = await zipped();
  for (const name of studio) fs.writeFileSync(file(name + "_1.webp"), legacy);
  fs.writeFileSync(file("act_code_0.webp"), legacy);
  fs.unlinkSync(file("act_spin_0.webp"));
  const damaged = Buffer.from(originals["sea_fu_0.webp"]);
  damaged[damaged.length - 1] ^= 1;
  fs.writeFileSync(file("sea_fu_0.webp"), damaged);
  const stale = structuredClone(manifest);
  stale.clips.play_magic_flower = { ...clips.act_hum, files: ["play_magic_flower_0.webp", "play_magic_flower_1.webp"] };
  fs.writeFileSync(manifestFile, JSON.stringify(stale));
  fs.unlinkSync(stamp);
  badBlob = true;
  await assert.rejects(install(), /Git blob mismatch/);
  assert.equal(fs.readFileSync(manifestFile, "utf8"), JSON.stringify(stale));
  assert.ok(fs.existsSync(file("act_code_1.webp")) && !fs.existsSync(stamp));
  repairs.length = 0;
  badBlob = false;
  assert.equal((await install()).copied, 171);
  assert.deepEqual(repairs.sort(), ["act_code_0.webp", "act_spin_0.webp", "sea_fu_0.webp"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(manifestFile)), manifest);
  assert.ok(fs.existsSync(stamp));
  for (const name of studio) assert.ok(!fs.existsSync(file(name + "_1.webp")));
  for (const [fn, data] of Object.entries(originals)) assert.ok(fs.readFileSync(file(fn)).equals(data), fn);

  delete archive["sheets/act_hum_1.webp"];
  zip = await zipped();
  await assert.rejects(install(), /missing 1 expected sheets/);
  archive["sheets/act_hum_1.webp"] = originals["act_code_0.webp"];
  zip = await zipped();
  await assert.rejects(install(), /Invalid expansion WebP grid/);
  clips.act_hum.files[1] = "act_code_0.webp";
  zip = await zipped();
  await assert.rejects(install(), /Invalid expansion file entry/);
});

test("dev.5/6 local overwrites of unchanged studio blobs are restored by both tree delta and branch ZIP", async t => {
  const root = temporary(t);
  const dir = path.join(root, "gemini-loop", "sheets");
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(root, "themes", "custom"), { recursive: true });
  for (const ext of ["jpg", "mp4"]) fs.writeFileSync(path.join(root, "themes", "custom", "bg." + ext), ext);
  const files = {};
  for (const name of ["manifest.json", "act_code_0.webp", "act_spin_0.webp", "play_magic_flower_0.webp", "sea_fu_0.webp"]) {
    files["gemini-loop/sheets/" + name] = fs.readFileSync(path.join(source, "sheets", name));
  }
  const zipped = await packTestZip({ ...files, "gemini-loop/loop-companion.mjs": Buffer.from("export default true;") });
  const partial = await packTestZip({
    "loop-companion.mjs": Buffer.from("export default true;"),
    "sheets/manifest.json": files["gemini-loop/sheets/manifest.json"],
  });
  const commit = "d".repeat(40);
  const tree = Object.entries(files).map(([name, bytes]) => ({
    type: "blob", path: name, size: bytes.length,
    sha: createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex"),
  }));
  const downloads = [];
  offlineStudioRequests(t, p => {
    if (p.endsWith("/code.zip")) return partial;
    if (p.endsWith("/info/refs")) return Buffer.from(commit + " refs/heads/dev\n");
    if (p.endsWith("/git/trees/" + commit)) return Buffer.from(JSON.stringify({ tree }));
    if (p.endsWith(".zip")) return zipped;
    const rel = p.split("/" + commit + "/")[1];
    downloads.push(rel);
    return files[rel];
  });
  const opts = { branch: "dev", targetRoot: root, zipUrl: "https://github.com/" + DEFAULT_REPO + "/archive/refs/heads/dev.zip" };
  for (const method of ["delta", "branch-zip"]) {
    for (const [name, bytes] of Object.entries(files)) {
      fs.writeFileSync(path.join(root, name), name.endsWith(".json") ? "{}" : Buffer.alloc(bytes.length, 1));
    }
    // No delta API on this second pass. The partial code ZIP is unsafe
    // over an overwritten local sheet and must fall through to the full ZIP.
    const result = await applyUpdateFromUrl(method === "delta" ? opts : {
      ...opts, repo: "offline", codeZipUrl: "https://github.com/" + DEFAULT_REPO + "/code.zip",
    });
    assert.equal(result.method, method);
    for (const [name, bytes] of Object.entries(files)) assert.ok(fs.readFileSync(path.join(root, name)).equals(bytes), name);
  }
  assert.deepEqual(downloads.sort(), Object.keys(files).sort());
});

test("long bubbles scroll to the final line, cancel on replacement and survive panel switches", () => {
  const pet = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const lc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(pet, /#bubble-text\s*\{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/);
  assert.match(pet, /if \(bub\?\.classList\.contains\("show"\)\) hideBubble\(\)/);
  const trackCss = lc.match(/\.gh-bub-track \{([^}]+)\}/)[1];
  assert.match(trackCss, /overflow-wrap: anywhere/);
  assert.doesNotMatch(trackCss, /(?:^|\s)transform:[^;]*!important/, "CSS must not override the scrolling transform");
  assert.match(lc, /function cleanupComposerPeek\(\) \{[^}]*clearPeekBubbleScroll\(\);/);

  // Use the production display functions with a deterministic rAF/timeout queue.
  let now = 0, nextId = 0;
  const pending = new Map();
  const schedule = (fn, ms) => {
    const id = nextId++;
    pending.set(id, { fn, at: now + ms });
    return id;
  };
  function tick(ms) {
    const end = now + ms;
    for (;;) {
      const due = [...pending].sort((a, b) => a[1].at - b[1].at)[0];
      if (!due || due[1].at > end) break;
      now = due[1].at;
      pending.delete(due[0]);
      due[1].fn();
    }
    now = end;
  }
  function element() {
    const classes = new Set();
    return {
      isConnected: true, dataset: {}, children: [], clientHeight: 32, offsetHeight: 48, offsetWidth: 224,
      getBoundingClientRect: () => ({ left: 0, top: 160, width: 100 }),
      style: { setProperty(k, v) { this[k] = v; } },
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
      removeAttribute() { delete this.dataset.tone; },
      appendChild(el) { this.children.push(el); },
      querySelector(sel) { return this.children.find(el => "." + el.className === sel); },
    };
  }
  const body = element(), wrap = element(), bub = element(), host = element();
  bub.className = "gh-peek-bubble";
  wrap.appendChild(bub);
  host.style.display = "block";
  const env = vm.createContext({
    setTimeout: schedule, clearTimeout: id => pending.delete(id),
    requestAnimationFrame: fn => schedule(fn, 16), cancelAnimationFrame: id => pending.delete(id),
    IS_PANEL_VIEW: false, prefs: { showBubbles: true }, updateDialogEl: element(),
    bubbleEl: element(), bubbleTextEl: element(), bubbleTrackEl: element(),
    COMPOSER_PEEK_ID: "wrap", PEEK_TOAST_ID: "toast", peekPanelOpen: false, peekPanelHost: host,
    syncPeekPanelOrbState() {}, window: { innerWidth: 240 },
    document: { body, createElement: element, getElementById: id => id === "wrap" ? wrap : body.children.find(el => el.id === id) },
  });
  vm.runInContext(
    pet.slice(pet.indexOf("    let bubbleTimer = null;"), pet.indexOf("    // --- Rich Canvas FX")) +
    lc.slice(lc.indexOf("  let peekBubble = null;"), lc.indexOf("  function applyPeekFx(")) +
    lc.slice(lc.indexOf("  function closePeekPanel("), lc.indexOf("  function openPeekPanel(")), env
  );

  const line = "LongWord".repeat(40);
  const track = env.bubbleTrackEl;
  track.scrollHeight = 142;
  env.showBubble(line, "egg", 1500);
  tick(1600);
  assert.equal(track.style.transform, "translate3d(0, -110px, 0)");
  assert.ok(env.bubbleEl.classList.contains("show"));
  env.showBubble(line);
  assert.equal(track.style.transform, "translate3d(0, 0, 0)");
  env.showBubble("   ");
  assert.equal(pending.size, 0);
  env.showBubble(line, "work", 0);
  tick(20000);
  assert.ok(env.bubbleEl.classList.contains("show"), "sticky work bubble must not auto-hide");
  env.showBubble(line);
  tick(16);
  env.updateDialogEl.classList.add("show");
  env.showBubble("suppressed");
  assert.equal(pending.size, 0);
  assert.ok(!env.bubbleEl.classList.contains("show"));

  env.showPeekBubble("short", 500);
  const perched = bub.children[0].children[0];
  perched.scrollHeight = 16;
  tick(16);
  assert.equal(bub.style["--gh-bubble-shift"], "70px");
  env.peekPanelOpen = true;
  env.showPeekBubble(line, 1600, "egg");
  const toast = body.children[0];
  const toastTrack = toast.children[0].children[0];
  toastTrack.scrollHeight = 152;
  assert.equal(toast.style.left, "120px");
  assert.ok(!bub.classList.contains("gh-bub-show"));
  tick(2000);
  assert.equal(toastTrack.style.transform, "translate3d(0, -120px, 0)", "old bubble expiry cannot interrupt a new toast");
  assert.ok(toast.classList.contains("gh-bub-show"));
  env.closePeekPanel();
  assert.equal(pending.size, 0);
  assert.ok(!toast.classList.contains("gh-bub-show"));

  env.showPeekBubble(line);
  perched.scrollHeight = 92;
  tick(1100);
  assert.equal(perched.style.transform, "translate3d(0, -60px, 0)");
  env.showPeekBubble("new");
  assert.equal(perched.style.transform, "translate3d(0, 0, 0)");
  env.showPeekBubble("");
  assert.equal(pending.size, 0);
  env.showPeekBubble(line);
  tick(16);
  wrap.isConnected = false;
  tick(1050);
  assert.equal(pending.size, 0, "disconnected composer must release every timer");
  assert.ok(!bub.classList.contains("gh-bub-show"));
});

test("all 106 clip grids and sustain ranges are coherent, including studio overrides", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const html = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const backend = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const ranges = vm.runInNewContext("(" + html.match(/const WORK_LOOP_RANGES = (\{[\s\S]*?\n    \});/)[1] + ")");
  const peek = vm.runInNewContext("(" + backend.match(/const PEEK_SUSTAIN_RANGES = (\{[\s\S]*?\n  \});/)[1] + ")");
  assert.deepEqual(Object.keys(ranges).sort(), Object.keys(peek).sort());
  for (const [name, { start, end }] of Object.entries(ranges)) {
    const meta = manifest.clips[name];
    assert.deepEqual([...peek[name]], [start, end], name);
    assert.ok(0 <= start && start < end && end < (meta.frames || manifest.frames), name);
    assert.ok(meta.files[Math.floor(end / (meta.framesPerSheet || manifest.framesPerSheet))], name);
  }
  const studio = {
    act_code: [1.0006, 0.0015],
    act_spin: [0.9926, 0.0041],
    play_magic_flower: [1.0006, 0.0149],
    sea_fu: [1.0241, 0.0031],
  };
  for (const [name, meta] of Object.entries(manifest.clips)) {
    const { cols, rows, frameW, frameH, frames, framesPerSheet, files, renderScale, renderOffsetY = 0 } = { ...manifest, ...meta };
    assert.equal(cols * rows, framesPerSheet, name);
    assert.equal(frames, framesPerSheet * files.length, name);
    const bundledHD = meta.pack !== "ext106" || name === "move_crab" || name === "move_run";
    assert.equal(frames, bundledHD ? 96 : 72, name);
    assert.equal(frameW / frameH, manifest.aspect, name);
    assert.equal(Math.round(meta.duration * meta.fps), frames, name);
    assert.ok(renderScale >= 0.5 && renderScale <= 2 && Math.abs(renderOffsetY) <= 0.6, name);
    assert.deepEqual(files, files.map((_, index) => name + "_" + index + ".webp"), name);
    if (studio[name]) {
      assert.deepEqual([renderScale, renderOffsetY], studio[name], name);
      assert.equal(meta.ver, "v4", "discard dev.7 cached v3 pack replacements");
    }
    if (studio[name] || bundledHD) {
      for (const file of files) assert.ok(fs.existsSync(path.join(source, "sheets", file)), file);
    }
  }
});

test("desktop drawing, drag landing and alpha hits use the same decoded frame, even on an older pack", async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const html = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const grid = html.slice(html.indexOf("const resolveSheetFrameGrid ="), html.indexOf("function requestSheetBitmap("));
  const hit = html.slice(html.indexOf("function isPointOnCat("), html.indexOf("function setCatHoverState("));
  const box = html.match(/function getClipRenderBox\(clipName, W, H\) \{[\s\S]*?\n    \}/)[0];
  const bmp = { width: 3600, height: 2400 };
  let sampled;
  const env = {
    manifest, mode: "workloop", activeClip: "act_code", frameIdx: 55, viewW: 360, viewH: 240,
    lastRenderHasTransform: false, facingLeft: false, activeEggFx: {}, restImg: null, restBitmap: null,
    getReadySheetBitmap: () => bmp, isLiveDrawable: (img) => !!img?.width,
    sampleHitAlpha: (_img, ...args) => { sampled = args.slice(0, 4); return true; },
  };
  const api = vm.runInNewContext(grid + box + hit + "\n({sheetFrameRect, isPointOnCat})", env);
  assert.ok(api.isPointOnCat(180, 120));
  assert.deepEqual(sampled, [600, 1200, 600, 400]); // frame 55 maps to local 19, not row 6 of a 9-column grid
  assert.equal(api.isPointOnCat(180, 0), false);
  for (const [width, height, cols, fw, fh, cap] of [
    [3600, 2400, 6, 600, 400, 36], [4050, 2400, 9, 450, 300, 72],
    [4800, 3600, 8, 600, 400, 72], [4800, 2400, 8, 600, 400, 48],
  ]) {
    Object.assign(bmp, { width, height });
    for (let idx = 0; idx < 72; idx++) {
      env.frameIdx = idx;
      const local = idx % cap;
      const expected = [(local % cols) * fw, Math.floor(local / cols) * fh, fw, fh];
      assert.deepEqual(Object.values(api.sheetFrameRect(bmp, manifest.clips.act_code, idx)), expected);
      assert.ok(api.isPointOnCat(180, 120));
      assert.deepEqual(sampled, expected);
    }
  }
  assert.equal(api.sheetFrameRect({ width: 3600, height: 2399 }, manifest.clips.act_code, 1), null);
  for (const key of ["prevBmp", "curBmp", "dragBmp"]) assert.ok(html.includes("sheetFrameRect(" + key + ","));
  const requests = [];
  const request = vm.runInNewContext(grid + html.match(/function requestSheetBitmap\(clipName, sheetIdx\) \{[\s\S]*?\n    \}/)[0] + "\nrequestSheetBitmap", {
    ...env, BASE: "", sheetKey: (c, i) => c + ":" + i, sheetBlobs: new Map(), sheetBitmaps: new Map(),
    sheetInflight: new Map(), sheetFailState: new Map(), MAX_CACHED_BLOBS: 8, PINNED_SHEETS: new Set(),
    performance, evictLruSheets() {},
    fetch: async (url, { cache }) => { requests.push([url, cache]); return { ok: true, blob: async () => ({}) }; },
    decodeBlobOffThread: async () => ({ width: 4050, height: requests.length === 1 ? 123 : 2400 }),
  });
  assert.equal((await request("act_code", 0)).height, 2400);
  assert.deepEqual(requests.map((r) => r[1]), ["force-cache", "reload"]);
  assert.ok(requests[0][0].endsWith("act_code_0.webp?v=" + manifest.layoutVersion + "-v4"));
});

test("composer peek crops the decoded sheet for every frame and recovers from invalid dimensions", async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const lc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const grids = lc.slice(lc.indexOf("const resolveSheetFrameGrid ="), lc.indexOf("function loadPeekAsset("));
  const player = lc.slice(lc.indexOf("function playPeekClip("), lc.indexOf("// Parent-window WebAudio"));
  const image = (w, h) => ({ complete: true, width: 1, height: 1, naturalWidth: w, naturalHeight: h });
  function play(name, root, assets) {
    const frames = [];
    const loaded = [];
    let step;
    const ctx = {
      document: { getElementById: () => true }, COMPOSER_PEEK_ID: "peek", peekRequest: 0, peekCanvas: { isConnected: true },
      isWorkbenchMinimized: () => false, workbenchSleeping: false, peekManifestCache: root, performance: { now: () => 0 },
      peekCvsW: 300, peekCvsH: 200, peekCtx: { clearRect() {}, drawImage: (...args) => frames.push(args) },
      purgePeekWebpSheets() {}, cancelPeekFrame() {}, stopPeekClip() {}, instanceDisposed: false,
      requestAnimationFrame: (cb) => { step = cb; return 1; }, setTimeout() {},
      loadPeekAsset: (file, cb) => {
        loaded.push(file);
        const img = assets[file];
        if (img) cb?.(img);
        return img;
      },
    };
    vm.runInNewContext(grids + player + "\nplayPeekClip", ctx)(name);
    return { loaded, frames, draw: (ms) => step(ms) };
  }
  const pack = image(3600, 2400);
  const compact = image(4050, 2400);
  const hd = image(4800, 3600);
  const old = play("act_code", manifest, { "act_code_0.webp": pack });
  old.draw(55000 / 10.5 + 1);
  assert.equal(old.frames.length, 1);
  assert.ok(old.frames[0][1] >= 600 && old.frames[0][1] + old.frames[0][3] <= 1200);
  assert.ok(old.frames[0][2] >= 1200 && old.frames[0][2] + old.frames[0][4] <= 1600);
  for (const [img, fps, colWidth, rowHeight, last] of [
    [pack, 12.13, 600, 400, 35], [compact, 10.5, 450, 300, 71], [hd, 12.13, 600, 400, 71],
  ]) {
    const missing = play("test", { ...manifest, clips: {} }, { "test_0.webp": img });
    missing.draw(1000 * last / fps + 1);
    const [, x, y, w, h] = missing.frames[0];
    assert.ok(x >= img.naturalWidth - colWidth && x + w <= img.naturalWidth);
    assert.ok(y >= img.naturalHeight - rowHeight && y + h <= img.naturalHeight);
  }
  const second = play("act_note", manifest, { "act_note_0.webp": pack, "act_note_1.webp": compact });
  second.draw(1000 * (36 + 10) / manifest.clips.act_note.fps + 1);
  const [src, x, y, w, h] = second.frames[0];
  assert.equal(src, compact);
  assert.ok(x >= 450 && x + w <= 900 && y >= 300 && y + h <= 600);
  const staleMeta = play("act_note", manifest, { "act_note_0.webp": hd });
  assert.deepEqual(staleMeta.loaded, ["act_note_0.webp"]);
  staleMeta.draw(71000 / manifest.clips.act_note.fps + 1);
  assert.ok(staleMeta.frames[0][2] >= 3200);
  const bad = play("act_code", manifest, { "act_code_0.webp": image(3600, 2433) });
  assert.deepEqual(bad.loaded, ["act_code_0.webp", "click_happy_0.webp"]);
  assert.equal(bad.frames.length, 0);
  const filtered = play("act_code", { ...manifest, clips: {}, catalogClips: ["act_code"] }, { "act_code_0.webp": pack });
  assert.deepEqual(filtered.loaded, ["click_happy_0.webp"], "do not re-request stale files filtered out by the companion");
  const broken = play("act_note", manifest, { "act_note_0.webp": pack, "act_note_1.webp": image(0, 0) });
  broken.draw(36000 / manifest.clips.act_note.fps + 1);
  assert.equal(broken.loaded.at(-1), "click_happy_0.webp");

  const responses = [];
  const load = lc.slice(lc.indexOf("let peekManifestCache = null;"), lc.indexOf("\n  ensurePeekManifest();"));
  const fetchManifest = vm.runInNewContext(load + "\nensurePeekManifest", {
    fetch: () => new Promise((resolve) => responses.push((value) => resolve({ ok: true, json: () => value }))),
  });
  const before = fetchManifest();
  const after = fetchManifest(true);
  responses[1](manifest);
  await after;
  responses[0]({ clips: {} });
  await before;
  assert.equal(await fetchManifest(), manifest, "late manifest response must not revive a pre-update grid");
});

test("manifest refresh cannot resurrect stale decodes and the fixed side-dock mask rejects mismatched sheets", async () => {
  const html = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const blobs = new Map();
  const inflight = new Map();
  let resolveOld, closed = false;
  const env = {
    manifest, BASE: "", sheetKey: (c, i) => c + ":" + i, sheetBlobs: blobs, sheetBitmaps: new Map(),
    sheetInflight: inflight, sheetFailState: new Map(), MAX_CACHED_BLOBS: 8, PINNED_SHEETS: new Set(),
    performance, evictLruSheets() {}, isLiveDrawable: (img) => !!img?.width,
    fetch: async () => ({ ok: true, blob: async () => ({}) }),
    decodeBlobOffThread: () => new Promise((resolve) => { resolveOld = resolve; }),
  };
  const request = vm.runInNewContext(html.slice(html.indexOf("const resolveSheetFrameGrid ="), html.indexOf("function requestSheetBitmap("))
    + html.match(/function requestSheetBitmap\(clipName, sheetIdx\) \{[\s\S]*?\n    \}/)[0] + "\nrequestSheetBitmap", env);
  const old = request("act_code", 0);
  await new Promise((resolve) => setImmediate(resolve));
  env.manifest = structuredClone(manifest);
  const replacement = Promise.resolve(null);
  inflight.set("act_code:0", replacement);
  resolveOld({ width: 3600, height: 2400, close() { closed = true; } });
  assert.equal(await old, null);
  assert.equal(closed, true);
  assert.equal(blobs.size, 0);
  assert.equal(inflight.get("act_code:0"), replacement);

  const dock = html.match(/function requestSidePeekBitmap\(\) \{[\s\S]*?\n    \}/)[0];
  for (const recovered of [false, true]) {
    let tries = 0;
    const side = vm.runInNewContext(dock + "\nrequestSidePeekBitmap", {
      ...env, IS_PANEL_VIEW: false, SIDE_PEEK_META: { cols: 8, rows: 8, frameW: 600, frameH: 400 },
      getLiveSidePeekBitmap: () => null, sidePeekInflight: null, sidePeekLastFailAt: 0, sidePeekBlob: null, sideDockState: {},
      decodeBlobOffThread: async () => ({ width: 4800, height: ++tries === 2 && recovered ? 3200 : 2400 }),
    });
    const result = await side();
    assert.equal(tries, 2);
    assert.equal(result?.height || 0, recovered ? 3200 : 0);
  }
});

test("live sheets exclude stale v5 studio pairs and desktop manifest requests cannot roll back completed installs", async t => {
  const dir = temporary(t);
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json")));
  const { isStaleStudioClip } = await import("../gemini-loop/updater.mjs");
  const backend = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const html = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const env = {
    fs, path, sheetsCache: null, SHEETS_DIR: dir, ALLOWED_WEBP_RE: /^[a-z0-9_]+\.webp$/, isStaleStudioClip,
  };
  const dynamic = vm.runInNewContext(backend.match(/function buildDynamicSheetsManifest\(\) \{[\s\S]*?\n\}/)[0] + "\nbuildDynamicSheetsManifest", env);
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  for (const meta of Object.values(manifest.clips)) {
    for (const name of meta.files) {
      const src = path.join(source, "sheets", name);
      if (meta.files.length === 1) fs.copyFileSync(src, path.join(dir, name));
      else fs.writeFileSync(path.join(dir, name), "");
    }
  }
  assert.equal(dynamic().pack106Installed, true);
  const file = path.join(dir, "act_code_0.webp");
  const old = fs.readFileSync(file);
  old.writeUIntLE(3599, 24, 3);
  fs.writeFileSync(file, old);
  fs.writeFileSync(path.join(dir, "act_code_1.webp"), old);
  env.sheetsCache = null;
  const stale = dynamic();
  assert.equal(stale.installedCount, 105);
  assert.equal(stale.pack106Installed, false);
  assert.equal(stale.clips.act_code, undefined);
  assert.ok(stale.catalogClips.includes("act_code"));

  const responses = [];
  const page = {
    BASE: "", IS_PANEL_VIEW: true, manifest: stale, pack106State: {}, STATIC_SHEET_VER: "esrgan10",
    purgeDecodedSheetsOnVerChange() {}, maybeNotifyPeekReady() {}, renderQuickPanel() {},
    fetch: () => new Promise(resolve => responses.push(value => resolve({ json: () => value }))),
  };
  const load = vm.runInNewContext(html.slice(html.indexOf("let manifestRequest ="), html.indexOf("reloadManifest(true);")) + "\nreloadManifest", page);
  const slow = load(true);
  const fresh = load(false);
  responses[1]({ ...manifest, totalCatalogCount: 106 });
  await fresh;
  responses[0](stale);
  await slow;
  assert.equal(page.manifest.clips.act_code.ver, "v4");
  assert.equal(page.pack106State.pack106Installed, true);
});

test("composer pats prefer current SSE quota, reuse it during throttling and ignore detached responses", async () => {
  const src = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const start = src.indexOf('catBtn.addEventListener("click", (e) => {');
  let click, now = 5000;
  const messages = [], requests = [];
  const ctx = {
    catBtn: { isConnected: true, addEventListener(_, fn) { click = fn; } },
    Date: { now: () => now }, window: {}, lastClickAt: 0, didDragOut: false, suppressClickUntil: 0, peekPatCount: 0,
    peekQuotaData: null, nudgeComposerPeekHop() {}, dispatchToPeekEngine() {},
    showPeekBubble: msg => messages.push(msg), SIDEBAR_I18N: { en: i18n.UI.en.sidebar }, sidebarLang: "en",
    fetch: () => new Promise(resolve => requests.push(q => resolve({ ok: true, json: () => q }))),
  };
  vm.runInNewContext(src.slice(start, src.indexOf('catBtn.addEventListener("contextmenu"', start)), ctx);
  const pat = () => click({ stopPropagation() {} });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  pat();
  await tick();
  ctx.peekQuotaData = { remainingPct: 21, tapSummary: "⚡ Gemini Weekly 60% | Claude/GPT 5h 21%" };
  requests[0]({ remainingPct: 60, tapSummary: "stale" });
  await tick();
  assert.deepEqual(messages, [ctx.peekQuotaData.tapSummary]);
  now += 400;
  pat();
  now += 400;
  pat();
  assert.equal(messages.length, 2);
  assert.equal(requests.length, 1);
  now += 350;
  pat();
  now += 400;
  pat();
  await tick();
  ctx.catBtn.isConnected = false;
  requests[1]({ remainingPct: 1 });
  await tick();
  assert.equal(messages.length, 2);
});

test("Issue #34: Windows native host recovers transparency on WM_DWMCOMPOSITIONCHANGED, WM_DISPLAYCHANGE, GPU TDR (kind=6) and show/resume, and compiles cleanly under C# 5", async t => {
  const csPath = path.join(source, "floating-pet-win.cs");
  const cs = fs.readFileSync(csPath, "utf8");
  assert.match(cs, /public const int WM_DWMCOMPOSITIONCHANGED = 0x031E;/);
  assert.match(cs, /public const int WM_DISPLAYCHANGE = 0x007E;/);
  const wndProc = cs.slice(cs.indexOf("protected override void WndProc"), cs.indexOf("#region Main Floating Pet Host Controller"));
  assert.match(wndProc, /Native\.WM_DWMCOMPOSITIONCHANGED\)[^}]*OnDwmCompositionChanged\(\);/);
  assert.match(wndProc, /Native\.WM_DISPLAYCHANGE\)[^}]*OnDisplayChanged\(\);/);
  assert.doesNotMatch(wndProc, /ApplyGlassTransparency|ReapplyAllTransparentSurfaces|put_IsVisible/);
  for (const host of ["pet", "panel"]) {
    assert.ok(cs.includes("_" + host + "Win.OnDwmCompositionChanged = OnHostDwmCompositionChanged;"));
    assert.ok(cs.includes("_" + host + "Win.OnDisplayChanged = OnHostDisplayChanged;"));
  }
  assert.match(cs, /OnHostDwmCompositionChanged\(\)[^}]*\.Queue\(_watchdogClock\.ElapsedMilliseconds, 1400, null\)/);
  assert.match(cs, /OnHostDisplayChanged\(\)[^}]*\.Queue\(_watchdogClock\.ElapsedMilliseconds, 450, null\)/);
  assert.match(cs, /CheckSessionDwm\(\)[\s\S]*?process\.SessionId == session[\s\S]*?1400, "dwm-composition-changed"/);
  assert.match(cs, /if \(kind == 6\)\s*\{\s*HandleGpuProcessTdrRecovery\("Pet WebView2"\);\s*return;/);
  assert.match(cs, /if \(kind == 6\)\s*\{\s*HandleGpuProcessTdrRecovery\("Panel WebView2"\);\s*return;/);
  assert.match(cs, /CanShowController\(FloatingHostForm host\)[^}]*_hostPowerSuspended[^}]*Native\.IsWindowVisible\(host\.Handle\)/);
  assert.match(cs, /CanRecoverSurface\(_petWin\) \|\| CanRecoverSurface\(_panelWin\), _nativeDragging \|\| _dragArmed/);
  assert.match(cs, /CanRecoverSurface\(FloatingHostForm host\)[^}]*DWMWA_CLOAKED/);
  assert.match(cs, /_effectiveGpuAcceleration/);
  assert.match(cs, /private bool IsSurfaceRestartEligible\(\)[\s\S]*?_effectiveGpuAcceleration && _isPetVisible && !_isOrbMode/);
  assert.match(cs, /private bool CanExecuteSurfaceRestartNow\(\)[\s\S]*?!_isPanelOpen[\s\S]*?!IsInSurfaceRestartCooldown\(\)[\s\S]*?CanRecoverSurface\(_petWin\) && !IsPetCoveredForRestart\(\)/);
  assert.match(cs, /_surfaceRecovery\.EvaluateCycleCompletion\(/);
  assert.match(cs, /_surfaceRecovery\.FlushDeferredRestart\(/);
  assert.match(cs, /_surfaceRecovery\.ClearEscalation\(false\)/);
  assert.match(cs, /_surfaceRecovery\.ClearEscalation\(true\)/);
  assert.match(cs, /SyncPendingControllerVisibility\(\);/);
  assert.match(cs, /MAX_VIS_RESTORE_RETRIES/);
  assert.match(cs, /SetControllerVisibleChecked\(/);
  assert.match(cs, /long scanToken = -Interlocked\.Increment\(ref _dwmScanSeq\);/);
  assert.match(cs, /Interlocked\.CompareExchange\(ref _dwmPidCheckedAt, Math\.Max\(1L, now\), scanToken\);/);
  assert.match(cs, /Interlocked\.Exchange\(ref _dwmPidCheckedAt, 0\);/);
  assert.match(cs, /checkedAt > 0 && now - checkedAt < 30000[\s\S]*?cachedSession == session/);
  assert.match(cs, /try\s*\{\s*if \(process\.SessionId == session\) current = \(uint\)process\.Id;\s*\}\s*catch \{ \}/);
  assert.match(cs, /"HAKIMI_RESTART_PET_X"\]/);
  assert.match(cs, /"HAKIMI_TRAY_HIDDEN_HWNDS"\]/);
  assert.match(cs, /_dockedOnce = true;/);
  assert.match(cs, /_pendingReplaySideDockAfterRestart/);
  assert.match(cs, /RestoreRestartTransferredTrayHiddenHwnds\(\);/);
  assert.match(cs, /SurfaceRecovery\.IsBoundsCovered\(/);
  assert.match(cs, /private void ShowPanelWindow\(\)[\s\S]*?_panelWin\.ApplyGlassTransparency\(\);[\s\S]*?ArmDwmRecoverTimer\(\);/);
  assert.match(cs, /private void HidePanelWindow\(\)[\s\S]*?FlushDeferredPetRestartIfVisible\(\);/);
  assert.match(cs, /surfaceRecovery && restartCount > 0 && _watchdogClock\.ElapsedMilliseconds < 60000/);
  assert.match(cs, /"HAKIMI_REOPEN_PANEL"\] = \(surfaceRecovery && CanShowController\(_panelWin\)\)/);
  assert.match(cs, /SetHostPowerSuspended\(_sessionLocked \|\| _sessionDisconnected \|\| _systemAsleep, "PowerMode:/);
  assert.match(cs, /bool resumeOk = ReapplyAllTransparentSurfaces\(false\);[\s\S]{0,750}if \(!resumeOk\)[\s\S]{0,120}_surfaceRecovery\.Queue\(/);
  assert.match(cs, /private void ShowPetWindowNoActivate\(\)[\s\S]*?_petWin\.ApplyGlassTransparency\(\);/);
  assert.match(cs, /_dwmRecoverTimer\.Dispose\(\);/);

  if (process.platform === "win32") {
    const fwRoot = path.join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework64");
    const v4Dirs = fs.existsSync(fwRoot) ? fs.readdirSync(fwRoot).filter(d => d.startsWith("v4.")).sort().reverse() : [];
    const csc = v4Dirs.map(d => path.join(fwRoot, d, "csc.exe")).find(p => fs.existsSync(p));
    assert.ok(csc, "expected .NET Framework 4.x csc.exe on Windows");
    {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hakimi-csc-"));
      t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
      const outExe = path.join(tmpDir, "floating-pet-win-test.exe");
      const flags = [
        "/nologo", "/codepage:65001", "/langversion:5", "/warnaserror+", "/optimize+", "/platform:x64",
        "/r:System.dll", "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "/r:System.Web.Extensions.dll",
      ];
      const options = { encoding: "utf8", windowsHide: true, timeout: 30000 };
      const res = spawnSync(csc, [...flags, "/target:winexe", "/out:" + outExe, csPath], options);
      assert.equal(res.status, 0, `csc.exe /langversion:5 compile failed:\n${res.stdout}\n${res.stderr}`);
      assert.ok(fs.existsSync(outExe) && fs.statSync(outExe).size > 16384);

      // Execute only the production recovery policy. The test entry point never
      // constructs a host, creates a window or starts WebView2.
      const probePath = path.join(tmpDir, "RecoveryProbe.cs");
      const probeExe = path.join(tmpDir, "RecoveryProbe.exe");
      fs.writeFileSync(probePath, `
using HakimiFloatingPetWin;
class RecoveryProbe {
  static int Main() {
    var r = new SurfaceRecovery();
    if (r.Delay(0, true, false) != -1) return 1;
    r.Queue(0, 1400, null);
    r.Queue(1, 1400, null);
    if (r.Delay(2, true, false) != 0 || r.BeginRefresh()) return 2;
    r.Queue(5, 450, null); // display change must not shorten DWM stabilization
    if (r.Delay(6, true, false) != 1395) return 3;
    for (int i = 10; i <= 200; ++i) r.Queue(i, 1400, null);
    if (r.Delay(1599, true, false) != 1 || r.Delay(1600, true, false) != 0) return 4;
    if (!r.BeginRefresh() || r.Complete() != null || r.Pending) return 5;

    if (!r.QueueGpuExit(2000, "pet") || r.QueueGpuExit(2001, "panel")) return 6;
    if (r.BeginRefresh() || r.Delay(2050, true, false) != 400) return 7;
    if (r.Delay(2450, true, false) != 0 || !r.BeginRefresh() || r.Complete() != null) return 8;
    if (!r.QueueGpuExit(62000, "panel") || r.QueueGpuExit(62001, "pet")) return 9;
    if (r.BeginRefresh() || r.Delay(62450, false, false) != -1) return 10;
    if (r.Delay(90000, true, true) != -1 || !r.Pending || !r.NeedsRestart) return 11;
    if (r.Delay(90001, true, false) != 0 || !r.BeginRefresh()) return 12;
    if (r.Complete() != "repeated-gpu-process-exit" || r.NeedsRestart) return 13;
    if (!r.QueueGpuExit(122001, "pet") || r.BeginRefresh() || r.Delay(122451, true, false) != 0 ||
        !r.BeginRefresh() || r.Complete() != null) return 14;

    r.Queue(125000, 1400, "dwm-composition-changed");
    if (r.Delay(128000, false, false) != -1 || r.Delay(128001, true, false) != 0 || r.BeginRefresh()) return 15;
    if (r.Delay(128001, true, false) != 0 || !r.BeginRefresh()) return 16;
    r.Queue(128002, 450, null); // re-entrant callback during a visibility cycle
    if (r.Delay(128003, true, false) != 449 || r.Delay(128452, true, false) != 0 || !r.BeginRefresh()) return 17;
    if (r.Complete() != "dwm-composition-changed" || r.Pending) return 18;
    if (!r.QueueGpuExit(200000, "panel") || r.QueueGpuExit(200010, "pet") ||
        !r.QueueGpuExit(200100, "pet") || r.QueueGpuExit(200105, "panel")) return 19;
    if (r.BeginRefresh() || r.Delay(200550, true, false) != 0 || !r.BeginRefresh() ||
        r.Complete() != "repeated-gpu-process-exit") return 20;

    // P2-07: delayed companion GPU callback (>1s) pairs cleanly without false restart
    if (!r.QueueGpuExit(300000, "pet") || r.QueueGpuExit(301200, "panel")) return 21;
    if (r.BeginRefresh() || r.Delay(300450, true, false) != 0 || !r.BeginRefresh() || r.Complete() != null) return 22;

    // P2-04: bounded COM failure retries keep Pending until success or 3-retry cap
    r.Queue(400000, 1400, "dwm-composition-changed");
    if (r.BeginRefresh() || r.Delay(401400, true, false) != 0 || !r.BeginRefresh()) return 23;
    string execReason;
    if (r.EvaluateCycleCompletion(false, 401400, true, true, out execReason) || !r.Pending || execReason != null) return 24;
    if (r.Delay(401849, true, false) != 1 || r.Delay(401850, true, false) != 0 || !r.BeginRefresh()) return 25;
    if (r.EvaluateCycleCompletion(false, 401850, true, true, out execReason) || !r.Pending) return 26;
    if (r.EvaluateCycleCompletion(false, 402300, true, true, out execReason) || !r.Pending) return 27;
    // 4th failure exhausts retry cap and falls through to restart escalation
    if (!r.EvaluateCycleCompletion(false, 402750, true, true, out execReason) || r.Pending || execReason != "dwm-composition-changed") return 28;

    // P1-01 + P2-01 + P2-03: panel open / covered / cloaked defers restart without blocking refresh, then flushes cleanly
    r.Queue(500000, 1400, "dwm-composition-changed");
    if (r.BeginRefresh() || r.Delay(501400, true, false) != 0 || !r.BeginRefresh()) return 29;
    if (!r.EvaluateCycleCompletion(true, 501400, true, false, out execReason) || r.Pending || execReason != null) return 30;
    if (r.DeferredRestartReason != "dwm-composition-changed") return 31;
    if (r.FlushDeferredRestart(true, false) != null || r.DeferredRestartReason == null) return 32;
    if (r.FlushDeferredRestart(true, true) != "dwm-composition-changed" || r.DeferredRestartReason != null) return 33;

    // P2-02: intentional hide/dock clears stale restart escalation; orb switch clears escalation while keeping glass refresh
    r.Queue(600000, 1400, "dwm-composition-changed");
    r.ClearEscalation(true);
    if (r.Pending || r.NeedsRestart || r.DeferredRestartReason != null) return 34;
    r.Queue(700000, 1400, "dwm-composition-changed");
    r.ClearEscalation(false);
    if (!r.Pending || r.NeedsRestart || r.DeferredRestartReason != null) return 35;

    // Round-2 P2: left-docked pet spanning off-screen (-139..293) is covered by fullscreen (0..1920)
    var monitor = new RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1080 };
    var dockedPet = new RECT { Left = -139, Top = 300, Right = 293, Bottom = 620 };
    var fullCover = new System.Collections.Generic.List<RECT> { monitor };
    if (!SurfaceRecovery.IsBoundsCovered(dockedPet, monitor, fullCover)) return 36;
    var halfCover = new System.Collections.Generic.List<RECT> { new RECT { Left = 100, Top = 0, Right = 1920, Bottom = 1080 } };
    if (SurfaceRecovery.IsBoundsCovered(dockedPet, monitor, halfCover)) return 37;

    // Round-3 P2-02: mixed-DPI restart placement locates original left 100% monitor (-1920..0) instead of 200% primary
    POINT targetPt = SurfaceRecovery.ComputeRestartTargetPoint(-432, 440, 432, 344, 864, 688);
    if (targetPt.X != -216 || targetPt.Y != 612) return 38;
    var leftMonWa = new RECT { Left = -1920, Top = 0, Right = 0, Bottom = 1040 };
    int rx, ry;
    SurfaceRecovery.ClampRestartPlacement(-432, 440, 432, 344, leftMonWa, 1.0, out rx, out ry);
    if (rx != -432 || ry != 440) return 39;

    // Round-3 P2-03: restart cooldown retains deferred restart through both 60s replacement cooldown AND 10-min 5-restart cap
    if (!SurfaceRecovery.IsRestartCooldownActive(100000, 0, 40001, 59999, 1)) return 40;
    if (SurfaceRecovery.IsRestartCooldownActive(100000, 0, 40000, 60000, 1)) return 41;
    if (!SurfaceRecovery.IsRestartCooldownActive(100000, 0, 40000, 60000, 5)) return 42;
    if (SurfaceRecovery.IsRestartCooldownActive(700000, 0, 100000, 600000, 5)) return 43;

    // Round-4 observation: 200% DPI clamping preserves lowest permitted drag Y (wa.Bottom - physH + 72) without upward shift
    var hiDpiWa = new RECT { Left = 0, Top = 0, Right = 3840, Bottom = 2080 };
    int hrx, hry;
    SurfaceRecovery.ClampRestartPlacement(2900, 2080 - 688 + 72, 864, 688, hiDpiWa, 2.0, out hrx, out hry);
    if (hrx != 2900 || hry != 2080 - 688 + 72) return 44;
    return 0;
  }
}
`);
      const compiled = spawnSync(csc, [...flags, "/target:exe", "/main:RecoveryProbe", "/out:" + probeExe, csPath, probePath], options);
      assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
      const probe = spawnSync(probeExe, [], options);
      assert.equal(probe.status, 0, "SurfaceRecovery assertion " + probe.status + " failed. " + (probe.error || probe.stderr));
      assert.match(cs, /public bool SyncWebViewBounds\(\)[\s\S]{0,400}Controller\.put_Bounds\(r\);[\s\S]{0,160}Controller\.NotifyParentWindowPositionChanged\(\);[\s\S]{0,120}return hrBounds >= 0 && hrPos >= 0;/);
      assert.match(cs, /if \(!host\.SyncWebViewBounds\(\)\)\s*\{\s*ok = false;/);
      assert.match(cs, /HAKIMI_RESTART_PET_W[\s\S]{0,160}HAKIMI_RESTART_PET_H/);
      assert.match(cs, /GetDpiScaleForPoint\(centerPt, scale\)/);
    }
  }
});

// Evaluate the outer template before the injected JS. Raw source tests miss
// escaped RegExp tokens and selectors interpolated by the second template.
function wallpaperInjectionSection(start, end, globals = {}) {
  const lc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const from = lc.indexOf(start);
  const to = lc.indexOf(end, from + start.length);
  assert.ok(from > 0 && to > from, start);
  return vm.runInNewContext("`" + lc.slice(from, to) + "`", globals);
}

test("Issue #35: host, dark and Daylight composer CSS share a stable layer without reordering head styles", () => {
  const script = wallpaperInjectionSection("const SHELL_EXCLUSIONS =", "// Always-mounted Composer Peeking", {
    GRAIN_TILE_URL: "grain", SILK_TILE_URL: "silk", BUBBLE_PLATE_URL: "bubble", COMPOSER_PLATE_URL: "composer", CARD_PLATE_URL: "card",
  });
  const styles = [{ id: "compiled_tailwind" }];
  const env = {
    BG_ENABLED: true, THEME_STYLE_ID: "theme", BG_LAYER_ID: "bg", FX_VEIL_ID: "fx", THEME_VEIL_ID: "veil",
    CUSTOM_WALLPAPER: true, CANVAS_FIT: false, CANVAS_COVER: true, BG_URL: "bg.jpg",
    document: { createElement: () => ({}), head: { prepend: el => styles.unshift(el), appendChild: el => styles.push(el) } },
  };
  vm.runInNewContext(script, env);
  assert.equal(styles[0].textContent, "@layer ghWallpaper;");
  assert.deepEqual(styles.slice(1).map(el => el.id), ["compiled_tailwind", "theme"]);
  const css = styles[2].textContent;
  assert.match(css, /html\[data-gh-browser-hole="1"\]\s*\{\s*background: transparent !important;/);
  assert.ok(css.includes('[data-tiling-pane]') && css.includes(':not(:where(aside, nav, dialog'));
  assert.match(css, /#bg::before\s*\{[^}]*linear-gradient/);
  assert.match(css, /@layer ghWallpaper\s*\{\s*html\[data-gh-bg="1"\] body\s*\{[^}]*isolation: isolate;[^}]*background: transparent !important/);
  assert.match(css, /@layer ghWallpaper\s*\{\s*html \.surface-composer\s*\{[^}]*linear-gradient/);
  assert.match(css, /@layer ghWallpaper\s*\{\s*html\[data-gh-preset="daylight"\] body \.surface-composer/);
  assert.match(css, /\.surface-composer-card:has\(\[data-testid="holiday-frost-overlay"\]\)\s*\{\s*--gh-composer-plate-layer:/);
  assert.doesNotMatch(css, /--(?:content|canvas|surface): transparent !important|#root > div > div > div|#root \.bg-surface/);
  assert.doesNotMatch(script, /MutationObserver|insertBefore/);
  vm.runInNewContext(script, { ...env, BG_ENABLED: false });
  assert.equal(styles.length, 3);
});

test("Issue #35: cooked shell repair follows Home and Chat, restores inline paint and excludes other views", () => {
  const js = wallpaperInjectionSection("const SHELL_EXCLUSIONS =", "const themeStyle =") +
    wallpaperInjectionSection("const shellOverrides =", "function updateBgFraming()");
  const watched = new Set();
  let scheduled = 0, writes = 0;
  class Observer {
    constructor(fn) { this.fn = fn; }
    disconnect() { watched.clear(); }
    observe(el) { watched.add(el); }
  }
  function node(kind, parentElement, width = 1500) {
    const paint = new Map();
    return {
      parentElement, kind, width,
      matches(sel) { return sel.split(/, */).includes(kind) || (kind.startsWith(".") && sel.startsWith("div,")); },
      closest(sel) { return this.matches(sel) ? this : parentElement?.closest(sel); },
      getBoundingClientRect() { return { left: 0, top: 0, width: this.width, height: 1000, right: this.width, bottom: 1000 }; },
      style: {
        getPropertyValue: name => paint.get(name)?.value || "",
        getPropertyPriority: name => paint.get(name)?.priority || "",
        setProperty(name, value, priority = "") { ++writes; paint.set(name, { value, priority }); },
        removeProperty(name) { ++writes; paint.delete(name); },
      },
    };
  }
  const body = node("body");
  const root = node("#root", body);
  const wrapper = node("div", root);
  const backdrop = node("div", wrapper);
  const home = node(".agy-home", backdrop);
  const chat = node(".surface-composer", wrapper, 600);
  const image = "linear-gradient(rgb(11, 11, 14), rgb(11, 11, 14))";
  backdrop.color = "transparent";
  backdrop.style.setProperty("background-image", image);
  wrapper.style.setProperty("background-color", "rgb(11, 11, 14)", "important");
  home.style.setProperty("background-image", image, "important");
  home.color = "transparent";
  const blocked = ['[role="dialog"]', '[aria-modal="true"]', ".aux-drawer-popup", "[data-modal-shell]", "[data-side-panel-body]",
    '[data-browser-hole]:not([data-browser-hole="false"])', '[data-testid="settings-page"]', ".bg-card", "aside", ".wm-portal-host",
    "[popover]", "[data-select-popup]", ".compact-tooltip"];
  const others = blocked.map(kind => node(".agy-home", node(kind, root)));
  const small = node("div", root, 420);
  const overlay = node("div", root);
  overlay.position = "fixed";
  const high = node("div", root);
  high.zIndex = 2;
  const pane = node("div", root);
  pane.color = "rgba(11, 11, 14, 0.5)";
  const splitPane = node("[data-tiling-pane]", root, 750);
  const splitWrap = node("div", splitPane, 750);
  const turns = node("[data-testid='conversation-turns']", splitWrap, 750);
  turns.matches = sel => sel.split(/, */).some(s => s === "[data-testid='conversation-turns']" || s === "div");
  splitPane.matches = sel => sel.split(/, */).some(s => s === "[data-tiling-pane]" || s === "div");
  const fadeWrap = node("div", root);
  const fadeImage = "linear-gradient(to bottom, rgb(11, 11, 14), transparent)";
  fadeWrap.style.setProperty("background-color", "rgb(11, 11, 14)");
  fadeWrap.style.setProperty("background-image", fadeImage);
  const fadeComposer = node(".surface-composer", fadeWrap, 600);
  let anchors = [home, turns, fadeComposer, ...others, ...[small, overlay, high, pane].map(parent => node(".surface-composer", parent))];
  root.querySelectorAll = () => anchors;
  const dataset = { ghBg: "1", ghPreset: "aurora" };
  const head = new EventTarget();
  const env = {
    BG_ENABLED: true, bgLayer: { isConnected: true }, instanceDisposed: false, MutationObserver: Observer,
    document: { body, head, documentElement: { dataset }, getElementById: id => id === "root" ? root : null },
    isSplitPaneHidden: () => false, scheduleBgFraming: () => scheduled++,
    getComputedStyle: el => ({
      backgroundColor: el.style.getPropertyValue("background-color") || el.color || "rgb(11, 11, 14)",
      backgroundImage: el.style.getPropertyValue("background-image") || "none",
      zIndex: el.zIndex || "auto", position: el.position || "relative", opacity: "1",
    }),
  };
  const api = vm.runInNewContext(js + "\n({ healOpaqueWallpaperBlockers, parseCssAlpha, opaqueShellGradient, shellObserver, onShellSheetLoaded })", env);
  assert.equal(api.parseCssAlpha("rgb(11, 11, 14)"), 1);
  assert.equal(api.parseCssAlpha("rgb(11 11 14 / 50%)"), 0.5);
  assert.equal(api.opaqueShellGradient("linear-gradient(rgba(0, 0, 0, 0.1), rgba(0, 0, 0, 0.1)), linear-gradient(rgb(11, 11, 14), rgb(11, 11, 14))"), true);
  const heal = (remeasure = false) => api.healOpaqueWallpaperBlockers(1500, 1000, remeasure);
  const color = el => el.style.getPropertyValue("background-color");
  heal();
  for (const el of [body, root, wrapper, splitWrap, turns, fadeWrap]) assert.equal(color(el), "transparent", el.kind);
  for (const el of [...others, small, overlay, high, pane]) assert.equal(color(el), "", el.kind);
  assert.equal(fadeWrap.style.getPropertyValue("background-image"), fadeImage, "fade-to-transparent background-image must be preserved");
  assert.equal(home.style.getPropertyValue("background-image"), "none");
  assert.equal(backdrop.style.getPropertyValue("background-image"), "none");
  const once = writes;
  heal();
  assert.equal(writes, once, "steady frames must not touch inline styles");
  assert.ok(watched.has(wrapper));
  const inserted = (...addedNodes) => api.shellObserver.fn([{ type: "childList", target: head, addedNodes }]);
  const link = href => api.onShellSheetLoaded({ target: { tagName: "LINK", relList: { contains: () => true }, href } });
  inserted(...["gh-silent-quota-sync", "gemini-hakimi-peek-style"].map(id => ({ tagName: "STYLE", id })));
  link("https://fonts.googleapis.com/css2?family=Inter");
  assert.equal(scheduled, 0);
  api.shellObserver.fn([{ type: "attributes", target: wrapper }]);
  inserted({ tagName: "STYLE", id: "" }, { tagName: "STYLE", id: "another" });
  link("app://workbench/compiled_tailwind.css");
  assert.equal(scheduled, 3);
  // Round-2 P2: stylesheet removal also schedules remeasurement
  api.shellObserver.fn([{ type: "childList", target: head, addedNodes: [], removedNodes: [{ tagName: "STYLE", id: "another" }] }]);
  assert.equal(scheduled, 4);

  anchors = [chat];
  heal();
  assert.equal(home.style.getPropertyValue("background-image"), image, "detached Home restored");
  assert.equal(backdrop.style.getPropertyValue("background-image"), image);
  assert.equal(backdrop.style.getPropertyPriority("background-image"), "");
  assert.equal(home.style.getPropertyPriority("background-image"), "important");
  assert.equal(color(wrapper), "transparent");
  // P1-02: switching to Daylight must NOT restore an opaque black wrapper blocker
  dataset.ghPreset = "daylight";
  heal(true);
  assert.equal(color(wrapper), "transparent", "Daylight must keep opaque wallpaper blockers cleared");
  assert.ok(watched.has(wrapper));
  // P2-13: when a wrapper's underlying CSS becomes translucent, remeasure restores it cleanly
  const cssTranslucent = node("div", root);
  cssTranslucent.color = "rgb(11, 11, 14)";
  const cssAnchor = node(".surface-composer", cssTranslucent, 600);
  anchors = [chat, cssAnchor];
  heal();
  assert.equal(color(cssTranslucent), "transparent");
  cssTranslucent.color = "rgba(11, 11, 14, 0.3)";
  api.shellObserver.fn([{ type: "attributes", target: cssTranslucent }]);
  heal();
  assert.equal(color(cssTranslucent), "", "translucent wrapper should not remain pinned to inline transparent");
  anchors = [chat];
  dataset.ghPreset = "aurora";
  heal(true);
  wrapper.style.setProperty("background-color", "rgb(31, 32, 33)");
  anchors = [];
  heal();
  assert.equal(color(wrapper), "rgb(31, 32, 33)", "preserve newer SPA writes");
  dataset.ghBg = "0";
  heal();
  assert.equal(color(root), "");
  assert.equal(watched.size, 0);
  dataset.ghBg = "1";
  vm.runInNewContext(js + "\nhealOpaqueWallpaperBlockers(1500, 1000)", { ...env, BG_ENABLED: false });
  assert.equal(color(body), "");
});

test("Issue #35: routes invalidate framing without a resize and a stale shell flag cannot clip out the wallpaper", () => {
  let observer, frames = 0;
  vm.runInNewContext(wallpaperInjectionSection("const FRAME_OWN_UI =", "const ro = typeof ResizeObserver"), {
    MutationObserver: class { constructor(cb) { observer = cb; } observe() {} },
    document: {}, window: {}, instanceDisposed: false, workbenchSleeping: false, activeSpecEl: null, observedComposerEl: null,
    sidebarVisible: false, scheduleBgFraming: () => frames++, scheduleTitleBarSync() {},
  });
  const home = { nodeType: 1, matches: sel => sel.includes(".agy-home") };
  for (const [addedNodes, removedNodes] of [[[home], []], [[], [home]]]) {
    observer([{ type: "childList", target: {}, addedNodes, removedNodes }]);
  }
  observer([{ type: "attributes", target: {}, attributeName: "data-agy-theme" }]);
  assert.equal(frames, 3);
  const stale = {
    matches: sel => sel.includes(".agy-sheet"), querySelector: () => null,
    getBoundingClientRect: () => ({ width: 1440, height: 900 }),
  };
  const box = { width: 420, height: 800 };
  const real = { ...stale, getBoundingClientRect: () => box };
  const holes = vm.runInNewContext(wallpaperInjectionSection("function getActiveBrowserHoleRects()", "let lastFramingBgW") +
    "getActiveBrowserHoleRects()", {
    document: { querySelectorAll: sel => sel.includes("data-has-browser-hole") ? [stale, real] : [], querySelector: () => null },
    window: { innerWidth: 1440, innerHeight: 900 }, isElementOverlaidOrHidden: () => false,
  });
  assert.deepEqual([...holes], [box]);
});

function mountWallpaper({ hidden = false, focused = true, splash = false, gpu = true, smooth = false, rvfc = true, initialReadyState = 2, imageMode = "manual", play } = {}) {
  const js = wallpaperInjectionSection("  let bgLayer = null;", "  let lastReportedScreenSig =", {
    VERSION: "test", COMPANION_MTIME: 100, process: { pid: 123 },
  }) + wallpaperInjectionSection("window.__ghOnSplashEnd = () =>", "// --- Tectonic Crystal");
  const timers = new Set(), frames = [], images = [];
  let now = 1000;
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const t = [...timers].sort((a, b) => a.at - b.at)[0];
      if (!t || t.at > end) break;
      timers.delete(t);
      now = t.at;
      t.fn();
    }
    now = end;
  }
  class MockImage {
    constructor() {
      this.complete = false;
      this.naturalWidth = 0;
      images.push(this);
    }
    set src(val) {
      this._src = val;
      if (imageMode === "auto-ok") {
        this.complete = true;
        this.naturalWidth = 2560;
        this.onload?.();
      } else if (imageMode === "auto-fail") {
        this.onerror?.();
      } else if (imageMode === "decode-reject") {
        this.complete = true;
        this.naturalWidth = 2560;
        this.decode = () => Promise.reject(new Error("decode failed"));
        this.onload?.();
      }
    }
    get src() { return this._src; }
    succeed() {
      this.complete = true;
      this.naturalWidth = 2560;
      this.onload?.();
    }
    fail() {
      this.complete = false;
      this.naturalWidth = 0;
      this.onerror?.();
    }
    rejectDecode() {
      this.complete = true;
      this.naturalWidth = 2560;
      this.decode = () => Promise.reject(new Error("decode failed"));
      this.onload?.();
    }
  }
  class Element extends EventTarget {
    constructor(tag) {
      super();
      this.tag = tag;
      this.dataset = {};
      this.style = { setProperty(k, v) { this[k] = v; }, getPropertyValue(k) { return this[k] || ""; } };
      this.children = [];
      this.classList = new Set();
      this.classList.remove = (...keys) => keys.forEach(k => this.classList.delete(k));
      if (tag === "video") {
        this.paused = true;
        this.currentTime = 0;
        this.readyState = initialReadyState;
        this.videoWidth = initialReadyState >= 2 ? 3840 : 0;
        this.videoHeight = initialReadyState >= 2 ? 2160 : 0;
        if (rvfc) this.requestVideoFrameCallback = cb => { this.frame = cb; return 1; };
      }
    }
    set className(v) { v.split(" ").forEach(c => this.classList.add(c)); }
    get firstChild() { return this.children[0]; }
    get isConnected() { return this.tag === "body" || !!this.parentElement?.isConnected; }
    insertBefore(node, ref) {
      node.parentElement = this;
      this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, node);
    }
    appendChild(node) { this.insertBefore(node); }
    removeAttribute(k) { delete this[k]; }
    remove() {
      if (!this.parentElement) return;
      this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
      this.parentElement = null;
    }
    querySelectorAll(sel) {
      const all = this.children.flatMap(c => [c, ...c.querySelectorAll("*")]);
      return all.filter(el => sel.split(", ").some(s => {
        if (s === "[id]") return !!el.id;
        if (s === ".gh-bg-stage-incoming:not(.gh-bg-stage-visible)") {
          return el.classList.has("gh-bg-stage-incoming") && !el.classList.has("gh-bg-stage-visible");
        }
        if (s.startsWith("#")) return el.id === s.slice(1);
        if (s.startsWith(".")) return el.classList.has(s.slice(1));
        return s === "*" || s === el.tag;
      }));
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0]; }
    fire(name) { this.dispatchEvent(new Event(name)); }
    play() { this.paused = false; return play?.(this); }
    pause() { this.paused = true; }
    load() { this.flushed = true; }
    cancelVideoFrameCallback() { this.frame = null; }
  }
  const document = Object.assign(new EventTarget(), {
    hidden, focused, hasFocus() { return this.focused; },
    body: new Element("body"), documentElement: new Element("html"), createElement: tag => new Element(tag),
    querySelector: () => null,
  });
  document.documentElement.dataset.ghVidUnfocus = "1";
  document.documentElement.dataset.ghGpu = gpu ? "1" : "0";
  const window = Object.assign(new EventTarget(), { __ghSplashActive: splash });
  const api = vm.runInNewContext(js + "\n({ get vid() { return bgVideo; }, bgLayer, pauseBgForSleep, syncBgVideoState, crossfadeWallpaper })", {
    document, window, Date: { now: () => now }, console: { warn() {} }, Image: MockImage,
    setTimeout(fn, ms) { const timer = { fn, at: now + ms }; timers.add(timer); return timer; },
    clearTimeout(t) { timers.delete(t); }, requestAnimationFrame(cb) { frames.push(cb); },
    updateBgFraming() {}, ensureSidebarArtMounted() {}, detectTaskState() {}, triggerAutoQuotaBootCheck() {},
    instanceDisposed: false, isWorkbenchUnseen: () => document.hidden || Boolean(window.__ghWorkbenchSleeping), willPlayBootSplash: splash, hadPriorThemeMount: smooth, USE_EMBEDDED_PET: false,
    BG_LAYER_ID: "gemini-hakimi-bg-layer", BG_VIDEO_ID: "gemini-hakimi-bg-video", HOST_PLATFORM: "win32",
    BG_ENABLED: true, HAS_BG_VIDEO: true, BG_FRAMING: "canvas-cover", BG_URL: "/bg.jpg", BG_VIDEO_URL: "/bg.mp4",
  });
  return Object.assign(api, { window, document, advance, timers, frames, images,
    poster: () => api.bgLayer.querySelector("#gemini-hakimi-bg-img"),
  });
}

// Intentional change: a paused/hidden/unfocused wallpaper now arms a 6s background-video decoder-unload timer.
// That timer is not a playback/poster timeout, so these tests count only the remaining (timeout) timers.
const timeoutTimerCount = (w) => [...w.timers].filter((t) => !String(t.fn).includes("unloadBgVideoDecoder")).length;

test("Issue #35: hidden, unfocused, GPU-disabled and splash startup only time out after an uninterrupted playback attempt", () => {
  for (const opts of [{ hidden: true }, { focused: false }, { splash: true }]) {
    const w = mountWallpaper({ ...opts, imageMode: "auto-ok" });
    const v = w.vid;
    v.videoWidth = v.videoHeight = 0;
    v.fire("loadeddata");
    assert.equal(w.vid, v, "missing dimensions during an intentional pause are inconclusive");
    v.videoWidth = 3840;
    v.videoHeight = 2160;
    assert.equal(v.style.opacity, "0");
    assert.equal(w.poster().parentElement.style["--gh-stage-img"], 'url("/bg.jpg")');
    assert.equal(timeoutTimerCount(w), 0);
    w.advance(6000);
    w.window.__ghSplashActive = false;
    w.document.hidden = false;
    w.document.focused = true;
    w.document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(v.paused, false);
    w.advance(4900);
    const staleFrame = v.frame;
    w.document.documentElement.dataset.ghGpu = "0";
    w.syncBgVideoState();
    assert.equal(v.paused, true);
    assert.equal(timeoutTimerCount(w), 0);
    w.advance(5100);
    w.document.documentElement.dataset.ghGpu = "1";
    w.syncBgVideoState();
    staleFrame();
    w.advance(4999);
    assert.equal(w.vid, v);
    w.advance(1);
    assert.equal(w.vid, null);
    assert.equal(w.poster().dataset.ghVideoFallback, "1");
    assert.equal(w.bgLayer.querySelector("video"), undefined);
    assert.equal(v.flushed, true);
    assert.equal(v.src, undefined);
  }
});

test("Issue #35: an unresolved play or an advancing clock without a frame retains the 2K poster and falls back once", () => {
  const silent = mountWallpaper({ imageMode: "auto-ok", play: () => new Promise(() => {}) });
  silent.advance(5000);
  assert.equal(silent.vid, null, "even a decoder emitting no events has a deadline");
  assert.equal(silent.poster().dataset.ghVideoFallback, "1");
  const w = mountWallpaper({ imageMode: "auto-ok" });
  const v = w.vid;
  v.pause();
  v.fire("pause");
  w.advance(6000);
  assert.equal(w.vid, v, "a direct media pause must not consume the playback deadline");
  v.play();
  v.fire("playing");
  v.getVideoPlaybackQuality = () => ({ totalVideoFrames: 30, droppedVideoFrames: 0 });
  v.currentTime = 1;
  for (const event of ["loadeddata", "playing", "timeupdate"]) v.fire(event);
  assert.ok(w.poster(), "rVFC must win over quality counters and currentTime");
  w.advance(5000);
  assert.equal(w.vid, null);
  v.fire("error");
  assert.equal(w.bgLayer.querySelectorAll(".gh-bg-media-el").length, 1);
  assert.equal(w.poster().dataset.ghVideoFallback, "1");
  assert.equal(w.timers.size, 0);
});

test("Issue #35: presented frames cancel the deadline, with a dropped-frame check on legacy engines", () => {
  for (const rvfc of [true, false]) {
    const w = mountWallpaper({ rvfc, imageMode: "auto-ok" });
    const v = w.vid;
    if (rvfc) v.frame();
    else {
      let droppedVideoFrames = 5;
      v.getVideoPlaybackQuality = () => ({ totalVideoFrames: 5, droppedVideoFrames });
      v.fire("timeupdate");
      assert.ok(w.poster());
      droppedVideoFrames--;
      v.fire("timeupdate");
    }
    assert.equal(w.poster(), undefined);
    assert.equal(v.style.opacity, "");
    w.syncBgVideoState();
    w.advance(8000);
    assert.equal(w.vid, v);
    v.fire("error");
    assert.equal(w.poster().dataset.ghVideoFallback, "1", "an error after presentation must recreate the poster");
  }
});

test("Issue #35: rapid wallpaper swaps ignore late timers, stale decoder errors, play rejections and queued rAF", async () => {
  let reject;
  const w = mountWallpaper({ smooth: true, imageMode: "auto-ok", play: () => reject ? undefined : new Promise((_, fail) => { reject = fail; }) });
  const init = w.vid;
  const staleStage = init.parentElement;
  const next = { hasVideo: true, imgUrl: "/next.jpg", videoUrl: "/next.mp4", framing: "canvas-cover" };
  w.crossfadeWallpaper(next);
  const outgoing = w.vid;
  w.advance(180);
  assert.ok(outgoing.parentElement.classList.has("gh-bg-stage-visible"));
  w.crossfadeWallpaper({ ...next, imgUrl: "/new.jpg" });
  // Starting the next swap finalizes the previous reveal cleanup cleanly.
  assert.equal(staleStage.isConnected, false);
  assert.equal(init.flushed, true);
  const active = w.vid;
  reject({ name: "NotSupportedError" });
  await Promise.resolve();
  outgoing.fire("error");
  assert.equal(w.vid, active);
  assert.equal(w.bgLayer.dataset.ghVideoFallback, undefined);
  active.frame();
  assert.equal(active.style.opacity, "", "poster-first commit must hand off first-frame watch to live video");
  assert.equal(w.poster(), undefined);
  w.advance(6000);
  while (w.frames.length) w.frames.shift()();
  assert.equal(w.bgLayer.querySelectorAll(".gh-bg-media-stage").length, 1);
  assert.equal(w.bgLayer.querySelectorAll(".gh-bg-ambient-el").length, 1);
  assert.equal(active.parentElement.style["--gh-stage-img"], 'url("/new.jpg")');
  assert.equal(outgoing.flushed, true);
  assert.equal(w.timers.size, 0);
});

test("Issue #35 (Round-2 P1-01..04 & sleep): rollback, decode rejection, A->B->C rapid failure, post-video poster health, sleep pause & CDP preservation", async () => {
  const w = mountWallpaper({ initialReadyState: 0, imageMode: "manual" });
  const working = w.vid;
  working.readyState = 2;
  working.videoWidth = 3840;
  working.videoHeight = 2160;
  working.frame();
  const workingStage = working.parentElement;
  assert.equal(working.style.opacity, "");

  // P1-03 + P1-01: stalled replacement with readyState=0 keeps working stage and records swap state for CDP.
  w.crossfadeWallpaper({ hasVideo: true, imgUrl: "/broken.jpg", videoUrl: "/broken.mp4", framing: "canvas-cover", assetVersion: "v2-broken" });
  assert.match(w.window.__ghWallpaperSwapState.pendingVersion, /^test:v2-broken:/);
  // Sleep pauses the pending replacement decoder as well as the active video.
  const pendingSleepVid = w.bgLayer.querySelectorAll("video")[1];
  assert.equal(pendingSleepVid.paused, false);
  w.document.hidden = true;
  w.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(pendingSleepVid.paused, true, "hiding workbench must pause pending replacement decoder too");
  w.document.hidden = false;
  w.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(pendingSleepVid.paused, false);

  w.advance(1700);
  assert.equal(workingStage.isConnected, true, "outgoing working stage must not be retired before replacement paints");
  assert.equal(w.vid, working);
  w.advance(4000);
  assert.equal(workingStage.isConnected, true, "stalled replacement must abort and keep last working wallpaper");
  assert.equal(w.bgLayer.querySelectorAll(".gh-bg-media-stage").length, 1);
  assert.equal(w.vid, working);
  assert.equal(w.bgLayer.dataset.ghVideoFallback, undefined);
  assert.equal(w.window.__ghWallpaperSwapState.pendingVersion, "");
  assert.match(w.window.__ghWallpaperSwapState.failedVersion, /^test:v2-broken:/);

  // P1-02: explicit Image.decode() rejection must fail even when complete=true & naturalWidth>0.
  w.crossfadeWallpaper({ hasVideo: false, imgUrl: "/corrupt.jpg", framing: "canvas-cover", assetVersion: "v2-corrupt" });
  w.images[w.images.length - 1].rejectDecode();
  await Promise.resolve();
  assert.equal(workingStage.isConnected, true, "rejected decode() must NOT commit or destroy working stage");
  assert.equal(w.vid, working);
  assert.equal(w.bgLayer.querySelectorAll(".gh-bg-media-stage").length, 1);

  // P1-03 rapid A -> B(commit) -> C(fail) at 0ms before B reveals AND at 200ms after B reveals!
  w.crossfadeWallpaper({ hasVideo: true, imgUrl: "/b.jpg", videoUrl: "/b.mp4", framing: "canvas-cover", assetVersion: "v2-b" });
  w.images[w.images.length - 1].succeed();
  const vidB = w.vid;
  const stageB = vidB.parentElement;
  // Request C IMMEDIATELY (0ms, before B's 180ms reveal runs), then fail C:
  w.crossfadeWallpaper({ hasVideo: false, imgUrl: "/c-fail.jpg", framing: "canvas-cover", assetVersion: "v2-c" });
  w.images[w.images.length - 1].fail();
  assert.equal(stageB.isConnected, true, "committed stage B must survive immediate failed C swap");
  assert.equal(workingStage.isConnected, false, "older stage A must be cleaned up when B commits");
  assert.equal(w.vid, vidB);
  assert.equal(vidB.id, "gemini-hakimi-bg-video");
  assert.equal(w.bgLayer.querySelectorAll(".gh-bg-media-stage").length, 1);
  // Also test 200ms mid-reveal interruption followed by failed D:
  w.crossfadeWallpaper({ hasVideo: true, imgUrl: "/d.jpg", videoUrl: "/d.mp4", framing: "canvas-cover", assetVersion: "v2-d" });
  w.images[w.images.length - 1].succeed();
  const vidD = w.vid;
  const stageD = vidD.parentElement;
  w.advance(200);
  w.crossfadeWallpaper({ hasVideo: false, imgUrl: "/e-fail.jpg", framing: "canvas-cover", assetVersion: "v2-e" });
  w.images[w.images.length - 1].fail();
  assert.equal(stageD.isConnected, true);
  assert.equal(w.bgLayer.querySelectorAll(".gh-bg-media-stage").length, 1, "no duplicate retained stages after mid-reveal failed swap");

  // P1-04: poster fails, video presents a frame (removing poster), then video later errors -> must NOT report healthy fallback!
  w.crossfadeWallpaper({ hasVideo: true, imgUrl: "/missing2.jpg", videoUrl: "/live2.mp4", framing: "canvas-cover", assetVersion: "v2-live2" });
  w.images[w.images.length - 1].fail();
  const pendingVid = w.bgLayer.querySelectorAll("video")[1];
  pendingVid.readyState = 2;
  pendingVid.videoWidth = 3840;
  pendingVid.videoHeight = 2160;
  pendingVid.frame();
  w.advance(1000);
  assert.equal(w.vid, pendingVid);
  assert.equal(pendingVid.style.opacity, "");
  assert.equal(stageD.isConnected, false);
  // Now video errors AFTER poster had already failed and been removed:
  pendingVid.fire("error");
  assert.equal(w.vid, null);
  assert.equal(w.poster().dataset.ghImgFailed, "1", "stage must remember failed poster after video removed imgDiv");
  assert.equal(w.poster().dataset.ghVideoFallback, undefined, "failed poster must never be stamped as healthy video fallback");
  assert.equal(w.bgLayer.dataset.ghVideoFallback, undefined);

  // P1-01: verify CDP reconciliation logic preserves working mount during pending & failed swaps (and retries after 15s).
  const lc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const cdpBlockStart = lc.indexOf("            const posterVerifyUntil =");
  const cdpBlockEnd = lc.indexOf("            willHoldSplashForTarget =", cdpBlockStart);
  assert.ok(cdpBlockStart > 0 && cdpBlockEnd > cdpBlockStart);
  const evalCdpPlan = (info, chosenTargetKey, now) => ({
    ...vm.runInNewContext(
      "(() => {\n" + lc.slice(cdpBlockStart, cdpBlockEnd) + "\nreturn { mount: true };\n})()",
      { currentPrefs: { bgEnabled: true }, hasBgVideo: true, info, chosenTargetKey, now }
    )
  });
  const curVer = "11.38:v2-wpA:nat:bg1:v1:100:42";
  const nextVer = "11.38:v2-wpB:nat:bg1:v1:100:42";
  const baseInfo = { ver: curVer, hasStyle: true, hasBg: true, hasVideo: true, hasVideoFallback: false, posterVerifyUntil: 0, hasCrossfadeFn: true };
  // 3s tick while swap is pending -> preserve working mount (no destructive remount)
  assert.deepEqual(evalCdpPlan({ ...baseInfo, swapPendingVer: nextVer, swapFailedVer: "", swapFailedAt: 0 }, nextVer, 3000), { mount: false, alreadyMounted: true, preserveWorkingMount: true });
  // 6s tick right after swap failed at 5500ms -> preserve working mount (no destructive remount)
  assert.deepEqual(evalCdpPlan({ ...baseInfo, swapPendingVer: "", swapFailedVer: nextVer, swapFailedAt: 5500 }, nextVer, 6000), { mount: false, alreadyMounted: true, preserveWorkingMount: true });
  // After 15s cooldown -> retry non-destructively via crossfadeWallpaper (still no full remount)
  assert.deepEqual(evalCdpPlan({ ...baseInfo, swapPendingVer: "", swapFailedVer: nextVer, swapFailedAt: 5500 }, nextVer, 21000), { mount: false, alreadyMounted: true, retrySwap: true });
  // Broken DOM on same version -> full remount still triggers
  assert.deepEqual(evalCdpPlan({ ...baseInfo, hasBg: false, swapPendingVer: "", swapFailedVer: "", swapFailedAt: 0 }, curVer, 6000), { mount: true });
  // Round-5 P2-R5-01: same-version CDP poll at 3,000ms defers remount during bounded poster verification (posterVerifyUntil=5500),
  // while keeping hasVideoFallback=false, and triggers remount once verification expires at 5,500ms.
  assert.deepEqual(evalCdpPlan({ ...baseInfo, hasVideo: false, hasVideoFallback: false, posterVerifyUntil: 5500, swapPendingVer: "", swapFailedVer: "", swapFailedAt: 0 }, curVer, 3000), { mount: false, alreadyMounted: true, preserveWorkingMount: true });
  assert.deepEqual(evalCdpPlan({ ...baseInfo, hasVideo: false, hasVideoFallback: false, posterVerifyUntil: 5500, swapPendingVer: "", swapFailedVer: "", swapFailedAt: 0 }, curVer, 5500), { mount: true });

  // Round-3 P1-01: original poster pending when video frames -> video errors -> recreated poster must NOT
  // claim data-gh-video-fallback="1" before authoritative verification, and rejecting the superseded probe must be ignored.
  const wR3 = mountWallpaper({ imageMode: "manual" });
  const initPosterProbe = wR3.images[0];
  const initVid = wR3.vid;
  initVid.frame();
  assert.equal(wR3.poster(), undefined);
  initVid.fire("error");
  assert.equal(wR3.vid, null);
  const recreatedPoster = wR3.poster();
  const verifyProbe = wR3.images[1];
  assert.ok(recreatedPoster && verifyProbe && verifyProbe !== initPosterProbe);
  assert.equal(recreatedPoster.dataset.ghVideoFallback, undefined, "unverified recreated poster must not report healthy before decode succeeds");
  assert.equal(wR3.bgLayer.dataset.ghVideoFallback, undefined);
  // Reject original superseded probe while new verification is pending -> must leave stage/poster uncorrupted and still unhealthy
  initPosterProbe.rejectDecode();
  await Promise.resolve();
  assert.equal(recreatedPoster.dataset.ghVideoFallback, undefined);
  assert.equal(wR3.bgLayer.dataset.ghVideoFallback, undefined);
  // Now verifyProbe succeeds -> recreated poster becomes healthy fallback
  verifyProbe.succeed();
  assert.equal(recreatedPoster.dataset.ghVideoFallback, "1");
  assert.equal(wR3.bgLayer.dataset.ghVideoFallback, "1");

  // Also confirm verifyProbe decode rejection marks recreated poster failed and never healthy
  const wR3Fail = mountWallpaper({ imageMode: "manual" });
  wR3Fail.vid.frame();
  wR3Fail.vid.fire("error");
  wR3Fail.images[1].rejectDecode();
  await Promise.resolve();
  assert.equal(wR3Fail.poster().dataset.ghImgFailed, "1");
  assert.equal(wR3Fail.poster().dataset.ghVideoFallback, undefined);
  assert.equal(wR3Fail.bgLayer.dataset.ghVideoFallback, undefined);

  // Round-3 P2-01 + P2-05: native sleep pauses pending video & swap deadline even when current wallpaper is static,
  // and pending canvas-to-canvas swap never creates duplicate #gemini-hakimi-bg-ambient IDs.
  assert.match(lc, /if \(typeof postPeekPanelVisibility === "function"\) postPeekPanelVisibility\(\);\s*if \(typeof pauseBgForSleep === "function"\) pauseBgForSleep\(\);/);
  const wStatic = mountWallpaper({ imageMode: "manual" });
  wStatic.images[0].succeed();
  // Fall back current video to static so bgVideo === null
  wStatic.vid.fire("error");
  assert.equal(wStatic.vid, null);
  assert.equal(wStatic.bgLayer.querySelectorAll("#gemini-hakimi-bg-ambient").length, 1);
  wStatic.crossfadeWallpaper({ hasVideo: true, imgUrl: "/next-canvas.jpg", videoUrl: "/next-canvas.mp4", framing: "canvas-fit", assetVersion: "v2-canvas-fit" });
  assert.equal(wStatic.bgLayer.querySelectorAll("#gemini-hakimi-bg-ambient").length, 1, "pending incoming canvas ambient must not duplicate #gemini-hakimi-bg-ambient");
  assert.equal(wStatic.bgLayer.querySelectorAll(".gh-bg-ambient-el").length, 2);
  const pendingVidStatic = wStatic.bgLayer.querySelectorAll("video")[0];
  assert.equal(pendingVidStatic.paused, false);
  assert.equal(typeof pendingVidStatic.frame, "function");
  // Simulate native workbench sleep (without visibilitychange, with ghVidUnfocus="0" & unfocused)
  wStatic.document.documentElement.dataset.ghVidUnfocus = "0";
  wStatic.document.focused = false;
  wStatic.advance(500);
  wStatic.window.__ghWorkbenchSleeping = true;
  wStatic.pauseBgForSleep();
  assert.equal(pendingVidStatic.paused, true, "native sleep must pause pending decoder even when active wallpaper is static");
  assert.equal(pendingVidStatic.frame, null, "native sleep must cancel pending decoder frame watch");
  // Sleep past 5,500ms swap deadline -> swap budget must pause during sleep and not discard the pending swap
  wStatic.advance(6000);
  assert.equal(wStatic.bgLayer.querySelectorAll(".gh-bg-ambient-el").length, 2, "pending video swap must not expire while workbench is sleeping");
  assert.equal(wStatic.bgLayer.querySelectorAll("#gemini-hakimi-bg-ambient").length, 1);
  // Wake -> pending decoder resumes and commits cleanly on first frame, transferring #gemini-hakimi-bg-ambient to committed ambient
  wStatic.window.__ghWorkbenchSleeping = false;
  wStatic.syncBgVideoState();
  assert.equal(pendingVidStatic.paused, false);
  pendingVidStatic.frame();
  assert.equal(wStatic.vid, pendingVidStatic);
  assert.equal(wStatic.bgLayer.querySelectorAll("#gemini-hakimi-bg-ambient").length, 1);
  wStatic.advance(1000);
  assert.equal(wStatic.bgLayer.querySelectorAll(".gh-bg-ambient-el").length, 1);
  assert.equal(wStatic.bgLayer.querySelectorAll("#gemini-hakimi-bg-ambient").length, 1);

  // Round-4 P2-R4-01: unverified ORIGINAL poster (video fails before first frame) must NOT report healthy fallback
  // until verification succeeds, and a stalled poster verification must fail cleanly after 5,500ms.
  const wOrigStall = mountWallpaper({ imageMode: "manual" });
  wOrigStall.vid.fire("error");
  assert.equal(wOrigStall.vid, null);
  assert.equal(wOrigStall.poster().dataset.ghVideoFallback, undefined, "unverified original poster must not claim healthy fallback");
  assert.equal(wOrigStall.bgLayer.dataset.ghVideoFallback, undefined);
  assert.equal(wOrigStall.timers.size, 1, "bounded poster verification timer must be armed");
  wOrigStall.advance(5500);
  assert.equal(wOrigStall.poster().dataset.ghImgFailed, "1", "stalled poster verification must fail after timeout");
  assert.equal(wOrigStall.poster().dataset.ghVideoFallback, undefined);
  assert.equal(wOrigStall.bgLayer.dataset.ghVideoFallback, undefined);
  assert.equal(wOrigStall.timers.size, 0);

  const wOrigOk = mountWallpaper({ imageMode: "manual" });
  wOrigOk.vid.fire("error");
  assert.equal(wOrigOk.poster().dataset.ghVideoFallback, undefined);
  wOrigOk.images[wOrigOk.images.length - 1].succeed();
  assert.equal(wOrigOk.poster().dataset.ghVideoFallback, "1");
  assert.equal(wOrigOk.bgLayer.dataset.ghVideoFallback, "1");
  assert.equal(wOrigOk.timers.size, 0);

  // Round-4 P2-R4-02: poster failure during temporary sleep must NOT discard a viable pending video swap;
  // waking must resume the decoder and commit cleanly.
  const wSleepPosterFail = mountWallpaper({ imageMode: "manual" });
  wSleepPosterFail.images[0].succeed();
  wSleepPosterFail.vid.fire("error");
  assert.equal(wSleepPosterFail.vid, null);
  wSleepPosterFail.document.documentElement.dataset.ghVidUnfocus = "0";
  wSleepPosterFail.crossfadeWallpaper({ hasVideo: true, imgUrl: "/bad-poster.jpg", videoUrl: "/good-vid.mp4", framing: "canvas-fit", assetVersion: "v2-sleep-ok" });
  const pendingViableVid = wSleepPosterFail.bgLayer.querySelectorAll("video")[0];
  const swapPosterProbe = wSleepPosterFail.images[wSleepPosterFail.images.length - 1];
  wSleepPosterFail.advance(500);
  wSleepPosterFail.document.focused = false;
  wSleepPosterFail.window.__ghWorkbenchSleeping = true;
  wSleepPosterFail.pauseBgForSleep();
  assert.equal(pendingViableVid.paused, true);
  // Reject incoming poster decode DURING sleep -> viable pending video must remain connected
  swapPosterProbe.rejectDecode();
  await Promise.resolve();
  wSleepPosterFail.advance(6100);
  assert.equal(pendingViableVid.isConnected, true, "viable pending video must survive poster failure during temporary sleep");
  // Wake -> decoder resumes and commits on first frame
  wSleepPosterFail.window.__ghWorkbenchSleeping = false;
  wSleepPosterFail.syncBgVideoState();
  assert.equal(pendingViableVid.paused, false);
  pendingViableVid.frame();
  assert.equal(wSleepPosterFail.vid, pendingViableVid);
  assert.equal(pendingViableVid.id, "gemini-hakimi-bg-video");

  // Round-4 observation: smooth initial remount still assigns #gemini-hakimi-bg-ambient
  const wSmooth = mountWallpaper({ smooth: true, imageMode: "auto-ok" });
  assert.equal(wSmooth.bgLayer.querySelectorAll("#gemini-hakimi-bg-ambient").length, 1);

  // Round-5 P2-R5-01: authoritative poster verification exposes bounded data-gh-poster-verify-until and clears it on settle
  const wVerify = mountWallpaper({ imageMode: "manual" });
  wVerify.vid.fire("error");
  assert.equal(wVerify.poster().dataset.ghVideoFallback, undefined);
  assert.equal(Number(wVerify.poster().dataset.ghPosterVerifyUntil), 6500);
  wVerify.advance(3000);
  assert.equal(Number(wVerify.poster().dataset.ghPosterVerifyUntil), 6500);
  wVerify.advance(1000);
  wVerify.images[wVerify.images.length - 1].succeed();
  assert.equal(wVerify.poster().dataset.ghVideoFallback, "1");
  assert.equal(wVerify.poster().dataset.ghPosterVerifyUntil, undefined);

  // Round-5 P2-R5-02: GPU-disabled startup marks unframed video hidden and exposes failed/hung poster to CDP
  const wGpuOff = mountWallpaper({ imageMode: "manual" });
  wGpuOff.document.documentElement.dataset.ghGpu = "0";
  wGpuOff.syncBgVideoState();
  assert.equal(wGpuOff.vid.dataset.ghHiddenUnframed, "1");
  assert.equal(wGpuOff.vid.paused, true);
  assert.equal(Number(wGpuOff.poster().dataset.ghPosterVerifyUntil), 6500);
  wGpuOff.images[wGpuOff.images.length - 1].rejectDecode();
  await Promise.resolve();
  assert.equal(wGpuOff.poster().dataset.ghImgFailed, "1");
  assert.equal(wGpuOff.poster().dataset.ghPosterVerifyUntil, undefined);
  assert.equal(timeoutTimerCount(wGpuOff), 0);

  // Round-5 P2-R5-03: disabling GPU during pending video swap immediately aborts if poster already failed,
  // and keeps a bounded poster deadline if poster is still unresolved.
  const wGpuSwapFail = mountWallpaper({ imageMode: "manual" });
  wGpuSwapFail.images[0].succeed();
  wGpuSwapFail.vid.fire("error");
  wGpuSwapFail.crossfadeWallpaper({ hasVideo: true, imgUrl: "/b-bad.jpg", videoUrl: "/b-vid.mp4", framing: "canvas-fit", assetVersion: "v2-b-bad" });
  const pendingGpuVid = wGpuSwapFail.bgLayer.querySelectorAll("video")[0];
  wGpuSwapFail.advance(500);
  wGpuSwapFail.images[wGpuSwapFail.images.length - 1].rejectDecode();
  await Promise.resolve();
  assert.equal(pendingGpuVid.isConnected, true);
  wGpuSwapFail.document.documentElement.dataset.ghGpu = "0";
  wGpuSwapFail.syncBgVideoState();
  assert.equal(pendingGpuVid.isConnected, false, "disabling GPU must immediately abort pending video swap whose poster already failed");
  assert.equal(wGpuSwapFail.timers.size, 0);
  assert.equal(wGpuSwapFail.window.__ghWallpaperSwapState.pendingVersion, "");
  assert.match(wGpuSwapFail.window.__ghWallpaperSwapState.failedVersion, /^test:v2-b-bad:/);

  // Also test starting a video swap while GPU is already disabled and poster never resolves -> aborts at 5,500ms
  wGpuSwapFail.crossfadeWallpaper({ hasVideo: true, imgUrl: "/b-hang.jpg", videoUrl: "/b-hang.mp4", framing: "canvas-fit", assetVersion: "v2-b-hang" });
  const pendingHangVid = wGpuSwapFail.bgLayer.querySelectorAll("video")[0];
  assert.equal(pendingHangVid.paused, true);
  wGpuSwapFail.advance(5499);
  assert.equal(pendingHangVid.isConnected, true);
  wGpuSwapFail.advance(1);
  assert.equal(pendingHangVid.isConnected, false, "unresolved poster swap under GPU=0 must abort at 5,500ms");
  assert.equal(wGpuSwapFail.window.__ghWallpaperSwapState.pendingVersion, "");
  assert.match(wGpuSwapFail.window.__ghWallpaperSwapState.failedVersion, /^test:v2-b-hang:/);

  // Round-6 P2-R6-01: splash replay (and deferred-focus replay) syncs pending swap state so
  // active splash pauses pending video B + its swap deadline instead of aborting B mid-splash.
  const splashSrc = fs.readFileSync(path.join(source, "splash-choreography.js"), "utf8");
  const splashActivations = splashSrc.match(/window\.__ghSplashActive = true;\s*try \{\s*if \(typeof window\.__ghSyncBgVideoState === "function"\) window\.__ghSyncBgVideoState\(\);\s*\} catch \{\}/g) || [];
  assert.equal(splashActivations.length, 2, "both splash activation and deferred-focus replay must sync background video state");
  for (const rejectPoster of [false, true]) {
    const wSplashSwap = mountWallpaper({ imageMode: "manual" });
    wSplashSwap.images[0].succeed();
    wSplashSwap.vid.fire("error");
    assert.equal(wSplashSwap.vid, null);
    wSplashSwap.crossfadeWallpaper({ hasVideo: true, imgUrl: "/splash-b.jpg", videoUrl: "/splash-b.mp4", framing: "canvas-fit", assetVersion: "v2-splash-b" });
    const pendingSplashVid = wSplashSwap.bgLayer.querySelectorAll("video")[0];
    if (rejectPoster) {
      wSplashSwap.images[wSplashSwap.images.length - 1].rejectDecode();
      await Promise.resolve();
    }
    wSplashSwap.advance(1000);
    // Splash replay starts at 1,000ms and invokes __ghSyncBgVideoState
    wSplashSwap.window.__ghSplashActive = true;
    wSplashSwap.syncBgVideoState();
    assert.equal(pendingSplashVid.paused, true);
    assert.equal(wSplashSwap.timers.size, 0, "splash activation must pause pending swap deadline while GPU is enabled");
    // Splash runs past 5,500ms (ends at 5,850ms) -> B must NOT be aborted during splash
    wSplashSwap.advance(4850);
    assert.equal(pendingSplashVid.isConnected, true);
    // Splash exits -> B resumes and commits cleanly on first frame
    wSplashSwap.window.__ghSplashActive = false;
    wSplashSwap.syncBgVideoState();
    assert.equal(pendingSplashVid.paused, false);
    pendingSplashVid.frame();
    assert.equal(wSplashSwap.vid, pendingSplashVid);
    assert.equal(pendingSplashVid.id, "gemini-hakimi-bg-video");
  }
});

test("Issue #35: recycle only promotes a live replacement after a presented frame", () => {
  const w = mountWallpaper();
  const live = w.vid;
  live.frame();
  w.crossfadeWallpaper({ isRecycle: true });
  w.advance(3200);
  assert.equal(w.vid, live);
  assert.equal(live.paused, false);
  assert.equal(w.bgLayer.querySelectorAll("video").length, 1);
  w.crossfadeWallpaper({ isRecycle: true });
  w.document.hidden = true;
  w.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(w.bgLayer.querySelectorAll("video").length, 1, "sleep aborts the hidden decoder immediately");
  assert.equal(timeoutTimerCount(w), 0);
  w.document.hidden = false;
  w.document.dispatchEvent(new Event("visibilitychange"));
  w.crossfadeWallpaper({ isRecycle: true });
  const replacement = w.bgLayer.querySelectorAll("video")[1];
  replacement.frame();
  w.advance(4000);
  assert.equal(w.vid, replacement);
  assert.equal(live.flushed, true);
  assert.equal(w.bgLayer.querySelectorAll("video").length, 1);
});

test("Issue #35: CDP and injection agree on fallback, missing layers and empty stages", () => {
  const lc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const guard = lc.slice(lc.indexOf("  if (\n    window.__geminiHakimiLoopVersion === TARGET_VERSION"), lc.indexOf('  if (!document.body || !document.head) return "not-ready";'));
  const probe = vm.runInNewContext(lc.match(/const WORKBENCH_PROBE_EXPR = ([\s\S]*?);\n\nconst cachedScriptsByMode/)[1]);
  let hasLayer = true, hasMedia = true, imgFailed = false;
  const layer = {
    querySelector: sel => hasMedia && !imgFailed && sel === '.gh-bg-media-stage > .gh-bg-media-el[id]:not([data-gh-img-failed="1"])',
  };
  const env = {
    window: { __geminiHakimiLoopVersion: "v1" }, TARGET_VERSION: "v1", BG_ENABLED: true, HAS_BG_VIDEO: true,
    THEME_STYLE_ID: "gemini-hakimi-theme-style", BG_LAYER_ID: "gemini-hakimi-bg-layer", BG_VIDEO_ID: "gemini-hakimi-bg-video",
    document: {
      getElementById: id => id === env.THEME_STYLE_ID ? {} : (id === env.BG_LAYER_ID && hasLayer ? layer : null),
      querySelector: sel => hasLayer && hasMedia && !imgFailed && sel === '#gemini-hakimi-bg-img[data-gh-video-fallback="1"]:not([data-gh-img-failed="1"])',
    },
  };
  const testGuard = () => vm.runInNewContext("(() => {" + guard + "})()", env);
  const info = vm.runInNewContext(probe, env);
  assert.ok(info.hasStyle && info.hasBg && !info.hasVideo && info.hasVideoFallback);
  assert.equal(testGuard(), "already-mounted");
  imgFailed = true;
  assert.equal(vm.runInNewContext(probe, env).hasBg, false, "failed fallback poster must not report healthy hasBg");
  assert.equal(vm.runInNewContext(probe, env).hasVideoFallback, false);
  assert.equal(testGuard(), undefined);
  imgFailed = false;
  env.HAS_BG_VIDEO = false;
  hasMedia = false;
  assert.equal(vm.runInNewContext(probe, env).hasBg, false);
  assert.equal(testGuard(), undefined);
  hasLayer = false;
  assert.equal(vm.runInNewContext(probe, env).hasBg, false);
  assert.equal(testGuard(), undefined);
  env.BG_ENABLED = false;
  assert.equal(testGuard(), "already-mounted");

  // Round-5 P2-R5-02: under ghGpu="0", an unframed opacity:0 video cannot satisfy hasBg or hasVideo once its poster fails.
  let gpuOffPosterFailed = true;
  const deferred = mountWallpaper({ splash: true, gpu: false });
  const gpuEnv = {
    window: { __geminiHakimiLoopVersion: "v1" }, TARGET_VERSION: "v1", BG_ENABLED: true, HAS_BG_VIDEO: true,
    THEME_STYLE_ID: "gemini-hakimi-theme-style", BG_LAYER_ID: "gemini-hakimi-bg-layer", BG_VIDEO_ID: "gemini-hakimi-bg-video",
    document: {
      documentElement: { dataset: { ghGpu: "0" } },
      getElementById: id => {
        if (id === gpuEnv.THEME_STYLE_ID) return {};
        if (id === gpuEnv.BG_LAYER_ID) {
          return {
            querySelector: sel => sel.includes(':not([data-gh-hidden-unframed="1"])') ? (!gpuOffPosterFailed || deferred.vid.dataset.ghHiddenUnframed !== "1") : true,
          };
        }
        if (id === gpuEnv.BG_VIDEO_ID) return deferred.vid;
        return null;
      },
      querySelector: sel => {
        if (sel === '#gemini-hakimi-bg-img:not([data-gh-img-failed="1"])') return !gpuOffPosterFailed;
        return null;
      },
    },
  };
  // Intentional change: a video whose src is still deferred (cold, never decoded) now counts as present in the CDP probe.
  // This assertion targets a real unframed video with a failed poster, so clear the deferred marker for it and restore afterwards.
  const savedDeferredSrc = deferred.vid.dataset.ghDeferredSrc;
  delete deferred.vid.dataset.ghDeferredSrc;
  const gpuFailedInfo = vm.runInNewContext(probe, gpuEnv);
  assert.equal(gpuFailedInfo.hasBg, false, "GPU=0 with failed poster and unframed video must report hasBg=false");
  assert.equal(gpuFailedInfo.hasVideo, false, "GPU=0 with failed poster and unframed video must report hasVideo=false");
  assert.equal(vm.runInNewContext("(() => {" + guard + "})()", gpuEnv), undefined);
  if (savedDeferredSrc !== undefined) deferred.vid.dataset.ghDeferredSrc = savedDeferredSrc;
  gpuOffPosterFailed = false;
  const gpuHealthyInfo = vm.runInNewContext(probe, gpuEnv);
  assert.equal(gpuHealthyInfo.hasBg, true);
  assert.equal(gpuHealthyInfo.hasVideo, true);
  assert.equal(vm.runInNewContext("(() => {" + guard + "})()", gpuEnv), "already-mounted");

  gpuEnv.document.documentElement.dataset.ghGpu = "1";
  assert.equal(deferred.vid.src, undefined);
  const deferredInfo = vm.runInNewContext(probe, gpuEnv);
  assert.ok(deferredInfo.hasBg && deferredInfo.hasVideo, "a cold, deferred video must satisfy the CDP probe");
  assert.equal(vm.runInNewContext("(() => {" + guard + "})()", gpuEnv), "already-mounted");
});

test("Issue #35: Windows hidden cover release at 675ms leaves playback paused until splash completion", async () => {
  const src = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const from = src.indexOf("if (splashHoldTargets.size > 0) {");
  const held = src.slice(from, src.indexOf("if (USE_EMBEDDED_PET && (!primaryEmbeddedWsUrl", from));
  const w = mountWallpaper({ splash: true });
  let releases = 0, frames = 0;
  const logs = [];
  w.window.__ghHoldSplash = true;
  w.window.__ghReleaseSplash = () => releases++;
  const probe = vm.runInNewContext("(async now => {" + held + "})", {
    IS_LINUX: false, splashHoldTargets: new Map([["ws", { startedAt: 0 }]]),
    ensureCoverState: async () => "hidden", console: { log: line => logs.push(line) },
    cdpSend: async (_, [command]) => vm.runInNewContext(command.params.expression, { window: w.window }),
  });
  await probe(300);
  assert.equal(releases, 0);
  await probe(675);
  assert.equal(releases, 1);
  assert.match(logs[0], /reason=hidden, waited=675ms/);
  assert.equal(w.window.__ghHoldSplash, false);
  w.advance(6000);
  assert.ok(w.vid.paused && w.poster());
  w.window.__ghSplashActive = false;
  vm.runInNewContext(wallpaperInjectionSection("window.__ghOnSplashEnd = () =>", "// --- Tectonic Crystal") +
    "window.__ghOnSplashEnd()", {
    window: w.window, instanceDisposed: false, BG_ENABLED: true, updateBgFraming: () => frames++,
    ensureSidebarArtMounted() {}, detectTaskState() {}, triggerAutoQuotaBootCheck() {},
  });
  assert.equal(frames, 1);
  assert.equal(w.vid.paused, false);
  w.vid.frame();
  assert.equal(w.poster(), undefined);
});

test("Issue #35: stale image and video requests reject mismatched ranges, duplicate v params, and version fallback previews", () => {
  const lc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const routes = lc.slice(lc.indexOf('    if (reqUrl.pathname === "/theme/bg.jpg")'), lc.indexOf("    const galleryPreviewMatch ="));
  const version = lc.match(/function getAssetVersion\([\s\S]*?\n\}/)[0];
  const mtimes = { "bg.jpg": 123, "preview.jpg": 200, "bg.mp4": 456 };
  const active = { id: "shattered_prism", framing: "canvas-cover", hasImage: true, imagePath: "bg.jpg", previewPath: "preview.jpg", hasVideo: true, videoPath: "bg.mp4" };
  const currentPrefs = { bgEnabled: true, bgMode: "video", bgVideoRes: "original" };
  let cache = null, status = 200, headers = {};
  const req = { headers: {} };
  const res = {
    writeHead(code, hdrs) { status = code; headers = hdrs || {}; },
    end() {},
  };
  const { getAssetVersion, serve } = vm.runInNewContext(version + "\n({ getAssetVersion, serve(reqUrl) {" + routes + "} })", {
    currentPrefs, resolveActiveWallpaper: () => active, PLATES_DIR: "", BG_PATH: "fallback.jpg", adaptiveVideoSwapNonce: 0,
    fs: { statSync: p => ({ mtimeMs: mtimes[p] || 0 }), existsSync: p => Boolean(mtimes[p]) }, path, VALID_BG_VIDEO_RES: ["original", "1080p"],
    resolveEffectiveAdaptiveScreen: () => ({ w: 3840, h: 2160 }),
    wallpaperTranscoder: { resolveVideoForServing: () => ({ adapted: false }) },
    req, res, serveFileWithRange: (_req, _res, _file, _type, header) => { status = 200; cache = header; },
  });
  const key = getAssetVersion();
  assert.match(key, /^v2-/, "schema prefix must bust legacy v11.37.1 immutable cache entries");
  for (const ext of ["jpg", "mp4"]) {
    const url = new URL("http://localhost/theme/bg." + ext + "?v=" + key);
    serve(url);
    assert.equal(cache, "", "current request retains normal versioned cache policy");
    active.id = "default";
    serve(url);
    assert.equal(cache, "no-store");
    active.id = "shattered_prism";
    // Duplicate v parameter (?v=&v=<key>) must never bypass stale detection
    serve(new URL("http://localhost/theme/bg." + ext + "?v=&v=" + key));
    assert.equal(cache, "no-store");
  }
  // Stale Range request for a previously selected video must return 410 no-store (never mix new bytes as 206)
  active.id = "default";
  req.headers.range = "bytes=1024-2047";
  cache = null;
  serve(new URL("http://localhost/theme/bg.mp4?v=" + key));
  assert.equal(status, 410);
  assert.equal(headers["Cache-Control"], "no-store");
  assert.equal(cache, null);
  req.headers.range = undefined;
  active.id = "shattered_prism";

  // Stale Range request after switching to an image-only wallpaper must also return 410 no-store
  active.hasVideo = false;
  req.headers.range = "bytes=2048-4095";
  status = 200;
  headers = {};
  serve(new URL("http://localhost/theme/bg.mp4?v=" + key));
  assert.equal(status, 410);
  assert.equal(headers["Cache-Control"], "no-store");
  req.headers.range = undefined;
  serve(new URL("http://localhost/theme/bg.mp4?v=" + key));
  assert.equal(status, 404);
  assert.equal(headers["Cache-Control"], "no-store");
  active.hasVideo = true;

  currentPrefs.bgVideoRes = "1080p";
  serve(new URL("http://localhost/theme/bg.mp4?v=" + key));
  assert.equal(cache, "no-store");

  // Replacing fallback previewPath when full image is absent must change the asset version
  active.hasImage = false;
  const previewKey1 = getAssetVersion();
  mtimes["preview.jpg"] = 999;
  const previewKey2 = getAssetVersion();
  assert.notEqual(previewKey1, previewKey2);
});

test("Issue #35: CSS Color 4 shell colors (oklch/oklab/color()), transparent gradient guard, GPU/glass precedence and snap-target glow", () => {
  const script = wallpaperInjectionSection("const SHELL_EXCLUSIONS =", "// Always-mounted Composer Peeking", {
    GRAIN_TILE_URL: "grain", SILK_TILE_URL: "silk", BUBBLE_PLATE_URL: "bubble", COMPOSER_PLATE_URL: "composer", CARD_PLATE_URL: "card",
  });
  const styles = [];
  vm.runInNewContext(script, {
    BG_ENABLED: true, THEME_STYLE_ID: "theme", BG_LAYER_ID: "bg", FX_VEIL_ID: "fx", THEME_VEIL_ID: "veil",
    CUSTOM_WALLPAPER: true, CANVAS_FIT: false, CANVAS_COVER: true, BG_URL: "bg.jpg",
    document: { createElement: () => ({}), head: { prepend: el => styles.unshift(el), appendChild: el => styles.push(el) } },
  });
  const css = styles[1].textContent;
  const lc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const peekCss = lc.slice(
    lc.indexOf(".surface-composer.gh-composer-snap-target {"),
    lc.indexOf("/* Always keep Antigravity's native Version Update")
  );
  assert.match(css, /@layer ghWallpaper[\s\S]*?html:not\(\[data-gh-glass="off"\]\):not\(\[data-gh-gpu="0"\]\) \.surface-composer-card\s*\{[^}]*backdrop-filter:[^}]*!important;/);
  assert.match(css, /@layer ghWallpaper[\s\S]*?html\[data-gh-preset="daylight"\]:not\(\[data-gh-glass="off"\]\):not\(\[data-gh-gpu="0"\]\) body \.surface-composer-card[\s\S]*?backdrop-filter:[^}]*!important;/);
  const daylightStart = css.indexOf('html[data-gh-preset="daylight"] body .surface-composer-card');
  const daylightGlassStart = css.indexOf('html[data-gh-preset="daylight"]:not([data-gh-glass="off"])', daylightStart);
  assert.ok(daylightStart > 0 && daylightGlassStart > daylightStart + 20, "expected non-empty unconditional Daylight composer rule slice");
  const unconditionalDaylightCard = css.slice(daylightStart, daylightGlassStart);
  assert.doesNotMatch(unconditionalDaylightCard, /backdrop-filter/, "unconditional layered Daylight composer rule must not override glass=off or gpu=0");
  assert.match(css, /#gemini-hakimi-bg-ambient\.gh-bg-stage-incoming,\s*\.gh-bg-ambient-el\.gh-bg-stage-incoming\s*\{\s*opacity:\s*0;\s*\}/);
  assert.match(css, /html\[data-gh-preset="daylight"\] #gemini-hakimi-bg-ambient\.gh-bg-stage-incoming,\s*html\[data-gh-preset="daylight"\] \.gh-bg-ambient-el\.gh-bg-stage-incoming\s*\{\s*opacity:\s*0;\s*\}/);
  assert.match(css, /@layer ghDaylightSurfaces[\s\S]*?html\[data-gh-preset="daylight"\]:is\(\[data-gh-glass="off"\], \[data-gh-gpu="0"\]\)[\s\S]*?backdrop-filter:\s*none\s*!important;/);
  assert.match(css, /@layer ghWallpaper\s*\{\s*html:is\(\[data-gh-glass="off"\], \[data-gh-gpu="0"\]\) \*,[\s\S]*?backdrop-filter:\s*none\s*!important;/);
  assert.match(peekCss, /@layer ghWallpaper\s*\{\s*html \.surface-composer\.gh-composer-snap-target,[\s\S]*?box-shadow:[^}]*!important;/);

  const js = wallpaperInjectionSection("const SHELL_EXCLUSIONS =", "const themeStyle =") +
    wallpaperInjectionSection("const shellOverrides =", "function updateBgFraming()");
  const api = vm.runInNewContext(js + "\n({ parseCssAlpha, opaqueShellGradient })", {
    BG_ENABLED: false, MutationObserver: class {}, document: { head: new EventTarget() },
  });
  assert.equal(api.parseCssAlpha("oklch(0.145 0 0)"), 1);
  assert.equal(api.parseCssAlpha("oklch(0.145 0 0 / 0.92)"), 0.92);
  assert.equal(api.parseCssAlpha("oklch(0.145 0 0 / 40%)"), 0.4);
  assert.equal(api.parseCssAlpha("oklch(0.145 0 0 / none)"), 0);
  assert.equal(api.parseCssAlpha("oklab(0.14 0 0)"), 1);
  assert.equal(api.parseCssAlpha("color(srgb 0.04 0.04 0.05)"), 1);
  assert.equal(api.parseCssAlpha("color(display-p3 0.05 0.05 0.07 / 90%)"), 0.9);
  assert.equal(api.parseCssAlpha("color(srgb 0.04 0.04 0.05 / 0.25)"), 0.25);
  assert.equal(api.parseCssAlpha("hsl(240 10% 5%)"), 1);
  assert.equal(api.parseCssAlpha("hsla(240, 10%, 5%, 0.5)"), 0.5);
  assert.equal(api.parseCssAlpha("transparent"), 0);
  assert.equal(api.opaqueShellGradient("linear-gradient(oklch(0.145 0 0), oklch(0.18 0 0))"), true);
  assert.equal(api.opaqueShellGradient("linear-gradient(color(srgb 0.04 0.04 0.05), color(srgb 0.06 0.06 0.08))"), true);
  assert.equal(api.opaqueShellGradient("linear-gradient(rgba(0, 0, 0, 0.1), rgba(0, 0, 0, 0.1)), linear-gradient(rgb(11, 11, 14), rgb(11, 11, 14))"), true);
  assert.equal(api.opaqueShellGradient("linear-gradient(to bottom, rgb(11, 11, 14), rgb(11, 11, 14), transparent)"), false);
  assert.equal(api.opaqueShellGradient("linear-gradient(oklch(0.145 0 0), oklch(0.145 0 0 / 0.2))"), false);
});

test("Issue #36: PDF.js and react-pdf text/annotation layers clear shadows, preserve highlights, and isolate marks, links & forms across all presets", () => {
  const script = wallpaperInjectionSection("const SHELL_EXCLUSIONS =", "// Always-mounted Composer Peeking", {
    GRAIN_TILE_URL: "grain", SILK_TILE_URL: "silk", BUBBLE_PLATE_URL: "bubble", COMPOSER_PLATE_URL: "composer", CARD_PLATE_URL: "card",
  });
  const styles = [];
  vm.runInNewContext(script, {
    BG_ENABLED: true, THEME_STYLE_ID: "theme", BG_LAYER_ID: "bg", FX_VEIL_ID: "fx", THEME_VEIL_ID: "veil",
    CUSTOM_WALLPAPER: true, CANVAS_FIT: false, CANVAS_COVER: true, BG_URL: "bg.jpg",
    document: { createElement: () => ({}), head: { prepend: el => styles.unshift(el), appendChild: el => styles.push(el) } },
  });
  const css = styles[1].textContent;
  const darkSelIdx = css.indexOf("html ::selection {");
  const fgShadowIdx = css.indexOf("html .text-foreground {");
  const daylightSelIdx = css.indexOf('html[data-gh-preset="daylight"] ::selection {');
  const pdfShadowMatch = css.match(/html :is\(body, #root\) :is\(\.textLayer, \.react-pdf__Page__textContent, \.annotationLayer, \.react-pdf__Page__annotations\),[\s\S]*?\{[^}]*text-shadow:\s*none\s*!important;[^}]*\}/);
  const pdfMarkMatch = css.match(/html :is\(body, #root\) :is\(\.textLayer, \.react-pdf__Page__textContent\) mark\s*\{([^}]*)\}/);
  const pdfSelMatch = css.match(/html body :is\(\.textLayer, \.react-pdf__Page__textContent\)::selection,\s*html body :is\(\.textLayer, \.react-pdf__Page__textContent\) ::selection,\s*html\[data-gh-preset="daylight"\] body :is\(\.textLayer, \.react-pdf__Page__textContent\)::selection,\s*html\[data-gh-preset="daylight"\] body :is\(\.textLayer, \.react-pdf__Page__textContent\) ::selection\s*\{([^}]*)\}/);
  assert.ok(darkSelIdx >= 0 && fgShadowIdx > darkSelIdx && daylightSelIdx > fgShadowIdx);
  assert.ok(pdfShadowMatch, "expected PDF text & annotation layer text-shadow reset rule");
  assert.ok(pdfMarkMatch, "expected PDF text layer search <mark> isolation rule");
  assert.ok(pdfSelMatch, "expected PDF text layer ::selection override for both dark and Daylight presets");
  assert.ok(pdfShadowMatch.index > daylightSelIdx, "PDF text-shadow reset must appear after dark and Daylight typography rules");
  assert.ok(pdfSelMatch.index > daylightSelIdx, "PDF ::selection override must appear after dark and Daylight ::selection rules");
  assert.match(pdfMarkMatch[1], /color:\s*transparent\s*!important;/);
  assert.match(pdfMarkMatch[1], /border:\s*none\s*!important;/);
  assert.match(pdfMarkMatch[1], /padding:\s*0\s*!important;/);
  assert.match(css, /@layer ghWallpaper\s*\{\s*:where\(html :is\(body, #root\) :is\(\.textLayer, \.react-pdf__Page__textContent\) mark\)\s*\{\s*background-color:\s*rgba\(255, 224, 102, 0\.38\);\s*\}\s*\}/);
  const selBody = pdfSelMatch[1];
  assert.match(selBody, /color:\s*transparent\s*!important;/);
  assert.match(selBody, /-webkit-text-fill-color:\s*transparent\s*!important;/);
  assert.match(selBody, /text-shadow:\s*none\s*!important;/);
  assert.doesNotMatch(selBody, /background\s*:/, "PDF ::selection must preserve translucent selection highlight background");
  assert.doesNotMatch(pdfSelMatch[0], /annotationLayer|react-pdf__Page__annotations/, "PDF annotation popups/inputs must keep visible selection text");
  assert.match(css, /html body :is\(\.textLayer, \.react-pdf__Page__textContent\) \.text-transparent::selection\s*\{\s*background:\s*rgba\(154, 184, 255, 0\.36\)\s*!important;\s*\}/);
  assert.match(css, /html\[data-gh-preset="daylight"\] body :is\(\.textLayer, \.react-pdf__Page__textContent\) \.text-transparent::selection\s*\{\s*background:\s*rgba\(88, 152, 252, 0\.24\)\s*!important;\s*\}/);
  assert.match(css, /html\[data-gh-preset="daylight"\] :is\(input:not\(\[type="button"\], \[type="submit"\], \[type="reset"\]\), textarea, \[contenteditable="true"\]\):not\(\.text-transparent\):not\(:where\(\.annotationLayer, \.react-pdf__Page__annotations, \.textLayer, \.react-pdf__Page__textContent\) \*\)/);
  assert.match(css, /mark:not\(:where\(\.textLayer, \.react-pdf__Page__textContent\) \*\)/);
});

splashCases(mountWallpaper);

test("Issue #37: missing wallpaper hook still honors focus, first-frame ownership and splash replay", () => {
  const plays = [];
  const w = mountWallpaper({ splash: true, focused: false, imageMode: "auto-ok", play: v => { plays.push(v.src); } });
  delete w.window.__ghSyncBgVideoState;
  const v = w.vid;
  w.window.__ghSplashActive = false;
  w.window.__ghOnSplashEnd();
  assert.equal(v.src, undefined, "an unfocused exit must respect pause-on-unfocus");
  assert.deepEqual(plays, []);
  w.document.focused = true;
  w.window.__ghOnSplashEnd();
  assert.deepEqual(plays, ["/bg.mp4"]);
  assert.equal(v.preload, "auto");
  const staleFrame = v.frame;
  w.window.__ghSplashActive = true;
  w.syncBgVideoState();
  assert.equal(v.paused, true);
  staleFrame();
  w.advance(6000);
  assert.ok(w.poster(), "a stale frame must not uncover a paused video during replay");
  w.window.__ghSplashActive = false;
  w.window.__ghOnSplashEnd();
  assert.deepEqual(plays, ["/bg.mp4", "/bg.mp4"]);
  v.frame();
  assert.equal(w.poster(), undefined);
});

test("Issue #37: GPU-disabled boot keeps a single 5.5s poster deadline across splash exit", () => {
  const w = mountWallpaper({ splash: true, gpu: false });
  const v = w.vid;
  assert.equal(Number(w.poster().dataset.ghPosterVerifyUntil), 6500);
  w.advance(3000);
  w.window.__ghSplashActive = false;
  w.window.__ghOnSplashEnd();
  assert.equal(w.images.length, 1);
  w.advance(2499);
  assert.equal(w.poster().dataset.ghImgFailed, undefined);
  w.advance(1);
  assert.equal(w.poster().dataset.ghImgFailed, "1");
  assert.equal(v.src, undefined);
  assert.ok(v.paused);
  w.document.documentElement.dataset.ghGpu = "1";
  w.syncBgVideoState();
  assert.equal(v.src, "/bg.mp4");
  v.frame();
  assert.equal(w.poster(), undefined);
});

test("Issue #37: swaps during splash defer both decoders, then start only the chosen wallpaper", () => {
  for (const result of ["poster", "frame", "abort", "superseded"]) {
    const plays = [];
    const w = mountWallpaper({ splash: true, play: v => { plays.push(v.src); } });
    const original = w.vid;
    w.images[0].succeed();
    w.crossfadeWallpaper({ hasVideo: true, imgUrl: "/b.jpg", videoUrl: "/b.mp4", assetVersion: "b" });
    const incoming = w.bgLayer.querySelectorAll("video")[1];
    if (result === "poster") w.images[1].succeed();
    else w.images[1].fail();
    w.advance(6000);
    assert.equal(incoming.src, undefined);
    assert.equal(incoming.dataset.ghDeferredSrc, "/b.mp4");
    assert.deepEqual(plays, []);
    w.window.__ghSplashActive = false;
    w.window.__ghOnSplashEnd();
    assert.deepEqual(plays, ["/b.mp4"]);
    if (result === "abort") {
      incoming.fire("error");
      assert.equal(w.vid, original);
      assert.deepEqual(plays, ["/b.mp4", "/bg.mp4"]);
      assert.equal(incoming.isConnected, false);
    } else if (result === "superseded") {
      w.crossfadeWallpaper({ hasVideo: true, imgUrl: "/c.jpg", videoUrl: "/c.mp4", assetVersion: "c" });
      w.images[2].succeed();
      assert.deepEqual(plays, ["/b.mp4", "/c.mp4"]);
      assert.equal(incoming.isConnected, false);
      assert.equal(w.vid.src, "/c.mp4");
    } else {
      incoming.frame();
      w.advance(800);
      assert.equal(w.vid, incoming);
      assert.equal(original.isConnected, false);
      assert.equal(original.dataset.ghDeferredSrc, undefined);
      assert.equal(original.flushed, undefined, "an empty media element needs no load() to release a decoder");
      assert.equal(w.poster(), undefined);
    }
  }
});

test("Issue #37: cold-boot splash defers wallpaper video decode, uses Path2D/batched 60fps rendering, caps sidebar mist & skips no-op native panel blur", () => {
  // 1) Deferred cold-boot <video> loading during boot splash: zero preload/src contention while splash plays, materializes on exit
  const wSplash = mountWallpaper({ splash: true, imageMode: "auto-ok" });
  const v = wSplash.vid;
  assert.equal(v.preload, "none", "boot splash must keep background video preload=none to avoid cold-boot decoder contention");
  assert.equal(v.src, undefined, "boot splash must not attach video src before splash finishes");
  assert.equal(v.dataset.ghDeferredSrc, "/bg.mp4");
  assert.equal(v.paused, true);
  assert.ok(wSplash.poster(), "2K static poster stays mounted underneath splash");
  wSplash.advance(6000);
  assert.equal(wSplash.vid, v, "deferred video must not trigger stall fallback during splash");

  // Once splash finishes, syncBgVideoState materializes src, sets preload=auto, arms frame watch and starts playback
  wSplash.window.__ghSplashActive = false;
  wSplash.syncBgVideoState();
  assert.equal(v.preload, "auto");
  assert.equal(v.src, "/bg.mp4");
  assert.equal(v.dataset.ghDeferredSrc, undefined);
  assert.equal(v.paused, false);
  v.frame();
  assert.equal(v.style.opacity, "");
  assert.equal(wSplash.poster(), undefined);

  // Non-splash startup mounts video immediately as before
  const wNormal = mountWallpaper({ splash: false, imageMode: "auto-ok" });
  assert.equal(wNormal.vid.preload, "auto");
  assert.equal(wNormal.vid.src, "/bg.mp4");
  assert.equal(wNormal.vid.dataset.ghDeferredSrc, undefined);

  // 2) Splash choreography eliminates per-letter drop-shadow filter churn, premature dissolve wake, and adds Path2D + 60fps Windows pacing + adaptive DPR
  const splashSrc = fs.readFileSync(path.join(source, "splash-choreography.js"), "utf8");
  assert.doesNotMatch(splashSrc, /charEls\[ci\]\.style\.filter\s*=/, "splash title shimmer must not mutate per-letter drop-shadow filters every frame");
  assert.doesNotMatch(splashSrc, /elapsed >= DISSOLVE_AT - 0\.24[\s\S]{0,60}wakeBgBeforeDissolve/, "splash must not wake 4K video decoder during dissolve fade-out");
  assert.match(splashSrc, /facePath: localPath\(P, P\.pts\)/);
  assert.match(splashSrc, /baseC\.gradCache/);

  // 3) Sidebar mist offscreen bake capped <=144px, atlas oversample bounded <=3, and post-splash mount staggered
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  assert.match(lcSrc, /const mistScale = Math\.min\(0\.75, 144 \/ Math\.max\(1, W, H\)\);/);
  assert.match(lcSrc, /const q = Math\.min\(3, artDpr \* 2\)/);
  assert.match(lcSrc, /window\.__ghPostSplashArtTimer = setTimeout/);

  // 4) Standalone native pet Quick Panel disables no-op 34px backdrop-filter and Pomodoro drops per-frame shadowBlur
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  assert.match(petHtml, /html\[data-gh-native-host="1"\] body\.panel-only #quick-panel\s*\{[\s\S]*?backdrop-filter:\s*none\s*!important;/);
  const pomoSection = petHtml.slice(petHtml.indexOf("// 1. Focus Pomodoro 3D depth-split"), petHtml.indexOf("// 2. Active Easter Egg Special Overlays"));
  assert.doesNotMatch(pomoSection, /\.shadowBlur\s*=/, "active Pomodoro ring must avoid per-frame shadowBlur");
  assert.match(pomoSection, /drawGlowStarCached\(/);
});
