import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCandidates,
  buildCompositionHtml,
  buildEdl,
  normalizeTranscript,
  parseArgs,
  slugify,
  transcriptToSegments,
  validateEdl,
} from "../scripts/lib/reel-utils.mjs";

test("slugify normaliza texto", () => {
  assert.equal(slugify("Declaración Política 2026!"), "declaracion-politica-2026");
  assert.equal(slugify(""), "noticia");
});

test("parseArgs lee comando y opciones", () => {
  const args = parseArgs(["ingest", "--slug", "nota-1", "--url", "https://x.test", "--force"]);
  assert.equal(args.command, "ingest");
  assert.equal(args.slug, "nota-1");
  assert.equal(args.url, "https://x.test");
  assert.equal(args.force, true);
});

test("normalizeTranscript acepta array de palabras", () => {
  const words = normalizeTranscript([{ text: "Hola", start: 0, end: 0.5 }, { text: "mundo", start: 0.6, end: 1.1 }]);
  assert.equal(words.length, 2);
  assert.equal(words[1].text, "mundo");
});

test("transcriptToSegments agrupa por pausas", () => {
  const segments = transcriptToSegments([
    { id: "w0", text: "Hola", start: 0, end: 0.5 },
    { id: "w1", text: "mundo.", start: 0.6, end: 1.0 },
    { id: "w2", text: "Otra", start: 2.0, end: 2.4 },
    { id: "w3", text: "frase", start: 2.5, end: 3.0 },
  ], { maxSeconds: 20, gap: 0.8 });
  assert.equal(segments.length, 2);
  assert.match(segments[0].text, /Hola mundo\./);
});

test("buildCandidates crea propuesta editable", () => {
  const candidates = buildCandidates([
    { start: 0, end: 10, text: "El Gobierno anuncia una medida urgente sobre vivienda." },
    { start: 20, end: 25, text: "Gracias." },
  ], { maxCandidates: 5, sourceDuration: 120 });
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].selected, true);
  assert.equal(candidates[1].selected, false);
  assert.ok(candidates[0].title.length > 0);
  assert.equal(candidates[0].titlePosition, "bottom");
});

test("buildCandidates no recorta vídeos cortos", () => {
  const candidates = buildCandidates([
    { start: 1, end: 10, text: "Declaración completa." },
    { start: 10, end: 20, text: "Sigue la declaración." },
  ], { maxCandidates: 5, sourceDuration: 75 });
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].start, 0);
  // 75s supera el máximo de Reel (55s): se propone completo pero se ajusta a 55s con advertencia
  assert.equal(candidates[0].end, 55);
  assert.equal(candidates[0].selected, true);
  assert.ok(candidates[0].warnings.some((w) => w.includes("55s")));
});

test("buildEdl y validateEdl detectan duración excesiva", () => {
  const edl = buildEdl({
    source: "source.mp4",
    candidates: [
      { id: "clip-001", start: 0, end: 30, duration: 30, speaker: "A", title: "T1", quote: "q", reason: "r", confidence: "media", contextNeeded: "c", warnings: [], selected: true },
      { id: "clip-002", start: 40, end: 70, duration: 30, speaker: "A", title: "T2", quote: "q", reason: "r", confidence: "media", contextNeeded: "c", warnings: [], selected: true },
    ],
  });
  const errors = validateEdl(edl);
  assert.ok(errors.some((e) => e.includes("supera")));
});

test("buildCompositionHtml genera composición vertical con audio original", () => {
  const html = buildCompositionHtml({
    projectName: "Prueba",
    sourceRelPath: "assets/source.mp4",
    selectedClips: [{ id: "clip-001", start: 10, end: 20, title: "Título", speaker: "Interlocutor" }],
  });
  assert.match(html, /data-width="1080"/);
  assert.match(html, /data-height="1920"/);
  assert.match(html, /data-has-audio="true"/);
  assert.match(html, /data-media-start="10"/);
  assert.match(html, /compositions\/scene-1\.html/);
  assert.match(html, /gsap@3\/dist\/gsap\.min\.js/);
  assert.match(html, /id="brand-label"/);
});
