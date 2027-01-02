// CDP discovery and short-lived request/response exchanges. The discovery
// endpoint may only direct us back to its own loopback port.
export function localSocket(raw, port) {
  try {
    const u = new URL(raw);
    return u.protocol === "ws:" && !u.username && !u.password &&
      ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) &&
      Number(u.port || 80) === port && u.pathname.startsWith("/devtools/");
  } catch {
    return false;
  }
}

const listing = new Map();

export function listTargets(port) {
  if (listing.has(port)) return listing.get(port);
  const task = (async () => {
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/json/list", {
        signal: AbortSignal.timeout(1200), redirect: "error",
      });
      if (!res.ok) {
        await res.body?.cancel();
        return null;
      }
      const targets = await res.json();
      if (!Array.isArray(targets)) return null;
      return targets.filter(t => t && (!t.webSocketDebuggerUrl || localSocket(t.webSocketDebuggerUrl, port)));
    } catch {
      return null;
    }
  })().finally(() => listing.delete(port));
  listing.set(port, task);
  return task;
}

function exchange(wsUrl, timeout, onOpen, onReply) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    const timer = setTimeout(() => finish(new Error("CDP timeout")), timeout);
    function finish(error, value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (error) reject(error);
      else resolve(value);
    }
    const send = (id, method, params = {}) => ws.send(JSON.stringify({ id, method, params }));
    ws.addEventListener("open", () => {
      if (settled) return;
      try { onOpen(send); } catch (error) { finish(error); }
    });
    ws.addEventListener("message", (event) => {
      if (settled) return;
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.id) onReply(msg, send, value => finish(null, value));
      } catch (error) { finish(error); }
    });
    ws.addEventListener("error", () => finish(new Error("CDP socket error")));
    ws.addEventListener("close", () => finish(new Error("CDP socket closed before response")));
  });
}

export function cdpSend(wsUrl, requests) {
  if (!requests.length) return Promise.resolve([]);
  const pending = new Set();
  const results = [];
  return exchange(wsUrl, 4000, send => {
    requests.forEach(({ method, params }, idx) => {
      pending.add(idx + 1);
      send(idx + 1, method, params);
    });
  }, (msg, _send, done) => {
    if (!pending.delete(msg.id)) return;
    results[msg.id - 1] = msg;
    if (!pending.size) done(results);
  });
}

// Probe and (only for a verified workbench) mount on the same socket.
export function cdpProbeAndMount(wsUrl, expression, decidePlan) {
  let info;
  let mounting = false;
  return exchange(wsUrl, 4500, send => {
    send(1, "Runtime.evaluate", { expression, returnByValue: true });
  }, (msg, send, done) => {
    if (msg.id === 1 && !mounting) {
      info = msg.result?.result?.value || null;
      const plan = decidePlan(info);
      if (!plan?.mount || !plan.script) return done({ info, mounted: false, val: null, plan });
      mounting = true;
      send(2, "Runtime.evaluate", { expression: plan.script, returnByValue: true });
    } else if (msg.id === 2 && mounting) {
      const exc = msg.result?.exceptionDetails;
      if (msg.error || exc) {
        const desc = exc?.exception?.description || exc?.text || msg.error?.message || "Runtime.evaluate exception";
        return done({ info, mounted: false, val: null, evalError: String(desc).slice(0, 300) });
      }
      done({ info, mounted: true, val: msg.result?.result?.value });
    }
  });
}

export function openCdpSession(wsUrl, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let opened = false;
    let closed = false;
    let nextId = 1;
    const pending = new Map();
    const openTimer = setTimeout(() => {
      if (!opened && !closed) {
        closeAll(new Error("CDP session open timeout"));
        reject(new Error("CDP session open timeout"));
      }
    }, timeoutMs);
    function closeAll(err) {
      if (closed) return;
      closed = true;
      clearTimeout(openTimer);
      for (const [, p] of pending) {
        clearTimeout(p.timer);
        p.reject(err || new Error("CDP session closed"));
      }
      pending.clear();
      try { ws.close(); } catch {}
    }
    const session = {
      get isClosed() { return closed; },
      send(method, params = {}, reqTimeoutMs = timeoutMs) {
        if (closed) return Promise.reject(new Error("CDP session closed"));
        const id = nextId++;
        return new Promise((res, rej) => {
          const timer = setTimeout(() => {
            if (!pending.has(id)) return;
            pending.delete(id);
            rej(new Error("CDP timeout"));
          }, reqTimeoutMs);
          pending.set(id, { resolve: res, reject: rej, timer });
          try {
            ws.send(JSON.stringify({ id, method, params }));
          } catch (err) {
            clearTimeout(timer);
            pending.delete(id);
            rej(err);
          }
        });
      },
      close() {
        closeAll(new Error("CDP session closed"));
      },
    };
    ws.addEventListener("open", () => {
      if (closed) return;
      opened = true;
      clearTimeout(openTimer);
      resolve(session);
    });
    ws.addEventListener("message", (event) => {
      if (closed) return;
      try {
        const msg = JSON.parse(String(event.data));
        if (!msg.id) return;
        const p = pending.get(msg.id);
        if (!p) return;
        pending.delete(msg.id);
        clearTimeout(p.timer);
        p.resolve(msg);
      } catch (err) {
        closeAll(err);
      }
    });
    ws.addEventListener("error", () => {
      const err = new Error("CDP socket error");
      closeAll(err);
      if (!opened) reject(err);
    });
    ws.addEventListener("close", () => {
      const err = new Error("CDP socket closed before response");
      closeAll(err);
      if (!opened) reject(err);
    });
  });
}
