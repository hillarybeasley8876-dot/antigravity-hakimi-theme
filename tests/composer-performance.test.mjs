import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { setImmediate as tick } from "node:timers/promises";
import { createWallpaperTranscoder } from "../gemini-loop/wallpaper-transcoder.mjs";

const read = file => readFileSync(new URL("../gemini-loop/" + file, import.meta.url), "utf8");
const source = read("loop-companion.mjs");
const html = read("pet-window.html");
const manifest = JSON.parse(read("sheets/manifest.json"));

function section(code, start, stop) {
  const a = code.indexOf(start);
  const b = code.indexOf(stop, a + start.length);
  assert.ok(a >= 0 && b > a, "Missing production code between " + start + " and " + stop);
  return code.slice(a, b);
}

// Evaluate the outer template too, so missing escapes in injected RegExps are visible.
function injected(start, stop) {
  return vm.runInNewContext("`" + section(source, start, stop) + "`", { PORT: 19829, safePreset: "crystal" });
}

function rect(x, y, width, height) {
  return { left: x, top: y, width, height, right: x + width, bottom: y + height };
}

function element(box, label = "", parentElement = null) {
  return {
    isConnected: true, parentElement, reads: 0, labels: 0, styles: 0, children: [],
    classList: { contains: () => false }, contains: () => false,
    get innerText() { throw Error("layout-dependent label"); },
    get textContent() { this.labels++; return label; },
    getBoundingClientRect() { this.reads++; return box; },
    getAttribute: () => "", hasAttribute: () => false, closest: () => null, matches: () => false,
    querySelector: () => null, querySelectorAll: () => [],
  };
}

function dodgeEnv() {
  return {
    document: { body: {}, querySelectorAll: () => [], getElementById: () => null },
    window: {
      innerWidth: 1000, innerHeight: 800,
      getComputedStyle(el) { el.styles++; return el.css || { opacity: "1" }; },
    },
    isSplitPaneHidden: () => false, peekPanelOpen: false, peekIsSliding: false,
    COMPOSER_PEEK_ID: "peek", COMPOSER_SNAP_ID: "snap", SIDEBAR_CTRL_ID: "sidebar",
    SIDEBAR_STYLE_POP_ID: "style", CTX_DOCK_ID: "ctx", CODEX_SLIDER_ID: "slider",
    PEEK_PANEL_HOST_ID: "panel", PEEK_TOAST_ID: "toast", FILE_CTX_MENU_ID: "menu", CTX_POPOVER_ID: "pop",
  };
}

const dodge = injected("const PEEK_AI_ACTION_BTN_RE =", "function endPeekDodge(");

test("a single dodge scan shares ancestor styles, geometry and labels and respects hidden ancestors", () => {
  const env = dodgeEnv();
  const api = vm.runInNewContext(dodge + "\n({createDodgeScan,isPeekDodgeVisible})", env);
  const scan = api.createDodgeScan();
  const parent = element();
  let parentHops = 0;
  Object.defineProperty(parent, "parentElement", { get() { parentHops++; return null; } });
  for (let i = 0; i < 200; i++) {
    const b = element(rect(200, 540, 80, 32), " Allow  Once ", parent);
    assert.equal(scan.label(b), "Allow Once");
    assert.equal(scan.label(b), "Allow Once");
    assert.equal(api.isPeekDodgeVisible(b, scan), true);
    assert.equal(api.isPeekDodgeVisible(b, scan), true);
    assert.deepEqual([b.reads, b.styles, b.labels], [1, 1, 1]);
  }
  assert.equal(parent.styles, 1);
  assert.equal(parentHops, 1, "the same ancestor chain must not be traversed for every button");
  parent.css = { opacity: "0" };
  assert.equal(api.isPeekDodgeVisible(element(rect(0, 0, 60, 40), "", parent)), false);
  const icon = element(null, " \u200b ");
  icon.getAttribute = attr => attr === "aria-label" ? "Approve" : null;
  assert.equal(scan.label(icon), "Approve");
  const hidden = element();
  hidden.css = { opacity: "0" };
  let ancestor = hidden;
  for (let i = 0; i < 23; i++) ancestor = element(rect(0, 0, 60, 40), "", ancestor);
  assert.equal(api.isPeekDodgeVisible(element(rect(0, 0, 60, 40), "", ancestor), scan), true);
  assert.equal(api.isPeekDodgeVisible(ancestor, scan), false, "a cached shorter path cannot hide a 24th ancestor");
});

test("dodge culls an offscreen turn and out-of-band controls, preserves direct hits and deduplicates four stacks", () => {
  const env = dodgeEnv();
  const run = vm.runInNewContext(dodge + "\nshouldComposerPeekDodge", env);
  const composer = element(rect(100, 600, 800, 130));
  const wrap = element(rect(390, 500, 160, 100));
  const turn = element(rect(100, -500, 800, 200));
  turn.querySelectorAll = () => assert.fail("offscreen turn was scanned");
  assert.equal(run(wrap, composer, turn), false);
  const big = element(rect(100, -50000, 800, 50600));
  const far = Array.from({ length: 1000 }, () => element(rect(200, 40, 150, 30), "Allow"));
  const yes = element(rect(440, 540, 100, 40), "Approve");
  big.querySelectorAll = sel => sel.startsWith("button") ? [...far, yes] : [];
  assert.equal(run(wrap, composer, big), true);
  assert.ok(far.every(b => b.styles === 0 && b.labels === 0));
  assert.deepEqual([yes.labels, yes.reads], [1, 1]);
  const direct = element(rect(440, 540, 100, 40), "Allow");
  const controlFor = button => sel => sel.startsWith("button,") ? button : null;
  direct.closest = controlFor(direct);
  env.document.elementsFromPoint = () => [direct];
  assert.equal(run(wrap, composer, null), true);
  const item = element(rect(440, 540, 50, 28), "Unrelated");
  let probes = 0;
  env.document.elementsFromPoint = () => { probes++; return [{ closest: controlFor(item) }, item]; };
  item.closest = controlFor(item);
  assert.equal(run(wrap, composer, null), false);
  assert.deepEqual([probes, item.labels, item.styles, item.reads], [4, 1, 1, 1]);
  const popup = element(rect(360, 520, 190, 150));
  env.document.querySelectorAll = () => [popup];
  assert.equal(run(wrap, composer, null), true);
  assert.equal(probes, 4);
});

