// node --test tests/vram-and-ssh-opt.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { computeAdaptiveVideoTarget, normalizeScreenMetrics, VALID_BG_VIDEO_RES } from "../gemini-loop/wallpaper-transcoder.mjs";

const root = fileURLToPath(new URL("../gemini-loop/", import.meta.url));
const loopSrc = fs.readFileSync(path.join(root, "loop-companion.mjs"), "utf8");

function sliceBetween(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  assert.ok(s !== -1, `Missing start marker: ${startMarker}`);
  const e = src.indexOf(endMarker, s + startMarker.length);
  assert.ok(e !== -1, `Missing end marker: ${endMarker}`);
  return src.slice(s, e);
}

// ---------------------------------------------------------------------------
// Opt-1: Respect ghVidUnfocus setting + 6s decoder unload when paused
// ---------------------------------------------------------------------------
test("Opt-1: respects ghVidUnfocus without forced multi-window pause, unloads decoder after 6s when paused or unseen, resumes cleanly", () => {
  assert.ok(loopSrc.includes("function unloadBgVideoDecoder("), "loop-companion.mjs must define unloadBgVideoDecoder()");
  assert.ok(loopSrc.includes("function scheduleBgVideoDecoderUnload("), "loop-companion.mjs must define scheduleBgVideoDecoderUnload()");
  assert.equal(loopSrc.includes("agyWindowCount"), false, "loop-companion.mjs must not force-pause via agyWindowCount");
  assert.equal(loopSrc.includes('"window-count"'), false, "loop-companion.mjs must not broadcast window-count");
  assert.equal(loopSrc.includes("lastBroadcastWindowCount"), false, "loop-companion.mjs must not track lastBroadcastWindowCount");

  const pausedSlice = sliceBetween(loopSrc, "const isBgVideoPausedByState = () => {", "// A play promise can stay pending");
  const pauseHelperSlice = sliceBetween(loopSrc, "function cancelBgVideoUnload() {", "window.__ghSyncBgVideoState = syncBgVideoState;");

  let unloadTimer = null;
  let unloadDelay = 0;
  let focused = false;
  let unseen = false;
  let pauseCalls = 0;
  let playCalls = 0;
  let loadCalls = 0;
  let removedSrc = false;
  let insertedPoster = false;
  const stageChildren = [];
  const bgVideo = {
    isConnected: true,
    paused: false,
    src: "blob:test-ssh-video",
    preload: "auto",
    style: { opacity: "" },
    dataset: {},
    __ghFramePresented: true,
    __ghCancelFrameWatch: null,
    get parentElement() { return stage; },
    pause() { this.paused = true; pauseCalls++; },
    play() { this.paused = false; playCalls++; return Promise.resolve(); },
    removeAttribute(attr) { if (attr === "src") { this.src = ""; removedSrc = true; } },
    load() { loadCalls++; },
    addEventListener() {},
    removeEventListener() {},
  };
  const stage = {
    dataset: { ghPosterLoaded: "1" },
    __ghPosterProbeBounded: false,
    querySelector: (sel) => (sel.includes("gemini-hakimi-bg-img") ? stageChildren.find((c) => c.id === "gemini-hakimi-bg-img") || null : null),
    insertBefore: (el) => { insertedPoster = true; stageChildren.unshift(el); },
  };
  const docRoot = { dataset: { ghGpu: "1", ghVidUnfocus: "0" } };
  const ctx = {
    Boolean, Number, String, Date, Promise, Set,
    BG_URL: "http://127.0.0.1/bg.jpg",
    BG_VIDEO_URL: "blob:test-ssh-video",
    IS_PANEL_VIEW: false,
    bgVideoUnloadTimer: null,
    BG_VIDEO_UNLOAD_DELAY_MS: 6000,
    instanceDisposed: false,
    bgVideoFallbackDone: false,
    pendingBgSwap: null,
    abortPendingBgRecycle: null,
    bgVideo,
    committedBgStage: stage,
    window: { __ghSplashActive: false },
    document: {
      hasFocus: () => focused,
      documentElement: docRoot,
      querySelector: () => null,
      createElement: () => ({ id: "", className: "", dataset: {}, style: {} }),
    },
    isWorkbenchUnseen: () => unseen,
    watchFirstBgFrame: () => {},
    fallbackActiveBgVideoToStatic: () => {},
    probeBgPoster: () => {},
    setTimeout: (fn, ms) => { unloadTimer = fn; unloadDelay = ms; return 99; },
    clearTimeout: () => { unloadTimer = null; },
  };
  vm.createContext(ctx);
  vm.runInContext(
    `${pausedSlice}\n${pauseHelperSlice}\nglobalThis.__v = { syncBgVideoState, isBgVideoPausedByState };`,
    ctx
  );

  // Case 1: ghVidUnfocus === "0" and visible -> must NOT force-pause even when unfocused
  assert.equal(ctx.__v.isBgVideoPausedByState(), false);
  ctx.__v.syncBgVideoState();
  assert.equal(pauseCalls, 0, "Must not pause when ghVidUnfocus is disabled and window is visible");
  assert.equal(unloadTimer, null, "Must not schedule decoder unload when video stays playing");

  // Case 2: ghVidUnfocus === "1" and unfocused -> pauses + schedules 6s decoder unload
  docRoot.dataset.ghVidUnfocus = "1";
  assert.equal(ctx.__v.isBgVideoPausedByState(), true);
  ctx.__v.syncBgVideoState();
  assert.equal(pauseCalls, 1);
  assert.equal(typeof unloadTimer, "function", "Must schedule 6s decoder unload timer");
  assert.equal(unloadDelay, 6000);

  // Fire 6s timer -> inserts static poster, saves deferredSrc, calls removeAttribute("src") + load()
  unloadTimer();
  assert.equal(insertedPoster, true, "Must ensure static poster exists behind unloaded video");
  assert.equal(bgVideo.style.opacity, "0");
  assert.equal(bgVideo.dataset.ghDeferredSrc, "blob:test-ssh-video");
  assert.equal(removedSrc, true, "Must removeAttribute('src') to release hardware decoder");
  assert.equal(loadCalls, 1, "Must call video.load() to flush hardware decoder frames");

  // Re-focus -> re-attaches saved blob URL and resumes playback seamlessly
  focused = true;
  ctx.__v.syncBgVideoState();
  assert.equal(bgVideo.src, "blob:test-ssh-video");
  assert.equal(bgVideo.dataset.ghDeferredSrc, undefined);
  assert.equal(playCalls, 1);

  // Case 3: ghVidUnfocus === "0" but workbench unseen (minimized/covered) -> pauses + schedules 6s decoder unload
  docRoot.dataset.ghVidUnfocus = "0";
  unseen = true;
  pauseCalls = 0;
  removedSrc = false;
  loadCalls = 0;
  assert.equal(ctx.__v.isBgVideoPausedByState(), true);
  ctx.__v.syncBgVideoState();
  assert.equal(pauseCalls, 1);
  assert.equal(typeof unloadTimer, "function", "Must schedule 6s decoder unload when unseen");
  assert.equal(unloadDelay, 6000);
  unloadTimer();
  assert.equal(bgVideo.dataset.ghDeferredSrc, "blob:test-ssh-video");
  assert.equal(removedSrc, true, "Must release decoder when unseen even with ghVidUnfocus === '0'");
  assert.equal(loadCalls, 1);
});

