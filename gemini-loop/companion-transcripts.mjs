import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const WSL_DISTRO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const WSL_USER_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
const DEFAULT_WSL_UNC_PREFIXES = ["\\\\wsl.localhost", "\\\\wsl$"];

export function isUncPath(filePath) {
  return typeof filePath === "string" && filePath.startsWith("\\\\");
}

export function sanitizeWslDistroName(raw) {
  const s = String(raw || "").trim();
  if (!s || s.includes("..") || !WSL_DISTRO_RE.test(s)) return "";
  return s;
}

export function sanitizeWslUserName(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "." || s === ".." || s.includes("..") || !WSL_USER_RE.test(s)) return "";
  return s;
}

export function parseWslStateJson(rawText) {
  if (typeof rawText !== "string") return null;
  const cleaned = rawText.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return null;
  let obj;
  try {
    obj = JSON.parse(cleaned);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  if (obj.enabled === false) return null;
  const mode = typeof obj.mode === "string" ? obj.mode.trim().toLowerCase() : "";
  if (mode === "windows" || mode === "local" || mode === "native") return null;
  const distro = sanitizeWslDistroName(obj.distro ?? obj.distribution ?? obj.wslDistro ?? obj.wsl_distro ?? "");
  if (!distro) return null;
  const user = sanitizeWslUserName(obj.user ?? obj.username ?? obj.linuxUser ?? "");
  return { distro, user };
}

function joinMaybeUnc(prefix, ...parts) {
  if (typeof prefix !== "string" || !prefix) return "";
  if (prefix.startsWith("\\\\")) return path.win32.join(prefix, ...parts);
  return path.join(prefix, ...parts);
}

function normalizeDirKey(dirPath, platform = process.platform) {
  if (typeof dirPath !== "string") return "";
  const trimmed = dirPath.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("\\\\")) {
    return path.win32.normalize(trimmed).replace(/[\\/]+$/, "").toLowerCase();
  }
  const normalized = path.resolve(trimmed).replace(/[\\/]+$/, "");
  return platform === "win32" ? normalized.toLowerCase() : normalized;
}

function dedupeDirs(dirs, platform = process.platform) {
  const out = [];
  const seen = new Set();
  for (const raw of dirs) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = normalizeDirKey(trimmed, platform);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

async function withFsTimeout(promise, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) {
    try {
      return { ok: true, value: await promise, timedOut: false, err: null };
    } catch (err) {
      return { ok: false, value: null, timedOut: false, err };
    }
  }
  let timer = null;
  let settled = false;
  return await new Promise((resolve) => {
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, value: null, timedOut: true, err: null });
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: true, value, timedOut: false, err: null });
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, value: null, timedOut: false, err });
      }
    );
  });
}

function readExtraBrainDirsFromEnv(env = process.env) {
  const raw = String(env?.HAKIMI_EXTRA_BRAIN_DIRS || "").trim();
  if (!raw) return [];
  return raw.split(path.delimiter).map((s) => s.trim()).filter(Boolean);
}