test("ordinary typing, IME, repeats and unrelated scrolls skip dodge, navigation and dialog clicks still schedule it", () => {
  let checks = 0;
  const env = { specRect: {}, peekWrapEl: {}, peekDodgeCheckTimer: 0, peekDodgeActive: false,
    scheduleComposerPeekDodgeCheck: () => checks++ };
  const { interact, viewport } = vm.runInNewContext(
    injected("const onPeekDodgeViewportChange =", 'window.addEventListener("scroll", onPeekDodgeViewportChange') +
    "\n({interact:onPeekDodgeInteract,viewport:onPeekDodgeViewportChange})", env);
  for (const key of "typing输入框") interact({ type: "keydown", key });
  for (const flags of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }]) {
    interact({ type: "keydown", key: "Enter", ...flags });
  }
  interact({ type: "pointerup", target: element() });
  viewport({ type: "scroll", target: { closest: () => ({}) } });
  assert.equal(env.specRect, null);
  assert.equal(checks, 0);
  interact({ type: "keydown", key: "Escape" });
  interact({ type: "pointerup", target: { closest: () => ({}) } });
  viewport({ type: "scroll", target: element() });
  viewport({ type: "resize" });
  assert.equal(checks, 4);
});

test("mid-draft keywords search only the edit overlap, while IME commits and deletes retain their behavior", () => {
  const events = [], lengths = [];
  const tail = "x".repeat(100000) + "quiet";
  let draft = "had" + tail;
  const env = {
    AGY_CN_CAMEOS: [{ eggId: "hello", kw: "hand" }], AGY_SPELLS: [],
    AGY_CN_MINISPELLS: ["quiet", "猫猫"], agySpellCool: {}, WINDOW_ID: "test",
    readComposerCleanText: () => draft, lengths,
    fetch: async (_, options) => events.push(JSON.parse(options.body)),
  };
  const scan = vm.runInNewContext(`
    const original = String.prototype.indexOf;
    String.prototype.indexOf = function(...args) {
      lengths.push(this.length);
      return original.apply(this, args);
    };
  ` + injected("let lastComposerTextForCameo =", "let cameoSyncTimer =") + "\nscanComposerCameo", env);
  draft = "hand" + tail;
  scan();
  assert.deepEqual(events.map(x => x.kw), ["hand"]);
  assert.ok(lengths.length > 0 && lengths.every(n => n <= 9));
  draft = "had" + tail;
  scan();
  assert.equal(events.length, 1);
  scan("猫猫");
  assert.equal(events[1].arg, "猫猫");
});

test("prompt detection bounds header traversal and reads each choice only once, including strict permission dialogs", () => {
  const env = dodgeEnv();
  const { classify, header } = vm.runInNewContext(dodge +
    injected("const PROMPT_PERMISSION_STRONG_RE =", "function detectActivePromptState(") +
    "\n({classify:classifyPromptContainer, header:boundedPromptText})", env);
  const container = element(rect(0, 0, 600, 200));
  Object.defineProperty(container, "textContent", { get: () => assert.fail("whole turn allocated") });
  let visits = 0;
  let chunk = " ";
  env.document.createTreeWalker = () => ({ nextNode: () => { visits++; return { data: chunk }; } });
  header(container);
  assert.equal(visits, 128);
  visits = 0;
  const button = s => element(rect(0, 0, 120, 30), s);
  let choices = [button("A1"), button("A2"), button("Submit")];
  container.querySelectorAll = sel => sel.startsWith("button") ? choices : [];
  assert.equal(classify(container), "question");
  assert.equal(visits, 0);
  assert.ok(choices.every(b => b.labels === 1 && b.reads === 1));
  choices = [button("Run"), button("Cancel")];
  chunk = "Permission required " + "x".repeat(1_000_000);
  assert.equal(classify(container, { requireStrongForDialog: true }), "permission");
  assert.equal(visits, 1);
  chunk = "Generic confirmation ".repeat(500);
  assert.equal(classify(container, { requireStrongForDialog: true }), "");
  choices = [button("Always Allow")];
  assert.equal(classify(container), "permission");
  choices = Array.from({ length: 1000 }, (_, i) => button("File link " + i));
  assert.equal(classify(container), "");
  assert.ok(choices.every(b => b.reads === 0 && b.styles === 0), "normal turns need no row measurements");
});

test("pat preference snapshots do not refetch context, relayout the slider or resync video", () => {
  let deliver, writes = 0, videos = 0, sliders = 0, resizes = 0, localizations = 0;
  const meters = [];
  const dataset = new Proxy({
    ghPreset: "crystal", ghTexture: "1", ghSpecular: "1", ghGpu: "1", ghGlass: "high",
    ghPetShadow: "1", ghVidUnfocus: "0", ghFps: "60", ghArt: "full", ghFx: "full", ghSnow: "1",
  }, { set(obj, key, value) { writes++; obj[key] = value; return true; } });
  const style = { getPropertyValue: key => key === "--gh-bg-dim" ? "0.52" : "6px", setProperty() { writes++; } };
  const env = {
    sidebarEs: { addEventListener(name, handler) { assert.equal(name, "prefs"); deliver = payload => handler({ data: JSON.stringify(payload) }); } },
    document: { documentElement: { dataset, style }, getElementById: () => null }, window: {},
    sidebarLang: "en", sidebarStylePopOpen: false, sidebarVisible: true, sidebarTogglePending: false,
    pendingThemePreset: "", currentAccentColors: {}, splashMode: "full", codexEffortSliderEnabled: true,
    contextMeterDockEnabled: true, peekSizePx: 280, petDockMode: "composer", peekIsSliding: false,
    SIDEBAR_CTRL_ID: "ctrl", COMPOSER_PEEK_ID: "peek", peekSoundEnabled: true,
    findActiveComposer: () => ({}), syncCodexEffortSlider() { sliders++; }, syncContextMeterDock(force) { meters.push(force); },
    syncBgVideoState() { videos++; }, applyPeekMetricsToEl() { resizes++; }, renderSidebarState() {},
    applySidebarI18n() {}, applyComposerPeekI18n() { localizations++; },
  };
  vm.runInNewContext(injected('sidebarEs.addEventListener("prefs",', 'sidebarEs.addEventListener("update-status",'), env);
  const prefs = {
    sizePx: 280, language: "en", petDockMode: "composer", petVisible: true, themePreset: "crystal", splashMode: "full",
    codexEffortSlider: true, contextMeterDock: true, textureEnabled: true, specularGlow: true, petShadow: true,
    accentColors: {}, bgDim: 0.52, bgBlur: 6, perfPetFps: 60, gpuAcceleration: true, perfVideoPauseUnfocused: false,
    perfGlassQuality: "high", perfAuraParticles: "full", perfSnowFx: true, perfSidebarArt: "full",
  };
  for (let i = 0; i < 400; i++) deliver({ ...prefs, affinity: i, soundEnabled: false });
  assert.equal(env.peekSoundEnabled, false);
  assert.deepEqual([writes, videos, sliders, resizes, localizations, meters.length], [0, 0, 0, 0, 0, 0]);
  deliver({ ...prefs, language: "ja", splashMode: "off", codexEffortSlider: false, contextMeterDock: false,
    gpuAcceleration: false, perfVideoPauseUnfocused: true, perfPetFps: 30, sizePx: 250 });
  assert.deepEqual([writes, videos, sliders, resizes, localizations, meters], [3, 1, 1, 1, 1, [false]]);
  assert.equal(env.peekSizePx, 250);
  deliver({ contextMeterDock: true });
  assert.deepEqual(meters, [false, true]);
});

