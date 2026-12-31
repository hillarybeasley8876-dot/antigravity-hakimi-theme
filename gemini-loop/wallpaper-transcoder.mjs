import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const VALID_BG_VIDEO_RES = ["auto", "1440p", "1080p", "original"];
const MAX_CACHE_FILES = 8;
const MAX_FAILED_KEYS = 64;
const RETRY_MS = 10 * 60 * 1000;
const MISSING_ENGINE_RETRY_MS = 24 * 60 * 60 * 1000;

/**
 * Fast, zero-dependency MP4 moov->trak->tkhd dimension reader.
 * Seeks over mdat boxes in O(1) without reading video payload into memory.
 */
export function readMp4Dimensions(filePath) {
  let fd;
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 32) return null;
    fd = fs.openSync(filePath, "r");
    const hdr = Buffer.allocUnsafe(16);

    function readHeader(pos, limit) {
      if (pos + 8 > limit) return null;
      const n = fs.readSync(fd, hdr, 0, Math.min(16, limit - pos), pos);
      if (n < 8) return null;
      let size = hdr.readUInt32BE(0);
      const type = hdr.toString("ascii", 4, 8);
      let headerSize = 8;
      if (size === 1) {
        if (n < 16) return null;
        size = Number(hdr.readBigUInt64BE(8));
        headerSize = 16;
      } else if (size === 0) {
        size = limit - pos;
      }
      if (!Number.isFinite(size) || size < headerSize || pos + size > limit) return null;
      return { type, size, headerSize, dataStart: pos + headerSize, end: pos + size };
    }

    function parseTkhd(dataStart, end) {
      const len = end - dataStart;
      if (len < 84) return null;
      const buf = Buffer.allocUnsafe(Math.min(112, len));
      const n = fs.readSync(fd, buf, 0, buf.length, dataStart);
      if (n < 84) return null;
      const version = buf[0];
      const wOff = version === 1 ? 88 : 76;
      const hOff = wOff + 4;
      if (hOff + 4 > n) return null;
      const w = Math.round(buf.readUInt32BE(wOff) / 65536);
      const h = Math.round(buf.readUInt32BE(hOff) / 65536);
      if (w >= 64 && h >= 64 && w <= 16384 && h <= 16384) {
        return { width: w, height: h };
      }
      return null;
    }

    function walk(start, limit, depth) {
      if (depth > 4) return null;
      let pos = start;
      let best = null;
      let guard = 0;
      while (pos + 8 <= limit && guard++ < 512) {
        const box = readHeader(pos, limit);
        if (!box) break;
        if (box.type === "moov" || box.type === "trak") {
          const found = walk(box.dataStart, box.end, depth + 1);
          if (found && (!best || found.width * found.height > best.width * best.height)) {
            best = found;
          }
        } else if (box.type === "tkhd") {
          const dims = parseTkhd(box.dataStart, box.end);
          if (dims && (!best || dims.width * dims.height > best.width * best.height)) {
            best = dims;
          }
        }
        pos = box.end;
      }
      return best;
    }

    return walk(0, st.size, 0);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

export function isValidMp4File(filePath) {
  let fd;
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 32768) return false;
    fd = fs.openSync(filePath, "r");
    const hdr = Buffer.allocUnsafe(12);
    if (fs.readSync(fd, hdr, 0, 12, 0) < 12) return false;
    return hdr.toString("ascii", 4, 8) === "ftyp";
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

export function normalizeScreenMetrics(rawW, rawH) {
  const w = Math.round(Number(rawW) || 0);
  const h = Math.round(Number(rawH) || 0);
  if (w < 640 || h < 360 || w > 15360 || h > 8640) return null;
  return {
    width: Math.max(1280, Math.min(3840, w)),
    height: Math.max(720, Math.min(2160, h)),
  };
}

/**
 * Pure resolution/fps target calculator. Preserves original aspect ratio,
 * outputs even dimensions, never upscales, and caps >30fps sources to 30fps CFR.
 */
