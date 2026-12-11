import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import https from "node:https";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const DEFAULT_REPO = "hillarybeasley8876-dot/antigravity-hakimi-theme";
export const DEFAULT_BRANCH = "main";
export const DEFAULT_ZIP_URL = `https://github.com/${DEFAULT_REPO}/archive/refs/heads/${DEFAULT_BRANCH}.zip`;
export const DEFAULT_VERSION_API_URL = `https://api.github.com/repos/${DEFAULT_REPO}/contents/gemini-loop/version.json?ref=${DEFAULT_BRANCH}`;
export const DEFAULT_VERSION_JSON_URL = `https://raw.githubusercontent.com/${DEFAULT_REPO}/${DEFAULT_BRANCH}/gemini-loop/version.json`;
export const DEFAULT_COMPANION_RAW_URL = `https://raw.githubusercontent.com/${DEFAULT_REPO}/${DEFAULT_BRANCH}/gemini-loop/loop-companion.mjs`;

const ALLOWED_ZIP_HOST_RE = /^(?:github\.com|codeload\.github\.com|raw\.githubusercontent\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com|github-releases\.githubusercontent\.com|127\.0\.0\.1|localhost)$/i;

export function compareVersions(a, b) {
  const pa = String(a || "0")
    .trim()
    .replace(/^[vV]/, "")
    .split(".")
    .map((s) => {
      const m = s.match(/\d+/);
      return m ? parseInt(m[0], 10) : 0;
    });
  const pb = String(b || "0")
    .trim()
    .replace(/^[vV]/, "")
    .split(".")
    .map((s) => {
      const m = s.match(/\d+/);
      return m ? parseInt(m[0], 10) : 0;
    });
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

export function isAllowedArchiveUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol === "https:") {
      if (u.hostname === "github.com" || u.hostname === "raw.githubusercontent.com" || u.hostname === "codeload.github.com") {
        return u.pathname.startsWith(`/${DEFAULT_REPO}/`);
      }
      return ALLOWED_ZIP_HOST_RE.test(u.hostname);
    }
    if (u.protocol === "http:") {
      return u.hostname === "127.0.0.1" || u.hostname === "localhost";
    }
    return false;
  } catch {
    return false;
  }
}

export function readLocalVersionMeta(versionJsonPath, fallbackVersion = "10.52") {
  let meta = {
    version: fallbackVersion,
    repo: DEFAULT_REPO,
    branch: DEFAULT_BRANCH,
    zipUrl: DEFAULT_ZIP_URL,
    notes: {},
  };
  try {
    if (versionJsonPath && fs.existsSync(versionJsonPath)) {
      const parsed = JSON.parse(fs.readFileSync(versionJsonPath, "utf8"));
      if (parsed && typeof parsed === "object") {
        meta = { ...meta, ...parsed };
      }
    }
  } catch {}
  return meta;
}

