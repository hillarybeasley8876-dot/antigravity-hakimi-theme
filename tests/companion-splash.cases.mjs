import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const script = new vm.Script(readFileSync(new URL("../gemini-loop/splash-choreography.js", import.meta.url), "utf8"),
  { filename: "splash-choreography.js" });

function finite(...values) {
  for (const value of values) if (!Number.isFinite(value)) assert.fail("non-finite canvas coordinate " + value);
}

class Path {
  points = [];
  moveTo(x, y) { finite(x, y); this.points.push([x, y]); }
  lineTo(x, y) { this.moveTo(x, y); }
  closePath() { this.closed = true; }
}

function mockCanvas() {
  const stack = [];
  const stats = { paints: [], strokes: [], faces: [], resets: 0, gradients: 0, mistBakes: 0 };
  const gradient = (...args) => {
    finite(...args);
    stats.gradients++;
    return {
      stops: [],
      addColorStop(offset, color) {
        assert.ok(offset >= 0 && offset <= 1 && !/NaN|undefined|Infinity/.test(color));
        this.stops.push([offset, color]);
      },
    };
  };
  const ctx = {
    matrix: [1, 0, 0, 1, 0, 0], globalAlpha: 1, lineWidth: 1,
    save() {
      stack.push({ matrix: this.matrix, globalAlpha: this.globalAlpha, lineWidth: this.lineWidth,
        fillStyle: this.fillStyle, strokeStyle: this.strokeStyle });
    },
    restore() {
      assert.ok(stack.length, "unbalanced restore");
      Object.assign(this, stack.pop());
    },
    setTransform(...m) { finite(...m); this.matrix = m; },
    translate(x, y) {
      const [a, b, c, d, e, f] = this.matrix;
      this.setTransform(a, b, c, d, e + a * x + c * y, f + b * x + d * y);
    },
    scale(x, y) {
      const [a, b, c, d, e, f] = this.matrix;
      this.setTransform(a * x, b * x, c * y, d * y, e, f);
    },
    clearRect(...args) {
      finite(...args);
      stats.paints.push(stats.now);
      stats.strokes.length = stats.faces.length = 0;
      stats.startMatrix = this.matrix;
    },
    stroke(path) {
      assert.ok(this.lineWidth > 0 && Number.isFinite(this.lineWidth));
      if (path) stats.strokes.push({ path, matrix: this.matrix, paint: this.strokeStyle, width: this.lineWidth });
    },
    fill(path) {
      if (path && stats.throwOnPlate) throw new Error("lost canvas");
      if (path) stats.faces.push({ path, matrix: this.matrix, paint: this.fillStyle });
    },
    createLinearGradient: gradient, createRadialGradient: gradient,
    moveTo(x, y) {
      finite(x, y);
      if (stats.vertices && this.matrix.every((v, i) => v === stats.startMatrix[i])) stats.vertices.push([x, y]);
    },
    beginPath() {}, closePath() {}, lineTo: finite, fillRect: finite, rect: finite,
    arc: finite, ellipse(x, y, rx, ry, tilt, a, b) { finite(x, y, rx, ry, tilt, a, b); },
    fillText(text, ...args) { finite(...args); },
    setLineDash(args) { finite(...args); },
    drawImage(image, ...args) { finite(...args); },
    createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
    putImageData() { stats.mistBakes++; },
  };
  return { ctx, stats, stack };
}

