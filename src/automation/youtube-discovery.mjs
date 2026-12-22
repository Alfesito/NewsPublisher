import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 20 * 1024 * 1024, ...opts });
  if (res.error) throw res.error;
  return res;
}

function ytdlpCookiesArgs() {
  const cookies = process.env.YTDLP_COOKIES;
  if (cookies && fs.existsSync(cookies)) return ["--cookies", cookies];
  const fallback = path.join(ROOT, "secrets/youtube/cookies.txt");
  if (fs.existsSync(fallback)) return ["--cookies", fallback];
  return [];
}

export function listChannelVideos({ channelUrl, limit = 10, ytdlp = "yt-dlp" }) {
  const args = [
    ...ytdlpCookiesArgs(),
    "--flat-playlist",
    "--dump-single-json",
    "--no-warnings",
    "--playlist-end", String(Math.max(1, limit)),
    channelUrl,
  ];
  const res = run(ytdlp, args);
  if (res.status !== 0) {
    const msg = (res.stderr || res.stdout || "").trim();
    throw new Error(`yt-dlp no pudo listar el canal ${channelUrl}: ${msg}`);
  }
  let data;
  try {
    data = JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`No se pudo parsear la salida de yt-dlp para ${channelUrl}: ${err.message}`);
  }
  const entries = Array.isArray(data.entries) ? data.entries : [];
  return entries.map((e) => normalizeEntry(e, channelUrl)).filter(Boolean);
}

export function normalizeEntry(e, channelUrl) {
  if (!e || typeof e !== "object") return null;
  const id = String(e.id || e.url || "").trim();
  if (!id) return null;
  const url = e.webpage_url
    || e.original_url
    || (String(e.url || "").startsWith("http") ? e.url : `https://www.youtube.com/watch?v=${id}`);
  const title = String(e.title || "").trim();
  const description = String(e.description || "").trim();
  const channel = String(e.channel || e.uploader || e.channel_id || "").trim() || null;
  const channelId = String(e.channel_id || "").trim() || null;
  const publishedAt = getPublishedAtIso(e);
  const publishedAtPrecision = getPublishedAtPrecision(e);
  const duration = Number(e.duration);
  return {
    videoId: id,
    url,
    title,
    description,
    channel,
    channelId,
    channelUrl,
    publishedAt,
    publishedAtPrecision,
    duration: Number.isFinite(duration) ? duration : null,
  };
}

export function parseYyyymmdd(value) {
  const m = String(value || "").match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T00:00:00Z`;
}

export function getPublishedAtIso(e) {
  for (const key of ["release_timestamp", "timestamp"]) {
    const v = Number(e?.[key]);
    if (Number.isFinite(v) && v > 0) return new Date(v * 1000).toISOString();
  }
  const ymd = String(e?.upload_date || e?.release_date || "").trim();
  return parseYyyymmdd(ymd);
}

export function getPublishedAtPrecision(e) {
  for (const key of ["release_timestamp", "timestamp"]) {
    const v = Number(e?.[key]);
    if (Number.isFinite(v) && v > 0) return "timestamp";
  }
  const ymd = String(e?.upload_date || e?.release_date || "").trim();
  return parseYyyymmdd(ymd) ? "date" : "unknown";
}

export function fetchVideoDetails({ videoUrl, ytdlp = "yt-dlp" }) {
  const args = [...ytdlpCookiesArgs(), "--dump-single-json", "--no-warnings", "--skip-download", videoUrl];
  const res = run(ytdlp, args);
  if (res.status !== 0) {
    const msg = (res.stderr || res.stdout || "").trim();
    throw new Error(`yt-dlp no pudo obtener metadatos de ${videoUrl}: ${msg}`);
  }
  return JSON.parse(res.stdout);
}

export function isWithinLastHours(publishedAtIso, hours, now = new Date()) {
  const ts = Date.parse(String(publishedAtIso || ""));
  if (!Number.isFinite(ts)) return { ok: false, reason: "missing-published-at" };
  const ageMs = now.getTime() - ts;
  const maxMs = Number(hours) * 60 * 60 * 1000;
  return { ok: ageMs >= 0 && ageMs < maxMs, ageMs, maxMs };
}