export function computeAdaptiveVideoTarget({
  srcW,
  srcH,
  srcFps = 30,
  screenW = 1920,
  screenH = 1080,
  resMode = "auto",
} = {}) {
  const mode = VALID_BG_VIDEO_RES.includes(resMode) ? resMode : "auto";
  const inW = Math.round(Number(srcW) || 0);
  const inH = Math.round(Number(srcH) || 0);
  const cleanFps = Number.isFinite(Number(srcFps)) && Number(srcFps) >= 12 && Number(srcFps) <= 120
    ? Number(srcFps)
    : 30;
  const targetFps = cleanFps > 30.5 ? 30 : Math.max(24, Math.round(cleanFps));

  if (mode === "original" || inW < 64 || inH < 64) {
    return {
      mode,
      needTranscode: false,
      srcW: inW,
      srcH: inH,
      srcFps: Math.round(cleanFps),
      targetW: inW,
      targetH: inH,
      targetFps: Math.round(cleanFps),
      reason: mode === "original" ? "original" : "unknown-source",
    };
  }

  let boxW = 3840;
  let boxH = 2160;
  if (mode === "1080p") {
    boxW = 1920;
    boxH = 1080;
  } else if (mode === "1440p") {
    boxW = 2560;
    boxH = 1440;
  } else {
    const norm = normalizeScreenMetrics(screenW, screenH);
    if (!norm) {
      return {
        mode,
        needTranscode: false,
        srcW: inW,
        srcH: inH,
        srcFps: Math.round(cleanFps),
        targetW: inW,
        targetH: inH,
        targetFps: Math.round(cleanFps),
        reason: "no-screen-metrics",
      };
    }
    boxW = norm.width;
    boxH = norm.height;
  }

  const scale = Math.min(1, boxW / inW, boxH / inH);
  const targetW = Math.max(2, Math.floor((inW * scale) / 2) * 2);
  const targetH = Math.max(2, Math.floor((inH * scale) / 2) * 2);
  const isDownscale = targetW < inW - 2 || targetH < inH - 2;

  return {
    mode,
    needTranscode: isDownscale,
    srcW: inW,
    srcH: inH,
    srcFps: Math.round(cleanFps),
    targetW: isDownscale ? targetW : inW,
    targetH: isDownscale ? targetH : inH,
    targetFps: isDownscale ? targetFps : Math.round(cleanFps),
    reason: isDownscale ? "downscale" : "already-native",
  };
}

function findExecutableInCandidates(candidates) {
  for (const cand of candidates) {
    if (!cand) continue;
    try {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
    } catch {}
  }
  return "";
}

function scanWinGetFfmpeg() {
  try {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const pkgsDir = path.join(localApp, "Microsoft", "WinGet", "Packages");
    if (!fs.existsSync(pkgsDir)) return "";
    const dirs = fs.readdirSync(pkgsDir).filter((d) => /ffmpeg/i.test(d));
    for (const d of dirs) {
      const full = path.join(pkgsDir, d);
      const direct = path.join(full, "bin", "ffmpeg.exe");
      if (fs.existsSync(direct)) return direct;
      try {
        for (const sub of fs.readdirSync(full)) {
          const nested = path.join(full, sub, "bin", "ffmpeg.exe");
          if (fs.existsSync(nested)) return nested;
        }
      } catch {}
    }
  } catch {}
  return "";
}

export async function discoverFfmpegPath() {
  const isWin = process.platform === "win32";
  const envCustom = String(process.env.HAKIMI_FFMPEG_PATH || "").trim();
  if (envCustom && fs.existsSync(envCustom)) return envCustom;

  try {
    const finder = isWin ? "where.exe" : "/usr/bin/which";
    const { stdout } = await execFileAsync(finder, ["ffmpeg"], { windowsHide: true, timeout: 3000 });
    const first = String(stdout || "").split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && fs.existsSync(first)) return first;
  } catch {}

  if (isWin) {
    const home = os.homedir();
    const hit = findExecutableInCandidates([
      path.join(home, "scoop", "shims", "ffmpeg.exe"),
      "C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe",
      "C:\\ffmpeg\\bin\\ffmpeg.exe",
      "C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe",
    ]);
    if (hit) return hit;
    const wg = scanWinGetFfmpeg();
    if (wg) return wg;
  } else if (process.platform === "darwin") {
    const hit = findExecutableInCandidates([
      "/opt/homebrew/bin/ffmpeg",
      "/usr/local/bin/ffmpeg",
      "/opt/local/bin/ffmpeg",
    ]);
    if (hit) return hit;
  }
  return "";
}