test("streaming and theme changes do not reframe, nested overlays, structural removals and prompts still invalidate", () => {
  let observer, frames = 0, checks = 0;
  const env = { instanceDisposed: false, workbenchSleeping: false, activeSpecEl: null,
    observedComposerEl: null, window: {}, document: {}, sidebarVisible: true, petDockMode: "composer", peekDodgeCheckTimer: null,
    MutationObserver: class { constructor(fn) { observer = fn; } observe() {} },
    scheduleBgFraming: () => frames++, scheduleComposerPeekDodgeCheck: () => checks++ };
  vm.runInNewContext(injected("const FRAME_OWN_UI =", "const ro = typeof ResizeObserver"), env);
  const target = element();
  const change = (node, parent = target) => ({ type: "childList", addedNodes: [node], removedNodes: [], target: parent });
  observer(Array.from({ length: 4000 }, () => change({ nodeType: 3 })));
  observer([change({ nodeType: 1, matches: () => false, childElementCount: 0 }),
    change({ nodeType: 1, matches: () => true }, { closest: () => true })]);
  assert.deepEqual([frames, checks], [0, 0]);
  const nested = token => ({ nodeType: 1, matches: () => false, childElementCount: 1, querySelector: sel => sel.includes(token) });
  observer([change(nested('role="radio"'))]);
  assert.deepEqual([frames, checks], [0, 1]);
  observer([change(nested(".surface-composer")), change(nested("dialog-overlay"))]);
  observer([{ type: "attributes", target, attributeName: "data-browser-hole" }]);
  observer([{ type: "attributes", target: { matches: sel => sel.includes("dialog-overlay") }, attributeName: "data-state" }]);
  assert.equal(frames, 3);
  observer([{ type: "childList", target, addedNodes: [], removedNodes: [nested("holiday-snow-overlay")] }]);
  assert.equal(frames, 4, "a detached overlay must release its snow hooks");
});

test("pointer highlights reuse a measured card within 250ms and drop detached targets", () => {
  let now = 5;
  const env = { document: { documentElement: { dataset: {} } }, workbenchSleeping: false, performance: { now: () => now },
    requestAnimationFrame: () => 1 };
  const spec = vm.runInNewContext(injected("const SPEC_SELECTOR =", 'document.addEventListener("pointermove", onSpecMove') +
    "\n({move:onSpecMove,flush:flushSpecPointer,active:()=>activeSpecEl})", env);
  const target = element(rect(100, 100, 100, 100));
  target.closest = () => target;
  target.style = { setProperty() {}, removeProperty() {} };
  const move = x => { spec.move({ target, clientX: x, clientY: 5 }); spec.flush(); };
  for (let i = 0; i < 60; i++) move(i);
  assert.equal(target.reads, 1);
  now += 251;
  move(64);
  assert.equal(target.reads, 2);
  target.isConnected = false;
  move(65);
  assert.equal(spec.active(), null);
});

test("Issue #37: wallpaper framing batches geometry, override removal and background reads", () => {
  const events = [];
  function shell() {
    let color = "";
    return {
      querySelectorAll: () => [],
      style: {
        getPropertyValue: () => color, getPropertyPriority: () => color ? "important" : "",
        setProperty(_, value) { events.push("paint"); color = value; },
        removeProperty() { events.push("restore"); color = ""; },
      },
    };
  }
  const root = shell();
  const env = {
    BG_ENABLED: true, CANVAS_COVER: true, CUSTOM_WALLPAPER: true, BG_FOCAL_X: 0.5,
    instanceDisposed: false, bgLayer: { isConnected: true }, window: { innerWidth: 1200, innerHeight: 850 },
    document: {
      head: new EventTarget(), body: shell(), getElementById: () => root,
      documentElement: { dataset: { ghBg: "1" }, style: { setProperty() {} } },
      querySelector: () => ({ getBoundingClientRect() { events.push("rect"); return rect(0, 0, 200, 800); } }),
    },
    MutationObserver: class { disconnect() {} observe() {} }, getActiveBrowserHoleRects: () => [],
    getComputedStyle(el) {
      events.push("read");
      return { backgroundColor: el.style.getPropertyValue() || "rgb(0, 0, 0)" };
    },
  };
  const frame = vm.runInNewContext(injected("let lastFramingBgW =", "let frameTimer = null;") +
    "\n() => { shellNeedsRemeasure = true; updateBgFraming(); }", env);
  frame();
  events.length = 0;
  frame();
  assert.deepEqual(events, ["rect", "rect", "restore", "restore", "read", "read", "paint", "paint"]);
});

test("sidebar bounds reuse a clipped row, refresh when it moves, and release a removed sidebar", () => {
  let scans = 0, disposals = 0, disconnects = 0;
  const row = element(rect(0, 590, 210, 48));
  const scroll = element(rect(0, 50, 210, 560));
  scroll.contains = candidate => candidate === row;
  scroll.querySelectorAll = () => { scans++; return [row]; };
  const footer = element(rect(0, 740, 210, 60));
  const sidebar = element(rect(0, 0, 210, 800));
  sidebar.children = [scroll, footer];
  sidebar.querySelector = () => scroll;
  const canvas = { isConnected: true };
  const wrap = { parentElement: sidebar, isConnected: true, style: {}, remove() {} };
  const env = {
    artWrap: wrap, artCanvas: canvas, artCtx: { setTransform() {} }, artCachedRect: null,
    artW: 0, artH: 0, artDpr: 2, artMouseActive: false, instanceDisposed: false, BG_ENABLED: true,
    SIDEBAR_ART_ID: "art", SIDEBAR_CTRL_ID: "ctrl", MOUNT_GEN: 1,
    window: { __ghMountGen: 1, devicePixelRatio: 2 },
    document: { body: { contains: () => true }, getElementById: () => null, documentElement: { dataset: {} } },
    artObserver: { disconnect() { disconnects++; } }, disposeSidebarArtCaches() { disposals++; },
    findSidebarNav: () => null,
  };
  const { sync, mount } = vm.runInNewContext(
    injected("const artBottomItems =", "// Rigid plates only translate.") +
    "\n({sync:syncSidebarArtBounds,mount:ensureSidebarArtMounted})", env);
  for (let i = 0; i < 500; i++) sync();
  assert.equal(scans, 1);
  assert.equal(wrap.style.opacity, "0.32");
  row.getBoundingClientRect = () => rect(0, 100, 210, 48);
  sync();
  assert.equal(scans, 2);
  assert.equal(wrap.style.opacity, "1");
  wrap.isConnected = canvas.isConnected = false;
  mount();
  mount();
  assert.deepEqual([disposals, disconnects, canvas.width, canvas.height], [1, 1, 0, 0]);
  assert.deepEqual([env.artCanvas, env.artWrap, env.artCtx, env.artCachedRect], [null, null, null, null]);
});