function requestWithRedirects(urlStr, opts = {}, redirectsLeft = 8) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (err) {
      reject(err);
      return;
    }
    const lib = parsed.protocol === "http:" ? http : https;
    const timeoutMs = Number(opts.timeoutMs) || 15000;
    const req = lib.get(
      parsed,
      {
        headers: {
          "User-Agent": opts.userAgent || "antigravity-hakimi-theme-updater",
          Accept: opts.accept || "*/*",
          "Cache-Control": "no-cache",
        },
      },
      (res) => {
        const code = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error("Too many redirects while contacting update server"));
            return;
          }
          const nextUrl = new URL(res.headers.location, urlStr).toString();
          if (typeof opts.validateRedirect === "function" && !opts.validateRedirect(nextUrl)) {
            reject(new Error(`Blocked redirect to untrusted URL: ${nextUrl}`));
            return;
          }
          requestWithRedirects(nextUrl, opts, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        resolve(res);
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Request timeout (${timeoutMs}ms)`));
    });
    req.on("error", reject);
  });
}

export async function httpFetchText(urlStr, opts = {}) {
  const res = await requestWithRedirects(urlStr, { ...opts, timeoutMs: opts.timeoutMs || 12000 });
  if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
    res.resume();
    throw new Error(`HTTP ${res.statusCode} for ${urlStr}`);
  }
  const maxBytes = Number(opts.maxBytes) || 2 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    res.on("data", (c) => {
      total += c.length;
      if (total > maxBytes) {
        res.destroy(new Error("Response exceeded maximum allowed size"));
        return;
      }
      chunks.push(c);
    });
    res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    res.on("error", reject);
  });
}

export async function httpDownloadFile(urlStr, destPath, opts = {}) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const res = await requestWithRedirects(urlStr, {
    ...opts,
    timeoutMs: opts.timeoutMs || 25000,
    validateRedirect: opts.validateRedirect || isAllowedArchiveUrl,
  });
  if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
    res.resume();
    throw new Error(`HTTP ${res.statusCode} downloading archive`);
  }
  const totalBytes = Number(res.headers["content-length"] || 0);
  const maxBytes = Number(opts.maxBytes) || 260 * 1024 * 1024;
  const stallTimeoutMs = Number(opts.stallTimeoutMs) || 25000;
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
  return new Promise((resolve, reject) => {
    let received = 0;
    let lastEmitAt = 0;
    let lastDataAt = Date.now();
    const out = fs.createWriteStream(destPath);
    let settled = false;
    let resEnded = false;
    const stallCheck = setInterval(() => {
      if (settled) return;
      if (Date.now() - lastDataAt > stallTimeoutMs) {
        const err = new Error(`Download stalled for ${Math.round(stallTimeoutMs / 1000)}s (${(received / 1048576).toFixed(1)} MB received)`);
        try { res.destroy(err); } catch {}
        fail(err);
      }
    }, 3000);
    const cleanup = () => {
      clearInterval(stallCheck);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      try { res.destroy(); } catch {}
      try { out.destroy(); } catch {}
      try { if (fs.existsSync(destPath)) fs.unlinkSync(destPath); } catch {}
      reject(err);
    };
    res.on("data", (chunk) => {
      lastDataAt = Date.now();
      received += chunk.length;
      if (received > maxBytes) {
        fail(new Error("Archive exceeds maximum size limit"));
        return;
      }
      if (onProgress) {
        const now = Date.now();
        if (now - lastEmitAt >= 120) {
          lastEmitAt = now;
          const pct = totalBytes > 0 ? Math.min(99, Math.round((received / totalBytes) * 100)) : null;
          onProgress({ received, total: totalBytes, pct });
        }
      }
    });
    res.on("end", () => {
      resEnded = true;
    });
    res.on("aborted", () => {
      fail(new Error("Download connection aborted mid-stream"));
    });
    res.on("close", () => {
      if (!settled && !resEnded && !res.complete) {
        fail(new Error("Download stream closed prematurely"));
      }
    });
    res.on("error", fail);
    out.on("error", fail);
    out.on("finish", () => {
      if (settled) return;
      if (totalBytes > 0 && received < totalBytes) {
        fail(new Error(`Incomplete archive: ${received}/${totalBytes} bytes`));
        return;
      }
      if (received < 1024) {
        fail(new Error(`Archive too small (${received} bytes)`));
        return;
      }
      settled = true;
      cleanup();
      if (onProgress) onProgress({ received, total: totalBytes || received, pct: 100 });
      resolve({ destPath, bytes: received });
    });
    res.pipe(out);
  });
}

export async function checkRemoteVersion({
  currentVersion,
  versionApiUrl = DEFAULT_VERSION_API_URL,
  versionJsonUrl = DEFAULT_VERSION_JSON_URL,
  companionRawUrl = DEFAULT_COMPANION_RAW_URL,
  defaultZipUrl = DEFAULT_ZIP_URL,
  userAgent,
} = {}) {
  const bust = `t=${Date.now()}`;
  const sep = (u) => (u.includes("?") ? "&" : "?");
  let remoteVersion = "";
  let zipUrl = defaultZipUrl;
  let releaseZipUrl = "";
  let codeZipUrl = "";
  let notes = {};
  let updatedAt = "";

  const tryVersionJson = async (url, acceptHeader) => {
    const raw = await httpFetchText(url, { accept: acceptHeader, userAgent });
    const j = JSON.parse(raw);
    if (j && typeof j.version === "string" && j.version.trim()) {
      remoteVersion = j.version.trim().replace(/^[vV]/, "");
      if (typeof j.zipUrl === "string" && isAllowedArchiveUrl(j.zipUrl)) {
        zipUrl = j.zipUrl.trim();
      }
      if (typeof j.releaseZipUrl === "string" && isAllowedArchiveUrl(j.releaseZipUrl)) {
        releaseZipUrl = j.releaseZipUrl.trim();
      }
      if (typeof j.codeZipUrl === "string" && isAllowedArchiveUrl(j.codeZipUrl)) {
        codeZipUrl = j.codeZipUrl.trim();
      }
      if (j.notes && typeof j.notes === "object") notes = j.notes;
      if (typeof j.updatedAt === "string") updatedAt = j.updatedAt;
      return true;
    }
    return false;
  };

  try {
    // Prefer GitHub Contents API first (no 5-min raw Fastly CDN staleness)
    await tryVersionJson(versionApiUrl, "application/vnd.github.raw+json");
  } catch {}

  if (!remoteVersion) {
    try {
      await tryVersionJson(`${versionJsonUrl}${sep(versionJsonUrl)}${bust}`, "application/json");
    } catch {
      // Fallback to parsing VERSION directly from loop-companion.mjs on branch main
    }
  }

  if (!remoteVersion) {
    const jsText = await httpFetchText(`${companionRawUrl}${sep(companionRawUrl)}${bust}`, { userAgent });
    const m = jsText.match(/const\s+VERSION\s*=\s*"([^"]+)"/);
    if (!m || !m[1]) {
      throw new Error("Could not determine remote version");
    }
    remoteVersion = m[1].trim().replace(/^[vV]/, "");
  }

  const hasUpdate = compareVersions(remoteVersion, currentVersion) > 0;
  return {
    currentVersion: String(currentVersion || "0"),
    remoteVersion,
    hasUpdate,
    zipUrl,
    releaseZipUrl,
    codeZipUrl,
    notes,
    updatedAt,
    checkedAt: Date.now(),
  };
}

export async function extractZipArchive(zipPath, extractDir) {
  fs.mkdirSync(extractDir, { recursive: true });
  const platform = process.platform;
  const attempts =
    platform === "win32"
      ? [
          [
            "powershell.exe",
            [
              "-NoProfile",
              "-NonInteractive",
              "-ExecutionPolicy",
              "Bypass",
              "-Command",
              `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
            ],
          ],
          ["tar.exe", ["-xf", zipPath, "-C", extractDir]],
        ]
      : [
          ["/usr/bin/unzip", ["-o", "-q", zipPath, "-d", extractDir]],
          ["unzip", ["-o", "-q", zipPath, "-d", extractDir]],
          ["/usr/bin/tar", ["-xf", zipPath, "-C", extractDir]],
          ["tar", ["-xf", zipPath, "-C", extractDir]],
        ];

  let lastErr = null;
  for (const [cmd, args] of attempts) {
    try {
      await execFileAsync(cmd, args, { windowsHide: true, timeout: 60000 });
      return extractDir;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("No archive extractor available");
}

export function findExtractedPackageRoot(extractDir) {
  const isPkgRoot = (dir) =>
    fs.existsSync(path.join(dir, "gemini-loop", "loop-companion.mjs")) ||
    fs.existsSync(path.join(dir, "loop-companion.mjs"));

  if (isPkgRoot(extractDir)) return extractDir;
  const entries = fs.readdirSync(extractDir, { withFileTypes: true });
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const sub = path.join(extractDir, ent.name);
    if (isPkgRoot(sub)) return sub;
  }
  throw new Error("Invalid update archive: loop-companion.mjs not found inside archive");
}

