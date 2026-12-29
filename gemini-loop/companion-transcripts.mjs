import fs from "node:fs/promises";
import path from "node:path";

// Bound both outstanding filesystem requests and the number of live file buffers.
async function visitTranscripts(root, visit) {
  const dirs = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  let cursor = 0;
  async function worker() {
    while (cursor < dirs.length) {
      const dir = dirs[cursor++];
      if (!dir.isDirectory() && !dir.isSymbolicLink()) continue;
      const file = path.join(root, dir.name, ".system_generated", "logs", "transcript.jsonl");
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.isFile()) await visit(file, stat);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, dirs.length) }, worker));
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

export function createTranscriptReader(root) {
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
    let bestFile;
    let bestStat;
    let newestSubagentMtime = 0;
    await visitTranscripts(root, async (candidate, metadata) => {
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
    if (file && now < nextScanAt) stat = await fs.stat(file).catch(() => null);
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
    let conversations = 0;
    let turns = 0;
    await visitTranscripts(root, async (file, stat) => {
      if (stat.mtimeMs < startOfDay) return;
      conversations++;
      if (stat.size > 1024 * 1024) {
        turns += Math.max(1, Math.round(stat.size / 18000));
      } else {
        const raw = await fs.readFile(file, "utf8").catch(() => "");
        turns += raw.match(/"type"\s*:\s*"USER_INPUT"/g)?.length || 1;
      }
    });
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
