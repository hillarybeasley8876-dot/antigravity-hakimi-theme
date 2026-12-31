import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import tls from "node:tls";
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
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

function parseSemverParts(rawVer) {
  const cleaned = String(rawVer || "0")
    .trim()
    .replace(/^[vV]/, "")
    .split("+")[0];
  const dashIdx = cleaned.indexOf("-");
  const coreStr = dashIdx === -1 ? cleaned : cleaned.slice(0, dashIdx);
  const preStr = dashIdx === -1 ? "" : cleaned.slice(dashIdx + 1).trim();
  const core = coreStr.split(".").map((s) => {
    const m = s.match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  });
  const pre = preStr ? preStr.split(/[.-]+/).filter(Boolean) : [];
  return { core, pre };
}

export function normalizeVersionEpoch(val) {
  const n = Number(val);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export function isValidStableBranchName(branchName) {
  const b = String(branchName || "").trim();
  return b === DEFAULT_BRANCH || /^release\/v\d+(?:\.\d+)*$/i.test(b);
}

export function isStableBranch(branchName) {
  const b = String(branchName || DEFAULT_BRANCH).trim() || DEFAULT_BRANCH;
  return b === DEFAULT_BRANCH || /^release\//i.test(b);
}

export function encodeBranchRefPath(branchName) {
  return String(branchName || DEFAULT_BRANCH)
    .trim()
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
}

export function compareVersionEpochs(aVer, aEpoch = 1, bVer, bEpoch = 1) {
  const ea = normalizeVersionEpoch(aEpoch);
  const eb = normalizeVersionEpoch(bEpoch);
  if (ea !== eb) return ea > eb ? 1 : -1;
  return compareVersions(aVer, bVer);
}

export function compareVersions(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  const len = Math.max(pa.core.length, pb.core.length);
  for (let i = 0; i < len; i++) {
    const x = pa.core[i] || 0;
    const y = pb.core[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  // Same numeric core: official stable release (no pre-release suffix) > pre-release (e.g. 11.30 > 11.30-dev.2)
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const preLen = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < preLen; i++) {
    const ta = pa.pre[i];
    const tb = pb.pre[i];
    if (ta === undefined) return -1;
    if (tb === undefined) return 1;
    const na = /^\d+$/.test(ta) ? parseInt(ta, 10) : null;
    const nb = /^\d+$/.test(tb) ? parseInt(tb, 10) : null;
    if (na !== null && nb !== null) {
      if (na > nb) return 1;
      if (na < nb) return -1;
    } else if (na !== null) {
      return -1;
    } else if (nb !== null) {
      return 1;
    } else {
      const lc = ta.toLowerCase().localeCompare(tb.toLowerCase());
      if (lc !== 0) return lc > 0 ? 1 : -1;
    }
  }
  return 0;
}

export function archiveUrlMatchesVersion(urlStr, targetVersion) {
  const cleanUrl = typeof urlStr === "string" ? urlStr.trim() : "";
  if (!cleanUrl || !isAllowedArchiveUrl(cleanUrl)) return false;
  const m = new URL(cleanUrl).pathname.match(/\/releases\/download\/([^/?#]+)\//i);
  if (!m || !m[1]) return true;
  const urlTagVer = safeDecodeUriComponent(m[1]).trim().replace(/^[vV]/, "");
  const wantVer = String(targetVersion || "").trim().replace(/^[vV]/, "");
  if (!wantVer) return true;
  return urlTagVer.toLowerCase() === wantVer.toLowerCase();
}

export function isAllowedArchiveUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.username || u.password) return false;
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

export function readLocalVersionMeta(versionJsonPath, fallbackVersion = "11.34") {
  let meta = {
    version: fallbackVersion,
    versionEpoch: 1,
    displayVersion: "",
    repo: DEFAULT_REPO,
    branch: DEFAULT_BRANCH,
    stableBranch: "",
    zipUrl: DEFAULT_ZIP_URL,
    releaseZipUrl: "",
    codeZipUrl: "",
    pack106ZipUrl: "",
    notes: {},
  };
  try {
    if (versionJsonPath && fs.existsSync(versionJsonPath)) {
      const parsed = JSON.parse(fs.readFileSync(versionJsonPath, "utf8").replace(/^\uFEFF/, ""));
      if (parsed && typeof parsed === "object") {
        meta = { ...meta, ...parsed };
      }
    }
  } catch {}
  return meta;
}

// --- Cross-Platform Proxy Resolution & HTTP/HTTPS/SOCKS5 Tunneling (Windows & macOS) ---
const PROXY_CACHE_TTL_MS = 15000;
let proxyCacheEpoch = 0;
let cachedSystemProxy = { checkedAt: 0, spec: "", bypass: "" };
let inFlightSystemProxyPromise = null;
const proxyReachabilityCache = new Map();

export function invalidateProxyCache() {
  proxyCacheEpoch += 1;
  cachedSystemProxy = { checkedAt: 0, spec: "", bypass: "" };
  inFlightSystemProxyPromise = null;
  proxyReachabilityCache.clear();
}

function stripBrackets(hostname) {
  return String(hostname || "").trim().replace(/^\[|\]$/g, "");
}

function safeDecodeUriComponent(val) {
  const s = String(val || "");
  try {
    return decodeURIComponent(s);
  } catch {
    return s.replace(/(?:%[0-9a-fA-F]{2})+/g, (seq) => {
      try { return decodeURIComponent(seq); } catch { return seq; }
    });
  }
}

export function isLoopbackHost(hostname) {
  const h = stripBrackets(hostname).toLowerCase().replace(/\.$/, "");
  return h === "localhost" || h === "::1" || /^127(?:\.\d{1,3}){3}$/.test(h);
}

function formatHostPort(host, port) {
  const clean = stripBrackets(host);
  return clean.includes(":") ? `[${clean}]:${port}` : `${clean}:${port}`;
}

function normalizeBypassRule(rawRule) {
  let r = String(rawRule || "").trim().toLowerCase();
  if (!r) return "";
  if (r === "<local>") return "<local>";
  if (r === "*") return "*";
  const v6Bracketed = r.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (v6Bracketed) return v6Bracketed[1];
  const firstColon = r.indexOf(":");
  if (firstColon !== -1 && r.indexOf(":", firstColon + 1) === -1) {
    r = r.slice(0, firstColon);
  }
  return r.replace(/\.$/, "");
}

export function shouldBypassProxy(hostname, noProxyEnv = process.env.NO_PROXY || process.env.no_proxy || "") {
  const h = stripBrackets(hostname).toLowerCase().replace(/\.$/, "");
  if (!h || isLoopbackHost(h)) return true;
  const raw = String(noProxyEnv || "").trim();
  if (!raw) return false;
  for (const part of raw.split(/[,;]/)) {
    const rule = normalizeBypassRule(part);
    if (!rule) continue;
    if (rule === "*") return true;
    if (rule === "<local>") {
      if (!h.includes(".") && !h.includes(":")) return true;
      continue;
    }
    if (rule.includes("*") && rule !== "*") {
      const reStr = "^" + rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$";
      if (new RegExp(reStr, "i").test(h)) return true;
      continue;
    }
    const clean = rule.startsWith(".") ? rule.slice(1) : rule;
    if (!clean) continue;
    if (h === clean || h.endsWith(`.${clean}`)) return true;
  }
  return false;
}

function parseSingleProxyEndpoint(rawEp, defaultScheme = "http") {
  const clean = String(rawEp || "").trim();
  if (!clean || /^direct$/i.test(clean)) return null;
  let normalized = clean;
  if (/^socks5h?:\/\//i.test(clean)) {
    normalized = clean.replace(/^socks5h?:\/\//i, "socks5://");
  } else if (/^socks:\/\//i.test(clean)) {
    normalized = clean.replace(/^socks:\/\//i, "socks5://");
  } else if (/^https?:\/\//i.test(clean)) {
    normalized = clean;
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(clean)) {
    return null;
  } else {
    normalized = `${defaultScheme}://${clean}`;
  }
  try {
    const u = new URL(normalized);
    const proto = u.protocol.toLowerCase();
    if (proto !== "http:" && proto !== "https:" && proto !== "socks5:") return null;
    const defaultPort = proto === "https:" ? 443 : proto === "socks5:" ? 1080 : 80;
    const port = Number(u.port) || defaultPort;
    const hostname = stripBrackets(u.hostname);
    if (!hostname || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
    const username = safeDecodeUriComponent(u.username || "");
    const password = safeDecodeUriComponent(u.password || "");
    const auth =
      u.username || u.password
        ? `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`
        : "";
    const safeHost = hostname.includes(":") ? `[${hostname}]` : hostname;
    return {
      protocol: proto,
      type: proto === "socks5:" ? "socks5" : "http",
      hostname,
      port,
      username,
      password,
      auth,
      safeHref: `${proto}//${safeHost}:${port}`,
    };
  } catch {
    return null;
  }
}

export function parseProxyCandidates(rawSpec, targetProtocol = "https:") {
  const s = String(rawSpec || "").trim().replace(/^["']|["']$/g, "");
  if (!s || /^direct$/i.test(s)) return [];
  const out = [];
  const pushUnique = (p) => {
    if (!p) return;
    if (!out.some((x) => x.protocol === p.protocol && x.hostname === p.hostname && x.port === p.port)) {
      out.push(p);
    }
  };
  if (s.includes("=") && (s.includes(";") || /^(?:http|https|socks5?)\s*=/i.test(s))) {
    const byProto = {};
    for (const part of s.split(";")) {
      const eq = part.indexOf("=");
      if (eq <= 0) continue;
      const k = part.slice(0, eq).trim().toLowerCase();
      const v = part.slice(eq + 1).trim();
      if (v) byProto[k] = v;
    }
    if (targetProtocol === "https:") {
      pushUnique(parseSingleProxyEndpoint(byProto.https, "http"));
      pushUnique(parseSingleProxyEndpoint(byProto.http, "http"));
    } else {
      pushUnique(parseSingleProxyEndpoint(byProto.http, "http"));
      pushUnique(parseSingleProxyEndpoint(byProto.https, "http"));
    }
    pushUnique(parseSingleProxyEndpoint(byProto.socks5 || byProto.socks, "socks5"));
    return out;
  }
  pushUnique(parseSingleProxyEndpoint(s, "http"));
  return out;
}

export function parseWindowsRegProxyOutput(stdout) {
  const txt = String(stdout || "");
  const enMatch = txt.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i);
  const srvMatch = txt.match(/ProxyServer\s+REG_(?:EXPAND_)?SZ\s+(.+)/i);
  const ovMatch = txt.match(/ProxyOverride\s+REG_(?:EXPAND_)?SZ\s+(.+)/i);
  if (enMatch && parseInt(enMatch[1], 16) === 1 && srvMatch && srvMatch[1]) {
    return {
      spec: srvMatch[1].trim(),
      bypass: ovMatch && ovMatch[1] ? ovMatch[1].trim() : "",
    };
  }
  return { spec: "", bypass: "" };
}

export function parseMacScutilProxyOutput(stdout) {
  const txt = String(stdout || "");
  const getVal = (k) => {
    const m = txt.match(new RegExp(`^\\s*${k}\\s*:\\s*(.+)$`, "m"));
    return m ? m[1].trim() : "";
  };
  const parts = [];
  if (getVal("HTTPSEnable") === "1" && getVal("HTTPSProxy") && getVal("HTTPSPort")) {
    parts.push(`https=${formatHostPort(getVal("HTTPSProxy"), getVal("HTTPSPort"))}`);
  }
  if (getVal("HTTPEnable") === "1" && getVal("HTTPProxy") && getVal("HTTPPort")) {
    parts.push(`http=${formatHostPort(getVal("HTTPProxy"), getVal("HTTPPort"))}`);
  }
  if (getVal("SOCKSEnable") === "1" && getVal("SOCKSProxy") && getVal("SOCKSPort")) {
    parts.push(`socks5=${formatHostPort(getVal("SOCKSProxy"), getVal("SOCKSPort"))}`);
  }
  let bypass = "";
  const excBlock = txt.match(/ExceptionsList\s*:\s*<array>\s*\{([\s\S]*?)\}/);
  if (excBlock) {
    const items = [];
    for (const line of excBlock[1].split(/\r?\n/)) {
      const m = line.match(/^\s*\d+\s*:\s*(.+)$/);
      if (m && m[1]) items.push(m[1].trim());
    }
    bypass = items.join(",");
  }
  return { spec: parts.join(";"), bypass };
}

function probeTcpReachable(host, port, timeoutMs = 280) {
  const key = `${host}:${port}`;
  const now = Date.now();
  const epoch = proxyCacheEpoch;
  const prev = proxyReachabilityCache.get(key);
  if (prev && now - prev.checkedAt < PROXY_CACHE_TTL_MS) {
    return Promise.resolve(prev.ok);
  }
  return new Promise((resolve) => {
    let settled = false;
    const sock = new net.Socket();
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      if (epoch === proxyCacheEpoch) {
        proxyReachabilityCache.set(key, { ok, checkedAt: Date.now() });
      }
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(false));
    sock.on("error", () => finish(false));
    try {
      sock.connect(port, host);
    } catch {
      finish(false);
    }
  });
}

async function detectOsSystemProxyInfo() {
  const now = Date.now();
  if (now - cachedSystemProxy.checkedAt < PROXY_CACHE_TTL_MS) {
    return cachedSystemProxy;
  }
  if (inFlightSystemProxyPromise) {
    return inFlightSystemProxyPromise;
  }
  const epoch = proxyCacheEpoch;
  const promise = (async () => {
    let info = { spec: "", bypass: "" };
    if (process.platform === "win32") {
      try {
        const regBin = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");
        const { stdout } = await execFileAsync(
          fs.existsSync(regBin) ? regBin : "reg.exe",
          ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
          { windowsHide: true, timeout: 2500 }
        );
        info = parseWindowsRegProxyOutput(stdout);
      } catch {}
    } else if (process.platform === "darwin") {
      try {
        const { stdout } = await execFileAsync("/usr/sbin/scutil", ["--proxy"], { timeout: 2000 });
        info = parseMacScutilProxyOutput(stdout);
      } catch {}
    }
    const result = { checkedAt: Date.now(), spec: info.spec || "", bypass: info.bypass || "" };
    if (epoch === proxyCacheEpoch) {
      cachedSystemProxy = result;
    }
    return result;
  })();
  inFlightSystemProxyPromise = promise;
  try {
    return await promise;
  } finally {
    if (inFlightSystemProxyPromise === promise) {
      inFlightSystemProxyPromise = null;
    }
  }
}

export async function resolveProxyForUrl(targetUrl, opts = {}) {
  let parsed;
  try {
    parsed = targetUrl instanceof URL ? targetUrl : new URL(String(targetUrl || ""));
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const envObj = opts.env || process.env;
  const envNoProxy = envObj.NO_PROXY || envObj.no_proxy || "";
  if (shouldBypassProxy(parsed.hostname, envNoProxy)) return null;

  const envKeys =
    parsed.protocol === "https:"
      ? ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy", "AGY_PROXY_URL"]
      : ["HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "AGY_PROXY_URL"];

  const rawEntries = [];
  for (const k of envKeys) {
    const v = String(envObj[k] || "").trim();
    if (v && !rawEntries.some((c) => c.spec === v)) rawEntries.push({ spec: v, bypass: "" });
  }
  if (!opts.skipOsProxy) {
    const sysInfo = await detectOsSystemProxyInfo();
    if (sysInfo.spec && !rawEntries.some((c) => c.spec === sysInfo.spec)) {
      rawEntries.push({ spec: sysInfo.spec, bypass: sysInfo.bypass || "" });
    }
  }

  for (const entry of rawEntries) {
    if (entry.bypass && shouldBypassProxy(parsed.hostname, entry.bypass)) continue;
    const candidates = parseProxyCandidates(entry.spec, parsed.protocol);
    for (const p of candidates) {
      const probeMs = isLoopbackHost(p.hostname) ? 280 : 1200;
      if (opts.skipReachabilityCheck || (await probeTcpReachable(p.hostname, p.port, probeMs))) {
        return p;
      }
    }
  }
  return null;
}

function ipv6ToBuffer16(ip) {
  let clean = stripBrackets(ip).split("%")[0];
  if (clean.includes(".")) {
    const lastColon = clean.lastIndexOf(":");
    const v4Parts = clean.slice(lastColon + 1).split(".").map((n) => Number(n) & 0xff);
    if (v4Parts.length !== 4) return null;
    const hi = ((v4Parts[0] << 8) | v4Parts[1]).toString(16);
    const lo = ((v4Parts[2] << 8) | v4Parts[3]).toString(16);
    clean = `${clean.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = clean.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const out = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    const v = parseInt(groups[i], 16);
    if (!Number.isFinite(v) || v < 0 || v > 0xffff) return null;
    out.writeUInt16BE(v, i * 2);
  }
  return out;
}

function buildProxyTlsOptions(proxy) {
  if (proxy.protocol !== "https:") return {};
  const cleanProxyHost = stripBrackets(proxy.hostname);
  return {
    servername: net.isIP(cleanProxyHost) ? "" : cleanProxyHost,
    checkServerIdentity: (_host, cert) => tls.checkServerIdentity(cleanProxyHost, cert),
  };
}

function isOriginTlsError(err) {
  const code = String(err?.code || "");
  return (
    code === "ERR_TLS_CERT_ALTNAME_INVALID" ||
    code === "CERT_HAS_EXPIRED" ||
    code === "CERT_NOT_YET_VALID" ||
    code === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
    code === "SELF_SIGNED_CERT_IN_CHAIN" ||
    code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ||
    code === "UNABLE_TO_GET_ISSUER_CERT_LOCALLY"
  );
}

function openHttpConnectTunnel(proxy, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err, sock) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(sock);
    };
    const proxyLib = proxy.protocol === "https:" ? https : http;
    const authority = formatHostPort(targetHost, targetPort);
    const headers = { Host: authority };
    if (proxy.auth) headers["Proxy-Authorization"] = proxy.auth;

    const req = proxyLib.request({
      host: proxy.hostname,
      port: proxy.port,
      method: "CONNECT",
      path: authority,
      headers,
      agent: false,
      ...buildProxyTlsOptions(proxy),
    });
    const timer = setTimeout(() => {
      req.destroy(new Error(`Proxy CONNECT timeout (${timeoutMs}ms)`));
    }, timeoutMs);

    req.once("connect", (proxyRes, socket, head) => {
      const code = proxyRes.statusCode || 0;
      if (code < 200 || code >= 300) {
        try { socket.on("error", () => {}); socket.destroy(); } catch {}
        done(new Error(`Proxy CONNECT failed with HTTP ${code}`));
        return;
      }
      const handoffErr = () => {};
      socket.on("error", handoffErr);
      socket._hakimiHandoffErr = handoffErr;
      try { socket.setTimeout(0); } catch {}
      if (head && head.length > 0) {
        try { socket.unshift(head); } catch {}
      }
      done(null, socket);
    });
    req.on("error", (err) => done(err));
    req.once("close", () => {
      if (!settled) done(new Error("Proxy CONNECT closed before tunnel established"));
    });
    req.end();
  });
}

function openSocks5Tunnel(proxy, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock = net.connect(proxy.port, proxy.hostname);
    let stage = "greeting";
    let buf = Buffer.alloc(0);

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.removeListener("data", onData); } catch {}
      try { sock.destroy(); } catch {}
      reject(err);
    };
    const timer = setTimeout(() => {
      fail(new Error(`SOCKS5 tunnel timeout (${timeoutMs}ms)`));
    }, timeoutMs);

    const sendConnectRequest = () => {
      const cleanHost = stripBrackets(targetHost);
      let atyp = 0x03;
      let addrBuf;
      if (net.isIPv4(cleanHost)) {
        atyp = 0x01;
        addrBuf = Buffer.from(cleanHost.split(".").map((n) => Number(n) & 0xff));
      } else if (net.isIPv6(cleanHost)) {
        atyp = 0x04;
        addrBuf = ipv6ToBuffer16(cleanHost);
        if (!addrBuf) {
          fail(new Error(`Invalid IPv6 target for SOCKS5: ${cleanHost}`));
          return;
        }
      } else {
        const hostBytes = Buffer.from(cleanHost, "utf8");
        if (hostBytes.length === 0 || hostBytes.length > 255) {
          fail(new Error(`Invalid domain length for SOCKS5: ${cleanHost}`));
          return;
        }
        atyp = 0x03;
        addrBuf = Buffer.concat([Buffer.from([hostBytes.length]), hostBytes]);
      }
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(targetPort & 0xffff, 0);
      stage = "connect";
      sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, atyp]), addrBuf, portBuf]));
    };

    const onData = (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      while (!settled) {
        if (stage === "greeting") {
          if (buf.length < 2) return;
          const ver = buf[0];
          const method = buf[1];
          buf = buf.subarray(2);
          if (ver !== 0x05) {
            fail(new Error(`Invalid SOCKS5 greeting version: ${ver}`));
            return;
          }
          if (method === 0x00) {
            sendConnectRequest();
            continue;
          }
          if (method === 0x02 && Boolean(proxy.username || proxy.password)) {
            const uBuf = Buffer.from(proxy.username || "", "utf8");
            const pBuf = Buffer.from(proxy.password || "", "utf8");
            if (uBuf.length > 255 || pBuf.length > 255) {
              fail(new Error("SOCKS5 credentials exceed 255 bytes"));
              return;
            }
            stage = "auth";
            sock.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
            continue;
          }
          fail(new Error(`SOCKS5 proxy rejected authentication (method=0x${method.toString(16)})`));
          return;
        }
        if (stage === "auth") {
          if (buf.length < 2) return;
          const authVer = buf[0];
          const status = buf[1];
          buf = buf.subarray(2);
          if (authVer !== 0x01 || status !== 0x00) {
            fail(new Error(`SOCKS5 authentication failed (status=0x${status.toString(16)})`));
            return;
          }
          sendConnectRequest();
          continue;
        }
        if (stage === "connect") {
          if (buf.length < 4) return;
          const ver = buf[0];
          const rep = buf[1];
          const atyp = buf[3];
          if (ver !== 0x05) {
            fail(new Error(`Invalid SOCKS5 reply version: ${ver}`));
            return;
          }
          if (rep !== 0x00) {
            fail(new Error(`SOCKS5 CONNECT failed (reply=0x${rep.toString(16)})`));
            return;
          }
          let totalLen = 0;
          if (atyp === 0x01) totalLen = 4 + 4 + 2;
          else if (atyp === 0x04) totalLen = 4 + 16 + 2;
          else if (atyp === 0x03) {
            if (buf.length < 5) return;
            totalLen = 4 + 1 + buf[4] + 2;
          } else {
            fail(new Error(`Invalid SOCKS5 reply ATYP: 0x${atyp.toString(16)}`));
            return;
          }
          if (buf.length < totalLen) return;
          const rem = buf.subarray(totalLen);
          settled = true;
          clearTimeout(timer);
          sock.removeListener("data", onData);
          const handoffErr = () => {};
          sock.on("error", handoffErr);
          sock.removeListener("error", fail);
          sock._hakimiHandoffErr = handoffErr;
          try { sock.setTimeout(0); } catch {}
          if (rem.length > 0) {
            try { sock.unshift(rem); } catch {}
          }
          resolve(sock);
          return;
        }
      }
    };

    sock.once("connect", () => {
      const hasAuth = Boolean(proxy.username || proxy.password);
      sock.write(hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]));
    });
    sock.on("data", onData);
    sock.on("error", fail);
    sock.once("close", () => {
      if (!settled) fail(new Error("SOCKS5 connection closed before tunnel established"));
    });
  });
}

async function sendSingleGet(parsed, headers, timeoutMs, proxy, opts = {}) {
  const cleanTargetHost = stripBrackets(parsed.hostname);
  const manageBodyTimeout = Boolean(opts.stallTimeoutMs || opts.idleTimeoutMs || opts.manageBodyTimeout);

  // Tunneled HTTPS via HTTP CONNECT or SOCKS5, or tunneled HTTP via SOCKS5
  if (proxy && (parsed.protocol === "https:" || proxy.type === "socks5")) {
    const targetPort = Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
    const tunnelSocket =
      proxy.type === "socks5"
        ? await openSocks5Tunnel(proxy, cleanTargetHost, targetPort, Math.min(timeoutMs, 15000))
        : await openHttpConnectTunnel(proxy, cleanTargetHost, targetPort, Math.min(timeoutMs, 15000));

    return new Promise((resolve, reject) => {
      let settled = false;
      const isHttps = parsed.protocol === "https:";
      let connSocket = tunnelSocket;
      if (isHttps) {
        const tlsOpts = { socket: tunnelSocket, host: cleanTargetHost };
        if (!net.isIP(cleanTargetHost)) {
          tlsOpts.servername = cleanTargetHost;
        }
        connSocket = tls.connect(tlsOpts);
      }

      const fail = (err) => {
        if (settled) return;
        settled = true;
        try { connSocket.destroy(); } catch {}
        if (connSocket !== tunnelSocket) {
          try { tunnelSocket.destroy(); } catch {}
        }
        reject(err);
      };
      connSocket.on("error", fail);
      if (connSocket !== tunnelSocket) {
        tunnelSocket.on("error", fail);
      }
      if (tunnelSocket._hakimiHandoffErr) {
        tunnelSocket.removeListener("error", tunnelSocket._hakimiHandoffErr);
        delete tunnelSocket._hakimiHandoffErr;
      }

      const lib = isHttps ? https : http;
      const tunnelAgent = isHttps ? new https.Agent({ keepAlive: false }) : new http.Agent({ keepAlive: false });
      tunnelAgent.createConnection = () => connSocket;

      const req = lib.request(
        {
          hostname: cleanTargetHost,
          port: targetPort,
          path: `${parsed.pathname}${parsed.search}`,
          method: "GET",
          headers,
          agent: tunnelAgent,
        },
        (res) => {
          if (settled) {
            res.on("error", () => {});
            res.destroy();
            return;
          }
          settled = true;
          if (manageBodyTimeout) {
            try { req.setTimeout(0); } catch {}
          }
          resolve(res);
        }
      );
      req.setTimeout(timeoutMs, () => {
        const err = new Error(`Request timeout (${timeoutMs}ms)`);
        req.destroy(err);
        fail(err);
      });
      req.on("error", fail);
      req.end();
    });
  }

  // Plain HTTP via HTTP/HTTPS forward proxy
  if (proxy && parsed.protocol === "http:") {
    return new Promise((resolve, reject) => {
      let settled = false;
      const proxyLib = proxy.protocol === "https:" ? https : http;
      const reqHeaders = { ...headers, Host: parsed.host };
      if (proxy.auth) reqHeaders["Proxy-Authorization"] = proxy.auth;
      const req = proxyLib.request(
        {
          host: proxy.hostname,
          port: proxy.port,
          method: "GET",
          path: parsed.href,
          headers: reqHeaders,
          agent: false,
          ...buildProxyTlsOptions(proxy),
        },
        (res) => {
          if (settled) {
            res.on("error", () => {});
            res.destroy();
            return;
          }
          settled = true;
          if (manageBodyTimeout) {
            try { req.setTimeout(0); } catch {}
          }
          resolve(res);
        }
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Request timeout (${timeoutMs}ms)`));
      });
      req.on("error", (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });
      req.end();
    });
  }

  // Direct request
  return new Promise((resolve, reject) => {
    let settled = false;
    const lib = parsed.protocol === "http:" ? http : https;
    const reqOpts = { headers };
    if (parsed.protocol === "https:" && net.isIP(cleanTargetHost)) {
      reqOpts.servername = "";
    }
    const req = lib.get(parsed, reqOpts, (res) => {
      if (settled) {
        res.on("error", () => {});
        res.destroy();
        return;
      }
      settled = true;
      if (manageBodyTimeout) {
        try { req.setTimeout(0); } catch {}
      }
      resolve(res);
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Request timeout (${timeoutMs}ms)`));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export async function requestWithRedirects(urlStr, opts = {}, redirectsLeft = 8) {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported protocol: ${parsed.protocol}`);
  }
  const timeoutMs = Number(opts.timeoutMs) || 15000;
  const extraHeaders = opts.headers && typeof opts.headers === "object" ? opts.headers : {};
  const headers = {
    "User-Agent": opts.userAgent || "antigravity-hakimi-theme-updater",
    Accept: opts.accept || "*/*",
    "Cache-Control": "no-cache",
    ...extraHeaders,
  };
  const proxy = opts.noProxy ? null : await resolveProxyForUrl(parsed, opts.proxyOpts);
  let res;
  try {
    res = await sendSingleGet(parsed, headers, timeoutMs, proxy, opts);
  } catch (err) {
    if (proxy && !isOriginTlsError(err)) {
      invalidateProxyCache();
      try {
        res = await sendSingleGet(parsed, headers, timeoutMs, null, opts);
      } catch (directErr) {
        throw new Error(`Proxy (${err?.message || err}); direct (${directErr?.message || directErr})`);
      }
    } else {
      throw err;
    }
  }
  const code = res.statusCode || 0;
  if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
    if (opts.followRedirects === false) {
      return res;
    }
    res.on("error", () => {});
    res.destroy();
    if (redirectsLeft <= 0) {
      throw new Error("Too many redirects while contacting update server");
    }
    const nextUrl = new URL(res.headers.location, urlStr).toString();
    const nextParsed = new URL(nextUrl);
    if (
      parsed.protocol === "https:" &&
      nextParsed.protocol === "http:" &&
      !opts.allowDowngrade &&
      !isLoopbackHost(nextParsed.hostname)
    ) {
      throw new Error(`Blocked insecure HTTPS->HTTP redirect: ${nextUrl}`);
    }
    if (typeof opts.validateRedirect === "function" && !opts.validateRedirect(nextUrl)) {
      throw new Error(`Blocked redirect to untrusted URL: ${nextUrl}`);
    }
    let nextOpts = opts;
    if (nextParsed.origin !== parsed.origin && opts.headers) {
      const stripped = { ...opts.headers };
      for (const key of Object.keys(stripped)) {
        if (/^(?:authorization|proxy-authorization|cookie)$/i.test(key)) delete stripped[key];
      }
      nextOpts = { ...opts, headers: stripped };
    }
    return requestWithRedirects(nextUrl, nextOpts, redirectsLeft - 1);
  }
  return res;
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
  const expectedBlob = opts.expectedGitBlob;
  const blobHash = expectedBlob && createGitBlobHash(expectedBlob.size);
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
      // The response may fail before the asynchronous file open has even completed.
      const cleanup = () => {
        try { fs.unlinkSync(destPath); } catch {}
        reject(err);
      };
      if (out.closed) return cleanup();
      out.once("close", cleanup);
      out.destroy();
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
      if (received > maxBytes || (expectedBlob && received > expectedBlob.size)) {
        fail(new Error("Archive exceeds maximum size limit"));
        return;
      }
      blobHash?.update(chunk);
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
    out.on("close", () => {
      if (settled) return;
      clearIdle();
      if (!out.writableFinished || !res.complete || (totalBytes > 0 && received < totalBytes)) {
        fail(new Error(`Incomplete download (${received}/${totalBytes || "?"} bytes)`));
        return;
      }
      if (minBytes > 0 && received < minBytes) {
        fail(new Error(`Downloaded file too small (${received} bytes)`));
        return;
      }
      if (expectedBlob && (received !== expectedBlob.size || blobHash.digest("hex") !== expectedBlob.sha)) {
        fail(new Error(`Git blob mismatch: ${expectedBlob.relPosix}`));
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

function createGitBlobHash(size) {
  return crypto.createHash("sha1").update(`blob ${size}\0`);
}

function computeGitBlobShaFromBuffer(buf) {
  return createGitBlobHash(buf.length).update(buf).digest("hex");
}

async function localFileMatchesGitSha(filePath, targetSha, expectedSize) {
  try {
    // Large media are binary. Do not allocate an entire wallpaper video or
    // block /health while comparing the installed tree with the Git manifest.
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return false;
    if (stat.size >= 4 * 1024 * 1024) {
      if (stat.size !== expectedSize) return false;
      const hash = createGitBlobHash(stat.size);
      for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
      return hash.digest("hex") === targetSha;
    }
    const buf = await fs.promises.readFile(filePath);
    if (computeGitBlobShaFromBuffer(buf) === targetSha) return true;
    // On Windows with core.autocrlf=true or UTF-8 BOM normalized .ps1/.bat files, compare CRLF/LF and optional BOM variants symmetrically
    if (buf.length < 4 * 1024 * 1024 && !buf.includes(0x00)) {
      const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
      const rawTxt = buf.toString("utf8");
      const noBomTxt = hasBom ? rawTxt.slice(1) : rawTxt;
      const lfTxt = noBomTxt.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      const crlfTxt = lfTxt.replace(/\n/g, "\r\n");
      const candidates = new Set([lfTxt, crlfTxt, "\uFEFF" + lfTxt, "\uFEFF" + crlfTxt]);
      if (hasBom && buf.includes(0x0d)) candidates.add(rawTxt.replace(/\r\n/g, "\n"));
      for (const cand of candidates) {
        if (computeGitBlobShaFromBuffer(Buffer.from(cand, "utf8")) === targetSha) return true;
      }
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

function getOptionalGitHubAuthHeaders() {
  const tok = String(process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "").trim();
  return tok ? { Authorization: `Bearer ${tok}` } : {};
}

// Real-time Git Smart HTTP ref discovery (`Cache-Control: no-cache, max-age=0` & exempt from api.github.com 60/hr IP rate limit)
export async function fetchLiveGitHubRefs({
  repo = DEFAULT_REPO,
  branch = DEFAULT_BRANCH,
  timeoutMs = 8000,
  proxyOpts,
} = {}) {
  const url = `https://github.com/${repo}.git/info/refs?service=git-upload-pack`;
  const raw = await httpFetchText(url, {
    userAgent: "git/2.43.0",
    accept: "application/x-git-upload-pack-advertisement, */*",
    timeoutMs,
    maxBytes: 512 * 1024,
    proxyOpts,
  });
  let branchSha = "";
  let highestTagVer = "";
  let highestTagRaw = "";
  const wantRef = `refs/heads/${branch}`;
  const re = /([0-9a-f]{40})\s+([^\s\0]+)/gi;
  let m;
  while ((m = re.exec(raw)) !== null) {
    const sha = m[1].toLowerCase();
    const ref = m[2];
    if (ref === wantRef) {
      branchSha = sha;
    } else if (ref.startsWith("refs/tags/")) {
      const cleanTag = ref.slice("refs/tags/".length).replace(/\^\{\}$/, "");
      if (/^[vV]?\d+(?:\.\d+)+$/.test(cleanTag)) {
        const ver = cleanTag.replace(/^[vV]/, "");
        if (!highestTagVer || compareVersions(ver, highestTagVer) > 0) {
          highestTagVer = ver;
          highestTagRaw = cleanTag;
        }
      }
    }
  }
  return {
    // HEAD can point at a different channel. Let the branch-specific API handle a missing ref.
    branchSha,
    highestTagVer,
    highestTagRaw,
  };
}

// Real-time GitHub Web `releases/latest` 302 Location probe (0s CDN delay & exempt from api.github.com 60/hr IP rate limit)
export async function fetchLatestReleaseRedirectTag({
  repo = DEFAULT_REPO,
  userAgent,
  timeoutMs = 8000,
  proxyOpts,
} = {}) {
  const url = `https://github.com/${repo}/releases/latest`;
  const res = await requestWithRedirects(url, {
    userAgent: userAgent || "antigravity-hakimi-theme-updater",
    accept: "text/html,application/xhtml+xml,*/*",
    timeoutMs,
    followRedirects: false,
    proxyOpts,
  });
  const loc = String(res.headers?.location || "");
  res.on("error", () => {});
  res.resume();
  const m = loc.match(/\/releases\/tag\/([^/?#]+)/i);
  if (!m || !m[1]) return null;
  const tagRaw = safeDecodeUriComponent(m[1]).trim();
  if (!/^[vV]?\d+(?:\.\d+)+$/.test(tagRaw)) return null;
  return {
    tagRaw,
    tagVer: tagRaw.replace(/^[vV]/, ""),
  };
}

export async function diffLocalFilesAgainstRemoteTree({
  repo = DEFAULT_REPO,
  branch = DEFAULT_BRANCH,
  commitSha = "",
  targetRoot,
  preserveCustomWallpaper = false,
  userAgent,
} = {}) {
  if (repo !== DEFAULT_REPO || !targetRoot || !fs.existsSync(targetRoot)) return null;
  const ghHeaders = getOptionalGitHubAuthHeaders();
  let resolvedSha = String(commitSha || "").trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(resolvedSha)) {
    try {
      const liveRefs = await fetchLiveGitHubRefs({ repo, branch, timeoutMs: 8000 });
      if (liveRefs?.branchSha && /^[0-9a-f]{40}$/i.test(liveRefs.branchSha)) {
        resolvedSha = liveRefs.branchSha.toLowerCase();
      }
    } catch {}
  }
  if (!/^[0-9a-f]{40}$/.test(resolvedSha)) {
    const refJson = JSON.parse(
      await httpFetchText(`https://api.github.com/repos/${repo}/git/ref/heads/${encodeBranchRefPath(branch)}`, {
        accept: "application/vnd.github+json",
        headers: ghHeaders,
        userAgent,
        timeoutMs: 10000,
      })
    );
    resolvedSha = String(refJson?.object?.sha || "").trim().toLowerCase();
  }
  if (!/^[0-9a-f]{40}$/.test(resolvedSha)) return null;

  const treeJson = JSON.parse(
    await httpFetchText(`https://api.github.com/repos/${repo}/git/trees/${resolvedSha}?recursive=1`, {
      accept: "application/vnd.github+json",
      headers: ghHeaders,
      userAgent,
      timeoutMs: 12000,
    })
  );
  if (!treeJson || treeJson.truncated || !Array.isArray(treeJson.tree)) return null;

  const changed = [];
  let totalFiles = 0;
  for (const item of treeJson.tree) {
    if (item?.type !== "blob") continue;
    if (item.mode === "120000" || !/^[0-9a-f]{40}$/i.test(item.sha) || !Number.isSafeInteger(item.size) || item.size < 0) {
      throw new Error("Invalid Git tree entry");
    }
    const relPosix = item.path;
    const destPath = checkedUpdatePath(targetRoot, relPosix, preserveCustomWallpaper);
    if (destPath === null) continue;
    totalFiles += 1;
    const sha = item.sha.toLowerCase();
    if (!(await localFileMatchesGitSha(destPath, sha, item.size))) {
      changed.push({ relPosix, sha, size: item.size });
    }
  }
  const totalBytes = changed.reduce((acc, f) => acc + Math.max(1, f.size), 0);
  return {
    verified: true,
    commitSha: resolvedSha,
    changed,
    changedCount: changed.length,
    totalBytes,
    totalFiles,
  };
}

async function tryFastDeltaSync({
  repo = DEFAULT_REPO,
  branch = DEFAULT_BRANCH,
  targetRoot,
  workDir,
  preserveCustomWallpaper = false,
  prefetchedTreeDiff = null,
  maxFiles = 48,
  maxTotalBytes = 0,
  onProgress,
  userAgent,
}) {
  if (repo !== DEFAULT_REPO) return null;
  // Only use delta sync when the local directory already has the heavy media baseline
  const hasBaseline =
    fs.existsSync(path.join(targetRoot, "gemini-loop", "sheets", "manifest.json")) &&
    fs.existsSync(path.join(targetRoot, "themes", "custom", "bg.mp4"));
  if (!hasBaseline) return null;

  const diff =
    prefetchedTreeDiff &&
    prefetchedTreeDiff.verified &&
    /^[0-9a-f]{40}$/i.test(String(prefetchedTreeDiff.commitSha || "")) &&
    Array.isArray(prefetchedTreeDiff.changed)
      ? prefetchedTreeDiff
      : await diffLocalFilesAgainstRemoteTree({
          repo,
          branch,
          targetRoot,
          preserveCustomWallpaper,
          userAgent,
        });
  if (!diff || !diff.verified) return null;
  const { commitSha, changed, totalBytes } = diff;

  // If too many files or bytes changed (e.g. major asset overhaul), let compressed zip archive handle it
  if (changed.length > maxFiles) return null;
  if (maxTotalBytes > 0 && totalBytes > maxTotalBytes) return null;

  const deltaRoot = path.join(workDir, "delta");
  try { fs.rmSync(deltaRoot, { recursive: true, force: true }); } catch {}
  fs.mkdirSync(deltaRoot, { recursive: true });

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
  const concurrency = Math.min(4, changed.length);
  const worker = async () => {
    while (cursor < changed.length) {
      const idx = cursor++;
      const item = changed[idx];
      const rawUrl = `https://raw.githubusercontent.com/${repo}/${commitSha}/${encodePosixRelPath(item.relPosix)}`;
      const stagePath = path.join(deltaRoot, item.relPosix.split("/").join(path.sep));
      inFlightBytes.set(idx, 0);
      await httpDownloadFile(rawUrl, stagePath, {
        userAgent,
        expectedGitBlob: item,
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

  // Stop scheduling on failure and drain active writes before ZIP fallback or cleanup.
  let failure;
  await Promise.all(Array.from({ length: concurrency }, () => worker().catch((err) => {
    cursor = changed.length;
    failure ??= err;
  })));
  if (failure) throw failure;
  return { srcRoot: deltaRoot, changedCount: changed.length, totalBytes, commitSha };
}

export async function checkRemoteVersion({
  currentVersion,
  currentEpoch = 1,
  currentCommitSha = "",
  repo = DEFAULT_REPO,
  branch = DEFAULT_BRANCH,
  versionApiUrl = "",
  versionJsonUrl = "",
  companionRawUrl = "",
  defaultZipUrl = "",
  targetRoot = "",
  preserveCustomWallpaper = false,
  verifyHashes = false,
  includeTreeDiff = false,
  userAgent,
} = {}) {
  const cleanBranch = String(branch || DEFAULT_BRANCH).trim() || DEFAULT_BRANCH;
  const isStableTrack = isStableBranch(cleanBranch);
  const encBranchPath = encodeBranchRefPath(cleanBranch);
  const encBranchQuery = encodeURIComponent(cleanBranch);
  const effDefaultZipUrl = defaultZipUrl || `https://github.com/${repo}/archive/refs/heads/${encBranchPath}.zip`;
  const apiUrl = `https://api.github.com/repos/${repo}/contents/gemini-loop/version.json?ref=${encBranchQuery}`;
  const rawBase = `https://raw.githubusercontent.com/${repo}/${encBranchPath}/gemini-loop`;
  const effVersionApiUrl = versionApiUrl || apiUrl;
  const effVersionJsonUrl = versionJsonUrl || `${rawBase}/version.json`;
  const effCompanionRawUrl = companionRawUrl || `${rawBase}/loop-companion.mjs`;

  const bust = `t=${Date.now()}`;
  const sep = (u) => (u.includes("?") ? "&" : "?");
  const ghHeaders = effVersionApiUrl === apiUrl ? getOptionalGitHubAuthHeaders() : {};
  const isOfficialGitHubSource =
    repo === DEFAULT_REPO &&
    effVersionApiUrl === apiUrl &&
    effVersionJsonUrl === `${rawBase}/version.json` &&
    effCompanionRawUrl === `${rawBase}/loop-companion.mjs`;

  let best = null;
  const adoptCandidate = (cand) => {
    if (!cand || !cand.remoteVersion) return;
    const normalizedCand = {
      ...cand,
      versionEpoch: normalizeVersionEpoch(cand.versionEpoch),
      displayVersion: typeof cand.displayVersion === "string" ? cand.displayVersion.trim() : "",
      stableBranch: isValidStableBranchName(cand.stableBranch) ? String(cand.stableBranch).trim() : "",
    };
    if (!best) {
      best = normalizedCand;
      return;
    }
    const cmp = compareVersionEpochs(
      normalizedCand.remoteVersion,
      normalizedCand.versionEpoch,
      best.remoteVersion,
      best.versionEpoch
    );
    if (cmp > 0) {
      best = {
        ...normalizedCand,
        pack106ZipUrl: normalizedCand.pack106ZipUrl || best.pack106ZipUrl || "",
      };
    } else if (cmp === 0) {
      if (!best.releaseZipUrl && normalizedCand.releaseZipUrl) best.releaseZipUrl = normalizedCand.releaseZipUrl;
      if (!best.codeZipUrl && normalizedCand.codeZipUrl) best.codeZipUrl = normalizedCand.codeZipUrl;
      if (!best.pack106ZipUrl && normalizedCand.pack106ZipUrl) best.pack106ZipUrl = normalizedCand.pack106ZipUrl;
      if (!best.displayVersion && normalizedCand.displayVersion) best.displayVersion = normalizedCand.displayVersion;
      if (!best.stableBranch && normalizedCand.stableBranch) best.stableBranch = normalizedCand.stableBranch;
      if ((!best.notes || !Object.keys(best.notes).length) && normalizedCand.notes && Object.keys(normalizedCand.notes).length) {
        best.notes = normalizedCand.notes;
      }
      if (!best.updatedAt && normalizedCand.updatedAt) best.updatedAt = normalizedCand.updatedAt;
    }
  };

  const tryVersionJson = async (url, acceptHeader, extraHeaders = undefined) => {
    const raw = await httpFetchText(url, {
      accept: acceptHeader,
      headers: extraHeaders,
      userAgent,
      timeoutMs: 10000,
    });
    const j = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (j && typeof j.version === "string" && j.version.trim()) {
      const candVer = j.version.trim().replace(/^[vV]/, "");
      const candEpoch = normalizeVersionEpoch(j.versionEpoch);
      const candDisplayVer = typeof j.displayVersion === "string" ? j.displayVersion.trim().replace(/^[vV]/, "") : "";
      const candStableBranch = isValidStableBranchName(j.stableBranch)
        ? String(j.stableBranch).trim()
        : (isValidStableBranchName(j.branch) && j.branch !== DEFAULT_BRANCH ? String(j.branch).trim() : "");
      let candZipUrl = typeof j.zipUrl === "string" && isAllowedArchiveUrl(j.zipUrl) ? j.zipUrl.trim() : effDefaultZipUrl;
      if (
        !isStableTrack &&
        candZipUrl === `https://github.com/${repo}/archive/refs/heads/${DEFAULT_BRANCH}.zip`
      ) {
        candZipUrl = effDefaultZipUrl;
      }
      adoptCandidate({
        remoteVersion: candVer,
        versionEpoch: candEpoch,
        displayVersion: candDisplayVer,
        stableBranch: candStableBranch,
        zipUrl: candZipUrl,
        releaseZipUrl: archiveUrlMatchesVersion(j.releaseZipUrl, candVer) ? j.releaseZipUrl.trim() : "",
        codeZipUrl: archiveUrlMatchesVersion(j.codeZipUrl, candVer) ? j.codeZipUrl.trim() : "",
        pack106ZipUrl:
          typeof j.pack106ZipUrl === "string" && isAllowedArchiveUrl(j.pack106ZipUrl) ? j.pack106ZipUrl.trim() : "",
        notes: j.notes && typeof j.notes === "object" ? j.notes : {},
        updatedAt: typeof j.updatedAt === "string" ? j.updatedAt : "",
      });
      return true;
    }
    return false;
  };

  let liveBranchSha = "";
  let effectiveBranch = cleanBranch;
  let latestRel = null;

  if (isOfficialGitHubSource) {
    // 1. Zero-CDN-staleness & zero-API-ratelimit real-time discovery:
    //    - Git Smart HTTP `info/refs` yields exact millisecond-live `refs/heads/<branch>` 40-char commit SHA
    //    - GitHub Web `releases/latest` 302 Location yields exact published latest stable release tag (stable track ONLY)
    const [refsSettled, relSettled] = await Promise.allSettled([
      fetchLiveGitHubRefs({ repo, branch: cleanBranch, timeoutMs: 8000 }),
      isStableTrack
        ? fetchLatestReleaseRedirectTag({ repo, userAgent, timeoutMs: 8000 })
        : Promise.resolve(null),
    ]);
    if (refsSettled.status === "fulfilled" && refsSettled.value?.branchSha) {
      liveBranchSha = refsSettled.value.branchSha;
    }
    if (isStableTrack && relSettled.status === "fulfilled" && relSettled.value?.tagVer) {
      latestRel = relSettled.value;
    }

    // 2. Fetch version.json by immutable 40-char commit SHA -> 100% Fastly CDN cache miss (0s delay, 0 API quota!)
    if (liveBranchSha) {
      try {
        await tryVersionJson(
          `https://raw.githubusercontent.com/${repo}/${liveBranchSha}/gemini-loop/version.json`,
          "application/json"
        );
      } catch {}

      // On dev branch, also cross-check `const VERSION` header in loop-companion.mjs
      // so commits that bumped `VERSION` before updating `version.json` are still surfaced immediately.
      if (!isStableTrack) {
        try {
          const headSlice = await httpFetchText(
            `https://raw.githubusercontent.com/${repo}/${liveBranchSha}/gemini-loop/loop-companion.mjs`,
            {
              headers: { Range: "bytes=0-4095" },
              userAgent,
              timeoutMs: 8000,
            }
          );
          const mVer = headSlice.match(/const\s+VERSION\s*=\s*"([^"]+)"/);
          if (mVer && mVer[1]) {
            adoptCandidate({
              remoteVersion: mVer[1].trim().replace(/^[vV]/, ""),
              versionEpoch: best ? best.versionEpoch : normalizeVersionEpoch(currentEpoch),
              zipUrl: effDefaultZipUrl,
              releaseZipUrl: "",
              codeZipUrl: "",
              pack106ZipUrl: "",
              notes: {},
              updatedAt: "",
            });
          }
        } catch {}
      }
    }

    // 3. Cross-check against published `releases/latest` tag (stable track ONLY — never mix stable Releases into dev!).
    //    Always inspect `releases/latest`'s version.json when its tag differs from the branch version so an Epoch-2
    //    release (e.g. `v2.3`, versionEpoch=2) smoothly supersedes legacy Epoch-1 `v11.x` builds.
    if (isStableTrack && latestRel) {
      const encTag = encodeURIComponent(latestRel.tagRaw);
      const needsTagMeta = !best || best.remoteVersion.toLowerCase() !== latestRel.tagVer.toLowerCase();
      if (needsTagMeta) {
        try {
          await tryVersionJson(
            `https://raw.githubusercontent.com/${repo}/${encTag}/gemini-loop/version.json`,
            "application/json"
          );
        } catch {}
      }
      if (!best || compareVersionEpochs(latestRel.tagVer, 1, best.remoteVersion, best.versionEpoch) > 0) {
        adoptCandidate({
          remoteVersion: latestRel.tagVer,
          versionEpoch: 1,
          zipUrl: effDefaultZipUrl,
          releaseZipUrl: `https://github.com/${repo}/releases/download/${encTag}/antigravity-hakimi-theme-${encTag}.zip`,
          codeZipUrl: `https://github.com/${repo}/releases/download/${encTag}/antigravity-hakimi-code-${encTag}.zip`,
          pack106ZipUrl: `https://github.com/${repo}/releases/download/${encTag}/antigravity-hakimi-106-pack.zip`,
          notes: {},
          updatedAt: "",
        });
      }
    }

    // 3b. If the winning stable release advertises a migrated `release/v2.x` branch different from `cleanBranch`,
    //     resolve its live SHA so hash-diff & delta sync seamlessly migrate the client onto that release branch.
    if (isStableTrack && best?.stableBranch && best.stableBranch !== cleanBranch) {
      try {
        const migRefs = await fetchLiveGitHubRefs({ repo, branch: best.stableBranch, timeoutMs: 8000 });
        if (migRefs?.branchSha) {
          effectiveBranch = best.stableBranch;
          liveBranchSha = migRefs.branchSha;
        }
      } catch {}
    }
  }

  // 4. Fallback chain when Git Smart HTTP / web redirect are filtered by strict corporate proxies or custom URLs are used
  if (!best) {
    try {
      await tryVersionJson(effVersionApiUrl, "application/vnd.github.raw+json", ghHeaders);
    } catch {}
  }

  if (!best) {
    try {
      await tryVersionJson(`${effVersionJsonUrl}${sep(effVersionJsonUrl)}${bust}`, "application/json");
    } catch {}
  }

  if (!best) {
    const rawCompUrl =
      isOfficialGitHubSource && liveBranchSha
        ? `https://raw.githubusercontent.com/${repo}/${liveBranchSha}/gemini-loop/loop-companion.mjs`
        : `${effCompanionRawUrl}${sep(effCompanionRawUrl)}${bust}`;
    const jsText = await httpFetchText(rawCompUrl, { userAgent });
    const m = jsText.match(/const\s+VERSION\s*=\s*"([^"]+)"/);
    if (!m || !m[1]) {
      throw new Error("Could not determine remote version");
    }
    adoptCandidate({
      remoteVersion: m[1].trim().replace(/^[vV]/, ""),
      versionEpoch: normalizeVersionEpoch(currentEpoch),
      zipUrl: effDefaultZipUrl,
      releaseZipUrl: "",
      codeZipUrl: "",
      pack106ZipUrl: "",
      notes: {},
      updatedAt: "",
    });
  }

  const curClean = String(currentVersion || "0").trim().replace(/^[vV]/, "");
  const curEpochClean = normalizeVersionEpoch(currentEpoch);
  const remoteEpochClean = normalizeVersionEpoch(best.versionEpoch);
  const versionCmp = compareVersionEpochs(best.remoteVersion, remoteEpochClean, curClean, curEpochClean);
  const versionUp = versionCmp > 0;
  const channelSwitch =
    isStableTrack &&
    parseSemverParts(curClean).pre.length > 0 &&
    parseSemverParts(best.remoteVersion).pre.length === 0 &&
    (remoteEpochClean > curEpochClean || curClean.toLowerCase() !== best.remoteVersion.toLowerCase());
  const cleanCurSha = String(currentCommitSha || "").trim().toLowerCase();
  const devShaChanged =
    !isStableTrack &&
    Boolean(liveBranchSha) &&
    (!cleanCurSha || liveBranchSha.toLowerCase() !== cleanCurSha);
  let devCommitUpdated =
    !isStableTrack &&
    versionCmp === 0 &&
    Boolean(liveBranchSha) &&
    Boolean(cleanCurSha) &&
    liveBranchSha.toLowerCase() !== cleanCurSha;

  // Verify local file Git SHA-1 hashes against the remote tree before deciding whether a pull is needed.
  let hashDiff = null;
  const canHashVerify =
    isOfficialGitHubSource &&
    Boolean(targetRoot) &&
    fs.existsSync(path.join(targetRoot, "gemini-loop", "loop-companion.mjs")) &&
    Boolean(liveBranchSha);
  const shouldHashVerify =
    canHashVerify &&
    (Boolean(verifyHashes) ||
      versionUp ||
      channelSwitch ||
      (!isStableTrack && versionCmp >= 0 && devShaChanged));
  if (shouldHashVerify) {
    try {
      hashDiff = await diffLocalFilesAgainstRemoteTree({
        repo,
        branch: effectiveBranch,
        commitSha: liveBranchSha,
        targetRoot,
        preserveCustomWallpaper,
        userAgent,
      });
    } catch {
      hashDiff = null;
    }
  }

  let hasUpdate = versionUp || channelSwitch || devCommitUpdated;
  if (!isStableTrack) {
    if (versionCmp < 0) {
      // Never offer a downgrade when local dev build is newer than remote dev HEAD.
      hasUpdate = false;
      devCommitUpdated = false;
    } else if (versionCmp === 0 && Boolean(cleanCurSha) && liveBranchSha && liveBranchSha.toLowerCase() === cleanCurSha) {
      // Remote dev HEAD has not moved since the last verified sync; keep uncommitted local edits untouched.
      hasUpdate = false;
      devCommitUpdated = false;
    } else if (hashDiff && hashDiff.verified) {
      // On dev, local Git SHA-1 hash verification is the source of truth:
      // pull ONLY when at least one tracked file's hash actually differs from remote dev HEAD.
      hasUpdate = hashDiff.changedCount > 0;
      devCommitUpdated = hashDiff.changedCount > 0 && !versionUp;
    }
  } else if (hashDiff && hashDiff.verified && hasUpdate && hashDiff.changedCount === 0) {
    // On stable, if every tracked file already matches remote tree byte-for-byte, no pull is needed.
    hasUpdate = false;
  }

  const effectiveDefaultZip =
    effectiveBranch === cleanBranch
      ? effDefaultZipUrl
      : `https://github.com/${repo}/archive/refs/heads/${encodeBranchRefPath(effectiveBranch)}.zip`;
  const out = {
    currentVersion: String(currentVersion || "0"),
    currentEpoch: curEpochClean,
    remoteVersion: best.remoteVersion,
    remoteEpoch: remoteEpochClean,
    displayVersion: best.displayVersion || best.remoteVersion,
    stableBranch: best.stableBranch || (isStableTrack ? effectiveBranch : ""),
    hasUpdate,
    channelSwitch,
    devCommitUpdated,
    hashVerified: Boolean(hashDiff?.verified),
    changedFiles: hashDiff?.verified ? hashDiff.changedCount : 0,
    changedBytes: hashDiff?.verified ? hashDiff.totalBytes : 0,
    branch: effectiveBranch,
    commitSha: liveBranchSha || "",
    zipUrl: best.zipUrl || effectiveDefaultZip,
    releaseZipUrl: best.releaseZipUrl || "",
    codeZipUrl: best.codeZipUrl || "",
    pack106ZipUrl: best.pack106ZipUrl || "",
    notes: best.notes || {},
    updatedAt: best.updatedAt || "",
    checkedAt: Date.now(),
  };
  if (includeTreeDiff && hashDiff?.verified) {
    out.treeDiff = hashDiff;
  }
  return out;
}

export async function extractZipArchive(zipPath, extractDir) {
  fs.mkdirSync(extractDir, { recursive: true });
  const platform = process.platform;
  const attempts =
    platform === "win32"
      ? [
          ["tar.exe", ["-xf", zipPath, "-C", extractDir]],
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
        ]
      : [
          ["/usr/bin/unzip", ["-o", "-q", zipPath, "-d", extractDir]],
          ["unzip", ["-o", "-q", zipPath, "-d", extractDir]],
          ["/usr/bin/tar", ["-xf", zipPath, "-C", extractDir]],
          ["tar", ["-xf", zipPath, "-C", extractDir]],
        ];

  let lastErr = null;
  for (let i = 0; i < attempts.length; i++) {
    const [cmd, args] = attempts[i];
    if (i > 0) {
      try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch {}
      fs.mkdirSync(extractDir, { recursive: true });
    }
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

// Git and ZIP paths must name ordinary entries beneath the install root on both platforms.
function checkedUpdatePath(root, relPosix, preserveCustomWallpaper) {
  if (typeof relPosix !== "string" || !relPosix) throw new Error("Missing update path");
  let current = root || "";
  const parts = relPosix.split("/");
  for (const [i, part] of parts.entries()) {
    if (!part || /[\\:\0]|[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) {
      throw new Error(`Invalid update path: ${relPosix}`);
    }
    if (current) current = path.join(current, part);
    // An existing custom wallpaper may itself be a link. Leave preserved entries untouched.
    if (i === parts.length - 1 && shouldPreserveRelPath(relPosix, current, preserveCustomWallpaper)) return null;
    if (current && fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`Refusing to follow update symlink: ${relPosix}`);
    }
  }
  return current;
}

export function shouldPreserveRelPath(relPosix, destPath, preserveCustomWallpaper) {
  if (!relPosix) return true;
  relPosix = relPosix.toLowerCase();
  if (/(?:^|\/)(?:\.git|node_modules|__macosx)(?:\/|$)/.test(relPosix)) return true;
  if (relPosix === ".gitignore" || relPosix === ".gitattributes" || relPosix === ".github" || relPosix.startsWith(".github/")) return true;
  if (relPosix === "gemini-loop/docs/index.bleve" || relPosix.startsWith("gemini-loop/docs/index.bleve/")) return true;
  if (relPosix === "gemini-loop/.video-cache" || relPosix.startsWith("gemini-loop/.video-cache/")) return true;
  const base = path.posix.basename(relPosix);
  if (base === ".ds_store" || base === "thumbs.db" || base === "desktop.ini" || base.startsWith("._")) return true;
  if (base.endsWith(".bleve")) return true;
  if (
    base === "prefs.json" ||
    base === "prefs.json.bak" ||
    base === "last-agy-bin.txt" ||
    base === ".companion-shutdown" ||
    base === "local-updater-patch.mjs" ||
    base === "local-updater-merge-report.json" ||
    relPosix === "gemini-loop/prefs.json"
  ) {
    return true;
  }
  if (
    base === "floating-pet-win.exe" ||
    relPosix === "gemini-loop/floating-pet-win.exe" ||
    base === ".floating-pet-win.sha256"
  ) {
    return true;
  }
  if (
    base.endsWith(".log") ||
    base.endsWith(".pid") ||
    base.endsWith(".tmp.exe") ||
    base.includes(".tmp-") ||
    base.startsWith("__update_")
  ) {
    return true;
  }
  if (
    preserveCustomWallpaper &&
    (relPosix === "themes/custom/bg.mp4" || relPosix === "themes/custom/bg.jpg") &&
    fs.existsSync(destPath)
  ) {
    return true;
  }
  if (
    (/^themes\/gallery\/[^/]+\/bg\.(mp4|jpg)$/i.test(relPosix) ||
      /^themes\/custom\/user_bg\.(mp4|jpg|jpeg|png|webp|mov|m4v|webm)$/i.test(relPosix)) &&
    fs.existsSync(destPath)
  ) {
    return true;
  }
  return false;
}

function sleepSyncMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {}
  }
}

function isPosixExecutableRelPath(relPosix) {
  const lower = relPosix.toLowerCase();
  if (lower.endsWith(".sh") || lower.endsWith(".command")) return true;
  const base = path.posix.basename(lower);
  return base === "install-macos-autostart.mjs" || base === "uninstall.mjs";
}

function writeFileAtomicallyRobust(srcPath, destPath, relPosix) {
  const isPosixShell = /\.(?:sh|command)$/i.test(relPosix);
  const isPowerShell = /\.ps1$/i.test(relPosix);
  const tmpDest = `${destPath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
  const copyInto = (target) => {
    if (isPosixShell) {
      const txt = fs.readFileSync(srcPath, "utf8").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      fs.writeFileSync(target, txt, "utf8");
    } else if (isPowerShell || /\.(?:bat|cmd|vbs)$/i.test(relPosix)) {
      // PowerShell 5.1 on Chinese/CJK Windows (GBK/CP936) requires UTF-8 BOM + CRLF to parse non-ASCII strings cleanly
      let txt = fs.readFileSync(srcPath, "utf8");
      if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1);
      txt = txt.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n/g, "\r\n");
      fs.writeFileSync(target, (isPowerShell ? "\uFEFF" : "") + txt, "utf8");
    } else {
      fs.copyFileSync(srcPath, target);
    }
  };

  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      copyInto(tmpDest);
      // A direct write on rename failure can truncate the live file. Retry the atomic swap instead.
      fs.renameSync(tmpDest, destPath);
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      try { if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest); } catch {}
      const code = err && err.code;
      if (process.platform === "win32" && (code === "EBUSY" || code === "EPERM" || code === "EACCES") && attempt < 4) {
        sleepSyncMs(90 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  if (lastErr) throw lastErr;

  if (process.platform !== "win32" && isPosixExecutableRelPath(relPosix)) {
    try { fs.chmodSync(destPath, 0o755); } catch {}
  }
  try {
    const now = new Date();
    fs.utimesSync(destPath, now, now);
  } catch {}
}

function collectUpdateTree(srcRoot, destRoot, preserveCustomWallpaper = false) {
  const files = [];
  const directories = [];
  const skippedFiles = [];
  if (!fs.lstatSync(srcRoot).isDirectory() || (destRoot && fs.lstatSync(destRoot, { throwIfNoEntry: false })?.isSymbolicLink())) {
    throw new Error("Invalid update directory or symlink");
  }
  const walk = (dir, relDir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const relPosix = relDir ? `${relDir}/${ent.name}` : ent.name;
      const full = path.join(dir, ent.name);
      const destPath = checkedUpdatePath(destRoot, relPosix, preserveCustomWallpaper);
      if (destPath === null) {
        skippedFiles.push(relPosix);
        continue;
      }
      if (ent.isDirectory()) {
        directories.push(destPath);
        walk(full, relPosix);
      } else if (ent.isFile()) {
        files.push({ full, relPosix, destPath });
      } else {
        throw new Error(`Unsupported update entry: ${relPosix}`);
      }
    }
  };
  walk(srcRoot, "");
  return { files, directories, skippedFiles };
}

export function copyTreeSafe(srcRoot, destRoot, { preserveCustomWallpaper = false } = {}) {
  const { files, directories, skippedFiles } = collectUpdateTree(srcRoot, destRoot, preserveCustomWallpaper);
  fs.mkdirSync(destRoot, { recursive: true });
  for (const dir of directories) fs.mkdirSync(dir, { recursive: true });
  // Publish the entry point and version only after their dependencies are in place.
  const priority = ({ relPosix }) => {
    if (/^(?:gemini-loop\/)?version\.json$/i.test(relPosix)) return 2;
    if (/^(?:gemini-loop\/)?loop-companion\.mjs$/i.test(relPosix)) return 1;
    return 0;
  };
  files.sort((a, b) => priority(a) - priority(b));
  for (const { full, destPath, relPosix } of files) {
    writeFileAtomicallyRobust(full, destPath, relPosix);
  }
  return { copied: files.length, skipped: skippedFiles.length, copiedFiles: files.map((f) => f.relPosix), skippedFiles };
}

export async function validateStagedUpdateTree({ copySrc, copyDest, targetRoot, preserveCustomWallpaper } = {}) {
  const errors = [];
  if (!copySrc || !fs.existsSync(copySrc)) {
    return { ok: false, errors: ["Missing staged update directory"] };
  }
  let files;
  try {
    files = collectUpdateTree(copySrc, copyDest, preserveCustomWallpaper).files;
  } catch (err) {
    return { ok: false, errors: [err.message] };
  }

  for (const f of files) {
    const lower = f.relPosix.toLowerCase();
    const base = path.posix.basename(lower);
    if (lower.endsWith(".mjs")) {
      try {
        await execFileAsync(process.execPath, ["--check", f.full], { windowsHide: true, timeout: 15000 });
        // --check alone accepts missing imports. Check the companion's static
        // sibling imports against the staged + installed files without running it.
        if (copyDest && /^(?:gemini-loop\/)?[^/]+\.mjs$/.test(lower)) {
          const source = fs.readFileSync(f.full, "utf8");
          const sibling = /^import\s+(?:[^;"']*?\s+from\s+)?["']\.\/([^/"'\\:]+\.mjs)["']/gm;
          for (const [, name] of source.matchAll(sibling)) {
            const hasModule = [f.full, f.destPath].some(entry =>
              fs.lstatSync(path.join(path.dirname(entry), name), { throwIfNoEntry: false })?.isFile());
            if (!hasModule) errors.push(f.relPosix + ": missing module " + name);
          }
        }
      } catch (err) {
        errors.push(`${f.relPosix}: ${String(err?.stderr || err?.message || err).trim().slice(0, 400)}`);
      }
    } else if (
      lower.endsWith(".json") &&
      (base === "version.json" || base === "manifest.json" || base === "expansion-manifest.json" || lower.startsWith("gemini-loop/"))
    ) {
      try {
        JSON.parse(fs.readFileSync(f.full, "utf8").replace(/^\uFEFF/, ""));
      } catch (err) {
        errors.push(`${f.relPosix}: invalid JSON (${err?.message || err})`);
      }
    }
  }

  // Verify staged updater.mjs export contract in an isolated temp probe directory if included
  const isFlat =
    Boolean(copyDest && targetRoot) &&
    path.resolve(copyDest).toLowerCase() === path.resolve(path.join(targetRoot, "gemini-loop")).toLowerCase();
  const stagedUpdater = isFlat ? path.join(copySrc, "updater.mjs") : path.join(copySrc, "gemini-loop", "updater.mjs");
  if (errors.length === 0 && fs.existsSync(stagedUpdater)) {
    const probeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hakimi-updater-probe-"));
    try {
      const overlay = (dir) => {
        if (!dir || !fs.existsSync(dir)) return;
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!ent.isFile() || ent.name.startsWith("._") || ent.name.includes(".tmp-")) continue;
          const lo = ent.name.toLowerCase();
          if (!lo.endsWith(".mjs") && !lo.endsWith(".js") && !lo.endsWith(".json")) continue;
          if (lo === "prefs.json" || lo === "prefs.json.bak") continue;
          fs.copyFileSync(path.join(dir, ent.name), path.join(probeDir, ent.name));
        }
      };
      if (targetRoot) overlay(path.join(targetRoot, "gemini-loop"));
      overlay(path.dirname(stagedUpdater));
      const probeUrl = pathToFileURL(path.join(probeDir, "updater.mjs")).href;
      const probeCode = `
        const m = await import(${JSON.stringify(probeUrl)});
        for (const k of ["readLocalVersionMeta", "checkRemoteVersion", "applyUpdateFromUrl", "installPack106FromUrl"]) {
          if (typeof m[k] !== "function") { console.error("Missing export: " + k); process.exit(2); }
        }
        process.exit(0);
      `;
      await execFileAsync(process.execPath, ["--input-type=module", "-e", probeCode], {
        windowsHide: true,
        timeout: 15000,
      });
    } catch (err) {
      errors.push(`updater.mjs contract: ${String(err?.stderr || err?.message || err).trim().slice(0, 400)}`);
    } finally {
      try { fs.rmSync(probeDir, { recursive: true, force: true }); } catch {}
    }
  }

  return { ok: errors.length === 0, errors };
}

export async function applyUpdateFromUrl({
  zipUrl,
  codeZipUrl = "",
  fallbackZipUrl = "",
  repo = DEFAULT_REPO,
  branch = DEFAULT_BRANCH,
  targetRoot,
  preserveCustomWallpaper = false,
  prefetchedTreeDiff = null,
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
    let deltaApiFailed = false;
    let lastErr = null;

    // A code-only archive may publish the single-sheet manifest but omit its
    // binaries. Reject that candidate if the installed copy is still a v5 pair.
    const selectZipRoot = () => {
      copySrc = findExtractedPackageRoot(extractDir);
      const nested = fs.existsSync(path.join(copySrc, "gemini-loop", "loop-companion.mjs"));
      copyDest = nested ? targetRoot : path.join(targetRoot, "gemini-loop");
      const prefix = nested ? "gemini-loop/sheets/" : "sheets/";
      const manifest = checkedUpdatePath(copySrc, prefix + "manifest.json");
      if (!fs.existsSync(manifest)) return;
      const { clips } = JSON.parse(fs.readFileSync(manifest, "utf8").replace(/^\uFEFF/, ""));
      for (const name of BUNDLED_STUDIO_CLIPS) {
        const meta = clips?.[name];
        if (meta?.files?.length !== 1 || meta.files[0] !== name + "_0.webp") continue;
        const rel = prefix + meta.files[0];
        const staged = checkedUpdatePath(copySrc, rel);
        if (!sheetFitsGrid(fs.existsSync(staged) ? staged : checkedUpdatePath(copyDest, rel), meta)) {
          throw new Error("Missing or mismatched studio sheet in update: " + rel);
        }
      }
    };

    // Strategy 1: Ultra-fast GitHub Tree delta sync first for small code-only updates (<=24 files & <=12MB)
    // Avoids downloading a ~50MB code+sheets archive when only JS/HTML/JSON files changed.
    if (hasLocalHeavyAssets) {
      try {
        deltaResult = await tryFastDeltaSync({
          repo,
          branch,
          targetRoot,
          workDir,
          preserveCustomWallpaper,
          prefetchedTreeDiff,
          maxFiles: 24,
          maxTotalBytes: 12 * 1024 * 1024,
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
        deltaApiFailed = true;
        deltaResult = null;
      }
    }

    // Strategy 2: Code+core-sheets release zip (single compressed stream, exact Content-Length) when heavy wallpaper exists locally
    if (!deltaResult && validCodeZip) {
      try {
        await downloadZipWithRetries(validCodeZip, "code-zip", 2);
        emit({ stage: "extracting", progressPct: 72, updateMethod: "code-zip" });
        await extractZipArchive(zipPath, extractDir);
        selectZipRoot();
        method = "code-zip";
        extractedZip = true;
      } catch (err) {
        lastErr = err;
        try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch {}
      }
    }

    // Strategy 3: Larger delta sync fallback (up to 96 files) if codeZipUrl is missing/404 and GitHub API is healthy
    if (!extractedZip && !deltaResult && !deltaApiFailed && hasLocalHeavyAssets) {
      try {
        deltaResult = await tryFastDeltaSync({
          repo,
          branch,
          targetRoot,
          workDir,
          preserveCustomWallpaper,
          prefetchedTreeDiff,
          maxFiles: 96,
          maxTotalBytes: 0,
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
          selectZipRoot();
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

    emit({ stage: "extracting", progressPct: 83, updateMethod: method });
    const stageValidation = await validateStagedUpdateTree({ copySrc, copyDest, targetRoot, preserveCustomWallpaper });
    if (!stageValidation.ok) {
      throw new Error(`Staged update validation failed: ${stageValidation.errors.join(" | ")}`);
    }

    emit({ stage: "overwriting", progressPct: 88, updateMethod: method });
    const copyStats = copyTreeSafe(copySrc, copyDest, { preserveCustomWallpaper });
    const newMeta = readLocalVersionMeta(versionJsonPath || path.join(targetRoot, "gemini-loop", "version.json"), "");
    let installedVersion = newMeta.version || "";
    try {
      const compPath = path.join(targetRoot, "gemini-loop", "loop-companion.mjs");
      if (fs.existsSync(compPath)) {
        const fd = fs.openSync(compPath, "r");
        try {
          const headBuf = Buffer.alloc(4096);
          const n = fs.readSync(fd, headBuf, 0, headBuf.length, 0);
          const headStr = headBuf.toString("utf8", 0, n);
          const mVer = headStr.match(/const\s+VERSION\s*=\s*"([^"]+)"/);
          if (mVer && mVer[1]) {
            const compVer = mVer[1].trim().replace(/^[vV]/, "");
            if (!installedVersion || compareVersions(compVer, installedVersion) > 0) {
              installedVersion = compVer;
            }
          }
        } finally {
          try { fs.closeSync(fd); } catch {}
        }
      }
    } catch {}

    return {
      ok: true,
      copyStats,
      method,
      changedCount: deltaResult ? deltaResult.changedCount : copyStats.copied,
      installedVersion,
      commitSha: deltaResult?.commitSha || "",
    };
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

// v5 predates these single-sheet replacements. Pin repairs to the same Git
// blobs as dev.7, never to the moving branch head or the old two-sheet pack.
const BUNDLED_STUDIO_CLIPS = new Set(["act_code", "act_spin", "play_magic_flower", "sea_fu"]);
const STUDIO_REVISION = "41ed02b768f78e05c7a6a5cf9334a9c26dd30cc8";
const STUDIO_REPAIRS = {
  act_code: { sha: "a7a05b2f3104de58f594c3f3647194c8f216d39b", size: 1301692, renderScale: 1.0006, renderOffsetY: 0.0015 },
  act_spin: { sha: "b88760efe0711917318d7b1c680a9f9decd541ac", size: 1963860, renderScale: 0.9926, renderOffsetY: 0.0041 },
  play_magic_flower: { sha: "50a542cbd410e2f069e30dcc7e55381160c4bcc1", size: 1421576, renderScale: 1.0006, renderOffsetY: 0.0149 },
  sea_fu: { sha: "b13a5f59376e0a9b1376e3f2c1baa6f73695c082", size: 1614908, renderScale: 1.0241, renderOffsetY: 0.0031 },
};

function studioClipMeta(name) {
  const spin = name === "act_spin";
  const { renderScale, renderOffsetY } = STUDIO_REPAIRS[name];
  return {
    files: [name + "_0.webp"], duration: spin ? 6.261 : 6.857, fps: spin ? 11.5 : 10.5,
    cols: spin ? 8 : 9, rows: spin ? 9 : 8, framesPerSheet: 72, frames: 72,
    frameW: spin ? 600 : 450, frameH: spin ? 400 : 300, pack: "ext106",
    renderScale, renderOffsetY, ver: "v4",
  };
}

function sheetFitsGrid(file, meta) {
  let fd;
  try {
    if (!fs.lstatSync(file).isFile()) return false;
    fd = fs.openSync(file, "r");
    const h = Buffer.alloc(30);
    if (fs.readSync(fd, h, 0, h.length, 0) !== h.length ||
        h.toString("ascii", 0, 4) !== "RIFF" || h.toString("ascii", 8, 12) !== "WEBP" ||
        h.readUInt32LE(4) + 8 !== fs.fstatSync(fd).size) return false;
    const w = meta.cols * meta.frameW;
    const height = meta.rows * meta.frameH;
    switch (h.toString("ascii", 12, 16)) {
      case "VP8X": return 1 + h.readUIntLE(24, 3) === w && 1 + h.readUIntLE(27, 3) === height;
      case "VP8L": return h[20] === 0x2f && 1 + (h.readUInt16LE(21) & 0x3fff) === w && 1 + ((h.readUInt32LE(21) >>> 14) & 0x3fff) === height;
      case "VP8 ": return (h.readUInt16LE(26) & 0x3fff) === w && (h.readUInt16LE(28) & 0x3fff) === height;
      default: return false;
    }
  } catch { return false; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

// A stale _0 from v5 must not make the repair action disappear in Settings.
export function isStaleStudioClip(sheetsDir, name, meta) {
  if (!BUNDLED_STUDIO_CLIPS.has(name)) return false;
  const expected = studioClipMeta(name);
  return meta.files.length !== 1 || meta.files[0] !== expected.files[0] ||
    !sheetFitsGrid(path.join(sheetsDir, expected.files[0]), expected);
}

export async function installPack106FromUrl({
  packUrl,
  sheetsDir,
  onStage,
  userAgent,
} = {}) {
  const cleanUrl = typeof packUrl === "string" ? packUrl.trim() : "";
  if (!cleanUrl || !isAllowedArchiveUrl(cleanUrl)) {
    throw new Error(`Blocked untrusted 106-action pack URL: ${cleanUrl}`);
  }
  if (!sheetsDir) throw new Error("Missing target sheetsDir");

  const emit = (patch) => {
    if (typeof onStage === "function") onStage(patch);
  };

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hakimi-pack106-"));
  const zipPath = path.join(workDir, "pack106.zip");
  const extractDir = path.join(workDir, "extracted");

  try {
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
        emit({ stage: "downloading", progressPct: 4, downloadedBytes: 0, totalBytes: 0 });
        await httpDownloadFile(cleanUrl, zipPath, {
          userAgent,
          maxBytes: 220 * 1024 * 1024,
          minBytes: 1024 * 1024,
          stallTimeoutMs: 30000,
          onProgress: ({ pct, received, total }) => {
            const mapped =
              typeof pct === "number"
                ? Math.max(4, Math.min(72, Math.round(4 + pct * 0.68)))
                : estimateChunkedProgressPct(received);
            emit({
              stage: "downloading",
              progressPct: mapped,
              downloadedBytes: received,
              totalBytes: total,
            });
          },
        });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        try { if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath); } catch {}
        if (attempt < 2) await new Promise((r) => setTimeout(r, 900));
      }
    }
    if (lastErr) throw lastErr;

    emit({ stage: "extracting", progressPct: 75 });
    await extractZipArchive(zipPath, extractDir);

    const candidateDirs = [
      path.join(extractDir, "sheets"),
      extractDir,
    ];
    try {
      for (const ent of fs.readdirSync(extractDir, { withFileTypes: true })) {
        if (ent.isDirectory()) {
          candidateDirs.push(path.join(extractDir, ent.name, "sheets"));
          candidateDirs.push(path.join(extractDir, ent.name));
        }
      }
    } catch {}

    const CORE_16_CLIPS = new Set([
      "idle", "click_happy", "click_shy", "click_tickle", "click_tsundere", "click_wave",
      "drag", "eat_token", "move_step", "turn",
      "work_think", "work_tool", "work_wait", "work_result", "work_success", "work_error",
    ]);
    const parseLayoutGen = (v) => {
      const m = String(v || "").match(/esrgan(\d+)/i);
      return m ? Number(m[1]) : 0;
    };

    const extManifestCandidates = [
      path.join(extractDir, "expansion-manifest.json"),
      ...candidateDirs.map((d) => path.join(d, "expansion-manifest.json")),
    ];
    const extManifestPath = extManifestCandidates.find((p) => fs.existsSync(p));
    if (!extManifestPath) {
      throw new Error("Invalid 106-action pack archive: missing expansion-manifest.json");
    }
    let extMan = null;
    try {
      extMan = JSON.parse(fs.readFileSync(extManifestPath, "utf8"));
    } catch (err) {
      throw new Error(`Corrupt expansion-manifest.json in 106-action pack: ${err?.message || err}`);
    }
    const extClips = extMan?.clips || extMan;
    if (!extClips || typeof extClips !== "object" || Array.isArray(extClips)) {
      throw new Error("Invalid expansion-manifest.json: missing clips catalog");
    }

    const localManifestPath = path.join(sheetsDir, "manifest.json");
    let localMan = null;
    if (fs.existsSync(localManifestPath)) {
      try {
        localMan = JSON.parse(fs.readFileSync(localManifestPath, "utf8"));
      } catch (err) {
        throw new Error(`Corrupt local manifest.json in sheetsDir: ${err?.message || err}`);
      }
      if (
        !localMan ||
        typeof localMan !== "object" ||
        Array.isArray(localMan) ||
        !localMan.clips ||
        typeof localMan.clips !== "object" ||
        Array.isArray(localMan.clips) ||
        ![...CORE_16_CLIPS].every((k) => localMan.clips[k] && typeof localMan.clips[k] === "object" && Array.isArray(localMan.clips[k].files) && localMan.clips[k].files.length > 0)
      ) {
        throw new Error("Invalid local manifest.json structure in sheetsDir");
      }
    }
    const localGen = parseLayoutGen(localMan?.layoutVersion);
    const extGen = parseLayoutGen(extMan?.layoutVersion);
    if (localGen >= 10 && extGen < 10) {
      throw new Error(`Incompatible 106-action pack generation: local requires esrgan${localGen}+, archive declares ${extMan?.layoutVersion || "none"}`);
    }
    const protectHigherLocalGen = localGen > 0 && extGen < localGen;

    if (!localMan) throw new Error("106-action pack requires an installed sheets/manifest.json");
    const beforeMerge = JSON.stringify(localMan);
    // Compute the effective catalog first. Legacy v5 includes the studio pairs,
    // newer archives may omit them entirely. Neither case changes our whitelist.
    const protectedBundledClips = new Set();
    if (localGen === 10) {
      for (const name of BUNDLED_STUDIO_CLIPS) {
        protectedBundledClips.add(name);
        localMan.clips[name] = studioClipMeta(name);
      }
      // These two expansion actions also ship in Git (96 frames, not 72).
      for (const name of ["move_crab", "move_run"]) {
        const cur = localMan.clips[name];
        if (cur?.files?.length === 2 && [0, 1].every(i =>
          cur.files[i] === name + "_" + i + ".webp" &&
          sheetFitsGrid(path.join(sheetsDir, cur.files[i]), localMan))) {
          protectedBundledClips.add(name);
          for (const k of ["cols", "rows", "frameW", "frameH", "frames", "framesPerSheet"]) delete cur[k];
        }
      }
    }

    const expectedWebps = new Map();
    let nonCoreClipCount = 0;
    for (const [clipName, meta] of Object.entries(extClips)) {
      if (CORE_16_CLIPS.has(clipName) || protectedBundledClips.has(clipName)) continue;
      if (!/^[a-z0-9_]+$/.test(clipName) || Object.hasOwn(Object.prototype, clipName) ||
          !Array.isArray(meta?.files) || !meta.files.length || meta.files.length > 2 ||
          !meta.files.every((fn, i) => fn === clipName + "_" + i + ".webp")) {
        throw new Error("Invalid expansion file entry in expansion-manifest.json: " + clipName);
      }
      nonCoreClipCount += 1;
      const cur = localMan.clips[clipName];
      // For the same generation, the shipped catalog has newer timing, offsets,
      // cache keys and grid defaults. Never reintroduce obsolete pack values.
      const nextMeta = cur && localGen >= extGen && cur.files?.length === meta.files.length
        ? { ...cur, files: meta.files }
        : { ...meta };
      if (cur) {
        for (const rk of ["renderScale", "renderOffsetX", "renderOffsetY"]) {
          if (Number.isFinite(cur[rk]) && (localGen >= extGen || !Number.isFinite(nextMeta[rk]))) nextMeta[rk] = cur[rk];
        }
      }
      localMan.clips[clipName] = nextMeta;
      const grid = { ...localMan, ...nextMeta };
      if (extGen >= 10 && (![grid.cols, grid.rows, grid.frameW, grid.frameH, grid.frames, grid.framesPerSheet]
          .every(n => Number.isSafeInteger(n) && n > 0) ||
          grid.framesPerSheet !== grid.cols * grid.rows ||
          meta.files.length !== Math.ceil(grid.frames / grid.framesPerSheet))) {
        throw new Error("Incomplete esrgan10 clip: " + clipName);
      }
      for (const fn of meta.files) expectedWebps.set(fn, grid);
    }
    const minClips = 90 - protectedBundledClips.size;
    const minExpectedWebps = extGen >= 10 ? minClips * 2 : 92;
    if (nonCoreClipCount < minClips || expectedWebps.size < minExpectedWebps) {
      throw new Error("Invalid 106-action pack archive: insufficient expansion clips or sheets");
    }
    for (const [name, meta] of Object.entries(localMan.clips)) {
      if (CORE_16_CLIPS.has(name) || protectedBundledClips.has(name) || meta?.pack !== "ext106") continue;
      if (!Object.hasOwn(extClips, name)) throw new Error("Missing expansion clip: " + name);
    }

    const foundFiles = [];
    const seen = new Set();
    for (const dir of candidateDirs) {
      if (!fs.existsSync(dir) || !fs.lstatSync(dir).isDirectory()) continue;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!ent.isFile() || !expectedWebps.has(ent.name) || seen.has(ent.name)) continue;
        seen.add(ent.name);
        const src = path.join(dir, ent.name);
        if (extGen >= 10 && !sheetFitsGrid(src, expectedWebps.get(ent.name))) {
          throw new Error("Invalid expansion WebP grid: " + ent.name);
        }
        foundFiles.push({ name: ent.name, src });
      }
    }
    if (foundFiles.length !== expectedWebps.size) {
      const missing = [...expectedWebps.keys()].filter((fn) => !seen.has(fn));
      throw new Error("Incomplete 106-action pack archive: missing " + missing.length + " expected sheets (" + missing.slice(0, 5).join(", ") + ")");
    }

    // Verify the originals, not just the filenames. Stage *all* repairs before
    // touching the live installation, especially when an old _0 is 3600x2400.
    for (const clipName of protectedBundledClips) {
      for (const name of localMan.clips[clipName].files) {
        expectedWebps.set(name, { ...localMan, ...localMan.clips[clipName] });
        if (!BUNDLED_STUDIO_CLIPS.has(clipName)) continue;
        const { sha, size } = STUDIO_REPAIRS[clipName];
        const current = checkedUpdatePath(sheetsDir, name);
        if (await localFileMatchesGitSha(current, sha, size)) continue;
        const relPosix = "gemini-loop/sheets/" + name;
        const src = path.join(workDir, name);
        await httpDownloadFile("https://raw.githubusercontent.com/" + DEFAULT_REPO + "/" + STUDIO_REVISION + "/" + relPosix, src, {
          userAgent, expectedGitBlob: { relPosix, sha, size },
        });
        foundFiles.push({ name, src });
      }
    }

    emit({ stage: "installing", progressPct: 82 });
    const stamp = path.join(sheetsDir, ".pack106-esrgan10.stamp");
    if (!protectHigherLocalGen && extGen >= 10) fs.rmSync(stamp, { force: true });
    let copied = 0;
    for (let i = 0; i < foundFiles.length; i++) {
      const f = foundFiles[i];
      const destPath = checkedUpdatePath(sheetsDir, f.name);
      if (!protectHigherLocalGen || !fs.existsSync(destPath)) {
        writeFileAtomicallyRobust(f.src, destPath, "gemini-loop/sheets/" + f.name);
        copied += 1;
      }
      if (i % 8 === 0 || i === foundFiles.length - 1) {
        emit({
          stage: "installing",
          progressPct: Math.min(98, Math.round(82 + ((i + 1) / foundFiles.length) * 16)),
        });
      }
    }

    if (!protectHigherLocalGen && extGen >= 10) {
      const missingOnDisk = [...expectedWebps.keys()].filter(fn => !sheetFitsGrid(path.join(sheetsDir, fn), expectedWebps.get(fn)));
      if (missingOnDisk.length > 0) {
        throw new Error("Post-install verification failed: missing or invalid esrgan10 sheets (" + missingOnDisk.slice(0, 5).join(", ") + ")");
      }
    }
    if (beforeMerge !== JSON.stringify(localMan)) {
      const staged = path.join(workDir, "manifest.json");
      fs.writeFileSync(staged, JSON.stringify(localMan, null, 2) + "\n", "utf8");
      writeFileAtomicallyRobust(staged, localManifestPath, "gemini-loop/sheets/manifest.json");
    }
    for (const name of BUNDLED_STUDIO_CLIPS) {
      if (!protectedBundledClips.has(name)) continue;
      try { fs.unlinkSync(path.join(sheetsDir, name + "_1.webp")); } catch {}
    }
    if (!protectHigherLocalGen && extGen >= 10) fs.writeFileSync(stamp, "wide-3x2-esrgan10\n", "utf8");

    emit({ stage: "done", progressPct: 100 });
    return { ok: true, copied };
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}