// ---------------------------------------------------------------------------
// Opt-2: Per-window screen metrics select 4K for primary and 1440x810 for SSH
// ---------------------------------------------------------------------------
test("Opt-2: per-window screen metrics keep 4K on primary and select 1440x810 on 1440x2560 secondary window", () => {
  assert.ok(loopSrc.includes("const windowScreenMetricsMap = new Map()"), "loop-companion.mjs must define windowScreenMetricsMap");
  assert.ok(loopSrc.includes("function recordWindowScreenMetrics("), "loop-companion.mjs must define recordWindowScreenMetrics()");

  const slice = sliceBetween(loopSrc, "const windowScreenMetricsMap = new Map();", "function getActiveVideoAdaptStatus(");
  const ctx = { Map, Number, Math, Date, String, VALID_BG_VIDEO_RES, normalizeScreenMetrics };
  vm.createContext(ctx);
  vm.runInContext(
    `${slice}\nglobalThis.__m = { recordWindowScreenMetrics, resolveEffectiveAdaptiveScreen };`,
    ctx
  );

  const prefs = { bgVideoRes: "auto", bgBlur: 0, detectedScreen: { w: 3840, h: 2160 } };
  ctx.__m.recordWindowScreenMetrics("w_main", 3840, 2160, 2);
  ctx.__m.recordWindowScreenMetrics("w_ssh", 1440, 2560, 1.75);

  const mainSc = ctx.__m.resolveEffectiveAdaptiveScreen(prefs, "w_main");
  const sshSc = ctx.__m.resolveEffectiveAdaptiveScreen(prefs, "w_ssh");
  assert.deepEqual(JSON.parse(JSON.stringify(mainSc)), { w: 3840, h: 2160 });
  assert.deepEqual(JSON.parse(JSON.stringify(sshSc)), { w: 1440, h: 2160 });

  const mainTarget = computeAdaptiveVideoTarget({ srcW: 3840, srcH: 2160, srcFps: 30, screenW: mainSc.w, screenH: mainSc.h, resMode: "auto" });
  const sshTarget = computeAdaptiveVideoTarget({ srcW: 3840, srcH: 2160, srcFps: 30, screenW: sshSc.w, screenH: sshSc.h, resMode: "auto" });
  assert.equal(mainTarget.needTranscode, false, "Primary 4K window must keep 4K");
  assert.equal(sshTarget.needTranscode, true, "Secondary 1440x2560 SSH window must downscale");
  assert.equal(sshTarget.targetW, 1440);
  assert.equal(sshTarget.targetH, 810);
});

