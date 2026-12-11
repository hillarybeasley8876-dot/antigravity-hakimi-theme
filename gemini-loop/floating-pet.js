ObjC.import("Foundation");
ObjC.import("AppKit");
ObjC.import("WebKit");
ObjC.import("CoreGraphics");
ObjC.import("stdlib");

function run() {
  var app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);

  var myPid = $.NSProcessInfo.processInfo.processIdentifier;
  var envDict = $.NSProcessInfo.processInfo.environment;
  var rawPortObj = envDict ? envDict.objectForKey("HAKIMI_PORT") : null;
  var companionPort = Number(rawPortObj ? ObjC.unwrap(rawPortObj) : 0) || 19829;
  var companionOrigin = "http://127.0.0.1:" + companionPort;

  // Single-instance PID lockfile prevents duplicate macOS pet windows & double audio
  var pidFilePath = $.NSString.stringWithString("~/.agent-theme/gemini-loop/floating-pet.pid").stringByExpandingTildeInPath;
  try {
    var existingPidRaw = $.NSString.stringWithContentsOfFileEncodingError(pidFilePath, $.NSUTF8StringEncoding, null);
    if (existingPidRaw) {
      var existingPid = parseInt(String(ObjC.unwrap(existingPidRaw)).trim(), 10);
      if (existingPid > 0 && existingPid !== myPid) {
        var checkTask = $.NSTask.alloc.init;
        checkTask.setLaunchPath("/bin/kill");
        checkTask.setArguments($(["-0", String(existingPid)]));
        checkTask.launch;
        checkTask.waitUntilExit;
        if (checkTask.terminationStatus === 0) {
          return;
        }
      }
    }
    $.NSString.stringWithString(String(myPid)).writeToFileAtomicallyEncodingError(
      pidFilePath,
      true,
      $.NSUTF8StringEncoding,
      null
    );
  } catch (e) {}
  var screen = $.NSScreen.mainScreen;
  var vf = screen.visibleFrame;
  var ASPECT = 1.5;
  var EXTRA_H = 104; // 50px top bubble strip + 54px bottom controls/pill/shadow strip
  var MIN_STAGE_W = 432; // wide enough so quota pills & 2-line bubbles never clip even on small pet size!
  var PANEL_W = 400;
  var PANEL_H = 384;
  var lastEdgeNotifyAt = 0;

  // Hydrate prefs synchronously on Frame 0 so pet opens at exact saved size/binding (zero flash)
  var initialPrefs = { sizePx: 240, boundToAgy: false, petVisible: true, petDockMode: "desktop" };
  var prefsPathStr = String(ObjC.unwrap($.NSString.stringWithString("~/.agent-theme/gemini-loop/prefs.json").stringByExpandingTildeInPath));
  var lastPrefsMtimeSec = 0;
  var lastPopOutTs = Date.now();
  try {
    var fmInit = $.NSFileManager.defaultManager;
    var attrsInit = fmInit.attributesOfItemAtPathError(prefsPathStr, null);
    if (attrsInit) {
      var mdateInit = attrsInit.objectForKey($.NSFileModificationDate);
      if (mdateInit) lastPrefsMtimeSec = Number(mdateInit.timeIntervalSince1970) || 0;
    }
    var rawPrefs = $.NSString.stringWithContentsOfFileEncodingError(
      prefsPathStr,
      $.NSUTF8StringEncoding,
      null
    );
    if (rawPrefs) {
      var parsed = JSON.parse(String(ObjC.unwrap(rawPrefs)));
      if (parsed && typeof parsed.sizePx === "number") {
        initialPrefs.sizePx = Math.max(180, Math.min(340, Math.round(parsed.sizePx)));
      }
      if (parsed && typeof parsed.boundToAgy === "boolean") initialPrefs.boundToAgy = parsed.boundToAgy;
      if (parsed && typeof parsed.petVisible === "boolean") initialPrefs.petVisible = parsed.petVisible;
      if (parsed && parsed.petDockMode === "composer") initialPrefs.petDockMode = "composer";
      if (parsed && parsed.popOutAt && typeof parsed.popOutAt.ts === "number") {
        lastPopOutTs = parsed.popOutAt.ts;
      }
    }
  } catch (e) {}

  var savedSizeH = initialPrefs.sizePx;

  function calcPetDims(sizeH) {
    return {
      w: Math.max(MIN_STAGE_W, Math.round(sizeH * ASPECT) + 56),
      h: Math.round(sizeH + EXTRA_H)
    };
  }

  var initDims = calcPetDims(savedSizeH);
  var initX = vf.origin.x + vf.size.width - initDims.w - 8;
  var initY = vf.origin.y + 32;

  // Borderless NSWindow subclass that can become key window (fixes Esc key & single-tap clicks in panelWin)
  ObjC.registerSubclass({
    name: "PetKeyWindow",
    superclass: "NSWindow",
    methods: {
      "canBecomeKeyWindow": {
        types: ["bool", []],
        implementation: function () { return true; }
      },
      "canBecomeMainWindow": {
        types: ["bool", []],
        implementation: function () { return false; }
      }
    }
  });

  function makeFloatingWindow(rect, level, keyable) {
    var cls = keyable ? $.PetKeyWindow : $.NSWindow;
    var w = cls.alloc.initWithContentRectStyleMaskBackingDefer(
      rect,
      $.NSWindowStyleMaskBorderless,
      $.NSBackingStoreBuffered,
      false
    );
    w.setOpaque(false);
    w.setBackgroundColor($.NSColor.clearColor);
    w.setHasShadow(false);
    w.setLevel(level);
    w.setCollectionBehavior(
      $.NSWindowCollectionBehaviorCanJoinAllSpaces |
      $.NSWindowCollectionBehaviorFullScreenAuxiliary
    );
    w.setMovableByWindowBackground(false);
    w.setAcceptsMouseMovedEvents(true);
    return w;
  }

  // Primary pet window (NEVER resized when quick panel opens/closes -> zero jump!)
  var win = makeFloatingWindow(
    $.NSMakeRect(initX, initY, initDims.w, initDims.h),
    $.NSFloatingWindowLevel,
    false
  );

  // Separate dedicated quick-panel window (keyable for instant 1-tap + Esc dismiss)
  var panelWin = makeFloatingWindow(
    $.NSMakeRect(initX, initY + initDims.h, PANEL_W, PANEL_H),
    $.NSFloatingWindowLevel + 1,
    true
  );

  var isPetVisible = initialPrefs.petVisible && initialPrefs.petDockMode !== "composer";
  var boundToAgy = initialPrefs.boundToAgy;
  var isOrbMode = false;
  var isPanelOpen = false;
  var isShowingOnScreen = false;
  var savedFullOrigin = { x: initX, y: initY };
  var lastAgyRunning = false;
  var lastAgyRect = null;
  var dockedOnce = false;
  var strollSubX = null;
  var strollSubY = null;

  // Persistent JXA block callback prevents ObjC bridge TypeError crash when WebKit finishes evaluateJavaScript
  var noopJsEvalHandler = function (_res, _err) {};
  function evalPetJs(code) {
    try {
      if (wv) wv.evaluateJavaScriptCompletionHandler(code, noopJsEvalHandler);
    } catch (e) {}
  }

  function getScreenVisibleFrameAtPoint(px, py, preferredVf) {
    try {
      var screens = $.NSScreen.screens;
      var count = screens ? screens.count : 0;
      var bestMatch = null;
      for (var i = 0; i < count; i++) {
        var sc = screens.objectAtIndex(i);
        var sf = sc.frame;
        if (
          px >= sf.origin.x &&
          px < sf.origin.x + sf.size.width &&
          py >= sf.origin.y &&
          py < sf.origin.y + sf.size.height
        ) {
          // Require cursor to enter >= 16px inside a different monitor so corner-flicks never teleport across screens
          if (
            preferredVf &&
            (sc.visibleFrame.origin.x !== preferredVf.origin.x || sc.visibleFrame.origin.y !== preferredVf.origin.y)
          ) {
            var deepEnough =
              px >= sf.origin.x + 16 &&
              px <= sf.origin.x + sf.size.width - 16 &&
              py >= sf.origin.y + 16 &&
              py <= sf.origin.y + sf.size.height - 16;
            if (!deepEnough) return preferredVf;
          }
          bestMatch = sc.visibleFrame;
          break;
        }
      }
      if (bestMatch) return bestMatch;
    } catch (e) {}
    if (preferredVf) return preferredVf;
    try {
      if (win && win.screen) return win.screen.visibleFrame;
    } catch (e) {}
    return $.NSScreen.mainScreen.visibleFrame;
  }

  function clampOriginToVf(x, y, w, h, vf) {
    var padX = Math.round(w * 0.14);
    var minX = vf.origin.x - padX;
    var maxX = vf.origin.x + vf.size.width - w + padX;
    var minY = vf.origin.y - 10;
    var maxY = vf.origin.y + vf.size.height - h + 10;
    return {
      x: Math.max(minX, Math.min(maxX, x)),
      y: Math.max(minY, Math.min(maxY, y)),
      minX: minX,
      maxX: maxX,
      minY: minY,
      maxY: maxY
    };
  }

  function ensurePetOnScreen() {
    try {
      if (isOrbMode || nativeDragging) return;
      var f = win.frame;
      var cx = f.origin.x + f.size.width * 0.5;
      var cy = f.origin.y + f.size.height * 0.5;
      var screens = $.NSScreen.screens;
      var count = screens ? screens.count : 0;
      for (var i = 0; i < count; i++) {
        var vf = screens.objectAtIndex(i).visibleFrame;
        if (cx >= vf.origin.x && cx <= vf.origin.x + vf.size.width && cy >= vf.origin.y && cy <= vf.origin.y + vf.size.height) {
          return;
        }
      }
      var mainVf = $.NSScreen.mainScreen.visibleFrame;
      var c = clampOriginToVf(f.origin.x, f.origin.y, f.size.width, f.size.height, mainVf);
      var rx = Math.round(c.x);
      var ry = Math.round(c.y);
      win.setFrameOrigin($.NSMakePoint(rx, ry));
      savedFullOrigin = { x: rx, y: ry };
      strollSubX = rx;
      strollSubY = ry;
      if (isPanelOpen) positionPanelNearPet();
    } catch (e) {}
  }

  function getPetScreenVisibleFrame() {
    try {
      if (win && win.screen) return win.screen.visibleFrame;
    } catch (e) {}
    return $.NSScreen.mainScreen.visibleFrame;
  }

  // Native smooth drag, 120Hz stroll & pixel-accurate click-through state
  var nativeDragging = false;
  var nativeStrolling = false;
  var nativeStrollVx = 0;
  var nativeStrollVy = 0;
  var lastStrollTickMs = 0;
  var lastIdleHitCheckMs = 0;
  var wandActive = false;
  var lastWandTickMs = 0;
  var lastWandSentX = -9999;
  var lastWandSentY = -9999;
  var lastWandSentInside = false;
  var lastWandSentNear = false;
  var lastIgnoresMouse = false;
  var wasInsideWin = false;
  var alphaMaskW = 0;
  var alphaMaskH = 0;
  var alphaMaskBits = null;
  var probeHitPending = false;
  var probeHitLastAt = 0;
  var probeHitLastSent = 0;
  var dragMouseStartX = 0;
  var dragMouseStartY = 0;
  var dragWinStartX = 0;
  var dragWinStartY = 0;
  var dragActiveVf = null;
  var dragLastMX = 0;
  var dragLastMY = 0;
  var dragLastTickMs = 0;
  var dragVelX = 0;
  var dragVelY = 0;
  var dragLastTiltSentAt = 0;
  var dragTiltZeroSent = true;
  var dragShakeDir = 0;
  var dragShakeFlips = 0;
  var dragShakeAt = 0;
  var dragDizzySent = false;
  var composerRectData = null;
  var dragSnapZone = null;
  var dragNearComposer = false;
  var dragSnapRelPct = 16;
  var dragSnapLastSentPct = -1;
  var dragSnapLastSentAt = 0;
  var composerSnapCooldownUntil = 0;

  function computeAppKitComposerSnapZone() {
    try {
      if (!composerRectData || composerRectData.visible === false) return null;
      if (Date.now() < composerSnapCooldownUntil) return null;
      var agy = findAntigravityApp();
      if (!agy || Boolean(agy.isHidden)) return null;
      var agyPid = agy.processIdentifier;
      var frontApp = $.NSWorkspace.sharedWorkspace.frontmostApplication;
      var frontPid = frontApp ? frontApp.processIdentifier : -1;
      if (frontPid !== agyPid && frontPid !== myPid) return null;
      var agyRect = getAntigravityMainWindowAppKitRect(agyPid);
      if (agyRect && composerRectData.relRight > composerRectData.relLeft && composerRectData.relBottom > composerRectData.relTop) {
        var left = agyRect.x + agyRect.w * composerRectData.relLeft;
        var right = agyRect.x + agyRect.w * composerRectData.relRight;
        var top = agyRect.y + agyRect.h * (1 - composerRectData.relTop);
        var bottom = agyRect.y + agyRect.h * (1 - composerRectData.relBottom);
        return { left: left, right: right, top: top, bottom: bottom, width: Math.max(80, right - left) };
      }
      var s0 = $.NSScreen.screens.objectAtIndex(0).frame;
      var primaryH = s0.size.height;
      var l2 = Number(composerRectData.left) || 0;
      var r2 = Number(composerRectData.right) || 0;
      var t2 = primaryH - (Number(composerRectData.top) || 0);
      var b2 = primaryH - (Number(composerRectData.bottom) || 0);
      if (r2 - l2 < 80) return null;
      return { left: l2, right: r2, top: t2, bottom: b2, width: Math.max(80, r2 - l2) };
    } catch (e) {
      return null;
    }
  }
  var landCoastActive = false;
  var landCoastVx = 0;
  var landCoastSubX = 0;
  var landCoastVf = null;
  var landCoastLastMs = 0;
  var landCoastUntil = 0;

  function setWinIgnoresMouse(flag) {
    var next = Boolean(flag);
    if (next === lastIgnoresMouse) return;
    lastIgnoresMouse = next;
    try { win.setIgnoresMouseEvents(next); } catch (e) {}
  }

  function decodeAlphaMaskHex(w, h, hex) {
    var total = w * h;
    if (!total || !hex || typeof hex !== "string") return;
    var arr = new Uint8Array(total);
    var len = hex.length;
    for (var i = 0; i < len; i++) {
      var nib = parseInt(hex.charAt(i), 16) || 0;
      var base = i * 4;
      for (var b = 0; b < 4; b++) {
        if (base + b < total) arr[base + b] = (nib >> b) & 1;
      }
    }
    alphaMaskW = w;
    alphaMaskH = h;
    alphaMaskBits = arr;
  }

  function checkSyncAlphaMask(relTopX, relTopY, winW, winH) {
    var catW = Math.round(savedSizeH * ASPECT);
    var catX0 = (winW - catW) / 2.0;
    var catY0 = 50.0;
    var nx = (relTopX - catX0) / catW;
    var ny = (relTopY - catY0) / savedSizeH;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return false;
    if (alphaMaskBits && alphaMaskW > 0 && alphaMaskH > 0) {
      var fx = nx * alphaMaskW - 0.5;
      var fy = ny * alphaMaskH - 0.5;
      var x0 = Math.max(0, Math.min(alphaMaskW - 1, Math.floor(fx)));
      var y0 = Math.max(0, Math.min(alphaMaskH - 1, Math.floor(fy)));
      var x1 = Math.min(alphaMaskW - 1, x0 + 1);
      var y1 = Math.min(alphaMaskH - 1, y0 + 1);
      for (var py = y0; py <= y1; py++) {
        for (var px = x0; px <= x1; px++) {
          if (alphaMaskBits[py * alphaMaskW + px]) return true;
        }
      }
      return false;
    }
    return nx >= 0.35 && nx <= 0.65 && ny >= 0.22 && ny <= 0.96;
  }

  // Persistent JXA completion handler avoids block bridge crashes across frequent hit probes
  var probeHitHandler = function (res, err) {
    probeHitPending = false;
    try {
      var errObj = (err === undefined || err === null) ? null : ObjC.unwrap(err);
      if (errObj !== undefined && errObj !== null) return;
      if (!isShowingOnScreen || nativeDragging || isOrbMode || wandActive) return;
      if (!wasInsideWin) return;
      if (!lastIgnoresMouse && ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0) return;
      var raw = (res === undefined || res === null) ? null : ((typeof res === "number" || typeof res === "string") ? res : ObjC.unwrap(res));
      if (raw === undefined || raw === null) return;
      var v = Number(raw);
      if (v === 1 || v === 0) {
        setWinIgnoresMouse(v === 0);
      }
    } catch (e) {}
  };

  function finishNativeDrag() {
    if (!nativeDragging) return;
    nativeDragging = false;
    strollSubX = null;
    strollSubY = null;
    var didSnapComposer = Boolean(dragNearComposer && dragSnapZone && !isOrbMode);
    var snapPct = dragSnapRelPct;
    dragSnapZone = null;
    dragNearComposer = false;
    dragSnapLastSentPct = -1;
    if (didSnapComposer) {
      dragVelX = 0;
      dragVelY = 0;
      dragTiltZeroSent = true;
      dragActiveVf = null;
      landCoastActive = false;
      landCoastVx = 0;
      landCoastVf = null;
      evalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
      evalPetJs("window.__petDragEnd && window.__petDragEnd(0,0);");
      postCompanion("/api/composer-snap-hover", { active: false });
      applyVisibility(false, false, false);
      postCompanion("/api/pet-dock", { dockMode: "composer", snapped: true, perchPct: snapPct });
      return;
    }
    evalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
    postCompanion("/api/composer-snap-hover", { active: false });
    var rvx = Math.max(-18, Math.min(18, dragVelX));
    var rvy = Math.max(-18, Math.min(18, dragVelY));
    dragVelX = 0;
    dragVelY = 0;
    dragTiltZeroSent = true;
    var lockVf = dragActiveVf || getPetScreenVisibleFrame();
    dragActiveVf = null;
    // Gentle, strictly-bounded horizontal micro-settle (~18px max; zero vertical window drift so she lands right where placed!)
    if (Math.abs(rvx) >= 1.6 && !isOrbMode) {
      var curF = win.frame;
      landCoastActive = true;
      landCoastSubX = curF.origin.x;
      landCoastVf = lockVf;
      landCoastVx = Math.max(-4.2, Math.min(4.2, rvx * 0.24));
      landCoastLastMs = Date.now();
      landCoastUntil = landCoastLastMs + 135;
    } else {
      landCoastActive = false;
      landCoastVx = 0;
      landCoastVf = null;
    }
    ensurePetOnScreen();
    evalPetJs("window.__petDragEnd && window.__petDragEnd(" + rvx.toFixed(1) + "," + rvy.toFixed(1) + ");");
  }

  function fastMotionTick() {
    try {
      if (!isShowingOnScreen) return;
      if (!nativeDragging && !nativeStrolling && !landCoastActive) {
        if (isOrbMode) {
          setWinIgnoresMouse(false);
          return;
        }
        if (wandActive) {
          var nowWandMs = Date.now();
          if (nowWandMs - lastWandTickMs < 16) return;
          lastWandTickMs = nowWandMs;
          var wm = $.NSEvent.mouseLocation;
          var wf = win.frame;
          var wx = wm.x - wf.origin.x;
          var wy = (wf.origin.y + wf.size.height) - wm.y;
          var wIn = wx >= 0 && wx <= wf.size.width && wy >= 0 && wy <= wf.size.height;
          var wNear = wx >= -160 && wx <= wf.size.width + 160 && wy >= -90 && wy <= wf.size.height + 90;
          setWinIgnoresMouse(!wIn);
          if (
            wIn !== lastWandSentInside ||
            wNear !== lastWandSentNear ||
            (wNear && (Math.abs(wx - lastWandSentX) >= 1 || Math.abs(wy - lastWandSentY) >= 1))
          ) {
            lastWandSentX = wx;
            lastWandSentY = wy;
            lastWandSentInside = wIn;
            lastWandSentNear = wNear;
            evalPetJs(
              "window.__petWandMove && window.__petWandMove(" +
                wx.toFixed(1) + "," + wy.toFixed(1) + "," +
                (wIn ? "true" : "false") + "," +
                (wNear ? "true" : "false") + ");"
            );
          }
          return;
        }
        var nowIdleMs = Date.now();
        if (nowIdleMs - lastIdleHitCheckMs < 18) {
          return;
        }
        lastIdleHitCheckMs = nowIdleMs;
        // Never cut off mouse capture mid-press before the 5px drag threshold arrives
        if (!lastIgnoresMouse && ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0) {
          return;
        }
      }
      var m = $.NSEvent.mouseLocation;
      var f = win.frame;

      if (nativeDragging) {
        setWinIgnoresMouse(false);
        var btns = Number($.NSEvent.pressedMouseButtons) || 0;
        if ((btns & 1) === 0) {
          finishNativeDrag();
          return;
        }
        var nowMs = Date.now();
        var dtDrag = dragLastTickMs > 0 ? Math.min(0.04, Math.max(0.006, (nowMs - dragLastTickMs) / 1000.0)) : 0.008;
        dragLastTickMs = nowMs;
        var normScale = 0.008 / dtDrag;
        var dx = Math.max(-26, Math.min(26, (m.x - dragLastMX) * normScale));
        var dyScreen = Math.max(-26, Math.min(26, -(m.y - dragLastMY) * normScale));
        dragLastMX = m.x;
        dragLastMY = m.y;
        dragVelX = dragVelX * 0.60 + dx * 0.40;
        dragVelY = dragVelY * 0.60 + dyScreen * 0.40;
        if (Math.abs(dragVelX) < 0.04) dragVelX = 0;
        if (Math.abs(dragVelY) < 0.04) dragVelY = 0;

        // 1:1 locked window tracking (zero cursor lag/drift!) + corner-safe multi-monitor clamping
        var curVf = getScreenVisibleFrameAtPoint(m.x, m.y, dragActiveVf);
        dragActiveVf = curVf;
        var clamped = clampOriginToVf(
          dragWinStartX + (m.x - dragMouseStartX),
          dragWinStartY + (m.y - dragMouseStartY),
          f.size.width,
          f.size.height,
          curVf
        );
        var nx = Math.round(clamped.x);
        var ny = Math.round(clamped.y);
        if (nx !== Math.round(f.origin.x) || ny !== Math.round(f.origin.y)) {
          win.setFrameOrigin($.NSMakePoint(nx, ny));
          if (!isOrbMode) savedFullOrigin = { x: nx, y: ny };
          strollSubX = nx;
          strollSubY = ny;
          if (isPanelOpen) positionPanelNearPet();
        }
        var movingTilt = Math.abs(dragVelX) >= 0.14 || Math.abs(dragVelY) >= 0.14;
        if (movingTilt && nowMs - dragLastTiltSentAt >= 16) {
          dragLastTiltSentAt = nowMs;
          dragTiltZeroSent = false;
          evalPetJs("window.__petDragTilt && window.__petDragTilt(" + dragVelX.toFixed(2) + "," + dragVelY.toFixed(2) + ");");
        } else if (!movingTilt && !dragTiltZeroSent && nowMs - dragLastTiltSentAt >= 16) {
          dragLastTiltSentAt = nowMs;
          dragTiltZeroSent = true;
          evalPetJs("window.__petDragTilt && window.__petDragTilt(0,0);");
        }
        if (Math.abs(dx) >= 5) {
          var curDir = dx > 0 ? 1 : -1;
          if (nowMs - dragShakeAt > 1500) {
            dragShakeFlips = 0;
            dragShakeAt = nowMs;
          }
          if (dragShakeDir !== 0 && curDir !== dragShakeDir) {
            dragShakeFlips += 1;
            if (dragShakeFlips >= 5 && !dragDizzySent) {
              dragDizzySent = true;
              evalPetJs("window.__petOnShakeDizzy && window.__petOnShakeDizzy();");
            }
          }
          dragShakeDir = curDir;
        }
        if (nowMs - lastEdgeNotifyAt > 2200) {
          var edgeHit = "";
          if (ny >= clamped.maxY - 4) edgeHit = "top";
          else if (nx <= clamped.minX + 6) edgeHit = "left";
          else if (nx >= clamped.maxX - 6) edgeHit = "right";
          if (edgeHit) {
            lastEdgeNotifyAt = nowMs;
            evalPetJs("window.__petOnEdge && window.__petOnEdge('" + edgeHit + "');");
          }
        }
        if (dragSnapZone && !isOrbMode) {
          var petCx = nx + f.size.width * 0.5;
          var petCy = ny + f.size.height * 0.36;
          var curIn =
            m.x >= dragSnapZone.left - 36 &&
            m.x <= dragSnapZone.right + 36 &&
            m.y >= dragSnapZone.bottom - 34 &&
            m.y <= dragSnapZone.top + 118;
          var petIn =
            petCx >= dragSnapZone.left - 36 &&
            petCx <= dragSnapZone.right + 36 &&
            petCy >= dragSnapZone.bottom - 34 &&
            petCy <= dragSnapZone.top + 96;
          var inSnap = curIn || petIn;
          var nextPct = Math.max(6, Math.min(94, Math.round(((m.x - dragSnapZone.left) / dragSnapZone.width) * 100)));
          if (inSnap !== dragNearComposer) {
            dragNearComposer = inSnap;
            dragSnapRelPct = nextPct;
            dragSnapLastSentPct = nextPct;
            dragSnapLastSentAt = nowMs;
            evalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(" + (inSnap ? "true" : "false") + ");");
            postCompanion("/api/composer-snap-hover", { active: inSnap, relPct: nextPct });
          } else if (inSnap && Math.abs(nextPct - dragSnapLastSentPct) >= 4 && nowMs - dragSnapLastSentAt >= 65) {
            dragSnapRelPct = nextPct;
            dragSnapLastSentPct = nextPct;
            dragSnapLastSentAt = nowMs;
            postCompanion("/api/composer-snap-hover", { active: true, relPct: nextPct });
          }
        }
        return;
      }

      if (landCoastActive && !nativeDragging && !isOrbMode) {
        var nowCoast = Date.now();
        var dtCoast = landCoastLastMs > 0 ? Math.min(0.04, Math.max(0.004, (nowCoast - landCoastLastMs) / 1000.0)) : 0.008;
        landCoastLastMs = nowCoast;
        if (nowCoast >= landCoastUntil || Math.abs(landCoastVx) < 0.18) {
          landCoastActive = false;
          landCoastVx = 0;
          landCoastVf = null;
        } else {
          var coastVf = landCoastVf || getPetScreenVisibleFrame();
          var padCX = Math.round(f.size.width * 0.14);
          var minCX = coastVf.origin.x - padCX;
          var maxCX = coastVf.origin.x + coastVf.size.width - f.size.width + padCX;
          var stepScale = dtCoast / 0.008;
          var rawCx = landCoastSubX + landCoastVx * stepScale;
          if (rawCx <= minCX || rawCx >= maxCX) {
            rawCx = Math.max(minCX, Math.min(maxCX, rawCx));
            landCoastVx = 0;
          }
          landCoastSubX = rawCx;
          landCoastVx *= Math.exp(-dtCoast * 18.0);
          var cnx = Math.round(landCoastSubX);
          var cny = Math.round(f.origin.y);
          if (cnx !== Math.round(f.origin.x)) {
            win.setFrameOrigin($.NSMakePoint(cnx, cny));
            savedFullOrigin = { x: cnx, y: cny };
            strollSubX = cnx;
            strollSubY = cny;
            if (isPanelOpen) positionPanelNearPet();
          }
        }
      }

      // 120Hz frame-rate-independent 2D native stroll with 4-border bounce (zero per-frame WebKit IPC)
      if (nativeStrolling && !isOrbMode) {
        var nowStroll = Date.now();
        var dtSec =
          lastStrollTickMs > 0
            ? Math.min(0.05, Math.max(0, (nowStroll - lastStrollTickMs) / 1000.0))
            : 0.008;
        lastStrollTickMs = nowStroll;
        if (dtSec > 0) {
          var curVfS = getPetScreenVisibleFrame();
          var agyRectS = boundToAgy && lastAgyRunning ? lastAgyRect : null;
          var insideAgySpan =
            agyRectS &&
            f.origin.x + f.size.width > agyRectS.x &&
            f.origin.x < agyRectS.x + agyRectS.w &&
            f.origin.y + f.size.height > agyRectS.y &&
            f.origin.y < agyRectS.y + agyRectS.h;
          var minXS = insideAgySpan
            ? Math.max(curVfS.origin.x + 8, agyRectS.x + 12)
            : curVfS.origin.x + 12;
          var maxXS = insideAgySpan
            ? Math.min(curVfS.origin.x + curVfS.size.width - f.size.width - 8, agyRectS.x + agyRectS.w - f.size.width - 12)
            : curVfS.origin.x + curVfS.size.width - f.size.width - 12;
          var minYS = insideAgySpan
            ? Math.max(curVfS.origin.y + 8, agyRectS.y + 12)
            : curVfS.origin.y + 12;
          var maxYS = insideAgySpan
            ? Math.min(curVfS.origin.y + curVfS.size.height - f.size.height - 8, agyRectS.y + agyRectS.h - f.size.height - 12)
            : curVfS.origin.y + curVfS.size.height - f.size.height - 12;
          if (maxXS < minXS) maxXS = minXS;
          if (maxYS < minYS) maxYS = minYS;
          if (strollSubX === null || Math.abs(strollSubX - f.origin.x) > 3) {
            strollSubX = f.origin.x;
          }
          if (strollSubY === null || Math.abs(strollSubY - f.origin.y) > 3) {
            strollSubY = f.origin.y;
          }
          var sdx = nativeStrollVx * dtSec;
          var sdy = -nativeStrollVy * dtSec; // AppKit Y increases upward; screen vy increases downward
          var rawX = strollSubX + sdx;
          var rawY = strollSubY + sdy;
          var hitH = "";
          var hitV = "";
          if (sdx < 0 && rawX <= minXS) {
            rawX = minXS;
            hitH = "left";
          } else if (sdx > 0 && rawX >= maxXS) {
            rawX = maxXS;
            hitH = "right";
          }
          if (sdy > 0 && rawY >= maxYS) {
            rawY = maxYS;
            hitV = "top";
          } else if (sdy < 0 && rawY <= minYS) {
            rawY = minYS;
            hitV = "bottom";
          }
          strollSubX = rawX;
          strollSubY = rawY;
          var snx = Math.round(rawX);
          var sny = Math.round(rawY);
          if (snx !== Math.round(f.origin.x) || sny !== Math.round(f.origin.y)) {
            win.setFrameOrigin($.NSMakePoint(snx, sny));
            savedFullOrigin = { x: snx, y: sny };
            if (isPanelOpen) positionPanelNearPet();
          }
          var hitSide = hitH && hitV ? (hitH + "-" + hitV) : (hitH || hitV);
          if (hitSide) {
            nativeStrolling = false;
            nativeStrollVx = 0;
            nativeStrollVy = 0;
            evalPetJs("window.__petOnBoundary && window.__petOnBoundary('" + hitSide + "');");
          }
        }
      }

      // Transparent margin click-through when not dragging! (idle already throttled above)
      if (nativeStrolling) {
        if (wandActive) {
          setWinIgnoresMouse(false);
          return;
        }
        if (!lastIgnoresMouse && ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0) {
          return;
        }
      }
      var inWin =
        m.x >= f.origin.x &&
        m.x <= f.origin.x + f.size.width &&
        m.y >= f.origin.y &&
        m.y <= f.origin.y + f.size.height;
      if (!inWin) {
        setWinIgnoresMouse(true);
        if (wasInsideWin) {
          wasInsideWin = false;
          probeHitPending = false;
          evalPetJs("window.__petNativeLeave && window.__petNativeLeave();");
        }
        return;
      }
      var relTopX = m.x - f.origin.x;
      var relTopY = (f.origin.y + f.size.height) - m.y;
      var syncFirstEntry = !wasInsideWin;
      wasInsideWin = true;
      if (syncFirstEntry) {
        setWinIgnoresMouse(!checkSyncAlphaMask(relTopX, relTopY, f.size.width, f.size.height));
      }
      var nowProbeMs = Date.now();
      if (probeHitPending && nowProbeMs - probeHitLastSent > 320) {
        probeHitPending = false;
      }
      if (!probeHitPending && nowProbeMs - probeHitLastAt >= 18) {
        probeHitLastAt = nowProbeMs;
        probeHitLastSent = nowProbeMs;
        probeHitPending = true;
        try {
          if (wv) {
            wv.evaluateJavaScriptCompletionHandler(
              "window.__petNativeProbe ? window.__petNativeProbe(" +
                relTopX.toFixed(1) + "," + relTopY.toFixed(1) + ") : -1",
              probeHitHandler
            );
          } else {
            probeHitPending = false;
          }
        } catch (e) {
          probeHitPending = false;
        }
      }
    } catch (e) {}
  }

  function getPrimaryScreenHeight() {
    try {
      var screens = $.NSScreen.screens;
      if (screens && screens.count > 0) {
        return screens.objectAtIndex(0).frame.size.height;
      }
    } catch (e) {}
    return $.NSScreen.mainScreen.frame.size.height;
  }

  function findAntigravityApp() {
    try {
      var apps = $.NSWorkspace.sharedWorkspace.runningApplications;
      var count = apps.count;
      for (var i = 0; i < count; i++) {
        var a = apps.objectAtIndex(i);
        var name = a.localizedName ? String(ObjC.unwrap(a.localizedName)) : "";
        var urlObj = a.bundleURL;
        var pathStr = urlObj && urlObj.path ? String(ObjC.unwrap(urlObj.path)) : "";
        if (name === "Antigravity" || pathStr.indexOf("/Antigravity.app") !== -1) {
          return a;
        }
      }
    } catch (e) {}
    return null;
  }

  function getAntigravityMainWindowAppKitRect(agyPid) {
    try {
      var raw = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID);
      if (!raw) return null;
      var list = ObjC.deepUnwrap(ObjC.castRefToObject(raw));
      if (!list || !list.length) return null;
      var best = null;
      var bestArea = 0;
      for (var i = 0; i < list.length; i++) {
        var w = list[i];
        if (w.kCGWindowOwnerPID !== agyPid) continue;
        if (w.kCGWindowLayer !== 0) continue;
        var b = w.kCGWindowBounds;
        if (!b || b.Width < 360 || b.Height < 260) continue;
        var area = b.Width * b.Height;
        if (area > bestArea) {
          bestArea = area;
          best = b;
        }
      }
      if (!best) return null;
      var screenH = getPrimaryScreenHeight();
      return {
        x: best.X,
        y: screenH - (best.Y + best.Height),
        w: best.Width,
        h: best.Height
      };
    } catch (e) {
      return null;
    }
  }

  function setPetWindowRect(x, y, w, h) {
    var rect = $.NSMakeRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    win.setFrameDisplay(rect, true);
    wv.setFrame($.NSMakeRect(0, 0, Math.round(w), Math.round(h)));
  }

  function positionPanelNearPet() {
    var cur = win.frame;
    var curVf = getPetScreenVisibleFrame();
    var px = Math.round(cur.origin.x + (cur.size.width - PANEL_W) / 2.0);
    var py = Math.round(cur.origin.y + cur.size.height - 6);

    // Clamp horizontally within screen visibleFrame
    if (px + PANEL_W > curVf.origin.x + curVf.size.width - 8) {
      px = Math.round(curVf.origin.x + curVf.size.width - PANEL_W - 8);
    }
    if (px < curVf.origin.x + 8) {
      px = Math.round(curVf.origin.x + 8);
    }

    // Flip below pet if not enough room above (pet itself NEVER moves!)
    if (py + PANEL_H > curVf.origin.y + curVf.size.height - 8) {
      var belowY = Math.round(cur.origin.y - PANEL_H + 6);
      if (belowY >= curVf.origin.y + 8) {
        py = belowY;
      } else {
        py = Math.round(curVf.origin.y + curVf.size.height - PANEL_H - 8);
      }
    }

    panelWin.setFrameDisplay($.NSMakeRect(px, py, PANEL_W, PANEL_H), true);
    panelWv.setFrame($.NSMakeRect(0, 0, PANEL_W, PANEL_H));
  }

  function setPanelOpenState(open) {
    var next = Boolean(open);
    if (isOrbMode) next = false;
    isPanelOpen = next;
    postCompanion("/api/panel-state", { open: isPanelOpen });
    if (isPanelOpen) {
      positionPanelNearPet();
      panelWin.orderFrontRegardless;
      panelWin.makeKeyWindow;
    } else {
      panelWin.orderOut(null);
    }
  }

  function dockToAntigravity() {
    var agy = boundToAgy ? findAntigravityApp() : null;
    var rect = agy ? getAntigravityMainWindowAppKitRect(agy.processIdentifier) : null;
    var dims = isOrbMode ? { w: 52, h: 52 } : calcPetDims(savedSizeH);
    var tx, ty;
    if (boundToAgy && rect) {
      tx = rect.x + rect.w - dims.w - 6;
      ty = rect.y + 30;
    } else {
      var curVf = getPetScreenVisibleFrame();
      tx = curVf.origin.x + curVf.size.width - dims.w - 8;
      ty = curVf.origin.y + 34;
    }
    if (!isOrbMode) {
      savedFullOrigin = { x: tx, y: ty };
    }
    setPetWindowRect(tx, ty, dims.w, dims.h);
    if (isPanelOpen) positionPanelNearPet();
    if (rect) lastAgyRect = rect;
  }

  function enterOrbMode() {
    nativeStrolling = false;
    nativeStrollVx = 0;
    nativeStrollVy = 0;
    if (isPanelOpen) setPanelOpenState(false);
    if (!isOrbMode) {
      var cur = win.frame;
      savedFullOrigin = { x: cur.origin.x, y: cur.origin.y };
      isOrbMode = true;
      var orbSize = 52;
      var ox = savedFullOrigin.x + cur.size.width - orbSize - 8;
      var oy = savedFullOrigin.y + 8;
      setPetWindowRect(ox, oy, orbSize, orbSize);
    }
    win.orderFrontRegardless;
    isShowingOnScreen = true;
  }

  function exitOrbMode() {
    if (isOrbMode) {
      isOrbMode = false;
      var fDims = calcPetDims(savedSizeH);
      setPetWindowRect(savedFullOrigin.x, savedFullOrigin.y, fDims.w, fDims.h);
    }
  }

  function postCompanion(pathname, payload) {
    try {
      var url = $.NSURL.URLWithString(companionOrigin + pathname);
      var req = $.NSMutableURLRequest.requestWithURL(url);
      req.setHTTPMethod("POST");
      req.setValueForHTTPHeaderField("application/json", "Content-Type");
      var jsonStr = $.NSString.stringWithString(JSON.stringify(payload || {}));
      req.setHTTPBody(jsonStr.dataUsingEncoding($.NSUTF8StringEncoding));
      $.NSURLSession.sharedSession.dataTaskWithRequest(req).resume;
    } catch (e) {}
  }

  function triggerEntrance(reason) {
    postCompanion("/api/pet-entrance", { reason: reason || "launch" });
  }

  function applyVisibility(visible, useOrb, playEntrance) {
    isPetVisible = !!visible;
    if (isPetVisible) {
      exitOrbMode();
      win.orderFrontRegardless;
      isShowingOnScreen = true;
      if (playEntrance) {
        triggerEntrance("summon");
      }
    } else if (useOrb) {
      enterOrbMode();
    } else {
      nativeDragging = false;
      nativeStrolling = false;
      nativeStrollVx = 0;
      nativeStrollVy = 0;
      if (isPanelOpen) setPanelOpenState(false);
      exitOrbMode();
      win.orderOut(null);
      isShowingOnScreen = false;
    }
  }

  function syncPrefsFileState() {
    try {
      var fm = $.NSFileManager.defaultManager;
      var attrs = fm.attributesOfItemAtPathError(prefsPathStr, null);
      if (!attrs) return;
      var mdate = attrs.objectForKey($.NSFileModificationDate);
      var mSec = mdate ? (Number(mdate.timeIntervalSince1970) || 0) : 0;
      if (mSec <= lastPrefsMtimeSec) return;
      lastPrefsMtimeSec = mSec;
      var raw = $.NSString.stringWithContentsOfFileEncodingError(prefsPathStr, $.NSUTF8StringEncoding, null);
      if (!raw) return;
      var p = JSON.parse(String(ObjC.unwrap(raw)));
      if (!p || typeof p !== "object") return;
      if (typeof p.boundToAgy === "boolean") boundToAgy = p.boundToAgy;
      var overallVis = typeof p.petVisible === "boolean" ? p.petVisible : true;
      var dockMode = p.petDockMode === "composer" ? "composer" : "desktop";
      var shouldFloat = overallVis && dockMode !== "composer";
      var pop = p.popOutAt && typeof p.popOutAt === "object" ? p.popOutAt : null;
      var isFreshPop = Boolean(pop && typeof pop.ts === "number" && pop.ts > lastPopOutTs && (Date.now() - pop.ts) < 5000);
      if (isFreshPop) {
        lastPopOutTs = pop.ts;
        composerSnapCooldownUntil = Date.now() + 1400;
        if (shouldFloat && pop.atCursor) {
          var ml = $.NSEvent.mouseLocation;
          var cf = win.frame;
          var nx = Math.round(ml.x - cf.size.width * 0.5);
          var ny = Math.round(ml.y - cf.size.height * 0.46);
          win.setFrameOrigin($.NSMakePoint(nx, ny));
          savedFullOrigin = { x: nx, y: ny };
          strollSubX = nx;
          strollSubY = ny;
          ensurePetOnScreen();
        }
        if (shouldFloat) {
          applyVisibility(true, false, true);
          if (pop.openPanel) {
            positionPanelNearPet();
            setPanelOpenState(true);
          }
        }
        return;
      }
      if (shouldFloat !== isPetVisible) {
        applyVisibility(shouldFloat, false, shouldFloat);
      }
    } catch (e) {}
  }

  function syncBindingTick() {
    try {
      // Never run CGWindowListCopyWindowInfo / findAntigravityApp mid-drag (prevents 10-60ms native drag hitches!)
      if (nativeDragging) return;
      syncPrefsFileState();
      if (isShowingOnScreen && !nativeStrolling && !landCoastActive) {
        ensurePetOnScreen();
      }
      if (!boundToAgy) {
        dockedOnce = true;
        if (isPetVisible || isOrbMode) {
          if (!isShowingOnScreen) {
            win.orderFrontRegardless;
            if (isPanelOpen) panelWin.orderFrontRegardless;
            isShowingOnScreen = true;
          }
        } else if (isShowingOnScreen) {
          win.orderOut(null);
          panelWin.orderOut(null);
          isShowingOnScreen = false;
        }
        return;
      }

      var agy = findAntigravityApp();
      var agyRunning = Boolean(agy);
      var agyPid = agyRunning ? agy.processIdentifier : -1;
      var agyRect = agyRunning ? getAntigravityMainWindowAppKitRect(agyPid) : null;

      if (agyRunning && agyRect && !dockedOnce) {
        dockedOnce = true;
        dockToAntigravity();
      }

      var frontApp = $.NSWorkspace.sharedWorkspace.frontmostApplication;
      var frontPid = frontApp ? frontApp.processIdentifier : -1;
      var agyHidden = agyRunning ? Boolean(agy.isHidden) : true;
      var shouldBeVisible = agyRunning && !agyHidden && Boolean(agyRect) && (frontPid === agyPid || frontPid === myPid);

      if (!shouldBeVisible) {
        if (isShowingOnScreen) {
          win.orderOut(null);
          panelWin.orderOut(null);
          isShowingOnScreen = false;
        }
        lastAgyRunning = agyRunning;
        return;
      }

      if (!nativeDragging) {
        if (lastAgyRect && agyRect) {
          var dRight = (agyRect.x + agyRect.w) - (lastAgyRect.x + lastAgyRect.w);
          var dBottom = agyRect.y - lastAgyRect.y;
          if (Math.abs(dRight) >= 1 || Math.abs(dBottom) >= 1) {
            var cur = win.frame;
            var nx = cur.origin.x + dRight;
            var ny = cur.origin.y + dBottom;
            win.setFrameOrigin($.NSMakePoint(Math.round(nx), Math.round(ny)));
            savedFullOrigin.x += dRight;
            savedFullOrigin.y += dBottom;
            if (strollSubX !== null) strollSubX += dRight;
            if (strollSubY !== null) strollSubY += dBottom;
            if (isPanelOpen) positionPanelNearPet();
            lastAgyRect = agyRect;
          }
        } else if (agyRect) {
          lastAgyRect = agyRect;
        }
      }

      if (isPetVisible || isOrbMode) {
        var freshlyOpened = !lastAgyRunning && agyRunning;
        if (!isShowingOnScreen) {
          win.orderFrontRegardless;
          if (isPanelOpen) {
            positionPanelNearPet();
            panelWin.orderFrontRegardless;
          }
          isShowingOnScreen = true;
          if (freshlyOpened && isPetVisible) {
            triggerEntrance("launch");
          }
        }
      }
      lastAgyRunning = agyRunning;
    } catch (e) {
      console.log("syncBindingTick error:", e);
    }
  }

  ObjC.registerSubclass({
    name: "PetMessageHandler",
    superclass: "NSObject",
    methods: {
      "userContentController:didReceiveScriptMessage:": {
        types: ["void", ["id", "id"]],
        implementation: function (_controller, message) {
          try {
            var body = message.body;
            if (!body) return;
            var type = String(ObjC.unwrap(body.objectForKey("type")));
            if (type === "dragStart") {
              if (isOrbMode) return;
              nativeStrolling = false;
              nativeStrollVx = 0;
              nativeStrollVy = 0;
              var dm = $.NSEvent.mouseLocation;
              var df = win.frame;
              var rawGrabX = ObjC.unwrap(body.objectForKey("grabX"));
              var rawGrabY = ObjC.unwrap(body.objectForKey("grabY"));
              var hasGrab =
                typeof rawGrabX === "number" &&
                typeof rawGrabY === "number" &&
                isFinite(rawGrabX) &&
                isFinite(rawGrabY);
              nativeDragging = true;
              landCoastActive = false;
              landCoastVx = 0;
              landCoastVf = null;
              dragVelX = 0;
              dragVelY = 0;
              dragTiltZeroSent = true;
              setWinIgnoresMouse(false);
              dragActiveVf = getScreenVisibleFrameAtPoint(dm.x, dm.y, getPetScreenVisibleFrame());
              dragMouseStartX = dm.x;
              dragMouseStartY = dm.y;
              dragWinStartX = hasGrab ? dm.x - rawGrabX : df.origin.x;
              dragWinStartY = hasGrab ? dm.y - rawGrabY : df.origin.y;
              dragLastMX = dm.x;
              dragLastMY = dm.y;
              dragLastTickMs = Date.now();
              dragShakeDir = 0;
              dragShakeFlips = 0;
              dragShakeAt = dragLastTickMs;
              dragDizzySent = false;
              dragSnapZone = computeAppKitComposerSnapZone();
              dragNearComposer = false;
              dragSnapLastSentPct = -1;
            } else if (type === "dragRelease") {
              finishNativeDrag();
            } else if (type === "dragCancel") {
              nativeDragging = false;
              dragVelX = 0;
              dragVelY = 0;
              dragActiveVf = null;
              dragSnapZone = null;
              if (dragNearComposer) {
                dragNearComposer = false;
                evalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
                postCompanion("/api/composer-snap-hover", { active: false });
              }
              landCoastActive = false;
              landCoastVx = 0;
              landCoastVf = null;
            } else if (type === "composerRect") {
              try {
                var cr = ObjC.deepUnwrap(body.objectForKey("rect"));
                if (cr && typeof cr === "object") composerRectData = cr;
              } catch (e) {}
            } else if (type === "alphaMask") {
              var mw = Number(ObjC.unwrap(body.objectForKey("w"))) || 0;
              var mh = Number(ObjC.unwrap(body.objectForKey("h"))) || 0;
              var mhex = "";
              try { mhex = String(ObjC.unwrap(body.objectForKey("hex")) || ""); } catch (e) {}
              decodeAlphaMaskHex(mw, mh, mhex);
            } else if (type === "setWand") {
              wandActive = Boolean(ObjC.unwrap(body.objectForKey("active")));
              lastWandTickMs = 0;
              if (!wandActive) {
                lastWandSentInside = false;
                lastWandSentNear = false;
                lastWandSentX = -9999;
                lastWandSentY = -9999;
              }
            } else if (type === "strollState") {
              var stActive = Boolean(ObjC.unwrap(body.objectForKey("active")));
              var stVx = Number(ObjC.unwrap(body.objectForKey("vx"))) || 0;
              var stVy = Number(ObjC.unwrap(body.objectForKey("vy"))) || 0;
              if (stActive && !isOrbMode && !nativeDragging && (Math.abs(stVx) > 0.1 || Math.abs(stVy) > 0.1)) {
                nativeStrolling = true;
                nativeStrollVx = stVx;
                nativeStrollVy = stVy;
                lastStrollTickMs = Date.now();
              } else {
                nativeStrolling = false;
                nativeStrollVx = 0;
                nativeStrollVy = 0;
              }
            } else if (type === "drag") {
              var dx = Number(ObjC.unwrap(body.objectForKey("dx"))) || 0;
              var dy = Number(ObjC.unwrap(body.objectForKey("dy"))) || 0;
              var f = win.frame;
              var curVf = getPetScreenVisibleFrame();
              var padX = Math.round(f.size.width * 0.28);
              var minX = curVf.origin.x - padX;
              var maxX = curVf.origin.x + curVf.size.width - f.size.width + padX;
              var minY = curVf.origin.y - 24;
              var maxY = curVf.origin.y + curVf.size.height - f.size.height + 16;
              var rawNx = Math.round(f.origin.x + dx);
              var rawNy = Math.round(f.origin.y - dy);
              var nx = Math.max(minX, Math.min(maxX, rawNx));
              var ny = Math.max(minY, Math.min(maxY, rawNy));
              win.setFrameOrigin($.NSMakePoint(nx, ny));
              if (!isOrbMode) {
                savedFullOrigin = { x: nx, y: ny };
              }
              strollSubX = nx;
              strollSubY = ny;
              if (isPanelOpen) positionPanelNearPet();

              var nowMs = Date.now();
              if (nowMs - lastEdgeNotifyAt > 2200) {
                var edgeHit = "";
                if (ny >= maxY - 4) edgeHit = "top";
                else if (nx <= minX + 6) edgeHit = "left";
                else if (nx >= maxX - 6) edgeHit = "right";
                if (edgeHit) {
                  lastEdgeNotifyAt = nowMs;
                  evalPetJs("window.__petOnEdge && window.__petOnEdge('" + edgeHit + "');");
                }
              }
            } else if (type === "strollStep") {
              if (isOrbMode || nativeDragging) return;
              var sdx = Number(ObjC.unwrap(body.objectForKey("dx"))) || 0;
              var sdy = Number(ObjC.unwrap(body.objectForKey("dy"))) || 0;
              var sf = win.frame;
              var curVfS = getPetScreenVisibleFrame();
              var agyS = boundToAgy ? findAntigravityApp() : null;
              var agyRectS = agyS ? getAntigravityMainWindowAppKitRect(agyS.processIdentifier) : null;
              var insideAgySpan =
                agyRectS &&
                sf.origin.x + sf.size.width > agyRectS.x &&
                sf.origin.x < agyRectS.x + agyRectS.w;
              var minXS = insideAgySpan ? agyRectS.x + 12 : curVfS.origin.x + 12;
              var maxXS = insideAgySpan
                ? agyRectS.x + agyRectS.w - sf.size.width - 12
                : curVfS.origin.x + curVfS.size.width - sf.size.width - 12;
              if (maxXS < minXS) maxXS = minXS;
              var minYS = curVfS.origin.y - 24;
              var maxYS = curVfS.origin.y + curVfS.size.height - sf.size.height + 16;
              if (strollSubX === null || Math.abs(strollSubX - sf.origin.x) > 3) {
                strollSubX = sf.origin.x;
              }
              var rawX = strollSubX + sdx;
              var rawY = sf.origin.y + sdy;
              var hitSide = "";
              if (sdx < 0 && rawX <= minXS) {
                rawX = minXS;
                hitSide = "left";
              } else if (sdx > 0 && rawX >= maxXS) {
                rawX = maxXS;
                hitSide = "right";
              }
              strollSubX = rawX;
              rawY = Math.max(minYS, Math.min(maxYS, rawY));
              var snx = Math.round(rawX);
              var sny = Math.round(rawY);
              win.setFrameOrigin($.NSMakePoint(snx, sny));
              savedFullOrigin = { x: snx, y: sny };
              if (isPanelOpen) positionPanelNearPet();
              if (hitSide) {
                evalPetJs("window.__petOnBoundary && window.__petOnBoundary('" + hitSide + "');");
              }
            } else if (type === "floatOffset") {
              if (isOrbMode || nativeDragging) return;
              var offY = Number(ObjC.unwrap(body.objectForKey("y"))) || 0;
              var offX = Number(ObjC.unwrap(body.objectForKey("x"))) || 0;
              var curVfF = getPetScreenVisibleFrame();
              var ff = win.frame;
              var fx = Math.max(
                curVfF.origin.x - 40,
                Math.min(curVfF.origin.x + curVfF.size.width - ff.size.width + 40, Math.round(savedFullOrigin.x + offX))
              );
              var fy = Math.max(
                curVfF.origin.y - 12,
                Math.min(curVfF.origin.y + curVfF.size.height - ff.size.height + 12, Math.round(savedFullOrigin.y + offY))
              );
              win.setFrameOrigin($.NSMakePoint(fx, fy));
              if (isPanelOpen) positionPanelNearPet();
            } else if (type === "setSize") {
              var targetSize = Number(ObjC.unwrap(body.objectForKey("size"))) || 240;
              targetSize = Math.max(180, Math.min(340, Math.round(targetSize)));
              if (targetSize === savedSizeH) return;
              savedSizeH = targetSize;
              var cur2 = win.frame;
              var d2 = calcPetDims(savedSizeH);
              var rx2 = Math.round(cur2.origin.x + (cur2.size.width - d2.w) / 2.0);
              savedFullOrigin = { x: rx2, y: Math.round(cur2.origin.y) };
              strollSubX = rx2;
              strollSubY = Math.round(cur2.origin.y);
              setPetWindowRect(rx2, cur2.origin.y, d2.w, d2.h);
              if (isPanelOpen) positionPanelNearPet();
            } else if (type === "panelToggle") {
              setPanelOpenState(!isPanelOpen);
            } else if (type === "panel") {
              var openFlag = Boolean(ObjC.unwrap(body.objectForKey("open")));
              setPanelOpenState(openFlag);
            } else if (type === "setBound") {
              boundToAgy = Boolean(ObjC.unwrap(body.objectForKey("bound")));
              syncBindingTick();
            } else if (type === "dock") {
              nativeStrolling = false;
              nativeStrollVx = 0;
              nativeStrollVy = 0;
              var beforeF = win.frame;
              dockToAntigravity();
              var afterF = win.frame;
              strollSubX = afterF.origin.x;
              strollSubY = afterF.origin.y;
              var distDock = Math.round(Math.hypot(afterF.origin.x - beforeF.origin.x, afterF.origin.y - beforeF.origin.y));
              evalPetJs("window.__petOnDock && window.__petOnDock(" + distDock + ");");
            } else if (type === "focusAgy") {
              var agyApp = findAntigravityApp();
              if (agyApp) {
                agyApp.activateWithOptions($.NSApplicationActivateIgnoringOtherApps);
              }
            } else if (type === "hide") {
              var useOrb = false;
              try { useOrb = Boolean(ObjC.unwrap(body.objectForKey("orb"))); } catch (e) {}
              applyVisibility(false, useOrb, false);
            } else if (type === "show") {
              var withEntrance = false;
              try { withEntrance = Boolean(ObjC.unwrap(body.objectForKey("entrance"))); } catch (e) {}
              applyVisibility(true, false, withEntrance);
            } else if (type === "close") {
              var closeOrb = false;
              try { closeOrb = Boolean(ObjC.unwrap(body.objectForKey("orb"))); } catch (e) {}
              applyVisibility(false, closeOrb, false);
              postCompanion("/api/pet-visibility", { visible: false });
            } else if (type === "quit") {
              app.terminate(null);
            }
          } catch (e) {
            console.log("PetMessageHandler error:", e);
          }
        }
      }
    }
  });

  var handler = $.PetMessageHandler.alloc.init;

  var cfgPet = $.WKWebViewConfiguration.alloc.init;
  cfgPet.userContentController.addScriptMessageHandlerName(handler, "pet");
  var wv = $.WKWebView.alloc.initWithFrameConfiguration($.NSMakeRect(0, 0, initDims.w, initDims.h), cfgPet);
  wv.setValueForKey(false, "drawsBackground");
  win.setContentView(wv);
  wv.loadRequest($.NSURLRequest.requestWithURL($.NSURL.URLWithString(companionOrigin + "/pet-window.html")));

  var cfgPanel = $.WKWebViewConfiguration.alloc.init;
  cfgPanel.userContentController.addScriptMessageHandlerName(handler, "pet");
  var panelWv = $.WKWebView.alloc.initWithFrameConfiguration($.NSMakeRect(0, 0, PANEL_W, PANEL_H), cfgPanel);
  panelWv.setValueForKey(false, "drawsBackground");
  panelWin.setContentView(panelWv);
  panelWv.loadRequest($.NSURLRequest.requestWithURL($.NSURL.URLWithString(companionOrigin + "/pet-window.html?view=panel")));

  ObjC.registerSubclass({
    name: "PetTimerTarget",
    superclass: "NSObject",
    methods: {
      "onTick:": {
        types: ["void", ["id"]],
        implementation: function (_timer) {
          syncBindingTick();
        }
      },
      "onFastTick:": {
        types: ["void", ["id"]],
        implementation: function (_timer) {
          fastMotionTick();
        }
      }
    }
  });

  var timerTarget = $.PetTimerTarget.alloc.init;
  var bindTimer = $.NSTimer.timerWithTimeIntervalTargetSelectorUserInfoRepeats(
    0.15,
    timerTarget,
    "onTick:",
    null,
    true
  );
  var fastTimer = $.NSTimer.timerWithTimeIntervalTargetSelectorUserInfoRepeats(
    0.008,
    timerTarget,
    "onFastTick:",
    null,
    true
  );
  var mainLoop = $.NSRunLoop.currentRunLoop;
  mainLoop.addTimerForMode(bindTimer, $.NSRunLoopCommonModes);
  mainLoop.addTimerForMode(fastTimer, $.NSRunLoopCommonModes);

  if (isPetVisible) {
    win.orderFrontRegardless;
    isShowingOnScreen = true;
  } else {
    win.orderOut(null);
    isShowingOnScreen = false;
  }
  panelWin.orderOut(null);
  syncBindingTick();
  app.run;
}