function start(mountWallpaper, { paths = true, focused = true, ...opts } = {}) {
  const plays = [];
  const w = mountWallpaper({ splash: true, focused, imageMode: "auto-ok",
    play(v) { plays.push([v.src, w.window.__ghSplashActive]); return Promise.resolve(); } });
  const { window, document } = w;
  document.documentElement.dataset.ghBg = "1";
  document.readyState = "complete";
  Object.assign(window, { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 2 });
  const { ctx, stats, stack } = mockCanvas();
  const selectors = new Map();
  let root, canvas;
  class El extends EventTarget {
    style = {};
    classList = new Set();
    offsetWidth = 330;
    getBoundingClientRect() { return { right: 340, top: 640, height: 20 }; }
    appendChild() {}
    append(style, overlay) { if (overlay?.id === "gh-splash-overlay") root = overlay; }
    attachShadow() { this.shadowRoot = new El(); }
    replaceChildren() { selectors.clear(); }
    querySelector(sel) {
      if (!selectors.has(sel)) {
        const el = new El();
        if (sel === "#gh-splash-canvas") {
          canvas = el;
          for (const key of ["width", "height"]) {
            let size = 0;
            Object.defineProperty(el, key, { get: () => size, set(value) {
              if (key === "width" && !value) stats.beforeRelease = ctx.matrix;
              stats.resets++;
              size = value;
              ctx.setTransform(1, 0, 0, 1, 0, 0);
            } });
          }
        }
        selectors.set(sel, el);
      }
      return selectors.get(sel);
    }
    querySelectorAll(sel) { return Array.from({ length: sel.includes("eq") ? 7 : 11 }, () => new El()); }
    getContext() { return ctx; }
  }
  document.createElement = () => new El();
  document.getElementById = id => id === "gemini-hakimi-bg-video" ? w.vid :
    document.documentElement.children.find(el => el.id === id);
  const frames = new Map(), timers = new Map();
  let now = 0, seq = 0;
  script.runInNewContext({ window, document, Math, navigator: { platform: "Win32" },
    Path2D: paths ? Path : undefined, performance: { now: () => now },
    requestAnimationFrame(fn) { frames.set(++seq, fn); return seq; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout(fn, ms) { timers.set(++seq, { fn, due: now + ms }); return seq; },
    clearTimeout(id) { timers.delete(id); },
  });
  const play = () => window.__ghPlaySplash({ soundEnabled: false, scriptVariant: 0, scriptEgg: "none", ...opts });
  play();
  function step(ms) {
    now += ms;
    stats.now = now;
    w.advance(ms);
    for (const [id, timer] of timers) {
      if (timer.due <= now) { timers.delete(id); timer.fn(); }
    }
    assert.equal(frames.size, 1, "exactly one animation loop");
    const [id, callback] = frames.entries().next().value;
    frames.delete(id);
    callback(now);
    assert.equal(stack.length, 0);
    if (stats.startMatrix && frames.size) assert.deepEqual(ctx.matrix, stats.startMatrix, "restore the DPR after a paint");
  }
  function skip() {
    window.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }));
  }
  return { w, stats, plays, step, skip, play, ctx, frames, get root() { return root; }, get canvas() { return canvas; } };
}