// ---------------------------------------------------------------------------
// Opt-3: Single WebSocket streaming 55 MiB SSH transfer + mount pageInstanceId
// ---------------------------------------------------------------------------
test("Opt-3: streaming 1.5 MiB SSH transfer uses exactly 1 WebSocket over real companion-cdp.mjs with byte-for-byte integrity", async () => {
  const cdpMod = await import("../gemini-loop/companion-cdp.mjs");
  assert.equal(typeof cdpMod.openCdpSession, "function", "companion-cdp.mjs must export openCdpSession()");
  assert.ok(loopSrc.includes("const ISOLATED_VIDEO_CHUNK_RAW_BYTES"), "loop-companion.mjs must use 1.5 MiB streaming chunks");
  assert.ok(loopSrc.includes("function resolveMountedOutcomeInfo("), "loop-companion.mjs must define resolveMountedOutcomeInfo()");

  // Build receiver VM
  const blobs = new Map();
  let nextId = 1;
  const recvCtx = {
    Blob, Uint8Array, Array, String, Number, Boolean, Set, Map, Math, Date,
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    URL: {
      createObjectURL: (b) => { const u = `blob:t-${nextId++}`; blobs.set(u, b); return u; },
      revokeObjectURL: (u) => { blobs.delete(u); },
    },
    window: { __ghSplashActive: false },
    document: { documentElement: { dataset: { ghGpu: "1" } } },
    instanceDisposed: false,
    CURRENT_ASSET_VERSION: "v55",
    BG_VIDEO_URL: "",
    bgVideo: { isConnected: true, dataset: {}, preload: "", src: "" },
    bgVideoFallbackDone: false,
    syncBgVideoState: () => {},
    fallbackActiveBgVideoToStatic: () => {},
  };
  vm.createContext(recvCtx);
  vm.runInContext(sliceBetween(loopSrc, 'let isolatedVideoBlobUrl = "";', "if (BG_ENABLED) {"), recvCtx);

  const SIZE_55M = 55 * 1024 * 1024;
  const memBuf = Buffer.allocUnsafe(SIZE_55M);
  for (let i = 0; i < SIZE_55M; i += 4) memBuf.writeUInt32LE((((i * 2654435761) ^ 0x5a3c9e17) >>> 0), i);

  let wsCreated = 0;
  let wsClosed = 0;
  let chunks = 0;
  const origWs = globalThis.WebSocket;
  class MockWebSocket {
    constructor() {
      this._closed = false;
      this.listeners = new Map();
      wsCreated++;
      queueMicrotask(() => { if (!this._closed) this._emit("open", {}); });
    }
    addEventListener(t, fn) { if (!this.listeners.has(t)) this.listeners.set(t, []); this.listeners.get(t).push(fn); }
    _emit(t, ev) { for (const fn of (this.listeners.get(t) || []).slice()) fn(ev); }
    send(raw) {
      if (this._closed) return;
      const msg = JSON.parse(raw);
      const expr = msg?.params?.expression || "";
      if (expr.includes("__ghPushIsolatedVideoChunk")) chunks++;
      queueMicrotask(() => {
        if (this._closed) return;
        const value = vm.runInContext(expr, recvCtx);
        this._emit("message", { data: JSON.stringify({ id: msg.id, result: { result: { value } } }) });
      });
    }
    close() {
      if (this._closed) return;
      this._closed = true;
      wsClosed++;
      queueMicrotask(() => this._emit("close", {}));
    }
  }
  const fakeFs = {
    promises: {
      open: async () => ({
        stat: async () => ({ isFile: () => true, size: SIZE_55M, mtimeMs: 1234 }),
        read: async (dest, off, len, pos) => ({ bytesRead: memBuf.copy(dest, off, pos, Math.min(SIZE_55M, pos + len)) }),
        close: async () => {},
      }),
    },
  };

  globalThis.WebSocket = MockWebSocket;
  try {
    const stateDecls = sliceBetween(loopSrc, "const isolatedLoopbackTargets = new Set();", "function getInlinePlateDataUri");
    const fnBlock = sliceBetween(loopSrc, "async function pushIsolatedVideoViaCdp(", "const isolatedCdpBridges = new Map();");
    const sCtx = {
      fs: fakeFs, Buffer, Map, Set, Array, Math, Date, Number, String, Boolean, Promise, JSON,
      console: { log: () => {}, warn: () => {}, error: () => {} },
      verifiedTargetMap: new Map([["ws://127.0.0.1:9222/devtools/page/ssh", { verifiedAt: Date.now() }]]),
      resolveBgVideoFilePath: () => "mem://55m.mp4",
      cdpSend: cdpMod.cdpSend,
      openCdpSession: cdpMod.openCdpSession,
    };
    vm.createContext(sCtx);
    vm.runInContext(`${stateDecls}\n${fnBlock}\nglobalThis.__s = { pushIsolatedVideoViaCdp, isolatedVideoPushState };`, sCtx);
    const ws = "ws://127.0.0.1:9222/devtools/page/ssh";
    await sCtx.__s.pushIsolatedVideoViaCdp(ws, "v55", { videoPath: "mem://55m.mp4" }, "w_ssh:1", false, "w_ssh");
    assert.equal(sCtx.__s.isolatedVideoPushState.get(ws)?.state, "done");
    assert.equal(chunks, 37);
    assert.equal(wsCreated, 1);
    assert.equal(wsClosed, 1);
    const rebuilt = Buffer.from(await [...blobs.values()][0].arrayBuffer());
    assert.equal(Buffer.compare(rebuilt, memBuf), 0);
  } finally {
    globalThis.WebSocket = origWs;
  }
});