export function createBrainDirResolver(options = {}) {
  const platform = options.platform || process.platform;
  const primaryBrainDir = options.primaryBrainDir || path.join(os.homedir(), ".gemini", "antigravity", "brain");
  const wslUncPrefixes = Array.isArray(options.wslUncPrefixes) && options.wslUncPrefixes.length
    ? options.wslUncPrefixes.filter((p) => typeof p === "string" && p.trim())
    : DEFAULT_WSL_UNC_PREFIXES;
  const cacheTtlMs = Number.isFinite(Number(options.cacheTtlMs)) ? Math.max(0, Number(options.cacheTtlMs)) : 15000;
  const emptyDistroTtlMs = Number.isFinite(Number(options.emptyDistroTtlMs)) ? Math.max(0, Number(options.emptyDistroTtlMs)) : 5000;
  const timeoutBackoffMs = Number.isFinite(Number(options.timeoutBackoffMs)) ? Math.max(0, Number(options.timeoutBackoffMs)) : 30000;
  const stateCheckTtlMs = Number.isFinite(Number(options.stateCheckTtlMs)) ? Math.max(0, Number(options.stateCheckTtlMs)) : 4000;
  const probeTimeoutMs = Number.isFinite(Number(options.probeTimeoutMs)) ? Math.max(0, Number(options.probeTimeoutMs)) : 2000;
  const nowFn = typeof options.now === "function" ? options.now : () => Date.now();
  const preferredUser = (() => {
    if (typeof options.preferredUser === "string") return options.preferredUser.trim().toLowerCase();
    try { return String(os.userInfo().username || "").trim().toLowerCase(); } catch { return ""; }
  })();
  const getWslStatePaths = typeof options.getWslStatePaths === "function"
    ? options.getWslStatePaths
    : () => {
        const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
        const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
        return [
          path.join(appData, "Antigravity", "wsl_state.json"),
          path.join(localAppData, "Antigravity", "wsl_state.json"),
        ];
      };
  const getExtraBrainDirs = () => {
    const fromOpt = typeof options.extraBrainDirs === "function"
      ? options.extraBrainDirs()
      : (Array.isArray(options.extraBrainDirs) ? options.extraBrainDirs : []);
    const fromEnv = options.readEnv === false ? [] : readExtraBrainDirsFromEnv(options.env || process.env);
    return [...(Array.isArray(fromOpt) ? fromOpt : []), ...fromEnv];
  };
  const envWslDistro = () => {
    if (options.readEnv === false) return "";
    return sanitizeWslDistroName((options.env || process.env)?.HAKIMI_WSL_DISTRO || "");
  };

  let cachedStateSig = "";
  let cachedWslDirs = [];
  let stateCheckedAt = 0;
  let wslCacheExpiresAt = 0;
  let inFlight = null;

  function buildFinalList(wslDirs) {
    return dedupeDirs([primaryBrainDir, ...getExtraBrainDirs(), ...wslDirs], platform);
  }

  async function probeDistroPrefix(prefix, distro, explicitUser) {
    const found = [];
    const seen = new Set();
    let prefixReachable = false;
    let timedOut = false;

    const addIfBrainDir = async (candidate) => {
      if (!candidate) return false;
      const key = normalizeDirKey(candidate, platform);
      if (!key || seen.has(key)) return false;
      const res = await withFsTimeout(fs.stat(candidate), probeTimeoutMs);
      if (res.timedOut) {
        timedOut = true;
        return false;
      }
      if (res.ok && res.value?.isDirectory()) {
        seen.add(key);
        found.push(candidate);
        prefixReachable = true;
        return true;
      }
      return false;
    };

    if (explicitUser) {
      const explicitCandidate = explicitUser === "root"
        ? joinMaybeUnc(prefix, distro, "root", ".gemini", "antigravity", "brain")
        : joinMaybeUnc(prefix, distro, "home", explicitUser, ".gemini", "antigravity", "brain");
      await addIfBrainDir(explicitCandidate);
      if (timedOut) return { found, prefixReachable, timedOut };
    }

    const homeRoot = joinMaybeUnc(prefix, distro, "home");
    const homeRes = await withFsTimeout(fs.readdir(homeRoot, { withFileTypes: true }), probeTimeoutMs);
    if (homeRes.timedOut) {
      return { found, prefixReachable, timedOut: true };
    }
    if (homeRes.ok && Array.isArray(homeRes.value)) {
      prefixReachable = true;
      const userDirs = homeRes.value
        .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && sanitizeWslUserName(d.name))
        .map((d) => d.name)
        .sort((a, b) => {
          const aPref = preferredUser && a.toLowerCase() === preferredUser ? 0 : 1;
          const bPref = preferredUser && b.toLowerCase() === preferredUser ? 0 : 1;
          if (aPref !== bPref) return aPref - bPref;
          return a.localeCompare(b);
        })
        .slice(0, 32);

      let cursor = 0;
      const worker = async () => {
        while (cursor < userDirs.length && !timedOut) {
          const uname = userDirs[cursor++];
          const brainPath = joinMaybeUnc(prefix, distro, "home", uname, ".gemini", "antigravity", "brain");
          await addIfBrainDir(brainPath);
        }
      };
      await Promise.all(Array.from({ length: Math.min(8, userDirs.length) }, worker));
      if (timedOut) return { found, prefixReachable, timedOut };
    }

    const rootBrain = joinMaybeUnc(prefix, distro, "root", ".gemini", "antigravity", "brain");
    await addIfBrainDir(rootBrain);
    return { found, prefixReachable, timedOut };
  }

  async function resolveInternal(force = false) {
    const now = nowFn();
    const enableWsl = platform === "win32" || Boolean(options.enableWslProbe);
    if (!enableWsl) {
      return buildFinalList([]);
    }

    if (!force && stateCheckedAt > 0 && now - stateCheckedAt < stateCheckTtlMs && now < wslCacheExpiresAt) {
      return buildFinalList(cachedWslDirs);
    }

    const candidateStateFiles = dedupeDirs(getWslStatePaths() || [], platform);
    const existingStates = [];
    for (const sf of candidateStateFiles) {
      const st = await fs.stat(sf).catch(() => null);
      if (st?.isFile()) {
        existingStates.push({ path: sf, mtimeMs: st.mtimeMs, size: st.size });
      }
    }
    existingStates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const extraEnvDistro = envWslDistro();
    const stateSig = [
      extraEnvDistro ? `env:${extraEnvDistro}` : "",
      ...existingStates.map((s) => `${normalizeDirKey(s.path, platform)}:${s.mtimeMs}:${s.size}`),
    ].join("|");
    stateCheckedAt = now;

    if (!force && stateSig === cachedStateSig && now < wslCacheExpiresAt) {
      return buildFinalList(cachedWslDirs);
    }

    const targets = [];
    const seenDistros = new Set();
    for (const stFile of existingStates) {
      const raw = await fs.readFile(stFile.path, "utf8").catch(() => "");
      const parsed = parseWslStateJson(raw);
      if (!parsed) continue;
      const dKey = parsed.distro.toLowerCase();
      if (seenDistros.has(dKey)) continue;
      seenDistros.add(dKey);
      targets.push(parsed);
    }
    if (extraEnvDistro && !seenDistros.has(extraEnvDistro.toLowerCase())) {
      seenDistros.add(extraEnvDistro.toLowerCase());
      targets.push({ distro: extraEnvDistro, user: "" });
    }

    if (!targets.length) {
      cachedStateSig = stateSig;
      cachedWslDirs = [];
      wslCacheExpiresAt = now + cacheTtlMs;
      return buildFinalList([]);
    }

    const discovered = [];
    let anyTimedOut = false;
    for (const target of targets) {
      for (const prefix of wslUncPrefixes) {
        const res = await probeDistroPrefix(prefix, target.distro, target.user);
        if (res.found.length > 0) discovered.push(...res.found);
        if (res.timedOut) {
          anyTimedOut = true;
          break;
        }
        // Only fall back to \\wsl$ when \\wsl.localhost is unreachable (e.g. legacy Windows 10)
        if (res.found.length > 0 || res.prefixReachable) {
          break;
        }
      }
    }

    cachedStateSig = stateSig;
    cachedWslDirs = dedupeDirs(discovered, platform);
    const ttl = anyTimedOut
      ? timeoutBackoffMs
      : (cachedWslDirs.length > 0 ? cacheTtlMs : emptyDistroTtlMs);
    wslCacheExpiresAt = nowFn() + ttl;
    return buildFinalList(cachedWslDirs);
  }

  return {
    resolve(force = false) {
      if (force) return resolveInternal(true);
      return inFlight ??= resolveInternal(false).finally(() => { inFlight = null; });
    },
    getCachedDirs() {
      return buildFinalList(cachedWslDirs);
    },
    invalidate() {
      cachedStateSig = "";
      stateCheckedAt = 0;
      wslCacheExpiresAt = 0;
    },
  };
}