test("Issue #37: sidebar waits out the splash timer, preserves sprite scale and redraws on resize", () => {
  const frames = [], timers = [], blits = [];
  let bakes = 0, polls = 0;
  function canvas() {
    const cv = { width: 300, height: 150, isConnected: true };
    const ctx = {
      canvas: cv, setTransform() {}, save() {}, restore() {}, clearRect() {}, beginPath() {},
      moveTo() {}, lineTo() {}, closePath() {}, fill() {}, fillRect() {}, stroke() {},
      createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(4 * w * h) }),
      putImageData() { bakes++; },
      drawImage(...args) { if (args.length === 9) blits.push(args); },
    };
    cv.getContext = () => ctx;
    return cv;
  }
  const main = canvas();
  const sb = element(rect(0, 0, 210, 1200));
  const scroll = element(rect(0, 0, 210, 1080));
  scroll.querySelectorAll = () => [element(rect(0, 60, 200, 40))];
  sb.children = [scroll, element(rect(0, 1100, 210, 100))];
  sb.querySelector = () => scroll;
  const wrap = { parentElement: sb, style: {}, isConnected: true, querySelector: () => main };
  sb.contains = el => el === wrap;
  const window = { __ghMountGen: 1, __ghSplashActive: true, devicePixelRatio: 3,
    addEventListener() {}, __ghSyncBgVideoState() {} };
  const env = {
    instanceDisposed: false, BG_ENABLED: true, MOUNT_GEN: 1, SIDEBAR_CTRL_ID: "ctrl", workbenchSleeping: false,
    window, document: { body: { contains: () => true }, documentElement: { dataset: {} },
      getElementById: () => null, querySelector: () => sb, createElement: canvas, addEventListener() {} },
    Path2D: class { moveTo() {} lineTo() {} closePath() {} },
    requestAnimationFrame: fn => frames.push(fn), setTimeout: (fn, delay) => timers.push({ fn, delay }),
    detectTaskState() { polls++; api.mount(); }, updateBgFraming() {}, triggerAutoQuotaBootCheck() {},
  };
  const api = vm.runInNewContext(
    injected("const SIDEBAR_ART_ID =", "// --- Antigravity Sidebar Wallpaper") +
    injected("window.__ghOnSplashEnd = () =>", "// --- Tectonic Crystal Monolith Live-Coding") +
    "\n({ mount: ensureSidebarArtMounted, plates: AK_PLATES, still: artStill, mist: () => akMistCanvas })", env);
  env.document.getElementById = id => id === "gemini-hakimi-sidebar-art" ? wrap : null;
  api.mount();
  window.__ghSplashActive = false;
  window.__ghOnSplashEnd();
  api.mount(); // Reframe while the video is starting.
  assert.deepEqual([polls, sb.reads, frames.length, api.plates.length], [1, 0, 0, 0]);
  assert.equal(timers[0].delay, 180);
  timers.shift().fn();
  frames.shift()(184);
  assert.ok(api.plates.length > 34);
  assert.equal(bakes, 0, "cold geometry and mist must run on separate frames");
  frames.shift()(200);
  assert.deepEqual([main.width, main.height, api.still.q], [525, 2475, 3]);
  assert.deepEqual([api.mist().width, api.mist().height], [48, 144]);
  function nextFrame(now) {
    timers.shift().fn();
    frames.shift()(now);
  }
  nextFrame(260);
  assert.equal(blits.length, api.plates.length);
  for (const [sheet, sx, sy, sw, sh, dx, dy, dw, dh] of blits) {
    assert.equal(sheet, api.still.atlas);
    assert.ok(sx + sw <= sheet.width && sy + sh <= sheet.height && Number.isFinite(dx + dy));
    assert.ok(Math.abs(dw * 3 - sw) < 1e-8 && Math.abs(dh * 3 - sh) < 1e-8);
  }
  window.devicePixelRatio = 1.25;
  api.mount();
  assert.equal(main.width, 525, "a bounds check must not clear the previous paint");
  nextFrame(320);
  assert.deepEqual([main.width, main.height, api.still.q, bakes], [263, 1238, 2.5, 1]);
  env.document.documentElement.dataset.ghPreset = "daylight";
  nextFrame(380);
  assert.equal(bakes, 2, "a palette change invalidates the mist, a DPR change reuses it");
  window.__ghSplashActive = true;
  nextFrame(440);
  assert.equal(timers.length, 0, "a replay parks the art loop until the next splash exit");
});

test("sidebar click feedback measures only nearby clicks and keeps both wave effects", () => {
  const box = rect(0, 250, 200, 300);
  const env = {
    artCanvas: element(box), artWrap: {}, artCachedRect: box, artOffscreen: false,
    workbenchSleeping: false, document: { documentElement: { dataset: {} } },
    artWaves: [], artSpinBoost: 0, COL_SAPPHIRE: "blue", COL_AMBER: "amber",
  };
  const click = vm.runInNewContext(
    injected("function nearSidebarArt(", "function disposeSidebarArtCaches()") + "\nonArtPointerDown", env);
  for (let i = 0; i < 1000; i++) click({ clientX: 600, clientY: 350 });
  click({ clientX: 60, clientY: 350, target: { closest: () => ({}) } });
  assert.equal(env.artCanvas.reads, 0);
  click({ clientX: 205, clientY: 350 });
  assert.equal(env.artWaves.length, 0);
  click({ clientX: 60, clientY: 350 });
  assert.equal(env.artCanvas.reads, 2);
  assert.deepEqual(env.artWaves.map(w => [w.x, w.y, w.col]), [[60, 100, "blue"], [60, 100, "amber"]]);
  env.document.documentElement.dataset.ghArt = "off";
  click({ clientX: 60, clientY: 350 });
  assert.equal(env.artWaves.length, 2);
  assert.equal(env.artCanvas.reads, 2);
});

