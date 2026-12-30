ObjC.import("Foundation");
ObjC.import("AppKit");
ObjC.import("WebKit");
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
  var PANEL_PAD_X = 28;
  var PANEL_PAD_T = 22;
  var PANEL_PAD_B = 34;
  var PANEL_W = 388 + PANEL_PAD_X * 2; // 444 (388px card + 28px unclipped shadow buffer each side)
  var PANEL_H = 372 + PANEL_PAD_T + PANEL_PAD_B; // 428 (372px card + 22px top / 34px bottom shadow buffer)
  var lastEdgeNotifyAt = 0;

  // Hydrate prefs synchronously on Frame 0 so pet opens at exact saved size/binding (zero flash)
  var ORB_SIZE = 76;
  var initialPrefs = { sizePx: 240, boundToAgy: false, petVisible: true, petDockMode: "desktop", orbPosMac: null, gpuAcceleration: true };
  var rawGpuEnvObj = envDict ? envDict.objectForKey("HAKIMI_GPU_ACCEL") : null;
  if (rawGpuEnvObj) {
    var rawGpuEnv = String(ObjC.unwrap(rawGpuEnvObj)).trim();
    if (rawGpuEnv === "0") initialPrefs.gpuAcceleration = false;
    else if (rawGpuEnv === "1") initialPrefs.gpuAcceleration = true;
  }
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
      if (parsed && typeof parsed.gpuAcceleration === "boolean") initialPrefs.gpuAcceleration = parsed.gpuAcceleration;
      if (parsed && parsed.petDockMode === "composer") initialPrefs.petDockMode = "composer";
      if (parsed && parsed.popOutAt && typeof parsed.popOutAt.ts === "number") {
        lastPopOutTs = parsed.popOutAt.ts;
      }
      if (parsed && parsed.orbPosMac && typeof parsed.orbPosMac.x === "number" && typeof parsed.orbPosMac.y === "number" && isFinite(parsed.orbPosMac.x) && isFinite(parsed.orbPosMac.y)) {
        initialPrefs.orbPosMac = { x: Math.round(parsed.orbPosMac.x), y: Math.round(parsed.orbPosMac.y) };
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
    try { w.setCanHide(false); } catch (e) {}
    try { w.setHidesOnDeactivate(false); } catch (e) {}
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

  var cdpConnected = false;
  var cdpStateKnown = false;
  var petEnabledOverall = Boolean(initialPrefs.petVisible);
  var currentDockMode = initialPrefs.petDockMode === "composer" ? "composer" : "desktop";
  function isComposerPerchActive() {
    if (currentDockMode !== "composer") return false;
    if (cdpStateKnown) return cdpConnected;
    return Boolean(findAntigravityApp());
  }
  function shouldFloatOnDesktop() {
    return petEnabledOverall && !isComposerPerchActive();
  }
  var isPetVisible = shouldFloatOnDesktop();
  var boundToAgy = initialPrefs.boundToAgy;
  var isOrbMode = false;
  var isPanelOpen = false;
  var isShowingOnScreen = false;
  var soundsDirPath = String(ObjC.unwrap($.NSString.stringWithString("~/.agent-theme/gemini-loop/sounds").stringByExpandingTildeInPath));
  var nativeFileDataCache = {};
  var nativeWavDataCache = {};
  var nativeWavCacheKeys = [];
  var nativeActiveSounds = [];
  var nativeActiveSong = null;
  function playNativeSoundData(nsData, vol, isSong) {
    if (!nsData) return false;
    try {
      if (isSong && nativeActiveSong) {
        try { nativeActiveSong.stop(); } catch (e) {}
        nativeActiveSong = null;
      }
      var snd = $.NSSound.alloc.initWithData(nsData);
      if (!snd) return false;
      var v = Math.max(0.02, Math.min(1.0, Number(vol) || 0.35));
      try { snd.setVolume(v); } catch (e) {}
      var ok = Boolean(snd.play);
      if (ok) {
        if (isSong) nativeActiveSong = snd;
        else if (nativeActiveSong) {
          try { if (!nativeActiveSong.isPlaying) nativeActiveSong = null; } catch (e) { nativeActiveSong = null; }
        }
        // Keep active NSSound refs alive until playback ends (prevents premature ARC release)
        var alive = [];
        for (var i = 0; i < nativeActiveSounds.length; i++) {
          try { if (nativeActiveSounds[i].isPlaying) alive.push(nativeActiveSounds[i]); } catch (e) {}
        }
        alive.push(snd);
        if (alive.length > 16) alive = alive.slice(alive.length - 16);
        nativeActiveSounds = alive;
      }
      return ok;
    } catch (e) {
      return false;
    }
  }
  function cacheNativeSynthData(key, nsData) {
    if (!key || !nsData) return;
    if (!nativeWavDataCache[key]) {
      nativeWavCacheKeys.push(key);
      if (nativeWavCacheKeys.length > 192) {
        var oldK = nativeWavCacheKeys.shift();
        if (oldK) delete nativeWavDataCache[oldK];
      }
    }
    nativeWavDataCache[key] = nsData;
  }
  function playNativeSoundFile(name, vol) {
    if (!name || !/^[a-z0-9_]+$/.test(name)) return false;
    var cached = nativeFileDataCache[name];
    if (!cached) {
      var fullPath = soundsDirPath + "/" + name + ".wav";
      cached = $.NSData.dataWithContentsOfFile(fullPath);
      if (!cached) return false;
      nativeFileDataCache[name] = cached;
    }
    return playNativeSoundData(cached, vol);
  }
  function playNativeSoundWav(key, b64, vol, isSong) {
    var cacheKey = key ? ("wav:" + String(key).slice(0, 64)) : "";
    var data = cacheKey ? nativeWavDataCache[cacheKey] : null;
    if (!data && b64 && typeof b64 === "string" && b64.length < 1800000) {
      try {
        data = $.NSData.alloc.initWithBase64EncodedStringOptions(b64, 0);
        if (data && cacheKey) cacheNativeSynthData(cacheKey, data);
      } catch (e) {
        data = null;
      }
    }
    return playNativeSoundData(data, vol, Boolean(isSong));
  }
  var savedFullOrigin = { x: initX, y: initY };
  var savedOrbOrigin = initialPrefs.orbPosMac ? { x: initialPrefs.orbPosMac.x, y: initialPrefs.orbPosMac.y } : null;
  var lastAgyRunning = false;
  var lastAgyRect = null;
  var cachedAgyTopRect = null;
  var lastAgyRectHttpFetchAt = 0;
  var dockedOnce = false;
  var strollSubX = null;
  var strollSubY = null;

  // Desktop & IDE side-edge magnet: live tactile snap while dragging + smooth edge tuck & hover peek
  var sideDockEdge = ""; // "" | "left" | "right"
  var sideDockSurface = "desktop"; // "desktop" | "ide"
  var sideDockPeeking = false;
  var sideDockWaitCursorLeave = false;
  var sideDockLastHoverMs = 0;
  var sideDockAnimX = 0;
  var sideDockAnimActive = false;
  var sideDockLastTickMs = 0;
  var dragMagnetEdge = ""; // "" | "left" | "right"
  var lastNotifiedDragMagnetEdge = "";
  var dragStartSideEdge = ""; // "" | "left" | "right"
  var dragStartSideX = 0;
  var dragBrokeOutEdge = ""; // "" | "left" | "right" (blocks re-latching broken-out edge until cleared inward)
  var lastNotifiedSideEdge = "";
  var lastNotifiedSidePeek = false;
  var lastNotifiedSideSurface = "";

  var currentGpuAccel = initialPrefs.gpuAcceleration !== false;
  var lastErrLogMs = 0;
  function logPetErr(tag, err) {
    try {
      var nowE = Date.now();
      if (nowE - lastErrLogMs < 2000) return;
      lastErrLogMs = nowE;
      console.log("[floating-pet] " + tag + ": " + String(err && err.message ? err.message : err));
    } catch (_e) {}
  }
  // Persistent JXA block callback prevents ObjC bridge TypeError crash when WebKit finishes evaluateJavaScript
  var noopJsEvalHandler = function (_res, _err) {};
  function evalPetJs(code) {
    try {
      if (wv) wv.evaluateJavaScriptCompletionHandler(code, noopJsEvalHandler);
    } catch (e) {
      logPetErr("evalPetJs", e);
    }
  }
  function evalAllPetJs(code) {
    evalPetJs(code);
    try {
      if (panelWv) panelWv.evaluateJavaScriptCompletionHandler(code, noopJsEvalHandler);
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

  function clampOriginToVf(x, y, w, h, vf, orbMode) {
    var padX = orbMode ? 14 : Math.round(w * 0.14);
    var minX = vf.origin.x - padX;
    var maxX = vf.origin.x + vf.size.width - w + padX;
    var minY = orbMode ? (vf.origin.y - 14) : (vf.origin.y - 10);
    var maxY = orbMode ? (vf.origin.y + vf.size.height - h + 14) : (vf.origin.y + vf.size.height - h + 10);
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
      if (isOrbMode || nativeDragging || sideDockEdge) return;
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
  var dragSawNativeBtnDown = false;
  var dragArmed = false;
  var dragArmSawNativeBtnDown = false;
  var dragArmAtMs = 0;
  var dragDetachedFromEdge = "";
  var dragArmMouseX = 0;
  var dragArmMouseY = 0;
  var dragArmGrabX = 0;
  var dragArmGrabY = 0;
  var dragArmHasGrab = false;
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
  var probeHitStaticMiss = false;
  var lastMotionMx = -99999;
  var lastMotionMy = -99999;
  var lastMotionMoveMs = 0;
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
  var composerRectReceivedAt = 0;
  var dragSnapZone = null;
  var dragSnapSeq = 0;
  var dragNearComposer = false;
  var dragSnapRelPct = 16;
  var dragSnapLastSentPct = -1;
  var dragSnapLastSentAt = 0;
  var composerSnapCooldownUntil = 0;

  function fetchComposerRectSync() {
    try {
      var url = $.NSURL.URLWithString(companionOrigin + "/api/composer-rect");
      var req = $.NSURLRequest.requestWithURLCachePolicyTimeoutInterval(
        url,
        $.NSURLRequestReloadIgnoringLocalCacheData,
        0.35
      );
      var data = $.NSURLConnection.sendSynchronousRequestReturningResponseError(req, null, null);
      if (!data) return null;
      var raw = String(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || "");
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.rect && typeof parsed.rect === "object") {
        composerRectData = parsed.rect;
        composerRectReceivedAt = Date.now();
        return composerRectData;
      }
    } catch (e) {}
    return null;
  }

  function postCompanionJsonSync(pathname, payload, timeoutSec) {
    try {
      var url = $.NSURL.URLWithString(companionOrigin + pathname);
      var req = $.NSMutableURLRequest.requestWithURLCachePolicyTimeoutInterval(
        url,
        $.NSURLRequestReloadIgnoringLocalCacheData,
        timeoutSec || 0.6
      );
      req.setHTTPMethod("POST");
      req.setValueForHTTPHeaderField("application/json", "Content-Type");
      var jsonStr = $.NSString.stringWithString(JSON.stringify(payload || {}));
      req.setHTTPBody(jsonStr.dataUsingEncoding($.NSUTF8StringEncoding));
      var data = $.NSURLConnection.sendSynchronousRequestReturningResponseError(req, null, null);
      if (!data) return null;
      var raw = String(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || "");
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function fetchAgyWindowRectSync(forceFresh) {
    try {
      var nowFetch = Date.now();
      if (!forceFresh && nowFetch - lastAgyRectHttpFetchAt < 1000) return cachedAgyTopRect;
      lastAgyRectHttpFetchAt = nowFetch;
      var url = $.NSURL.URLWithString(companionOrigin + "/api/agy-window-rect");
      var req = $.NSURLRequest.requestWithURLCachePolicyTimeoutInterval(
        url,
        $.NSURLRequestReloadIgnoringLocalCacheData,
        0.35
      );
      var data = $.NSURLConnection.sendSynchronousRequestReturningResponseError(req, null, null);
      if (!data) return cachedAgyTopRect;
      var raw = String(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || "");
      if (!raw) return cachedAgyTopRect;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.rect && typeof parsed.rect === "object" && parsed.rect.w >= 360 && parsed.rect.h >= 260) {
        cachedAgyTopRect = {
          x: Number(parsed.rect.x) || 0,
          y: Number(parsed.rect.y) || 0,
          w: Number(parsed.rect.w) || 0,
          h: Number(parsed.rect.h) || 0,
          visible: parsed.rect.visible !== false,
          ts: nowFetch
        };
      } else if (forceFresh) {
        cachedAgyTopRect = null;
      }
    } catch (e) {}
    return cachedAgyTopRect;
  }

  function isComposerOccludedByOtherApp(agyPid, cgX, cgY) {
    try {
      // Fast zero-allocation path (99% of drags): when Antigravity or the pet itself is frontmost,
      // no normal layer-0 window from another app can sit above Antigravity's composer!
      var frontApp = $.NSWorkspace.sharedWorkspace.frontmostApplication;
      var frontPid = frontApp ? frontApp.processIdentifier : -1;
      if (frontPid === agyPid || frontPid === myPid) return false;

      // Rare non-frontmost drag path: delegate occlusion check to companion's short-lived subprocess
      // so zero CFArrayRef objects are ever allocated inside floating-pet.js!
      var qUrl =
        companionOrigin +
        "/api/agy-window-rect?checkOcclusion=1&pid=" +
        encodeURIComponent(String(agyPid)) +
        "&x=" +
        encodeURIComponent(String(Math.round(cgX))) +
        "&y=" +
        encodeURIComponent(String(Math.round(cgY)));
      var req = $.NSURLRequest.requestWithURLCachePolicyTimeoutInterval(
        $.NSURL.URLWithString(qUrl),
        $.NSURLRequestReloadIgnoringLocalCacheData,
        0.35
      );
      var data = $.NSURLConnection.sendSynchronousRequestReturningResponseError(req, null, null);
      if (!data) return false;
      var raw = String(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)) || "");
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      return Boolean(parsed && parsed.occluded);
    } catch (e) {}
    return false;
  }

  // Pure in-memory 0ms snap-zone math (never issue blocking synchronous HTTP inside beginNativeDrag!)
  // Windowed-mode safe: never expires composerRectData after 30s of stillness, never blindly rejects unfocused
  // visible windows (async WKWebView snapZoneProbe verifies occlusion & live CGWindow bounds off the main thread).
  function computeAppKitComposerSnapZone(allowUnfocused) {
    try {
      if (!cdpConnected || Date.now() < composerSnapCooldownUntil) return null;
      if (!composerRectData || composerRectData.visible === false) {
        return null;
      }
      var agy = findAntigravityApp();
      if (!agy || Boolean(agy.isHidden)) return null;
      var agyPid = agy.processIdentifier;
      var frontApp = $.NSWorkspace.sharedWorkspace.frontmostApplication;
      var frontPid = frontApp ? frontApp.processIdentifier : -1;
      var frontIsAgy = frontPid === agyPid || frontPid === myPid;
      if (!allowUnfocused && !frontIsAgy) return null;
      var primaryH = getPrimaryScreenHeight();
      var agyRect =
        cachedAgyTopRect &&
        cachedAgyTopRect.visible !== false &&
        cachedAgyTopRect.w >= 360 &&
        cachedAgyTopRect.h >= 260
          ? {
              x: cachedAgyTopRect.x,
              y: primaryH - (cachedAgyTopRect.y + cachedAgyTopRect.h),
              w: cachedAgyTopRect.w,
              h: cachedAgyTopRect.h
            }
          : null;
      if (agyRect && composerRectData.relRight > composerRectData.relLeft && composerRectData.relBottom > composerRectData.relTop) {
        var contentH =
          composerRectData.innerH > 120 &&
          agyRect.h >= composerRectData.innerH &&
          agyRect.h - composerRectData.innerH <= 64
            ? composerRectData.innerH
            : agyRect.h;
        var left = agyRect.x + agyRect.w * composerRectData.relLeft;
        var right = agyRect.x + agyRect.w * composerRectData.relRight;
        var top = agyRect.y + contentH * (1 - composerRectData.relTop);
        var bottom = agyRect.y + contentH * (1 - composerRectData.relBottom);
        var cgCx = (left + right) * 0.5;
        var cgCy = primaryH - ((top + bottom) * 0.5);
        return {
          left: left,
          right: right,
          top: top,
          bottom: bottom,
          width: Math.max(80, right - left),
          agyPid: agyPid,
          frontIsAgy: frontIsAgy,
          cgCx: cgCx,
          cgCy: cgCy
        };
      }
      var l2 = Number(composerRectData.left) || 0;
      var r2 = Number(composerRectData.right) || 0;
      var t2 = primaryH - (Number(composerRectData.top) || 0);
      var b2 = primaryH - (Number(composerRectData.bottom) || 0);
      if (r2 - l2 < 80) return null;
      return {
        left: l2,
        right: r2,
        top: t2,
        bottom: b2,
        width: Math.max(80, r2 - l2),
        agyPid: agyPid,
        frontIsAgy: frontIsAgy,
        cgCx: (l2 + r2) * 0.5,
        cgCy: ((Number(composerRectData.top) || 0) + (Number(composerRectData.bottom) || 0)) * 0.5
      };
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

  var lastPanelIgnoresMouse = false;
  function setWinIgnoresMouse(flag) {
    var next = Boolean(flag);
    if (next === lastIgnoresMouse) return;
    lastIgnoresMouse = next;
    try { win.setIgnoresMouseEvents(next); } catch (e) {}
  }
  function setPanelIgnoresMouse(flag) {
    var next = Boolean(flag);
    if (next === lastPanelIgnoresMouse) return;
    lastPanelIgnoresMouse = next;
    try { panelWin.setIgnoresMouseEvents(next); } catch (e) {}
  }
  function syncPanelHitTestAtPoint(mx, my) {
    if (!isPanelOpen) return;
    if (!lastPanelIgnoresMouse && ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0) return;
    var pf = panelWin.frame;
    var inPanelWin =
      mx >= pf.origin.x &&
      mx <= pf.origin.x + pf.size.width &&
      my >= pf.origin.y &&
      my <= pf.origin.y + pf.size.height;
    var inPanelCard =
      mx >= pf.origin.x + PANEL_PAD_X - 1 &&
      mx <= pf.origin.x + pf.size.width - PANEL_PAD_X + 1 &&
      my >= pf.origin.y + PANEL_PAD_B - 1 &&
      my <= pf.origin.y + pf.size.height - PANEL_PAD_T + 1;
    setPanelIgnoresMouse(inPanelWin && !inPanelCard);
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
      if (!isShowingOnScreen || nativeDragging || dragArmed || isOrbMode || wandActive) return;
      if (!wasInsideWin) return;
      if (!lastIgnoresMouse && ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0) return;
      var raw = (res === undefined || res === null) ? null : ((typeof res === "number" || typeof res === "string") ? res : ObjC.unwrap(res));
      if (raw === undefined || raw === null) return;
      var v = Number(raw);
      if (v === 1 || v === 0 || v === 2) {
        probeHitStaticMiss = (v === 2);
        setWinIgnoresMouse(v !== 1);
      }
    } catch (e) {}
  };

  function getIdePetBoundsAppKit(agyRect, curVf, winW, winH) {
    var insetX = Math.round(winW * 0.27);
    var topAllow = 6;
    var bottomAllow = 36;
    var minX = Math.max(curVf.origin.x - insetX, agyRect.x - insetX);
    var maxX = Math.min(curVf.origin.x + curVf.size.width - winW + insetX, agyRect.x + agyRect.w - winW + insetX);
    if (maxX < minX) maxX = minX;
    var minY = Math.max(curVf.origin.y - bottomAllow, agyRect.y - bottomAllow);
    var maxY = Math.min(curVf.origin.y + curVf.size.height - winH + topAllow, agyRect.y + agyRect.h - winH + topAllow);
    if (maxY < minY) maxY = minY;
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY };
  }

  function getDesktopPetBoundsAppKit(curVf, winW, winH) {
    var insetX = Math.round(winW * 0.27);
    var topAllow = 6;
    var bottomAllow = 36;
    var minX = curVf.origin.x - insetX;
    var maxX = curVf.origin.x + curVf.size.width - winW + insetX;
    if (maxX < minX) maxX = minX;
    var minY = curVf.origin.y - bottomAllow;
    var maxY = curVf.origin.y + curVf.size.height - winH + topAllow;
    if (maxY < minY) maxY = minY;
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY };
  }

  function findScreenForVisibleFrame(curVf) {
    try {
      var screens = $.NSScreen.screens;
      var count = screens ? screens.count : 0;
      for (var i = 0; i < count; i++) {
        var sc = screens.objectAtIndex(i);
        var vf = sc.visibleFrame;
        if (
          Math.abs(vf.origin.x - curVf.origin.x) < 2 &&
          Math.abs(vf.origin.y - curVf.origin.y) < 2 &&
          Math.abs(vf.size.width - curVf.size.width) < 2 &&
          Math.abs(vf.size.height - curVf.size.height) < 2
        ) {
          return sc;
        }
      }
    } catch (e) {}
    return (win && win.screen) || $.NSScreen.mainScreen;
  }

  function hasAdjacentScreenOnSide(curVf, side, refY) {
    try {
      var screens = $.NSScreen.screens;
      var count = screens ? screens.count : 0;
      if (count <= 1) return false;
      var curSc = findScreenForVisibleFrame(curVf);
      var curPhys = curSc ? curSc.frame : curVf;
      var curRight = curPhys.origin.x + curPhys.size.width;
      for (var i = 0; i < count; i++) {
        var otherPhys = screens.objectAtIndex(i).frame;
        if (Math.abs(otherPhys.origin.x - curPhys.origin.x) < 2 && Math.abs(otherPhys.origin.y - curPhys.origin.y) < 2) continue;
        if (refY < otherPhys.origin.y - 80 || refY > otherPhys.origin.y + otherPhys.size.height + 80) continue;
        var otherRight = otherPhys.origin.x + otherPhys.size.width;
        if (side === "left" && Math.abs(otherRight - curPhys.origin.x) <= 8) return true;
        if (side === "right" && Math.abs(otherPhys.origin.x - curRight) <= 8) return true;
      }
    } catch (e) {}
    return false;
  }

  function getOutermostScreenVisibleFrame(curVf, side, refY) {
    try {
      var screens = $.NSScreen.screens;
      var count = screens ? screens.count : 0;
      if (count <= 1) return curVf;
      var best = findScreenForVisibleFrame(curVf);
      if (!best) return curVf;
      for (var step = 0; step < count; step++) {
        var curPhys = best.frame;
        var curRight = curPhys.origin.x + curPhys.size.width;
        var next = null;
        for (var i = 0; i < count; i++) {
          var cand = screens.objectAtIndex(i);
          var otherPhys = cand.frame;
          if (Math.abs(otherPhys.origin.x - curPhys.origin.x) < 2 && Math.abs(otherPhys.origin.y - curPhys.origin.y) < 2) continue;
          if (refY < otherPhys.origin.y - 80 || refY > otherPhys.origin.y + otherPhys.size.height + 80) continue;
          var otherRight = otherPhys.origin.x + otherPhys.size.width;
          if (side === "left" && Math.abs(otherRight - curPhys.origin.x) <= 8) { next = cand; break; }
          if (side === "right" && Math.abs(otherPhys.origin.x - curRight) <= 8) { next = cand; break; }
        }
        if (!next) break;
        best = next;
      }
      return best.visibleFrame;
    } catch (e) {
      return curVf;
    }
  }

  function getSideDockTargetX(edge, peeking, minX, maxX, winW) {
    // Koala pole-hug v5-hug64 side_peek.webp: vertical bezel contact line (hands + clamped boots) sits at exact 28.0% of the 600px sprite.
    // Compensate for #canvas-box horizontal padding catX0 = (winW - catW) / 2 so Hakimi hugs flush at EVERY pet size (180..340px).
    var catW = Math.round(savedSizeH * ASPECT);
    var catX0 = Math.max(0, (winW - catW) * 0.5);
    var baseInset = Math.round(winW * 0.27);
    var edgeLeft = minX + baseInset;
    var edgeRight = maxX + winW - baseInset;
    var bezelFrac = peeking ? 0.281 : 0.286;
    var dockInset = Math.round(catX0 + catW * bezelFrac);
    if (edge === "left") return edgeLeft - dockInset;
    if (edge === "right") return edgeRight - winW + dockInset;
    return minX;
  }

  function notifySideDockState(force, detached) {
    var edge = sideDockEdge || "";
    var peek = Boolean(edge && sideDockPeeking);
    var surface = sideDockSurface || "desktop";
    var detFlag = Boolean(!edge && detached);
    if (!force && !detFlag && edge === lastNotifiedSideEdge && peek === lastNotifiedSidePeek && surface === lastNotifiedSideSurface) return;
    lastNotifiedSideEdge = edge;
    lastNotifiedSidePeek = peek;
    lastNotifiedSideSurface = surface;
    evalPetJs(
      "window.__petOnSideDock && window.__petOnSideDock('" + edge + "'," +
        (peek ? "true" : "false") + ",'" + surface + "'," + (detFlag ? "true" : "false") + ");"
    );
  }

  function clearSideDock(forceNotify, detached) {
    var hadDock = Boolean(sideDockEdge);
    sideDockEdge = "";
    sideDockPeeking = false;
    sideDockWaitCursorLeave = false;
    sideDockAnimActive = false;
    dragMagnetEdge = "";
    if (hadDock || forceNotify) notifySideDockState(Boolean(forceNotify), Boolean(detached && hadDock));
  }

  function dockToSideEdge(rawEdge) {
    if (isOrbMode) return;
    var cur = win.frame;
    var curVf = getPetScreenVisibleFrame();
    var useIde = Boolean(boundToAgy && lastAgyRect);
    var targetEdge = String(rawEdge || "");
    var isToggleReq = targetEdge === "toggle-right" || targetEdge === "toggle-left";
    if (targetEdge === "clear") targetEdge = "";
    else if (targetEdge === "toggle-right") targetEdge = sideDockEdge ? "" : "right";
    else if (targetEdge === "toggle-left") targetEdge = sideDockEdge ? "" : "left";

    var movedScreen = false;
    if (!useIde && (targetEdge === "left" || targetEdge === "right")) {
      var refY = cur.origin.y + cur.size.height * 0.5;
      if (hasAdjacentScreenOnSide(curVf, targetEdge, refY)) {
        var altEdge = targetEdge === "right" ? "left" : "right";
        // For toggle clicks on a 2-monitor setup, prefer the CURRENT monitor's outer edge instead of teleporting away to another screen!
        if (isToggleReq && !hasAdjacentScreenOnSide(curVf, altEdge, refY)) {
          targetEdge = altEdge;
        } else {
          var outerVf = getOutermostScreenVisibleFrame(curVf, targetEdge, refY);
          if (Math.abs(outerVf.origin.x - curVf.origin.x) >= 2 || Math.abs(outerVf.origin.y - curVf.origin.y) >= 2) {
            curVf = outerVf;
            movedScreen = true;
          }
        }
      }
    }

    var b = useIde
      ? getIdePetBoundsAppKit(lastAgyRect, curVf, cur.size.width, cur.size.height)
      : getDesktopPetBoundsAppKit(curVf, cur.size.width, cur.size.height);

    if (targetEdge !== "left" && targetEdge !== "right") {
      var prevEdge = sideDockEdge;
      clearSideDock(true, Boolean(prevEdge));
      // Only step inward if pet was actually docked or parked past the screen edge (never yank an already-free pet!)
      if (prevEdge === "left" || prevEdge === "right" || cur.origin.x < b.minX || cur.origin.x > b.maxX) {
        var stepIn = Math.max(72, Math.round(cur.size.width * 0.22));
        var releaseX = (prevEdge === "left" || cur.origin.x < b.minX) ? (b.minX + stepIn) : (b.maxX - stepIn);
        releaseX = Math.max(b.minX, Math.min(b.maxX, Math.round(releaseX)));
        var releaseY = Math.max(b.minY, Math.min(b.maxY, Math.round(cur.origin.y)));
        win.setFrameOrigin($.NSMakePoint(releaseX, releaseY));
        savedFullOrigin = { x: releaseX, y: releaseY };
        strollSubX = releaseX;
        strollSubY = releaseY;
        if (isPanelOpen) positionPanelNearPet();
      }
      updateMotionTimer();
      return;
    }

    nativeStrolling = false;
    nativeStrollVx = 0;
    nativeStrollVy = 0;
    landCoastActive = false;
    sideDockEdge = targetEdge;
    sideDockSurface = useIde ? "ide" : "desktop";
    sideDockPeeking = false;
    sideDockWaitCursorLeave = true;
    sideDockLastHoverMs = 0;
    var clampedY = Math.max(b.minY, Math.min(b.maxY, Math.round(cur.origin.y)));
    var startX = targetEdge === "left" ? b.minX : b.maxX;
    if (movedScreen || Math.abs(cur.origin.x - startX) > cur.size.width * 2 || clampedY !== Math.round(cur.origin.y)) {
      win.setFrameOrigin($.NSMakePoint(Math.round(startX), clampedY));
      sideDockAnimX = startX;
    } else {
      sideDockAnimX = cur.origin.x;
    }
    sideDockAnimActive = true;
    sideDockLastTickMs = Date.now();
    savedFullOrigin = {
      x: getSideDockTargetX(targetEdge, false, b.minX, b.maxX, cur.size.width),
      y: clampedY
    };
    strollSubX = sideDockAnimX;
    strollSubY = clampedY;
    updateMotionTimer();
    notifySideDockState(true, false);
  }

  function beginNativeDrag(dm, hasGrab, rawGrabX, rawGrabY, fromArm) {
    dragArmed = false;
    dragArmSawNativeBtnDown = false;
    nativeStrolling = false;
    nativeStrollVx = 0;
    nativeStrollVy = 0;
    var df = win.frame;
    nativeDragging = true;
    dragSawNativeBtnDown = ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0;
    sideDockAnimActive = false;
    sideDockWaitCursorLeave = false;
    dragMagnetEdge = sideDockEdge;
    dragStartSideEdge = sideDockEdge;
    dragStartSideX = df.origin.x;
    dragBrokeOutEdge = "";
    dragDetachedFromEdge = "";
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
    var candWinX = hasGrab ? dm.x - rawGrabX : df.origin.x;
    var candWinY = hasGrab ? dm.y - rawGrabY : df.origin.y;
    // Guard against mid-slide IPC grab drift (e.g. grabbing while side-dock peek animation was moving)
    dragWinStartX = Math.abs(candWinX - df.origin.x) <= 12 ? candWinX : df.origin.x;
    dragWinStartY = Math.abs(candWinY - df.origin.y) <= 12 ? candWinY : df.origin.y;
    dragLastMX = dm.x;
    dragLastMY = dm.y;
    dragLastTickMs = Date.now();
    dragShakeDir = 0;
    dragShakeFlips = 0;
    dragShakeAt = dragLastTickMs;
    dragDizzySent = false;
    dragSnapSeq += 1;
    var candSnapZone = isOrbMode ? null : computeAppKitComposerSnapZone(true);
    dragSnapZone = candSnapZone && candSnapZone.frontIsAgy ? candSnapZone : null;
    dragNearComposer = false;
    dragSnapLastSentPct = -1;
    if (!isOrbMode && cdpConnected && Date.now() >= composerSnapCooldownUntil) {
      var snapAgyApp = candSnapZone ? null : findAntigravityApp();
      var snapAgyPid = candSnapZone
        ? candSnapZone.agyPid
        : (snapAgyApp && !Boolean(snapAgyApp.isHidden) ? snapAgyApp.processIdentifier : 0);
      if (snapAgyPid > 0) {
        var needOcc = !(candSnapZone && candSnapZone.frontIsAgy);
        var needComp = !candSnapZone;
        var probeCx = candSnapZone ? Math.round(candSnapZone.cgCx) : 0;
        var probeCy = candSnapZone ? Math.round(candSnapZone.cgCy) : 0;
        evalPetJs(
          "window.__petRefreshSnapZone && window.__petRefreshSnapZone(" +
            dragSnapSeq + "," + snapAgyPid + "," + probeCx + "," + probeCy + "," +
            (needOcc ? "true" : "false") + "," + (needComp ? "true" : "false") + ");"
        );
      }
    }
    updateMotionTimer();
    if (fromArm) {
      evalPetJs("window.__petNativeDragPromote && window.__petNativeDragPromote();");
    }
  }

  function finishNativeDrag() {
    dragArmed = false;
    dragArmSawNativeBtnDown = false;
    if (!nativeDragging) return;
    nativeDragging = false;
    dragSawNativeBtnDown = false;
    dragSnapSeq += 1;
    strollSubX = null;
    strollSubY = null;
    var didSnapComposer = Boolean(cdpConnected && dragNearComposer && dragSnapZone && !isOrbMode);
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
      dragDetachedFromEdge = "";
      clearSideDock(true, false);
      evalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
      if (lastNotifiedDragMagnetEdge) {
        lastNotifiedDragMagnetEdge = "";
        evalPetJs("window.__petSetSideMagnet && window.__petSetSideMagnet('');");
      }
      evalPetJs("window.__petDragEnd && window.__petDragEnd(0,0);");
      postCompanion("/api/composer-snap-hover", { active: false });
      var dockResp = postCompanionJsonSync("/api/pet-dock", { dockMode: "composer", snapped: true, perchPct: snapPct }, 0.65);
      if (dockResp && dockResp.ok && dockResp.dockMode === "composer" && dockResp.floatingVisible === false) {
        applyVisibility(false, false, false);
      } else {
        ensurePetOnScreen();
      }
      updateMotionTimer();
      return;
    }
    evalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
    if (lastNotifiedDragMagnetEdge) {
      lastNotifiedDragMagnetEdge = "";
      evalPetJs("window.__petSetSideMagnet && window.__petSetSideMagnet('');");
    }
    postCompanion("/api/composer-snap-hover", { active: false });
    var rvx = Math.max(-18, Math.min(18, dragVelX));
    var rvy = Math.max(-18, Math.min(18, dragVelY));
    dragVelX = 0;
    dragVelY = 0;
    dragTiltZeroSent = true;
    var lockVf = dragActiveVf || getPetScreenVisibleFrame();
    dragActiveVf = null;

    // Side magnet + smooth edge tuck in BOTH Desktop free mode and IDE-bound mode
    var snappedSide = false;
    var latchedEdge = dragMagnetEdge;
    var startedDockedEdge = dragStartSideEdge;
    var brokeOutEdge = dragBrokeOutEdge;
    var alreadyDetached = Boolean(dragDetachedFromEdge);
    dragMagnetEdge = "";
    dragStartSideEdge = "";
    dragBrokeOutEdge = "";
    dragDetachedFromEdge = "";
    var canSideDock = !isOrbMode && (!boundToAgy || Boolean(lastAgyRect));
    if (canSideDock) {
      var petFEnd = win.frame;
      var useIdeEnd = Boolean(boundToAgy && lastAgyRect);
      // Release threshold stays strictly <= snapInPx (< breakOutPx) so breaking out never sucks back in
      var magnetReleasePx = useIdeEnd ? 30 : 26;
      var eb = useIdeEnd
        ? getIdePetBoundsAppKit(lastAgyRect, lockVf, petFEnd.size.width, petFEnd.size.height)
        : getDesktopPetBoundsAppKit(lockVf, petFEnd.size.width, petFEnd.size.height);
      var centerYEnd = petFEnd.origin.y + petFEnd.size.height * 0.5;
      var allowLeftEnd = useIdeEnd || !hasAdjacentScreenOnSide(lockVf, "left", centerYEnd);
      var allowRightEnd = useIdeEnd || !hasAdjacentScreenOnSide(lockVf, "right", centerYEnd);
      var distLeft = Math.abs(petFEnd.origin.x - eb.minX);
      var distRight = Math.abs(petFEnd.origin.x - eb.maxX);
      var clampedEndY = Math.max(eb.minY, Math.min(eb.maxY, Math.round(petFEnd.origin.y)));
      var chosenEdge = "";
      if (latchedEdge && latchedEdge !== brokeOutEdge && ((latchedEdge === "left" && allowLeftEnd) || (latchedEdge === "right" && allowRightEnd))) {
        chosenEdge = latchedEdge;
      } else {
        var hitLeft = allowLeftEnd && brokeOutEdge !== "left" && distLeft <= magnetReleasePx;
        var hitRight = allowRightEnd && brokeOutEdge !== "right" && distRight <= magnetReleasePx;
        if (hitLeft && hitRight) chosenEdge = distLeft <= distRight ? "left" : "right";
        else if (hitLeft) chosenEdge = "left";
        else if (hitRight) chosenEdge = "right";
      }
      if (chosenEdge) {
        sideDockEdge = chosenEdge;
        sideDockSurface = useIdeEnd ? "ide" : "desktop";
        sideDockPeeking = false;
        sideDockWaitCursorLeave = true;
        sideDockLastHoverMs = 0;
        sideDockAnimX = petFEnd.origin.x;
        sideDockAnimActive = true;
        sideDockLastTickMs = Date.now();
        nativeStrolling = false;
        nativeStrollVx = 0;
        nativeStrollVy = 0;
        if (clampedEndY !== Math.round(petFEnd.origin.y)) {
          win.setFrameOrigin($.NSMakePoint(Math.round(petFEnd.origin.x), clampedEndY));
        }
        savedFullOrigin = {
          x: getSideDockTargetX(chosenEdge, false, eb.minX, eb.maxX, petFEnd.size.width),
          y: clampedEndY
        };
        strollSubX = petFEnd.origin.x;
        strollSubY = clampedEndY;
        if (isPanelOpen) positionPanelNearPet();
        snappedSide = true;
      } else {
        clearSideDock(true, Boolean(startedDockedEdge && !alreadyDetached));
        // If user broke out from a tucked edge and released while still slightly past the visible edge, settle cleanly onscreen
        var safeX = Math.max(eb.minX, Math.min(eb.maxX, Math.round(petFEnd.origin.x)));
        if (safeX !== Math.round(petFEnd.origin.x) || clampedEndY !== Math.round(petFEnd.origin.y)) {
          win.setFrameOrigin($.NSMakePoint(safeX, clampedEndY));
          savedFullOrigin = { x: safeX, y: clampedEndY };
          strollSubX = safeX;
          strollSubY = clampedEndY;
          if (isPanelOpen) positionPanelNearPet();
        }
      }
    } else {
      clearSideDock(true, false);
    }

    // Gentle, strictly-bounded horizontal micro-settle (~18px max; zero vertical window drift so she lands right where placed!)
    if (!snappedSide && Math.abs(rvx) >= 1.6 && !isOrbMode) {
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
    if (isOrbMode && savedOrbOrigin) {
      postCompanion("/api/pet-prefs", { orbPosMac: { x: Math.round(savedOrbOrigin.x), y: Math.round(savedOrbOrigin.y) } });
    }
    ensurePetOnScreen();
    // Always sync sideDockState BEFORE __petDragEnd so WebView never flashes 1 frame of rest or stays stuck in side_peek!
    if (snappedSide) notifySideDockState(true, false);
    evalPetJs("window.__petDragEnd && window.__petDragEnd(" + rvx.toFixed(1) + "," + rvy.toFixed(1) + "," + (snappedSide ? "true" : "false") + ");");
    updateMotionTimer();
  }

  function fastMotionTick() {
    try {
      if (!isShowingOnScreen) return;
      var m = $.NSEvent.mouseLocation;
      if (m.x !== lastMotionMx || m.y !== lastMotionMy) {
        lastMotionMx = m.x;
        lastMotionMy = m.y;
        lastMotionMoveMs = Date.now();
      }
      if (isPanelOpen) syncPanelHitTestAtPoint(m.x, m.y);
      if (dragArmed && !nativeDragging) {
        setWinIgnoresMouse(false);
        var armDownNow = ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0;
        if (armDownNow) {
          dragArmSawNativeBtnDown = true;
          var am = m;
          var armDist = Math.hypot(am.x - dragArmMouseX, am.y - dragArmMouseY);
          if (armDist >= 4.5) {
            beginNativeDrag(am, dragArmHasGrab, dragArmGrabX, dragArmGrabY, true);
          } else {
            return;
          }
        } else if (dragArmSawNativeBtnDown) {
          dragArmed = false;
          dragArmSawNativeBtnDown = false;
        } else if (Date.now() - dragArmAtMs > 6000) {
          dragArmed = false;
        } else {
          return;
        }
      }
      if (!nativeDragging && !nativeStrolling && !landCoastActive && !sideDockAnimActive) {
        if (isOrbMode) {
          var om = m;
          var ofr = win.frame;
          var oxRel = (om.x - ofr.origin.x) - (ORB_SIZE * 0.5);
          var oyRel = (om.y - ofr.origin.y) - (ORB_SIZE * 0.5);
          var onOrb = (oxRel * oxRel + oyRel * oyRel) <= (22 * 22);
          if (!onOrb && !lastIgnoresMouse && ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0) return;
          setWinIgnoresMouse(!onOrb);
          return;
        }
        if (wandActive) {
          var nowWandMs = Date.now();
          if (nowWandMs - lastWandTickMs < 16) return;
          lastWandTickMs = nowWandMs;
          var wm = m;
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
        if (!lastIgnoresMouse && (!sideDockEdge || sideDockPeeking) && ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0) {
          return;
        }
      }
      var f = win.frame;

      if (nativeDragging) {
        setWinIgnoresMouse(false);
        var nativeBtnDown = ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0;
        if (nativeBtnDown) {
          dragSawNativeBtnDown = true;
        } else if (dragSawNativeBtnDown) {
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
          curVf,
          isOrbMode
        );
        var rawNx = Math.round(clamped.x);
        var rawNy = Math.round(clamped.y);
        if (!isOrbMode && (!boundToAgy || Boolean(lastAgyRect))) {
          var useIdeDrag = Boolean(boundToAgy && lastAgyRect);
          var db = useIdeDrag
            ? getIdePetBoundsAppKit(lastAgyRect, curVf, f.size.width, f.size.height)
            : getDesktopPetBoundsAppKit(curVf, f.size.width, f.size.height);
          var allowLeftSnap = useIdeDrag || !hasAdjacentScreenOnSide(curVf, "left", m.y);
          var allowRightSnap = useIdeDrag || !hasAdjacentScreenOnSide(curVf, "right", m.y);
          if (useIdeDrag || allowLeftSnap) clamped.minX = db.minX;
          if (useIdeDrag || allowRightSnap) clamped.maxX = db.maxX;
          clamped.minY = db.minY;
          clamped.maxY = db.maxY;
          var desiredX = Math.round(dragWinStartX + (m.x - dragMouseStartX));
          var minAllowX = dragStartSideEdge === "left" ? Math.min(clamped.minX, Math.round(dragStartSideX)) : clamped.minX;
          var maxAllowX = dragStartSideEdge === "right" ? Math.max(clamped.maxX, Math.round(dragStartSideX)) : clamped.maxX;
          rawNx = Math.max(minAllowX, Math.min(maxAllowX, desiredX));
          rawNy = Math.max(clamped.minY, Math.min(clamped.maxY, Math.round(dragWinStartY + (m.y - dragMouseStartY))));
          if (dragStartSideEdge === "left" && rawNx > dragStartSideX) dragStartSideX = Math.min(db.minX, rawNx);
          if (dragStartSideEdge === "right" && rawNx < dragStartSideX) dragStartSideX = Math.max(db.maxX, rawNx);
          if (dragStartSideEdge === "left" && rawNx >= db.minX) dragStartSideX = db.minX;
          if (dragStartSideEdge === "right" && rawNx <= db.maxX) dragStartSideX = db.maxX;
          var snapInPx = useIdeDrag ? 30 : 26;
          var breakOutPx = useIdeDrag ? 40 : 34;
          var undockPullPx = useIdeDrag ? 16 : 14;
          var rearmClearPx = breakOutPx + 36;
          var dLeftM = Math.abs(rawNx - db.minX);
          var dRightM = Math.abs(rawNx - db.maxX);
          if (dragBrokeOutEdge === "left" && rawNx > db.minX + rearmClearPx) dragBrokeOutEdge = "";
          if (dragBrokeOutEdge === "right" && rawNx < db.maxX - rearmClearPx) dragBrokeOutEdge = "";
          if (dragMagnetEdge === "left") {
            var pullFromLeft = m.x - dragMouseStartX;
            var brokeLeft = !allowLeftSnap || (dragStartSideEdge === "left" ? (pullFromLeft >= undockPullPx || rawNx > db.minX + breakOutPx) : dLeftM > breakOutPx);
            if (brokeLeft) {
              dragMagnetEdge = "";
              dragBrokeOutEdge = "left";
              if (sideDockEdge === "left") {
                dragDetachedFromEdge = "left";
                clearSideDock(true, true);
              }
              if (rawNx >= db.minX) dragStartSideEdge = "";
            } else if (dragStartSideEdge !== "left") {
              rawNx = db.minX;
            }
          } else if (dragMagnetEdge === "right") {
            var pullFromRight = dragMouseStartX - m.x;
            var brokeRight = !allowRightSnap || (dragStartSideEdge === "right" ? (pullFromRight >= undockPullPx || rawNx < db.maxX - breakOutPx) : dRightM > breakOutPx);
            if (brokeRight) {
              dragMagnetEdge = "";
              dragBrokeOutEdge = "right";
              if (sideDockEdge === "right") {
                dragDetachedFromEdge = "right";
                clearSideDock(true, true);
              }
              if (rawNx <= db.maxX) dragStartSideEdge = "";
            } else if (dragStartSideEdge !== "right") {
              rawNx = db.maxX;
            }
          } else {
            if (dragStartSideEdge === "left" && rawNx >= db.minX) dragStartSideEdge = "";
            if (dragStartSideEdge === "right" && rawNx <= db.maxX) dragStartSideEdge = "";
            if (allowLeftSnap && dragBrokeOutEdge !== "left" && dLeftM <= snapInPx && (!allowRightSnap || dLeftM <= dRightM)) {
              dragMagnetEdge = "left";
              rawNx = db.minX;
            } else if (allowRightSnap && dragBrokeOutEdge !== "right" && dRightM <= snapInPx) {
              dragMagnetEdge = "right";
              rawNx = db.maxX;
            }
          }
          if (dragMagnetEdge !== lastNotifiedDragMagnetEdge) {
            lastNotifiedDragMagnetEdge = dragMagnetEdge;
            evalPetJs("window.__petSetSideMagnet && window.__petSetSideMagnet('" + dragMagnetEdge + "');");
          }
        }
        var nx = rawNx;
        var ny = rawNy;
        if (nx !== Math.round(f.origin.x) || ny !== Math.round(f.origin.y)) {
          win.setFrameOrigin($.NSMakePoint(nx, ny));
          if (isOrbMode) savedOrbOrigin = { x: nx, y: ny };
          else savedFullOrigin = { x: nx, y: ny };
          strollSubX = nx;
          strollSubY = ny;
          if (isPanelOpen) positionPanelNearPet();
        }
        if (isOrbMode) return;
        var movingTilt = !dragMagnetEdge && (Math.abs(dragVelX) >= 0.14 || Math.abs(dragVelY) >= 0.14);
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
        if (!dragMagnetEdge && nowMs - lastEdgeNotifyAt > 2200) {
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
          if (boundToAgy && lastAgyRect) {
            var cb = getIdePetBoundsAppKit(lastAgyRect, coastVf, f.size.width, f.size.height);
            minCX = cb.minX;
            maxCX = cb.maxX;
          }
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

      // Smooth 120Hz Desktop & IDE side-edge tuck & hover peek animation when side-docked
      if (!nativeDragging && !isOrbMode && sideDockEdge && (!boundToAgy || Boolean(lastAgyRect))) {
        var curVfD = getPetScreenVisibleFrame();
        var useIdeDock = Boolean(boundToAgy && lastAgyRect);
        var sdb = useIdeDock
          ? getIdePetBoundsAppKit(lastAgyRect, curVfD, f.size.width, f.size.height)
          : getDesktopPetBoundsAppKit(curVfD, f.size.width, f.size.height);
        var edgeOuterLeft = useIdeDock ? lastAgyRect.x : curVfD.origin.x;
        var edgeOuterRight = useIdeDock ? (lastAgyRect.x + lastAgyRect.w) : (curVfD.origin.x + curVfD.size.width);
        sideDockSurface = useIdeDock ? "ide" : "desktop";
        var bodyBot = f.origin.y + 18;
        var bodyTop = f.origin.y + f.size.height - 36;
        var edgePad = 12;
        var visibleInset = Math.round(f.size.width * (sideDockPeeking ? 0.36 : 0.38));
        var hoverOnPeek =
          m.y >= bodyBot &&
          m.y <= bodyTop &&
          ((sideDockEdge === "left" && m.x >= edgeOuterLeft - edgePad && m.x <= f.origin.x + f.size.width - visibleInset) ||
            (sideDockEdge === "right" && m.x <= edgeOuterRight + edgePad && m.x >= f.origin.x + visibleInset));
        if (sideDockWaitCursorLeave && !hoverOnPeek && (!wasInsideWin || lastIgnoresMouse)) {
          sideDockWaitCursorLeave = false;
        }
        var intentionalWake =
          isPanelOpen ||
          wandActive ||
          (!lastIgnoresMouse && ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0);
        if (intentionalWake) sideDockWaitCursorLeave = false;
        var wantPeek =
          intentionalWake ||
          (!sideDockWaitCursorLeave && (hoverOnPeek || (sideDockPeeking && wasInsideWin && !lastIgnoresMouse)));
        var nowDock = Date.now();
        if (wantPeek) {
          sideDockLastHoverMs = nowDock;
          if (!sideDockPeeking) {
            sideDockPeeking = true;
            sideDockAnimX = f.origin.x;
            sideDockAnimActive = true;
            sideDockLastTickMs = nowDock;
            notifySideDockState(false);
          }
        } else if (sideDockPeeking && nowDock - sideDockLastHoverMs >= 420) {
          sideDockPeeking = false;
          sideDockAnimX = f.origin.x;
          sideDockAnimActive = true;
          sideDockLastTickMs = nowDock;
          notifySideDockState(false);
        }
        var targetDockX = getSideDockTargetX(sideDockEdge, sideDockPeeking, sdb.minX, sdb.maxX, f.size.width);
        var clampedDockY = Math.max(sdb.minY, Math.min(sdb.maxY, Math.round(f.origin.y)));
        if (sideDockAnimActive || Math.abs(f.origin.x - targetDockX) >= 1 || clampedDockY !== Math.round(f.origin.y)) {
          var dtDock =
            sideDockLastTickMs > 0
              ? Math.min(0.05, Math.max(0.004, (nowDock - sideDockLastTickMs) / 1000.0))
              : 0.008;
          sideDockLastTickMs = nowDock;
          if (!sideDockAnimActive) sideDockAnimX = f.origin.x;
          var alphaDock = 1.0 - Math.exp(-dtDock * 18.0);
          sideDockAnimX += (targetDockX - sideDockAnimX) * alphaDock;
          var nextDockX = Math.round(sideDockAnimX);
          if (Math.abs(targetDockX - sideDockAnimX) <= 0.8) {
            nextDockX = targetDockX;
            sideDockAnimX = targetDockX;
            sideDockAnimActive = false;
          }
          if (nextDockX !== Math.round(f.origin.x) || clampedDockY !== Math.round(f.origin.y)) {
            win.setFrameOrigin($.NSMakePoint(nextDockX, clampedDockY));
            savedFullOrigin = { x: nextDockX, y: clampedDockY };
            strollSubX = nextDockX;
            strollSubY = clampedDockY;
            if (isPanelOpen) positionPanelNearPet();
            f = win.frame;
          }
        }
      }

      // 120Hz frame-rate-independent 2D native stroll with 4-border bounce (paused while settings panel is open)
      if (nativeStrolling && !isPanelOpen && !isOrbMode && !sideDockEdge) {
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
          var minXS, maxXS, minYS, maxYS;
          if (insideAgySpan) {
            var sb = getIdePetBoundsAppKit(agyRectS, curVfS, f.size.width, f.size.height);
            minXS = sb.minX;
            maxXS = sb.maxX;
            minYS = sb.minY;
            maxYS = sb.maxY;
          } else {
            minXS = curVfS.origin.x + 12;
            maxXS = curVfS.origin.x + curVfS.size.width - f.size.width - 12;
            minYS = curVfS.origin.y + 12;
            maxYS = curVfS.origin.y + curVfS.size.height - f.size.height - 12;
          }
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
      if (dragArmed || (!lastIgnoresMouse && ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0)) {
        return;
      }
      if (nativeStrolling && wandActive) {
        setWinIgnoresMouse(false);
        return;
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
          probeHitStaticMiss = false;
          lastProbeMx = -99999;
          lastProbeMy = -99999;
          evalPetJs("window.__petNativeLeave && window.__petNativeLeave();");
        }
        return;
      }
      var relTopX = m.x - f.origin.x;
      var relTopY = (f.origin.y + f.size.height) - m.y;
      var syncFirstEntry = !wasInsideWin;
      wasInsideWin = true;
      var nowProbeMs = Date.now();
      if (!syncFirstEntry && !nativeStrolling && relTopX === lastProbeMx && relTopY === lastProbeMy &&
          nowProbeMs - probeHitLastSent < 80) return;
      var stationaryProbeGap = probeHitStaticMiss ? 1200 : (lastIgnoresMouse ? 260 : 520);
      if (!syncFirstEntry && !nativeStrolling && relTopX === lastProbeMx && relTopY === lastProbeMy &&
          nowProbeMs - probeHitLastSent < stationaryProbeGap) return;
      var syncHit = checkSyncAlphaMask(relTopX, relTopY, f.size.width, f.size.height);
      if (syncFirstEntry) {
        setWinIgnoresMouse(!syncHit);
      } else if (lastIgnoresMouse && syncHit) {
        setWinIgnoresMouse(false);
      }
      if (probeHitPending && nowProbeMs - probeHitLastSent > 320) {
        probeHitPending = false;
      }
      if (!probeHitPending && nowProbeMs - probeHitLastAt >= 18) {
        probeHitLastAt = nowProbeMs;
        probeHitLastSent = nowProbeMs;
        lastProbeMx = relTopX;
        lastProbeMy = relTopY;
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
    } catch (e) {
      logPetErr("fastMotionTick", e);
    }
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

  var lastProbeMx = -99999;
  var lastProbeMy = -99999;
  var cachedAgyApp = null;
  var cachedAgyAppAt = 0;

  function findAntigravityApp() {
    try {
      var nowA = Date.now();
      if (cachedAgyApp && nowA - cachedAgyAppAt < 3000) {
        if (!cachedAgyApp.isTerminated) return cachedAgyApp;
      }
      cachedAgyAppAt = nowA;
      var apps = $.NSWorkspace.sharedWorkspace.runningApplications;
      var count = apps.count;
      var fallback = null;
      for (var i = 0; i < count; i++) {
        var a = apps.objectAtIndex(i);
        var name = a.localizedName ? String(ObjC.unwrap(a.localizedName)) : "";
        var urlObj = a.bundleURL;
        var pathStr = urlObj && urlObj.path ? String(ObjC.unwrap(urlObj.path)) : "";
        if (pathStr.indexOf("/Contents/Frameworks/") !== -1 || name.indexOf("Helper") !== -1) continue;
        if (name === "Antigravity") { cachedAgyApp = a; return a; }
        if (!fallback && (pathStr.slice(-16) === "/Antigravity.app" || pathStr.slice(-17) === "/Antigravity.app/")) {
          fallback = a;
        }
      }
      cachedAgyApp = fallback || null;
      if (fallback) return fallback;
    } catch (e) {}
    return null;
  }

  function getAntigravityMainWindowAppKitRect(_agyPid, forceFresh) {
    try {
      if (forceFresh || !cachedAgyTopRect) {
        fetchAgyWindowRectSync(Boolean(forceFresh));
      }
      if (!cachedAgyTopRect || cachedAgyTopRect.visible === false || cachedAgyTopRect.w < 360 || cachedAgyTopRect.h < 260) {
        return null;
      }
      var screenH = getPrimaryScreenHeight();
      return {
        x: cachedAgyTopRect.x,
        y: screenH - (cachedAgyTopRect.y + cachedAgyTopRect.h),
        w: cachedAgyTopRect.w,
        h: cachedAgyTopRect.h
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
    var py = Math.round(cur.origin.y + cur.size.height - PANEL_PAD_B);

    // Clamp horizontally so the visual card stays >= 8px inside visibleFrame
    var maxCardRightX = curVf.origin.x + curVf.size.width - 8;
    var minCardLeftX = curVf.origin.x + 8;
    if (px + PANEL_W - PANEL_PAD_X > maxCardRightX) {
      px = Math.round(maxCardRightX - (PANEL_W - PANEL_PAD_X));
    }
    if (px + PANEL_PAD_X < minCardLeftX) {
      px = Math.round(minCardLeftX - PANEL_PAD_X);
    }

    // Flip below pet if not enough room above (pet itself NEVER moves!)
    if (py + PANEL_H - PANEL_PAD_T > curVf.origin.y + curVf.size.height - 8) {
      var belowY = Math.round(cur.origin.y - PANEL_H + PANEL_PAD_T);
      if (belowY + PANEL_PAD_B >= curVf.origin.y + 8) {
        py = belowY;
      } else {
        py = Math.round(curVf.origin.y + curVf.size.height - 8 - (PANEL_H - PANEL_PAD_T));
      }
    }

    panelWin.setFrameDisplay($.NSMakeRect(px, py, PANEL_W, PANEL_H), true);
    panelWv.setFrame($.NSMakeRect(0, 0, PANEL_W, PANEL_H));
  }

  function setPanelOpenState(open) {
    var next = Boolean(open);
    if (isOrbMode) next = false;
    isPanelOpen = next;
    lastStrollTickMs = isPanelOpen ? 0 : Date.now();
    evalPetJs("window.__petPanelOpenChanged && window.__petPanelOpenChanged(" + (isPanelOpen ? "true" : "false") + ");");
    postCompanion("/api/panel-state", { open: isPanelOpen });
    if (isPanelOpen) {
      if (sideDockEdge && !sideDockPeeking) {
        sideDockPeeking = true;
        sideDockWaitCursorLeave = false;
        sideDockAnimX = win.frame.origin.x;
        sideDockAnimActive = true;
        sideDockLastTickMs = Date.now();
        notifySideDockState(false);
      }
      setPanelIgnoresMouse(false);
      positionPanelNearPet();
      panelWin.orderFrontRegardless;
      panelWin.makeKeyWindow;
    } else {
      setPanelIgnoresMouse(false);
      panelWin.orderOut(null);
    }
  }

  function dockToAntigravity() {
    clearSideDock();
    var agy = boundToAgy ? findAntigravityApp() : null;
    var rect = agy ? getAntigravityMainWindowAppKitRect(agy.processIdentifier) : null;
    var dims = isOrbMode ? { w: ORB_SIZE, h: ORB_SIZE } : calcPetDims(savedSizeH);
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
    if (savedOrbOrigin) {
      savedOrbOrigin = null;
      postCompanion("/api/pet-prefs", { orbPosMac: null });
    }
    setPetWindowRect(tx, ty, dims.w, dims.h);
    if (isPanelOpen) positionPanelNearPet();
    if (rect) lastAgyRect = rect;
  }

  function enterOrbMode() {
    clearSideDock();
    nativeStrolling = false;
    nativeStrollVx = 0;
    nativeStrollVy = 0;
    if (isPanelOpen) setPanelOpenState(false);
    if (!isOrbMode) {
      var cur = win.frame;
      savedFullOrigin = { x: cur.origin.x, y: cur.origin.y };
      isOrbMode = true;
      var orbSize = ORB_SIZE;
      var ox, oy;
      if (savedOrbOrigin) {
        var ovf = getScreenVisibleFrameAtPoint(savedOrbOrigin.x + orbSize * 0.5, savedOrbOrigin.y + orbSize * 0.5, getPetScreenVisibleFrame());
        var oc = clampOriginToVf(savedOrbOrigin.x, savedOrbOrigin.y, orbSize, orbSize, ovf, true);
        ox = Math.round(oc.x);
        oy = Math.round(oc.y);
      } else {
        ox = savedFullOrigin.x + cur.size.width - orbSize + 4;
        oy = savedFullOrigin.y - 4;
      }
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

  var lastEntranceSentAt = 0;
  function triggerEntrance(reason) {
    var nowMs = Date.now();
    if (nativeDragging) return;
    if (nowMs - lastEntranceSentAt < 1200) return;
    lastEntranceSentAt = nowMs;
    postCompanion("/api/pet-entrance", { reason: reason || "launch" });
  }

  function applyVisibility(visible, useOrb, playEntrance) {
    var wasVisible = isPetVisible;
    var wasOrb = isOrbMode;
    isPetVisible = !!visible;
    if (isPetVisible) {
      exitOrbMode();
      probeHitPending = false;
      probeHitLastAt = 0;
      wasInsideWin = false;
      win.orderFrontRegardless;
      isShowingOnScreen = true;
      evalPetJs("window.__petUnlockAudio && window.__petUnlockAudio();");
      if (playEntrance && (!wasVisible || wasOrb)) {
        triggerEntrance("summon");
      }
    } else if (useOrb) {
      enterOrbMode();
    } else {
      clearSideDock();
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

  function applyCdpConnectionState(connected) {
    var next = Boolean(connected);
    var changed = !cdpStateKnown || cdpConnected !== next;
    cdpStateKnown = true;
    cdpConnected = next;
    if (!cdpConnected) {
      composerRectData = null;
      if (!findAntigravityApp()) cachedAgyTopRect = null;
      dragSnapZone = null;
      if (dragNearComposer) {
        dragNearComposer = false;
        evalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
      }
    }
    if (changed) {
      var nextFloat = shouldFloatOnDesktop();
      var wantOrb = !nextFloat && !petEnabledOverall && !cdpConnected;
      if (nextFloat !== isPetVisible || wantOrb !== isOrbMode) {
        applyVisibility(nextFloat, wantOrb, false);
      }
    }
  }

  function syncPrefsFileState() {
    try {
      var fm = $.NSFileManager.defaultManager;
      var attrs = fm.attributesOfItemAtPathError(prefsPathStr, null);
      if (!attrs) return;
      var mdate = attrs.objectForKey($.NSFileModificationDate);
      var mSec = mdate ? (Number(mdate.timeIntervalSince1970) || 0) : 0;
      if (mSec === lastPrefsMtimeSec) return;
      var raw = $.NSString.stringWithContentsOfFileEncodingError(prefsPathStr, $.NSUTF8StringEncoding, null);
      if (!raw) return;
      var p = JSON.parse(String(ObjC.unwrap(raw)));
      if (!p || typeof p !== "object") return;
      lastPrefsMtimeSec = mSec;
      if (typeof p.boundToAgy === "boolean" && p.boundToAgy !== boundToAgy) {
        boundToAgy = p.boundToAgy;
        if (sideDockEdge) {
          dockToSideEdge("clear");
        } else {
          clearSideDock();
        }
      }
      if (typeof p.gpuAcceleration === "boolean" && p.gpuAcceleration !== currentGpuAccel) {
        currentGpuAccel = p.gpuAcceleration;
        evalAllPetJs("window.__petSetGpuAccel && window.__petSetGpuAccel(" + (currentGpuAccel ? "true" : "false") + ");");
      }
      petEnabledOverall = typeof p.petVisible === "boolean" ? p.petVisible : true;
      currentDockMode = p.petDockMode === "composer" ? "composer" : "desktop";
      var shouldFloat = shouldFloatOnDesktop();
      var pop = p.popOutAt && typeof p.popOutAt === "object" ? p.popOutAt : null;
      var isFreshPop = Boolean(pop && typeof pop.ts === "number" && pop.ts > lastPopOutTs && (Date.now() - pop.ts) < 5000);
      if (isFreshPop) {
        lastPopOutTs = pop.ts;
        composerSnapCooldownUntil = Date.now() + 1400;
        clearSideDock();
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
      var wantOrb = !shouldFloat && !petEnabledOverall && (cdpStateKnown && !cdpConnected);
      if (shouldFloat !== isPetVisible || wantOrb !== isOrbMode) {
        applyVisibility(shouldFloat, wantOrb, shouldFloat);
      }
    } catch (e) {}
  }

  function syncBindingTick() {
    try {
      // Self-heal if macOS emitted ScreensDidSleep (e.g. external display sleep) without a paired wake notification
      if (hostPowerSuspended && isShowingOnScreen) {
        var mWake = $.NSEvent.mouseLocation;
        if (lastMotionMx > -90000 && (Math.abs(mWake.x - lastMotionMx) >= 2 || Math.abs(mWake.y - lastMotionMy) >= 2)) {
          lastMotionMx = mWake.x;
          lastMotionMy = mWake.y;
          lastMotionMoveMs = Date.now();
          setMacPowerSuspended(false);
        }
      }
      // Never run CGWindowListCopyWindowInfo / findAntigravityApp mid-drag (prevents 10-60ms native drag hitches!)
      if (nativeDragging) return;
      syncPrefsFileState();
      if (isShowingOnScreen && !nativeStrolling && !landCoastActive) {
        ensurePetOnScreen();
      }
      if (!boundToAgy) {
        dockedOnce = true;
        if (isPetVisible || isOrbMode) {
          var winHiddenExternally = false;
          try { winHiddenExternally = !Boolean(win.isVisible); } catch (e) {}
          if (!isShowingOnScreen || winHiddenExternally) {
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
      if (!agyRunning) {
        cachedAgyTopRect = null;
      }
      var frontApp = $.NSWorkspace.sharedWorkspace.frontmostApplication;
      var frontPid = frontApp ? frontApp.processIdentifier : -1;
      var agyHidden = agyRunning ? Boolean(agy.isHidden) : true;
      var isFrontOrPet = frontPid === agyPid || frontPid === myPid;
      var freshAgyRect = (agyRunning && !agyHidden && (isFrontOrPet || !dockedOnce))
        ? getAntigravityMainWindowAppKitRect(agyPid)
        : null;
      var agyRect = freshAgyRect || lastAgyRect;

      if (agyRunning && agyRect && !dockedOnce) {
        dockedOnce = true;
        dockToAntigravity();
      }

      var shouldBeVisible = agyRunning && !agyHidden && Boolean(agyRect) && isFrontOrPet;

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
          var dLeft = agyRect.x - lastAgyRect.x;
          var dRight = (agyRect.x + agyRect.w) - (lastAgyRect.x + lastAgyRect.w);
          var dBottom = agyRect.y - lastAgyRect.y;
          var dTop = (agyRect.y + agyRect.h) - (lastAgyRect.y + lastAgyRect.h);
          if (Math.abs(dLeft) >= 1 || Math.abs(dRight) >= 1 || Math.abs(dBottom) >= 1 || Math.abs(dTop) >= 1) {
            var cur = win.frame;
            var curCenterX = cur.origin.x + cur.size.width * 0.5;
            var curCenterY = cur.origin.y + cur.size.height * 0.5;
            var dxAnchor = curCenterX < lastAgyRect.x + lastAgyRect.w * 0.5 ? dLeft : dRight;
            var dyAnchor = curCenterY > lastAgyRect.y + lastAgyRect.h * 0.5 ? dTop : dBottom;
            var nx = cur.origin.x + dxAnchor;
            var ny = cur.origin.y + dyAnchor;
            if (!isOrbMode && sideDockEdge) {
              var curVfSync = getPetScreenVisibleFrame();
              var sbSync = getIdePetBoundsAppKit(agyRect, curVfSync, cur.size.width, cur.size.height);
              nx = getSideDockTargetX(sideDockEdge, sideDockPeeking, sbSync.minX, sbSync.maxX, cur.size.width);
              ny = Math.max(sbSync.minY, Math.min(sbSync.maxY, cur.origin.y + dyAnchor));
              sideDockAnimX = Math.round(nx);
            }
            win.setFrameOrigin($.NSMakePoint(Math.round(nx), Math.round(ny)));
            savedFullOrigin = { x: Math.round(nx), y: Math.round(ny) };
            if (savedOrbOrigin) {
              savedOrbOrigin.x += dxAnchor;
              savedOrbOrigin.y += dyAnchor;
            }
            if (strollSubX !== null) strollSubX = Math.round(nx);
            if (strollSubY !== null) strollSubY = Math.round(ny);
            if (isPanelOpen) positionPanelNearPet();
            lastAgyRect = agyRect;
          }
        } else if (agyRect) {
          lastAgyRect = agyRect;
        }
      }

      if (isPetVisible || isOrbMode) {
        var freshlyOpened = !lastAgyRunning && agyRunning;
        var winHiddenExternallyBound = false;
        try { winHiddenExternallyBound = !Boolean(win.isVisible); } catch (e) {}
        if (!isShowingOnScreen || winHiddenExternallyBound) {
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
            if (type === "dragArm") {
              if (nativeDragging) return;
              // Freeze any in-flight side-dock peek/tuck slide immediately so grab offset never drifts under the cursor
              sideDockAnimActive = false;
              sideDockWaitCursorLeave = false;
              var dmA = $.NSEvent.mouseLocation;
              var rawArmX = ObjC.unwrap(body.objectForKey("grabX"));
              var rawArmY = ObjC.unwrap(body.objectForKey("grabY"));
              dragArmed = true;
              dragArmSawNativeBtnDown = ((Number($.NSEvent.pressedMouseButtons) || 0) & 1) !== 0;
              dragArmAtMs = Date.now();
              dragArmMouseX = dmA.x;
              dragArmMouseY = dmA.y;
              dragArmHasGrab =
                typeof rawArmX === "number" &&
                typeof rawArmY === "number" &&
                isFinite(rawArmX) &&
                isFinite(rawArmY);
              dragArmGrabX = dragArmHasGrab ? rawArmX : 0;
              dragArmGrabY = dragArmHasGrab ? rawArmY : 0;
              setWinIgnoresMouse(false);
              updateMotionTimer();
            } else if (type === "dragDisarm") {
              dragArmed = false;
              dragArmSawNativeBtnDown = false;
              updateMotionTimer();
            } else if (type === "dragStart") {
              dragArmed = false;
              dragArmSawNativeBtnDown = false;
              if (nativeDragging) return;
              var dm = $.NSEvent.mouseLocation;
              var rawGrabX = ObjC.unwrap(body.objectForKey("grabX"));
              var rawGrabY = ObjC.unwrap(body.objectForKey("grabY"));
              var hasGrab =
                typeof rawGrabX === "number" &&
                typeof rawGrabY === "number" &&
                isFinite(rawGrabX) &&
                isFinite(rawGrabY);
              beginNativeDrag(dm, hasGrab, rawGrabX, rawGrabY, false);
            } else if (type === "dragRelease") {
              dragArmed = false;
              dragArmSawNativeBtnDown = false;
              finishNativeDrag();
            } else if (type === "dragCancel") {
              dragArmed = false;
              dragArmSawNativeBtnDown = false;
              nativeDragging = false;
              dragSawNativeBtnDown = false;
              dragMagnetEdge = "";
              if (lastNotifiedDragMagnetEdge) {
                lastNotifiedDragMagnetEdge = "";
                evalPetJs("window.__petSetSideMagnet && window.__petSetSideMagnet('');");
              }
              dragStartSideEdge = "";
              dragBrokeOutEdge = "";
              dragDetachedFromEdge = "";
              if (sideDockEdge) {
                sideDockAnimX = win.frame.origin.x;
                sideDockAnimActive = true;
                sideDockLastTickMs = Date.now();
              }
              dragVelX = 0;
              dragVelY = 0;
              dragActiveVf = null;
              dragSnapSeq += 1;
              dragSnapZone = null;
              if (dragNearComposer) {
                dragNearComposer = false;
                evalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
                postCompanion("/api/composer-snap-hover", { active: false });
              }
              landCoastActive = false;
              landCoastVx = 0;
              landCoastVf = null;
              updateMotionTimer();
            } else if (type === "composerRect") {
              try {
                var cr = ObjC.deepUnwrap(body.objectForKey("rect"));
                if (cr && typeof cr === "object") {
                  composerRectData = cr;
                  composerRectReceivedAt = Date.now();
                  if (typeof cr.winW === "number" && typeof cr.winH === "number" && cr.winW >= 360 && cr.winH >= 260) {
                    cachedAgyTopRect = {
                      x: Number(cr.winX) || 0,
                      y: Number(cr.winY) || 0,
                      w: Number(cr.winW) || 0,
                      h: Number(cr.winH) || 0,
                      visible: cr.visible !== false,
                      ts: composerRectReceivedAt
                    };
                  }
                }
              } catch (e) {}
            } else if (type === "agyRect") {
              try {
                var ar = ObjC.deepUnwrap(body.objectForKey("rect"));
                if (ar && typeof ar === "object" && Number(ar.w) >= 360 && Number(ar.h) >= 260) {
                  cachedAgyTopRect = {
                    x: Number(ar.x) || 0,
                    y: Number(ar.y) || 0,
                    w: Number(ar.w) || 0,
                    h: Number(ar.h) || 0,
                    visible: ar.visible !== false,
                    ts: Date.now()
                  };
                  if (boundToAgy && !nativeDragging) {
                    syncBindingTick();
                  }
                }
              } catch (e) {}
            } else if (type === "snapZoneProbe") {
              try {
                var pSeq = Number(ObjC.unwrap(body.objectForKey("seq"))) || 0;
                if (!nativeDragging || isOrbMode || pSeq !== dragSnapSeq) return;
                var pOcc = Boolean(ObjC.unwrap(body.objectForKey("occluded")));
                var pRect = null;
                try { pRect = ObjC.deepUnwrap(body.objectForKey("rect")); } catch (_e1) {}
                if (pRect && typeof pRect === "object" && Number(pRect.w) >= 360 && Number(pRect.h) >= 260) {
                  cachedAgyTopRect = {
                    x: Number(pRect.x) || 0,
                    y: Number(pRect.y) || 0,
                    w: Number(pRect.w) || 0,
                    h: Number(pRect.h) || 0,
                    visible: pRect.visible !== false,
                    ts: Date.now()
                  };
                }
                var pComp = null;
                try { pComp = ObjC.deepUnwrap(body.objectForKey("composerRect")); } catch (_e2) {}
                if (pComp && typeof pComp === "object") {
                  composerRectData = pComp;
                  composerRectReceivedAt = Date.now();
                }
                if (pOcc) {
                  dragSnapZone = null;
                  if (dragNearComposer) {
                    dragNearComposer = false;
                    dragSnapLastSentPct = -1;
                    evalPetJs("window.__petSetSnapPreview && window.__petSetSnapPreview(false);");
                    postCompanion("/api/composer-snap-hover", { active: false });
                  }
                } else {
                  var updatedZone = computeAppKitComposerSnapZone(true);
                  if (updatedZone) dragSnapZone = updatedZone;
                }
              } catch (e) {}
            } else if (type === "alphaMask") {
              var mw = Number(ObjC.unwrap(body.objectForKey("w"))) || 0;
              var mh = Number(ObjC.unwrap(body.objectForKey("h"))) || 0;
              var mhex = "";
              try { mhex = String(ObjC.unwrap(body.objectForKey("hex")) || ""); } catch (e) {}
              decodeAlphaMaskHex(mw, mh, mhex);
            } else if (type === "probeHit") {
              var pHit = Boolean(ObjC.unwrap(body.objectForKey("hit")));
              lastProbeMx = -9999;
              lastProbeMy = -9999;
              probeHitLastSent = 0;
              probeHitStaticMiss = false;
              if (!pHit && wasInsideWin && !nativeDragging && !dragArmed && !isOrbMode && !wandActive && (((Number($.NSEvent.pressedMouseButtons) || 0) & 1) === 0)) {
                setWinIgnoresMouse(true);
              }
            } else if (type === "setWand") {
              wandActive = Boolean(ObjC.unwrap(body.objectForKey("active")));
              lastWandTickMs = 0;
              if (wandActive && sideDockEdge && !sideDockPeeking) {
                sideDockPeeking = true;
                sideDockWaitCursorLeave = false;
                sideDockAnimX = win.frame.origin.x;
                sideDockAnimActive = true;
                sideDockLastTickMs = Date.now();
                notifySideDockState(false);
              }
              if (!wandActive) {
                lastWandSentInside = false;
                lastWandSentNear = false;
                lastWandSentX = -9999;
                lastWandSentY = -9999;
              }
              updateMotionTimer();
            } else if (type === "strollState") {
              var stActive = Boolean(ObjC.unwrap(body.objectForKey("active")));
              var stVx = Number(ObjC.unwrap(body.objectForKey("vx"))) || 0;
              var stVy = Number(ObjC.unwrap(body.objectForKey("vy"))) || 0;
              if (stActive && !isPanelOpen && !isOrbMode && !nativeDragging && !sideDockEdge && (Math.abs(stVx) > 0.1 || Math.abs(stVy) > 0.1)) {
                nativeStrolling = true;
                nativeStrollVx = stVx;
                nativeStrollVy = stVy;
                lastStrollTickMs = Date.now();
              } else {
                nativeStrolling = false;
                nativeStrollVx = 0;
                nativeStrollVy = 0;
              }
              updateMotionTimer();
            } else if (type === "drag") {
              var dx = Number(ObjC.unwrap(body.objectForKey("dx"))) || 0;
              var dy = Number(ObjC.unwrap(body.objectForKey("dy"))) || 0;
              var f = win.frame;
              var curVf = getPetScreenVisibleFrame();
              var padX = isOrbMode ? 0 : Math.round(f.size.width * 0.28);
              var minX = curVf.origin.x - padX;
              var maxX = curVf.origin.x + curVf.size.width - f.size.width + padX;
              var minY = isOrbMode ? curVf.origin.y : (curVf.origin.y - 24);
              var maxY = isOrbMode ? (curVf.origin.y + curVf.size.height - f.size.height) : (curVf.origin.y + curVf.size.height - f.size.height + 16);
              var rawNx = Math.round(f.origin.x + dx);
              var rawNy = Math.round(f.origin.y - dy);
              var nx = Math.max(minX, Math.min(maxX, rawNx));
              var ny = Math.max(minY, Math.min(maxY, rawNy));
              win.setFrameOrigin($.NSMakePoint(nx, ny));
              if (isOrbMode) {
                savedOrbOrigin = { x: nx, y: ny };
              } else {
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
              if (isPanelOpen || isOrbMode || nativeDragging || sideDockEdge) return;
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
              var minXS = curVfS.origin.x + 12;
              var maxXS = curVfS.origin.x + curVfS.size.width - sf.size.width - 12;
              var minYS = curVfS.origin.y - 24;
              var maxYS = curVfS.origin.y + curVfS.size.height - sf.size.height + 16;
              if (insideAgySpan) {
                var sbStep = getIdePetBoundsAppKit(agyRectS, curVfS, sf.size.width, sf.size.height);
                minXS = sbStep.minX;
                maxXS = sbStep.maxX;
                minYS = sbStep.minY;
                maxYS = sbStep.maxY;
              }
              if (maxXS < minXS) maxXS = minXS;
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
              if (isOrbMode || nativeDragging || sideDockEdge) return;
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
              var nextBound = Boolean(ObjC.unwrap(body.objectForKey("bound")));
              if (nextBound !== boundToAgy) {
                boundToAgy = nextBound;
                if (sideDockEdge) {
                  dockToSideEdge("clear");
                } else {
                  clearSideDock();
                }
              }
              syncBindingTick();
            } else if (type === "dockSideEdge") {
              var reqEdge = "";
              try { reqEdge = String(ObjC.unwrap(body.objectForKey("edge")) || ""); } catch (e) {}
              dockToSideEdge(reqEdge);
            } else if (type === "dock") {
              clearSideDock();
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
              var reqIdFocus = 0;
              try { reqIdFocus = Math.round(Number(ObjC.unwrap(body.objectForKey("reqId"))) || 0); } catch (e) {}
              var agyApp = findAntigravityApp();
              if (agyApp) {
                var visRect = getAntigravityMainWindowAppKitRect(agyApp.processIdentifier, true);
                var wasHidden = Boolean(agyApp.isHidden);
                var needReopen = !visRect;
                var needRestore = wasHidden || needReopen;
                try { agyApp.unhide; } catch (e) {}
                var actFlags = ($.NSApplicationActivateAllWindows || 1) | ($.NSApplicationActivateIgnoringOtherApps || 2);
                var activated = false;
                try { activated = Boolean(agyApp.activateWithOptions(actFlags)); } catch (e) {}
                var reopened = false;
                if (needReopen || !activated) {
                  try {
                    var reopenTask = $.NSTask.alloc.init;
                    reopenTask.setLaunchPath("/usr/bin/open");
                    reopenTask.setArguments($(["-a", "Antigravity"]));
                    reopenTask.launch;
                    reopened = true;
                  } catch (e) {}
                }
                var okFocus = needReopen ? reopened : (activated || reopened);
                var focusStatus = !okFocus ? "failed" : (needRestore ? "restored" : "focused");
                evalPetJs(
                  "window.__petOnFocusAgyResult && window.__petOnFocusAgyResult(" +
                    (okFocus ? "true" : "false") + ",'" + focusStatus + "'," + reqIdFocus + ");"
                );
              } else {
                evalPetJs("window.__petOnFocusAgyResult && window.__petOnFocusAgyResult(false,'not_found'," + reqIdFocus + ");");
              }
            } else if (type === "cdpStatus") {
              var cdpFlag = false;
              try { cdpFlag = Boolean(ObjC.unwrap(body.objectForKey("connected"))); } catch (e) {}
              applyCdpConnectionState(cdpFlag);
            } else if (type === "hide") {
              var useOrb = false;
              try { useOrb = Boolean(ObjC.unwrap(body.objectForKey("orb"))); } catch (e) {}
              try {
                var dmH = ObjC.unwrap(body.objectForKey("dockMode"));
                if (dmH === "composer" || dmH === "desktop") currentDockMode = dmH;
              } catch (e) {}
              try {
                var ovH = ObjC.unwrap(body.objectForKey("overallVisible"));
                if (typeof ovH === "boolean") petEnabledOverall = ovH;
              } catch (e) {}
              applyVisibility(false, useOrb, false);
            } else if (type === "show") {
              var withEntrance = false;
              try { withEntrance = Boolean(ObjC.unwrap(body.objectForKey("entrance"))); } catch (e) {}
              try {
                var dmS = ObjC.unwrap(body.objectForKey("dockMode"));
                if (dmS === "composer" || dmS === "desktop") currentDockMode = dmS;
              } catch (e) {}
              try {
                var ovS = ObjC.unwrap(body.objectForKey("overallVisible"));
                if (typeof ovS === "boolean") petEnabledOverall = ovS;
              } catch (e) {}
              applyVisibility(true, false, withEntrance);
            } else if (type === "close") {
              petEnabledOverall = false;
              var closeOrb = false;
              try { closeOrb = Boolean(ObjC.unwrap(body.objectForKey("orb"))); } catch (e) {}
              applyVisibility(false, closeOrb, false);
              postCompanion("/api/pet-visibility", { visible: false });
            } else if (type === "playSound") {
              var sName = "";
              var sVol = 0.28;
              try { sName = String(ObjC.unwrap(body.objectForKey("name")) || ""); } catch (e) {}
              try { var rawVol = body.objectForKey("volume"); if (rawVol) sVol = Number(ObjC.unwrap(rawVol)) || 0.28; } catch (e) {}
              playNativeSoundFile(sName, sVol);
            } else if (type === "playWav") {
              var wKey = "";
              var wB64 = "";
              var wVol = 0.72;
              var wSong = false;
              try { wKey = String(ObjC.unwrap(body.objectForKey("key")) || ""); } catch (e) {}
              try { var rawB64 = body.objectForKey("b64"); if (rawB64) wB64 = String(ObjC.unwrap(rawB64) || ""); } catch (e) {}
              try { var rawWVol = body.objectForKey("volume"); if (rawWVol) wVol = Number(ObjC.unwrap(rawWVol)) || 0.72; } catch (e) {}
              try { var rawWSong = body.objectForKey("isSong"); if (rawWSong) wSong = Boolean(ObjC.unwrap(rawWSong)); } catch (e) {}
              playNativeSoundWav(wKey, wB64, wVol, wSong);
            } else if (type === "quit") {
              try {
                applyVisibility(false, false, false);
                postCompanionJsonSync("/api/pet-toggle", { visible: false, quitHost: true }, 0.65);
              } catch (e) {}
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
  try { cfgPet.mediaTypesRequiringUserActionForPlayback = 0; } catch (e) {}
  cfgPet.userContentController.addScriptMessageHandlerName(handler, "pet");
  var wv = $.WKWebView.alloc.initWithFrameConfiguration($.NSMakeRect(0, 0, initDims.w, initDims.h), cfgPet);
  wv.setValueForKey(false, "drawsBackground");
  if (initialPrefs.gpuAcceleration !== false) { try { wv.setWantsLayer(true); } catch (e) {} }
  win.setContentView(wv);
  var bootBust = String(Date.now());
  wv.loadRequest(
    $.NSURLRequest.requestWithURLCachePolicyTimeoutInterval(
      $.NSURL.URLWithString(companionOrigin + "/pet-window.html?t=" + bootBust),
      1,
      15
    )
  );

  var cfgPanel = $.WKWebViewConfiguration.alloc.init;
  try { cfgPanel.mediaTypesRequiringUserActionForPlayback = 0; } catch (e) {}
  cfgPanel.userContentController.addScriptMessageHandlerName(handler, "pet");
  var panelWv = $.WKWebView.alloc.initWithFrameConfiguration($.NSMakeRect(0, 0, PANEL_W, PANEL_H), cfgPanel);
  panelWv.setValueForKey(false, "drawsBackground");
  if (initialPrefs.gpuAcceleration !== false) { try { panelWv.setWantsLayer(true); } catch (e) {} }
  panelWin.setContentView(panelWv);
  panelWv.loadRequest(
    $.NSURLRequest.requestWithURLCachePolicyTimeoutInterval(
      $.NSURL.URLWithString(companionOrigin + "/pet-window.html?view=panel&t=" + bootBust),
      1,
      15
    )
  );

  // macOS display sleep / lock / power sleep suspension (parity with Windows SessionSwitch/PowerMode)
  var hostPowerSuspended = false;
  function setMacPowerSuspended(suspended) {
    var next = Boolean(suspended);
    if (hostPowerSuspended === next) return;
    hostPowerSuspended = next;
    if (next && lastMotionMx <= -90000) {
      try {
        var mSeed = $.NSEvent.mouseLocation;
        lastMotionMx = mSeed.x;
        lastMotionMy = mSeed.y;
      } catch (e) {}
    }
    evalPetJs("if(typeof window.__petSetHostSuspended==='function'){window.__petSetHostSuspended(" + (next ? "true" : "false") + ");}");
    updateMotionTimer();
  }
  ObjC.registerSubclass({
    name: "PetPowerObserver",
    superclass: "NSObject",
    methods: {
      "onSleep:": {
        types: ["void", ["id"]],
        implementation: function (_n) { setMacPowerSuspended(true); }
      },
      "onWake:": {
        types: ["void", ["id"]],
        implementation: function (_n) { setMacPowerSuspended(false); }
      }
    }
  });
  var powerObserver = null;
  try {
    powerObserver = $.PetPowerObserver.alloc.init;
    var wsNc = $.NSWorkspace.sharedWorkspace.notificationCenter;
    wsNc.addObserverSelectorNameObject(powerObserver, "onSleep:", $.NSWorkspaceWillSleepNotification, null);
    wsNc.addObserverSelectorNameObject(powerObserver, "onSleep:", $.NSWorkspaceScreensDidSleepNotification, null);
    wsNc.addObserverSelectorNameObject(powerObserver, "onSleep:", $.NSWorkspaceSessionDidResignActiveNotification, null);
    wsNc.addObserverSelectorNameObject(powerObserver, "onWake:", $.NSWorkspaceDidWakeNotification, null);
    wsNc.addObserverSelectorNameObject(powerObserver, "onWake:", $.NSWorkspaceScreensDidWakeNotification, null);
    wsNc.addObserverSelectorNameObject(powerObserver, "onWake:", $.NSWorkspaceSessionDidBecomeActiveNotification, null);
  } catch (e) {}

  ObjC.registerSubclass({
    name: "PetTimerTarget",
    superclass: "NSObject",
    methods: {
      "onTick:": {
        types: ["void", ["id"]],
        implementation: function (_timer) {
          syncBindingTick();
          updateMotionTimer();
        }
      },
      "onFastTick:": {
        types: ["void", ["id"]],
        implementation: function (_timer) {
          fastMotionTick();
          updateMotionTimer();
        }
      }
    }
  });

  var timerTarget = $.PetTimerTarget.alloc.init;
  var bindTimer = $.NSTimer.timerWithTimeIntervalTargetSelectorUserInfoRepeats(
    0.35,
    timerTarget,
    "onTick:",
    null,
    true
  );
  var mainLoop = $.NSRunLoop.currentRunLoop;
  mainLoop.addTimerForMode(bindTimer, $.NSRunLoopCommonModes);
  var fastTimer = null;
  var motionPeriod = 0;
  function updateMotionTimer() {
    if ((!isShowingOnScreen && !isPanelOpen) || hostPowerSuspended) {
      if (fastTimer) {
        fastTimer.invalidate;
        fastTimer = null;
      }
      motionPeriod = 0;
      return;
    }
    var cursorMovingInside = wasInsideWin && (Date.now() - lastMotionMoveMs < 240);
    var active = nativeDragging || dragArmed || nativeStrolling || landCoastActive ||
      sideDockAnimActive || cursorMovingInside || wandActive || isPanelOpen;
    var next = active ? 0.008 : 0.033;
    if (motionPeriod === next && fastTimer) return;
    var timer = $.NSTimer.timerWithTimeIntervalTargetSelectorUserInfoRepeats(
      next, timerTarget, "onFastTick:", null, true
    );
    mainLoop.addTimerForMode(timer, $.NSRunLoopCommonModes);
    if (fastTimer) fastTimer.invalidate;
    fastTimer = timer;
    motionPeriod = next;
  }

  if (isPetVisible) {
    win.orderFrontRegardless;
    isShowingOnScreen = true;
  } else {
    win.orderOut(null);
    isShowingOnScreen = false;
  }
  panelWin.orderOut(null);
  syncBindingTick();
  updateMotionTimer();
  app.run;
}