async function normalizeRoots(rootsOrProvider) {
  const raw = typeof rootsOrProvider === "function" ? await rootsOrProvider() : rootsOrProvider;
  const list = Array.isArray(raw) ? raw : [raw];
  return dedupeDirs(list);
}

// Bound both outstanding filesystem requests and the number of live file buffers.
export async function visitTranscripts(rootsOrRoot, visit, { uncTimeoutMs = 2500 } = {}) {
  const roots = Array.isArray(rootsOrRoot) ? dedupeDirs(rootsOrRoot) : dedupeDirs([rootsOrRoot]);
  const tasks = [];
  for (const root of roots) {
    const unc = isUncPath(root);
    const dirRes = unc
      ? await withFsTimeout(fs.readdir(root, { withFileTypes: true }), uncTimeoutMs)
      : { ok: true, value: await fs.readdir(root, { withFileTypes: true }).catch(() => []) };
    if (!dirRes.ok || !Array.isArray(dirRes.value)) continue;
    for (const dir of dirRes.value) {
      if (!dir.isDirectory() && !dir.isSymbolicLink()) continue;
      tasks.push({ root, name: dir.name, unc });
    }
  }
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const item = tasks[cursor++];
      const file = joinMaybeUnc(item.root, item.name, ".system_generated", "logs", "transcript.jsonl");
      const statRes = item.unc
        ? await withFsTimeout(fs.stat(file), uncTimeoutMs)
        : { ok: true, value: await fs.stat(file).catch(() => null) };
      const stat = statRes.ok ? statRes.value : null;
      if (stat?.isFile()) await visit(file, stat, item.name);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, tasks.length) }, worker));
}

