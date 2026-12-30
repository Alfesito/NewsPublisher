import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildNewsIndex, normalizeNewsItem, normalizeText, tokenize } from "../src/automation/news-tags.mjs";
import { rankNewsForVideo } from "../src/automation/relevance.mjs";
import { enqueueVideo, nextQueued } from "../src/automation/queue.mjs";
import { buildPublishMeta, loadConfig, makeVideoSlug } from "../src/automation/pipeline.mjs";
import { getPublishedAtIso, getPublishedAtPrecision, isWithinLastHours } from "../src/automation/youtube-discovery.mjs";
import { selectTagsFromPool } from "../scripts/lib/youtube-tags.mjs";

test("normalizeText/tokenize normalizan acentos y separadores", () => {
  assert.equal(normalizeText("Política: Sánchez / Vox"), "politica sanchez vox");
  assert.ok(tokenize("La corrupción en España").includes("corrupcion"));
});

test("normalizeNewsItem extrae tema, tags y contexto", () => {
  const item = normalizeNewsItem({
    id: "n1",
    tema: "Tema X",
    fecha_analisis: "2026-12-23T08:00:00Z",
    tags_noticias: ["Sánchez", "Vox"],
    secciones: { contexto: "Contexto breve", desarrollo: "Detalle" },
    newsletter: { elpanoramax_url: "https://elpanoramax.com/a" },
  });
  assert.equal(item.tema, "Tema X");
  assert.deepEqual(item.tags, ["Sánchez", "Vox"]);
  assert.equal(item.contexto, "Contexto breve");
  assert.equal(item.url, "https://elpanoramax.com/a");
  assert.equal(item.analyzedAt, "2026-12-23T08:00:00Z");
  assert.equal(item.recencyTimestamp, Date.parse("2026-12-23T08:00:00Z"));
});

test("rankNewsForVideo prioriza la noticia más reciente entre coincidencias válidas", () => {
  const news = buildNewsIndex([
    normalizeNewsItem({
      id: "old", tema: "Vox y fondos UE", fecha_analisis: "2026-12-20T08:00:00Z",
      tags_noticias: ["Vox", "Jorge Buxadé"], secciones: { contexto: "c" },
    }),
    normalizeNewsItem({
      id: "new", tema: "Vox y fondos UE", fecha_analisis: "2026-12-23T08:00:00Z",
      tags_noticias: ["Vox", "Jorge Buxadé"], secciones: { contexto: "c" },
    }),
  ]);
  const result = rankNewsForVideo({ title: "La Fiscalía Europea investiga a Buxadé y Vox", description: "" }, news, { minScore: 2 });
  assert.equal(result.best.news.id, "new");
});

test("rankNewsForVideo selecciona noticia por tags en título", () => {
  const news = buildNewsIndex([
    normalizeNewsItem({ id: "a", tema: "Vox y fondos UE", tags_noticias: ["Vox", "Jorge Buxadé", "Fiscalía Europea"], secciones: { contexto: "c" } }),
    normalizeNewsItem({ id: "b", tema: "Economía", tags_noticias: ["Inflación", "BCE"], secciones: { contexto: "c" } }),
  ]);
  const result = rankNewsForVideo({ title: "La Fiscalía Europea investiga a Buxadé y Vox", description: "" }, news, { minScore: 2 });
  assert.equal(result.best.news.id, "a");
  assert.ok(result.best.score >= 5);
  assert.ok(result.best.matchedTags.some((t) => t.tag === "Vox"));
});

test("rankNewsForVideo devuelve null si no hay coincidencias", () => {
  const news = buildNewsIndex([normalizeNewsItem({ id: "a", tema: "X", tags_noticias: ["Vox"], secciones: { contexto: "c" } })]);
  const result = rankNewsForVideo({ title: "Receta de tortilla", description: "cocina" }, news, { minScore: 2 });
  assert.equal(result.best, null);
});

test("enqueueVideo y nextQueued respetan FIFO", () => {
  const q = { version: 1, items: [] };
  enqueueVideo(q, { videoId: "v2", slug: "s2", detectedAt: "2026-01-02T00:00:00Z" });
  enqueueVideo(q, { videoId: "v1", slug: "s1", detectedAt: "2026-01-01T00:00:00Z" });
  enqueueVideo(q, { videoId: "v2", slug: "s2-dup" }); // duplicate
  assert.equal(q.items.length, 2);
  const next = nextQueued(q);
  assert.equal(next.videoId, "v2"); // position/FIFO by enqueue order
  next.status = "completed";
  assert.equal(nextQueued(q).videoId, "v1");
});

test("makeVideoSlug es estable y seguro", () => {
  const slug = makeVideoSlug(
    { videoId: "abcDEF123", publishedAt: "20261219", channel: "Canal Uno", title: "Titulo" },
    { tema: "La Fiscalía Europea cerca a Vox" },
  );
  assert.match(slug, /^auto-20261219-canal-uno-/);
  assert.match(slug, /abcdef123/);
  assert.ok(slug.length <= 80);
});

