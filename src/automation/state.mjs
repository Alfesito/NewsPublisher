import fs from "node:fs";
import path from "node:path";

const DEFAULT_RETENTION_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const TERMINAL_STATE_STATUSES = new Set(["ignored", "processed", "failed"]);
const TERMINAL_QUEUE_STATUSES = new Set(["completed", "ignored", "failed"]);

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

function parseTs(value) {
  const ms = Date.parse(value || "");
  return Number.isFinite(ms) ? ms : null;
}

function ageExceeded(ts, nowMs, retentionMs) {
  if (ts === null) return false; // sin fecha: conservar por seguridad
  return (nowMs - ts) > retentionMs;
}

function stateEntryTs(entry) {
  // seenAt es cuándo lo vimos; fallback a updatedAt/publishedAt.
  return parseTs(entry?.seenAt) ?? parseTs(entry?.updatedAt) ?? parseTs(entry?.publishedAt);
}

function queueItemTs(item) {
  // Para terminales, preferir el momento en que terminó/se actualizó.
  return (
    parseTs(item?.completedAt) ??
    parseTs(item?.failedAt) ??
    parseTs(item?.skippedAt) ??
    parseTs(item?.updatedAt) ??
    parseTs(item?.detectedAt)
  );
}

export function compactState(state, { retentionDays = DEFAULT_RETENTION_DAYS, now = Date.now() } = {}) {
  if (!state || typeof state !== "object" || !state.videos || typeof state.videos !== "object") return state;
  const retentionMs = Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS) * DAY_MS;
  let removed = 0;
  for (const [videoId, entry] of Object.entries(state.videos)) {
    const status = String(entry?.status || "");
    if (!TERMINAL_STATE_STATUSES.has(status)) continue;
    const ts = stateEntryTs(entry);
    if (ageExceeded(ts, now, retentionMs)) {
      delete state.videos[videoId];
      removed++;
    }
  }
  if (removed > 0) {
    state.compaction = {
      ...(state.compaction && typeof state.compaction === "object" ? state.compaction : {}),
      lastRunAt: new Date(now).toISOString(),
      retentionDays: Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS),
      lastRemovedVideos: removed,
    };
  }
  return state;
}

export function compactQueue(queue, { retentionDays = DEFAULT_RETENTION_DAYS, now = Date.now() } = {}) {
  if (!queue || typeof queue !== "object" || !Array.isArray(queue.items)) return queue;
  const retentionMs = Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS) * DAY_MS;
  const before = queue.items.length;
  queue.items = queue.items.filter((item) => {
    const status = String(item?.status || "");
    if (!TERMINAL_QUEUE_STATUSES.has(status)) return true;
    const ts = queueItemTs(item);
    return !ageExceeded(ts, now, retentionMs);
  });
  const removed = before - queue.items.length;
  if (removed > 0) {
    queue.compaction = {
      ...(queue.compaction && typeof queue.compaction === "object" ? queue.compaction : {}),
      lastRunAt: new Date(now).toISOString(),
      retentionDays: Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS),
      lastRemovedItems: removed,
    };
  }
  return queue;
}

export function createStateStore(statePath, { retentionDays = DEFAULT_RETENTION_DAYS } = {}) {
  const empty = { version: 1, updatedAt: null, videos: {} };
  return {
    path: statePath,
    retentionDays,
    load() {
      const s = readJson(statePath, null);
      if (!s || typeof s !== "object") return structuredClone(empty);
      if (!s.videos || typeof s.videos !== "object") s.videos = {};
      if (!s.version) s.version = 1;
      return s;
    },
    save(state) {
      compactState(state, { retentionDays });
      state.updatedAt = new Date().toISOString();
      atomicWriteJson(statePath, state);
      return state;
    },
  };
}

export function createQueueStore(queuePath, { retentionDays = DEFAULT_RETENTION_DAYS } = {}) {
  const empty = { version: 1, updatedAt: null, items: [] };
  return {
    path: queuePath,
    retentionDays,
    load() {
      const q = readJson(queuePath, null);
      if (!q || typeof q !== "object") return structuredClone(empty);
      if (!Array.isArray(q.items)) q.items = [];
      if (!q.version) q.version = 1;
      return q;
    },
    save(queue) {
      compactQueue(queue, { retentionDays });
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