const ASYNC_DELEGATION_TOOL_RE = /^(?:invoke_subagent|swarm|run_workflow|schedule)$/i;

async function readHeadIsSubagent(file) {
  const handle = await fs.open(file, "r");
  try {
    const buf = Buffer.allocUnsafe(512);
    const { bytesRead } = await handle.read(buf, 0, 512, 0);
    if (!bytesRead) return false;
    const text = buf.toString("utf8", 0, bytesRead);
    const nl = text.indexOf("\n");
    const firstLine = (nl >= 0 ? text.slice(0, nl) : text).trim();
    if (!firstLine) return false;
    if (nl >= 0 || bytesRead < 512) {
      const first = JSON.parse(firstLine);
      const type = String(first?.type || "");
      const source = String(first?.source || "");
      return type === "SYSTEM_MESSAGE" || (source === "SYSTEM" && type !== "USER_INPUT");
    }
    // Line 0 often exceeds 1KB (long prompts/system payloads); extract top-level metadata before "content".
    const metaPrefix = firstLine.split(/"content"\s*:/)[0] || firstLine;
    const typeMatch = metaPrefix.match(/"type"\s*:\s*"([^"]+)"/);
    const sourceMatch = metaPrefix.match(/"source"\s*:\s*"([^"]+)"/);
    if (typeMatch || sourceMatch) {
      const type = typeMatch ? typeMatch[1] : "";
      const source = sourceMatch ? sourceMatch[1] : "";
      return type === "SYSTEM_MESSAGE" || (source === "SYSTEM" && type !== "USER_INPUT");
    }
    const bigBuf = Buffer.allocUnsafe(65536);
    const { bytesRead: bigRead } = await handle.read(bigBuf, 0, 65536, 0);
    const bigText = bigBuf.toString("utf8", 0, bigRead);
    const bigNl = bigText.indexOf("\n");
    const fullLine = (bigNl >= 0 ? bigText.slice(0, bigNl) : bigText).trim();
    const first = JSON.parse(fullLine);
    const type = String(first?.type || "");
    const source = String(first?.source || "");
    return type === "SYSTEM_MESSAGE" || (source === "SYSTEM" && type !== "USER_INPUT");
  } catch {
    return false;
  } finally {
    await handle.close();
  }
}