export function shouldPreserveRelPath(relPosix, destPath, preserveCustomWallpaper) {
  if (!relPosix) return true;
  if (relPosix === ".git" || relPosix.startsWith(".git/")) return true;
  if (relPosix === "node_modules" || relPosix.startsWith("node_modules/")) return true;
  const base = path.posix.basename(relPosix);
  if (base === ".DS_Store" || base === "Thumbs.db") return true;
  if (base === "prefs.json" || relPosix === "gemini-loop/prefs.json") return true;
  if (base.endsWith(".log") || base.endsWith(".pid") || base.startsWith("__update_")) {
    return true;
  }
  if (
    preserveCustomWallpaper &&
    (relPosix === "themes/custom/bg.mp4" || relPosix === "themes/custom/bg.jpg") &&
    fs.existsSync(destPath)
  ) {
    return true;
  }
  return false;
}

export function copyTreeSafe(srcRoot, destRoot, { preserveCustomWallpaper = false } = {}) {
  const stats = { copied: 0, skipped: 0, copiedFiles: [], skippedFiles: [] };

  const walk = (curSrc, relDir) => {
    const entries = fs.readdirSync(curSrc, { withFileTypes: true });
    for (const ent of entries) {
      const relPosix = relDir ? `${relDir}/${ent.name}` : ent.name;
      const srcPath = path.join(curSrc, ent.name);
      const destPath = path.join(destRoot, relPosix.split("/").join(path.sep));
      if (shouldPreserveRelPath(relPosix, destPath, preserveCustomWallpaper)) {
        stats.skipped += 1;
        stats.skippedFiles.push(relPosix);
        continue;
      }
      if (ent.isDirectory()) {
        fs.mkdirSync(destPath, { recursive: true });
        walk(srcPath, relPosix);
      } else if (ent.isFile()) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        const tmpDest = `${destPath}.tmp-${process.pid}`;
        try {
          fs.copyFileSync(srcPath, tmpDest);
          fs.renameSync(tmpDest, destPath);
        } catch {
          try { if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest); } catch {}
          fs.copyFileSync(srcPath, destPath);
        }
        stats.copied += 1;
        stats.copiedFiles.push(relPosix);
      }
    }
  };

  walk(srcRoot, "");
  return stats;
}

