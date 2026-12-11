import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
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

export function readLocalVersionMeta(versionJsonPath, fallbackVersion = "10.69") {
  let meta = {
    version: fallbackVersion,
    repo: DEFAULT_REPO,
    branch: DEFAULT_BRANCH,
    zipUrl: DEFAULT_ZIP_URL,
    releaseZipUrl: "",
    codeZipUrl: "",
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
  const maxBytes = Number(opts.maxBytes) || 4 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(val);
    };
    res.on("data", (c) => {
      total += c.length;
      if (total > maxBytes) {
        res.destroy(new Error("Response exceeded maximum allowed size"));
        return;
      }
      chunks.push(c);
    });
    res.on("aborted", () => done(new Error("Response aborted by remote server")));
    res.on("close", () => {
      if (!settled && !res.complete) done(new Error("Connection closed before response completed"));
    });
    res.on("end", () => done(null, Buffer.concat(chunks).toString("utf8")));
    res.on("error", (err) => done(err));
  });
}

export async function httpDownloadFile(urlStr, destPath, opts = {}) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const res = await requestWithRedirects(urlStr, {
    ...opts,
    timeoutMs: opts.timeoutMs || 35000,
    validateRedirect: opts.validateRedirect || isAllowedArchiveUrl,
  });
  if ((res.statusCode || 0) < 200 || (res.statusCode || 0) >= 300) {
    res.resume();
    throw new Error(`HTTP ${res.statusCode} downloading archive`);
  }
  const totalBytes = Number(res.headers["content-length"] || 0);
  const maxBytes = Number(opts.maxBytes) || 260 * 1024 * 1024;
  const minBytes = Number(opts.minBytes) || 0;
  const idleTimeoutMs = Number(opts.stallTimeoutMs || opts.idleTimeoutMs) || 25000;
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : null;
  return new Promise((resolve, reject) => {
    let received = 0;
    let lastEmitAt = 0;
    const out = fs.createWriteStream(destPath);
    let settled = false;
    let idleTimer = null;
    const clearIdle = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearIdle();
      try { res.destroy(); } catch {}
      try { out.destroy(); } catch {}
      try { if (fs.existsSync(destPath)) fs.unlinkSync(destPath); } catch {}
      reject(err);
    };
    const armIdle = () => {
      clearIdle();
      idleTimer = setTimeout(() => {
        fail(new Error(`Download stalled for ${Math.round(idleTimeoutMs / 1000)}s (received ${(received / 1048576).toFixed(1)} MB)`));
      }, idleTimeoutMs);
    };
    armIdle();

    res.on("data", (chunk) => {
      received += chunk.length;
      armIdle();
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
    res.on("aborted", () => fail(new Error(`Download aborted by server at ${(received / 1048576).toFixed(1)} MB`)));
    res.on("close", () => {
      if (!settled && !res.complete) {
        fail(new Error(`Connection closed early at ${(received / 1048576).toFixed(1)} MB`));
      }
    });
    res.on("error", fail);
    out.on("error", fail);
    out.on("finish", () => {
      if (settled) return;
      clearIdle();
      if (!res.complete || (totalBytes > 0 && received < totalBytes)) {
        fail(new Error(`Incomplete download (${received}/${totalBytes || "?"} bytes)`));
        return;
      }
      if (minBytes > 0 && received < minBytes) {
        fail(new Error(`Downloaded file too small (${received} bytes)`));
        return;
      }
      settled = true;
      if (onProgress) onProgress({ received, total: totalBytes || received, pct: 100 });
      resolve({ destPath, bytes: received });
    });
    res.pipe(out);
  });
}

function estimateChunkedProgressPct(receivedBytes) {
  // Smooth asymptotic 6% -> 66% progress when GitHub codeload omits Content-Length
  const est = 1 - Math.exp(-Math.max(0, Number(receivedBytes) || 0) / (58 * 1024 * 1024));
  return Math.max(6, Math.min(66, Math.round(6 + est * 60)));
}

