import fs from "node:fs";
import path from "node:path";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function atomicWriteJson(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

export function createStateStore(statePath) {
  const empty = { version: 1, updatedAt: null, videos: {} };
  return {
    path: statePath,
    load() {
      const s = readJson(statePath, null);
      if (!s || typeof s !== "object") return structuredClone(empty);
      if (!s.videos || typeof s.videos !== "object") s.videos = {};
      if (!s.version) s.version = 1;
      return s;
    },
    save(state) {
      state.updatedAt = new Date().toISOString();
      atomicWriteJson(statePath, state);
      return state;
    },
  };
}

export function createQueueStore(queuePath) {
  const empty = { version: 1, updatedAt: null, items: [] };
  return {
    path: queuePath,
    load() {
      const q = readJson(queuePath, null);
      if (!q || typeof q !== "object") return structuredClone(empty);
      if (!Array.isArray(q.items)) q.items = [];
      if (!q.version) q.version = 1;
      return q;
    },
    save(queue) {
      queue.updatedAt = new Date().toISOString();
      atomicWriteJson(queuePath, queue);
      return queue;
    },
  };
}

export function acquireLock(lockPath, { staleMs = 2 * 60 * 60 * 1000 } = {}) {
  ensureDir(path.dirname(lockPath));
  const now = Date.now();
  if (fs.existsSync(lockPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      const pid = Number(raw.pid);
      const createdAt = Date.parse(raw.createdAt || "") || 0;
      const age = now - createdAt;
      let pidAlive = false;
      if (Number.isFinite(pid) && pid > 0) {
        try { process.kill(pid, 0); pidAlive = true; } catch { pidAlive = false; }
      }
      const pidKnown = Number.isFinite(pid) && pid > 0;
      // Bloquea si el PID sigue vivo, o si no podemos confirmar PID pero el lock es reciente.
      if (pidAlive || (!pidKnown && age < staleMs)) {
        const err = new Error(`Lock activo: ${lockPath} (pid=${raw.pid || "?"}, ageMs=${age})`);
        err.code = "LOCKED";
        throw err;
      }
      fs.rmSync(lockPath, { force: true });
    } catch (err) {
      if (err.code === "LOCKED") throw err;
      // corrupted lock: remove if stale by mtime
      try {
        const st = fs.statSync(lockPath);
        if (now - st.mtimeMs < staleMs) {
          const e = new Error(`Lock activo (ilegible): ${lockPath}`);
          e.code = "LOCKED";
          throw e;
        }
        fs.rmSync(lockPath, { force: true });
      } catch (e2) {
        if (e2.code === "LOCKED") throw e2;
        throw err;
      }
    }
  }
  const payload = { pid: process.pid, createdAt: new Date(now).toISOString() };
  const fd = fs.openSync(lockPath, "wx");
  try {
    fs.writeFileSync(fd, JSON.stringify(payload, null, 2) + "\n", "utf8");
  } finally {
    fs.closeSync(fd);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      const cur = readJson(lockPath, null);
      if (cur && Number(cur.pid) === process.pid) fs.rmSync(lockPath, { force: true });
    } catch {
      // ignore
    }
  };
}