async function probeFpsWithFfprobe(ffmpegPath, srcPath) {
  if (!ffmpegPath) return null;
  try {
    const ffprobePath = path.join(path.dirname(ffmpegPath), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
    if (!fs.existsSync(ffprobePath)) return null;
    const { stdout } = await execFileAsync(
      ffprobePath,
      [
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate,avg_frame_rate",
        "-of", "json",
        srcPath,
      ],
      { windowsHide: true, timeout: 5000 }
    );
    const parsed = JSON.parse(String(stdout || "{}"));
    const s = Array.isArray(parsed?.streams) ? parsed.streams[0] : null;
    if (!s) return null;
    const parseRate = (raw) => {
      const m = String(raw || "").match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/);
      if (m && Number(m[2]) > 0) return Number(m[1]) / Number(m[2]);
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const fps = parseRate(s.avg_frame_rate) || parseRate(s.r_frame_rate) || 30;
    return {
      width: Math.round(Number(s.width) || 0),
      height: Math.round(Number(s.height) || 0),
      fps,
    };
  } catch {
    return null;
  }
}

async function transcodeWithFfmpeg(ffmpegPath, srcPath, tmpOut, targetW, targetH, targetFps, signal) {
  const gop = Math.max(12, Math.round(targetFps));
  await execFileAsync(
    ffmpegPath,
    [
      "-y",
      "-hide_banner",
      "-loglevel", "error",
      "-i", srcPath,
      "-an", "-sn", "-dn",
      "-vf", `scale=${targetW}:${targetH}:flags=lanczos`,
      "-r", String(targetFps),
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-profile:v", "high",
      "-preset", "veryfast",
      "-crf", "20",
      "-bf", "0",
      "-g", String(gop),
      "-movflags", "+faststart",
      tmpOut,
    ],
    { windowsHide: true, timeout: 180000, signal }
  );
}

async function transcodeWithWinRt(srcPath, tmpOut, targetW, targetH, targetFps, signal) {
  const bitrate = Math.max(4500000, Math.min(20000000, Math.round(targetW * targetH * targetFps * 0.14)));
  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
    "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
    "$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncActionWithProgress`1' })[0]",
    "function AwaitOp($op, $t) { $m = $asTaskGeneric.MakeGenericMethod($t); $task = $m.Invoke($null, @($op)); $task.Wait(); return $task.Result }",
    "function AwaitProg($op, $t) { $m = $asTaskAction.MakeGenericMethod($t); $task = $m.Invoke($null, @($op)); $task.Wait() }",
    "[void][Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]",
    "[void][Windows.Storage.StorageFolder, Windows.Storage, ContentType=WindowsRuntime]",
    "[void][Windows.Storage.CreationCollisionOption, Windows.Storage, ContentType=WindowsRuntime]",
    "[void][Windows.Media.Transcoding.MediaTranscoder, Windows.Media.Transcoding, ContentType=WindowsRuntime]",
    "[void][Windows.Media.MediaProperties.MediaEncodingProfile, Windows.Media.MediaProperties, ContentType=WindowsRuntime]",
    "$srcFile = AwaitOp ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:HAKIMI_TC_SRC)) ([Windows.Storage.StorageFile])",
    "$outDir = Split-Path -Parent $env:HAKIMI_TC_OUT",
    "$outName = Split-Path -Leaf $env:HAKIMI_TC_OUT",
    "$folder = AwaitOp ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($outDir)) ([Windows.Storage.StorageFolder])",
    "$dstFile = AwaitOp ($folder.CreateFileAsync($outName, [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])",
    "$profile = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateMp4([Windows.Media.MediaProperties.VideoEncodingQuality]::HD1080p)",
    "$profile.Audio = $null",
    "$profile.Video.Width = [uint32]$env:HAKIMI_TC_W",
    "$profile.Video.Height = [uint32]$env:HAKIMI_TC_H",
    "$profile.Video.Bitrate = [uint32]$env:HAKIMI_TC_BR",
    "$profile.Video.FrameRate.Numerator = [uint32]$env:HAKIMI_TC_FPS",
    "$profile.Video.FrameRate.Denominator = [uint32]1",
    "$tc = [Windows.Media.Transcoding.MediaTranscoder]::new()",
    "$tc.HardwareAccelerationEnabled = $true",
    "$prep = AwaitOp ($tc.PrepareFileTranscodeAsync($srcFile, $dstFile, $profile)) ([Windows.Media.Transcoding.PrepareTranscodeResult])",
    "if (-not $prep.CanTranscode) { throw ('Cannot transcode: ' + $prep.FailureReason) }",
    "AwaitProg ($prep.TranscodeAsync()) ([double])",
  ].join("; ");

  await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psScript],
    {
      windowsHide: true,
      timeout: 180000,
      signal,
      env: {
        ...process.env,
        HAKIMI_TC_SRC: srcPath,
        HAKIMI_TC_OUT: tmpOut,
        HAKIMI_TC_W: String(targetW),
        HAKIMI_TC_H: String(targetH),
        HAKIMI_TC_FPS: String(targetFps),
        HAKIMI_TC_BR: String(bitrate),
      },
    }
  );
}