export function splashCases(mountWallpaper) {
  test("Issue #37: real splash paints jittered 60/75 Hz ticks and paces high refresh with no clock drift", () => {
    const s = start(mountWallpaper);
    s.w.window.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 100, clientY: 20 }));
    s.step(0);
    assert.equal(s.stats.mistBakes, 0, "initial paint must not block on a full FBM bake");
    for (const dt of [14.1, 19.2, 13.5, 19.8, 14.2, 19.1, 10, 23.3, 13.33, 13.33, 13.33]) s.step(dt);
    assert.equal(s.stats.paints.length, 12);
    for (const hz of [120, 144, 240]) {
      s.play();
      s.stats.paints.length = 0;
      s.step(0);
      for (let i = 0; i < hz; i++) s.step(1000 / hz);
      const paints = s.stats.paints;
      assert.ok(paints.length >= 60 && paints.length <= 62, hz + "Hz: " + paints.length);
      for (let i = 2; i < paints.length; i++) {
        const ticks = (paints[i] - paints[i - 1]) * hz / 1000;
        assert.ok(ticks >= Math.floor(hz / 60) - 0.01 && ticks <= Math.ceil(hz / 60) + 0.01);
      }
      assert.match(s.root.querySelector("#ghs-clock").textContent, /T\+1\.0s/);
    }
    assert.deepEqual(s.plays, [], "replacing a playing splash must not wake the decoder");
    assert.equal(s.stats.mistBakes, 1, "reuse the same preset on replay");
  });

  test("Issue #37: plate geometry, cached gradients and complete caustics survive resize and sustained slow frames", () => {
    const s = start(mountWallpaper);
    const { stats, step, w } = s;
    step(0);
    for (let i = 0; i < 50; i++) step(17);
    const initialResets = stats.resets;
    for (const dt of [33, 33, 26, 33, 33]) step(dt);
    assert.equal(stats.resets, initialResets, "isolated misses do not trigger step-down");
    const count = stats.paints.length;
    stats.vertices = [];
    step(33);
    assert.equal(stats.paints.length, count + 1);
    assert.equal(stats.resets, initialResets + 2);
    assert.equal(stats.startMatrix[0], 1.35 * 0.78);
    const tilted = stats.faces.find(({ matrix: [a, b, c, d] }) =>
      Math.abs(b) > 0.1 && Math.abs(Math.hypot(a, b) - Math.hypot(c, d)) > 0.01);
    assert.ok(tilted);
    const [a, b, c, d] = tilted.matrix;
    assert.ok(Math.abs(a * c + b * d) < 1e-6 && a * d - b * c > 0, "scaled, orthogonal axes");
    const dpr = stats.startMatrix[0];
    assert.ok(stats.faces.some(({ path, matrix: [a, b, c, d, e, f], paint }) =>
      paint?.stops && Math.abs(b) > 0.1 && Math.abs(Math.hypot(a, b) - Math.hypot(c, d)) > 0.01 &&
      path.points.some(([x, y]) => stats.vertices.some(([sx, sy]) =>
        Math.hypot(a*x + c*y + e - sx*dpr, b*x + d*y + f - sy*dpr) < 1e-7))),
      "rotated, foreshortened faces align with the independently projected bevels");
    stats.vertices = null;
    assert.ok(stats.faces.some(f => stats.faces.some(other => f !== other && f.path === other.path &&
      f.matrix[4] > other.matrix[4] && f.matrix[5] > other.matrix[5])), "offset AO uses the same path");
    for (let i = 0; i < 35; i++) step(17);
    const paints = stats.paints.length;
    const before = new Map(stats.faces.filter(f => f.paint?.stops).map(f => [f.path, f.paint]));
    assert.ok(before.size > 10);
    const traces = stats.strokes.filter(st => st.paint?.stops);
    assert.ok(traces.length >= 17);
    const resets = stats.resets;
    w.window.innerWidth = 1024;
    w.window.dispatchEvent(new Event("resize"));
    w.window.dispatchEvent(new Event("resize"));
    assert.equal(stats.resets, resets);
    step(17);
    assert.equal(stats.paints.length, paints + 1);
    assert.equal(s.canvas.width, Math.round(1024 * 1.35 * 0.78));
    assert.equal(stats.startMatrix[0], 1.35 * 0.78);
    assert.ok(stats.faces.some(f => f.paint?.stops && f.paint === before.get(f.path)));
    assert.ok(traces.every(t => stats.strokes.some(st => st.path === t.path && st.paint === t.paint)));
    assert.ok(stats.strokes.some(st => !st.path.closed && stats.strokes.some(other =>
      st.path === other.path && Math.abs(other.matrix[4] - st.matrix[4] - 1.8 * stats.startMatrix[0]) < 1e-6)),
      "the second caustic ray stays visible after step-down");
    for (let i = 0; i < 64; i++) step(17);
    assert.ok(stats.faces.some(f => f.paint?.stops && before.has(f.path) && f.paint !== before.get(f.path)),
      "glint and bloom update the gradient");
  });

  test("Issue #37: Skip freezes the canvas through resize and starts one sourced video after dismissal", () => {
    const s = start(mountWallpaper);
    s.step(0);
    for (let i = 0; i < 30; i++) s.step(17);
    const { paints, resets } = s.stats;
    const count = paints.length;
    const timeline = s.root.querySelector("#ghs-timeline-bar");
    const hud = timeline.style.transform;
    s.skip();
    s.w.window.dispatchEvent(new Event("resize"));
    s.step(120);
    assert.equal(s.stats.resets, resets);
    assert.equal(s.root.style.opacity, "0.125");
    assert.deepEqual(s.plays, []);
    s.step(120);
    assert.equal(s.frames.size, 0);
    assert.equal(timeline.style.transform, hud);
    assert.ok(hud);
    assert.equal(paints.length, count);
    assert.deepEqual(s.plays, [["/bg.mp4", false]]);
    assert.ok(s.w.poster());
    s.w.vid.frame();
    assert.equal(s.w.poster(), undefined);
  });

  test("Issue #37: natural dissolve and late Escape preserve opacity, poster and playback ordering", () => {
    for (const paths of [true, false]) {
      const s = start(mountWallpaper, { paths, preset: paths ? "crystal" : "daylight", mode: "fast" });
      s.step(0);
      for (let i = 0; i < 144; i++) s.step(1000 / 60);
      const alpha = Number(s.root.style.opacity);
      assert.ok(alpha > 0 && alpha < 0.7);
      assert.ok(s.w.poster());
      assert.equal(s.w.vid.src, undefined);
      assert.deepEqual(s.plays, []);
      if (!paths) s.skip();
      s.step(16);
      assert.ok(Number(s.root.style.opacity) <= alpha);
      for (let i = 0; i < 30 && s.frames.size; i++) s.step(16);
      assert.equal(s.frames.size, 0);
      assert.deepEqual(s.plays, [["/bg.mp4", false]]);
    }
  });

  test("Issue #37: focus deferral, replay and failed canvas paint cannot strand a paused wallpaper", () => {
    const s = start(mountWallpaper, { focused: false, waitForBoot: true, preset: "daylight" });
    const { w } = s;
    w.document.documentElement.dataset.ghVidUnfocus = "0";
    s.step(16);
    s.step(1201);
    assert.deepEqual(s.plays, [["/bg.mp4", false]]);
    assert.equal(s.frames.size, 0);
    w.document.focused = true;
    w.window.dispatchEvent(new Event("focus"));
    assert.equal(w.vid.paused, true);
    assert.equal(w.window.__ghSplashActive, true);
    s.step(920);
    for (let i = 0; i < 80; i++) s.step(16);
    assert.ok(s.stats.faces.some(f => f.paint?.stops));
    s.stats.throwOnPlate = true;
    assert.throws(() => s.step(16), /lost canvas/);
    assert.deepEqual(s.stats.beforeRelease, s.stats.startMatrix, "restore the DPR even if a local fill throws");
    assert.equal(s.frames.size, 0);
    assert.equal(w.window.__ghSplashActive, false);
    assert.deepEqual(s.plays, [["/bg.mp4", false], ["/bg.mp4", false]]);
    assert.equal(w.vid.paused, false);
  });
}