export async function applyUpdateFromUrl({
  zipUrl,
  codeZipUrl = "",
  fallbackZipUrl = "",
  targetRoot,
  preserveCustomWallpaper = false,
  versionJsonPath,
  onStage,
  userAgent,
} = {}) {
  const hasLocalHeavyAssets =
    Boolean(targetRoot) &&
    fs.existsSync(path.join(targetRoot, "gemini-loop", "sheets", "manifest.json")) &&
    fs.existsSync(path.join(targetRoot, "themes", "custom", "bg.jpg"));

  // Build deduplicated ordered candidate list:
  // If user already has local heavy assets (144MB video+sprites), prefer ~300KB codeZipUrl first for <1s updates!
  const candidates = [];
  const pushCandidate = (u) => {
    if (typeof u === "string" && u.trim() && isAllowedArchiveUrl(u.trim()) && !candidates.includes(u.trim())) {
      candidates.push(u.trim());
    }
  };
  if (hasLocalHeavyAssets) pushCandidate(codeZipUrl);
  pushCandidate(zipUrl);
  pushCandidate(fallbackZipUrl);
  if (candidates.length === 0) {
    throw new Error(`Blocked untrusted update URL: ${zipUrl}`);
  }
  const emit = (patch) => {
    if (typeof onStage === "function") onStage(patch);
  };

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hakimi-update-"));
  const zipPath = path.join(workDir, "update.zip");
  const extractDir = path.join(workDir, "extracted");

  try {
    emit({ stage: "downloading", progressPct: 5, downloadedBytes: 0, totalBytes: 0 });
    const dlOpts = {
      userAgent,
      stallTimeoutMs: 25000,
      onProgress: ({ pct, received, total }) => {
        // Never freeze at a hardcoded percentage when chunked transfer omits Content-Length!
        const estPct =
          typeof pct === "number"
            ? Math.max(5, Math.min(68, Math.round(5 + pct * 0.63)))
            : Math.max(6, Math.min(66, Math.round(5 + 61 * (1 - Math.exp(-received / (75 * 1024 * 1024))))));
        emit({ stage: "downloading", progressPct: estPct, downloadedBytes: received, totalBytes: total });
      },
    };

    let lastDownloadErr = null;
    let downloadedOk = false;
    for (let ci = 0; ci < candidates.length && !downloadedOk; ci++) {
      const url = candidates[ci];
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
          emit({ stage: "downloading", progressPct: 5, downloadedBytes: 0, totalBytes: 0 });
          await httpDownloadFile(url, zipPath, dlOpts);
          downloadedOk = true;
          break;
        } catch (err) {
          lastDownloadErr = err;
          try { if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath); } catch {}
          if (attempt < 2) await new Promise((r) => setTimeout(r, 800));
        }
      }
    }
    if (!downloadedOk) {
      throw lastDownloadErr || new Error("Update archive download failed");
    }

    emit({ stage: "extracting", progressPct: 72 });
    await extractZipArchive(zipPath, extractDir);

    const pkgRoot = findExtractedPackageRoot(extractDir);
    const hasNestedCompanion = fs.existsSync(path.join(pkgRoot, "gemini-loop", "loop-companion.mjs"));
    const copySrc = hasNestedCompanion ? pkgRoot : pkgRoot;
    const copyDest = hasNestedCompanion ? targetRoot : path.join(targetRoot, "gemini-loop");

    emit({ stage: "overwriting", progressPct: 86 });
    const copyStats = copyTreeSafe(copySrc, copyDest, { preserveCustomWallpaper });
    const newMeta = readLocalVersionMeta(versionJsonPath || path.join(targetRoot, "gemini-loop", "version.json"), "");

    return {
      ok: true,
      copyStats,
      installedVersion: newMeta.version || "",
    };
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}