test("identical context polls cause no writes and preserve live popovers and compact-button feedback", () => {
  let writes = 0, refreshes = 0;
  const tracked = target => new Proxy(target, { set(obj, key, value) {
    writes++;
    obj[key] = value;
    return true;
  } });
  const label = tracked({});
  const compact = { dataset: tracked({}), setAttribute(_, value) { this.aria = value; writes++; }, getAttribute() { return this.aria; },
    hasAttribute: () => false, querySelector: () => label };
  const fields = { ".gh-ctx-pct": tracked({}), ".gh-ctx-toks": tracked({}), ".gh-ctx-cache-val": tracked({}),
    ".gh-ctx-compact-btn": compact, ".gh-ctx-ring-fg": { style: tracked({}) } };
  const dock = { dataset: tracked({}), querySelector: s => fields[s] };
  const pop = { dataset: tracked({}), classList: { contains: () => true } };
  const env = {
    contextMeterDockEnabled: true, CTX_DOCK_ID: "dock", CTX_POPOVER_ID: "pop", sidebarLang: "en",
    document: { getElementById: id => id === "dock" ? dock : pop }, activeTipTarget: null,
    SIDEBAR_I18N: { en: { ctxCompactShort: "Compact" } }, formatTokShort: String,
    updateContextPopoverContent() { refreshes++; },
  };
  const apply = vm.runInNewContext(
    injected("function setGhTip(", "function resolveGhTipTarget(") +
    injected("function applyContextDataToDom(", "function cleanupContextMeterDock(") +
    "\napplyContextDataToDom", env);
  const data = { hasData: true, usage: { contextTokens: 150, usedPct: 10 }, cache: { primaryPct: 95 } };
  apply(data);
  assert.equal(label.textContent, "Compact");
  const initial = writes;
  for (let i = 0; i < 100; i++) apply(data);
  assert.equal(writes, initial);
  assert.equal(refreshes, 101);
  compact.dataset.flash = "1";
  label.textContent = "Done";
  data.usage.usedPct = 20;
  apply(data);
  assert.equal(fields[".gh-ctx-pct"].textContent, "20%");
  assert.equal(label.textContent, "Done");
  delete compact.dataset.flash;
  apply(data);
  assert.equal(label.textContent, "Compact");
});

async function player() {
  let now = 1000, id = 0;
  const raf = new Map(), timers = new Map(), images = [], frames = [];
  const canvas = { isConnected: true, classList: { add() {}, remove() {} }, style: {} };
  const ctx = { drawImage: (...args) => frames.push(args), clearRect() {}, setTransform() {} };
  const wrap = { style: { setProperty() {} } };
  const dataset = { ghFps: "60", ghGpu: "1" };
  class Image {
    constructor() { images.push(this); }
    addEventListener(type, fn) { this[type] = fn; }
    decode() {
      this.decodes = (this.decodes || 0) + 1;
      return new Promise((resolve, reject) => { this.ready = resolve; this.fail = reject; });
    }
    loaded() {
      this.complete = true;
      this.naturalWidth = this.src.includes(".webp") ? 4800 : 720;
      this.naturalHeight = this.naturalWidth / 2;
      this.load();
    }
  }
  const env = {
    document: { documentElement: { dataset }, getElementById: () => wrap },
    window: { devicePixelRatio: 2 }, Image, canvas, ctx, wrap,
    peekSizePx: 280, peekNapUntil: 0, peekWorkState: "idle", lastPeekWorkSeq: 0,
    instanceDisposed: false, workbenchSleeping: false, isWorkbenchMinimized: () => false,
    workbenchMinimizedApplied: false, isWorkbenchUnseen: () => env.covered, bgVideo: null, BG_ENABLED: false,
    reportComposerRect() {}, releaseHeldAnimations() {}, cancelArtSchedule() {}, scheduleBgFraming() {}, detectTaskState() {},
    COMPOSER_PEEK_ID: "peek", PEEK_SHEETS_BASE: "/sheets/", peekDodgeActive: false,
    fetch: async () => ({ ok: true, json: () => manifest }),
    Date: { now: () => now }, performance: { now: () => now },
    requestAnimationFrame(fn) { raf.set(++id, fn); return id; },
    cancelAnimationFrame: key => raf.delete(key),
    setTimeout(fn, ms) { timers.set(++id, { at: now + ms, fn }); return id; },
    clearTimeout: key => timers.delete(key),
  };
  const api = vm.runInNewContext(
    injected("let peekCloseTimer = null;", "// Parent-window WebAudio player") +
    injected("function applyPeekWorkState(", "let peekNapUntil = 0;") +
    injected("function endPeekDodge(", "function syncComposerPeekDodge(") +
    injected("function syncWorkbenchSleepState()", "function reportAgyWindowRect(") +
    injected("function reconcilePeekPlayback()", "function hasStaleComposerPeekState(") +
    `peekCanvas = canvas; peekCtx = ctx; peekWrapEl = wrap;
    ({ work: applyPeekWorkState, play: playPeekClip, load: loadPeekAsset, stop: stopPeekClip,
       refresh: refreshPeekManifest, resume: endPeekDodge, clip: () => peekActiveClip,
       syncSleep: syncWorkbenchSleepState, reconcile: reconcilePeekPlayback,
       manifest: ensurePeekManifest(), cache: peekImgCache, dpr: resolvePeekDpr,
       resize() { applyPeekMetricsToEl(wrap, true); } })`, env);
  await api.manifest;
  const step = (ms = 0) => {
    now += ms;
    for (const [key, t] of [...timers]) if (now >= t.at && timers.delete(key)) t.fn();
    for (const [key, fn] of [...raf]) if (raf.delete(key)) fn(now);
  };
  const sheets = () => [...api.cache.values()].filter(im => im.__sheet);
  const decode = async im => { im.loaded(); im.ready(); await tick(); };
  return { ...api, images, frames, canvas, dataset, env, raf, timers, step, sheets, decode };
}

test("long work-state churn reuses three decoded sustain sheets and schedules only one frame or wake", async () => {
  const p = await player();
  for (let i = 0; i < 3000; i++) {
    const state = ["think", "tool", "result"][i % 3];
    p.work(state);
    if (i < 3) {
      const img = p.images.at(-1);
      assert.equal(img.decoding, "async");
      assert.match(img.src, new RegExp("work_" + state + "_0\\.webp\\?v=" + manifest.layoutVersion));
      if (state === "tool") assert.match(img.src, /-v4$/);
      img.loaded();
      p.work(state);
      assert.notEqual(p.clip()?.name, "work_" + state, "decode must finish first");
      img.ready();
      await tick();
    }
    assert.equal(p.clip().name, "work_" + state);
    p.step(90);
    assert.equal(p.raf.size + p.timers.size, 1);
  }
  assert.equal(p.images.length, 3);
  assert.ok(p.images.every(im => im.decodes === 1));
  assert.equal(p.frames.length, 3000);
  p.work("idle");
  p.images.at(-1).loaded();
  p.step(7999);
  assert.equal(p.sheets().length, 3);
  p.step(1);
  assert.equal(p.sheets().length, 0);
  assert.equal(p.cache.size, 1, "keep the small rest pose");
  assert.ok(p.images.slice(0, 3).every(im => im.src === ""));
  assert.equal(p.raf.size + p.timers.size, 0);
});

