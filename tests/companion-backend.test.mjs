// node --test tests/companion-backend.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { spawn } from "node:child_process";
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
import { createTranscriptReader } from "../gemini-loop/companion-transcripts.mjs";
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

test("106-pack v2 cache-buster stamps and dev-branch pack lookup stay consistent", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const versionMeta = JSON.parse(fs.readFileSync(path.join(source, "version.json"), "utf8"));
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const companionSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const updaterSrc = fs.readFileSync(path.join(source, "updater.mjs"), "utf8");

  assert.equal(manifest.layoutVersion, "wide-3x2-esrgan8");
  assert.match(petHtml, /const STATIC_SHEET_VER = "esrgan8";/);
  assert.match(companionSrc, /\.pack106-esrgan8\.stamp/);
  assert.match(updaterSrc, /\.pack106-esrgan8\.stamp/);
  assert.match(versionMeta.pack106ZipUrl, /antigravity-hakimi-106-pack-v3\.zip$/);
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
  assert.match(winCs, /_wv2MaxPrivateMb = _gpuAcceleration \? 760 : 520/);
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
    if (m.files.length === 2) assert.equal(total, 96, `${k} should resolve to 96 playable frames in Peek`);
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
  assert.match(updaterSrc, /expectedWebps\.size < 92/);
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
  assert.equal(manifestJson.sidePeekVer, "v5-hug64");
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
  assert.match(winCs, /_lastPopOutTs = popTs;\s*_composerSnapCooldownUntil = NowMs\(\) \+ 1400;\s*ClearSideDock\(\);/);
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

test("Windows asks the profile lockfile before starting a PowerShell process scan", () => {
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

  // Both scans go through the gate, and auto-exit looks properly once more before it quits
  assert.match(lcSrc, /now - lastProcScanAt > procScanThrottleMs && worthScanningProcesses\("ports", now\)/);
  assert.match(lcSrc, /if \(!force && !worthScanningProcesses\("main-pid"\)\) return \{ pid: "" \};/);
  assert.match(lcSrc, /const sure = await detectVanillaAntigravityMainPid\(true\);/);
  // The pet host's /health polls replace the "is the pet alive?" scan
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");
  assert.match(winCs, /req\.Headers\["X-Hakimi-Pet"\]/);
  assert.match(lcSrc, /if \(req\.headers\["x-hakimi-pet"\]\) lastPetHostPingAt = Date\.now\(\);/);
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
  assert.match(winCs, /if \(HasTrayHiddenAntigravityWindow\(\)\)\s*\{\s*FocusAntigravityMainWindow\(\);/);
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

  const hideRes = await fetch(base + "/api/agy-hide-to-tray", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Antigravity Test Window", notify: true }),
  });
  assert.equal(hideRes.status, 200);
  const hideJson = await hideRes.json();
  assert.equal(hideJson.ok, true);
  assert.equal(hideJson.action, "hide");
  assert.ok(hideJson.seq >= 1);

  const h2 = await (await fetch(base + "/health")).json();
  assert.equal(h2.agyTrayCmd?.action, "hide");
  assert.equal(h2.agyTrayCmd?.title, "Antigravity Test Window");
  assert.equal(h2.agyTrayCmd?.seq, hideJson.seq);
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("a fully covered Antigravity window pauses decorative work and can never stay frozen", async t => {
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");
  const winCs = fs.readFileSync(path.join(source, "floating-pet-win.cs"), "utf8");

  // 1) Page: covered -> asleep, keyboard focus or 45 s without a new report -> awake, only endless animations are held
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
  page.set(true);
  assert.equal(page.asleep(), true);
  now = timer.at; // the pet host died and never reports again
  timer.fn();
  assert.equal(page.asleep(), false);
  page.set(true);
  page.set(false);
  assert.equal(page.asleep(), false);

  // 2) Host: walks the real window stack, renews its report well within the page's 45 s, and also covers a locked screen
  assert.match(winCs, /private bool ComputeAgyCovered\(IntPtr foreground\)/);
  assert.match(winCs, /covered == _agyCovered && \(!covered \|\| now - _agyCoverPostedAt < 15000\)/);
  assert.match(winCs, /bool covered = _hostPowerSuspended \|\| ComputeAgyCovered\(fg\);/);

  // 3) Companion: relays reports over SSE, ignores posts that were overtaken, and tells late subscribers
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
      return [...stream.matchAll(/event: agy-covered\ndata: (.*)\n\n/g)].map(m => JSON.parse(m[1]).covered);
    })();
    return { seen }; // subscribed; the caller decides when to wait for the reports
  };
  const early = await listen(/event: agy-covered\ndata: {"covered":false}\n\n/);
  await post({ covered: true, ts: 20 });
  await post({ covered: false, ts: 10 }); // overtaken: must not wake a covered window
  const late = await listen(/event: agy-covered\ndata: {"covered":true}\n\n/);
  assert.deepEqual(await late.seen, [true]);
  await post({ covered: false, ts: 30 });
  assert.deepEqual(await early.seen, [true, false]);
  assert.doesNotMatch(run.errors(), /Uncaught exception/);
});

test("Issue #19 work_tool per-clip cache-buster refreshes WebView2 & Peek sheets without bumping layoutVersion", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, "sheets", "manifest.json"), "utf8"));
  const petHtml = fs.readFileSync(path.join(source, "pet-window.html"), "utf8");
  const lcSrc = fs.readFileSync(path.join(source, "loop-companion.mjs"), "utf8");

  assert.equal(manifest.layoutVersion, "wide-3x2-esrgan8");
  assert.equal(manifest.clips.work_tool.ver, "v2");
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
  // The sheets are given back when the window is minimized, the art is switched off, or the theme is unmounted
  assert.match(lcSrc, /dataset\.ghArt === "off"\) \{\s*cancelArtSchedule\(\);\s*dropArtStill\(\);/);
  assert.match(lcSrc, /cancelArtSchedule\(\);\s*dropArtStill\(\);\s*artObserver\?\.disconnect\(\);/);
});