test("buildPublishMeta usa tema y contexto de la noticia", () => {
  const meta = buildPublishMeta({
    news: { id: "n1", tema: "Tema principal", contexto: "Contexto editorial.", url: "https://elpanoramax.com/n1", tags: ["Vox", "UE"] },
    video: { url: "https://www.youtube.com/watch?v=abc", channel: "Canal" },
  });
  assert.equal(meta.title, "Tema principal");
  assert.match(meta.description, /Contexto editorial\./);
  assert.match(meta.description, /Análisis relacionado: https:\/\/elpanoramax.com\/n1/);
  assert.match(meta.description, /Editado con El Panoramax\./);
  assert.match(meta.description, /#ElPanoramax/);
  assert.doesNotMatch(meta.description, /Fuente original/);
  assert.doesNotMatch(meta.description, /\bCanal\b/);
  // No inventar tags: los tags de noticia no se usan salvo que sean observados en YouTube.
  assert.deepEqual(meta.tags, ["El Panoramax"]);
  assert.equal(meta.tagsSource, "brand-only");
});

test("buildPublishMeta usa solo tags observados reales para descripción/hashtags", () => {
  const meta = buildPublishMeta({
    news: { id: "n1", tema: "Tema principal", contexto: "Contexto editorial.", url: "https://elpanoramax.com/n1", tags: ["Vox", "UE"] },
    video: { url: "https://www.youtube.com/watch?v=abc", channel: "Canal", title: "Rueda de prensa" },
    observedTags: ["Sánchez", "Congreso", "Sánchez", "video"],
  });
  assert.equal(meta.title, "Rueda de prensa");
  assert.deepEqual(meta.tags, ["El Panoramax", "Sánchez", "Congreso"]);
  assert.match(meta.description, /#ElPanoramax #Sanchez #Congreso/);
  assert.doesNotMatch(meta.description, /#Vox/);
  assert.doesNotMatch(meta.description, /#Video/);
  assert.equal(meta.tagsSource, "youtube-observed");
});

test("buildPublishMeta limita hashtags en descripción pero conserva tags completos en metadata", () => {
  const meta = buildPublishMeta({
    news: { id: "n1", tema: "Tema principal", contexto: "Contexto editorial.", url: "https://elpanoramax.com/n1", tags: [] },
    video: { url: "https://www.youtube.com/watch?v=abc", channel: "Canal", title: "Rueda de prensa" },
    observedTags: ["Sánchez", "Congreso", "Presupuestos", "Debate", "Votación", "Enmienda", "Sesión", "Pleno"],
  });
  assert.equal(meta.tags.length, 9); // marca + 8 observados
  assert.deepEqual(meta.tags.slice(0, 3), ["El Panoramax", "Sánchez", "Congreso"]);
  const hashtagLine = (meta.description.split("\n").pop() || "");
  const hashtags = hashtagLine.split(/\s+/).filter(Boolean);
  assert.ok(hashtags.length <= 6, `demasiados hashtags en descripción: ${hashtags.length}`);
  assert.equal(hashtags[0], "#ElPanoramax");
  assert.deepEqual(meta.descriptionHashtags, hashtags);
});


test("getPublishedAtIso prefiere timestamp unix", () => {
  const iso = getPublishedAtIso({ timestamp: 1766145600, upload_date: "20261219" });
  assert.equal(iso, new Date(1766145600 * 1000).toISOString());
  assert.equal(getPublishedAtPrecision({ timestamp: 1766145600 }), "timestamp");
  assert.equal(getPublishedAtPrecision({ upload_date: "20261219" }), "date");
});

test("isWithinLastHours acepta vídeos recientes y rechaza antiguos", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  const recent = { ok: true };
  const old = { ok: false };
  assert.deepEqual({ ok: isWithinLastHours("2026-12-19T11:00:00Z", 24, now).ok }, recent);
  assert.deepEqual({ ok: isWithinLastHours("2026-12-18T11:59:59Z", 24, now).ok }, old);
  assert.equal(isWithinLastHours("2026-12-18T12:00:00Z", 24, now).ok, false);
  assert.equal(isWithinLastHours(null, 24, now).ok, false);
});

test("selectTagsFromPool descarta tags del vídeo fuente si no son relevantes al tema del clip", () => {
  const pool = [
    { tag: "David Sánchez", key: "david sanchez", sources: ["source-video"], frequency: 1, maxViews: 1000, metricScore: 5, relevance: 0, viralScore: 6, score: 12 },
    { tag: "Getafe", key: "getafe", sources: ["source-video"], frequency: 1, maxViews: 1000, metricScore: 5, relevance: 0, viralScore: 5, score: 11 },
    { tag: "Fiscalía", key: "fiscalia", sources: ["channel-top"], frequency: 2, maxViews: 5000, metricScore: 4, relevance: 6, viralScore: 5, score: 13.5 },
    { tag: "menores", key: "menores", sources: ["channel-top"], frequency: 1, maxViews: 3000, metricScore: 3, relevance: 3, viralScore: 4, score: 9 },
  ];
  const selected = selectTagsFromPool(pool, {
    limit: 10,
    context: { topicTitle: "La Fiscalía alerta del riesgo para los menores en redes", clipText: "la fiscalía advierte sobre menores y redes sociales" },
  });
  assert.deepEqual(selected, ["Fiscalía", "menores"]);
});

test("selectTagsFromPool sin contexto mantiene fallback conservador", () => {
  const pool = [
    { tag: "Tema Fuente", key: "tema fuente", sources: ["source-video"], frequency: 1, maxViews: 1000, metricScore: 5, relevance: 0.8, viralScore: 6, score: 9.3 },
  ];
  const selected = selectTagsFromPool(pool, { limit: 10, context: {} });
  assert.deepEqual(selected, ["Tema Fuente"]);
});

test("loadConfig aplica maxAgeHours por defecto", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ep-auto-"));
  const cfgPath = path.join(dir, "channels.json");
  fs.writeFileSync(cfgPath, JSON.stringify({ channels: [] }));
  const cfg = loadConfig(cfgPath);
  assert.equal(cfg.maxAgeHours, 24);
});

test("loadConfig respeta maxDurationSeconds", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ep-auto-"));
  const cfgPath = path.join(dir, "channels.json");
  fs.writeFileSync(cfgPath, JSON.stringify({ channels: [], maxDurationSeconds: 120 }));
  const cfg = loadConfig(cfgPath);
  assert.equal(cfg.maxDurationSeconds, 120);
});
