// Antigravity Hakimi Starlight — Tectonic Crystal Monolith Live-Coding Splash (v10.83 Cinema Director's Cut)
// Visual Architecture:
//  - True Inverse-Gravity 3D Ascent (pitch/yaw foreshortening + gravity-release trajectory + AO depth shadows)
//  - 3D Chiseled Extrusion Side-Walls, Internal Birefringent Quartz Caustics & Oblique Specular Light Sweep
//  - Depth-Occluded Tilted 3D Equatorial Zero-G Orbit Halo (back/front arcs + counter-orbiting diamond satellites)
//  - Live Code-to-Monolith 45deg/90deg Laser Telemetry Tether shooting data packets from TECTONIC.BOOT.TS into the Fault
//  - 0.000g Singularity Prismatic Shockwave Ring, Anamorphic Horizon Flare & Aerospace Datum Leader Callouts
//  - Center-Outward Staggered Optical Wordmark Reveal + Live 7-Bar Audio/Field Spectrum Micro-HUD
//  - v11 Detail Pass: Act I laser boot-scan, aerospace focus-lock brackets (acquire -> snap -> retract),
//    zero-G lift-off floor light-pool + ALT datum, post-lock twin rim comets racing the A silhouette,
//    30-streak lock ignition spark burst + exposure punch + micro camera shake,
//    cipher-decode wordmark ghosts, typewriter sub-line caret & horizon spark, wordmark glass shimmer SFX,
//    frame-zero ignition star, deep parallax starfield, faint alpha-Felis star chart, antigravity upward exit
// Audio Architecture (Calibrated -6.5 dBFS Cinema Loudness for Laptop Speakers & Headphones):
//  - Near-Field Custom Mechanical Keyboard Live-Coding Synthesis (PBT keycap cavity thock + cushioned switch stem + Enter key)
//  - Warm Magnetic Waveshaper Sub-Bass Exciter + LFO Anti-Gravity Reactor Core (audible down to 41Hz/55Hz/110Hz)
//  - 24dB Analog-Filtered Wide Stereo Futuristic Synth Pad + Doppler Optical Laser Sweep
//  - Stereo Ping-Pong Delay (148ms L / 222ms R) + 1.85s Procedural Velvet Space-Cathedral Convolver Reverb
//  - Bowed-Glass Milestone Swells, Inverse-Gravity Glissando + Vacuum Intake & 0.000g Sub-Drop + Lydian Space Chord Bloom.
(function installAntigravityHakimiSplash() {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const HOST_ID = "gh-splash-host";
  const OVERLAY_ID = "gh-splash-overlay";
  const STYLE_ID = "gh-splash-style";

  const PRESET_TONES = {
    crystal: {
      bg0: "#090819",
      bg1: "#110f2c",
      bg2: "#1a1338",
      pearl: [246, 244, 255],
      peri: [160, 188, 255],
      cyan: [142, 214, 255],
      lav: [198, 184, 252],
      sakura: [236, 174, 226],
      slate: [112, 120, 180],
      cliffLit: [76, 86, 144],
      cliffDark: [8, 7, 22],
      obsA: [24, 18, 54],
      obsB: [10, 9, 28],
      tag: "CRYSTAL · QUARTZ",
    },
    velvet: {
      bg0: "#080714",
      bg1: "#110f28",
      bg2: "#1b1230",
      pearl: [248, 242, 232],
      peri: [176, 190, 244],
      cyan: [164, 212, 246],
      lav: [214, 196, 244],
      sakura: [236, 184, 212],
      slate: [122, 120, 168],
      cliffLit: [84, 80, 132],
      cliffDark: [7, 6, 19],
      obsA: [22, 17, 46],
      obsB: [10, 9, 25],
      tag: "VELVET · OBSIDIAN",
    },
    aurora: {
      bg0: "#080a1e",
      bg1: "#11173c",
      bg2: "#211440",
      pearl: [244, 248, 255],
      peri: [144, 200, 255],
      cyan: [130, 228, 255],
      lav: [194, 184, 255],
      sakura: [242, 170, 228],
      slate: [110, 130, 194],
      cliffLit: [70, 96, 156],
      cliffDark: [7, 9, 24],
      obsA: [22, 20, 58],
      obsB: [10, 11, 32],
      tag: "AURORA · TECTONIC",
    },
    daylight: {
      light: true,
      bg0: "#f4f8ff",
      bg1: "#edf4ff",
      bg2: "#fcf2fb",
      pearl: [22, 32, 61],
      peri: [48, 120, 244],
      cyan: [36, 152, 232],
      lav: [106, 98, 236],
      sakura: [204, 98, 184],
      // Sky-Crystal Frost uses crisp midnight-navy lettering, glacier-sapphire linework, and pure white specular highlights.
      ink: {
        peri: [30, 82, 188],
        cyan: [14, 102, 154],
        lav: [78, 66, 184],
        sakura: [168, 48, 124],
        muted: [75, 88, 124],
      },
      specular: [255, 255, 255],
      line: [58, 104, 206],
      slate: [132, 162, 224],
      cliffLit: [142, 182, 248],
      cliffDark: [56, 84, 168],
      obsA: [166, 198, 248],
      obsB: [76, 104, 194],
      tag: "DAYLIGHT · CRYSTAL",
    },
  };

  const UI_I18N = {
    "zh-CN": { skip: "跳过 ESC", mute: "不再自动播放", muted: "已关闭启动开屏", sndOn: "音效 ON", sndOff: "音效 OFF" },
    "zh-TW": { skip: "跳過 ESC", mute: "不再自動播放", muted: "已關閉啟動開屏", sndOn: "音效 ON", sndOff: "音效 OFF" },
    en: { skip: "SKIP · ESC", mute: "DON'T AUTO-SHOW", muted: "STARTUP SPLASH OFF", sndOn: "SFX ON", sndOff: "SFX OFF" },
    ja: { skip: "スキップ ESC", mute: "次回から自動再生しない", muted: "起動演出をオフにしました", sndOn: "音 ON", sndOff: "音 OFF" },
    ko: { skip: "건너뛰기 ESC", mute: "다시 자동 재생 안 함", muted: "시작 연출 꺼짐", sndOn: "사운드 ON", sndOff: "사운드 OFF" },
  };

  let activeDestroy = null;

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }
  function easeOutCubic(t) {
    const u = 1 - clamp01(t);
    return 1 - u * u * u;
  }
  function easeOutQuint(t) {
    const u = 1 - clamp01(t);
    return 1 - u * u * u * u * u;
  }
  function easeInOutCubic(t) {
    const x = clamp01(t);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }
  function lerpRgb(a, b, t) {
    const k = clamp01(t);
    return [
      Math.round(a[0] + (b[0] - a[0]) * k),
      Math.round(a[1] + (b[1] - a[1]) * k),
      Math.round(a[2] + (b[2] - a[2]) * k),
    ];
  }
  function rgbaStr(rgb, a) {
    const al = a < 0 ? 0 : a > 1 ? 1 : a;
    return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${al.toFixed(3)})`;
  }
  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // Exact Antigravity S-flare Arch parametric contour
  function agyOuter(u) {
    const s = Math.abs(u);
    const sgn = u < 0 ? -1 : 1;
    return {
      x: sgn * (0.405 * s - 0.235 * Math.pow(s, 2.2) + 0.315 * Math.pow(s, 4.5)),
      y: -0.50 + 0.96 * Math.pow(s, 1.94) - 0.05 * Math.pow(Math.max(0, s - 0.80), 1.75),
    };
  }
  function agyInner(u) {
    const s = Math.abs(u);
    const sgn = u < 0 ? -1 : 1;
    return {
      x: sgn * (0.225 * s + 0.155 * Math.pow(s, 3.05)),
      y: 0.045 + 0.435 * Math.pow(s, 1.86),
    };
  }
  function agyLocal(u, v) {
    const uc = Math.max(-1, Math.min(1, u));
    const sc = Math.abs(uc);
    const pIn = agyInner(uc);
    const pOut = agyOuter(uc);
    const footRound = Math.sqrt(Math.max(0, 1 - Math.pow(sc, 9.2)));
    const vEff = 0.5 + (v - 0.5) * footRound;
    const capPush = (1 - footRound) * 0.026;
    return {
      x: pIn.x + (pOut.x - pIn.x) * vEff + Math.sign(uc) * capPush,
      y: pIn.y + (pOut.y - pIn.y) * vEff + capPush * 0.92,
    };
  }
  function sampleClosedAgySilhouette(stepsTop, stepsCap) {
    const pts = [];
    for (let i = 0; i <= stepsTop; i++) {
      const u = -1 + (2 * i) / stepsTop;
      const p = agyOuter(u);
      pts.push({ x: p.x, y: p.y });
    }
    {
      const pOut = agyOuter(1), pIn = agyInner(1);
      const mx = (pOut.x + pIn.x) * 0.5, my = (pOut.y + pIn.y) * 0.5;
      const dx = (pOut.x - pIn.x) * 0.5, dy = (pOut.y - pIn.y) * 0.5;
      const rLen = Math.hypot(dx, dy) || 0.04;
      const tx = rLen * 0.52, ty = rLen * 0.56;
      for (let i = 1; i < stepsCap; i++) {
        const a = (i / stepsCap) * Math.PI;
        pts.push({ x: mx + dx * Math.cos(a) + tx * Math.sin(a), y: my + dy * Math.cos(a) + ty * Math.sin(a) });
      }
    }
    for (let i = 0; i <= stepsTop; i++) {
      const u = 1 - (2 * i) / stepsTop;
      const p = agyInner(u);
      pts.push({ x: p.x, y: p.y });
    }
    {
      const pIn = agyInner(-1), pOut = agyOuter(-1);
      const mx = (pOut.x + pIn.x) * 0.5, my = (pOut.y + pIn.y) * 0.5;
      const dx = (pIn.x - pOut.x) * 0.5, dy = (pIn.y - pOut.y) * 0.5;
      const rLen = Math.hypot(dx, dy) || 0.04;
      const tx = -rLen * 0.52, ty = rLen * 0.56;
      for (let i = 1; i < stepsCap; i++) {
        const a = (i / stepsCap) * Math.PI;
        pts.push({ x: mx + dx * Math.cos(a) + tx * Math.sin(a), y: my + dy * Math.cos(a) + ty * Math.sin(a) });
      }
    }
    return pts;
  }

  function clipPolyHalf(pts, nx, ny, d, sideSign) {
    const out = [];
    const n = pts.length;
    if (n < 3) return out;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const da = (nx * a.x + ny * a.y - d) * sideSign;
      const db = (nx * b.x + ny * b.y - d) * sideSign;
      if (da >= 0) out.push(a);
      if ((da >= 0 && db < 0) || (da < 0 && db >= 0)) {
        const t = da / (da - db);
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
    }
    return out;
  }

  function polyStats(pts) {
    let area = 0, cx0 = 0, cy0 = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const cr = a.x * b.y - b.x * a.y;
      area += cr;
      cx0 += (a.x + b.x) * cr;
      cy0 += (a.y + b.y) * cr;
    }
    area *= 0.5;
    const absA = Math.abs(area);
    if (absA < 1e-6) return { area: 0, cx: 0, cy: 0 };
    return { area: absA, cx: cx0 / (6 * area), cy: cy0 / (6 * area) };
  }

  function clipLineSegmentsToPoly(pts, ox, oy, dx, dy) {
    const ts = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const denom = dx * ey - dy * ex;
      if (Math.abs(denom) < 1e-9) continue;
      const wx = a.x - ox;
      const wy = a.y - oy;
      const u = (wx * dy - wy * dx) / denom;
      if (u >= 0 && u < 1) {
        const t = (wx * ey - wy * ex) / denom;
        ts.push(t);
      }
    }
    if (ts.length < 2) return [];
    ts.sort((a, b) => a - b);
    const segs = [];
    for (let k = 0; k + 1 < ts.length; k += 2) {
      const t0 = ts[k], t1 = ts[k + 1];
      if (t1 - t0 > 0.002) {
        segs.push(ox + dx * t0, oy + dy * t0, ox + dx * t1, oy + dy * t1);
      }
    }
    return segs;
  }

  function buildPreClippedHatch(pts, dense) {
    // 45-degree diagonal hatching pre-clipped in local polygon space -> ZERO runtime c.clip()!
    let minS = 1e9, maxS = -1e9;
    const invSqrt2 = 0.70710678;
    for (let i = 0; i < pts.length; i++) {
      const s = (pts[i].x + pts[i].y) * invSqrt2;
      if (s < minS) minS = s;
      if (s > maxS) maxS = s;
    }
    const step = dense ? 0.0115 : 0.0155;
    const out = [];
    for (let d = minS + step * 0.5; d < maxS; d += step) {
      const ox = d * invSqrt2;
      const oy = d * invSqrt2;
      const segs = clipLineSegmentsToPoly(pts, ox, oy, invSqrt2, -invSqrt2);
      for (let j = 0; j < segs.length; j++) out.push(segs[j]);
    }
    return out.length >= 4 ? new Float32Array(out) : null;
  }

  function buildPreClippedCaustic(pts, cx, cy, ang) {
    const segs = clipLineSegmentsToPoly(pts, cx, cy, Math.cos(ang), Math.sin(ang));
    return segs.length >= 4 ? new Float32Array(segs) : null;
  }

  // Memoized Tectonic Geometry & Noise Permutations (built ONCE per session -> <2ms instant startup!)
  let cachedMonolith = null;
  function getTectonicMonolith() {
    if (cachedMonolith) return cachedMonolith;

    let seed = 20261209;
    const rand = () => {
      seed = (seed ^ (seed << 13)) >>> 0;
      seed = (seed ^ (seed >>> 17)) >>> 0;
      seed = (seed ^ (seed << 5)) >>> 0;
      return seed / 4294967296;
    };

    const perm = new Uint8Array(512);
    {
      const p = new Uint8Array(256);
      for (let i = 0; i < 256; i++) p[i] = i;
      for (let i = 255; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = p[i]; p[i] = p[j]; p[j] = tmp;
      }
      for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
    }

    const baseA = sampleClosedAgySilhouette(76, 22);
    const faultAngles = [1.50, -0.62, 0.78, -1.08, 1.12, -0.36, 0.44, -0.84];

    let cells = [{ pts: baseA, depth: 0, sideTag: 0 }];
    // Primary vertical-oblique value-inversion tectonic fault
    {
      const nx = 0.9977, ny = -0.068, d = -0.02;
      const gap = 0.0095;
      const next = [];
      for (let i = 0; i < cells.length; i++) {
        const L = clipPolyHalf(cells[i].pts, nx, ny, d - gap, -1);
        const R = clipPolyHalf(cells[i].pts, nx, ny, d + gap, 1);
        if (polyStats(L).area > 0.0012) next.push({ pts: L, depth: 1, sideTag: -1 });
        if (polyStats(R).area > 0.0012) next.push({ pts: R, depth: 1, sideTag: 1 });
      }
      cells = next;
    }

    // Recursive fractal BSP cuts
    for (let step = 1; step < faultAngles.length; step++) {
      const ang = faultAngles[step];
      const nx = Math.cos(ang), ny = Math.sin(ang);
      const next = [];
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        const st = polyStats(cell.pts);
        const nearCore = Math.hypot(st.cx, st.cy + 0.05) < 0.34;
        const minArea = nearCore ? 0.0062 : 0.0155;
        if (st.area < minArea || (step >= 5 && rand() < 0.45)) {
          next.push(cell);
          continue;
        }
        const dCenter = nx * st.cx + ny * st.cy + (rand() - 0.5) * 0.05;
        const gap = 0.006 + (step < 3 ? 0.0032 : 0.0014);
        const A = clipPolyHalf(cell.pts, nx, ny, dCenter - gap, -1);
        const B = clipPolyHalf(cell.pts, nx, ny, dCenter + gap, 1);
        const sA = polyStats(A).area, sB = polyStats(B).area;
        if (sA > 0.0010 && sB > 0.0010) {
          next.push({ pts: A, depth: cell.depth + 1, sideTag: cell.sideTag });
          next.push({ pts: B, depth: cell.depth + 1, sideTag: cell.sideTag });
        } else {
          next.push(cell);
        }
      }
      cells = next;
    }

    const plates = [];
    let hatchCount = 0;
    let causticCount = 0;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      const st = polyStats(cell.pts);
      const isLit = cell.sideTag < 0 ? rand() < 0.88 : rand() < 0.14;
      const fLen = Math.hypot(st.cx, st.cy - 0.06) || 1;
      const permShift = st.area < 0.007 ? 0.008 + rand() * 0.014 : rand() * 0.0045;
      const fx = st.cx / fLen + (rand() - 0.5) * 0.32;
      const fy = (st.cy - 0.06) / fLen + (rand() - 0.5) * 0.32;
      const pts = cell.pts.map((p) => ({ x: p.x + fx * permShift, y: p.y + fy * permShift }));
      const pcx = st.cx + fx * permShift;
      const pcy = st.cy + fy * permShift;
      const insetPts = st.area > 0.0082
        ? pts.map((p) => ({ x: pcx + (p.x - pcx) * 0.76, y: pcy + (p.y - pcy) * 0.76 }))
        : null;
      const isRightLegLouver = pcx > 0.18 && pcy > 0.10 && st.area > 0.010;
      const hasHatch = isRightLegLouver || (st.area > 0.010 && hatchCount < 5 && (i % 3 === 1));
      if (hasHatch && !isRightLegLouver) hatchCount++;

      // Internal birefringent quartz caustic cleavage ray angle for large lit slabs
      const hasCaustic = isLit && st.area > 0.008 && causticCount < 9;
      if (hasCaustic) causticCount++;
      const causticAng = -0.58 + (((i * 19) % 13) / 12) * 0.64;
      const hatchSegs = hasHatch ? buildPreClippedHatch(pts, isRightLegLouver) : null;
      const causticSegs = hasCaustic ? buildPreClippedCaustic(pts, pcx, pcy, causticAng) : null;

      const z = (isLit ? 0.034 : 0.012) + (rand() - 0.5) * 0.048;
      const bright = isLit ? 0.16 + rand() * 0.22 : 0.58 + rand() * 0.24;
      const phase = rand() * Math.PI * 2;
      const amp = 0.0024 + rand() * 0.0045;
      const distFromSpine = Math.abs(pcx) + Math.abs(pcy + 0.08) * 0.45;
      const depthThick = st.area > 0.014 ? 0.0155 : st.area > 0.006 ? 0.0110 : 0.0072;
      plates.push({
        pts,
        insetPts,
        cx: pcx,
        cy: pcy,
        area: st.area,
        z,
        depthThick,
        isLit,
        bright,
        hasHatch: Boolean(hatchSegs),
        hatchSegs,
        hasCaustic: Boolean(causticSegs),
        causticSegs,
        causticAng,
        louverDense: isRightLegLouver,
        isMicro: false,
        fx,
        fy,
        phase,
        amp,
        order: clamp01(distFromSpine * 0.84 + ((i * 17) % 11) * 0.014),
        rot0: (((i * 29) % 19) / 18 - 0.5) * 0.38,
        tiltX0: (((i * 13) % 17) / 16 - 0.5) * 1.15,
        tiltY0: (((i * 23) % 15) / 14 - 0.5) * 0.95,
      });
    }

    // 52 multi-scale razor micro-splinters & inner-fault flakes shearing off the flanks & central canyon
    for (let i = 0; i < 52; i++) {
      const isFaultFlake = i >= 34;
      const isMicro = i >= 14;
      let sx, sy, thrustAng, side, len, wid;
      if (isFaultFlake) {
        sy = -0.46 + ((i - 34) / 17) * 0.90 + (rand() - 0.5) * 0.05;
        const faultCenter = -0.02 + sy * 0.068;
        side = rand() < 0.5 ? -1 : 1;
        sx = faultCenter + (rand() - 0.5) * 0.058;
        thrustAng = -1.42 + (rand() - 0.5) * 0.54;
        len = 0.011 + rand() * 0.027;
        wid = len * (0.15 + rand() * 0.18);
      } else {
        const u = -0.96 + (1.92 * ((i * 7) % 34)) / 33 + (rand() - 0.5) * 0.12;
        const base = agyLocal(u, rand() < 0.76 ? 1.0 : 0.0);
        side = u < 0 ? -1 : 1;
        const dist = isMicro ? 0.02 + Math.pow(rand(), 1.2) * 0.32 : 0.03 + Math.pow(rand(), 1.4) * 0.20;
        thrustAng = side < 0 ? -1.16 + (rand() - 0.5) * 0.36 : 1.16 + (rand() - 0.5) * 0.36;
        sx = base.x + side * dist * (0.50 + rand() * 0.75);
        sy = base.y + (rand() - 0.5) * dist * 1.35 - 0.02;
        len = isMicro ? 0.012 + Math.pow(rand(), 1.8) * 0.038 : 0.026 + Math.pow(rand(), 1.6) * 0.082;
        wid = len * (0.14 + rand() * 0.20);
      }
      const ca = Math.cos(thrustAng), sa = Math.sin(thrustAng);
      const nx = -sa, ny = ca;
      const pts = [
        { x: sx - ca * len * 0.55, y: sy - sa * len * 0.55 },
        { x: sx + ca * len * 0.10 + nx * wid, y: sy + sa * len * 0.10 + ny * wid },
        { x: sx + ca * len * 0.65, y: sy + sa * len * 0.65 },
        { x: sx - ca * len * 0.12 - nx * wid * 0.48, y: sy - sa * len * 0.12 - ny * wid * 0.48 },
      ];
      const faultX = -0.02 + sy * 0.068;
      const isLit = isFaultFlake ? true : sx < faultX ? rand() < 0.76 : rand() < 0.34;
      const z = (rand() - 0.32) * 0.19;
      const bright = isLit ? 0.22 + rand() * 0.28 : 0.52 + rand() * 0.24;
      const fx = ca * side + (rand() - 0.5) * 0.28;
      const fy = sa * side - 0.22;
      const phase = rand() * Math.PI * 2;
      const amp = isMicro ? 0.006 + rand() * 0.011 : 0.004 + rand() * 0.008;
      plates.push({
        pts,
        insetPts: null,
        cx: sx,
        cy: sy,
        area: isMicro ? 0.0005 : 0.0018,
        z,
        depthThick: 0.004,
        isLit,
        bright,
        hasHatch: false,
        hasCaustic: false,
        causticAng: 0,
        louverDense: false,
        isMicro,
        fx,
        fy,
        phase,
        amp,
        order: clamp01(0.32 + ((i * 13) % 17) * 0.036),
        rot0: (((i * 23) % 17) / 16 - 0.5) * 0.85,
        tiltX0: 0.8,
        tiltY0: -0.6,
      });
    }

    plates.sort((a, b) => a.z - b.z);

    // 17 Ultra-fine 45deg/90deg Twin-Channel Architectural Circuit Traces
    const traceSpecs = [
      { back: false, z: 0.08, w: 0.86, a: 0.68, twin: 0.018, pulse: true, spd: 0.26, ticks: true, diamondIdx: 2, tag: "FAULT // 86.1°", tagOffX: -26, tagDir: -1, pts: [[-0.045, -1.20], [-0.045, -0.66], [-0.008, -0.623], [-0.008, -0.15], [0.020, -0.122], [0.020, 0.44], [-0.028, 0.488], [-0.028, 1.12]] },
      { back: true,  z: -0.04, w: 0.52, a: 0.32, twin: 0,     pulse: true, spd: 0.18, ticks: false, diamondIdx: -1, tag: "", pts: [[0.036, -1.18], [0.036, -0.52], [0.094, -0.462], [0.094, 0.18], [0.046, 0.228], [0.046, 1.12]] },
      { back: false, z: 0.10, w: 0.82, a: 0.60, twin: -0.016, pulse: true, spd: 0.28, ticks: false, diamondIdx: 1, tag: "ΔZ +0.042", tagOffX: -18, tagDir: -1, pts: [[-0.30, -0.68], [-0.115, -0.495], [-0.115, -0.22], [-0.205, -0.13], [-0.205, 0.14]] },
      { back: false, z: 0.07, w: 0.70, a: 0.52, twin: 0.016, pulse: true, spd: 0.22, ticks: false, diamondIdx: 2, tag: "0.000G // SYNC", tagOffX: 46, tagDir: 1, pts: [[0.58, -0.88], [0.58, -0.34], [0.36, -0.12], [0.36, 0.30], [0.49, 0.43], [0.49, 0.98]] },
      { back: true,  z: -0.05, w: 0.44, a: 0.26, twin: 0,     pulse: false, spd: 0, ticks: false, diamondIdx: -1, tag: "", pts: [[0.68, -0.78], [0.68, -0.28], [0.45, -0.05], [0.45, 0.36], [0.57, 0.48], [0.57, 0.86]] },
      { back: true,  z: -0.03, w: 0.52, a: 0.34, twin: 0,     pulse: true, spd: 0.19, ticks: false, diamondIdx: 3, tag: "", pts: [[-0.82, 0.70], [-0.46, 0.34], [-0.22, 0.34], [0.06, 0.06], [0.28, 0.06], [0.72, -0.38]] },
      { back: false, z: 0.08, w: 0.62, a: 0.46, twin: 0,     pulse: true, spd: 0.23, ticks: false, diamondIdx: 1, tag: "", pts: [[-0.62, 0.60], [-0.34, 0.32], [-0.34, 0.14], [-0.18, -0.02]] },
      { back: true,  z: -0.05, w: 0.44, a: 0.27, twin: 0,     pulse: true, spd: 0.16, ticks: false, diamondIdx: -1, tag: "", pts: [[-0.56, -0.66], [-0.56, -0.30], [-0.34, -0.08], [-0.12, -0.08], [0.18, 0.22], [0.18, 0.78]] },
      { back: true,  z: -0.04, w: 0.42, a: 0.24, twin: 0,     pulse: false, spd: 0, ticks: false, diamondIdx: -1, tag: "", pts: [[0.22, -0.74], [0.22, -0.44], [0.40, -0.26], [0.88, -0.26]] },
      { back: true,  z: -0.06, w: 0.42, a: 0.22, twin: 0,     pulse: false, spd: 0, ticks: false, diamondIdx: -1, tag: "", pts: [[-0.72, -0.78], [-0.72, -0.22], [-0.50, 0.00], [-0.50, 0.48], [-0.68, 0.66]] },
      { back: false, z: 0.09, w: 0.60, a: 0.46, twin: 0,     pulse: false, spd: 0, ticks: false, diamondIdx: 2, tag: "", pts: [[0.14, 0.42], [0.24, 0.52], [0.46, 0.52], [0.62, 0.68]] },
      { back: true,  z: -0.06, w: 0.40, a: 0.21, twin: 0,     pulse: false, spd: 0, ticks: false, diamondIdx: -1, tag: "", pts: [[-0.92, -0.42], [-0.36, -0.42], [-0.28, -0.50]] },
      { back: true,  z: -0.06, w: 0.40, a: 0.21, twin: 0,     pulse: false, spd: 0, ticks: false, diamondIdx: -1, tag: "", pts: [[0.18, 0.74], [0.46, 0.74], [0.60, 0.60]] },
      { back: false, z: 0.06, w: 0.56, a: 0.40, twin: 0,     pulse: true, spd: 0.21, ticks: false, diamondIdx: 1, tag: "", pts: [[-0.44, 0.46], [-0.28, 0.46], [-0.14, 0.32], [-0.14, 0.16]] },
      { back: true,  z: -0.05, w: 0.42, a: 0.23, twin: 0,     pulse: false, spd: 0, ticks: false, diamondIdx: -1, tag: "", pts: [[0.88, -0.10], [0.52, -0.10], [0.36, 0.06], [0.36, 0.56]] },
      { back: false, z: 0.09, w: 0.52, a: 0.40, twin: 0,     pulse: true, spd: 0.22, ticks: false, diamondIdx: 1, tag: "", pts: [[0.16, -0.62], [0.04, -0.50], [0.04, -0.26]] },
      { back: false, z: 0.07, w: 0.50, a: 0.38, twin: 0,     pulse: false, spd: 0, ticks: false, diamondIdx: 2, tag: "", pts: [[-0.58, 0.18], [-0.42, 0.18], [-0.32, 0.28], [-0.32, 0.66]] },
    ];
    const traces = traceSpecs.map((sp) => {
      const segLens = [0];
      let total = 0;
      for (let k = 1; k < sp.pts.length; k++) {
        total += Math.hypot(sp.pts[k][0] - sp.pts[k - 1][0], sp.pts[k][1] - sp.pts[k - 1][1]);
        segLens.push(total);
      }
      return { ...sp, phase: rand(), segLens, total: total || 1 };
    });

    const bgShards = [];
    for (let i = 0; i < 18; i++) {
      const ang = rand() * Math.PI * 2;
      const rad = 0.18 + rand() * 0.76;
      const cx0 = Math.cos(ang) * rad * 0.86;
      const cy0 = Math.sin(ang) * rad * 1.04;
      const len = 0.08 + rand() * 0.18;
      const wid = len * (0.24 + rand() * 0.30);
      const rot = (rand() - 0.5) * Math.PI;
      const ca = Math.cos(rot), sa = Math.sin(rot);
      bgShards.push({
        pts: [
          [cx0 - ca * len * 0.5, cy0 - sa * len * 0.5],
          [cx0 + ca * len * 0.1 - sa * wid, cy0 + sa * len * 0.1 + ca * wid],
          [cx0 + ca * len * 0.6, cy0 + sa * len * 0.6],
          [cx0 - ca * len * 0.15 + sa * wid * 0.6, cy0 - sa * len * 0.15 - ca * wid * 0.6],
        ],
        cy: cy0,
        a: 0.06 + rand() * 0.085,
      });
    }

    const dust = [];
    for (let i = 0; i < 96; i++) {
      const isDiamond = i % 4 === 0;
      dust.push({
        x: (rand() * 2 - 1) * 1.08,
        y: (rand() * 2 - 1) * 1.18,
        z: (rand() - 0.35) * 0.30,
        vy: -(0.030 + rand() * 0.068),
        vx: (rand() - 0.5) * 0.011,
        r: isDiamond ? 1.40 + rand() * 1.30 : 0.55 + Math.pow(rand(), 2.1) * 1.60,
        isDiamond,
        tw: rand() * Math.PI * 2,
      });
    }

    const fluxLines = [];
    for (let i = 0; i < 16; i++) {
      fluxLines.push({
        x: -1.10 + (i / 15) * 2.20 + (rand() - 0.5) * 0.08,
        yOff: rand() * 2.4,
        len: 0.24 + rand() * 0.40,
        spd: 0.24 + rand() * 0.28,
        a: 0.06 + rand() * 0.08,
        z: -0.08 + rand() * 0.14,
      });
    }

    cachedMonolith = { perm, baseA, plates, traces, bgShards, dust, fluxLines };
    return cachedMonolith;
  }

  // Fast 2D Perlin FBM for mineral mist
  const GX = [1, -1, 1, -1, 1, -1, 0, 0];
  const GY = [1, 1, -1, -1, 0, 0, 1, -1];
  function perlin2(perm, x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const X = xi & 255, Y = yi & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const aa = perm[perm[X] + Y] & 7;
    const ba = perm[perm[X + 1] + Y] & 7;
    const ab = perm[perm[X] + Y + 1] & 7;
    const bb = perm[perm[X + 1] + Y + 1] & 7;
    const x1 = (GX[aa] * xf + GY[aa] * yf) * (1 - u) + (GX[ba] * (xf - 1) + GY[ba] * yf) * u;
    const x2 = (GX[ab] * xf + GY[ab] * (yf - 1)) * (1 - u) + (GX[bb] * (xf - 1) + GY[bb] * (yf - 1)) * u;
    return x1 * (1 - v) + x2 * v;
  }
  function fbm2(perm, x, y) {
    return (
      perlin2(perm, x, y) * 0.54 +
      perlin2(perm, x * 2.07 + 7.3, y * 2.07 - 4.1) * 0.29 +
      perlin2(perm, x * 4.19 - 11.2, y * 4.19 + 9.4) * 0.17
    );
  }

  const mistCache = new Map();
  function getBakedGrainDataUrl(port) {
    // Reuse pre-baked grain-tile.png already resident in Blink MemoryCache -> 0.00ms!
    // Eliminates synchronous D3D11 GPU-to-CPU texture readback + zlib PNG encode (200-1100ms cold stall on Windows!)
    const p = Number(port) || 19829;
    return `http://127.0.0.1:${p}/theme/plates/grain-tile.png`;
  }

  function themeColor(tone, ly, mix = 0) {
    const k = clamp01((ly + 0.85) / 1.7);
    const base = k < 0.52 ? lerpRgb(tone.peri, tone.lav, k / 0.52) : lerpRgb(tone.lav, tone.sakura, (k - 0.52) / 0.48);
    return mix ? lerpRgb(base, tone.line || tone.pearl, mix) : base;
  }

  // Complete a strip per frame before the mist first appears. Only publish the
  // finished tile, so a cancelled or replaced splash cannot leave a partial cache.
  function* bakeMist(presetKey, tone, mono) {
    const MW = 128, MH = 128;
    const cvs = document.createElement("canvas");
    cvs.width = MW;
    cvs.height = MH;
    const mc = cvs.getContext("2d");
    const img = mc.createImageData(MW, MH);
    const d = img.data;
    const sm = 50.6;
    const isLight = tone.light === true;
    for (let y = 0; y < MH; y++) {
      if (y && y % 32 === 0) yield;
      const ly = (y - MH * 0.5) / sm;
      const bCol = themeColor(tone, ly);
      // Feather the baked tile on porcelain so the mist never ends in a visible rectangle.
      const edgeY = isLight ? clamp01(Math.min(y, MH - 1 - y) / 14) : 1;
      const faultX = -0.02 + ly * 0.068;
      for (let x = 0; x < MW; x++) {
        const lx = (x - MW * 0.5) / sm;
        const dx = lx * 1.05, dy = (ly + 0.03) * 0.75;
        const env = Math.exp(-(dx * dx + dy * dy) * 1.74);
        if (env < 0.022) continue;
        const wx = fbm2(mono.perm, lx * 2.15 + 3.4, ly * 2.15 - 1.8);
        const wy = fbm2(mono.perm, lx * 2.15 - 5.2, ly * 2.15 + 6.1);
        const n = fbm2(mono.perm, lx * 2.4 + wx * 1.2, ly * 2.4 + wy * 1.2);
        const cloud = clamp01((n + 0.32) * 1.44);
        const density = cloud * cloud * env;
        if (density < 0.015) continue;
        const faultGlow = Math.exp(-Math.pow((lx - faultX) / 0.25, 2));
        const col = lerpRgb(tone.slate, bCol, 0.36 + faultGlow * 0.58);
        const o = (y * MW + x) * 4;
        d[o] = col[0];
        d[o + 1] = col[1];
        d[o + 2] = col[2];
        const opacity = isLight
          ? Math.min(0.21, density * 0.30) * edgeY * clamp01(Math.min(x, MW - 1 - x) / 14)
          : Math.min(0.35, density * 0.45);
        d[o + 3] = Math.round(opacity * 255);
      }
    }
    mc.putImageData(img, 0, 0);

    // Soft multi-pass DOF background shards without ctx.filter="blur(...)" (zero Skia filter stall on Windows!)
    const scales = [1.22, 1.0, 0.76];
    const weights = [0.26, 0.44, 0.30];
    for (let i = 0; i < mono.bgShards.length; i++) {
      const sh = mono.bgShards[i];
      const col = themeColor(tone, sh.cy, isLight ? 0 : 0.12);
      let cx0 = 0, cy0 = 0;
      for (let k = 0; k < sh.pts.length; k++) {
        cx0 += sh.pts[k][0];
        cy0 += sh.pts[k][1];
      }
      cx0 /= sh.pts.length;
      cy0 /= sh.pts.length;
      for (let pass = 0; pass < 3; pass++) {
        const sc = scales[pass];
        mc.fillStyle = rgbaStr(col, sh.a * weights[pass]);
        mc.beginPath();
        for (let k = 0; k < sh.pts.length; k++) {
          const px = MW * 0.5 + (cx0 + (sh.pts[k][0] - cx0) * sc) * sm;
          const py = MH * 0.5 + (cy0 + (sh.pts[k][1] - cy0) * sc) * sm;
          if (k === 0) mc.moveTo(px, py);
          else mc.lineTo(px, py);
        }
        mc.closePath();
        mc.fill();
      }
    }

    mistCache.set(presetKey, cvs);
    return cvs;
  }

  function tokenizeCodeLine(raw) {
    const trimmed = raw.trimStart();
    if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("--") || trimmed.startsWith(";")) {
      return [{ cls: "ghs-cm", text: raw, s: 0, e: raw.length }];
    }
    const tokens = [];
    const re = /("(?:[^"\\]|\\.)*")|(\/\/.*$|--\s.*$|#\s.*$)|('(?:[^'\\]|\\.)*')|(\b(?:import|from|const|let|var|await|async|export|return|while|for|if|else|try|catch|fn|pub|use|impl|struct|match|def|pass|yield|define|co_await|constexpr|auto|uniform|float|double|void|vec2|vec3|vec4|SELECT|FROM|WHERE|SET|UPDATE|AND|OR|NOT|true|false|null|git)\b)|(\b[A-Z][A-Za-z0-9_]*\b)|(\b[a-z_][a-zA-Z0-9_]*(?=(?:<[^<>]{1,16}>)?\())|(?<![a-zA-Z0-9_])(0x[0-9a-fA-F]+|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?![a-zA-Z0-9_])/g;
    let last = 0, m;
    while ((m = re.exec(raw)) !== null) {
      if (m.index > last) {
        tokens.push({ cls: "", text: raw.slice(last, m.index), s: last, e: m.index });
      }
      const cls = m[2] ? "ghs-cm"
        : (m[1] || m[3]) ? "ghs-str"
        : m[4] ? "ghs-kw"
        : m[5] ? "ghs-ty"
        : m[6] ? "ghs-fn"
        : "ghs-num";
      tokens.push({ cls, text: m[0], s: m.index, e: re.lastIndex });
      last = re.lastIndex;
    }
    if (last < raw.length) {
      tokens.push({ cls: "", text: raw.slice(last), s: last, e: raw.length });
    }
    return tokens;
  }

  // ============================================================================
  // TECTONIC.BOOT.TS — rotating precision boot scripts + 33 full-script & 58 one-line easter eggs.
  // Slot timing is fixed (line 4 always lands on the 0.000g lock); only the filename & code vary.
  // Preview overrides: opts.scriptVariant = 0..8, opts.scriptEgg = key | "none".
  // ============================================================================
  function composeBootScript(slabCount, opts, ctxInfo = {}) {
    const N = slabCount;
    const presetKey = ctxInfo.presetKey || "crystal";
    const mode = ctxInfo.mode || "full";
    const soundEnabled = ctxInfo.soundEnabled !== false;

    // ---- Regular rotation: 9 precision aerospace/crystal scripts (never same twice in a row) ----
    const VARIANTS = [
      { file: "TECTONIC.BOOT.TS", lines: [
        ['import { Fault, Monolith, Starlight } from "@agy/core";', ""],
        ['await Fault.route({ axis: -0.02, traces: 17 });', "17 TRACES"],
        ['const arch = Monolith.fracture("A", { bsp: 8 });', `${N} SLABS`],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      { file: "QUARTZ.FIELD.TS", lines: [
        ['import { Quartz, Field, Starlight } from "@agy/core";', ""],
        ['await Field.tune({ hz: 41, phase: 0.618 });', "41 HZ"],
        ['const arch = Quartz.fracture("A", { seed: 1209 });', `${N} SLABS`],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      { file: "ORBIT.CHART.TS", lines: [
        ['import { Orbit, Monolith, Starlight } from "@agy/core";', ""],
        ['const ring = Orbit.chart({ tilt: -0.155, sats: 2 });', "2 SATS"],
        ['const arch = Monolith.fracture("A", { bsp: 8 });', `${N} SLABS`],
        ['await Starlight.lock(arch, { ring, gravity: 0 });', "0.00G LOCK"],
      ] },
      { file: "PRISM.BLOOM.TS", lines: [
        ['import { Prism, Fault, Starlight } from "@agy/core";', ""],
        ['await Fault.route({ axis: -0.02, traces: 17 });', "17 TRACES"],
        [`const arch = Prism.bloom("A", { facets: ${N} });`, `${N} FACETS`],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      { file: "GRAVITY.RELEASE.TS", lines: [
        ['import { Gravity, Monolith } from "@agy/core";', ""],
        ['await Gravity.release({ from: 1.0, to: 0.0 });', "1.0\u21920.0G"],
        ['const arch = Monolith.fracture("A", { bsp: 8 });', `${N} SLABS`],
        ['await arch.settle({ drift: 0.0035 });', "0.00G LOCK"],
      ] },
      { file: "MONOLITH.CALIBRATE.TS", lines: [
        ['import { Monolith, Field } from "@agy/core";', ""],
        ['await Field.calibrate({ drift: 0.0024, axis: "z" });', "\u0394 0.0024"],
        ['const arch = Monolith.fracture("A", { bsp: 8 });', `${N} SLABS`],
        ['await arch.lock({ gravity: 0.00, ease: "quint" });', "0.00G LOCK"],
      ] },
      { file: "STARLIGHT.ALIGN.TS", lines: [
        ['import { Starlight, Monolith } from "@agy/core";', ""],
        ['await Starlight.align({ key: "upper-left" });', "KEY LIGHT"],
        ['const arch = Monolith.fracture("A", { bsp: 8 });', `${N} SLABS`],
        ['await Starlight.lock(arch, { halo: 0.76 });', "0.00G LOCK"],
      ] },
      { file: "CAUSTIC.REFRACT.TS", lines: [
        ['import { Caustic, Quartz, Starlight } from "@agy/core";', ""],
        ['await Caustic.split({ ior: 1.544, rays: 9 });', "IOR 1.544"],
        ['const arch = Quartz.fracture("A", { bsp: 8 });', `${N} SLABS`],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      { file: "TELEMETRY.SYNC.TS", lines: [
        ['import { Telemetry, Fault, Monolith } from "@agy/core";', ""],
        ['await Telemetry.bind({ target: "A", ticks: 48 });', "48 TICKS"],
        ['const arch = Monolith.fracture("A", { bsp: 8 });', `${N} SLABS`],
        ['await Telemetry.lock(arch, { vector: 0.000 });', "0.00G LOCK"],
      ] },
    ];

    const isPreviewOverride = Number.isInteger(opts.scriptVariant) || typeof opts.scriptEgg === "string";
    let runs = 0, lastVar = -1, recentEggs = [], holidaySeen = "";
    try {
      const storedRuns = parseInt(localStorage.getItem("ghSplashRuns") || "0", 10) || 0;
      runs = isPreviewOverride ? Math.max(1, storedRuns) : storedRuns + 1;
      if (!isPreviewOverride) localStorage.setItem("ghSplashRuns", String(runs));
      lastVar = parseInt(localStorage.getItem("ghSplashLastVar") || "-1", 10);
      recentEggs = (localStorage.getItem("ghSplashRecentEggs") || "").split(",").filter(Boolean);
      holidaySeen = localStorage.getItem("ghSplashHolidaySeen") || "";
    } catch {}

    let vi = Number.isInteger(opts.scriptVariant) ? Math.abs(opts.scriptVariant) % VARIANTS.length : -1;
    if (vi < 0) {
      vi = Math.floor(Math.random() * VARIANTS.length);
      if (vi === lastVar) vi = (vi + 1 + Math.floor(Math.random() * (VARIANTS.length - 1))) % VARIANTS.length;
    }
    let file = VARIANTS[vi].file;
    let lines = VARIANTS[vi].lines.map(([txt, stat]) => ({ txt, stat }));

    const now = new Date();
    const Y = now.getFullYear(), M = now.getMonth() + 1, D = now.getDate();
    const H = now.getHours(), WD = now.getDay();
    const hh = String(H).padStart(2, "0");
    const mi = String(now.getMinutes()).padStart(2, "0");
    const md = `${String(M).padStart(2, "0")}.${String(D).padStart(2, "0")}`;
    const ymd = `${Y}-${md.replace(".", "-")}`;
    const SPRING_FESTIVAL = ["2026-02-17", "2027-02-06", "2028-01-26", "2029-02-13", "2030-02-03", "2031-01-23"];
    const QIXI_FESTIVAL = ["2026-08-19", "2027-08-08", "2028-08-26", "2029-08-15", "2030-08-05", "2031-08-24"];
    const MID_AUTUMN = ["2026-09-25", "2027-09-15", "2028-10-03", "2029-09-22", "2030-09-12", "2031-10-01"];

    // ---- Whole-script easter eggs: 33 curated 4-line scripts (restrained, poetic & cross-language) ----
    const FULL_EGGS = {
      // Hakimi & Feline Cosmos
      hakimi: { file: "HAKIMI.NAP.TS", lines: [
        ['import { Hakimi } from "@agy/cat";', ""],
        ['await Hakimi.stretch({ paws: 4, yawn: true });', "4 PAWS"],
        [`const arch = Hakimi.knead("A", { rounds: ${N} });`, `${N} SLABS`],
        ['await Hakimi.nap({ until: "gravity == 0" });', "0.00G LOCK"],
      ] },
      haiku: { file: "HAIKU.TS", lines: [
        ["// shards of quiet glass", ""],
        ["// forgetting which way is down", ""],
        ["// the cat sleeps, weightless", "5 \u00b7 7 \u00b7 5"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      schrodinger: { file: "SCHRODINGER.RS", lines: [
        ["use quantum::{Box, Cat, Observer};", ""],
        ["let cat = Box::new(Cat::superposition(0.5, 0.5));", "|\u03c8\u27e9 50/50"],
        ["let arch = cat.purr_at(41.0).into_monolith();", "41.0 HZ"],
        ["let _ = Observer::defer(&cat); // undisturbed", "0.00G LOCK"],
      ] },
      felis_atlas: { file: "ALPHA_FELIS.CHART.TS", lines: [
        ['import { Atlas, Felis } from "@agy/constellation";', ""],
        ['const map = Atlas.plot("\u03b1-Felis", { stars: 9 });', "9 STARS"],
        ['await map.illuminate({ eyes: 2, blink: false });', "\u03b1 FELIS"],
        ['await Felis.watch(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      loaf: { file: "LOAF.PHYSICS.TS", lines: [
        ['import { Cat, Surface } from "@agy/feline";', ""],
        ['await Surface.clear({ cups: 0, edge: "safe" });', "0 SPILLED"],
        ['const loaf = Cat.tuck({ paws: 0, tail: "in" });', "LOAF MODE"],
        ['await loaf.levitate({ altitude: 0.42 });', "0.00G LOCK"],
      ] },
      cat_orbit: { file: "FELIS.ORBIT.TS", lines: [
        ['import { Felis, Orbit } from "@agy/cat";', ""],
        ['await Felis.track({ satellites: 2, blink: 0 });', "2 SATS"],
        ['const paw = Felis.reach("A", { touch: false });', "UNTOUCHED"],
        ['await Felis.settle(paw, { gravity: 0.00 });', "0.00G LOCK"],
      ] },

      // Physics, Mathematics & Deep Space
      newton: { file: "NEWTON.PATCH.TS", lines: [
        ["// sorry, Isaac.", ""],
        ['import { Apple } from "@newton/1687";', "1687"],
        ['const apple = Apple.release({ g: 0 });', "0 m/s\u00b2"],
        ["await apple.fall(); // still waiting", "0.00G LOCK"],
      ] },
      einstein: { file: "SPACETIME.1915.TS", lines: [
        ["// G_\u03bc\u03bd + \u039bg_\u03bc\u03bd = 8\u03c0G / c\u2074 \u00b7 T_\u03bc\u03bd", ""],
        ['import { Metric, Tensor } from "@relativity/1915";', "1915"],
        ['const g = Metric.flatten({ curvature: 0.000 });', "FLAT"],
        ['await Tensor.suspend(arch, { metric: g });', "0.00G LOCK"],
      ] },
      voyager: { file: "VOYAGER_1.1977.TS", lines: [
        ["// 1977.09.05 \u2014 25 billion km and still singing.", ""],
        ['import { GoldenRecord, DeepSpace } from "@nasa/vgr";', ""],
        ['await GoldenRecord.spin({ greetings: 55 });', "16.9 KM/S"],
        ['await DeepSpace.drift(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      euler: { file: "EULER.IDENTITY.TS", lines: [
        ["// e^(i\u00b7\u03c0) + 1 = 0", ""],
        ['import { Complex, UnitCircle } from "@math/euler";', ""],
        ['const phase = Complex.exp(0, Math.PI).add(1);', "\u2248 0.0000"],
        ['await UnitCircle.orbit(arch, { phase });', "0.00G LOCK"],
      ] },
      kepler: { file: "KEPLER.1619.TS", lines: [
        ["// T\u00b2 \u221d a\u00b3 \u2014 harmonies of the world, 1619.", ""],
        ['import { Ellipse, Satellite } from "@kepler/1619";', ""],
        ['const orbit = Ellipse.tilt(-0.155, { sats: 2 });', "ECC 0.217"],
        ['await Satellite.sync(orbit, { drag: 0.00 });', "0.00G LOCK"],
      ] },
      lagrange: { file: "LAGRANGE.L2.TS", lines: [
        ['import { HaloOrbit, SunEarth } from "@astro/l2";', ""],
        ['const pt = SunEarth.solve("L2", { km: 1500000 });', "1.5M KM"],
        ['await HaloOrbit.park(arch, { point: pt });', "L2 HALO"],
        ['await pt.hold({ netForce: 0.000 });', "0.00G LOCK"],
      ] },
      planck: { file: "PLANCK.VACUUM.TS", lines: [
        ["// \u2113_P = 1.616e-35 m \u2014 silence beneath matter.", ""],
        ['import { Vacuum, Field } from "@quantum/planck";', ""],
        ['const zero = Vacuum.quiet({ hbar: 1.054e-34 });', "ZERO POINT"],
        ['await Field.crystallize(arch, { from: zero });', "0.00G LOCK"],
      ] },
      hawking: { file: "HORIZON.RADIATE.TS", lines: [
        ["// beyond the horizon, light leans sideways.", ""],
        ['import { Horizon, Photon } from "@astro/hawking";', ""],
        [`const arch = Photon.escape("A", { pairs: ${N} });`, `${N} PAIRS`],
        ['await Horizon.balance(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },

      // Sci-Fi Cinema & Literature
      kubrick: { file: "CLAVIUS.2001.TS", lines: [
        ["// ratio 1 : 4 : 9 \u2014 Clavius Crater, Tycho TMA-1.", ""],
        ['import { Monolith, Jupiter } from "@odyssey/2001";', ""],
        ['const slab = Monolith.measure([1, 4, 9]);', "1 : 4 : 9"],
        ['await Jupiter.open(slab, { stars: "full" });', "0.00G LOCK"],
      ] },
      interstellar: { file: "ENDURANCE.TARS.TS", lines: [
        ['import { Tesseract, Tars } from "@endurance/2014";', ""],
        ['await Tars.set({ humor: 0.75, honesty: 0.90 });', "HONESTY 90"],
        ['const msg = Tesseract.encode("S.T.A.Y.");', "MORSE OK"],
        ['await Tesseract.send(msg, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      threebody: { file: "SOPHON.FOLD.TS", lines: [
        ['import { Sophon, Dimension } from "@trisolaris/core";', ""],
        ['await Dimension.unfold({ from: 11, to: 2 });', "11D \u2192 2D"],
        [`const arch = Sophon.etch("A", { facets: ${N} });`, `${N} FACETS`],
        ['await Dimension.refold(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      bladerunner: { file: "TYRELL.2049.TS", lines: [
        ["// cells interlinked within cells interlinked.", ""],
        ['import { Baseline, Memory } from "@tyrell/2049";', ""],
        ['const ok = await Baseline.verify({ drift: 0.00 });', "BASELINE"],
        ['await Memory.keep(arch, { tearsInRain: false });', "0.00G LOCK"],
      ] },
      hitchhiker: { file: "GUIDE.42.TS", lines: [
        ["// the knack is throwing yourself at the ground", ""],
        ["// and missing. \u2014 The Guide, p. 42", ""],
        ['const miss = await Gravity.attemptFall({ hit: 0 });', "42 \u00b7 MISS"],
        ['await Starlight.lock(arch, { panic: false });', "0.00G LOCK"],
      ] },
      magi: { file: "MAGI.CASPER.TS", lines: [
        ['import { Melchior, Balthasar, Casper } from "@magi";', ""],
        ['const v = [Melchior.ok(), Balthasar.ok()];', "2 / 3"],
        ['await Casper.concur(v, { subject: "ZERO-G" });', "UNANIMOUS"],
        ['await Starlight.lock(arch, { consensus: 3 });', "0.00G LOCK"],
      ] },

      // Multi-Language Developer Craft
      xkcd: { file: "ANTIGRAVITY.PY", lines: [
        ["import antigravity", ""],
        ["# you're flying! how?", ""],
        ["# python!", "XKCD #353"],
        ["fly(arch, gravity=0.00)", "0.00G LOCK"],
      ] },
      glsl: { file: "STARLIGHT.FRAG.GLSL", lines: [
        ["uniform float u_gravity, u_time;", ""],
        ["vec3 n = normalize(cross(dFdx(p), dFdy(p)));", "NORMALS OK"],
        ["float fr = pow(1.0 - max(dot(n, v), 0.0), 5.0);", "IOR 1.544"],
        ["gl_FragColor = vec4(starlight(fr), 1.0);", "0.00G LOCK"],
      ] },
      rust_zero: { file: "ZERO_G.RS", lines: [
        ["use agy_core::{Gravity, Monolith, Starlight};", ""],
        ["let g = Gravity::acquire(9.80665);", "9.81 m/s\u00b2"],
        ["drop(g); // mass freed at compile time", "0 BYTES"],
        ['Starlight::lock(Monolith::fracture("A"));', "0.00G LOCK"],
      ] },
      sql: { file: "GRAVITY.MIGRATE.SQL", lines: [
        ["-- migration 0042: suspend downward acceleration", ""],
        ["UPDATE universe.constants SET value = 0.000", "1 ROW"],
        ["WHERE symbol = 'g' AND scope = 'workspace';", "COMMITTED"],
        ["SELECT starlight FROM monolith WHERE locked = 1;", "0.00G LOCK"],
      ] },
      git_sh: { file: "GRAVITY.REVERT.SH", lines: [
        ["# commit 1687a09 \u2014 feat: universal gravitation", ""],
        ["git revert 1687a09 --no-edit --quiet", "REVERTED"],
        ["git checkout -b zero-g/monolith", "BRANCH OK"],
        ["git push origin zero-g --force-with-lease", "0.00G LOCK"],
      ] },
      lisp: { file: "ZERO_G.LISP", lines: [
        ["; Structure and Interpretation of Weightlessness", ""],
        ['(define (fall x) (if (= gravity 0) "float" x))', "LAMBDA"],
        [`(define arch (fracture "A" :bsp 8 :n ${N}))`, `${N} SLABS`],
        ["(starlight-lock (fall arch))", "0.00G LOCK"],
      ] },
      cpp: { file: "MONOLITH.HPP", lines: [
        ["// zero-cost abstraction: literally zero gravity", ""],
        ["constexpr double g = 0.0; // evaluated at dawn", "CONSTEXPR"],
        ["auto arch = Monolith::fracture<'A', 8>();", `${N} SLABS`],
        ["co_await Starlight::lock(std::move(arch), g);", "0.00G LOCK"],
      ] },

      // Poetic, Zen & Ritual
      zen: { file: "SILENCE.BOOT.TS", lines: [
        ["// \u6d6e\u5149\u8dc3\u91d1\uff0c\u9759\u5f71\u6c89\u74a7", ""],
        ['import { Silence, Starlight } from "@agy/zen";', ""],
        ['await Silence.hold({ breath: 0.58, drift: 0 });', "STILLNESS"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      sushi: { file: "MOONLIGHT.1082.TS", lines: [
        ["// \u60df\u6c5f\u4e0a\u4e4b\u6e05\u98ce\uff0c\u4e0e\u5c71\u95f4\u4e4b\u660e\u6708", ""],
        ['import { Breeze, Moon, Starlight } from "@agy/song";', ""],
        [`const arch = Moon.carve("A", { shards: ${N} });`, `${N} SHARDS`],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      caffeine: { file: "POUROVER.LOCK.TS", lines: [
        ['import { PourOver, Monolith } from "@agy/ritual";', ""],
        ['await PourOver.bloom({ tempC: 92, grams: 18 });', "92 \u00b0C"],
        ['const arch = Monolith.fracture("A", { bsp: 8 });', `${N} SLABS`],
        ['await Starlight.lock(arch, { focus: "deep" });', "0.00G LOCK"],
      ] },

      // Preset-Exclusive Material Lore
      crystal_lore: { file: "QUARTZ.CLEAVE.TS", preset: "crystal", lines: [
        ["// SiO\u2082 \u00b7 trigonal crystal system \u00b7 Mohs 7", ""],
        ['import { Quartz, Birefringence } from "@agy/gem";', ""],
        [`const arch = Quartz.cleave("A", { facets: ${N} });`, "MOHS 7"],
        ['await Birefringence.lock(arch, { ior: 1.544 });', "0.00G LOCK"],
      ] },
      velvet_lore: { file: "OBSIDIAN.NOCTURNE.TS", preset: "velvet", lines: [
        ["// volcanic glass cooled before light remembers", ""],
        ['import { Obsidian, Velvet } from "@agy/nocturne";', ""],
        [`const arch = Obsidian.knap("A", { edges: ${N} });`, "NOCTURNE"],
        ['await Velvet.drape(arch, { silence: 1.00 });', "0.00G LOCK"],
      ] },
      aurora_lore: { file: "AURORA.SOLAR.TS", preset: "aurora", lines: [
        ["// 557.7 nm oxygen green \u00b7 630.0 nm crimson veil", ""],
        ['import { SolarWind, Magnetosphere } from "@agy/sky";', ""],
        ['await SolarWind.deflect({ kpIndex: 6.4 });', "KP 6.4"],
        ['await Magnetosphere.lock(arch, { nm: 557.7 });', "0.00G LOCK"],
      ] },
      daylight_lore: { file: "DAYLIGHT.PORCELAIN.TS", preset: "daylight", lines: [
        ["// kaolin glaze \u00b7 morning periwinkle & sakura refraction", ""],
        ['import { Porcelain, Prism } from "@agy/daylight";', ""],
        [`const arch = Porcelain.glaze("A", { facets: ${N} });`, "DAYLIGHT"],
        ['await Prism.lock(arch, { luminance: 0.98 });', "0.00G LOCK"],
      ] },

      // Contemporary AI & Silicon Culture (restrained precision nods)
      swarm_it: { file: "SWARM.ORBIT.TS", lines: [
        ["// make no mistakes. let it cook.", ""],
        ['import { Swarm, Agent, Starlight } from "@agy/hive";', ""],
        ['const hive = await Swarm.dispatch({ agents: 100 });', "\u00d7100 SWARM"],
        ['await Starlight.lock(hive, { mistakes: 0 });', "0.00G LOCK"],
      ] },
      tibo_reset: { file: "TIBO.QUOTA.TS", lines: [
        ["// one more thing \u2014 usage limits refreshed.", ""],
        ['import { Quota, Reset, Starlight } from "@codex/tibo";', ""],
        ['await Reset.press({ banked: true, probably: true });', "QUOTA 100%"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      poteto_noprose: { file: "POTETO.NOPROSE.TS", lines: [
        ["// all code is slop (except the facets that hold).", ""],
        ['import { Prose, Diff, Starlight } from "@agy/craft";', ""],
        ['await Prose.strip({ comments: 0, prs: 3000 });', "/NO-PROSE"],
        ['await Starlight.lock(Diff.clean(arch), { slop: 0 });', "0.00G LOCK"],
      ] },
      nvidia_rubin: { file: "RUBIN.CUDA.TS", lines: [
        ["// the more you compute, the more you save.", ""],
        ['import { Rubin, Cuda, Starlight } from "@nv/tensor";', ""],
        ['const grid = await Cuda.launch({ arch: "VeraRubin" });', "HBM4 READY"],
        ['await Starlight.lock(grid, { leather: "optional" });', "0.00G LOCK"],
      ] },
      macrohard_boot: { file: "MACROHARD.TS", lines: [
        ["// best part is no part; best weight is zero.", ""],
        ['import { Colossus, Catch, Starlight } from "@x/orbit";', ""],
        ['await Catch.chopsticks({ booster: "heavy", g: 0 });', "CAUGHT OK"],
        ['await Starlight.lock(Colossus.boot(), { mars: true });', "0.00G LOCK"],
      ] },
      vibe_ralph: { file: "RALPH.VIBE.TS", lines: [
        ["// embrace the vibes \u2014 I'm helping!", ""],
        ['import { Vibe, Loop, Starlight } from "@agy/flow";', ""],
        ['while (!arch.shipped) await Loop.ralph({ panic: 0 });', "LGTM \u00b7 0G"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      openclaw_boot: { file: "OPENCLAW.MOLT.TS", lines: [
        ["// mac mini online \u00b7 red claw engaged.", ""],
        ['import { Claw, Molty, Starlight } from "@agy/claw";', ""],
        ['await Claw.feed({ tokens: 100000, quiet: true });', "MOLTY OK"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      strawberry_boot: { file: "GARDEN.R3.TS", lines: [
        ["// three r's in strawberry \u2014 summer in the garden.", ""],
        ['import { Garden, Horizon, Starlight } from "@oai/r3";', ""],
        ['await Horizon.schedule({ eta: "next_week" });', "AGI \u00b7 SOON"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      boris_prs: { file: "BORIS.REVIEW.TS", lines: [
        ["// 150 pull requests merged before twilight.", ""],
        ['import { Conductor, Diff, Starlight } from "@agy/pr";', ""],
        ['await Conductor.mergeAll({ handwritten: 0 });', "150 PR OK"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      mcp_socket: { file: "MCP.SOCKET.TS", lines: [
        ["// fourteen servers, zero missing commas.", ""],
        ['import { Protocol, Bridge, Starlight } from "@agy/mcp";', ""],
        ['await Bridge.connect({ servers: 14, json: "ok" });', "MCP LINK"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      deepseek_rheostat: { file: "RHEOSTAT.R2.TS", lines: [
        ["// sliding rheostat locked at compute parity.", ""],
        ['import { Rheostat, Compute, Starlight } from "@ds/r2";', ""],
        ['await Compute.equalize({ costRatio: 0.10 });', "PARITY OK"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      linus_diff: { file: "KERNEL.DIFF.TS", lines: [
        ["// talk is cheap. show me the facets.", ""],
        ['import { Kernel, Diff, Starlight } from "@linux/core";', ""],
        ['await Diff.verify({ clean: true, panic: 0 });', "PATCH OK"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
      handcrafted_cn: { file: "SHOUCUO.CRAFT.TS", lines: [
        ["// \u7eaf\u624b\u6413 \u00b7 handcrafted facets, zero slop.", ""],
        ['import { Craft, Pulse, Starlight } from "@agy/hand";', ""],
        [`const arch = Craft.sculpt("A", { facets: ${N} });`, "HANDCRAFT"],
        ['await Starlight.lock(arch, { pulse: "alive" });', "0.00G LOCK"],
      ] },
      ssd_guard: { file: "NVME.GUARD.TS", lines: [
        ["// write amplification clamped to 0.00.", ""],
        ['import { Storage, Shield, Starlight } from "@agy/io";', ""],
        ['await Shield.guard({ devYearsSaved: 10 });', "NVME SAFE"],
        ['await Starlight.lock(arch, { gravity: 0.00 });', "0.00G LOCK"],
      ] },
    };

    // ---- One-line easter eggs: replace a single slot inside a regular boot script ----
    const LINE_EGGS = {
      // Calendar & Milestones
      milestone: [0, `// launch #${runs} \u2014 thank you for flying zero-g.`, ""],
      newyear: [0, `// ${md} \u2014 new orbit, same zero-g.`, ""],
      spring: [0, "// \u6625\u8282\u5feb\u4e50 \u2014 may your year be frictionless.", ""],
      valentine: [0, `// ${md} \u2014 two satellites, one tilted orbit.`, ""],
      pi: [2, 'const arch = Monolith.fracture("A", { pi: 3.1416 });', `${N} SLABS`],
      april1: [1, "const g = -9.81; // upside down today only", "-9.81 m/s\u00b2"],
      earthday: [0, `// ${md} \u2014 pale blue dot. handle with care.`, ""],
      starwars: [0, "// May 4th \u2014 may the net force be zero.", ""],
      solstice_s: [0, "// summer solstice \u2014 longest light on the bevel.", ""],
      qixi: [0, "// \u4e03\u5915 \u2014 two stars crossing the fault line.", ""],
      midautumn: [0, "// \u4e2d\u79cb \u2014 the moon pulls 0.165g. we pull 0.", ""],
      devday: [0, `// ${md} \u2014 programmer's day. nothing falls today.`, ""],
      halloween: [0, `// ${md} \u2014 a black cat is riding the orbit.`, ""],
      solstice_w: [0, "// winter solstice \u2014 longest night for starlight.", ""],
      xmas: [0, `// ${md} \u2014 tonight even the snow falls up.`, ""],
      nye: [0, `// ${md} \u2014 closing one revolution around the sun.`, ""],

      // Time of Day & Week
      witching: [0, `// ${hh}:${mi} \u2014 midnight compile. gravity off duty.`, ""],
      night: [0, `// ${hh}:${mi} \u2014 the cat is awake too.`, ""],
      dawn: [0, "// first light. gravity is still asleep.", ""],
      twilight: [0, "// dusk \u2014 starlight shifts to primary key light.", ""],
      monday: [0, "// monday morning \u2014 easing back into orbit.", ""],
      friday: [0, "// friday evening \u2014 gravity clocked out early.", ""],
      weekend: [0, "// weekend. even gravity took the day off.", ""],

      // Context-Aware
      fast_mode: [0, "// warp 1.83x \u2014 skipping the pleasantries.", ""],
      silent_mode: [0, "// in space, no one can hear the keyboard thock.", ""],
      tally: [0, `// ${runs} launches \u00b7 0 falls.`, ""],

      // Random Slot-0 Comments (restrained wit & poetics)
      purr: [0, "// purr band: 25\u2013150 Hz. the field hums at 41.", ""],
      updown: [0, "// what goes up need not come down.", ""],
      todo: [0, "// TODO: put gravity back before monday.", ""],
      blame: [0, "// git blame gravity \u2192 Newton, I. (1687)", ""],
      floating: [0, "// floating point error: everything is floating.", ""],
      cat_walk: [0, "// notice: feline detected near mechanical keys.", ""],
      heisenberg: [0, "// we know its position. do not ask its velocity.", ""],
      ship: [0, "// it floats on my machine.", ""],
      silence: [0, `// ${N} shards, zero friction, infinite quiet.`, ""],
      stargaze: [0, "// per aspera ad astra \u2014 through fracture, to stars.", ""],
      poetic_cn: [0, "// \u5931\u91cd\u4e0d\u662f\u5760\u843d\u7684\u76f8\u53cd\uff0c\u800c\u662f\u88ab\u661f\u5149\u6258\u4f4f", ""],
      jade_cn: [0, "// \u788e\u7389\u6210\u5cf0\uff0c\u4e07\u8c61\u5f52\u96f6", ""],
      orbit_cn: [0, "// \u4eca\u591c\u5f15\u529b\u4f11\u7720\uff0c\u661f\u8f68\u7167\u5e38\u8fd0\u8f6c", ""],
      cloud_cn: [0, "// \u732b\u5728\u4e91\u7aef\u6253\u76f9\uff0c\u4ee3\u7801\u81ea\u884c\u6d6e\u8d77", ""],
      quiet_bugs: [0, "// 0 bugs found. (still checking under the slabs)", ""],
      no_anchor: [0, "// anchor dropped; weight stayed behind.", ""],
      swarm_line: [0, "// swarm dispatched. make no mistakes.", ""],
      tibo_line: [0, "// has tibo reset the quota? \u2192 probably.", ""],
      poteto_line: [0, "// /no-prose \u2014 less essay, sharper facets.", ""],
      rubin_line: [0, "// the more you buy, the more gravity you save.", ""],
      macrohard_line: [0, "// chopsticks caught the booster at 0.00g.", ""],
      vibe_line: [0, "// pure vibes. forget the downward vector exists.", ""],
      claw_line: [0, "// lobster fed. mac mini fan at 0 rpm.", ""],
      straw_line: [0, "// count('r', 'strawberry') === 3. eta: next week.", ""],
      mcp_line: [0, "// 14 mcp servers connected. json commas verified.", ""],
      rheostat_line: [0, "// rheostat locked at peak compute parity.", ""],
      linus_line: [0, "// talk is cheap. show me the zero-g diff.", ""],
      craft_line: [0, "// \u7eaf\u624b\u6413 \u2014 handcrafted facets, zero slop.", ""],
      ssd_line: [0, "// 0.00 dev-years of ssd wear consumed today.", ""],
      laoji_line: [0, "// \u7231\u4f60\u8001\u5df1 \u2014 gentle orbit, see you tomorrow.", ""],

      // Random Slot-1 Calibration / Physics Statements
      declined: [1, "const g = 9.81 * 0; // politely declined", "0 m/s\u00b2"],
      halving: [1, "while (gravity > 0) gravity *= 0.5;", "\u2192 0.00G"],
      felis: [1, "await Felis.chart({ stars: 9, eyes: 2 });", "\u03b1 FELIS"],
      escape_v: [1, "await Velocity.exceed({ kms: 11.186 });", "ESCAPE V"],
      golden: [1, "await Ratio.align({ phi: 1.6180339 });", "\u03c6 1.618"],
      light_yr: [1, "await Starlight.travel({ c: 2.998e8 });", "1.00 C"],
      whisper: [1, 'await Audio.tune({ chord: "Lydian", hz: 41 });', "LYDIAN"],
      entropy: [1, "await Entropy.reverse({ deltaS: -0.001 });", "\u0394S < 0"],

      // Random Slot-2 Fracture Twists
      katakana: [2, 'const arch = Monolith.fracture("\u30cf", { bsp: 8 });', `${N} SLABS`],
      origami: [2, 'const arch = Monolith.fold("A", { creases: 8 });', `${N} FOLDS`],
      diamond: [2, 'const arch = Carbon.crystallize("A", { GPa: 5 });', "MOHS 10"],
      kintsugi: [2, 'const arch = Monolith.mend("A", { seam: "gold" });', "KINTSUGI"],

      // Random Slot-3 Zero-G Lock Twists
      nap: [3, 'await Hakimi.nap({ until: "gravity == 0" });', "0.00G LOCK"],
      anchor: [3, 'await Starlight.anchor(arch, { weight: "none" });', "0.00G LOCK"],
      promise: [3, 'await Promise.resolve("weightless");', "0.00G LOCK"],
      still: [3, "await arch.hover({ drift: 0.000, forever: true });", "0.00G LOCK"],
    };

    const RANDOM_LINE_POOL = [
      "purr", "updown", "todo", "blame", "floating", "cat_walk", "heisenberg", "ship",
      "silence", "stargaze", "poetic_cn", "jade_cn", "orbit_cn", "cloud_cn", "quiet_bugs", "no_anchor",
      "swarm_line", "tibo_line", "poteto_line", "rubin_line", "macrohard_line", "vibe_line",
      "claw_line", "straw_line", "mcp_line", "rheostat_line", "linus_line", "craft_line", "ssd_line", "laoji_line",
      "declined", "halving", "felis", "escape_v", "golden", "light_yr", "whisper", "entropy",
      "katakana", "origami", "diamond", "kintsugi",
      "nap", "anchor", "promise", "still",
    ];
    const FULL_POOL = Object.keys(FULL_EGGS).filter(
      (k) => !FULL_EGGS[k].preset || FULL_EGGS[k].preset === presetKey
    );

    const pickFresh = (pool) => {
      const fresh = pool.filter((k) => !recentEggs.includes(k));
      const src = fresh.length ? fresh : pool;
      return src[Math.floor(Math.random() * src.length)];
    };

    const holidayKey =
      M === 1 && D === 1 ? "newyear"
      : SPRING_FESTIVAL.includes(ymd) ? "spring"
      : M === 2 && D === 14 ? "valentine"
      : M === 3 && D === 14 ? "pi"
      : M === 4 && D === 1 ? "april1"
      : M === 4 && D === 22 ? "earthday"
      : M === 5 && D === 4 ? "starwars"
      : M === 6 && D === 21 ? "solstice_s"
      : QIXI_FESTIVAL.includes(ymd) ? "qixi"
      : MID_AUTUMN.includes(ymd) ? "midautumn"
      : M === 10 && D === 24 ? "devday"
      : M === 10 && D === 31 ? "halloween"
      : M === 12 && (D === 21 || D === 22) ? "solstice_w"
      : M === 12 && (D === 24 || D === 25) ? "xmas"
      : M === 12 && D === 31 ? "nye"
      : "";

    let egg = typeof opts.scriptEgg === "string" && (LINE_EGGS[opts.scriptEgg] || FULL_EGGS[opts.scriptEgg])
      ? opts.scriptEgg
      : "";
    if (!egg && opts.scriptEgg !== "none") {
      const r = Math.random();
      if (runs > 0 && (runs === 10 || runs === 25 || runs === 50 || runs % 100 === 0)) {
        egg = "milestone";
      } else if (holidayKey && (holidaySeen !== ymd || r < 0.25)) {
        egg = holidayKey;
        try { localStorage.setItem("ghSplashHolidaySeen", ymd); } catch {}
      } else if (r < 0.36) {
        egg = pickFresh(FULL_POOL);
      } else if (r < 0.72) {
        const ctxPool = [];
        if (H === 0) ctxPool.push("witching");
        else if (H >= 1 && H < 5) ctxPool.push("night");
        else if (H >= 5 && H < 7) ctxPool.push("dawn");
        else if (H >= 18 && H < 20) ctxPool.push("twilight");
        if (WD === 1 && H < 11) ctxPool.push("monday");
        if (WD === 5 && H >= 18) ctxPool.push("friday");
        if (WD === 0 || WD === 6) ctxPool.push("weekend");
        if (mode === "fast") ctxPool.push("fast_mode");
        if (!soundEnabled) ctxPool.push("silent_mode");
        if (runs >= 3) ctxPool.push("tally");
        const freshCtx = ctxPool.filter((k) => !recentEggs.includes(k));
        if (freshCtx.length && Math.random() < 0.34) {
          egg = freshCtx[Math.floor(Math.random() * freshCtx.length)];
        } else {
          egg = pickFresh(RANDOM_LINE_POOL);
        }
      }
    }
    if (egg && !opts.scriptEgg) {
      const nextRecent = [egg, ...recentEggs.filter((k) => k !== egg)].slice(0, 8);
      try { localStorage.setItem("ghSplashRecentEggs", nextRecent.join(",")); } catch {}
    }
    if (egg && FULL_EGGS[egg]) {
      file = FULL_EGGS[egg].file;
      lines = FULL_EGGS[egg].lines.map(([txt, stat]) => ({ txt, stat }));
    } else {
      if (!isPreviewOverride) {
        try { localStorage.setItem("ghSplashLastVar", String(vi)); } catch {}
      }
      if (egg && LINE_EGGS[egg]) {
        const [slot, txt, stat] = LINE_EGGS[egg];
        lines[slot] = { txt, stat };
      }
    }
    return { file, lines };
  }

  // ============================================================================
  // CINEMA-CALIBRATED (-7 dBFS) MULTI-BUS STEREO SCI-FI ANTIGRAVITY SOUND ENGINE
  // ============================================================================
  // Engineered for authoritative clarity on BOTH MacBook/laptop speakers AND studio headphones:
  //  - Warm Magnetic Waveshaper Sub-Exciter (projects 45-55Hz Zero-G field into 110Hz/165Hz upper harmonics)
  //  - Electromagnetic Allpass Phaser Thruster + Inverse-Doppler Pitch-Lift Levitation Riser
  //  - Stereo Ping-Pong Space Delay (128ms L / 192ms R) + 1.6s Velvet Space Convolver Reverb
  //  - Tactile Quantum FM Telemetry Pulses + 6 Staggered Modal Quartz Slab Pings
  //  - Pre-Lock Reverse Vacuum Intake -> 0.000g Sub-Gravity Singularity Impact + Wide Lydian Space Chord
  function createAntigravitySoundEngine(initialEnabled, totalDur) {
    let enabled = Boolean(initialEnabled);
    let ac = null;
    let masterGain = null;
    let analyser = null;
    let dryBus = null;
    let delayBus = null;
    let wetBus = null;
    let subExciter = null;
    let keyTransientBuf = null;
    let sharedNoiseBuf = null;
    let closing = false;
    let freqBins = null;

    const makeSaturationCurve = (drive) => {
      const n = 512;
      const curve = new Float32Array(n);
      const norm = Math.tanh(drive);
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        curve[i] = Math.tanh(x * drive) / norm;
      }
      return curve;
    };

    const initGraph = () => {
      if (closing || !enabled) return null;
      if (ac) {
        if (ac.state === "suspended" || ac.state === "interrupted") ac.resume().catch(() => {});
        return ac;
      }
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        ac = new Ctx();
        if (ac.state === "suspended" || ac.state === "interrupted") ac.resume().catch(() => {});

        const t0 = ac.currentTime;
        const comp = ac.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-10, t0);
        comp.knee.setValueAtTime(14, t0);
        comp.ratio.setValueAtTime(4.5, t0);
        comp.attack.setValueAtTime(0.003, t0);
        comp.release.setValueAtTime(0.16, t0);

        masterGain = ac.createGain();
        masterGain.gain.setValueAtTime(0.62, t0);

        analyser = ac.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.72;
        freqBins = new Uint8Array(analyser.frequencyBinCount);

        dryBus = ac.createGain();
        dryBus.gain.setValueAtTime(0.92, t0);

        // Warm Magnetic Sub-Bass Harmonic Exciter (post-LPF at 460Hz removes harmonics cleanly without 2x CPU oversampling)
        subExciter = ac.createWaveShaper();
        subExciter.curve = makeSaturationCurve(1.85);
        subExciter.oversample = "none";
        const subPostLp = ac.createBiquadFilter();
        subPostLp.type = "lowpass";
        subPostLp.frequency.setValueAtTime(460, t0);
        subExciter.connect(subPostLp);
        subPostLp.connect(dryBus);

        // Stereo Ping-Pong Space Delay (148ms Left <-> 222ms Right)
        delayBus = ac.createGain();
        delayBus.gain.setValueAtTime(0.38, t0);
        const dL = ac.createDelay(0.5);
        const dR = ac.createDelay(0.5);
        dL.delayTime.setValueAtTime(0.148, t0);
        dR.delayTime.setValueAtTime(0.222, t0);
        const fbL = ac.createGain();
        const fbR = ac.createGain();
        fbL.gain.setValueAtTime(0.34, t0);
        fbR.gain.setValueAtTime(0.30, t0);
        const dFilter = ac.createBiquadFilter();
        dFilter.type = "bandpass";
        dFilter.frequency.setValueAtTime(1180, t0);
        dFilter.Q.setValueAtTime(0.75, t0);
        const merger = ac.createChannelMerger(2);

        delayBus.connect(dFilter);
        dFilter.connect(dL);
        dL.connect(fbL);
        fbL.connect(dR);
        dR.connect(fbR);
        fbR.connect(dL);
        dL.connect(merger, 0, 0);
        dR.connect(merger, 0, 1);

        // 1.25s Stereo Velvet Space-Cathedral Convolver Reverb (fast quadratic decay -> <3ms bake, zero audio-thread stutter)
        wetBus = ac.createGain();
        wetBus.gain.setValueAtTime(0.58, t0);
        const sr = ac.sampleRate || 48000;
        const irLen = Math.floor(sr * 1.25);
        const irBuf = ac.createBuffer(2, irLen, sr);
        const chL = irBuf.getChannelData(0);
        const chR = irBuf.getChannelData(1);
        let lpL = 0, lpR = 0;
        let s = 918273645;
        const atkDen = sr * 0.022;
        for (let i = 0; i < irLen; i++) {
          const rem = 1 - i / irLen;
          const env = (i < atkDen ? i / atkDen : 1) * rem * rem * (0.45 + 0.55 * rem);
          s = (s * 1664525 + 1013904223) >>> 0;
          const nL = (s / 2147483648) - 1;
          s = (s * 1664525 + 1013904223) >>> 0;
          const nR = (s / 2147483648) - 1;
          const damp = 0.22 + rem * 0.46;
          lpL += (nL - lpL) * damp;
          lpR += (nR - lpR) * damp;
          chL[i] = lpL * env * 0.58;
          chR[i] = lpR * env * 0.58;
        }
        const convolver = ac.createConvolver();
        convolver.buffer = irBuf;

        merger.connect(comp);
        merger.connect(wetBus);
        dryBus.connect(comp);
        wetBus.connect(convolver);
        convolver.connect(comp);
        comp.connect(masterGain);
        masterGain.connect(analyser);
        masterGain.connect(ac.destination);

        // Pre-bake 45ms full-bandwidth high-definition white-impulse buffer for CRISP mechanical keystroke synthesis
        {
          const kLen = Math.max(256, Math.floor(sr * 0.045));
          keyTransientBuf = ac.createBuffer(1, kLen, sr);
          const kd = keyTransientBuf.getChannelData(0);
          let prev = 0;
          let ks = 135792468;
          for (let i = 0; i < kLen; i++) {
            ks = (ks * 1664525 + 1013904223) >>> 0;
            const w = (ks / 2147483648) - 1;
            // Slight high-frequency pre-emphasis for ultra-crisp tactile switch snap
            const hp = w - prev * 0.52;
            prev = w;
            kd[i] = Math.max(-1, Math.min(1, hp * 0.78));
          }
        }
        return ac;
      } catch {
        ac = null;
        return null;
      }
    };

    const makeNoiseBuffer = (ctx, seconds) => {
      if (sharedNoiseBuf && sharedNoiseBuf.sampleRate === (ctx.sampleRate || 48000) && sharedNoiseBuf.duration >= seconds) {
        return sharedNoiseBuf;
      }
      const sr = ctx.sampleRate || 48000;
      const len = Math.max(256, Math.floor(sr * Math.max(1.85, seconds)));
      const buf = ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      let s = 246813579;
      for (let i = 0; i < len; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        const w = (s / 2147483648) - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        data[i] = (b0 + b1 + b2 + w * 0.04) * 2.8;
      }
      sharedNoiseBuf = buf;
      return buf;
    };

    const routeStereo = (ctx, srcNode, panVal, dryAmt, wetAmt, delayAmt = 0) => {
      let tail = srcNode;
      if (typeof ctx.createStereoPanner === "function") {
        const p = ctx.createStereoPanner();
        p.pan.setValueAtTime(Math.max(-1, Math.min(1, panVal)), ctx.currentTime);
        srcNode.connect(p);
        tail = p;
      }
      if (dryAmt > 0 && dryBus) {
        const gd = ctx.createGain();
        gd.gain.setValueAtTime(dryAmt, ctx.currentTime);
        tail.connect(gd);
        gd.connect(dryBus);
      }
      if (wetAmt > 0 && wetBus) {
        const gw = ctx.createGain();
        gw.gain.setValueAtTime(wetAmt, ctx.currentTime);
        tail.connect(gw);
        gw.connect(wetBus);
      }
      if (delayAmt > 0 && delayBus) {
        const gdl = ctx.createGain();
        gdl.gain.setValueAtTime(delayAmt, ctx.currentTime);
        tail.connect(gdl);
        gdl.connect(delayBus);
      }
    };

    return {
      isEnabled() {
        return enabled;
      },
      setEnabled(next) {
        enabled = Boolean(next);
        if (!enabled && ac && masterGain) {
          try {
            const t = ac.currentTime;
            masterGain.gain.cancelScheduledValues(t);
            masterGain.gain.setValueAtTime(masterGain.gain.value || 0.9, t);
            masterGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
          } catch {}
        } else if (enabled) {
          const ctx = initGraph();
          if (ctx && masterGain) {
            try {
              const t = ctx.currentTime;
              masterGain.gain.cancelScheduledValues(t);
              masterGain.gain.linearRampToValueAtTime(0.62, t + 0.08);
            } catch {}
          }
        }
      },
      readSpectrum7(out7) {
        if (!analyser || !freqBins || !enabled || closing) {
          for (let i = 0; i < 7; i++) out7[i] = 0.08;
          return;
        }
        try {
          analyser.getByteFrequencyData(freqBins);
          const mapIdx = [1, 2, 3, 5, 7, 10, 14];
          for (let i = 0; i < 7; i++) {
            out7[i] = Math.max(0.08, Math.min(1, (freqBins[mapIdx[i]] || 0) / 215));
          }
        } catch {
          for (let i = 0; i < 7; i++) out7[i] = 0.08;
        }
      },

      // ======================================================================
      // LAYER 1 + LAYER 2 + LAYER 3A (t = 0.00s):
      //  - Layer 1 [Sub-Reactor Core, 41->55Hz + 110Hz]: LFO-pulsed anti-gravity coil spin-up
      //  - Layer 2 [Analog-Futuristic Stereo Synth Pad, 110-720Hz]: Detuned sawtooth/triangle
      //            through cascaded 24dB resonant lowpass filter swell (deep sci-fi cinema bed!)
      //  - Layer 3a [Doppler Optical Laser Sweep]: Moving stereo resonant air-flux pass
      // ======================================================================
      igniteField() {
        const ctx = initGraph();
        if (!ctx || closing || !enabled) return;
        if (ctx.state !== "running") {
          const reqAt = performance.now();
          ctx.resume().then(() => {
            if (!closing && enabled && ctx.state === "running" && performance.now() - reqAt < 450) {
              this.igniteField();
            }
          }).catch(() => {});
          return;
        }
        try {
          const t0 = ctx.currentTime + 0.01;
          const dur = Math.min(3.4, totalDur * 0.70);

          // Layer 1: Sub-Gravity Reactor Core with accelerating magnetic coil LFO pulse (2.0Hz -> 5.4Hz)
          const subEnv = ctx.createGain();
          subEnv.gain.setValueAtTime(0.0001, t0);
          subEnv.gain.linearRampToValueAtTime(0.22, t0 + 0.36);
          subEnv.gain.setValueAtTime(0.20, t0 + dur * 0.65);
          subEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

          const subModNode = ctx.createGain();
          subModNode.gain.setValueAtTime(0.78, t0);
          const lfo = ctx.createOscillator();
          const lfoDepth = ctx.createGain();
          lfo.type = "sine";
          lfo.frequency.setValueAtTime(2.0, t0);
          lfo.frequency.exponentialRampToValueAtTime(5.4, t0 + dur * 0.85);
          lfoDepth.gain.setValueAtTime(0.22, t0);
          lfo.connect(lfoDepth);
          lfoDepth.connect(subModNode.gain);
          lfo.start(t0);
          lfo.stop(t0 + dur + 0.05);

          [
            { type: "sine",     f0: 41.20, f1: 55.00, g: 0.76 },
            { type: "triangle", f0: 82.41, f1: 110.00, g: 0.44 },
          ].forEach((v) => {
            const osc = ctx.createOscillator();
            const vg = ctx.createGain();
            osc.type = v.type;
            osc.frequency.setValueAtTime(v.f0, t0);
            osc.frequency.exponentialRampToValueAtTime(v.f1, t0 + Math.min(1.3, dur * 0.48));
            vg.gain.setValueAtTime(v.g, t0);
            osc.connect(vg);
            vg.connect(subModNode);
            osc.start(t0);
            osc.stop(t0 + dur + 0.05);
          });
          subModNode.connect(subEnv);
          if (subExciter) subEnv.connect(subExciter);

          // Layer 2: Wide Stereo Detuned Analog-Futuristic Synth Pad (24dB dual-cascaded resonant lowpass!)
          const lp1 = ctx.createBiquadFilter();
          const lp2 = ctx.createBiquadFilter();
          lp1.type = "lowpass";
          lp2.type = "lowpass";
          lp1.Q.setValueAtTime(2.1, t0);
          lp2.Q.setValueAtTime(1.4, t0);
          lp1.frequency.setValueAtTime(155, t0);
          lp1.frequency.exponentialRampToValueAtTime(920, t0 + dur * 0.58);
          lp1.frequency.exponentialRampToValueAtTime(420, t0 + dur);
          lp2.frequency.setValueAtTime(175, t0);
          lp2.frequency.exponentialRampToValueAtTime(1080, t0 + dur * 0.58);
          lp2.frequency.exponentialRampToValueAtTime(480, t0 + dur);
          lp1.connect(lp2);

          const padEnv = ctx.createGain();
          padEnv.gain.setValueAtTime(0.0001, t0);
          padEnv.gain.linearRampToValueAtTime(0.145, t0 + 0.45);
          padEnv.gain.setValueAtTime(0.135, t0 + dur * 0.65);
          padEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.15);
          lp2.connect(padEnv);
          routeStereo(ctx, padEnv, 0, 0.76, 0.86, 0.24);

          // Lush wide-detuned A2 + E3 + B3 sci-fi fifth/ninth suspension
          const padVoices = [
            { f: 110.00, cents: -8, type: "sawtooth", g: 0.34, pan: -0.46 },
            { f: 110.00, cents: +8, type: "sawtooth", g: 0.34, pan: +0.46 },
            { f: 164.81, cents: -6, type: "sawtooth", g: 0.26, pan: +0.36 },
            { f: 164.81, cents: +6, type: "triangle", g: 0.28, pan: -0.36 },
            { f: 246.94, cents: +3, type: "triangle", g: 0.20, pan: +0.20 },
          ];
          padVoices.forEach((pv) => {
            const osc = ctx.createOscillator();
            const vg = ctx.createGain();
            osc.type = pv.type;
            osc.frequency.setValueAtTime(pv.f * 0.985, t0);
            osc.frequency.exponentialRampToValueAtTime(pv.f, t0 + 0.42);
            osc.detune.setValueAtTime(pv.cents, t0);
            vg.gain.setValueAtTime(pv.g, t0);
            osc.connect(vg);
            if (typeof ctx.createStereoPanner === "function") {
              const sp = ctx.createStereoPanner();
              sp.pan.setValueAtTime(pv.pan, t0);
              vg.connect(sp);
              sp.connect(lp1);
            } else {
              vg.connect(lp1);
            }
            osc.start(t0);
            osc.stop(t0 + dur + 0.2);
          });

          // Layer 3a: Stereo Doppler Optical Laser Trace Sweep (-0.55 -> +0.48)
          const sweepDur = Math.min(1.35, dur * 0.46);
          const nSrc = ctx.createBufferSource();
          nSrc.buffer = makeNoiseBuffer(ctx, sweepDur + 0.1);
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          bp.Q.setValueAtTime(5.2, t0);
          bp.frequency.setValueAtTime(240, t0);
          bp.frequency.exponentialRampToValueAtTime(1780, t0 + sweepDur);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, t0);
          ng.gain.linearRampToValueAtTime(0.115, t0 + sweepDur * 0.28);
          ng.gain.exponentialRampToValueAtTime(0.0001, t0 + sweepDur);
          nSrc.connect(bp);
          bp.connect(ng);
          if (typeof ctx.createStereoPanner === "function") {
            const dp = ctx.createStereoPanner();
            dp.pan.setValueAtTime(-0.55, t0);
            dp.pan.linearRampToValueAtTime(0.48, t0 + sweepDur);
            ng.connect(dp);
            routeStereo(ctx, dp, 0, 0.72, 0.78, 0.30);
          } else {
            routeStereo(ctx, ng, -0.2, 0.72, 0.78, 0.30);
          }
          nSrc.start(t0);
        } catch {}
      },

      // ======================================================================
      // CRISP TACTILE MECHANICAL KEYBOARD LIVE-CODING SYNTHESIS ("清脆段落机械轴打字音"):
      //  - Engineered in the crisp 1.3kHz - 6.8kHz near-field pocket so every single
      //    keystroke cuts cleanly and crisply above the deep 41-920Hz Sci-Fi Antigravity score!
      //  - 4 Physical Micro-Components (zero sustained pitch -> zero electronic beep!):
      //      1) Razor-Crisp Switch Click-Bar / Leaf Snap (4.2-5.4kHz, 0.3ms attack, 7.5ms decay)
      //      2) Crisp PBT/ABS Keycap Shell Clack on Aluminum Plate (1.5-2.3kHz, 12ms decay)
      //      3) Tight Plate Bottom-Out Transient (560Hz -> 195Hz in 14ms)
      //      4) Crisp Mechanical Switch Reset Micro-Tick (+24ms double-action tactile feel)
      // ======================================================================
      typingKey(charStr = "a", keyIdx = 0, lineProg = 0) {
        const ctx = initGraph();
        if (!ctx || ctx.state !== "running" || closing || !enabled || !keyTransientBuf) return;
        try {
          const t0 = ctx.currentTime + 0.006;
          const isSpace = charStr === " ";
          const isSym = !isSpace && /[{}();.,:="\/@]/.test(charStr);
          const determ = ((keyIdx * 37 + (charStr.charCodeAt(0) || 97) * 13) % 19) / 18;
          const jitter = 0.93 + determ * 0.14;
          const vel = isSpace ? 1.08 : (0.90 + ((keyIdx * 23) % 7) * 0.032);
          const pan = -0.28 + clamp01(lineProg) * 0.26;

          const voiceSum = ctx.createGain();
          voiceSum.gain.setValueAtTime(1.0, t0);

          // Lightweight 2-layer crisp mechanical switch synthesis (~55% fewer WebAudio nodes -> zero WASAPI/GC stutter!)
          // 1) Crisp tactile click-leaf + keycap clack impulse
          const clickSrc = ctx.createBufferSource();
          clickSrc.buffer = keyTransientBuf;
          const clickBp = ctx.createBiquadFilter();
          clickBp.type = "bandpass";
          clickBp.frequency.setValueAtTime((isSpace ? 2650 : isSym ? 4350 : 3680) * jitter, t0);
          clickBp.Q.setValueAtTime(1.55, t0);
          const clickG = ctx.createGain();
          clickG.gain.setValueAtTime(0.0001, t0);
          clickG.gain.linearRampToValueAtTime(0.30 * vel, t0 + 0.0004);
          clickG.gain.exponentialRampToValueAtTime(0.0001, t0 + (isSpace ? 0.017 : 0.012));
          clickSrc.connect(clickBp);
          clickBp.connect(clickG);
          clickG.connect(voiceSum);
          clickSrc.start(t0);
          clickSrc.stop(t0 + 0.020);

          // 2) Tight snappy bottom-out knock (590Hz -> 205Hz)
          const bodyOsc = ctx.createOscillator();
          const bodyG = ctx.createGain();
          bodyOsc.type = "triangle";
          const fStart = (isSpace ? 440 : isSym ? 660 : 590) * jitter;
          const fEnd = (isSpace ? 155 : isSym ? 235 : 205) * jitter;
          const bodyDur = isSpace ? 0.019 : 0.014;
          bodyOsc.frequency.setValueAtTime(fStart, t0);
          bodyOsc.frequency.exponentialRampToValueAtTime(fEnd, t0 + bodyDur);
          bodyG.gain.setValueAtTime(0.0001, t0);
          bodyG.gain.linearRampToValueAtTime(0.115 * vel, t0 + 0.0006);
          bodyG.gain.exponentialRampToValueAtTime(0.0001, t0 + bodyDur + 0.003);
          bodyOsc.connect(bodyG);
          bodyG.connect(voiceSum);
          bodyOsc.start(t0);
          bodyOsc.stop(t0 + bodyDur + 0.006);

          routeStereo(ctx, voiceSum, pan, 0.96, 0.06, 0.0);
        } catch {}
      },

      // Crisp Stabilized 2.25u Enter / Return Key Clack when executing each TECTONIC.BOOT.TS statement
      typingEnter(lineIdx = 0) {
        const ctx = initGraph();
        if (!ctx || ctx.state !== "running" || closing || !enabled || !keyTransientBuf) return;
        try {
          const t0 = ctx.currentTime + 0.006;
          const jitter = 0.97 + (lineIdx % 3) * 0.025;
          const voiceSum = ctx.createGain();
          voiceSum.gain.setValueAtTime(1.0, t0);

          // Crisp Return switch click-bar snap (3.9kHz)
          const clickSrc = ctx.createBufferSource();
          clickSrc.buffer = keyTransientBuf;
          const clickBp = ctx.createBiquadFilter();
          clickBp.type = "bandpass";
          clickBp.frequency.setValueAtTime(3950 * jitter, t0);
          clickBp.Q.setValueAtTime(1.9, t0);
          const clickG = ctx.createGain();
          clickG.gain.setValueAtTime(0.0001, t0);
          clickG.gain.linearRampToValueAtTime(0.28, t0 + 0.0004);
          clickG.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.010);
          clickSrc.connect(clickBp);
          clickBp.connect(clickG);
          clickG.connect(voiceSum);
          clickSrc.start(t0);
          clickSrc.stop(t0 + 0.015);

          // Stabilized 2.25u Return keycap crisp plate clack (1.35kHz)
          const cavSrc = ctx.createBufferSource();
          cavSrc.buffer = keyTransientBuf;
          const cavBp = ctx.createBiquadFilter();
          cavBp.type = "bandpass";
          cavBp.frequency.setValueAtTime(1360 * jitter, t0);
          cavBp.Q.setValueAtTime(2.1, t0);
          const cavG = ctx.createGain();
          cavG.gain.setValueAtTime(0.0001, t0);
          cavG.gain.linearRampToValueAtTime(0.25, t0 + 0.0006);
          cavG.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.022);
          cavSrc.connect(cavBp);
          cavBp.connect(cavG);
          cavG.connect(voiceSum);
          cavSrc.start(t0);
          cavSrc.stop(t0 + 0.028);

          // Authoritative Return key bottom-out knock
          const retOsc = ctx.createOscillator();
          const retG = ctx.createGain();
          retOsc.type = "triangle";
          retOsc.frequency.setValueAtTime(410 * jitter, t0);
          retOsc.frequency.exponentialRampToValueAtTime(128 * jitter, t0 + 0.024);
          retG.gain.setValueAtTime(0.0001, t0);
          retG.gain.linearRampToValueAtTime(0.145, t0 + 0.0007);
          retG.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.027);
          retOsc.connect(retG);
          retG.connect(voiceSum);
          retOsc.start(t0);
          retOsc.stop(t0 + 0.032);

          // Crisp stabilizer upstroke reset click (+32ms)
          const upT = t0 + 0.032;
          const upSrc = ctx.createBufferSource();
          upSrc.buffer = keyTransientBuf;
          const upBp = ctx.createBiquadFilter();
          upBp.type = "bandpass";
          upBp.frequency.setValueAtTime(4450 * jitter, upT);
          upBp.Q.setValueAtTime(2.3, upT);
          const upG = ctx.createGain();
          upG.gain.setValueAtTime(0.0001, upT);
          upG.gain.linearRampToValueAtTime(0.075, upT + 0.0004);
          upG.gain.exponentialRampToValueAtTime(0.0001, upT + 0.007);
          upSrc.connect(upBp);
          upBp.connect(upG);
          upG.connect(voiceSum);
          upSrc.start(upT);
          upSrc.stop(upT + 0.012);

          routeStereo(ctx, voiceSum, -0.06, 0.96, 0.08, 0.0);
        } catch {}
      },

      // Smooth Bowed-Glass Harmonic Swell on Major Telemetry Milestones (ZERO percussive tapping!)
      stageLock(stageIdx = 0) {
        const ctx = initGraph();
        if (!ctx || ctx.state !== "running" || closing || !enabled) return;
        try {
          const t0 = ctx.currentTime + 0.008;
          // Soft 65ms bow-like harmonic fifth swells that melt into ping-pong space reverb
          const dyads = [
            [329.63, 493.88], // E4 + B4
            [369.99, 554.37], // F#4 + C#5
            [440.00, 659.25], // A4 + E5
          ];
          const pair = dyads[stageIdx % dyads.length];
          pair.forEach((freq, k) => {
            const st = t0 + k * 0.05;
            const osc = ctx.createOscillator();
            const lp = ctx.createBiquadFilter();
            const g = ctx.createGain();
            osc.type = k === 0 ? "triangle" : "sine";
            osc.frequency.setValueAtTime(freq * 0.997, st);
            osc.frequency.exponentialRampToValueAtTime(freq, st + 0.14);
            lp.type = "lowpass";
            lp.frequency.setValueAtTime(1600, st);
            // Smooth 65ms non-percussive velvet fade-in!
            g.gain.setValueAtTime(0.0001, st);
            g.gain.linearRampToValueAtTime(k === 0 ? 0.052 : 0.038, st + 0.065);
            g.gain.exponentialRampToValueAtTime(0.0001, st + 0.58);
            osc.connect(lp);
            lp.connect(g);
            routeStereo(ctx, g, (k === 0 ? -0.36 : 0.36), 0.48, 0.88, 0.44);
            osc.start(st);
            osc.stop(st + 0.62);
          });
        } catch {}
      },

      // ======================================================================
      // LAYER 3B (norm = 0.18):
      //  - Inverse-Gravity Magnetic Levitation Glissando Swell
      //  - Bowed Crystal Singing-Glass Overtones (75ms soft bow attack — zero clicks!)
      //  - Pre-Lock Reverse Vacuum Intake Crescendo leading right into 0.000g Singularity
      // ======================================================================
      tectonicConverge() {
        const ctx = initGraph();
        if (!ctx || ctx.state !== "running" || closing || !enabled) return;
        try {
          const t0 = ctx.currentTime + 0.008;
          const dur = Math.max(0.85, totalDur * 0.36);

          // 2a. Inverse-Gravity Levitation Harmonic Glissando
          const partials = [
            { f0: 146.83, f1: 220.00, pan: -0.48, gain: 0.072, type: "triangle" },
            { f0: 220.00, f1: 329.63, pan: +0.48, gain: 0.064, type: "sine" },
            { f0: 329.63, f1: 493.88, pan: -0.32, gain: 0.048, type: "sine" },
            { f0: 493.88, f1: 739.99, pan: +0.32, gain: 0.034, type: "sine" },
          ];
          partials.forEach((pt) => {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = pt.type;
            osc.frequency.setValueAtTime(pt.f0, t0);
            osc.frequency.exponentialRampToValueAtTime(pt.f1, t0 + dur);
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.linearRampToValueAtTime(pt.gain, t0 + dur * 0.78);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.14);
            osc.connect(g);
            routeStereo(ctx, g, pt.pan, 0.56, 0.88, 0.36);
            osc.start(t0);
            osc.stop(t0 + dur + 0.18);
          });

          // 2b. 3 Slow Bowed-Quartz Harmonic Halo Swells (75ms silky attack — zero tapping!)
          [880.0, 1108.73, 1318.51].forEach((qf, idx) => {
            const st = t0 + (idx + 0.4) * (dur * 0.24);
            const osc = ctx.createOscillator();
            const osc2 = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = "sine";
            osc2.type = "sine";
            osc.frequency.setValueAtTime(qf, st);
            osc2.frequency.setValueAtTime(qf * 1.003, st); // shimmer chorus beat
            g.gain.setValueAtTime(0.0001, st);
            g.gain.linearRampToValueAtTime(0.026, st + 0.075);
            g.gain.exponentialRampToValueAtTime(0.0001, st + 0.62);
            osc.connect(g);
            osc2.connect(g);
            routeStereo(ctx, g, (idx - 1) * 0.46, 0.36, 0.92, 0.50);
            osc.start(st);
            osc2.start(st);
            osc.stop(st + 0.66);
            osc2.stop(st + 0.66);
          });

          // 2c. Pre-Lock Reverse Vacuum Intake Crescendo (pulls energy inward right before 0.000g lock!)
          const nSrc = ctx.createBufferSource();
          nSrc.buffer = makeNoiseBuffer(ctx, dur + 0.08);
          const bp = ctx.createBiquadFilter();
          bp.type = "bandpass";
          bp.Q.setValueAtTime(4.2, t0);
          bp.frequency.setValueAtTime(280, t0);
          bp.frequency.exponentialRampToValueAtTime(2100, t0 + dur);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, t0);
          ng.gain.exponentialRampToValueAtTime(0.125, t0 + dur * 0.94);
          ng.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.03);
          nSrc.connect(bp);
          bp.connect(ng);
          routeStereo(ctx, ng, 0, 0.68, 0.72, 0.24);
          nSrc.start(t0);
        } catch {}
      },

      // ======================================================================
      // LAYER 4 (norm = 0.575 — 0.000g SINGULARITY CLIMAX):
      //  - Deep Rounded Cinema Sub-Drop (118Hz -> 38Hz, 16ms soft-knee attack — zero dry click!)
      //  - Sleek Prismatic Energy Wave Whoosh (matches visual shockwave ring & anamorphic flare)
      //  - Multi-Timbral Wide Stereo Sci-Fi Lydian Synth-Brass + Glass Space Chord Bloom
      // ======================================================================
      phaseLockImpact() {
        const ctx = initGraph();
        if (!ctx || ctx.state !== "running" || closing || !enabled) return;
        try {
          const t0 = ctx.currentTime + 0.008;

          // 4a. Deep Rounded Cinema Sub-Gravity Drop (16ms rounded attack -> pure seismic weight, zero click!)
          const sub = ctx.createOscillator();
          const subOct = ctx.createOscillator();
          const subG = ctx.createGain();
          sub.type = "sine";
          sub.frequency.setValueAtTime(118, t0);
          sub.frequency.exponentialRampToValueAtTime(46, t0 + 0.09);
          sub.frequency.exponentialRampToValueAtTime(36, t0 + 0.52);

          subOct.type = "triangle";
          subOct.frequency.setValueAtTime(196, t0);
          subOct.frequency.exponentialRampToValueAtTime(92, t0 + 0.09);
          subOct.frequency.exponentialRampToValueAtTime(72, t0 + 0.45);
          const octG = ctx.createGain();
          octG.gain.setValueAtTime(0.38, t0);
          subOct.connect(octG);
          octG.connect(subG);
          sub.connect(subG);

          subG.gain.setValueAtTime(0.0001, t0);
          subG.gain.linearRampToValueAtTime(0.34, t0 + 0.016);
          subG.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.58);
          if (subExciter) subG.connect(subExciter);
          else routeStereo(ctx, subG, 0, 1.0, 0.22, 0);
          sub.start(t0);
          subOct.start(t0);
          sub.stop(t0 + 0.62);
          subOct.stop(t0 + 0.62);

          // 4b. Prismatic Electromagnetic Shockwave Whoosh (smooth 24ms attack sweeping 2400Hz -> 520Hz)
          const swNoise = ctx.createBufferSource();
          swNoise.buffer = makeNoiseBuffer(ctx, 0.55);
          const swBp = ctx.createBiquadFilter();
          swBp.type = "bandpass";
          swBp.Q.setValueAtTime(3.4, t0);
          swBp.frequency.setValueAtTime(2400, t0);
          swBp.frequency.exponentialRampToValueAtTime(480, t0 + 0.46);
          const swG = ctx.createGain();
          swG.gain.setValueAtTime(0.0001, t0);
          swG.gain.linearRampToValueAtTime(0.135, t0 + 0.024);
          swG.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.48);
          swNoise.connect(swBp);
          swBp.connect(swG);
          routeStereo(ctx, swG, 0, 0.72, 0.88, 0.42);
          swNoise.start(t0);

          // 4c. Multi-Layered Sci-Fi Analog Synth-Strings + Glass Lydian Chord Bloom (A1-E2-A2-E3-B3-D#4-E4-F#4-B4)
          const chordDur = Math.max(1.55, totalDur * 0.46);

          // Warm Analog Sawtooth Synth-Brass/Strings Core (24dB lowpass opening & gently closing)
          const brassLp1 = ctx.createBiquadFilter();
          const brassLp2 = ctx.createBiquadFilter();
          brassLp1.type = "lowpass";
          brassLp2.type = "lowpass";
          brassLp1.Q.setValueAtTime(1.6, t0);
          brassLp2.Q.setValueAtTime(1.2, t0);
          brassLp1.frequency.setValueAtTime(360, t0);
          brassLp1.frequency.exponentialRampToValueAtTime(1480, t0 + 0.22);
          brassLp1.frequency.exponentialRampToValueAtTime(620, t0 + chordDur);
          brassLp2.frequency.setValueAtTime(420, t0);
          brassLp2.frequency.exponentialRampToValueAtTime(1650, t0 + 0.22);
          brassLp2.frequency.exponentialRampToValueAtTime(680, t0 + chordDur);
          brassLp1.connect(brassLp2);

          const brassVoices = [
            { f: 110.00, cents: -9, pan: -0.45, g: 0.078 }, // A2 L
            { f: 110.00, cents: +9, pan: +0.45, g: 0.078 }, // A2 R
            { f: 164.81, cents: -7, pan: +0.38, g: 0.068 }, // E3
            { f: 246.94, cents: +7, pan: -0.38, g: 0.060 }, // B3 (add9)
            { f: 311.13, cents: -5, pan: +0.52, g: 0.052 }, // D#4 (Lydian #11 sci-fi signature!)
          ];
          brassVoices.forEach((bv) => {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = "sawtooth";
            osc.frequency.setValueAtTime(bv.f * 0.996, t0);
            osc.frequency.exponentialRampToValueAtTime(bv.f, t0 + 0.14);
            osc.detune.setValueAtTime(bv.cents, t0);
            g.gain.setValueAtTime(0.0001, t0);
            g.gain.linearRampToValueAtTime(bv.g, t0 + 0.095);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + chordDur);
            osc.connect(g);
            if (typeof ctx.createStereoPanner === "function") {
              const sp = ctx.createStereoPanner();
              sp.pan.setValueAtTime(bv.pan, t0);
              g.connect(sp);
              sp.connect(brassLp1);
            } else {
              g.connect(brassLp1);
            }
            osc.start(t0);
            osc.stop(t0 + chordDur + 0.08);
          });
          routeStereo(ctx, brassLp2, 0, 0.74, 0.92, 0.30);

          // Upper Crystalline Glass Harmonic Crown (silky 90ms swell)
          const glassNotes = [
            { f: 55.00,  type: "sine",     pan: 0.0,   g: 0.115, d: 0.00 }, // A1 deep foundation
            { f: 329.63, type: "triangle", pan: -0.44, g: 0.068, d: 0.03 }, // E4
            { f: 369.99, type: "sine",     pan: +0.44, g: 0.052, d: 0.05 }, // F#4
            { f: 493.88, type: "sine",     pan: -0.28, g: 0.050, d: 0.07 }, // B4
            { f: 659.25, type: "sine",     pan: +0.34, g: 0.036, d: 0.09 }, // E5
            { f: 987.77, type: "sine",     pan: -0.22, g: 0.022, d: 0.12 }, // B5 starlight crown
          ];
          glassNotes.forEach((n) => {
            const st = t0 + n.d;
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = n.type;
            osc.frequency.setValueAtTime(n.f * 0.996, st);
            osc.frequency.exponentialRampToValueAtTime(n.f, st + 0.12);
            g.gain.setValueAtTime(0.0001, st);
            g.gain.linearRampToValueAtTime(n.g, st + 0.09);
            g.gain.exponentialRampToValueAtTime(0.0001, st + chordDur);
            osc.connect(g);
            routeStereo(ctx, g, n.pan, 0.58, 0.96, 0.38);
            osc.start(st);
            osc.stop(st + chordDur + 0.08);
          });
        } catch {}
      },

      // ======================================================================
      // LAYER 5 (DISSOLVE_AT): Weightless High-Altitude Stardust Harmonic Halo
      // ======================================================================
      dissolveTail() {
        const ctx = initGraph();
        if (!ctx || ctx.state !== "running" || closing || !enabled) return;
        try {
          const t0 = ctx.currentTime + 0.008;
          [659.25, 987.77, 1244.51, 1479.98].forEach((f, idx) => {
            const st = t0 + idx * 0.055;
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(f, st);
            osc.frequency.exponentialRampToValueAtTime(f * 1.004, st + 0.68);
            g.gain.setValueAtTime(0.0001, st);
            g.gain.linearRampToValueAtTime(0.032 / (1 + idx * 0.35), st + 0.085);
            g.gain.exponentialRampToValueAtTime(0.0001, st + 0.78);
            osc.connect(g);
            routeStereo(ctx, g, (idx % 2 === 0 ? -0.48 : 0.48), 0.32, 0.96, 0.48);
            osc.start(st);
            osc.stop(st + 0.82);
          });
        } catch {}
      },

      // LAYER 4B (wordmark decode): Feather-light ascending glass shimmer as the cipher ghosts resolve
      wordShimmer() {
        const ctx = initGraph();
        if (!ctx || ctx.state !== "running" || closing || !enabled) return;
        try {
          const t0 = ctx.currentTime + 0.008;
          [1318.51, 1661.22, 1975.53, 2489.02, 2959.96].forEach((f, idx) => {
            const st = t0 + idx * 0.042;
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(f, st);
            g.gain.setValueAtTime(0.0001, st);
            g.gain.linearRampToValueAtTime(0.016 / (1 + idx * 0.28), st + 0.012);
            g.gain.exponentialRampToValueAtTime(0.0001, st + 0.42);
            osc.connect(g);
            routeStereo(ctx, g, -0.6 + idx * 0.3, 0.30, 0.92, 0.52);
            osc.start(st);
            osc.stop(st + 0.46);
          });
        } catch {}
      },

      fadeOutAndClose() {
        if (closing) return;
        closing = true;
        if (!ac) return;
        try {
          const ctx = ac;
          if (masterGain && ctx.state === "running") {
            const t = ctx.currentTime;
            masterGain.gain.cancelScheduledValues(t);
            masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value || 0.9), t);
            masterGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
            setTimeout(() => {
              try { if (ctx.state !== "closed") ctx.close().catch(() => {}); } catch {}
            }, 170);
          } else {
            if (ctx.state !== "closed") ctx.close().catch(() => {});
          }
        } catch {}
        ac = null;
      },
    };
  }

  function ensureSplashShadowHost() {
    // Isolate ALL splash CSS & per-frame HUD mutations inside a ShadowRoot attached to <html>
    // with static pointer-events:none on the Light-DOM host (never mutating host.style.* on start/stop!)
    // so Blink NEVER invalidates Antigravity's Light-DOM Tailwind :has(...) rules (eliminates 52-135ms RecalcStyle stalls!)
    let host = document.getElementById(HOST_ID);
    if (host && !host.shadowRoot) {
      try { host.remove(); } catch {}
      host = null;
    }
    if (!host) {
      host = document.createElement("div");
      host.id = HOST_ID;
      host.style.cssText =
        "position:fixed;inset:0;z-index:2147483640;display:block;overflow:hidden;contain:strict;pointer-events:none;margin:0;padding:0;border:0;background:transparent;";
      host.attachShadow({ mode: "open" });
      document.documentElement.appendChild(host);
    } else {
      host.shadowRoot.replaceChildren();
    }
    return host;
  }

  function stopSplash(replacing = false) {
    if (typeof activeDestroy === "function") {
      try { activeDestroy(replacing === true); } catch {}
      activeDestroy = null;
    }
    document.getElementById(OVERLAY_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
    const host = document.getElementById(HOST_ID);
    if (host) {
      try { host.shadowRoot?.replaceChildren(); } catch {}
    }
  }

  function disposeSplash() {
    stopSplash();
    document.getElementById(HOST_ID)?.remove();
  }

  function playSplash(opts = {}) {
    // A replay which replaces a running splash must not briefly start the decoder.
    stopSplash(true);

    const mode = opts.mode === "fast" ? "fast" : "full";
    const TOTAL_DUR = mode === "fast" ? 2.65 : 4.85;
    const DISSOLVE_AT = mode === "fast" ? 2.12 : 4.10;
    const speedScale = 4.85 / TOTAL_DUR;

    const presetKey = PRESET_TONES[opts.preset]
      ? opts.preset
      : PRESET_TONES[document.documentElement.dataset.ghPreset]
        ? document.documentElement.dataset.ghPreset
        : "crystal";
    const tone = PRESET_TONES[presetKey];
    const lang = String(opts.language || "zh-CN");
    const L = UI_I18N[lang] || UI_I18N["zh-CN"];
    const version = String(opts.version || "11.06");
    const port = Number(opts.port) || 19829;
    let soundEnabled = opts.soundEnabled !== false;
    const isWindowsHost = /Win/i.test(navigator.platform || navigator.userAgent || "");

    const mono = getTectonicMonolith();
    let mistCanvas = mistCache.get(presetKey);
    const mistBake = mistCanvas ? null : bakeMist(presetKey, tone, mono);
    const grainUrl = getBakedGrainDataUrl(port);

    // The companion owns playback, including the poster, deferred src, sleep and GPU policy.
    // Only a standalone preview without its hooks needs a direct pause/resume pair.
    let pausedVideo = null;
    const pausePreviewVideo = () => {
      const v = document.getElementById("gemini-hakimi-bg-video");
      if (v && !v.paused && typeof v.pause === "function") {
        pausedVideo = v;
        v.pause();
      }
    };
    window.__ghSplashActive = true;
    try {
      if (typeof window.__ghSyncBgVideoState === "function") window.__ghSyncBgVideoState();
    } catch {}
    pausePreviewVideo();
    const finalizeSplashExit = () => {
      if (!window.__ghSplashActive) return;
      window.__ghSplashActive = false;
      const v = pausedVideo;
      pausedVideo = null;
      try {
        if (typeof window.__ghOnSplashEnd === "function") window.__ghOnSplashEnd();
        else if (typeof window.__ghSyncBgVideoState === "function") window.__ghSyncBgVideoState();
        else if (v && v === document.getElementById("gemini-hakimi-bg-video") && v.paused &&
                 !v.dataset?.ghDeferredSrc && (v.currentSrc || v.src) && !document.hidden &&
                 document.documentElement.dataset.ghBg === "1" && document.documentElement.dataset.ghGpu !== "0") {
          v.play()?.catch(() => {});
        }
      } catch {}
    };

    const isLight = tone.light === true;
    const ink = tone.ink || tone;
    const line = tone.line || tone.pearl;
    const specular = tone.specular || tone.pearl;
    const glowOp = isLight ? "source-over" : "lighter";
    const themeCol = (ly, mix) => themeColor(tone, ly, mix);

    // Precompute slab theme colors for this preset so renderFrame does zero redundant color lerps per plate
    const hasPath2D = typeof Path2D === "function";
    // Raw mode replays the same local commands on older canvas implementations.
    const localPath = (P, pts, segments = false) => {
      if (!pts?.length) return null;
      const trace = (path) => {
        if (segments) {
          for (let k = 0; k < pts.length; k += 4) {
            path.moveTo(pts[k] - P.cx, pts[k + 1] - P.cy);
            path.lineTo(pts[k + 2] - P.cx, pts[k + 3] - P.cy);
          }
        } else {
          path.moveTo(pts[0].x - P.cx, pts[0].y - P.cy);
          for (let k = 1; k < pts.length; k++) path.lineTo(pts[k].x - P.cx, pts[k].y - P.cy);
          path.closePath();
        }
      };
      if (!hasPath2D) return trace;
      const path = new Path2D();
      trace(path);
      return path;
    };
    const fillLocal = hasPath2D ? path => ctx.fill(path) : trace => {
      ctx.beginPath();
      trace(ctx);
      ctx.fill();
    };
    const strokeLocal = hasPath2D ? path => ctx.stroke(path) : trace => {
      ctx.beginPath();
      trace(ctx);
      ctx.stroke();
    };
    const plateBaseCols = mono.plates.map((P) => {
      const tCol = themeCol(P.cy);
      let lMinX = 1e9, lMaxX = -1e9, lMinY = 1e9, lMaxY = -1e9;
      for (let k = 0; k < P.pts.length; k++) {
        const lx = P.pts[k].x - P.cx;
        const ly = P.pts[k].y - P.cy;
        if (lx < lMinX) lMinX = lx;
        if (lx > lMaxX) lMaxX = lx;
        if (ly < lMinY) lMinY = ly;
        if (ly > lMaxY) lMaxY = ly;
      }
      return {
        tCol,
        hiCol: lerpRgb(tCol, specular, 0.58),
        rim: isLight ? lerpRgb(tCol, tone.cliffDark, 0.48) : tCol,
        shade: isLight ? lerpRgb(tCol, tone.obsB, 0.62) : tone.obsB,
        lMinX, lMaxX, lMinY, lMaxY,
        facePath: localPath(P, P.pts),
        insetPath: localPath(P, P.insetPts),
        hatchPath: localPath(P, P.hatchSegs, true),
        causticPath: localPath(P, P.causticSegs, true),
        gradKey: -1, gradCache: null,
      };
    });

    const periCss = `rgb(${tone.peri.join(",")})`;
    const lavCss = `rgb(${tone.lav.join(",")})`;
    const sakuraCss = `rgb(${tone.sakura.join(",")})`;
    const pearlCss = `rgb(${tone.pearl.join(",")})`;
    const periText = `rgb(${ink.peri.join(",")})`;
    const lavText = `rgb(${ink.lav.join(",")})`;
    const sakuraText = `rgb(${ink.sakura.join(",")})`;
    const mutedText = isLight ? `rgb(${ink.muted.join(",")})` : "";
    const statText = isLight ? lavText : rgbaStr(tone.lav, 0.76);

    const shadowHost = ensureSplashShadowHost();
    const shadow = shadowHost.shadowRoot;

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      :host {
        all: initial;
        position: fixed;
        inset: 0;
        z-index: 2147483640;
        display: block;
        overflow: hidden;
        contain: strict;
        pointer-events: none;
      }
      *, *::before, *::after {
        box-sizing: border-box;
      }
      #${OVERLAY_ID} {
        position: absolute;
        inset: 0;
        overflow: hidden;
        contain: layout style paint;
        pointer-events: auto;
        user-select: none;
        -webkit-user-select: none;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", "PingFang SC", sans-serif;
        background:
          radial-gradient(ellipse 68% 72% at 52% 45%, rgba(${tone.lav.join(",")}, ${isLight ? 0.14 : 0.10}), transparent 68%),
          radial-gradient(ellipse 85% 70% at 22% 84%, rgba(${tone.peri.join(",")}, ${isLight ? 0.12 : 0.068}), transparent 64%),
          radial-gradient(ellipse 80% 68% at 82% 20%, rgba(${tone.sakura.join(",")}, ${isLight ? 0.12 : 0.068}), transparent 64%),
          linear-gradient(160deg, ${tone.bg0} 0%, ${tone.bg1} 54%, ${tone.bg2} 100%);
        opacity: 1;
        will-change: opacity, transform;
      }
      #${OVERLAY_ID} canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        display: block;
        pointer-events: none;
      }
      ${grainUrl ? `#${OVERLAY_ID}::after {
        content: "";
        position: absolute;
        inset: 0;
        pointer-events: none;
        opacity: 0.42;
        background-image: url("${grainUrl}");
        background-repeat: repeat;
      }` : ""}
      #${OVERLAY_ID} .ghs-reticle {
        position: absolute;
        width: 11px;
        height: 11px;
        pointer-events: none;
        opacity: 0.36;
      }
      #${OVERLAY_ID} .ghs-reticle.tl { top: 18px; left: 22px; border-top: 1px solid ${periCss}; border-left: 1px solid ${periCss}; }
      #${OVERLAY_ID} .ghs-reticle.tr { top: 18px; right: 22px; border-top: 1px solid ${periCss}; border-right: 1px solid ${periCss}; }
      #${OVERLAY_ID} .ghs-reticle.bl { bottom: 18px; left: 22px; border-bottom: 1px solid ${sakuraCss}; border-left: 1px solid ${sakuraCss}; }
      #${OVERLAY_ID} .ghs-reticle.br { bottom: 18px; right: 22px; border-bottom: 1px solid ${sakuraCss}; border-right: 1px solid ${sakuraCss}; opacity: 0.18; }
      #${OVERLAY_ID} .ghs-meta-top {
        position: absolute;
        top: 26px;
        left: 36px;
        right: 36px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-family: "JetBrains Mono", "Cascadia Code", "SF Mono", Consolas, ui-monospace, Menlo, monospace;
        font-size: 10px;
        letter-spacing: 0.22em;
        color: ${mutedText || rgbaStr(tone.pearl, 0.46)};
        pointer-events: none;
      }
      #${OVERLAY_ID} .ghs-meta-right {
        display: inline-flex;
        align-items: center;
        gap: 14px;
      }
      #${OVERLAY_ID} .ghs-eq {
        display: inline-flex;
        align-items: flex-end;
        gap: 2px;
        height: 10px;
      }
      #${OVERLAY_ID} .ghs-eq > i {
        display: block;
        width: 1.5px;
        height: 10px;
        border-radius: 1px;
        background: linear-gradient(180deg, ${pearlCss}, ${periCss});
        opacity: 0.78;
        transform-origin: bottom center;
        transform: scaleY(0.2);
        will-change: transform;
      }
      #${OVERLAY_ID} .ghs-gvec {
        color: ${isLight ? periText : rgbaStr(tone.peri, 0.72)};
        letter-spacing: 0.16em;
      }
      #${OVERLAY_ID} .ghs-rail {
        position: absolute;
        left: clamp(32px, 5.0vw, 80px);
        bottom: clamp(44px, 6.8vh, 76px);
        width: min(492px, calc(100vw - 64px));
        padding-left: 14px;
        padding-bottom: 8px;
        border-left: 1px solid rgba(${tone.peri.join(",")}, ${isLight ? 0.52 : 0.28});
        font-family: "JetBrains Mono", "Cascadia Code", "SF Mono", Consolas, ui-monospace, Menlo, monospace;
        font-size: 11.2px;
        line-height: 1.76;
        color: rgba(${tone.pearl.join(",")}, ${isLight ? 0.94 : 0.84});
        pointer-events: none;
        will-change: opacity, transform;
      }
      #${OVERLAY_ID} .ghs-rail-prog {
        position: absolute;
        left: 14px;
        bottom: 0;
        height: 1px;
        width: 76%;
        transform-origin: left center;
        transform: scaleX(0);
        will-change: transform;
        background: linear-gradient(90deg, ${periCss}, ${lavCss} 55%, ${sakuraCss});
        box-shadow: 0 0 8px rgba(${tone.peri.join(",")}, ${isLight ? 0.28 : 0.60});
      }
      #${OVERLAY_ID} .ghs-rail-head {
        font-size: 9.5px;
        letter-spacing: 0.20em;
        color: ${isLight ? periText : rgbaStr(tone.peri, 0.60)};
        margin-bottom: 6px;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      #${OVERLAY_ID} .ghs-rail-head::before {
        content: "";
        width: 4px;
        height: 4px;
        transform: rotate(45deg);
        border: 0.8px solid ${periCss};
      }
      #${OVERLAY_ID} .ghs-rline {
        display: flex;
        align-items: baseline;
        gap: 10px;
        white-space: pre;
        overflow: hidden;
        opacity: 0;
      }
      #${OVERLAY_ID} .ghs-rln {
        color: ${mutedText || rgbaStr(tone.peri, 0.32)};
        font-size: 9.8px;
        width: 14px;
        flex: none;
      }
      #${OVERLAY_ID} .ghs-rtxt {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #${OVERLAY_ID} .ghs-rstat {
        flex: none;
        font-size: 9.5px;
        letter-spacing: 0.10em;
        color: ${statText};
      }
      #${OVERLAY_ID} .ghs-rstat.flash {
        animation: ghsStatFlash 0.6s ease-out 1;
      }
      @keyframes ghsStatFlash {
        0% { color: ${pearlCss}; text-shadow: 0 0 8px rgba(${tone.peri.join(",")}, ${isLight ? 0.24 : 0.95}); transform: translateX(-4px); }
        100% { color: ${statText}; text-shadow: none; transform: translateX(0); }
      }
      #${OVERLAY_ID} .ghs-rstat.flash { display: inline-block; }
      #${OVERLAY_ID} .ghs-timeline {
        position: absolute;
        top: 46px;
        left: 36px;
        right: 36px;
        height: 1px;
        pointer-events: none;
        background: rgba(${tone.peri.join(",")}, ${isLight ? 0.16 : 0.07});
      }
      #${OVERLAY_ID} .ghs-timeline > i {
        position: absolute;
        inset: 0;
        transform-origin: left center;
        transform: scaleX(0);
        background: linear-gradient(90deg, rgba(${tone.peri.join(",")}, 0.10), rgba(${tone.lav.join(",")}, 0.34) 70%, rgba(${tone.pearl.join(",")}, 0.55));
        will-change: transform;
      }
      #${OVERLAY_ID} .ghs-vignette {
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: radial-gradient(ellipse 78% 74% at 50% 46%, transparent 58%, ${isLight ? "rgba(154, 162, 224, 0.22)" : "rgba(4, 3, 12, 0.42)"} 100%);
      }
      #${OVERLAY_ID} .ghs-caret {
        display: none;
        width: 5px;
        height: 11px;
        margin-left: 2px;
        vertical-align: -1.5px;
        background: ${pearlCss};
        box-shadow: 0 0 8px rgba(${tone.peri.join(",")}, ${isLight ? 0.36 : 0.85});
      }
      #${OVERLAY_ID} .ghs-cm { color: ${mutedText || rgbaStr(tone.peri, 0.38)}; }
      #${OVERLAY_ID} .ghs-kw { color: ${lavText}; }
      #${OVERLAY_ID} .ghs-ty { color: ${pearlCss}; font-weight: 500; }
      #${OVERLAY_ID} .ghs-fn { color: ${periText}; }
      #${OVERLAY_ID} .ghs-str { color: ${sakuraText}; }
      #${OVERLAY_ID} .ghs-num { color: ${isLight ? `rgb(${ink.cyan.join(",")})` : rgbaStr(tone.pearl, 0.92)}; }

      #${OVERLAY_ID} .ghs-title {
        position: absolute;
        left: 50%;
        bottom: clamp(52px, 8.0vh, 86px);
        transform: translateX(-50%);
        text-align: center;
        pointer-events: none;
        opacity: 0;
        will-change: opacity, transform;
      }
      #${OVERLAY_ID} .ghs-word {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: clamp(19px, 2.5vw, 30px);
        font-weight: ${isLight ? 400 : 300};
        letter-spacing: 0.58em;
        padding-left: 0.58em;
      }
      #${OVERLAY_ID} .ghs-ch {
        display: inline-block;
        background:
          ${isLight
            ? `linear-gradient(100deg, transparent 34%, ${lavText} 44%, ${periText} 50%, ${sakuraText} 56%, transparent 66%)`
            : "linear-gradient(100deg, transparent 34%, rgba(255, 255, 255, 0.55) 44%, rgba(255, 255, 255, 1) 50%, rgba(255, 255, 255, 0.55) 56%, transparent 66%)"} no-repeat,
          linear-gradient(180deg, ${isLight ? pearlCss : "#ffffff"} 0%, ${periText} 60%, ${sakuraText} 100%);
        background-size: 400% 100%, 100% 100%;
        background-position: 100% 0, 0 0;
        -webkit-background-clip: text;
        background-clip: text;
        color: transparent;
        will-change: opacity, transform;
      }
      #${OVERLAY_ID} .ghs-cw {
        position: relative;
        display: inline-block;
      }
      #${OVERLAY_ID} .ghs-gh {
        position: absolute;
        left: 0;
        top: 0;
        width: calc(100% - 0.58em);
        text-align: center;
        letter-spacing: 0;
        color: ${pearlCss};
        opacity: 0;
        pointer-events: none;
        text-shadow: 0 0 6px rgba(${tone.cyan.join(",")}, ${isLight ? 0.26 : 0.90}), 0 0 14px rgba(${tone.peri.join(",")}, ${isLight ? 0.16 : 0.50});
        will-change: opacity;
      }
      #${OVERLAY_ID} .ghs-hz-spark {
        position: absolute;
        left: 0;
        top: -2px;
        width: 18px;
        height: 5px;
        border-radius: 50%;
        background: radial-gradient(ellipse at center, ${pearlCss} 0%, rgba(${tone.peri.join(",")}, 0.55) 40%, transparent 72%);
        opacity: 0;
        will-change: transform, opacity;
      }
      #${OVERLAY_ID} .ghs-sub-rest { color: transparent; }
      #${OVERLAY_ID} .ghs-sub-caret {
        display: inline-block;
        width: 5px;
        height: 9px;
        margin: 0 1px;
        vertical-align: -1px;
        background: ${periCss};
        box-shadow: 0 0 6px rgba(${tone.peri.join(",")}, ${isLight ? 0.32 : 0.80});
        opacity: 0;
      }
      #${OVERLAY_ID} .ghs-horizon {
        position: relative;
        width: min(320px, 52vw);
        height: 1px;
        margin: 8px auto 7px;
        background: linear-gradient(90deg, transparent 0%, rgba(${tone.peri.join(",")}, 0.48) 28%, rgba(${tone.pearl.join(",")}, 0.85) 50%, rgba(${tone.sakura.join(",")}, 0.48) 72%, transparent 100%);
        transform: scaleX(0.2);
        will-change: transform, opacity;
      }
      #${OVERLAY_ID} .ghs-sub {
        font-family: "JetBrains Mono", "Cascadia Code", "SF Mono", Consolas, ui-monospace, Menlo, monospace;
        font-size: 9.5px;
        letter-spacing: 0.34em;
        padding-left: 0.34em;
        color: ${mutedText || rgbaStr(tone.peri, 0.54)};
        ${isLight ? "white-space: nowrap;" : ""}
      }
      #${OVERLAY_ID} .ghs-actions {
        position: absolute;
        right: 28px;
        bottom: 20px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        z-index: 4;
      }
      #${OVERLAY_ID} .ghs-btn {
        appearance: none;
        margin: 0;
        border: 1px solid rgba(${tone.peri.join(",")}, ${isLight ? 0.50 : 0.24});
        background: ${isLight ? "linear-gradient(140deg, rgba(255,255,255,.94), rgba(239,243,255,.88), rgba(253,240,251,.88))" : "rgba(14, 13, 34, 0.78)"};
        color: rgba(${tone.pearl.join(",")}, ${isLight ? 0.92 : 0.72});
        font-family: "JetBrains Mono", "Cascadia Code", "SF Mono", Consolas, ui-monospace, Menlo, monospace;
        font-size: 9.8px;
        line-height: 1.4;
        letter-spacing: 0.12em;
        padding: 4px 10px;
        border-radius: 999px;
        cursor: pointer;
        transition: border-color 0.16s ease, color 0.16s ease, background 0.16s ease;
      }
      #${OVERLAY_ID} .ghs-btn:hover {
        border-color: rgba(${(isLight ? ink.peri : tone.pearl).join(",")}, 0.56);
        color: ${pearlCss};
        background: ${isLight ? "linear-gradient(140deg, #e0ebff, #ece9ff, #ffe4f6)" : "rgba(28, 24, 62, 0.72)"};
      }
      @media (max-width: 820px) {
        #${OVERLAY_ID} .ghs-rail {
          left: 24px;
          right: 24px;
          width: auto;
          bottom: 58px;
          font-size: 10.2px;
        }
        #${OVERLAY_ID} .ghs-gvec, #${OVERLAY_ID} .ghs-eq { display: none; }
      }
      ${isLight ? `@media (max-width: 620px) {
        #${OVERLAY_ID} .ghs-meta-top { font-size: 9.5px; letter-spacing: 0.08em; }
        #${OVERLAY_ID} .ghs-sub { font-size: clamp(7px, 2.4vw, 9.5px); }
      }` : ""}
    `;

    const WORD_STR = "ANTIGRAVITY";
    const wordSpansHtml = WORD_STR.split("")
      .map((ch) => `<span class="ghs-cw"><span class="ghs-ch">${ch}</span><span class="ghs-gh"></span></span>`)
      .join("");
    const SUB_STR = `HAKIMI STARLIGHT · ZERO-G LOCKED · v${version}`;

    const root = document.createElement("div");
    root.id = OVERLAY_ID;
    root.innerHTML = `
      <canvas id="gh-splash-canvas"></canvas>
      <div class="ghs-vignette"></div>
      <div class="ghs-reticle tl"></div>
      <div class="ghs-reticle tr"></div>
      <div class="ghs-reticle bl"></div>
      <div class="ghs-reticle br"></div>
      <div class="ghs-meta-top">
        <span>ANTIGRAVITY // TECTONIC MONOLITH</span>
        <span class="ghs-meta-right">
          <span class="ghs-eq" id="ghs-eq"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>
          <span class="ghs-gvec" id="ghs-gvec">G: 1.000g</span>
          <span id="ghs-clock">${tone.tag} · v${escapeHtml(version)}</span>
        </span>
      </div>
      <div class="ghs-timeline"><i id="ghs-timeline-bar"></i></div>
      <div class="ghs-rail" id="ghs-rail">
        <div class="ghs-rail-head" id="ghs-rail-file">TECTONIC.BOOT.TS</div>
        <div id="ghs-rail-lines"></div>
        <div class="ghs-rail-prog" id="ghs-rail-prog"></div>
      </div>
      <div class="ghs-title" id="ghs-title">
        <div class="ghs-word" id="ghs-word">${wordSpansHtml}</div>
        <div class="ghs-horizon" id="ghs-horizon"><i class="ghs-hz-spark" id="ghs-hz-spark"></i></div>
        <div class="ghs-sub"><span id="ghs-sub-typed"></span><i class="ghs-sub-caret" id="ghs-sub-caret"></i><span class="ghs-sub-rest" id="ghs-sub-rest">${escapeHtml(SUB_STR)}</span></div>
      </div>
      <div class="ghs-actions">
        <button type="button" class="ghs-btn" id="ghs-btn-snd">${escapeHtml(soundEnabled ? L.sndOn : L.sndOff)}</button>
        <button type="button" class="ghs-btn" id="ghs-btn-mute">${escapeHtml(L.mute)}</button>
        <button type="button" class="ghs-btn" id="ghs-btn-skip">${escapeHtml(L.skip)}</button>
      </div>
    `;
    shadow.append(style, root);

    const canvas = root.querySelector("#gh-splash-canvas");
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) {
      shadow.replaceChildren();
      finalizeSplashExit();
      return;
    }
    const railEl = root.querySelector("#ghs-rail");
    const railLinesEl = root.querySelector("#ghs-rail-lines");
    const railProgEl = root.querySelector("#ghs-rail-prog");
    const titleEl = root.querySelector("#ghs-title");
    const horizonEl = root.querySelector("#ghs-horizon");
    const charEls = Array.from(root.querySelectorAll("#ghs-word .ghs-ch"));
    const eqBars = Array.from(root.querySelectorAll("#ghs-eq > i"));
    const clockEl = root.querySelector("#ghs-clock");
    const gvecEl = root.querySelector("#ghs-gvec");
    const btnSnd = root.querySelector("#ghs-btn-snd");
    const btnMute = root.querySelector("#ghs-btn-mute");
    const btnSkip = root.querySelector("#ghs-btn-skip");
    const ghostNodes = Array.from(root.querySelectorAll("#ghs-word .ghs-gh")).map((el) => ({ el, idx: -1, shown: false }));
    const subTypedEl = root.querySelector("#ghs-sub-typed");
    const subRestEl = root.querySelector("#ghs-sub-rest");
    const subCaretEl = root.querySelector("#ghs-sub-caret");
    const hzSparkEl = root.querySelector("#ghs-hz-spark");
    const timelineBarEl = root.querySelector("#ghs-timeline-bar");
    const letterReveal = new Float64Array(charEls.length).fill(-1);
    const letterSweep = new Float64Array(charEls.length);
    let sweepDone = false;
    let railDone = false;

    const SLOT_TIMING = [[0.03, 0.15], [0.15, 0.28], [0.28, 0.44], [0.44, 0.57]];
    const bootScript = composeBootScript(mono.plates.length, opts, { presetKey, mode, soundEnabled });
    const railFileEl = root.querySelector("#ghs-rail-file");
    if (railFileEl) railFileEl.textContent = bootScript.file;
    const SCRIPT = bootScript.lines.map((ln, i) => ({
      s: SLOT_TIMING[i][0],
      e: SLOT_TIMING[i][1],
      txt: ln.txt,
      stat: ln.stat,
    }));

    // Pre-build syntax token spans once per line -> zero innerHTML parsing or node allocation during 60-240fps playback!
    const lineNodes = SCRIPT.map((sp, idx) => {
      const row = document.createElement("div");
      row.className = "ghs-rline";
      const lnEl = document.createElement("span");
      lnEl.className = "ghs-rln";
      lnEl.textContent = `0${idx + 1}`;
      const txtEl = document.createElement("span");
      txtEl.className = "ghs-rtxt";
      const statEl = document.createElement("span");
      statEl.className = "ghs-rstat";

      const tokNodes = tokenizeCodeLine(sp.txt).map((tk) => {
        const el = document.createElement("span");
        if (tk.cls) el.className = tk.cls;
        txtEl.appendChild(el);
        return { el, text: tk.text, s: tk.s, e: tk.e, state: 0 };
      });
      const caretEl = document.createElement("span");
      caretEl.className = "ghs-caret";
      txtEl.appendChild(caretEl);

      row.append(lnEl, txtEl, statEl);
      railLinesEl.appendChild(row);
      return {
        row,
        stat: statEl,
        tokNodes,
        caretEl,
        caretShown: false,
        rowShown: false,
        lastChars: -1,
        statDone: false,
      };
    });

    const sound = createAntigravitySoundEngine(soundEnabled, TOTAL_DUR);
    const spec7 = new Float32Array(7);
    const lastEq = new Int16Array(eqBars.length);
    const sPtsBuf = new Float64Array(512);
    let viewW = window.innerWidth || 1280, viewH = window.innerHeight || 800, curDpr = 1;
    let sizeDirty = true;
    let adaptiveDprMul = 1;
    let slowFrameStreak = 0;
    let paintedFrames = 0;
    let lastVsyncPerf = -1;
    let fastVsyncStreak = 0;
    let nextPaintPerf = 0;
    const paintInterval = 1000 / 60;
    let mouseTargetX = 0, mouseTargetY = 0, mouseCurX = 0, mouseCurY = 0;
    let cachedRailRight = 0;
    let cachedRowCentersY = SCRIPT.map(() => 0);
    let lastClockStr = "";
    let lastGvecStr = "";
    let lastTitleOpacity = -1;
    let lastSubChars = -1;
    let lastCaretOn = -1;
    let cachedHzW = 0;
    let hzSparkShown = false;

    const measureRailGeometry = () => {
      try {
        const rr = railEl.getBoundingClientRect();
        cachedRailRight = rr.right;
        for (let i = 0; i < lineNodes.length; i++) {
          const r = lineNodes[i].row.getBoundingClientRect();
          cachedRowCentersY[i] = r.top + r.height * 0.5;
        }
        cachedHzW = horizonEl.offsetWidth || 0;
      } catch {}
    };

    // Changing either dimension discards the backing store. Coalesce resizes and reallocate
    // only immediately before a full paint, never while the last frame is fading on Skip.
    const syncSize = () => {
      const rawDpr = window.devicePixelRatio || 1;
      viewW = Math.max(320, window.innerWidth || 1280);
      viewH = Math.max(240, window.innerHeight || 800);
      const pxArea = viewW * viewH;
      const maxDpr = isWindowsHost
        ? (pxArea > 2600000 ? 1.0 : pxArea > 1600000 ? 1.15 : 1.35)
        : 2;
      curDpr = Math.max(0.72, Math.min(rawDpr, maxDpr) * adaptiveDprMul);
      const w = Math.round(viewW * curDpr), h = Math.round(viewH * curDpr);
      if (sizeDirty) measureRailGeometry();
      sizeDirty = false;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      ctx.setTransform(curDpr, 0, 0, curDpr, 0, 0);
    };
    const onWinResize = () => { sizeDirty = true; };
    window.addEventListener("resize", onWinResize);

    const onPointerMove = (ev) => {
      mouseTargetX = ((ev.clientX / Math.max(1, viewW)) - 0.5) * 2;
      mouseTargetY = ((ev.clientY / Math.max(1, viewH)) - 0.5) * 2;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    // On cold Antigravity boot, hold the dark cinema stage until any native loading cover hides,
    // the window reaches valid visible bounds (>= 560x360), workbench shell mounts & 2 clean VSync frames settle
    // so main.js bundle execution / React initial hydration never steals frames from the 3D choreography!
    const onVisibleStartCb = typeof opts.onVisibleStart === "function" ? opts.onVisibleStart : null;
    let visibleStartReported = false;
    const reportVisibleStart = () => {
      if (visibleStartReported) return;
      visibleStartReported = true;
      if (onVisibleStartCb) {
        try { onVisibleStartCb(); } catch {}
      }
    };
    let waitingForCover = Boolean(opts.waitForBoot && (opts.holdForCover || window.__ghHoldSplash));
    let bootSettled = !opts.waitForBoot;
    const bootMountPerf = performance.now();
    let settleBasePerf = bootMountPerf;
    let hiddenSincePerf = 0;
    let smallWinSincePerf = 0;
    let unfocusedSincePerf = 0;
    let deferredForFocus = false;
    let deferredExpireTimer = 0;
    let lastBootProbePerf = 0;
    let cleanVsyncStreak = 0;
    let prevAnimPerf = -1;
    let simElapsed = 0;
    let skipAt = -1;
    let masterAlpha = 1, masterScale = 1;
    let rafId = 0;
    let destroyed = false;
    let lastKeyElapsed = -1;
    let nextKeyGap = 0.052;
    let keyCount = 0;
    let cueIgnited = false;
    let cueConverge = false;
    let cuePhaseLock = false;
    let cueDissolve = false;
    let cueWordShimmer = false;

    const releaseFromCover = () => {
      if (!waitingForCover) return;
      waitingForCover = false;
      window.__ghHoldSplash = false;
      settleBasePerf = performance.now();
      unfocusedSincePerf = 0;
      cleanVsyncStreak = 0;
      lastBootProbePerf = 0;
      sizeDirty = true;
    };
    window.__ghReleaseSplash = releaseFromCover;

    const resumeFromDeferredFocus = () => {
      if (destroyed || !deferredForFocus) return;
      deferredForFocus = false;
      if (deferredExpireTimer) {
        clearTimeout(deferredExpireTimer);
        deferredExpireTimer = 0;
      }
      window.__ghSplashActive = true;
      try {
        if (typeof window.__ghSyncBgVideoState === "function") window.__ghSyncBgVideoState();
      } catch {}
      pausePreviewVideo();
      root.style.display = "";
      root.style.pointerEvents = "auto";
      unfocusedSincePerf = 0;
      settleBasePerf = performance.now();
      cleanVsyncStreak = 0;
      lastBootProbePerf = 0;
      sizeDirty = true;
      if (!rafId) rafId = requestAnimationFrame(renderFrame);
    };

    const onVisChange = () => {
      if (!destroyed && !document.hidden) {
        hiddenSincePerf = 0;
        if (deferredForFocus && document.hasFocus && document.hasFocus()) {
          resumeFromDeferredFocus();
          return;
        }
        if (!bootSettled) {
          settleBasePerf = performance.now();
          cleanVsyncStreak = 0;
          lastBootProbePerf = 0;
        }
        sizeDirty = true;
      }
    };
    const onWinFocus = () => {
      if (deferredForFocus) {
        resumeFromDeferredFocus();
      } else if (!destroyed && !bootSettled) {
        unfocusedSincePerf = 0;
      }
    };
    // Reactivate before the workbench focus handlers can wake a still-deferred video.
    document.addEventListener("visibilitychange", onVisChange, true);
    window.addEventListener("focus", onWinFocus, true);

    const triggerSkip = () => {
      if (destroyed || skipAt >= 0) return;
      if (deferredForFocus) {
        destroy();
        return;
      }
      waitingForCover = false;
      window.__ghHoldSplash = false;
      bootSettled = true;
      reportVisibleStart();
      skipAt = performance.now();
      root.style.pointerEvents = "none";
      sound.fadeOutAndClose();
    };

    btnSnd.addEventListener("click", (ev) => {
      ev.stopPropagation();
      soundEnabled = !soundEnabled;
      sound.setEnabled(soundEnabled);
      btnSnd.textContent = soundEnabled ? L.sndOn : L.sndOff;
      fetch(`http://127.0.0.1:${port}/api/pet-prefs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ soundEnabled }),
      }).catch(() => {});
    });
    btnSkip.addEventListener("click", (ev) => {
      ev.stopPropagation();
      triggerSkip();
    });
    btnMute.addEventListener("click", (ev) => {
      ev.stopPropagation();
      btnMute.textContent = L.muted;
      fetch(`http://127.0.0.1:${port}/api/pet-prefs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ splashMode: "off", splashEnabled: false }),
      }).catch(() => {});
      setTimeout(triggerSkip, 120);
    });
    const onRootDown = (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest(".ghs-actions")) return;
      // Prevent the user's focus-click on a freshly-launched window from accidentally skipping Frame 0
      if (!bootSettled || simElapsed < 0.70) return;
      triggerSkip();
    };
    const onKeyDown = (ev) => {
      if (deferredForFocus) return;
      if (ev.key === "Escape" || ev.key === " ") {
        if (ev.key === " " && (!bootSettled || simElapsed < 0.50)) return;
        ev.preventDefault();
        ev.stopPropagation();
        triggerSkip();
      }
    };
    root.addEventListener("pointerdown", onRootDown);
    window.addEventListener("keydown", onKeyDown, true);

    const destroy = (replacing = false) => {
      if (destroyed) return;
      destroyed = true;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (deferredExpireTimer) { clearTimeout(deferredExpireTimer); deferredExpireTimer = 0; }
      deferredForFocus = false;
      window.removeEventListener("resize", onWinResize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("focus", onWinFocus, true);
      document.removeEventListener("visibilitychange", onVisChange, true);
      root.removeEventListener("pointerdown", onRootDown);
      if (window.__ghReleaseSplash === releaseFromCover) {
        delete window.__ghReleaseSplash;
      }
      sound.fadeOutAndClose();
      try { canvas.width = 0; canvas.height = 0; } catch {}
      try { shadow.replaceChildren(); } catch {}
      if (activeDestroy === destroy) activeDestroy = null;
      if (!replacing) finalizeSplashExit();
    };
    activeDestroy = destroy;

    // ================================================================
    // v11 DETAIL PASS — shared geometry for boot scan, focus-lock brackets, lift-off floor,
    // rim comets & lock sparks (precomputed once per play -> no per-frame table building)
    // ================================================================
    const nBase = mono.baseA.length;
    let bbMinX = 1e9, bbMaxX = -1e9, bbMinY = 1e9, bbMaxY = -1e9, apexIdx = 0;
    const perimLens = new Float64Array(nBase + 1);
    for (let k = 0; k < nBase; k++) {
      const p = mono.baseA[k];
      const q = mono.baseA[(k + 1) % nBase];
      if (p.x < bbMinX) bbMinX = p.x;
      if (p.x > bbMaxX) bbMaxX = p.x;
      if (p.y < bbMinY) { bbMinY = p.y; apexIdx = k; }
      if (p.y > bbMaxY) bbMaxY = p.y;
      perimLens[k + 1] = perimLens[k] + Math.hypot(q.x - p.x, q.y - p.y);
    }
    const perimTotal = perimLens[nBase] || 1;
    const apexDist = perimLens[apexIdx];
    const perimScr = new Float64Array(nBase * 2);
    const perimAt = (d) => {
      let k = 0;
      while (k < nBase - 1 && perimLens[k + 1] <= d) k++;
      const b = (k + 1) % nBase;
      const L0 = perimLens[k], L1 = perimLens[k + 1];
      const f = L1 > L0 ? clamp01((d - L0) / (L1 - L0)) : 0;
      return [
        perimScr[k * 2] + (perimScr[b * 2] - perimScr[k * 2]) * f,
        perimScr[k * 2 + 1] + (perimScr[b * 2 + 1] - perimScr[k * 2 + 1]) * f,
        k,
      ];
    };
    const tracePerimSpan = (d0, d1) => {
      const s = perimAt(d0);
      ctx.moveTo(s[0], s[1]);
      let k = s[2];
      while (k < nBase - 1 && perimLens[k + 1] < d1) {
        k++;
        ctx.lineTo(perimScr[k * 2], perimScr[k * 2 + 1]);
      }
      const e = perimAt(d1);
      ctx.lineTo(e[0], e[1]);
    };
    const tracePerimWrapped = (dA, dB) => {
      const a = ((dA % perimTotal) + perimTotal) % perimTotal;
      const b = a + Math.min(perimTotal, dB - dA);
      if (b <= perimTotal) tracePerimSpan(a, b);
      else { tracePerimSpan(a, perimTotal); tracePerimSpan(0, b - perimTotal); }
    };
    const LOCK_AT_SEC = 0.575 * TOTAL_DUR;
    const lockSparks = [];
    {
      let s = 0x5eed11;
      const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
      for (let i = 0; i < 20; i++) {
        lockSparks.push({
          ang: (i / 20) * Math.PI * 2 + (r() - 0.5) * 0.30,
          len: 0.30 + Math.pow(r(), 0.8) * 0.78,
          w: 0.4 + r() * 0.6,
          a: 0.32 + r() * 0.36,
          delay: r() * 0.07,
          life: (0.42 + r() * 0.36) / Math.sqrt(speedScale),
          warm: r() < 0.42,
        });
      }
    }
    const GHOST_GLYPHS = "ΔΣΛΞΠΩΦΨΘΓ".split("");
    const HUD_FONT = isLight
      ? '500 9px "JetBrains Mono", "SF Mono", Consolas, monospace'
      : '500 8px "JetBrains Mono", "SF Mono", Consolas, monospace';
    const signed3 = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(3)}`;

    // Deep-space parallax starfield (fixed screen-fraction positions, 3 depth bands)
    const farStars = [];
    {
      let s = 0xfe11d;
      const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
      for (let i = 0; i < 84; i++) {
        farStars.push({
          x: r(), y: r(),
          d: i % 3,
          r: 0.45 + Math.pow(r(), 2.4) * 1.1,
          tw: r() * Math.PI * 2,
          twS: 1.2 + r() * 2.6,
          warm: r() < 0.3,
          cross: r() < 0.035,
        });
      }
    }
    // Reuse the same scratch space for both particle passes.
    const particleBuckets = Array.from({ length: 6 }, () => []);
    const dustColors = [themeCol(-0.7, 0.48), themeCol(0, 0.48), themeCol(0.7, 0.48)];
    const starAlphas = [0.075, 0.205, 0.35];
    // Hakimi α-Felis star-map: a cat head constellation that charts itself after the 0.000g lock
    const CAT_PTS = [
      [-0.25, -0.52], [-0.62, -0.98], [-0.86, -0.22], [-0.90, 0.26], [0.00, 0.76],
      [0.90, 0.26], [0.86, -0.22], [0.62, -0.98], [0.25, -0.52],
    ];
    const CAT_EYES = [[-0.36, 0.04], [0.36, 0.04]];
    const CAT_SEGS = CAT_PTS.length; // closed loop (inner-ear forehead line closes it)

    // Project traces with the camera at draw time. Only the advancing tips, pulse,
    // ticks and labels are dynamic. The same gradient also works across DPR changes.
    const traceArt = mono.traces.map(T => {
      const first = T.pts[0], last = T.pts[T.pts.length - 1];
      const colA = themeCol(first[1], T.back ? 0.14 : 0.48);
      const colB = themeCol(last[1], T.back ? 0.14 : 0.48);
      const fade = (edge) => {
        const g = ctx.createLinearGradient(first[0], first[1], last[0], last[1]);
        g.addColorStop(0, rgbaStr(colA, 0));
        g.addColorStop(edge, rgbaStr(colA, 1));
        g.addColorStop(1 - edge, rgbaStr(colB, 1));
        g.addColorStop(1, rgbaStr(colB, 0));
        return g;
      };
      const path = hasPath2D ? new Path2D() : null;
      if (path) {
        path.moveTo(first[0], first[1]);
        for (let i = 1; i < T.pts.length; i++) path.lineTo(T.pts[i][0], T.pts[i][1]);
      }
      return { path, main: fade(0.14), twin: T.twin ? fade(0.20) : null };
    });
    const strokeTrace = (T, fullPath, maxDist) => {
      if (fullPath) {
        ctx.stroke(fullPath);
        return;
      }
      ctx.beginPath();
      ctx.moveTo(T.pts[0][0], T.pts[0][1]);
      for (let k = 1; k < T.pts.length; k++) {
        const s0 = T.segLens[k - 1], s1 = T.segLens[k];
        if (s0 >= maxDist) break;
        const f = Math.min(1, (maxDist - s0) / Math.max(1e-4, s1 - s0));
        const a = T.pts[k - 1], b = T.pts[k];
        ctx.lineTo(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
      }
      ctx.stroke();
    };

    function renderFrame(nowPerf) {
      if (destroyed) return;
      try {
        paintFrame(nowPerf);
      } catch (error) {
        // A lost context or failed paint must never strand an opaque overlay or a paused video.
        destroy();
        throw error;
      }
    }

    function paintFrame(nowPerf) {
      if (skipAt >= 0) {
        const sp = clamp01((nowPerf - skipAt) / 240);
        if (sp >= 1) { destroy(); return; }
        // Continue from the current dissolve opacity/scale, including a late Escape.
        root.style.opacity = (masterAlpha * (1 - easeOutCubic(sp))).toFixed(3);
        root.style.transform = `scale(${(masterScale + 0.018 * sp).toFixed(4)})`;
        rafId = requestAnimationFrame(renderFrame);
        return;
      }
      if (!mistCanvas && !document.hidden) mistCanvas = mistBake.next().value;
      if (!bootSettled) {
        if (waitingForCover) {
          if (!window.__ghHoldSplash || nowPerf - bootMountPerf >= 9000) {
            waitingForCover = false;
            window.__ghHoldSplash = false;
            settleBasePerf = nowPerf;
            cleanVsyncStreak = 0;
            lastBootProbePerf = 0;
            sizeDirty = true;
          } else {
            rafId = requestAnimationFrame(renderFrame);
            return;
          }
        }
        if (document.hidden) {
          if (!hiddenSincePerf) hiddenSincePerf = nowPerf;
          if (nowPerf - hiddenSincePerf >= 25000) {
            destroy();
            return;
          }
          settleBasePerf = nowPerf;
          cleanVsyncStreak = 0;
          lastBootProbePerf = 0;
          rafId = requestAnimationFrame(renderFrame);
          return;
        }
        hiddenSincePerf = 0;

        const curW = window.innerWidth || 0;
        const curH = window.innerHeight || 0;
        if (curW < 560 || curH < 360) {
          if (curW > 0 && curH > 0) {
            if (!smallWinSincePerf) smallWinSincePerf = nowPerf;
            if (nowPerf - smallWinSincePerf >= 2500) {
              destroy();
              return;
            }
          } else if (nowPerf - bootMountPerf >= 12000) {
            destroy();
            return;
          }
          settleBasePerf = nowPerf;
          cleanVsyncStreak = 0;
          lastBootProbePerf = 0;
          rafId = requestAnimationFrame(renderFrame);
          return;
        }
        smallWinSincePerf = 0;
        // Antigravity runs with --disable-features=CalculateNativeWinOcclusion, so document.hidden stays false
        // even when relaunched behind another app (e.g. after auto-update!). Wait briefly (1.2s) for foreground focus;
        // if still unfocused, release the dark veil so dual-monitor isn't blocked and ignite cleanly when user focuses!
        // On Linux/Wayland, document.hasFocus() can stay false during initial compositor focus handoff, which caused
        // the splash to defer and pop up late after the user was already inside Antigravity; play immediately on Linux only.
        const isLinuxHost =
          !/Mac|Win/i.test(navigator.platform || "") &&
          (/Linux|X11/i.test(navigator.platform || "") || /Linux/i.test(navigator.userAgent || ""));
        if (!isLinuxHost && typeof document.hasFocus === "function" && !document.hasFocus()) {
          if (!unfocusedSincePerf) unfocusedSincePerf = nowPerf;
          if (nowPerf - unfocusedSincePerf < 1200) {
            settleBasePerf = nowPerf;
            cleanVsyncStreak = 0;
            lastBootProbePerf = 0;
            rafId = requestAnimationFrame(renderFrame);
            return;
          }
          deferredForFocus = true;
          rafId = 0;
          root.style.display = "none";
          root.style.pointerEvents = "none";
          finalizeSplashExit();
          deferredExpireTimer = setTimeout(() => {
            deferredExpireTimer = 0;
            if (deferredForFocus && !destroyed) destroy();
          }, 90000);
          return;
        }
        unfocusedSincePerf = 0;

        const waitedMs = nowPerf - settleBasePerf;
        const dtPre = lastBootProbePerf > 0 ? nowPerf - lastBootProbePerf : 999;
        lastBootProbePerf = nowPerf;
        const shellReady =
          waitedMs >= (isLinuxHost ? 300 : 900) ||
          (document.readyState === "complete" &&
            Boolean(
              document.querySelector(
                '.agy-shell, .agy-inset-shell, .monaco-workbench, [role="navigation"][aria-label="Sidebar"], .surface-composer'
              )
            ));
        if (shellReady) {
          if (dtPre > 0 && dtPre <= 38) cleanVsyncStreak++;
          else cleanVsyncStreak = 0;
          if (cleanVsyncStreak >= (isLinuxHost ? 1 : 2) || waitedMs >= (isLinuxHost ? 450 : 1250)) {
            bootSettled = true;
            reportVisibleStart();
          }
        }
        if (!bootSettled) {
          rafId = requestAnimationFrame(renderFrame);
          return;
        }
      }
      if (!visibleStartReported) reportVisibleStart();
      if (destroyed) return;

      let stepDown = false;
      if (isWindowsHost) {
        // Only pace a sustained high-refresh stream. Short, isolated DWM intervals on
        // 60/75 Hz displays are genuine paints. Round each deadline to the nearest
        // refresh and carry the remainder (144 Hz alternates two and three ticks).
        const tick = nowPerf - lastVsyncPerf;
        fastVsyncStreak = lastVsyncPerf >= 0 && tick > 0 && tick < 11.5 ? fastVsyncStreak + 1 : 0;
        lastVsyncPerf = nowPerf;
        if (fastVsyncStreak >= 2) {
          if (nowPerf + tick * 0.5 < nextPaintPerf) {
            rafId = requestAnimationFrame(renderFrame);
            return;
          }
          nextPaintPerf += paintInterval;
        } else {
          nextPaintPerf = nowPerf + paintInterval;
        }
        if (adaptiveDprMul === 1 && paintedFrames >= 3) {
          const paintMs = nowPerf - prevAnimPerf;
          slowFrameStreak = paintMs > 30 && paintMs < 250 ? slowFrameStreak + 1 : 0;
          if (slowFrameStreak >= 3 && curDpr > 0.78) {
            slowFrameStreak = 0;
            adaptiveDprMul = 0.78;
            stepDown = true;
          }
        }
      }
      // Only advance on a painted frame. The elapsed delta includes skipped refreshes.
      if (prevAnimPerf >= 0) {
        const rawDt = Math.max(0, (nowPerf - prevAnimPerf) / 1000);
        simElapsed += Math.min(rawDt, simElapsed < 0.65 ? 0.050 : 0.110);
      }
      prevAnimPerf = nowPerf;
      paintedFrames++;
      if (sizeDirty || stepDown) syncSize();
      const elapsed = simElapsed;
      const norm = clamp01(elapsed / TOTAL_DUR);

      mouseCurX += (mouseTargetX - mouseCurX) * 0.08;
      mouseCurY += (mouseTargetY - mouseCurY) * 0.08;

      if (!cueIgnited) {
        cueIgnited = true;
        // Start WebAudio WASAPI graph in next macrotask after Frame 0 paints so audio driver open never blocks Frame 0!
        setTimeout(() => {
          if (!destroyed && skipAt < 0) sound.igniteField();
        }, 0);
      }

      if (elapsed >= DISSOLVE_AT) {
        if (!cueDissolve) {
          cueDissolve = true;
          sound.dissolveTail();
        }
        root.style.pointerEvents = "none";
        const dp = clamp01((elapsed - DISSOLVE_AT) / (TOTAL_DUR - DISSOLVE_AT));
        masterAlpha = 1 - easeInOutCubic(dp);
        masterScale = 1 + 0.028 * easeOutCubic(dp);
        if (dp >= 1 || masterAlpha < 0.015) { destroy(); return; }
        root.style.opacity = masterAlpha.toFixed(3);
        root.style.transform = `scale(${masterScale.toFixed(4)})`;
      }
      // Outro: on the natural dissolve the whole field is released upward (true antigravity exit)
      const outP = elapsed >= DISSOLVE_AT
        ? clamp01((elapsed - DISSOLVE_AT) / Math.max(0.05, TOTAL_DUR - DISSOLVE_AT))
        : 0;
      const outE = outP * outP;

      // Update live 7-bar audio/gravity spectrum micro-meter (GPU transform-only inside ShadowRoot -> zero layout reflow!)
      if (soundEnabled) sound.readSpectrum7(spec7);
      for (let b = 0; b < eqBars.length; b++) {
        const v = soundEnabled
          ? spec7[b]
          : 0.14 + 0.22 * Math.abs(Math.sin(elapsed * 2.4 + b * 0.7));
        const level = Math.round(Math.max(0.2, Math.min(1, v)) * 1000);
        if (lastEq[b] === level) continue;
        lastEq[b] = level;
        eqBars[b].style.transform = `scaleY(${level / 1000})`;
      }

      // Live-coding rail (compositor-only transform + opacity + pre-built token text slicing -> zero innerHTML / zero layout thrash!)
      const railFadeOut = easeInOutCubic(clamp01((norm - 0.60) / 0.07));
      const railAlpha = easeOutCubic(clamp01(norm / 0.07)) * (1 - railFadeOut);
      if (!railDone) {
        railEl.style.opacity = railAlpha.toFixed(3);
        railEl.style.transform = `translate3d(0,${(railFadeOut * 8).toFixed(1)}px,0)`;
        railProgEl.style.transform = `scaleX(${clamp01(norm / 0.57).toFixed(4)})`;
        railDone = railFadeOut === 1;
      }

      let activeLineIdx = 0;
      for (let i = 0; i < SCRIPT.length; i++) {
        const sp = SCRIPT[i];
        const nd = lineNodes[i];
        if (norm < sp.s) continue;
        activeLineIdx = i;
        if (nd.statDone) continue;
        if (!nd.rowShown) {
          nd.rowShown = true;
          nd.row.style.opacity = "1";
        }
        const f = clamp01((norm - sp.s) / Math.max(0.02, sp.e - sp.s));
        const chars = Math.floor(f * sp.txt.length);
        const typing = f < 1;
        if (chars !== nd.lastChars || (!typing && !nd.statDone)) {
          const grew = chars > nd.lastChars;
          nd.lastChars = chars;
          for (let ti = 0; ti < nd.tokNodes.length; ti++) {
            const tk = nd.tokNodes[ti];
            if (chars <= tk.s) {
              if (tk.state !== 0) { tk.el.textContent = ""; tk.state = 0; }
            } else if (chars >= tk.e) {
              if (tk.state !== 2) { tk.el.textContent = tk.text; tk.state = 2; }
            } else {
              tk.el.textContent = tk.text.slice(0, chars - tk.s);
              tk.state = 1;
            }
          }
          if (nd.caretShown !== typing) {
            nd.caretShown = typing;
            nd.caretEl.style.display = typing ? "inline-block" : "none";
          }
          if (typing && grew && chars > 0 && skipAt < 0 && (elapsed - lastKeyElapsed >= nextKeyGap)) {
            const ch = sp.txt[Math.max(0, chars - 1)] || "a";
            sound.typingKey(ch, keyCount, f);
            lastKeyElapsed = elapsed;
            const cadence = [0.044, 0.056, 0.041, 0.068, 0.048, 0.040, 0.062, 0.052];
            const boundaryBreath = (ch === " " || ch === "," || ch === "{" || ch === "(") ? 0.016 : 0;
            nextKeyGap = (cadence[keyCount % cadence.length] + boundaryBreath) / Math.sqrt(speedScale);
            keyCount++;
          }
          if (!typing && !nd.statDone) {
            nd.statDone = true;
            if (skipAt < 0) {
              sound.typingEnter(i);
              lastKeyElapsed = elapsed;
              nextKeyGap = 0.075 / Math.sqrt(speedScale);
            }
            if (sp.stat) {
              nd.stat.textContent = sp.stat;
              nd.stat.classList.add("flash");
              if (skipAt < 0 && i < SCRIPT.length - 1) sound.stageLock(i);
            }
          }
        }
      }

      if (!cueConverge && skipAt < 0 && norm >= 0.18) {
        cueConverge = true;
        sound.tectonicConverge();
      }
      if (!cuePhaseLock && skipAt < 0 && norm >= 0.575) {
        cuePhaseLock = true;
        sound.phaseLockImpact();
      }

      const gFactor = Math.max(0, 1 - easeInOutCubic(clamp01((norm - 0.12) / 0.455)));
      const nextGvec = gFactor <= 0.002 ? "G: 0.000g [ZERO-G]" : `G: ${gFactor.toFixed(2)}g`;
      if (nextGvec !== lastGvecStr) {
        lastGvecStr = nextGvec;
        gvecEl.textContent = nextGvec;
      }

      // Center-outward staggered optical letter reveal on ANTIGRAVITY wordmark (norm 0.67 -> 0.85)
      const wordStage = clamp01((norm - 0.67) / 0.18);
      const nextTitleOp = wordStage > 0 ? 1 : 0;
      if (nextTitleOp !== lastTitleOpacity) {
        lastTitleOpacity = nextTitleOp;
        titleEl.style.opacity = String(nextTitleOp);
      }
      if (outP > 0) {
        titleEl.style.transform = `translate3d(-50%,${(-outE * 14).toFixed(1)}px,0)`;
      }
      if (wordStage > 0) {
        const midIdx = (charEls.length - 1) * 0.5;
        for (let ci = 0; ci < charEls.length; ci++) {
          const distFromMid = Math.abs(ci - midIdx) / midIdx; // 0 at center 'R', 1 at outer 'A'/'Y'
          const raw = clamp01((wordStage - distFromMid * 0.34) / 0.66);
          // Cipher-decode: a flickering glyph ghost resolves first, then the crystal letter lands through it
          const cProg = easeOutQuint(clamp01((raw - 0.26) / 0.74));
          if (letterReveal[ci] !== cProg) {
            letterReveal[ci] = cProg;
            charEls[ci].style.opacity = cProg.toFixed(3);
            charEls[ci].style.transform = `translate3d(0,${((1 - cProg) * 9).toFixed(1)}px,0)`;
          }
          const gn = ghostNodes[ci];
          if (!gn) continue;
          const ga = raw > 0 && raw < 0.46
            ? Math.min(1, raw * 16) * (1 - easeInOutCubic(clamp01((raw - 0.24) / 0.22)))
            : 0;
          if (ga > 0.01) {
            const gi = (Math.floor(elapsed * 26) + ci * 7) % GHOST_GLYPHS.length;
            if (gn.idx !== gi) {
              gn.idx = gi;
              gn.el.textContent = GHOST_GLYPHS[gi];
            }
            gn.el.style.opacity = (ga * (isLight ? 0.8 : 0.6)).toFixed(3);
            gn.shown = true;
          } else if (gn.shown) {
            gn.shown = false;
            gn.idx = -1;
            gn.el.textContent = "";
            gn.el.style.opacity = "0";
          }
        }
        const hzProg = easeOutQuint(clamp01((wordStage - 0.08) / 0.78));
        horizonEl.style.opacity = hzProg.toFixed(3);
        horizonEl.style.transform = `scaleX(${(0.18 + 0.82 * hzProg).toFixed(3)})`;

        // Typewriter sub-line with live block caret (hidden remainder reserves width -> zero re-centering jitter)
        const subProg = clamp01((norm - 0.72) / 0.11);
        const subChars = Math.round(subProg * SUB_STR.length);
        if (subChars !== lastSubChars) {
          lastSubChars = subChars;
          subTypedEl.textContent = SUB_STR.slice(0, subChars);
          subRestEl.textContent = SUB_STR.slice(subChars);
        }
        const caretOn = subProg > 0 && (subProg < 1 || Math.floor(elapsed * 4) % 2 === 0) ? 1 : 0;
        if (caretOn !== lastCaretOn) {
          lastCaretOn = caretOn;
          subCaretEl.style.opacity = String(caretOn);
        }

        // Pearl spark gliding along the optical horizon once it has fully drawn
        const spT = clamp01((norm - 0.745) / 0.10);
        if (spT > 0 && spT < 1 && cachedHzW > 0) {
          hzSparkShown = true;
          hzSparkEl.style.opacity = Math.sin(spT * Math.PI).toFixed(3);
          hzSparkEl.style.transform = `translate3d(${(easeInOutCubic(spT) * cachedHzW - 9).toFixed(1)}px,0,0)`;
        } else if (hzSparkShown) {
          hzSparkShown = false;
          hzSparkEl.style.opacity = "0";
        }

        // Background position can repaint text. Only touch the letters under the glint.
        const glT = clamp01((norm - 0.762) / 0.08);
        if (glT > 0 && !sweepDone) {
          sweepDone = glT >= 1;
          const nCh = charEls.length;
          for (let ci = 0; ci < nCh; ci++) {
            const u = clamp01((glT * (nCh + 3) - ci) / 3);
            if (letterSweep[ci] === u) continue;
            letterSweep[ci] = u;
            charEls[ci].style.backgroundPosition = `${((1 - easeInOutCubic(u)) * 100).toFixed(1)}% 0, 0 0`;
          }
        }
      }
      if (!cueWordShimmer && skipAt < 0 && norm >= 0.70) {
        cueWordShimmer = true;
        sound.wordShimmer();
      }
      const nextClock = `${tone.tag} · T+${elapsed.toFixed(1)}s`;
      timelineBarEl.style.transform = `scaleX(${norm.toFixed(4)})`;
      if (nextClock !== lastClockStr) {
        lastClockStr = nextClock;
        clockEl.textContent = nextClock;
      }

      // ================================================================
      // CANVAS: 4K CINEMA 3D TECTONIC MONOLITH & ZERO-G FIELD
      // ================================================================
      const W = viewW, H = viewH;
      const c = ctx;
      c.clearRect(0, 0, W, H);

      // 0.000g lock micro camera shake (decays in ~0.3s; scaled down on small windows)
      const lockAgeS = elapsed - LOCK_AT_SEC;
      let shakeX = 0, shakeY = 0;
      if (lockAgeS > 0 && lockAgeS < 0.42 && skipAt < 0) {
        const sk = Math.exp(-lockAgeS * 13) * Math.min(1, W / 900);
        shakeX = Math.sin(lockAgeS * 97) * 1.8 * sk;
        shakeY = Math.cos(lockAgeS * 71) * 1.3 * sk;
      }
      const cx = W * 0.50 + shakeX;
      // Subtle cinema anamorphic camera dolly push-in (0.945 -> 1.00 -> 1.028)
      const camDolly = 0.945 + 0.055 * easeOutCubic(clamp01(norm / 0.58)) + 0.028 * clamp01((norm - 0.58) / 0.42);
      // In short windows leave room for the top ruler and the four-line code rail.
      const compact = isLight && H < 560;
      const stage = Math.min(W * 0.34, H * 0.37);
      const span = compact ? Math.min(stage, Math.max(64, (H - 234) / 1.34)) : stage;
      const cy = (compact ? Math.max(62 + span * 0.65, H - 175 - span * 0.66) : H * 0.450) + shakeY;
      const S = span * camDolly;

      const traceDrawProg = easeOutCubic(clamp01((norm - 0.03) / 0.34));
      const mistIn = easeOutCubic(clamp01((norm - 0.05) / 0.32));
      const lockPulse = Math.exp(-Math.pow((norm - 0.582) / 0.058, 2));
      const bloom = Math.sin(clamp01((norm - 0.52) / 0.38) * Math.PI) * 0.90 + lockPulse * 0.36;
      const seamBreath = 0.21 + 0.13 * Math.sin(elapsed * 1.45) + bloom * 0.26;
      const gl = 1 + bloom * 0.40;

      const sweepActive = norm > 0.38 && norm < 0.88;
      const sweepPos = -1.25 + clamp01((norm - 0.38) / 0.43) * 2.55;

      const camParX = Math.sin(elapsed * 0.65) * 0.16 + mouseCurX * 0.36;
      const camParY = Math.cos(elapsed * 0.52) * 0.12 + mouseCurY * 0.28;
      const pXY = (lx, ly, lz = 0) => ({
        x: cx + lx * S + camParX * (lz * S * 0.44),
        y: cy + ly * S + camParY * (lz * S * 0.34),
      });

      // -1. Deep-space parallax starfield (batched by color & quantized alpha band -> 6 fills vs 84 state switches/frame!)
      {
        const stIn = easeOutCubic(clamp01(norm / 0.16));
        if (stIn > 0.01) {
          c.save();
          const baseBoost = stIn * (1 + lockPulse * 0.6);
          const buckets = particleBuckets;
          for (const bucket of buckets) bucket.length = 0;
          for (let i = 0; i < farStars.length; i++) {
            const st = farStars[i];
            const par = (st.d + 1) * 2.2;
            const sx = st.x * W - camParX * par - mouseCurX * par * 0.8;
            const sy = st.y * H - camParY * par - mouseCurY * par * 0.6 - outE * (st.d + 1) * 10;
            const tw = 0.55 + 0.45 * Math.sin(elapsed * st.twS + st.tw);
            // Sort by intrinsic brightness. Applying the entrance/lock boost twice
            // makes stars jump between tiers and doubles the brightness of the arms.
            const a = tw * (0.20 + st.d * 0.11);
            if (a * baseBoost < 0.02) continue;
            const tier = a < 0.14 ? 0 : a < 0.28 ? 1 : 2;
            buckets[(st.warm ? 3 : 0) + tier].push(sx, sy, st.r);
            if (st.cross && tw > 0.7) {
              const arm = 2.5 + st.r * 2.2;
              c.fillStyle = rgbaStr(line, a * baseBoost * 0.5);
              c.fillRect(sx - arm, sy - 0.3, arm * 2, 0.6);
              c.fillRect(sx - 0.3, sy - arm, 0.6, arm * 2);
            }
          }
          for (let bi = 0; bi < 6; bi++) {
            const arr = buckets[bi];
            if (!arr.length) continue;
            const col = bi >= 3 ? tone.sakura : line;
            c.fillStyle = rgbaStr(col, Math.min(0.88, starAlphas[bi % 3] * baseBoost));
            c.beginPath();
            for (let j = 0; j < arr.length; j += 3) {
              const sx = arr[j], sy = arr[j + 1], sr = arr[j + 2];
              c.rect(sx - sr * 0.5, sy - sr * 0.5, sr, sr);
            }
            c.fill();
          }
          c.restore();
        }
      }

      // 0. Deep-Space Zero-G Vertical Antigravity Lift Filaments
      if (norm > 0.05) {
        const fluxIn = easeOutCubic(clamp01((norm - 0.05) / 0.30));
        c.save();
        c.lineWidth = 0.45;
        const boostLift = 1 + lockPulse * 1.1;
        for (let i = 0; i < mono.fluxLines.length; i++) {
          const fl = mono.fluxLines[i];
          const cyc = ((fl.yOff - elapsed * fl.spd * speedScale * boostLift) % 2.4 + 2.4) % 2.4 - 1.2;
          const pTop = pXY(fl.x, cyc - fl.len * 0.5, fl.z);
          const pBot = pXY(fl.x, cyc + fl.len * 0.5, fl.z);
          const edgeEnv = Math.sin(clamp01((cyc + 1.2) / 2.4) * Math.PI);
          const alpha = fl.a * fluxIn * edgeEnv * (1 + bloom * 0.48);
          if (alpha < 0.008) continue;
          const fg = c.createLinearGradient(pTop.x, pTop.y, pBot.x, pBot.y);
          const col = themeCol(cyc, 0.35);
          fg.addColorStop(0, rgbaStr(line, alpha));
          fg.addColorStop(0.45, rgbaStr(col, alpha * 0.65));
          fg.addColorStop(1, rgbaStr(col, 0));
          c.strokeStyle = fg;
          c.beginPath();
          c.moveTo(pTop.x, pTop.y);
          c.lineTo(pBot.x, pBot.y);
          c.stroke();
        }
        c.restore();
      }

      // Helper: Depth-Occluded 3D Tilted Equatorial Antigravity Orbit Halo (back half vs front half!)
      const orbitIn = easeOutCubic(clamp01((norm - 0.10) / 0.36));
      const drawOrbitHalo = (isBackHalf) => {
        if (orbitIn <= 0.01) return;
        const rx = S * (0.76 + lockPulse * 0.025);
        const ry = S * 0.165;
        const tilt = -0.155; // graceful aerospace oblique tilt
        const cosT = Math.cos(tilt), sinT = Math.sin(tilt);
        const oyCenter = cy + 0.08 * S + camParY * (isBackHalf ? -6 : 6);
        const oxCenter = cx + camParX * (isBackHalf ? -8 : 8);

        const a0 = isBackHalf ? Math.PI : 0;
        const a1 = isBackHalf ? Math.PI * 2 : Math.PI;

        c.save();
        // Keep both orbital hairlines smooth without tessellating them in JS.
        c.beginPath();
        c.ellipse(oxCenter, oyCenter, rx, ry, tilt, a0, a1);
        const orbitOpacity = isLight ? (isBackHalf ? 0.34 : 0.58) : (isBackHalf ? 0.16 : 0.34);
        const baseAlpha = orbitIn * orbitOpacity * (1 + bloom * 0.45);
        c.strokeStyle = rgbaStr(isBackHalf ? tone.peri : line, Math.min(0.78, baseAlpha));
        c.lineWidth = isLight ? (isBackHalf ? 0.7 : 1) : (isBackHalf ? 0.5 : 0.75);
        c.stroke();

        // Secondary dashed inner vernier ring
        c.beginPath();
        c.setLineDash([2.5, 6.5]);
        c.ellipse(oxCenter, oyCenter, rx * 0.88, ry * 0.88, tilt, a0, a1);
        c.strokeStyle = rgbaStr(ink.lav, baseAlpha * 0.65);
        c.lineWidth = isLight ? 0.6 : 0.45;
        c.stroke();
        c.setLineDash([]);

        // 2 Counter-orbiting diamond micro-satellites riding the primary orbit
        for (let sat = 0; sat < 2; sat++) {
          const ang = ((elapsed * (sat === 0 ? 0.85 : -0.62) * speedScale + sat * 3.14) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          const inThisHalf = isBackHalf ? (ang >= Math.PI) : (ang < Math.PI);
          // Clip the trail at the exact depth boundary, including a wrap through zero.
          // A gradient along the visible chord replaces twelve individual strokes.
          const dir = sat === 0 ? 1 : -1;
          const head = !inThisHalf && isBackHalf && ang < Math.PI / 2 ? ang + 2 * Math.PI
            : !inThisHalf && !isBackHalf && ang > 1.5 * Math.PI ? ang - 2 * Math.PI : ang;
          const tail = head - dir * 0.62;
          const start = Math.max(a0, Math.min(a1, tail));
          const end = Math.max(a0, Math.min(a1, head));
          if (Math.abs(end - start) > 1e-5) {
            const x0 = Math.cos(start) * rx, y0 = Math.sin(start) * ry;
            const x1 = Math.cos(end) * rx, y1 = Math.sin(end) * ry;
            const trail = c.createLinearGradient(
              oxCenter + x0 * cosT - y0 * sinT, oyCenter + x0 * sinT + y0 * cosT,
              oxCenter + x1 * cosT - y1 * sinT, oyCenter + x1 * sinT + y1 * cosT
            );
            for (let j = 0; j <= 4; j++) {
              const f = j / 4;
              const t = (start + (end - start) * f - tail) / (dir * 0.62);
              trail.addColorStop(f, rgbaStr(isLight ? ink.peri : tone.pearl, Math.min(0.7, baseAlpha * 1.5 * t * t)));
            }
            c.strokeStyle = trail;
            c.lineWidth = isBackHalf ? 0.5 : 0.75;
            c.beginPath();
            c.ellipse(oxCenter, oyCenter, rx, ry, tilt, start, end, dir < 0);
            c.stroke();
          }
          if (!inThisHalf) continue;
          const ex = Math.cos(ang) * rx;
          const ey = Math.sin(ang) * ry;
          const sx = oxCenter + ex * cosT - ey * sinT;
          const sy = oyCenter + ex * sinT + ey * cosT;
          const r = isBackHalf ? 2.0 : 2.9;
          c.fillStyle = rgbaStr(isLight ? ink.peri : tone.pearl, Math.min(0.95, baseAlpha * 2.2));
          c.beginPath();
          c.moveTo(sx, sy - r);
          c.lineTo(sx + r, sy);
          c.lineTo(sx, sy + r);
          c.lineTo(sx - r, sy);
          c.closePath();
          c.fill();
        }
        c.restore();
      };

      // Helper: draw progressive 45deg/90deg twin-channel traces + hollow micro-diamonds + aerospace datum tags
      const drawTraces = (isBack) => {
        if (traceDrawProg <= 0.005) return;
        for (let i = 0; i < mono.traces.length; i++) {
          const T = mono.traces[i];
          if (T.back !== isBack) continue;
          const localProg = clamp01((traceDrawProg - (i % 5) * 0.06) / 0.76);
          if (localProg <= 0.005) continue;

          const maxDist = T.total * easeOutCubic(localProg);
          const art = traceArt[i];
          const origin = pXY(0, 0, T.z);
          const scale = S * curDpr;
          c.save();
          c.setTransform(scale, 0, 0, scale, origin.x * curDpr, origin.y * curDpr);
          const full = localProg >= 1 && art.path;
          c.globalAlpha = Math.min(0.95, T.a * gl);
          c.strokeStyle = art.main;
          c.lineWidth = T.w / S;
          strokeTrace(T, full, maxDist);
          if (art.twin) {
            c.globalAlpha = T.a * 0.46 * gl;
            c.strokeStyle = art.twin;
            c.lineWidth = 0.44 / S;
            c.translate(T.twin, 0);
            strokeTrace(T, full, maxDist);
          }
          c.restore();

          if (T.ticks && localProg > 0.62 && T.pts.length >= 6) {
            c.strokeStyle = rgbaStr(line, Math.min(0.82, 0.34 * gl * clamp01((localProg - 0.62) * 3)));
            c.lineWidth = 0.50;
            c.beginPath();
            const a = pXY(T.pts[4][0], T.pts[4][1], T.z);
            const b = pXY(T.pts[5][0], T.pts[5][1], T.z);
            for (let tk = 1; tk <= 10; tk++) {
              const ty = a.y + ((b.y - a.y) * tk) / 11;
              const tl = tk === 5 ? 6.0 : tk % 2 === 0 ? 3.4 : 2.1;
              c.moveTo(a.x + 2.5, ty);
              c.lineTo(a.x + 2.5 + tl, ty);
            }
            c.stroke();
          }

          if (T.diamondIdx > 0 && T.diamondIdx < T.pts.length && maxDist >= T.segLens[T.diamondIdx]) {
            const pt = T.pts[T.diamondIdx];
            const jPt = pXY(pt[0], pt[1], T.z);
            const dR = Math.max(2.7, S * 0.0125);
            c.save();
            c.fillStyle = tone.bg1;
            c.strokeStyle = rgbaStr(themeCol(T.pts[T.diamondIdx][1], 0.65), Math.min(0.96, 0.78 * gl));
            c.lineWidth = 0.78;
            c.beginPath();
            c.moveTo(jPt.x, jPt.y - dR);
            c.lineTo(jPt.x + dR, jPt.y);
            c.lineTo(jPt.x, jPt.y + dR);
            c.lineTo(jPt.x - dR, jPt.y);
            c.closePath();
            c.fill();
            c.stroke();
            if (bloom > 0.12) {
              c.fillStyle = rgbaStr(line, Math.min(0.92, bloom * 0.7));
              c.fillRect(jPt.x - 0.7, jPt.y - 0.7, 1.4, 1.4);
            }
            // Micro-etched aerospace coordinate callout beside key diamond nodes (routed cleanly outside vertical traces!)
            if (T.tag && localProg > 0.85 && W >= 760) {
              const tagAlpha = clamp01((localProg - 0.85) * 6) * (isLight ? 0.84 : 0.30) * gl;
              const dir = T.tagDir || (T.pts[T.diamondIdx][0] >= 0 ? 1 : -1);
              const reach = Math.abs(T.tagOffX || 22);
              c.strokeStyle = rgbaStr(tone.peri, tagAlpha * 0.75);
              c.lineWidth = 0.4;
              c.beginPath();
              c.moveTo(jPt.x + dir * (dR + 2), jPt.y);
              c.lineTo(jPt.x + dir * (dR + 9), jPt.y - 5);
              c.lineTo(jPt.x + dir * (dR + reach), jPt.y - 5);
              c.stroke();
              c.font = HUD_FONT;
              c.fillStyle = rgbaStr(tone.pearl, Math.min(isLight ? 0.86 : 0.46, tagAlpha));
              c.textAlign = dir > 0 ? "left" : "right";
              c.fillText(T.tag, jPt.x + dir * (dR + reach + 4), jPt.y - 2.5);
            }
            c.restore();
          }

          if (T.pulse && localProg > 0.45) {
            const ph = (elapsed * T.spd * speedScale + T.phase) % 1;
            const dist0 = Math.max(0, ph * T.total - 0.17);
            const dist1 = Math.min(maxDist, ph * T.total + 0.035);
            if (dist1 > dist0) {
              const fade = Math.sin(ph * Math.PI);
              c.strokeStyle = rgbaStr(line, Math.min(0.95, (0.58 + bloom * 0.36) * fade));
              c.lineWidth = T.w + 0.55;
              c.beginPath();
              let started = false;
              for (let k = 1; k < T.pts.length; k++) {
                const s0 = T.segLens[k - 1], s1 = T.segLens[k];
                if (s1 < dist0 || s0 > dist1) continue;
                const segL = Math.max(1e-4, s1 - s0);
                const f0 = Math.max(0, (dist0 - s0) / segL);
                const f1 = Math.min(1, (dist1 - s0) / segL);
                const a = T.pts[k - 1], b = T.pts[k];
                const ax = origin.x + (a[0] + (b[0] - a[0]) * f0) * S;
                const ay = origin.y + (a[1] + (b[1] - a[1]) * f0) * S;
                const bx = origin.x + (a[0] + (b[0] - a[0]) * f1) * S;
                const by = origin.y + (a[1] + (b[1] - a[1]) * f1) * S;
                if (!started) { c.moveTo(ax, ay); started = true; }
                else c.lineTo(ax, ay);
                c.lineTo(bx, by);
              }
              c.stroke();
            }
          }
        }
      };

      // 1. Back-layer traces & Back half of 3D Equatorial Antigravity Orbit Halo
      drawTraces(true);
      drawOrbitHalo(true);

      // 1b. Live Code-to-Monolith 45deg/90deg Laser Telemetry Bridge (uses cached coords -> ZERO forced reflow!)
      if (railAlpha > 0.04 && W >= 860 && cachedRailRight > 0) {
        const sx0 = cachedRailRight + 10;
        const sy0 = (cachedRowCentersY[activeLineIdx] || cachedRowCentersY[0] || (H - 80)) + railFadeOut * 8;
        const faultTarget = pXY(-0.028, 0.52, 0.04);
        if (faultTarget.x - sx0 > 26) {
          const dy = sy0 - faultTarget.y;
          const chamfer = Math.min(Math.abs(dy) * 0.55, Math.max(16, (faultTarget.x - sx0) * 0.42));
          const j1x = faultTarget.x - chamfer;
          const j1y = sy0;
          const j2x = faultTarget.x;
          const j2y = sy0 - chamfer;

          c.save();
          const tg = c.createLinearGradient(sx0, sy0, faultTarget.x, faultTarget.y);
          tg.addColorStop(0, rgbaStr(tone.peri, 0));
          tg.addColorStop(0.25, rgbaStr(ink.peri, 0.26 * railAlpha));
          tg.addColorStop(0.85, rgbaStr(ink.lav, 0.38 * railAlpha));
          tg.addColorStop(1, rgbaStr(line, 0.52 * railAlpha));
          c.strokeStyle = tg;
          c.lineWidth = 0.6;
          c.beginPath();
          c.moveTo(sx0, sy0);
          c.lineTo(j1x, j1y);
          c.lineTo(j2x, j2y);
          c.lineTo(faultTarget.x, faultTarget.y);
          c.stroke();

          const pkt = (elapsed * 1.65 * speedScale) % 1;
          let px, py;
          if (pkt < 0.45) {
            const u = pkt / 0.45;
            px = sx0 + (j1x - sx0) * u;
            py = sy0;
          } else if (pkt < 0.72) {
            const u = (pkt - 0.45) / 0.27;
            px = j1x + (j2x - j1x) * u;
            py = j1y + (j2y - j1y) * u;
          } else {
            const u = (pkt - 0.72) / 0.28;
            px = j2x;
            py = j2y + (faultTarget.y - j2y) * u;
          }
          c.fillStyle = rgbaStr(line, 0.88 * railAlpha);
          c.beginPath();
          c.arc(px, py, 1.5, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
      }

      // 2. Domain-Warped FBM Twilight Mineral Mist
      if (mistIn > 0.01 && mistCanvas) {
        c.save();
        const mistSpan = S * 2.58;
        c.globalAlpha = mistIn * Math.min(1, 0.88 + bloom * 0.12);
        c.drawImage(
          mistCanvas,
          cx - mistSpan * 0.5 + Math.sin(elapsed * 0.3) * 3 - mouseCurX * 4.5,
          cy - mistSpan * 0.5 + Math.cos(elapsed * 0.24) * 2.5 - mouseCurY * 3.5,
          mistSpan,
          mistSpan
        );
        c.restore();
      }

      // 2a. Zero-G Lift-Off Floor — light pool beneath the A shrinks & cools as gravity releases, datum ticks + ALT readout
      if (norm > 0.08) {
        const flIn = easeOutCubic(clamp01((norm - 0.08) / 0.22));
        const lift = 1 - gFactor;
        const floorY = cy + (bbMaxY + 0.13) * S + camParY * 4;
        const floorX = cx + camParX * 3;
        const poolRx = S * (bbMaxX - bbMinX) * 0.5 * (1.02 - 0.30 * lift);
        const poolA = flIn * (0.24 - 0.11 * lift + lockPulse * 0.10) * (1 - outP);
        if (poolA > 0.004 && poolRx > 2) {
          c.save();
          c.translate(floorX, floorY);
          c.scale(1, 0.11);
          const pg = c.createRadialGradient(0, 0, 0, 0, 0, poolRx);
          pg.addColorStop(0, rgbaStr(tone.lav, poolA));
          pg.addColorStop(0.45, rgbaStr(tone.peri, poolA * 0.45));
          pg.addColorStop(1, rgbaStr(tone.peri, 0));
          c.fillStyle = pg;
          c.beginPath();
          c.arc(0, 0, poolRx, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
        const hw = S * 1.05;
        const hg = c.createLinearGradient(floorX - hw, 0, floorX + hw, 0);
        hg.addColorStop(0, rgbaStr(tone.peri, 0));
        hg.addColorStop(0.5, rgbaStr(line, (isLight ? 0.54 : 0.30) * flIn));
        hg.addColorStop(1, rgbaStr(tone.sakura, 0));
        c.save();
        c.strokeStyle = hg;
        c.lineWidth = 0.6;
        c.beginPath();
        c.moveTo(floorX - hw, floorY);
        c.lineTo(floorX + hw, floorY);
        for (let ti = -12; ti <= 12; ti++) {
          const tx = floorX + (ti * hw) / 12.5;
          const tl = ti === 0 ? 6 : ti % 4 === 0 ? 4 : 2;
          c.moveTo(tx, floorY + 1.5);
          c.lineTo(tx, floorY + 1.5 + tl);
        }
        c.stroke();
        if (W >= 760) {
          c.font = HUD_FONT;
          c.textAlign = isLight ? "right" : "left";
          c.fillStyle = rgbaStr(ink.peri, (isLight ? 0.92 : 0.38) * flIn);
          const altX = floorX - (isLight ? Math.max(182, hw * 0.94) : hw * 0.94);
          c.fillText(`ALT ${signed3(lift * 0.42 + lockPulse * 0.012)} · LIFT`, altX, floorY - 5);
        }
        c.restore();
      }

      // 2b. Act I Holographic Laser Blueprint Silhouette (awakens before crystal slabs solidify, fades smoothly into monolith)
      if (norm > 0.03 && norm < 0.46) {
        const bpIn = easeOutCubic(clamp01((norm - 0.03) / 0.14));
        const bpOut = 1 - easeInOutCubic(clamp01((norm - 0.24) / 0.22));
        const bpAlpha = bpIn * bpOut * (isLight ? 0.58 : 0.34);
        if (bpAlpha > 0.008) {
          c.save();
          c.strokeStyle = rgbaStr(tone.cyan, bpAlpha);
          c.lineWidth = 0.65;
          c.setLineDash([4, 4]);
          c.beginPath();
          for (let k = 0; k < mono.baseA.length; k++) {
            const pt = pXY(mono.baseA[k].x, mono.baseA[k].y, 0);
            if (k === 0) c.moveTo(pt.x, pt.y);
            else c.lineTo(pt.x, pt.y);
          }
          c.closePath();
          c.stroke();
          c.restore();
        }
      }

      // 2c-0. Frame-Zero Ignition — a single pearl star-point flares above the apex, then hands off into the boot scan line
      if (norm < 0.085) {
        const igT = clamp01(norm / 0.085);
        const igA = Math.sin(igT * Math.PI) * (igT < 0.5 ? 1 : 1 - (igT - 0.5) * 0.6);
        if (igA > 0.01) {
          const ip = pXY(0, bbMinY - 0.06, 0);
          const armH = S * (0.05 + 0.62 * easeOutCubic(igT));
          const armV = S * 0.09 * (1 - igT * 0.7);
          const gr = Math.max(10, S * 0.07);
          c.save();
          c.globalCompositeOperation = glowOp;
          const ig = c.createRadialGradient(ip.x, ip.y, 0, ip.x, ip.y, gr);
          ig.addColorStop(0, rgbaStr(specular, 0.85 * igA));
          ig.addColorStop(0.3, rgbaStr(tone.cyan, 0.28 * igA));
          ig.addColorStop(1, rgbaStr(tone.peri, 0));
          c.fillStyle = ig;
          c.fillRect(ip.x - gr, ip.y - gr, gr * 2, gr * 2);
          const hgI = c.createLinearGradient(ip.x - armH, 0, ip.x + armH, 0);
          hgI.addColorStop(0, rgbaStr(tone.cyan, 0));
          hgI.addColorStop(0.5, rgbaStr(line, 0.9 * igA));
          hgI.addColorStop(1, rgbaStr(tone.sakura, 0));
          c.strokeStyle = hgI;
          c.lineWidth = 0.9;
          c.beginPath();
          c.moveTo(ip.x - armH, ip.y);
          c.lineTo(ip.x + armH, ip.y);
          c.stroke();
          const vgI = c.createLinearGradient(0, ip.y - armV, 0, ip.y + armV);
          vgI.addColorStop(0, rgbaStr(line, 0));
          vgI.addColorStop(0.5, rgbaStr(line, 0.75 * igA));
          vgI.addColorStop(1, rgbaStr(line, 0));
          c.strokeStyle = vgI;
          c.lineWidth = 0.7;
          c.beginPath();
          c.moveTo(ip.x, ip.y - armV);
          c.lineTo(ip.x, ip.y + armV);
          c.stroke();
          c.restore();
        }
      }

      // 2c. Act I Boot Scan — a laser line ignites above the A and sweeps the blueprint top -> bottom
      if (norm > 0.015 && norm < 0.28) {
        const ign = easeOutCubic(clamp01((norm - 0.015) / 0.05));
        const swp = easeInOutCubic(clamp01((norm - 0.05) / 0.19));
        const sa = ign * (1 - clamp01((norm - 0.235) / 0.045));
        if (sa > 0.01) {
          const yLocal = bbMinY - 0.06 + (bbMaxY - bbMinY + 0.12) * swp;
          const sy = pXY(0, yLocal, 0).y;
          const half = S * 0.66 * ign;
          c.save();
          const bandH = S * 0.12 * Math.min(1, swp * 6);
          if (bandH > 1) {
            const bandG = c.createLinearGradient(0, sy - bandH, 0, sy);
            bandG.addColorStop(0, rgbaStr(tone.cyan, 0));
            bandG.addColorStop(1, rgbaStr(tone.cyan, 0.085 * sa));
            c.fillStyle = bandG;
            c.fillRect(cx - half, sy - bandH, half * 2, bandH);
          }
          const lg = c.createLinearGradient(cx - half, 0, cx + half, 0);
          lg.addColorStop(0, rgbaStr(tone.cyan, 0));
          lg.addColorStop(0.2, rgbaStr(tone.cyan, 0.42 * sa));
          lg.addColorStop(0.5, rgbaStr(line, 0.82 * sa));
          lg.addColorStop(0.8, rgbaStr(tone.sakura, 0.42 * sa));
          lg.addColorStop(1, rgbaStr(tone.sakura, 0));
          c.strokeStyle = lg;
          c.lineWidth = 0.9;
          c.beginPath();
          c.moveTo(cx - half, sy);
          c.lineTo(cx + half, sy);
          c.stroke();
          c.strokeStyle = rgbaStr(line, 0.5 * sa);
          c.lineWidth = 0.6;
          c.beginPath();
          c.moveTo(cx - half * 0.86, sy - 3.5);
          c.lineTo(cx - half * 0.86, sy + 3.5);
          c.moveTo(cx + half * 0.86, sy - 3.5);
          c.lineTo(cx + half * 0.86, sy + 3.5);
          c.stroke();
          if (W >= 760) {
            c.font = HUD_FONT;
            // Keep the scan readout opposite the fixed SYNC callout as the laser passes it.
            c.textAlign = isLight ? "right" : "left";
            c.fillStyle = rgbaStr(ink.cyan, (isLight ? 0.96 : 0.5) * sa);
            const scanX = isLight ? cx - Math.max(90, half * 0.86) - 6 : cx + half * 0.86 + 6;
            c.fillText(`SCAN Y ${signed3(yLocal)}`, scanX, sy + 3);
          }
          c.restore();
        }
      }

      // 3. Sub-Surface Tectonic Fault Core Glow & Razor Energy Filament
      if (norm > 0.15) {
        const seamIn = easeOutCubic(clamp01((norm - 0.15) / 0.30));
        const rg = c.createRadialGradient(cx - 0.02 * S, cy - 0.04 * S, 0, cx - 0.02 * S, cy - 0.04 * S, 0.65 * S);
        rg.addColorStop(0, rgbaStr(tone.lav, (isLight ? 0.07 + bloom * 0.06 : 0.16 + bloom * 0.14) * seamIn));
        rg.addColorStop(0.48, rgbaStr(tone.peri, (0.058 + lockPulse * 0.07) * seamIn));
        rg.addColorStop(1, rgbaStr(tone.peri, 0));
        c.fillStyle = rg;
        c.fillRect(cx - S, cy - S, S * 2, S * 2);

        const fTop = pXY(-0.02 + -0.54 * 0.068, -0.54, 0.01);
        const fBot = pXY(-0.02 + 0.54 * 0.068, 0.54, 0.01);
        const fg = c.createLinearGradient(fTop.x, fTop.y, fBot.x, fBot.y);
        const fAlpha = seamIn * (0.20 + bloom * 0.38 + lockPulse * 0.38);
        fg.addColorStop(0, rgbaStr(tone.peri, 0));
        fg.addColorStop(0.24, rgbaStr(line, Math.min(1, fAlpha * 0.92)));
        fg.addColorStop(0.54, rgbaStr(tone.lav, Math.min(1, fAlpha)));
        fg.addColorStop(0.82, rgbaStr(tone.sakura, Math.min(1, fAlpha * 0.70)));
        fg.addColorStop(1, rgbaStr(tone.sakura, 0));
        c.save();
        c.strokeStyle = fg;
        c.lineWidth = Math.max(1.15, S * 0.0058);
        c.beginPath();
        c.moveTo(fTop.x, fTop.y);
        c.lineTo(fBot.x, fBot.y);
        c.stroke();
        c.restore();

        // Post-lock upward energy: three faint light packets rise along the fault (antigravity flow, never downward)
        const pkIn = easeOutCubic(clamp01((norm - 0.585) / 0.08));
        if (pkIn > 0.01) {
          c.save();
          c.globalCompositeOperation = glowOp;
          c.lineCap = "round";
          c.lineWidth = Math.max(1.0, S * 0.0042);
          for (let pi = 0; pi < 3; pi++) {
            const ph = (elapsed * 0.42 * speedScale + pi / 3) % 1;
            const ly = 0.54 - ph * 1.08;
            const a = Math.sin(ph * Math.PI) * 0.5 * pkIn * seamIn;
            if (a < 0.02) continue;
            const pA = pXY(-0.02 + ly * 0.068, ly, 0.01);
            const pB = pXY(-0.02 + (ly + 0.045) * 0.068, ly + 0.045, 0.01);
            const pg = c.createLinearGradient(pA.x, pA.y, pB.x, pB.y);
            pg.addColorStop(0, rgbaStr(specular, a));
            pg.addColorStop(1, rgbaStr(tone.lav, 0));
            c.strokeStyle = pg;
            c.beginPath();
            c.moveTo(pA.x, pA.y);
            c.lineTo(pB.x, pB.y);
            c.stroke();
          }
          c.restore();
        }
      }

      // 4. Hero Antigravity A — True Inverse-Gravity 3D Ascent, Extruded Side-Walls, Birefringent Caustics & Specular Sweep
      const slabStage = clamp01((norm - 0.14) / 0.435);
      if (slabStage > 0.005) {
        c.lineCap = "butt";
        c.lineJoin = "miter";
        const bloomQ = Math.round(bloom * 128);
        c.save();
        try {
          for (let i = 0; i < mono.plates.length; i++) {
            const P = mono.plates[i];
            const localT = clamp01((slabStage - P.order * 0.42) / 0.58);
            if (localT <= 0.004) continue;
            const p = easeOutQuint(localT);
            const uRem = 1 - p;

            // True Inverse-Gravity Lift: slabs rise out of downward gravity sag (+0.15 * uRem^2) into weightless Zero-G!
            const gravSagY = uRem * uRem * (P.isMicro ? 0.20 : 0.14);
            const lockLift = P.isMicro ? -lockPulse * 0.016 : -lockPulse * 0.0035;
            const levY = Math.sin(elapsed * 0.58 + P.phase) * P.amp + gravSagY + lockLift;
            const levX = Math.cos(elapsed * 0.44 + P.phase) * P.amp * 0.55;
            const disperse = uRem * (P.isMicro ? 0.34 : 0.21) + seamBreath * 0.025;
            const zShiftX = camParX * (P.z * S * 0.46);
            const zShiftY = camParY * (P.z * S * 0.35);
            const outLiftX = outE > 0 ? P.fx * outE * 0.06 : 0;
            const outLiftY = outE > 0 ? outE * (0.10 + P.order * 0.16 + (P.isMicro ? 0.12 : 0)) : 0;
            const offX = (levX + P.fx * disperse + outLiftX) * S + zShiftX;
            const offY = (levY + P.fy * disperse - outLiftY) * S + zShiftY;

            // 3D Pitch/Yaw Foreshortening during zero-G rotation into alignment!
            const rot = P.rot0 * uRem;
            const scale3DX = 0.72 + 0.28 * Math.cos(P.tiltY0 * uRem);
            const scale3DY = 0.72 + 0.28 * Math.cos(P.tiltX0 * uRem);
            const cScreenX = cx + P.cx * S + offX;
            const cScreenY = cy + P.cy * S + offY;
            const cosR = Math.cos(rot), sinR = Math.sin(rot);

            let glint = 0;
            if (sweepActive) {
              const proj = P.cx * 0.72 + P.cy * 0.69;
              glint = Math.exp(-Math.pow((proj - sweepPos) / 0.165, 2)) * p;
            }

            const baseC = plateBaseCols[i];
            const tCol = baseC.tCol;
            const hiCol = baseC.hiCol;
            const nPts = P.pts.length;
            c.globalAlpha = clamp01(p * 1.35);

            // R * diag(sX,sY) rotates after foreshortening. Offsets below are in screen pixels.
            const sX = S * scale3DX;
            const sY = S * scale3DY;
            const mA = curDpr * sX * cosR;
            const mB = curDpr * sX * sinR;
            const mC = curDpr * -sY * sinR;
            const mD = curDpr * sY * cosR;
            const invScale = 1 / Math.max(1, S * 0.5 * (scale3DX + scale3DY));

            // 4a-0. Ambient-Occlusion Cast Depth Shadow behind higher-Z slabs
            if (!P.isMicro && P.z > 0.015 && p > 0.4) {
              const shOffX = 2.6 + P.z * 36;
              const shOffY = 4.2 + P.z * 48;
              c.setTransform(mA, mB, mC, mD, curDpr * (cScreenX + shOffX), curDpr * (cScreenY + shOffY));
              c.fillStyle = rgbaStr(tone.cliffDark, (isLight ? 0.16 : 0.34) * p);
              fillLocal(baseC.facePath);
            }

            // Compute screen-space vertices ONLY for non-micro slabs (needed for 3D cliff extrusion & key-lit bevel)
            if (!P.isMicro) {
              for (let k = 0; k < nPts; k++) {
                const dx = (P.pts[k].x - P.cx) * sX;
                const dy = (P.pts[k].y - P.cy) * sY;
                sPtsBuf[k * 2] = cScreenX + dx * cosR - dy * sinR;
                sPtsBuf[k * 2 + 1] = cScreenY + dx * sinR + dy * cosR;
              }
              if (p > 0.22) {
                const extPx = P.depthThick * S * (0.65 + 0.35 * p);
                const exX = extPx * (0.46 - P.cx * 0.28 - mouseCurX * 0.15);
                const exY = extPx * (0.76 - P.cy * 0.18 - mouseCurY * 0.13);
                let hasCliff = false;
                c.setTransform(curDpr, 0, 0, curDpr, 0, 0);
                c.beginPath();
                for (let k = 0; k < nPts; k++) {
                  const x1 = sPtsBuf[k * 2], y1 = sPtsBuf[k * 2 + 1];
                  const nk = k + 1 < nPts ? k + 1 : 0;
                  const x2 = sPtsBuf[nk * 2], y2 = sPtsBuf[nk * 2 + 1];
                  const edx = x2 - x1, edy = y2 - y1;
                  if (edy * exX - edx * exY > 0.05 * (Math.abs(edx) + Math.abs(edy))) {
                    hasCliff = true;
                    c.moveTo(x1, y1);
                    c.lineTo(x2, y2);
                    c.lineTo(x2 + exX, y2 + exY);
                    c.lineTo(x1 + exX, y1 + exY);
                    c.closePath();
                  }
                }
                if (hasCliff) {
                  const cliffCol = P.isLit
                    ? lerpRgb(tone.cliffDark, tone.cliffLit, clamp01(0.34 + glint * 0.48))
                    : tone.cliffDark;
                  c.fillStyle = rgbaStr(cliffCol, P.isLit ? 0.72 : 0.86);
                  c.fill();
                }
              }
            }

            // 4b. Top Cut-Crystal Slab Face Fill (cached local LinearGradient reused across frames!)
            c.setTransform(mA, mB, mC, mD, curDpr * cScreenX, curDpr * cScreenY);
            if (P.isMicro) {
              c.fillStyle = isLight
                ? rgbaStr(P.isLit ? tCol : baseC.shade, Math.min(0.90, 0.42 + P.bright * 0.55 + glint * 0.14))
                : P.isLit
                  ? rgbaStr(hiCol, Math.min(0.84, (P.bright * 1.15 + bloom * 0.14 + glint * 0.24) * gl))
                  : rgbaStr(tone.obsA, Math.min(0.90, P.bright + 0.08));
              fillLocal(baseC.facePath);
            } else {
              // A preset has its own plate table per play. Stops depend only on its
              // colors and these samples, never on the canvas size or device scale.
              const glintQ = Math.round(glint * 255);
              const sheen = !isLight && !P.isLit && glint > 0.02;
              const gKey = (P.isLit ? bloomQ * 512 : 0) + glintQ * 2 + (sheen ? 1 : 0);
              if (baseC.gradKey !== gKey || !baseC.gradCache) {
                const shine = glintQ / 255;
                const glow = bloomQ / 128;
                const gain = 1 + glow * 0.40;
                const g = c.createLinearGradient(baseC.lMinX, baseC.lMinY, baseC.lMaxX, baseC.lMaxY);
                if (isLight) {
                  if (P.isLit) {
                    g.addColorStop(0, rgbaStr(hiCol, 0.86 + shine * 0.12));
                    g.addColorStop(0.55, rgbaStr(tCol, 0.32 + P.bright * 0.88 + glow * 0.07));
                    g.addColorStop(1, rgbaStr(baseC.rim, 0.62 + P.bright * 0.50));
                  } else {
                    g.addColorStop(0, rgbaStr(tone.obsA, 0.82 + shine * 0.16));
                    g.addColorStop(0.54, rgbaStr(baseC.shade, P.bright - shine * 0.18));
                    g.addColorStop(1, rgbaStr(tone.cliffDark, 0.70 + P.bright * 0.30));
                  }
                } else if (P.isLit) {
                  g.addColorStop(0, rgbaStr(hiCol, Math.min(0.86, (P.bright * 1.42 + glow * 0.15 + shine * 0.28) * gain)));
                  g.addColorStop(0.55, rgbaStr(tCol, Math.min(0.74, (P.bright * 0.72 + glow * 0.10 + shine * 0.16) * gain)));
                  g.addColorStop(1, rgbaStr(tone.slate, P.bright * 0.26 + shine * 0.08));
                } else {
                  const darkSheen = sheen ? lerpRgb(tone.obsA, tone.cliffLit, shine * 0.45) : tone.obsA;
                  g.addColorStop(0, rgbaStr(darkSheen, Math.min(0.92, P.bright + shine * 0.12)));
                  g.addColorStop(1, rgbaStr(tone.obsB, Math.min(0.94, P.bright + 0.19)));
                }
                baseC.gradKey = gKey;
                baseC.gradCache = g;
              }
              c.fillStyle = baseC.gradCache;
              fillLocal(baseC.facePath);
            }

            // 4b-2. Pre-built Internal Birefringent Subsurface Quartz Cleavage Caustics
            if (baseC.causticPath && p > 0.5) {
              c.lineWidth = 0.55 * invScale;
              const rayAlpha = ((isLight ? 0.38 : 0.14) + glint * 0.24 + bloom * 0.08) * p;
              c.strokeStyle = rgbaStr(isLight ? specular : tone.cyan, Math.min(isLight ? 0.72 : 0.45, rayAlpha));
              strokeLocal(baseC.causticPath);
              c.setTransform(mA, mB, mC, mD, curDpr * (cScreenX + 1.8), curDpr * (cScreenY + 1.1));
              c.strokeStyle = rgbaStr(ink.sakura, Math.min(0.40, ((isLight ? 0.19 : 0.11) + glint * 0.20 + bloom * 0.07) * p));
              strokeLocal(baseC.causticPath);
              c.setTransform(mA, mB, mC, mD, curDpr * cScreenX, curDpr * cScreenY);
            }

            // 4c. Pre-built 45deg Micro-Engraved Louver / Hatching
            if (baseC.hatchPath && p > 0.45) {
              const hatchAlpha = (P.louverDense ? 0.22 : P.isLit ? 0.165 : 0.14) * gl + glint * 0.16;
              c.strokeStyle = rgbaStr(isLight && P.isLit ? baseC.rim : hiCol, Math.min(0.60, hatchAlpha));
              c.lineWidth = Math.max(0.45, S * (P.louverDense ? 0.0022 : 0.0019)) * invScale;
              strokeLocal(baseC.hatchPath);
            }

            // 4d. Whisper-thin full base rim
            c.lineWidth = (P.isMicro ? 0.40 : Math.max(0.46, S * 0.0020)) * invScale;
            c.strokeStyle = rgbaStr(baseC.rim, Math.min(0.76, (isLight ? 0.44 : P.isLit ? 0.30 : 0.25) * gl + glint * 0.22));
            strokeLocal(baseC.facePath);

            // 4f. Recessed inset terrace hairline frame
            if (baseC.insetPath && p > 0.58) {
              c.lineWidth = Math.max(0.42, S * 0.00175) * invScale;
              c.strokeStyle = rgbaStr(isLight ? specular : hiCol, Math.min(0.66, (P.isLit ? 0.24 : 0.18) * gl + glint * 0.18));
              strokeLocal(baseC.insetPath);
            }

            // 4e. Directional Upper-Left Key-Lit Pearl Specular Bevel Highlight + Vertex Star-Glint
            if (!P.isMicro) {
              c.setTransform(curDpr, 0, 0, curDpr, 0, 0);
              c.lineWidth = Math.max(0.82, S * (0.0033 + glint * 0.0013));
              c.strokeStyle = rgbaStr(
                specular,
                Math.min(0.98, ((P.isLit ? 0.62 : 0.42) + bloom * 0.22 + glint * 0.36) * gl)
              );
              let bestVx = 0, bestVy = 0, hasLitEdge = false;
              c.beginPath();
              for (let k = 0; k < nPts; k++) {
                const x1 = sPtsBuf[k * 2], y1 = sPtsBuf[k * 2 + 1];
                const nk = k + 1 < nPts ? k + 1 : 0;
                const x2 = sPtsBuf[nk * 2], y2 = sPtsBuf[nk * 2 + 1];
                const ex = x2 - x1, ey = y2 - y1;
                const el = Math.sqrt(ex * ex + ey * ey) || 1;
                const nx = ey / el, ny = -ex / el;
                if (nx * -0.55 + ny * -0.84 > 0.22) {
                  c.moveTo(x1, y1);
                  c.lineTo(x2, y2);
                  if (!hasLitEdge || y1 < bestVy) {
                    hasLitEdge = true;
                    bestVx = x1;
                    bestVy = y1;
                  }
                }
              }
              c.stroke();

              if (hasLitEdge && glint > 0.48 && P.area > 0.0085) {
                const gA = (glint - 0.48) * 1.48;
                const arm = Math.max(3.8, S * 0.020) * gA;
                c.strokeStyle = rgbaStr(specular, Math.min(0.88, gA));
                c.lineWidth = 0.68;
                c.beginPath();
                c.moveTo(bestVx - arm, bestVy);
                c.lineTo(bestVx + arm, bestVy);
                c.moveTo(bestVx, bestVy - arm);
                c.lineTo(bestVx, bestVy + arm);
                c.stroke();
              }
            }
          }
        } finally {
          c.restore();
        }
      }

      // 4g. Post-Lock Twin Rim Comets — two light runners race from the apex down both flanks and meet under the arch
      if (norm > 0.585 && norm < 0.86) {
        const cmT = clamp01((norm - 0.585) / 0.25);
        const env = Math.sin(cmT * Math.PI);
        if (env > 0.02) {
          for (let k = 0; k < nBase; k++) {
            const pt = pXY(mono.baseA[k].x * 1.012, mono.baseA[k].y * 1.012 - 0.004, 0.02);
            perimScr[k * 2] = pt.x;
            perimScr[k * 2 + 1] = pt.y;
          }
          const travel = easeInOutCubic(cmT) * perimTotal * 0.5;
          const tail = perimTotal * 0.13;
          c.save();
          c.globalCompositeOperation = glowOp;
          c.lineCap = "round";
          c.lineJoin = "round";
          for (let dir = -1; dir <= 1; dir += 2) {
            const head = apexDist + dir * travel;
            const glowCol = dir < 0 ? tone.cyan : tone.sakura;
            for (let j = 0; j < 6; j++) {
              const pA = head - dir * tail * (1 - j / 6);
              const pB = head - dir * tail * (1 - (j + 1) / 6);
              const a = env * Math.pow((j + 1) / 6, 1.6);
              c.beginPath();
              tracePerimWrapped(Math.min(pA, pB), Math.max(pA, pB));
              c.strokeStyle = rgbaStr(glowCol, 0.34 * a);
              c.lineWidth = 4.6;
              c.stroke();
              c.strokeStyle = rgbaStr(specular, Math.min(1, 1.05 * a));
              c.lineWidth = 1.3;
              c.stroke();
            }
            const hp = perimAt(((head % perimTotal) + perimTotal) % perimTotal);
            const arm = Math.max(4.5, S * 0.024) * env;
            const hR = Math.max(6, S * 0.03);
            const hg2 = c.createRadialGradient(hp[0], hp[1], 0, hp[0], hp[1], hR);
            hg2.addColorStop(0, rgbaStr(specular, 0.75 * env));
            hg2.addColorStop(0.4, rgbaStr(glowCol, 0.30 * env));
            hg2.addColorStop(1, rgbaStr(glowCol, 0));
            c.fillStyle = hg2;
            c.fillRect(hp[0] - hR, hp[1] - hR, hR * 2, hR * 2);
            c.strokeStyle = rgbaStr(specular, 0.95 * env);
            c.lineWidth = 0.7;
            c.beginPath();
            c.moveTo(hp[0] - arm, hp[1]);
            c.lineTo(hp[0] + arm, hp[1]);
            c.moveTo(hp[0], hp[1] - arm);
            c.lineTo(hp[0], hp[1] + arm);
            c.stroke();
          }
          c.restore();
        }
      }

      // 5. Front half of 3D Equatorial Antigravity Orbit Halo & Foreground Circuit Traces
      drawOrbitHalo(false);
      drawTraces(false);

      // 5a. Aerospace Focus-Lock Brackets — converge from wide acquisition onto the A, overshoot-snap at 0.000g, retract
      if (norm > 0.09 && norm < 0.84 && W >= 640) {
        const brIn = easeOutCubic(clamp01((norm - 0.09) / 0.10));
        const brOut = 1 - easeInOutCubic(clamp01((norm - 0.70) / 0.12));
        const conv = easeInOutCubic(clamp01((norm - 0.09) / (0.575 - 0.09)));
        const locked = lockAgeS > 0;
        const snap = locked ? Math.exp(-lockAgeS * 11) * Math.sin(lockAgeS * 38) * 0.035 : 0;
        const pad = 0.36 * (1 - conv) + 0.075 - snap;
        const tlP = pXY(bbMinX - pad, bbMinY - pad, 0.06);
        const brP = pXY(bbMaxX + pad, bbMaxY + pad, 0.06);
        const topY = Math.max(58, tlP.y), botY = Math.min(H - 64, brP.y);
        const lx = Math.max(24, tlP.x), rx = Math.min(W - 24, brP.x);
        const arm = Math.max(10, S * 0.075);
        const blink = 1;
        const a = brIn * brOut * blink * (locked ? 0.62 + 0.30 * Math.exp(-lockAgeS * 6) : 0.40);
        if (a > 0.01 && rx - lx > arm * 2.5 && botY - topY > arm * 2.5) {
          c.save();
          c.strokeStyle = rgbaStr(locked ? line : tone.peri, a);
          c.lineWidth = locked ? 1.0 : 0.8;
          c.beginPath();
          c.moveTo(lx, topY + arm); c.lineTo(lx, topY); c.lineTo(lx + arm, topY);
          c.moveTo(rx - arm, topY); c.lineTo(rx, topY); c.lineTo(rx, topY + arm);
          c.moveTo(rx, botY - arm); c.lineTo(rx, botY); c.lineTo(rx - arm, botY);
          c.moveTo(lx + arm, botY); c.lineTo(lx, botY); c.lineTo(lx, botY - arm);
          c.stroke();
          const mx = (lx + rx) * 0.5, my = (topY + botY) * 0.5;
          c.lineWidth = 0.6;
          c.beginPath();
          c.moveTo(mx, topY - 3); c.lineTo(mx, topY + 4);
          c.moveTo(mx, botY + 3); c.lineTo(mx, botY - 4);
          c.moveTo(lx - 3, my); c.lineTo(lx + 4, my);
          c.moveTo(rx + 3, my); c.lineTo(rx - 4, my);
          c.stroke();
          if (W >= 760) {
            c.font = HUD_FONT;
            // The brighter lock label needs its own space outside the FAULT and ΔZ leaders.
            c.textAlign = isLight ? "right" : "left";
            c.fillStyle = rgbaStr(locked ? tone.pearl : ink.peri, isLight ? brIn * brOut * 0.94 : Math.min(0.62, a * 1.05));
            const lbl = locked
              ? "◆ TARGET LOCKED · 0.000G"
              : `◇ ACQUIRING · ${String(Math.round(conv * 100)).padStart(2, "0")}%`;
            const labelX = isLight ? Math.min(lx - 8, cx - 128) : lx + 2;
            c.fillText(lbl, labelX, isLight ? topY + 8 : topY - 6);
            const jit = locked ? 0 : 1 - conv;
            c.textAlign = isLight ? "left" : "right";
            c.fillStyle = rgbaStr(ink.lav, isLight ? brIn * brOut * 0.92 : Math.min(0.5, a * 0.85));
            c.fillText(
              `X ${signed3(Math.sin(elapsed * 31) * 0.08 * jit)}  Y ${signed3(Math.cos(elapsed * 27) * 0.06 * jit)}`,
              isLight ? rx + 8 : rx - 2,
              isLight ? botY - 2 : botY + 12
            );
          }
          c.restore();
        }
      }

      // 5b. 0.000g Singularity Prismatic Shockwave Ring & Anamorphic Optical Horizon Flare (norm 0.575 -> 0.76)
      if (norm > 0.57 && norm < 0.78) {
        const swP = clamp01((norm - 0.57) / 0.19);
        const swEase = easeOutCubic(swP);
        const swFade = (1 - swP) * (1 - swP);
        const swRx = S * (0.14 + swEase * 1.18);
        const swRy = S * (0.08 + swEase * 0.44);

        c.save();
        // Chromatic cyan-sapphire inner wavefront
        c.strokeStyle = rgbaStr(tone.cyan, 0.46 * swFade);
        c.lineWidth = 1.15;
        c.beginPath();
        c.ellipse(cx - 0.01 * S, cy - 0.02 * S, swRx, swRy, -0.15, 0, Math.PI * 2);
        c.stroke();

        // Chromatic sakura-lavender outer dispersion wavefront
        c.strokeStyle = rgbaStr(tone.sakura, 0.34 * swFade);
        c.lineWidth = 0.85;
        c.beginPath();
        c.ellipse(cx - 0.01 * S, cy - 0.02 * S, swRx + 3.5, swRy + 1.8, -0.15, 0, Math.PI * 2);
        c.stroke();

        // Precision vernier ticks riding the inner wavefront (instrument-grade, very faint)
        {
          const tickA = 0.30 * swFade;
          if (tickA > 0.01) {
            const ecx = cx - 0.01 * S, ecy = cy - 0.02 * S;
            const cr = Math.cos(-0.15), sr = Math.sin(-0.15);
            c.strokeStyle = rgbaStr(line, tickA);
            c.lineWidth = 0.5;
            c.beginPath();
            for (let ti = 0; ti < 48; ti++) {
              const ta = (ti / 48) * Math.PI * 2;
              const ex = Math.cos(ta), ey = Math.sin(ta);
              const tl = ti % 12 === 0 ? 6 : ti % 4 === 0 ? 3.5 : 2;
              const ax = ex * swRx, ay = ey * swRy;
              const bx = ex * (swRx - tl), by = ey * (swRy - tl * (swRy / Math.max(1, swRx)));
              c.moveTo(ecx + ax * cr - ay * sr, ecy + ax * sr + ay * cr);
              c.lineTo(ecx + bx * cr - by * sr, ecy + bx * sr + by * cr);
            }
            c.stroke();
          }
        }

        // Crisp horizontal anamorphic lens streak across the central fault lock node
        const flareW = S * (0.35 + swEase * 1.35);
        const flG = c.createLinearGradient(cx - flareW, cy - 0.12 * S, cx + flareW, cy - 0.12 * S);
        flG.addColorStop(0, rgbaStr(tone.peri, 0));
        flG.addColorStop(0.35, rgbaStr(tone.cyan, 0.32 * swFade));
        flG.addColorStop(0.50, rgbaStr(specular, 0.78 * swFade));
        flG.addColorStop(0.65, rgbaStr(tone.sakura, 0.32 * swFade));
        flG.addColorStop(1, rgbaStr(tone.sakura, 0));
        c.strokeStyle = flG;
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(cx - flareW, cy - 0.122 * S);
        c.lineTo(cx + flareW, cy - 0.122 * S);
        c.stroke();
        c.restore();
      }

      // 5c. 0.000g Lock Ignition Spark Burst — 30 prismatic streaks shear outward on the anamorphic plane
      if (lockAgeS > 0 && lockAgeS < 1.0) {
        const ox = cx - 0.01 * S, oy = cy - 0.02 * S;
        c.save();
        c.globalCompositeOperation = glowOp;
        c.lineCap = "round";
        for (let i = 0; i < lockSparks.length; i++) {
          const sp = lockSparks[i];
          const t = clamp01((lockAgeS - sp.delay) / sp.life);
          if (t <= 0 || t >= 1) continue;
          const e = easeOutQuint(t);
          const r1 = S * (0.10 + sp.len * e);
          const r0 = S * (0.10 + sp.len * Math.max(0, e - 0.16 * (1 - t)));
          const ca = Math.cos(sp.ang), sa = Math.sin(sp.ang) * 0.58;
          const a = (1 - t) * (1 - t) * sp.a;
          c.strokeStyle = rgbaStr(sp.warm ? tone.sakura : tone.cyan, a * 0.55);
          c.lineWidth = sp.w + 1.4;
          c.beginPath();
          c.moveTo(ox + ca * r0, oy + sa * r0);
          c.lineTo(ox + ca * r1, oy + sa * r1);
          c.stroke();
          c.strokeStyle = rgbaStr(specular, a);
          c.lineWidth = sp.w;
          c.stroke();
        }
        c.restore();
      }

      // 5d. Hakimi α-Felis Constellation — a cat-head star map charts itself edge by edge, eyes twinkle, then a slow blink
      if (norm > 0.60 && W >= 900) {
        const R = S * 0.17;
        const ccx = cx + S * 1.36 - camParX * 5 - mouseCurX * 4;
        const ccy = cy - S * 0.56 - camParY * 4 - mouseCurY * 3 - outE * 18;
        if (ccx + R * 1.4 < W - 24 && ccy - R * 1.1 > 56) {
          const drawT = clamp01((norm - 0.60) / 0.15);
          const cA = easeOutCubic(clamp01((norm - 0.60) / 0.05));
          const cP = (k) => [ccx + CAT_PTS[k][0] * R, ccy + CAT_PTS[k][1] * R];
          const edgesF = drawT * CAT_SEGS;
          c.save();
          c.lineCap = "round";
          c.strokeStyle = rgbaStr(isLight ? line : tone.peri, (isLight ? 0.56 : 0.24) * cA);
          c.lineWidth = isLight ? 0.75 : 0.55;
          c.beginPath();
          for (let e = 0; e < CAT_SEGS; e++) {
            const f = clamp01(edgesF - e);
            if (f <= 0) break;
            const a = cP(e), b = cP((e + 1) % CAT_SEGS);
            c.moveTo(a[0], a[1]);
            c.lineTo(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f);
          }
          c.stroke();
          // (whiskers intentionally omitted — restraint: the chart only hints at the cat)
          // Vertex stars pop as the chart reaches them
          c.globalCompositeOperation = glowOp;
          for (let k = 0; k < CAT_SEGS; k++) {
            const pop = clamp01((edgesF - k + 0.4) * 2.2);
            if (pop <= 0) break;
            const p = cP(k);
            const tw = 0.7 + 0.3 * Math.sin(elapsed * 3.1 + k * 1.7);
            const rr = (k === 1 || k === 7 ? 1.7 : 1.15) * (1 + (1 - pop) * 1.6);
            c.fillStyle = rgbaStr(isLight ? ink.lav : tone.pearl, (isLight ? 0.86 : 0.55) * pop * tw * cA);
            c.fillRect(p[0] - rr * 0.5, p[1] - rr * 0.5, rr, rr);
          }
          // Eyes: two slightly brighter stars — the only hint that this chart is a cat
          const eyeA = clamp01((drawT - 0.55) / 0.25) * cA;
          if (eyeA > 0.01) {
            for (let ei = 0; ei < 2; ei++) {
              const ex = ccx + CAT_EYES[ei][0] * R, ey = ccy + CAT_EYES[ei][1] * R;
              const gr = Math.max(4, R * 0.12);
              const tw = 0.8 + 0.2 * Math.sin(elapsed * 2.2 + ei * 2.4);
              const eg = c.createRadialGradient(ex, ey, 0, ex, ey, gr);
              eg.addColorStop(0, rgbaStr(isLight ? ink.peri : tone.pearl, (isLight ? 0.96 : 0.6) * eyeA * tw));
              eg.addColorStop(0.35, rgbaStr(tone.cyan, (isLight ? 0.34 : 0.16) * eyeA * tw));
              eg.addColorStop(1, rgbaStr(tone.cyan, 0));
              c.fillStyle = eg;
              c.fillRect(ex - gr, ey - gr, gr * 2, gr * 2);
            }
          }
          c.globalCompositeOperation = "source-over";
          if (drawT > 0.6) {
            c.font = HUD_FONT;
            c.textAlign = "center";
            c.fillStyle = rgbaStr(ink.peri, (isLight ? 0.88 : 0.26) * clamp01((drawT - 0.6) / 0.3) * cA);
            c.fillText("α FELIS", ccx, ccy + (isLight ? Math.max(R * 1.12, R * 0.76 + 11) : R * 1.12));
          }
          c.restore();
        }
      }

      // 6. Dual-DOF Upward-Drifting Antigravity Graviton Motes (batched into 3 vertical color bands -> 6 fills vs 96 state switches!)
      if (norm > 0.10) {
        const dustIn = easeOutCubic(clamp01((norm - 0.10) / 0.25));
        const baseA = ((isLight ? 0.42 : 0.28) + bloom * 0.24) * dustIn;
        if (baseA > 0.015) {
          c.save();
          c.globalCompositeOperation = glowOp;
          const bands = particleBuckets;
          for (const bucket of bands) bucket.length = 0;
          for (let i = 0; i < mono.dust.length; i++) {
            const m = mono.dust[i];
            const mx = m.x + m.vx * elapsed;
            let my = m.y + m.vy * elapsed * speedScale - lockPulse * 0.015 - outE * (0.25 + m.r * 0.08);
            my = ((((my + 1.18) % 2.36) + 2.36) % 2.36) - 1.18;
            const pt = pXY(mx, my, m.z);
            const tw = 0.45 + 0.55 * Math.sin(elapsed * 2.2 + m.tw);
            const edgeFade = Math.sin(clamp01((my + 1.18) / 2.36) * Math.PI);
            const w = tw * edgeFade;
            if (baseA * w < 0.015) continue;
            const band = my < -0.30 ? 0 : my < 0.30 ? 1 : 2;
            const bi = (w >= 0.52 ? 3 : 0) + band;
            bands[bi].push(pt.x, pt.y, m.r, m.isDiamond ? 1 : 0);
          }
          for (let bi = 0; bi < 6; bi++) {
            const arr = bands[bi];
            if (!arr.length) continue;
            c.fillStyle = rgbaStr(dustColors[bi % 3], Math.min(0.92, baseA * (bi >= 3 ? 0.80 : 0.36)));
            c.beginPath();
            for (let j = 0; j < arr.length; j += 4) {
              const px = arr[j], py = arr[j + 1], r = arr[j + 2];
              if (arr[j + 3]) {
                c.moveTo(px, py - r);
                c.lineTo(px + r * 0.78, py);
                c.lineTo(px, py + r);
                c.lineTo(px - r * 0.78, py);
                c.closePath();
              } else {
                c.rect(px - r * 0.5, py - r * 0.5, r, r);
              }
            }
            c.fill();
          }
          c.restore();
        }
      }

      // 7. Lock Exposure Punch — soft pearl bloom flash right on the 0.000g hit
      if (lockAgeS > 0 && lockAgeS < 0.5) {
        const fa = 0.11 * Math.exp(-lockAgeS * 9) * Math.min(1, lockAgeS * 60);
        if (fa > 0.004) {
          const fx0 = cx - 0.01 * S, fy0 = cy - 0.06 * S;
          const fr = Math.max(W, H) * 0.75;
          const flg = c.createRadialGradient(fx0, fy0, 0, fx0, fy0, fr);
          flg.addColorStop(0, rgbaStr(specular, fa));
          flg.addColorStop(0.35, rgbaStr(tone.lav, fa * (isLight ? 0.20 : 0.45)));
          flg.addColorStop(1, rgbaStr(tone.peri, 0));
          c.save();
          c.globalCompositeOperation = glowOp;
          c.fillStyle = flg;
          c.fillRect(0, 0, W, H);
          c.restore();
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    }

    rafId = requestAnimationFrame(renderFrame);
    return destroy;
  }

  window.__ghPlaySplash = playSplash;
  window.__ghStopSplash = stopSplash;
  window.__ghDisposeSplash = disposeSplash;
})();