// The fixed AVFoundation presets cannot represent a 3456x1944 Retina target.
// Use an exact render size when developer tools are already installed. Never
// invoke a toolchain shim that could prompt for an install on a user's Mac.
async function transcodeMacExact(srcPath, tmpOut, targetW, targetH, targetFps, signal) {
  const { stdout } = await execFileAsync("/usr/bin/xcode-select", ["-p"], { timeout: 3000, signal })
    .catch(() => ({ stdout: "" }));
  const developerDir = stdout.trim();
  const swift = developerDir && findExecutableInCandidates([
    path.join(developerDir, "Toolchains/XcodeDefault.xctoolchain/usr/bin/swift"),
    path.join(developerDir, "usr/bin/swift"),
  ]);
  if (!swift) throw new Error("no-transcoder-available");
  const program = `
import Foundation
import AVFoundation
let env = ProcessInfo.processInfo.environment
let source = AVURLAsset(url: URL(fileURLWithPath: env["HAKIMI_TC_SRC"]!))
guard let track = source.tracks(withMediaType: .video).first,
      let export = AVAssetExportSession(asset: source, presetName: AVAssetExportPresetHighestQuality)
else { exit(1) }
let w = CGFloat(Int(env["HAKIMI_TC_W"]!)!), h = CGFloat(Int(env["HAKIMI_TC_H"]!)!)
let fpsLimit = Int32(env["HAKIMI_TC_FPS"]!)!
let fps = track.nominalFrameRate >= 12 ? min(fpsLimit, Int32(track.nominalFrameRate.rounded())) : fpsLimit
let composition = AVMutableVideoComposition()
composition.renderSize = CGSize(width: w, height: h)
composition.frameDuration = CMTime(value: 1, timescale: fps)
let instruction = AVMutableVideoCompositionInstruction()
instruction.timeRange = CMTimeRange(start: .zero, duration: source.duration)
let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: track)
let rect = CGRect(origin: .zero, size: track.naturalSize).applying(track.preferredTransform).standardized
let transform = track.preferredTransform
    .concatenating(CGAffineTransform(translationX: -rect.minX, y: -rect.minY))
    .concatenating(CGAffineTransform(scaleX: w / rect.width, y: h / rect.height))
layer.setTransform(transform, at: .zero)
instruction.layerInstructions = [layer]
composition.instructions = [instruction]
export.videoComposition = composition
export.outputURL = URL(fileURLWithPath: env["HAKIMI_TC_OUT"]!)
export.outputFileType = .mp4
export.shouldOptimizeForNetworkUse = true
let done = DispatchSemaphore(value: 0)
export.exportAsynchronously { done.signal() }
done.wait()
guard export.status == .completed else {
    var error = export.error as NSError?
    while let underlying = error?.userInfo[NSUnderlyingErrorKey] as? NSError { error = underlying }
    print(error?.code ?? -1)
    exit(1)
}
print(fps)
`;
  const result = await execFileAsync("/usr/bin/nice", ["-n", "10", swift, "-suppress-warnings", "-e", program], {
    signal, timeout: 180000,
    env: { ...process.env, HAKIMI_TC_SRC: srcPath, HAKIMI_TC_OUT: tmpOut,
      HAKIMI_TC_W: String(targetW), HAKIMI_TC_H: String(targetH), HAKIMI_TC_FPS: String(targetFps) },
  }).catch((err) => {
    // Log only the numeric media error. Compiler diagnostics may contain local paths.
    const code = String(err.stdout || "").trim();
    const suffix = /^-?\d+$/.test(code) ? ` (${code})` : "";
    throw new Error("avfoundation-export-failed" + suffix, { cause: err });
  });
  const dims = readMp4Dimensions(tmpOut);
  if (dims?.width !== targetW || dims?.height !== targetH) throw new Error("avfoundation-size-mismatch");
  return Number(result.stdout.trim()) || targetFps;
}

async function transcodeWithMacAvFoundation(srcPath, tmpOut, targetW, signal) {
  const preset = targetW <= 1360 ? "AVAssetExportPreset1280x720" : "AVAssetExportPreset1920x1080";
  const jxa = `
ObjC.import("Foundation");
ObjC.import("AVFoundation");
function run() {
  var env = $.NSProcessInfo.processInfo.environment;
  var src = ObjC.unwrap(env.objectForKey("HAKIMI_TC_SRC"));
  var out = ObjC.unwrap(env.objectForKey("HAKIMI_TC_OUT"));
  var preset = ObjC.unwrap(env.objectForKey("HAKIMI_TC_PRESET"));
  var asset = $.AVURLAsset.URLAssetWithURLOptions($.NSURL.fileURLWithPath(src), null);
  var exp = $.AVAssetExportSession.exportSessionWithAssetPresetName(asset, preset);
  if (!exp) throw new Error("AVAssetExportSession unavailable");
  exp.outputURL = $.NSURL.fileURLWithPath(out);
  exp.outputFileType = $.AVFileTypeMPEG4;
  exp.shouldOptimizeForNetworkUse = true;
  var done = false;
  var errMsg = "";
  exp.exportAsynchronouslyWithCompletionHandler(function() {
    if (exp.status !== 3) {
      errMsg = exp.error ? ObjC.unwrap(exp.error.localizedDescription) : ("status=" + exp.status);
    }
    done = true;
  });
  var deadline = Date.now() + 170000;
  while (!done && Date.now() < deadline) {
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
  }
  if (!done || errMsg) throw new Error(errMsg || "AVAssetExportSession timeout");
}
`;
  await execFileAsync("/usr/bin/osascript", ["-l", "JavaScript", "-e", jxa], {
    timeout: 180000,
    signal,
    env: {
      ...process.env,
      HAKIMI_TC_SRC: srcPath,
      HAKIMI_TC_OUT: tmpOut,
      HAKIMI_TC_PRESET: preset,
    },
  });
}