test("LRU protects the playing sheet, drops hung requests and ignores late load and decode callbacks", async () => {
  const p = await player();
  p.work("think");
  await p.decode(p.images[0]);
  const original = p.clip().sheet;
  for (let i = 0; i < 50; i++) {
    p.load("example_" + i + ".webp");
    assert.ok(p.sheets().length <= 4);
  }
  assert.ok(p.sheets().includes(original));
  p.step(8001);
  assert.deepEqual(p.sheets(), [original]);
  p.work("tool");
  const pending = p.images.at(-1);
  pending.loaded();
  p.work("think");
  pending.ready();
  await tick();
  assert.equal(p.clip().name, "work_think");
  p.work("result");
  const stale = p.images.at(-1);
  stale.loaded();
  p.stop(false);
  stale.ready();
  await tick();
  assert.equal(p.raf.size + p.timers.size, 0);
  assert.equal(p.sheets().length, 0);
  assert.equal(p.clip(), null);
});

test("a failed or hung rest pose retries even with a painted old frame, and covered one-shots return to rest", async () => {
  const p = await player();
  p.work("think");
  await p.decode(p.images[0]);
  p.step();
  assert.equal(p.frames.length, 1);
  p.work("idle");
  const failed = p.images.at(-1);
  assert.match(failed.src, /rest\.png/);
  failed.error();
  p.step(1600);
  p.reconcile();
  const hung = p.images.at(-1);
  assert.notEqual(hung, failed);
  p.step(8001);
  p.reconcile();
  const retry = p.images.at(-1);
  assert.notEqual(retry, hung);
  hung.loaded();
  assert.equal(p.frames.length, 1);
  retry.loaded();
  for (let i = 0; i < 20; i++) p.reconcile();
  assert.equal(p.frames.length, 2);
  p.play("click_happy");
  await p.decode(p.images.at(-1));
  p.step();
  assert.equal(p.clip().loop, false);
  p.env.covered = true;
  p.syncSleep();
  p.env.covered = false;
  p.syncSleep();
  assert.equal(p.clip(), null);
  assert.equal(p.frames.at(-1)[0], retry);
  p.step(8001);
  assert.equal(p.sheets().length, 0);
});

test("manifest reload cancels old playback and cannot override newer work or remount a disposed canvas", async () => {
  const p = await player();
  p.work("tool");
  await p.decode(p.images[0]);
  p.step();
  let reply;
  p.env.fetch = () => new Promise(resolve => { reply = () => resolve({ ok: true, json: () => manifest }); });
  const refresh = p.refresh();
  assert.equal(p.sheets().length, 0);
  assert.equal(p.timers.size, 0);
  p.work("result");
  reply();
  await refresh;
  await tick();
  assert.equal(p.sheets().length, 1);
  assert.match(p.sheets()[0].src, /work_result/);
  await p.decode(p.sheets()[0]);
  assert.equal(p.clip().name, "work_result");
  const late = p.refresh();
  p.env.instanceDisposed = true;
  reply();
  await late;
  assert.equal(p.clip(), null);
  assert.equal(p.sheets().length, 0);
});

test("Retina keeps 2x output, a live resize rescales active crops and a dodged loop parks until revealed", async () => {
  const p = await player();
  p.work("wait");
  await p.decode(p.images[0]);
  p.resize();
  p.step();
  const w = p.canvas.width;
  const crop = p.frames.at(-1)[7];
  assert.equal(w, 616);
  p.env.peekSizePx = 320;
  p.resize();
  p.step(100);
  assert.equal(p.canvas.width, 704);
  assert.ok(Math.abs(p.frames.at(-1)[7] / crop - 704 / 616) < 1e-6);
  p.canvas.__ghDuckAt = 1100;
  p.step(220);
  const count = p.frames.length;
  p.work("wait");
  p.step(10000);
  assert.equal(p.frames.length, count);
  assert.equal(p.raf.size + p.timers.size, 0);
  p.resume();
  p.step(100);
  assert.ok(p.frames.length > count);
  p.dataset.ghFps = "30";
  assert.equal(p.dpr(), 1.5);
  p.dataset.ghFps = "20";
  assert.equal(p.dpr(), 1);
  p.dataset.ghFps = "60";
  p.dataset.ghGpu = "0";
  assert.equal(p.dpr(), 1.5);
  p.env.window.devicePixelRatio = 1;
  assert.equal(p.dpr(), 1);
});

test("Issue #37: opening the peek panel reads its anchor once and ignores stale requests", () => {
  const frames = [];
  const wrap = element(rect(620, 710, 60, 50));
  const ctrl = element(rect(15, 650, 200, 45));
  let transitions = 0;
  const host = { isConnected: true, dataset: {}, style: {}, querySelector: () => null,
    classList: { add() { transitions++; } } };
  const env = {
    window: { innerWidth: 1200, innerHeight: 850 },
    document: { getElementById: id => id === "wrap" ? wrap : ctrl },
    COMPOSER_PEEK_ID: "wrap", SIDEBAR_CTRL_ID: "ctrl", PEEK_PANEL_W: 420, PEEK_PANEL_H: 400,
    peekPanelHost: host, peekPanelOpen: false, peekPanelAnchor: "", instanceDisposed: false,
    agvPanelOpen: false, sidebarStylePopOpen: false, petDockMode: "composer", sidebarVisible: true,
    ensurePeekPanelHost: () => host, requestAnimationFrame: fn => frames.push(fn),
    getPeekMetrics: () => ({ catH: 50, orb3Y: -30 }), endPeekDodge() {}, syncPeekPanelOrbState() {},
    findActiveComposer() { throw Error("the mounted wrap already supplies the panel anchor"); },
  };
  const open = vm.runInNewContext(
    injected("function positionPeekPanel()", "let peekPanelReady =") +
    injected("function openPeekPanel(", "const onPeekPanelMessage =") + "\nopenPeekPanel", env);
  open();
  assert.equal(wrap.reads, 0);
  frames.shift()();
  assert.deepEqual([wrap.reads, host.style.left, transitions], [1, "440px", 1]);
  open();
  open(true, { anchor: "sidebar" });
  for (const fn of frames) fn();
  assert.deepEqual([wrap.reads, ctrl.reads, host.style.left, transitions], [1, 1, "15px", 2]);
});

