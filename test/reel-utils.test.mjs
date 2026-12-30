import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCandidates,
  buildCompositionHtml,
  derivePublishTitle,
  lintPublishTitle,
  normalizeTranscript,
  parseArgs,
  slugify,
  transcriptToSegments,
} from "../scripts/lib/reel-utils.mjs";

test("derivePublishTitle prioriza el original frente a un extracto de audio", () => {
  const result = derivePublishTitle({
    originalTitle: "Gobierno anuncia medidas sobre vivienda",
    edl: {
      clips: [{ selected: true, start: 0, end: 4, quote: "El Gobierno anuncia nuevas medidas sobre vivienda para jóvenes." }],
    },
    transcriptWords: [],
  });
  assert.equal(result.title, "Gobierno anuncia medidas sobre vivienda");
  assert.match(result.title, /vivienda/i);
});

test("derivePublishTitle no sustituye un original específico por la primera frase del clip", () => {
  const result = derivePublishTitle({
    originalTitle: "El Gobierno anuncia nuevas ayudas para acceder a la vivienda",
    edl: {
      clips: [{
        selected: true,
        start: 0,
        end: 8,
        quote: "Bueno, antes de nada quiero agradecer a todos los que han venido hoy.",
      }],
    },
    transcriptWords: [],
  });
  assert.equal(result.title, "El Gobierno anuncia nuevas ayudas para acceder a la vivienda");
  assert.notEqual(result.source, "clip-transcript");
});

test("lintPublishTitle acepta un titular periodístico coherente de 8/10 o más", () => {
  const result = lintPublishTitle("La Puerta del Sol se prepara para Nochevieja", {
    originalTitle: "Todo listo en la Puerta del Sol de Madrid para despedir el año",
    clipText: "La Puerta del Sol se prepara para Nochevieja con un dispositivo policial.",
    description: "La Puerta del Sol de Madrid se prepara para despedir el año.",
  });
  assert.equal(result.ok, true);
  assert.ok(result.score >= 8);
});

test("lintPublishTitle bloquea fragmentos literales de la transcripción", () => {
  const result = lintPublishTitle("Para nosotros, los cubanos que recibimos fuera de Cuba y eso, bueno", {
    originalTitle: 'Cubano residente en Madrid: "La dictadura cubana mantiene al pueblo secuestrado"',
    clipText: "Para nosotros, los cubanos que recibimos fuera de Cuba y eso, bueno.",
    description: "La borrasca Diane deja incidencias en el norte peninsular.",
  });
  assert.equal(result.ok, false);
  assert.ok(result.critical.includes("fragmento-de-transcripción"));
  assert.ok(result.critical.includes("incongruente-con-descripcion"));
});

test("lintPublishTitle bloquea títulos en inglés", () => {
  const result = lintPublishTitle("What do you remember about this goal?", {
    originalTitle: "Arda Güler sobre su golazo al Elche",
    clipText: "What do you remember about this goal?",
    description: "Arda Güler recuerda su gol ante el Elche.",
  });
  assert.equal(result.ok, false);
  assert.ok(result.critical.includes("idioma-no-español"));
});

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
