import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const html = readFileSync(new URL("../gemini-loop/pet-window.html", import.meta.url), "utf8");
function section(start, end) {
  const i = html.indexOf(start);
  const j = html.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, start);
  return html.slice(i, j);
}

test("only standalone native panel windows bypass the glass backdrop, including when iframes inherit a bridge", () => {
  const script = section("const IS_PANEL_VIEW =", "const BASE =") +
    section("const IS_EMBEDDED_HOST =", "let hostPetMode =");
  function nativeFlag(bridge, embedded = false, search = "?view=panel") {
    const window = { ...bridge, location: { search } };
    window.parent = embedded ? {} : window;
    const dataset = {};
    const document = { documentElement: { dataset }, body: { classList: { add() {} } } };
    vm.runInNewContext(script, { window, document, URLSearchParams, navigator: { userAgent: "Windows" } });
    return dataset.ghNativeHost;
  }
  assert.equal(nativeFlag({}), undefined);
  for (const bridge of [{ chrome: { webview: {} } }, { webkit: { messageHandlers: { pet: {} } } }]) {
    assert.equal(nativeFlag(bridge), "1");
    assert.equal(nativeFlag(bridge, false, ""), undefined);
    assert.equal(nativeFlag(bridge, true), undefined);
    assert.equal(nativeFlag(bridge, true, "?view=panel&host=peek"), undefined);
  }
  assert.match(section("#quick-panel {", 'html[data-gh-gpu="0"]'), /backdrop-filter: blur\(34px\) saturate\(190%\)/);
});

function frames() {
  let next = 0;
  const pending = new Map();
  return {
    pending,
    requestAnimationFrame(fn) { pending.set(++next, fn); return next; },
    cancelAnimationFrame(id) { pending.delete(id); },
    flush() { for (const [id, fn] of [...pending]) { pending.delete(id); fn(); } },
  };
}

test("opening Settings builds the tab once, coalesces update results and leaves the pet WebView idle", async () => {
  const renders = [];
  const qpBody = {
    scrollTop: 61, querySelectorAll: () => [], querySelector: () => null,
    set innerHTML(markup) { this.scrollTop = 0; renders.push(markup); },
  };
  let resolveUpdate;
  const env = {
    ...frames(), BASE: "", IS_PANEL_VIEW: true, IS_WIN_WEBVIEW: true, panelOpen: true,
    managedPanel: true, panelUiPaused: true, panelRefreshRaf: 0, activeTab: "settings",
    updateState: {}, prefs: {}, EASTER_EGGS: [], I18N: null, cdpConnected: true, qpBody,
    document: { querySelectorAll: () => [] }, updateCdpUi() {}, clearWpUninstallConfirm() {},
    updateHeaderMeta() {}, updateStaticChromeLang() {}, renderUpdateBanner() {},
    isUpdateReadyToRestart: () => false, isUpdateRestarting: () => false, formatUpdateStageLine: () => "",
    getBondRank: () => ({}), quotaInfo: null, buildQuotaViewSummary: () => ({}), getQuotaDisplayMode: () => "all",
    curLang: () => "en", tt: k => k, escapeHtmlText: s => s, resolveDisplayedPerfTier: () => "high",
    isEmbeddedOnlyHost: () => false, perfDrawerOpenState: null, gpuToggleDirty: false, uninstallRunning: false,
    showBugReportDrawer: false, showUninstallDrawer: false, showQuotaConfigDrawer: false,
    fetch: () => new Promise(resolve => { resolveUpdate = resolve; }),
  };
  const api = vm.runInNewContext(
    section("function setPanelUiVisible(", "if (IS_EMBEDDED_HOST) {") +
    section("let lastSilentUpdateProbeAt =", "async function triggerUpdateInstall(") +
    section("function switchHtml(", '\n    document.querySelectorAll(".qp-tab").forEach((t) => {') +
    "\n({setPanelUiVisible, schedulePanelRefresh, renderQuickPanel})", env);
  api.setPanelUiVisible(true);
  assert.match(renders[0], /set\.checkingBtn/);
  assert.deepEqual([renders.length, qpBody.scrollTop, env.pending.size], [1, 61, 0]);
  api.schedulePanelRefresh();
  resolveUpdate({ json: async () => ({ checking: false }) });
  await new Promise(resolve => setImmediate(resolve));
  env.flush();
  assert.match(renders[1], /set\.checkBtn/);
  assert.deepEqual([renders.length, qpBody.scrollTop], [2, 61]);
  env.IS_PANEL_VIEW = false;
  api.schedulePanelRefresh();
  api.renderQuickPanel(true);
  assert.deepEqual([renders.length, env.pending.size], [2, 0]);
});