test("parent sends visibility and pending pats only to the mounted panel, including after sleep", () => {
  const origin = "http://127.0.0.1:19829";
  const messages = [];
  const frame = { postMessage(data, target) {
    assert.equal(target, origin);
    messages.push([data.call, data.arg]);
  } };
  const pat = { kind: "cmd", cmd: "pat" };
  const env = {
    PEEK_PANEL_ORIGIN: origin, peekPanelHost: { querySelector: () => ({ contentWindow: frame }) },
    peekPanelOpen: false, workbenchSleeping: false, document: { hidden: false },
    peekPanelReady: false, peekEventQueue: [pat],
  };
  const api = vm.runInNewContext(
    injected("function postPeekPanelVisibility()", "function dispatchToPeekEngine(") +
    injected("const onPeekPanelMessage =", "const onPeekPanelKeyDown =") +
    "\n({receive:onPeekPanelMessage, sync:postPeekPanelVisibility})", env);
  const ready = { source: frame, origin, data: { __ghPet: true, host: "peek", payload: { type: "peekReady" } } };
  api.receive({ ...ready, origin: "https://invalid.example" });
  api.receive({ ...ready, source: {} });
  assert.deepEqual([env.peekPanelReady, env.peekEventQueue.length, messages.length], [false, 1, 0]);
  api.receive(ready);
  assert.deepEqual(messages, [["__peekPanelVisible", false], ["__peekRunEvent", pat]]);
  env.peekPanelOpen = true;
  api.sync();
  env.workbenchSleeping = true;
  api.sync();
  env.workbenchSleeping = false;
  api.sync();
  env.document.hidden = true;
  api.sync();
  assert.deepEqual(messages.slice(2).map(m => m[1]), [true, false, true, false]);
  assert.equal(env.peekEventQueue.length, 0);
});

test("hidden peek host receives live SSE without rebuilding, refreshes once on reopen and cancels queued paints", () => {
  const events = new Map(), raf = new Map(), renders = [];
  let next = 0;
  const env = {
    BASE: "", IS_PEEK_PANEL_HOST: true, IS_PANEL_VIEW: true, panelUiPaused: true, managedPanel: true,
    panelOpen: false, panelRefreshRaf: 0, activeTab: "wallpaper", qpBody: { scrollTop: 109 },
    quotaInfo: null, pomoEndAt: 0, pomoTotalMs: 0, updateState: {}, pack106State: {}, cdpConnected: false,
    EventSource: class { addEventListener(k, fn) { events.set(k, fn); } },
    requestAnimationFrame(fn) { raf.set(++next, fn); return next; },
    cancelAnimationFrame: k => raf.delete(k), clearWpUninstallConfirm() {},
    renderQuickPanel() { renders.push([env.activeTab, env.quotaInfo.remainingPct, env.pomoEndAt]); env.qpBody.scrollTop = 0; },
    refreshVisibleQuota() {}, renderUpdateBanner() {}, relaunchBtn: { classList: { remove() {} } },
    document: { body: { classList: { toggle() {} } } },
  };
  const visible = vm.runInNewContext(
    section(html, "function setPanelUiVisible(", "if (IS_EMBEDDED_HOST) {") +
    section(html, "function syncPanelOpenState(", "window.__petPanelOpenChanged =") +
    section(html, "function schedulePanelRefresh(", "function renderQuickPanel(") +
    section(html, "function updateCdpUi(", "let hostPlatform =") +
    section(html, "function connectEvents() {", "\n    connectEvents();") +
    "\nconnectEvents(); setPanelUiVisible", env);
  const fire = (k, data) => events.get(k)({ data: JSON.stringify(data) });
  for (let i = 0; i < 100; i++) {
    fire("quota", { remainingPct: i });
    fire("pack106-status", { installedCount: i });
    fire("pomo-state", { endAt: i + 1, totalMs: 55 });
    fire("cdp-status", { connected: true });
    fire("update-status", { stage: "progress", pct: i });
  }
  assert.deepEqual([env.quotaInfo.remainingPct, env.pack106State.installedCount, env.updateState.pct], [99, 99, 99]);
  assert.equal(renders.length + raf.size, 0);
  visible(true);
  visible(true);
  fire("panel-state", { open: false });
  assert.equal(env.panelUiPaused, false, "closing a different panel cannot suspend the composer host");
  assert.deepEqual(renders, [["wallpaper", 99, 100]]);
  assert.equal(env.qpBody.scrollTop, 109);
  fire("quota", { remainingPct: 41 });
  fire("quota", { remainingPct: 40 });
  assert.equal(raf.size, 1);
  for (const [id, fn] of raf) { raf.delete(id); fn(); }
  assert.deepEqual(renders.at(-1), ["wallpaper", 40, 100]);
  assert.equal(env.qpBody.scrollTop, 109);
  fire("quota", { remainingPct: 12 });
  visible(false);
  assert.equal(raf.size, 0);
  assert.equal(renders.length, 2);
  assert.match(html, /function renderQuickPanel\(force = false\) \{\s*if \(panelUiPaused\) return;/);
  env.IS_PEEK_PANEL_HOST = false;
  fire("quota", { remainingPct: 11 });
  assert.equal(raf.size, 0);
  fire("panel-state", { open: true });
  assert.deepEqual(renders.at(-1), ["wallpaper", 11, 100]);
  fire("panel-state", { open: false });
  fire("quota", { remainingPct: 10 });
  assert.deepEqual([env.panelUiPaused, renders.length, raf.size], [true, 3, 0]);
});

test("inactive desktop skips decode and discards stale side-dock and sprite results without clearing new requests", async () => {
  const pending = [], closed = [];
  const env = {
    IS_PANEL_VIEW: false, desktopFloatingActive: false, document: { body: { classList: { contains: () => false } } },
    hostSuspended: false, BASE: "", performance, manifest, sidePeekInflight: null, sidePeekLastFailAt: 0,
    sidePeekBlob: null, sidePeekBitmap: null, sideDockState: {}, sheetCacheGeneration: 0,
    SIDE_PEEK_META: { cols: 8, rows: 8, frameW: 600, frameH: 400 }, isLiveDrawable: b => !!b?.width,
    sheetBlobs: new Map(), sheetBitmaps: new Map(), sheetInflight: new Map(), sheetFailState: new Map(),
    sheetKey: (name, idx) => name + ":" + idx,
    fetch: async () => ({ ok: true, blob: async () => ({}) }),
    decodeBlobOffThread: () => new Promise(resolve => pending.push(resolve)),
  };
  const { side, sprite, release } = vm.runInNewContext(
    section(html, "function isRenderPaused()", "function purgeIdleSheetBitmaps(") +
    section(html, "function getLiveSidePeekBitmap()", "// Decode each still") +
    section(html, "const resolveSheetFrameGrid =", "function requestSheetBitmap(") +
    html.match(/function requestSheetBitmap\(clipName, sheetIdx\) \{[\s\S]*?\n    \}/)[0] +
    "\n({side:requestSidePeekBitmap,sprite:requestSheetBitmap,release:releaseSidePeekBitmap})", env);
  assert.equal(await side(), null);
  assert.equal(await sprite("work_tool", 0), null);
  env.desktopFloatingActive = true;
  const before = side();
  const old = sprite("work_tool", 0);
  await tick();
  assert.equal(pending.length, 2);
  release(true);
  env.sheetCacheGeneration++;
  const newer = side();
  const replacement = Promise.resolve(null);
  env.sheetInflight.set("work_tool:0", replacement);
  const bmp = () => ({ width: 4800, height: 3200, close() { closed.push(this); } });
  for (const finish of pending.splice(0)) finish(bmp());
  assert.equal(await before, null);
  assert.equal(await old, null);
  assert.equal(closed.length, 2);
  assert.equal(env.sidePeekInflight, newer);
  assert.equal(env.sheetInflight.get("work_tool:0"), replacement);
  const live = bmp();
  pending[0](live);
  assert.equal(await newer, live);
  assert.equal(env.sidePeekBitmap, live);
});

test("hidden prefs hydrate the command engine without focus checks, DOM churn or theme flashes", () => {
  let writes = 0, ready = 0;
  const dataset = new Proxy({}, { set(obj, key, value) { obj[key] = value; writes++; return true; } });
  const env = {
    IS_PANEL_VIEW: true, IS_PEEK_PANEL_HOST: true, panelUiPaused: true,
    MATERIAL_PRESETS: ["crystal", "velvet"], prefs: {}, prefsHydratedForPeek: false,
    document: { documentElement: { dataset }, get activeElement() { assert.fail("hidden focus read"); } },
    getDismissedWpAnnounceSet: () => [], updateStaticChromeLang() {}, updateHeaderMeta() {},
    flashPanelThemeVeil() { assert.fail("hidden flash"); }, maybeNotifyPeekReady() { ready++; },
  };
  const apply = vm.runInNewContext(
    section(html, "function resolvePetMaxDpr(", "let petThemeVeilSeq") +
    section(html, "function applyMaterialAttrs(", "    applyMaterialAttrs(prefs);") +
    section(html, "function applyPrefsFromServer(", "function connectEvents()") +
    "\napplyPrefsFromServer", env);
  apply({ themePreset: "crystal" });
  const initial = writes;
  for (let i = 0; i < 500; i++) apply({ themePreset: "crystal", affinity: i });
  assert.deepEqual([writes, ready, env.prefs.affinity], [initial, 1, 499]);
  apply({ themePreset: "velvet", gpuAcceleration: false });
  assert.deepEqual([writes, dataset.ghPreset, dataset.ghGpu], [initial + 2, "velvet", "0"]);
});

function videoFixture(dir) {
  // Tiny synthetic MP4 container with 16.16 track dimensions and no media samples.
  const box = (type, payload) => {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + payload.length);
    header.write(type, 4);
    return Buffer.concat([header, payload]);
  };
  const header = Buffer.alloc(84);
  header.writeUInt32BE(3840 * 65536, 76);
  header.writeUInt32BE(2160 * 65536, 80);
  const file = join(dir, "source.mp4");
  writeFileSync(file, Buffer.concat([box("ftyp", Buffer.alloc(1024)), box("moov", box("trak", box("tkhd", header)))]));
  return file;
}