async function readTailInfo(file, size) {
  if (!size) return { entry: null, hasRunningStep: false, recentAsyncDispatch: false };
  const handle = await fs.open(file, "r");
  try {
    for (let length = Math.min(size, 24576); ; length = Math.min(size, length * 2, 262144)) {
      const buf = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buf, 0, length, size - length);
      const text = buf.toString("utf8", 0, bytesRead).trimEnd();
      const rawLines = text.split("\n");
      // Drop potentially truncated leading partial line when reading a slice from mid-file.
      const lines = length < size && rawLines.length > 1 ? rawLines.slice(1) : rawLines;
      let lastEntry = null;
      const tail = [];
      for (let i = Math.max(0, lines.length - 10); i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        try {
          const parsed = JSON.parse(line);
          tail.push(parsed);
          lastEntry = parsed;
        } catch {
          if (i === lines.length - 1) lastEntry = null;
        }
      }
      if (lastEntry) {
        // If we only parsed 1-2 lines from a mid-file slice and the file is larger, grow up to 128KB
        // so preceding invoke_subagent/RUNNING entries aren't missed behind a large tool payload.
        if (tail.length < 3 && length < size && length < 131072) {
          continue;
        }
        const hasRunningStep = tail.some((e) => String(e?.status || "") === "RUNNING");
        let recentAsyncDispatch = false;
        const lastCalls = Array.isArray(lastEntry.tool_calls) ? lastEntry.tool_calls : [];
        if (
          String(lastEntry.type || "") === "PLANNER_RESPONSE" &&
          String(lastEntry.status || "") === "DONE" &&
          lastCalls.length === 0
        ) {
          const startIdx = Math.max(0, tail.length - 4);
          for (let i = tail.length - 2; i >= startIdx; i--) {
            const prev = tail[i];
            if (String(prev?.type || "") === "USER_INPUT") break;
            const prevCalls = Array.isArray(prev?.tool_calls) ? prev.tool_calls : [];
            if (prevCalls.some((tc) => ASYNC_DELEGATION_TOOL_RE.test(String(tc?.name || "")))) {
              recentAsyncDispatch = true;
              break;
            }
          }
        }
        return { entry: lastEntry, hasRunningStep, recentAsyncDispatch };
      }
      if (length >= size || length >= 262144) {
        return { entry: null, hasRunningStep: false, recentAsyncDispatch: false };
      }
    }
  } finally {
    await handle.close();
  }
}