test("panel specular highlights sample the latest pointer once per frame and cancel on leave", () => {
  let reads = 0;
  const events = {}, props = new Map();
  const env = {
    ...frames(), IS_PANEL_VIEW: true, panelUiPaused: false, document: { documentElement: { dataset: {} } },
    quickPanelEl: {
      addEventListener(k, fn) { events[k] = fn; },
      getBoundingClientRect() { reads++; return { left: 28, top: 22 }; },
      style: { setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k) },
    },
  };
  vm.runInNewContext(section("if (IS_PANEL_VIEW && quickPanelEl)", "// --- Sound +"), env);
  for (let x = 30; x <= 100; x++) events.pointermove({ clientX: x, clientY: 50 });
  assert.deepEqual([reads, env.pending.size], [0, 1]);
  env.flush();
  assert.deepEqual([reads, props.get("--gh-mx"), props.get("--gh-my")], [1, "72px", "28px"]);
  events.pointermove({ clientX: 108, clientY: 70 });
  events.pointerleave();
  env.flush();
  assert.deepEqual([reads, props.size], [1, 0]);
});

test("panel-only startup skips sizing the hidden pet canvases and tracking their layout", () => {
  const sync = vm.runInNewContext(
    section("function syncCanvasSize()", "// --- Full 106-Action Catalog") + "\nsyncCanvasSize",
    {
      IS_PANEL_VIEW: true, canvas: {}, bgFxCanvas: {}, fxCanvas: {}, prevFrameCanvas: {}, curFrameCanvas: {},
      window: { addEventListener() { assert.fail("panel view should not subscribe to pet canvas resizes"); } },
      resolvePetMaxDpr() { assert.fail("panel view should not allocate the pet backing stores"); },
    });
  // A GPU preference change can also invoke this directly while the panel is open.
  sync();
});

test("Pomodoro reuses separate front and back tip sprites with the original pale core and gold halo", () => {
  const stamps = [], draws = [];
  let gradients = 0;
  function gradient() { gradients++; return { addColorStop() {} }; }
  function surface(layer) {
    return {
      save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, beginPath() {}, ellipse() {},
      arc() {}, fill() {}, stroke() {}, createLinearGradient: gradient, createRadialGradient: gradient,
      drawImage() { draws.push(layer); },
    };
  }
  const paint = vm.runInNewContext(
    section("function forEachDepthEllipseSubArc(", "function drawCachedFloorBloom(") +
    "\n(pomoRemain, petRxScale = 1) => {\n" +
    section("// 1. Focus Pomodoro 3D depth-split", "// 2. Active Easter Egg Special Overlays") + "\n}",
    {
      document: { createElement: () => ({ getContext: () => ({ setTransform() {} }) }) },
      drawFourPointStar(c, x, y, radius) { stamps.push([radius, c.fillStyle, c.shadowColor, c.shadowBlur]); },
      resolvePetMaxDpr: () => 2, fxCtx: surface("front"), bgFxCtx: surface("back"),
      petCx: 150, W: 300, H: 200, now: 123, pomoTotalMs: 1000,
    });
  for (let i = 0; i < 10; i++) { paint(500 - i); paint(100 - i); }
  assert.deepEqual(draws, Array(10).fill(["front", "back"]).flat());
  assert.deepEqual(stamps, [[4.6, "#fff8dc", "#fde68a", 9], [3.8, "#fff8dc", "#fde68a", 6]]);
  assert.equal(gradients, 2);
  paint(800, 0.76);
  assert.equal(gradients, 4, "side docking changes ring geometry");
});