test("native Retina export accepts the requested dimensions only and keeps local paths out of diagnostics", async () => {
  const signal = new AbortController().signal;
  let dimensions = { width: 3456, height: 1944 };
  let error = null;
  const env = {
    path: { join }, process: { env: {} }, findExecutableInCandidates: paths => paths[0],
    readMp4Dimensions: () => dimensions,
    async execFileAsync(bin, args, options) {
      assert.equal(options.signal, signal);
      if (bin === "/usr/bin/xcode-select") return { stdout: "/Developer\n" };
      assert.equal(bin, "/usr/bin/nice");
      const p = options.env;
      assert.deepEqual([p.HAKIMI_TC_W, p.HAKIMI_TC_H, p.HAKIMI_TC_FPS], ["3456", "1944", "30"]);
      assert.ok(!args.includes(p.HAKIMI_TC_SRC));
      if (error) throw error;
      return { stdout: "24\n" };
    },
  };
  const exportVideo = vm.runInNewContext(
    section(read("wallpaper-transcoder.mjs"), "async function transcodeMacExact(", "async function transcodeWithMacAvFoundation(") +
    "\ntranscodeMacExact", env);
  const run = () => exportVideo("/private/in.mp4", "/private/out.mp4", 3456, 1944, 30, signal);
  assert.equal(await run(), 24);
  dimensions = { width: 1920, height: 1080 };
  await assert.rejects(run(), /avfoundation-size-mismatch/);
  error = { stdout: "error at /private/out.mp4" };
  await assert.rejects(run(), { message: "avfoundation-export-failed" });
  error = { stdout: "-12903\n" };
  await assert.rejects(run(), { message: "avfoundation-export-failed (-12903)" });
});

test("macOS skips Windows decoder recycling, failed Retina transcodes keep the source and back off", async t => {
  const recycle = vm.runInNewContext(injected("function recycleBgVideoIfStale(", "function disposeVideoNode(") +
    "\nrecycleBgVideoIfStale", { HOST_PLATFORM: "darwin" });
  assert.equal(recycle(), false);
  const cacheDir = mkdtempSync(join(tmpdir(), "hakimi-backoff-"));
  t.after(() => rmSync(cacheDir, { recursive: true, force: true }));
  const srcPath = videoFixture(cacheDir);
  let runs = 0;
  const tc = createWallpaperTranscoder({ cacheDir, transcodeRunner: async () => {
    runs++;
    throw Error("no-transcoder-available");
  } });
  const get = () => tc.resolveVideoForServing({ wpId: "retina", srcPath, screenW: 3456, screenH: 2160 });
  const first = get();
  assert.equal(first.pending, true);
  assert.deepEqual([first.target.targetW, first.target.targetH], [3456, 1944]);
  await tick();
  for (let i = 0; i < 500; i++) {
    const resolved = get();
    assert.equal(resolved.filePath, srcPath);
    assert.equal(resolved.status.transcoding, false);
    assert.equal(resolved.pending, false);
  }
  assert.equal(runs, 1);
  tc.clearFailures();
  get();
  await tick();
  assert.equal(runs, 2);
});