function computeGitBlobShaFromBuffer(buf) {
  return crypto
    .createHash("sha1")
    .update(`blob ${buf.length}\0`)
    .update(buf)
    .digest("hex");
}

function localFileMatchesGitSha(filePath, targetSha) {
  try {
    const buf = fs.readFileSync(filePath);
    if (computeGitBlobShaFromBuffer(buf) === targetSha) return true;
    // On Windows with core.autocrlf=true, text files may differ only by CRLF vs LF
    if (buf.length < 4 * 1024 * 1024 && buf.includes(0x0d) && !buf.includes(0x00)) {
      const lfBuf = Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
      if (computeGitBlobShaFromBuffer(lfBuf) === targetSha) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function encodePosixRelPath(relPosix) {
  return relPosix
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

async function tryFastDeltaSync({
  repo = DEFAULT_REPO,
  branch = DEFAULT_BRANCH,
  targetRoot,
  workDir,
  preserveCustomWallpaper = false,
  onProgress,
  userAgent,
}) {
  if (repo !== DEFAULT_REPO) return null;
  // Only use delta sync when the local directory already has the heavy media baseline
  const hasBaseline =
    fs.existsSync(path.join(targetRoot, "gemini-loop", "sheets", "manifest.json")) &&
    fs.existsSync(path.join(targetRoot, "themes", "custom", "bg.mp4"));
  if (!hasBaseline) return null;

  const refJson = JSON.parse(
    await httpFetchText(`https://api.github.com/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, {
      accept: "application/vnd.github+json",
      userAgent,
      timeoutMs: 10000,
    })
  );
  const commitSha = refJson?.object?.sha;
  if (!commitSha || !/^[0-9a-f]{40}$/i.test(commitSha)) return null;

  const treeJson = JSON.parse(
    await httpFetchText(`https://api.github.com/repos/${repo}/git/trees/${commitSha}?recursive=1`, {
      accept: "application/vnd.github+json",
      userAgent,
      timeoutMs: 12000,
    })
  );
  if (!treeJson || treeJson.truncated || !Array.isArray(treeJson.tree)) return null;

  const changed = [];
  for (const item of treeJson.tree) {
    if (!item || item.type !== "blob" || typeof item.path !== "string" || !item.sha) continue;
    const relPosix = item.path.replace(/^\/+/, "");
    const destPath = path.join(targetRoot, relPosix.split("/").join(path.sep));
    if (shouldPreserveRelPath(relPosix, destPath, preserveCustomWallpaper)) continue;
    if (!fs.existsSync(destPath) || !localFileMatchesGitSha(destPath, item.sha)) {
      changed.push({ relPosix, sha: item.sha, size: Number(item.size) || 0 });
    }
  }

  // If too many files changed (e.g. major asset overhaul), let zip archive handle it
  if (changed.length > 48) return null;

  const deltaRoot = path.join(workDir, "delta");
  fs.mkdirSync(deltaRoot, { recursive: true });
  const totalBytes = changed.reduce((acc, f) => acc + Math.max(1, f.size), 0);

  if (changed.length === 0) {
    if (typeof onProgress === "function") {
      onProgress({ received: 0, total: 0, pct: 82, changedCount: 0, doneCount: 0 });
    }
    return { srcRoot: deltaRoot, changedCount: 0, totalBytes: 0, commitSha };
  }

  let completedBytes = 0;
  const inFlightBytes = new Map();
  let doneCount = 0;
  let lastEmitAt = 0;

  const emitDeltaProgress = (force = false) => {
    if (typeof onProgress !== "function") return;
    const now = Date.now();
    if (!force && now - lastEmitAt < 100) return;
    lastEmitAt = now;
    let activeBytes = 0;
    for (const v of inFlightBytes.values()) activeBytes += v;
    const received = Math.min(totalBytes, completedBytes + activeBytes);
    const ratio = totalBytes > 0 ? received / totalBytes : doneCount / Math.max(1, changed.length);
    const pct = Math.max(8, Math.min(82, Math.round(8 + ratio * 74)));
    onProgress({ received, total: totalBytes, pct, changedCount: changed.length, doneCount });
  };

  emitDeltaProgress(true);

  let cursor = 0;
  const concurrency = Math.min(3, changed.length);
  const worker = async () => {
    while (cursor < changed.length) {
      const idx = cursor++;
      const item = changed[idx];
      const rawUrl = `https://raw.githubusercontent.com/${repo}/${commitSha}/${encodePosixRelPath(item.relPosix)}`;
      const stagePath = path.join(deltaRoot, item.relPosix.split("/").join(path.sep));
      inFlightBytes.set(idx, 0);
      await httpDownloadFile(rawUrl, stagePath, {
        userAgent,
        timeoutMs: 25000,
        idleTimeoutMs: 25000,
        validateRedirect: isAllowedArchiveUrl,
        onProgress: ({ received }) => {
          inFlightBytes.set(idx, received);
          emitDeltaProgress(false);
        },
      });
      inFlightBytes.delete(idx);
      completedBytes += Math.max(1, item.size || fs.statSync(stagePath).size);
      doneCount += 1;
      emitDeltaProgress(true);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { srcRoot: deltaRoot, changedCount: changed.length, totalBytes, commitSha };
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
  if (base === "prefs.json" || base === "prefs.json.bak" || relPosix === "gemini-loop/prefs.json") return true;
  if (base === "floating-pet-win.exe" || relPosix === "gemini-loop/floating-pet-win.exe") return true;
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
  repo = DEFAULT_REPO,
  branch = DEFAULT_BRANCH,
  targetRoot,
  preserveCustomWallpaper = false,
  versionJsonPath,
  onStage,
  userAgent,
} = {}) {
  const hasLocalHeavyAssets =
    Boolean(targetRoot) &&
    fs.existsSync(path.join(targetRoot, "gemini-loop", "sheets", "manifest.json")) &&
    fs.existsSync(path.join(targetRoot, "themes", "custom", "bg.mp4")) &&
    fs.existsSync(path.join(targetRoot, "themes", "custom", "bg.jpg"));

  const validCodeZip =
    hasLocalHeavyAssets && typeof codeZipUrl === "string" && codeZipUrl.trim() && isAllowedArchiveUrl(codeZipUrl.trim())
      ? codeZipUrl.trim()
      : "";
  const fullCandidates = [];
  const pushFull = (u, methodName) => {
    const clean = typeof u === "string" ? u.trim() : "";
    if (clean && isAllowedArchiveUrl(clean) && !fullCandidates.some((c) => c.url === clean)) {
      fullCandidates.push({ url: clean, method: methodName });
    }
  };
  pushFull(zipUrl, fallbackZipUrl && zipUrl !== fallbackZipUrl ? "release-zip" : "branch-zip");
  pushFull(fallbackZipUrl, "branch-zip");
  if (!validCodeZip && fullCandidates.length === 0) {
    throw new Error(`Blocked untrusted update URL: ${zipUrl}`);
  }

  const emit = (patch) => {
    if (typeof onStage === "function") onStage(patch);
  };

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hakimi-update-"));
  const zipPath = path.join(workDir, "update.zip");
  const extractDir = path.join(workDir, "extracted");

  const downloadZipWithRetries = async (url, mName, attempts = 2) => {
    let lastErr = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
        emit({ stage: "downloading", progressPct: 5, downloadedBytes: 0, totalBytes: 0, updateMethod: mName });
        await httpDownloadFile(url, zipPath, {
          userAgent,
          stallTimeoutMs: 25000,
          minBytes: 1024,
          onProgress: ({ pct, received, total }) => {
            const mapped =
              typeof pct === "number"
                ? Math.max(5, Math.min(68, Math.round(5 + pct * 0.63)))
                : estimateChunkedProgressPct(received);
            emit({
              stage: "downloading",
              progressPct: mapped,
              downloadedBytes: received,
              totalBytes: total,
              updateMethod: mName,
            });
          },
        });
        return true;
      } catch (err) {
        lastErr = err;
        try { if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath); } catch {}
        if (attempt < attempts) await new Promise((r) => setTimeout(r, 800));
      }
    }
    throw lastErr || new Error(`Failed to download ${mName}`);
  };

  try {
    emit({ stage: "downloading", progressPct: 5, downloadedBytes: 0, totalBytes: 0, updateMethod: "" });

    let copySrc = "";
    let copyDest = targetRoot;
    let method = "";
    let deltaResult = null;
    let extractedZip = false;
    let lastErr = null;

    // Strategy 1: ~900KB code-only release zip (<1s, exact Content-Length) when heavy media already exists locally
    if (validCodeZip) {
      try {
        await downloadZipWithRetries(validCodeZip, "code-zip", 2);
        emit({ stage: "extracting", progressPct: 72, updateMethod: "code-zip" });
        await extractZipArchive(zipPath, extractDir);
        const pkgRoot = findExtractedPackageRoot(extractDir);
        const hasNestedCompanion = fs.existsSync(path.join(pkgRoot, "gemini-loop", "loop-companion.mjs"));
        copySrc = pkgRoot;
        copyDest = hasNestedCompanion ? targetRoot : path.join(targetRoot, "gemini-loop");
        method = "code-zip";
        extractedZip = true;
      } catch (err) {
        lastErr = err;
        try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch {}
      }
    }

    // Strategy 2: Fast SHA-compared GitHub Tree delta sync (when codeZipUrl is missing/404)
    if (!extractedZip && hasLocalHeavyAssets) {
      try {
        deltaResult = await tryFastDeltaSync({
          repo,
          branch,
          targetRoot,
          workDir,
          preserveCustomWallpaper,
          userAgent,
          onProgress: ({ pct, received, total, changedCount }) => {
            emit({
              stage: "downloading",
              progressPct: pct,
              downloadedBytes: received,
              totalBytes: total,
              changedFiles: changedCount,
              updateMethod: "delta",
            });
          },
        });
        if (deltaResult) {
          copySrc = deltaResult.srcRoot;
          copyDest = targetRoot;
          method = "delta";
        }
      } catch (err) {
        lastErr = err;
        deltaResult = null;
      }
    }

    // Strategy 3 & 4: Full release zip -> branch archive zip (with smooth byte-estimated progress, never stuck at 36%)
    if (!extractedZip && !deltaResult) {
      let okFull = false;
      for (const cand of fullCandidates) {
        try {
          await downloadZipWithRetries(cand.url, cand.method, 2);
          emit({ stage: "extracting", progressPct: 72, updateMethod: cand.method });
          await extractZipArchive(zipPath, extractDir);
          const pkgRoot = findExtractedPackageRoot(extractDir);
          const hasNestedCompanion = fs.existsSync(path.join(pkgRoot, "gemini-loop", "loop-companion.mjs"));
          copySrc = pkgRoot;
          copyDest = hasNestedCompanion ? targetRoot : path.join(targetRoot, "gemini-loop");
          method = cand.method;
          okFull = true;
          break;
        } catch (err) {
          lastErr = err;
          try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch {}
        }
      }
      if (!okFull) {
        throw lastErr || new Error("Update archive download failed");
      }
    }

    emit({ stage: "overwriting", progressPct: 86, updateMethod: method });
    const copyStats = copyTreeSafe(copySrc, copyDest, { preserveCustomWallpaper });
    const newMeta = readLocalVersionMeta(versionJsonPath || path.join(targetRoot, "gemini-loop", "version.json"), "");

    return {
      ok: true,
      copyStats,
      method,
      changedCount: deltaResult ? deltaResult.changedCount : copyStats.copied,
      installedVersion: newMeta.version || "",
    };
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}