export function createWallpaperTranscoder({ cacheDir, onReady, onStateChange, log = () => {}, transcodeRunner = null }) {
  let ffmpegChecked = false;
  let ffmpegPath = "";
  const metaCache = new Map();
  const failedKeys = new Map();
  const cancelEpochs = new Map();
  let runningKey = "";
  let runningWpId = "";
  let runningPromise = null;
  let runningAbortController = null;
  let pendingJob = null;
  let lastStatus = {
    mode: "auto",
    screenW: 0,
    screenH: 0,
    srcW: 0,
    srcH: 0,
    targetW: 0,
    targetH: 0,
    targetFps: 0,
    activeWpId: "",
    ready: false,
    usingAdapted: false,
    transcoding: false,
    engine: "",
    originalBytes: 0,
    cachedBytes: 0,
    error: "",
  };

  function ensureCacheDir() {
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
    } catch {}
  }

  function cleanupOrphanTemps() {
    try {
      if (!fs.existsSync(cacheDir)) return;
      for (const name of fs.readdirSync(cacheDir)) {
        if (name.includes(".tmp-")) {
          try { fs.unlinkSync(path.join(cacheDir, name)); } catch {}
        }
      }
    } catch {}
  }

  function pruneOldCache(keepFile = "") {
    try {
      if (!fs.existsSync(cacheDir)) return;
      const entries = fs.readdirSync(cacheDir)
        .filter((f) => f.endsWith(".mp4") && !f.includes(".tmp-"))
        .map((f) => {
          const full = path.join(cacheDir, f);
          try {
            const st = fs.statSync(full);
            return { full, mtimeMs: st.mtimeMs };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (let i = MAX_CACHE_FILES; i < entries.length; i++) {
        if (entries[i].full === keepFile) continue;
        try { fs.unlinkSync(entries[i].full); } catch {}
      }
    } catch {}
  }

  cleanupOrphanTemps();

  async function ensureFfmpeg() {
    if (!ffmpegChecked) {
      ffmpegChecked = true;
      ffmpegPath = await discoverFfmpegPath();
    }
    return ffmpegPath;
  }

  function getSourceInfoSync(srcPath) {
    try {
      const st = fs.statSync(srcPath);
      if (!st.isFile() || st.size < 1024) return null;
      const key = `${srcPath}|${st.size}|${Math.floor(st.mtimeMs)}`;
      const cached = metaCache.get(key);
      if (cached) return { ...cached, size: st.size, mtimeSec: Math.floor(st.mtimeMs / 1000) };
      const dims = readMp4Dimensions(srcPath);
      const info = {
        width: dims?.width || 0,
        height: dims?.height || 0,
        fps: 30,
        probedFps: false,
      };
      metaCache.set(key, info);
      if (metaCache.size > 32) {
        const firstKey = metaCache.keys().next().value;
        metaCache.delete(firstKey);
      }
      return { ...info, size: st.size, mtimeSec: Math.floor(st.mtimeMs / 1000) };
    } catch {
      return null;
    }
  }

  function cachePathFor({ wpId, srcSize, srcMtimeSec, targetW, targetH, targetFps }) {
    const safeId = String(wpId || "wp").replace(/[^a-z0-9_-]/gi, "_").slice(0, 48);
    return path.join(cacheDir, `${safeId}-${srcSize}-${srcMtimeSec}-${targetW}x${targetH}-${targetFps}fps.mp4`);
  }

  function emitStatus(patch) {
    lastStatus = { ...lastStatus, ...patch };
    try { onStateChange?.(lastStatus); } catch {}
  }

  function getCancelEpoch(wpId) {
    return cancelEpochs.get(wpId) || 0;
  }

  async function runQueuedJob(job) {
    const jobEpoch = getCancelEpoch(job.wpId);
    const ac = new AbortController();
    const isCancelled = () => ac.signal.aborted || getCancelEpoch(job.wpId) !== jobEpoch;

    runningKey = job.cacheKey;
    runningWpId = job.wpId;
    runningAbortController = ac;
    emitStatus({
      activeWpId: job.wpId,
      mode: job.resMode,
      screenW: job.screenW,
      screenH: job.screenH,
      srcW: job.target.srcW,
      srcH: job.target.srcH,
      targetW: job.target.targetW,
      targetH: job.target.targetH,
      targetFps: job.target.targetFps,
      transcoding: true,
      ready: false,
      error: "",
      originalBytes: job.srcInfo.size,
    });

    const tmpOut = `${job.outPath}.tmp-${process.pid}-${Date.now()}.mp4`;
    let taskDoneResolve = null;
    runningPromise = new Promise((resolve) => { taskDoneResolve = resolve; });
    try {
      ensureCacheDir();
      const ff = transcodeRunner ? "" : await ensureFfmpeg();
      if (isCancelled()) return;
      let targetW = job.target.targetW;
      let targetH = job.target.targetH;
      let targetFps = job.target.targetFps;

      // Refine source FPS via ffprobe if available (e.g. preserve 24fps vs cap 60fps -> 30fps)
      if (ff && !job.srcInfo.probedFps) {
        const pInfo = await probeFpsWithFfprobe(ff, job.srcPath);
        if (isCancelled()) return;
        if (pInfo) {
          const refined = computeAdaptiveVideoTarget({
            srcW: pInfo.width || job.srcInfo.width,
            srcH: pInfo.height || job.srcInfo.height,
            srcFps: pInfo.fps,
            screenW: job.screenW,
            screenH: job.screenH,
            resMode: job.resMode,
          });
          const mKey = `${job.srcPath}|${job.srcInfo.size}|${Math.floor(fs.statSync(job.srcPath).mtimeMs)}`;
          metaCache.set(mKey, {
            width: pInfo.width || job.srcInfo.width,
            height: pInfo.height || job.srcInfo.height,
            fps: pInfo.fps,
            probedFps: true,
          });
          targetW = refined.targetW;
          targetH = refined.targetH;
          targetFps = refined.targetFps;
        }
      }

      if (isCancelled()) return;
      let finalOut = cachePathFor({
        wpId: job.wpId,
        srcSize: job.srcInfo.size,
        srcMtimeSec: job.srcInfo.mtimeSec,
        targetW,
        targetH,
        targetFps,
      });

      if (isValidMp4File(finalOut)) {
        if (isCancelled()) return;
        const cachedSt = fs.statSync(finalOut);
        emitStatus({
          transcoding: false,
          ready: true,
          usingAdapted: true,
          targetW,
          targetH,
          targetFps,
          cachedBytes: cachedSt.size,
          error: "",
        });
        if (!isCancelled()) {
          try { onReady?.({ wpId: job.wpId, filePath: finalOut, targetW, targetH, targetFps, cachedBytes: cachedSt.size, originalBytes: job.srcInfo.size }); } catch {}
        }
        return;
      }

      let engine = "";
      if (typeof transcodeRunner === "function") {
        engine = "custom";
        await transcodeRunner({
          wpId: job.wpId,
          srcPath: job.srcPath,
          tmpOut,
          targetW,
          targetH,
          targetFps,
          signal: ac.signal,
        });
      } else if (ff) {
        engine = "ffmpeg";
        log(`Adaptive transcoding ${job.wpId} (${job.target.srcW}x${job.target.srcH} -> ${targetW}x${targetH}@${targetFps}fps, bf=0) via ffmpeg...`);
        await transcodeWithFfmpeg(ff, job.srcPath, tmpOut, targetW, targetH, targetFps, ac.signal);
      } else if (process.platform === "win32") {
        engine = "winrt";
        log(`Adaptive transcoding ${job.wpId} (${job.target.srcW}x${job.target.srcH} -> ${targetW}x${targetH}@${targetFps}fps) via WinRT MediaTranscoder...`);
        await transcodeWithWinRt(job.srcPath, tmpOut, targetW, targetH, targetFps, ac.signal);
      } else if (process.platform === "darwin") {
        engine = "avfoundation";
        log(`Adaptive transcoding ${job.wpId} (${job.target.srcW}x${job.target.srcH} -> ${targetW}x${targetH}) via macOS AVFoundation...`);
        if ((targetW === 1920 && targetH === 1080) || (targetW === 1280 && targetH === 720)) {
          await transcodeWithMacAvFoundation(job.srcPath, tmpOut, targetW, ac.signal);
        } else {
          targetFps = await transcodeMacExact(job.srcPath, tmpOut, targetW, targetH, targetFps, ac.signal);
          finalOut = cachePathFor({ wpId: job.wpId, srcSize: job.srcInfo.size,
            srcMtimeSec: job.srcInfo.mtimeSec, targetW, targetH, targetFps });
        }
      } else {
        throw new Error("no-transcoder-available");
      }

      if (isCancelled()) {
        try { fs.unlinkSync(tmpOut); } catch {}
        return;
      }
      if (!isValidMp4File(tmpOut)) {
        throw new Error("transcode-output-invalid");
      }
      if (isCancelled()) {
        try { fs.unlinkSync(tmpOut); } catch {}
        return;
      }
      fs.renameSync(tmpOut, finalOut);
      if (isCancelled()) {
        try { fs.unlinkSync(finalOut); } catch {}
        return;
      }
      pruneOldCache(finalOut);
      const cachedSt = fs.statSync(finalOut);
      log(
        `Adaptive wallpaper ready: ${path.basename(finalOut)} (${(cachedSt.size / 1048576).toFixed(1)} MB vs ${(job.srcInfo.size / 1048576).toFixed(1)} MB, engine=${engine})`
      );
      emitStatus({
        transcoding: false,
        ready: true,
        usingAdapted: true,
        engine,
        targetW,
        targetH,
        targetFps,
        cachedBytes: cachedSt.size,
        originalBytes: job.srcInfo.size,
        error: "",
      });
      if (!isCancelled()) {
        try {
          onReady?.({
            wpId: job.wpId,
            filePath: finalOut,
            targetW,
            targetH,
            targetFps,
            engine,
            cachedBytes: cachedSt.size,
            originalBytes: job.srcInfo.size,
          });
        } catch {}
      }
    } catch (err) {
      try { fs.unlinkSync(tmpOut); } catch {}
      if (isCancelled()) return;
      const msg = String(err?.message || err || "transcode-failed").slice(0, 140);
      const retryMs = msg === "no-transcoder-available" || msg.startsWith("avfoundation-")
        ? MISSING_ENGINE_RETRY_MS : RETRY_MS;
      failedKeys.set(job.cacheKey, Date.now() + retryMs);
      if (failedKeys.size > MAX_FAILED_KEYS) failedKeys.delete(failedKeys.keys().next().value);
      log(`Adaptive transcode skipped/failed for ${job.wpId}: ${msg}`);
      emitStatus({
        transcoding: false,
        ready: false,
        usingAdapted: false,
        error: msg,
      });
    } finally {
      runningKey = "";
      runningWpId = "";
      runningAbortController = null;
      const done = taskDoneResolve;
      runningPromise = null;
      if (done) done();
      if (pendingJob) {
        const next = pendingJob;
        pendingJob = null;
        runQueuedJob(next).catch(() => {});
      }
    }
  }

  function findExistingAdaptedFile({ wpId, srcInfo, targetW, targetH }) {
    try {
      if (!fs.existsSync(cacheDir)) return "";
      const safeId = String(wpId || "wp").replace(/[^a-z0-9_-]/gi, "_").slice(0, 48);
      const prefix = `${safeId}-${srcInfo.size}-${srcInfo.mtimeSec}-${targetW}x${targetH}-`;
      for (const f of fs.readdirSync(cacheDir)) {
        if (f.startsWith(prefix) && f.endsWith(".mp4") && !f.includes(".tmp-")) {
          const full = path.join(cacheDir, f);
          if (isValidMp4File(full)) return full;
        }
      }
    } catch {}
    return "";
  }

  function resolveVideoForServing({ wpId, srcPath, screenW, screenH, resMode = "auto", triggerBackground = true }) {
    const srcInfo = getSourceInfoSync(srcPath);
    if (!srcInfo) {
      return { filePath: srcPath, adapted: false, pending: false, status: lastStatus };
    }
    const target = computeAdaptiveVideoTarget({
      srcW: srcInfo.width,
      srcH: srcInfo.height,
      srcFps: srcInfo.fps,
      screenW,
      screenH,
      resMode,
    });

    if (!target.needTranscode) {
      lastStatus = {
        ...lastStatus,
        activeWpId: wpId,
        mode: target.mode,
        screenW: Number(screenW) || 0,
        screenH: Number(screenH) || 0,
        srcW: target.srcW,
        srcH: target.srcH,
        targetW: target.targetW,
        targetH: target.targetH,
        targetFps: target.targetFps,
        ready: true,
        usingAdapted: false,
        transcoding: false,
        originalBytes: srcInfo.size,
        cachedBytes: srcInfo.size,
        error: "",
      };
      return { filePath: srcPath, adapted: false, pending: false, target, status: lastStatus };
    }

    const existing = findExistingAdaptedFile({
      wpId,
      srcInfo,
      targetW: target.targetW,
      targetH: target.targetH,
    });
    if (existing) {
      let cachedBytes = srcInfo.size;
      try { cachedBytes = fs.statSync(existing).size; } catch {}
      const fpsMatch = path.basename(existing).match(/-(\d+)fps\.mp4$/);
      const actualFps = fpsMatch ? Number(fpsMatch[1]) : target.targetFps;
      lastStatus = {
        ...lastStatus,
        activeWpId: wpId,
        mode: target.mode,
        screenW: Number(screenW) || 0,
        screenH: Number(screenH) || 0,
        srcW: target.srcW,
        srcH: target.srcH,
        targetW: target.targetW,
        targetH: target.targetH,
        targetFps: actualFps,
        ready: true,
        usingAdapted: true,
        transcoding: false,
        originalBytes: srcInfo.size,
        cachedBytes,
        error: "",
      };
      return { filePath: existing, adapted: true, pending: false, target, status: lastStatus };
    }

    const outPath = cachePathFor({
      wpId,
      srcSize: srcInfo.size,
      srcMtimeSec: srcInfo.mtimeSec,
      targetW: target.targetW,
      targetH: target.targetH,
      targetFps: target.targetFps,
    });
    const cacheKey = `${wpId}|${srcInfo.size}|${srcInfo.mtimeSec}|${target.targetW}x${target.targetH}`;

    if (triggerBackground) {
      const retryAt = failedKeys.get(cacheKey) || 0;
      if (Date.now() >= retryAt && runningKey !== cacheKey) {
        if (retryAt) {
          failedKeys.delete(cacheKey);
          if (!ffmpegPath) ffmpegChecked = false;
        }
        const job = { cacheKey, wpId, srcPath, srcInfo, screenW, screenH, resMode: target.mode, target, outPath };
        if (runningKey) {
          pendingJob = job;
        } else {
          runQueuedJob(job).catch(() => {});
        }
      }
    }

    lastStatus = {
      ...lastStatus,
      activeWpId: wpId,
      mode: target.mode,
      screenW: Number(screenW) || 0,
      screenH: Number(screenH) || 0,
      srcW: target.srcW,
      srcH: target.srcH,
      targetW: target.targetW,
      targetH: target.targetH,
      targetFps: target.targetFps,
      ready: false,
      usingAdapted: false,
      transcoding: runningKey === cacheKey || Boolean(pendingJob && pendingJob.cacheKey === cacheKey),
      originalBytes: srcInfo.size,
      cachedBytes: 0,
    };

    return { filePath: srcPath, adapted: false, pending: lastStatus.transcoding, target, status: lastStatus };
  }

  function getCachedBytesForWallpaper(wpId) {
    let total = 0;
    try {
      if (!fs.existsSync(cacheDir)) return 0;
      const safeId = String(wpId || "wp").replace(/[^a-z0-9_-]/gi, "_").slice(0, 48);
      const prefix = `${safeId}-`;
      for (const f of fs.readdirSync(cacheDir)) {
        if (!f.startsWith(prefix)) continue;
        try {
          const st = fs.statSync(path.join(cacheDir, f));
          if (st.isFile()) total += st.size;
        } catch {}
      }
    } catch {}
    return total;
  }

  async function purgeForWallpaper(wpId, { waitMs = 2000 } = {}) {
    let removedCount = 0;
    let freedBytes = 0;
    const errors = [];
    try {
      // Bump generation token immediately so any active/in-flight job for wpId aborts before rename or onReady
      cancelEpochs.set(wpId, getCancelEpoch(wpId) + 1);
      if (pendingJob && pendingJob.wpId === wpId) pendingJob = null;
      if (runningWpId === wpId) {
        try { runningAbortController?.abort(); } catch {}
        const waitPromise = runningPromise;
        if (waitPromise) {
          await Promise.race([
            waitPromise.catch(() => {}),
            new Promise((r) => setTimeout(r, Math.max(100, Number(waitMs) || 2000))),
          ]);
        }
      }
      for (const k of Array.from(failedKeys.keys())) {
        if (k.startsWith(`${wpId}|`)) failedKeys.delete(k);
      }
      if (fs.existsSync(cacheDir)) {
        const safeId = String(wpId || "wp").replace(/[^a-z0-9_-]/gi, "_").slice(0, 48);
        const prefix = `${safeId}-`;
        for (const f of fs.readdirSync(cacheDir)) {
          if (!f.startsWith(prefix)) continue;
          const full = path.join(cacheDir, f);
          try {
            const st = fs.statSync(full);
            if (!st.isFile()) continue;
            fs.unlinkSync(full);
            removedCount += 1;
            freedBytes += st.size;
          } catch (err) {
            if (err?.code !== "ENOENT") errors.push(String(err?.message || err));
          }
        }
      }
      if (lastStatus.activeWpId === wpId) {
        lastStatus = {
          ...lastStatus,
          ready: false,
          usingAdapted: false,
          transcoding: false,
          cachedBytes: 0,
        };
      }
    } catch (err) {
      errors.push(String(err?.message || err));
    }
    return { removedCount, freedBytes, errors };
  }

  return {
    resolveVideoForServing,
    getStatus: () => ({ ...lastStatus }),
    ensureFfmpeg,
    clearFailures: () => {
      failedKeys.clear();
      if (!ffmpegPath) ffmpegChecked = false;
    },
    getCachedBytesForWallpaper,
    purgeForWallpaper,
  };
}