export function createTranscriptReader(rootsOrProvider) {
  let latest, nextScanAt = 0, lastScanAt = 0, polling, stats, counting;
  const subagentCache = new Map();
  let lastSubagentActivityAt = 0;

  async function isSubagentFile(file) {
    if (subagentCache.has(file)) return subagentCache.get(file);
    const flag = await readHeadIsSubagent(file);
    if (subagentCache.size >= 256) subagentCache.clear();
    subagentCache.set(file, flag);
    return flag;
  }

  async function scanTranscriptDir() {
    const roots = await normalizeRoots(rootsOrProvider);
    let bestFile;
    let bestStat;
    let newestSubagentMtime = 0;
    await visitTranscripts(roots, async (candidate, metadata) => {
      const sub = await isSubagentFile(candidate);
      if (sub) {
        if (metadata.mtimeMs > newestSubagentMtime) newestSubagentMtime = metadata.mtimeMs;
        return;
      }
      if (!bestStat || metadata.mtimeMs > bestStat.mtimeMs) {
        bestFile = candidate;
        bestStat = metadata;
      }
    });
    if (newestSubagentMtime > lastSubagentActivityAt) {
      lastSubagentActivityAt = newestSubagentMtime;
    }
    lastScanAt = Date.now();
    // Rescan faster (1.5s < 2.4s transcript completion quiet window) while a conversation is active
    // so newly created subagent transcripts are always discovered before an interim parent DONE can chime.
    const activeParent = Boolean(bestStat && lastScanAt - bestStat.mtimeMs < 15000);
    nextScanAt = lastScanAt + (activeParent ? 1500 : 3000);
    return { file: bestFile, stat: bestStat };
  }

  async function readLatest() {
    let file = latest?.file;
    let stat;
    let scannedNow = false;
    const now = Date.now();
    if (!file && now < nextScanAt) return null;
    if (file && now < nextScanAt) {
      if (isUncPath(file)) {
        const res = await withFsTimeout(fs.stat(file), 2000);
        stat = res.ok ? res.value : null;
      } else {
        stat = await fs.stat(file).catch(() => null);
      }
    }
    if (!stat) {
      const scanned = await scanTranscriptDir();
      file = scanned.file;
      stat = scanned.stat;
      scannedNow = true;
    }
    if (!stat) {
      latest = undefined;
      return null;
    }
    let { mtimeMs, size } = stat;
    if (latest?.file === file && latest.mtimeMs === mtimeMs && latest.size === size) {
      latest.hasActiveSubagent =
        lastSubagentActivityAt > 0 &&
        Date.now() - lastSubagentActivityAt < 8000 &&
        lastSubagentActivityAt >= mtimeMs - 1500;
      return latest;
    }
    let { entry, hasRunningStep, recentAsyncDispatch } = await readTailInfo(file, size);
    const isCandidateDone =
      String(entry?.type || "") === "PLANNER_RESPONSE" &&
      String(entry?.status || "") === "DONE" &&
      (!Array.isArray(entry?.tool_calls) || entry.tool_calls.length === 0) &&
      !hasRunningStep &&
      !recentAsyncDispatch;
    // Before surfacing a fresh candidate completion on the fast-path stat, rescan once for newly spawned subagents
    // (and any newer top-level transcript) that appeared after the last directory scan.
    if (isCandidateDone && !scannedNow) {
      const scanned = await scanTranscriptDir();
      if (scanned.file && scanned.stat && (scanned.file !== file || scanned.stat.mtimeMs !== mtimeMs || scanned.stat.size !== size)) {
        file = scanned.file;
        stat = scanned.stat;
        mtimeMs = stat.mtimeMs;
        size = stat.size;
        ({ entry, hasRunningStep, recentAsyncDispatch } = await readTailInfo(file, size));
      }
    }
    const hasActiveSubagent =
      lastSubagentActivityAt > 0 &&
      Date.now() - lastSubagentActivityAt < 8000 &&
      lastSubagentActivityAt >= mtimeMs - 1500;
    latest = {
      file,
      mtimeMs,
      size,
      entry,
      hasRunningStep,
      recentAsyncDispatch,
      hasActiveSubagent,
    };
    return latest;
  }

  async function countToday(dateKey, startOfDay) {
    const roots = await normalizeRoots(rootsOrProvider);
    const byCid = new Map();
    await visitTranscripts(roots, async (file, stat, cid) => {
      if (stat.mtimeMs < startOfDay) return;
      const key = cid || file;
      const prev = byCid.get(key);
      if (!prev || stat.mtimeMs > prev.stat.mtimeMs) {
        byCid.set(key, { file, stat });
      }
    });
    let conversations = 0;
    let turns = 0;
    for (const { file, stat } of byCid.values()) {
      conversations++;
      if (stat.size > 1024 * 1024) {
        turns += Math.max(1, Math.round(stat.size / 18000));
      } else {
        const raw = await fs.readFile(file, "utf8").catch(() => "");
        turns += raw.match(/"type"\s*:\s*"USER_INPUT"/g)?.length || 1;
      }
    }
    stats = { dateKey, conversations, turns, updatedAt: Date.now() };
    return stats;
  }

  return {
    latest() {
      return polling ??= readLatest().finally(() => { polling = null; });
    },
    today() {
      const d = new Date();
      const dateKey = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"),
        String(d.getDate()).padStart(2, "0")].join("-");
      if (stats?.dateKey === dateKey && Date.now() - stats.updatedAt < 30000) return Promise.resolve(stats);
      return counting ??= countToday(dateKey, d.setHours(0, 0, 0, 0)).finally(() => { counting = null; });
    },
  };
}
