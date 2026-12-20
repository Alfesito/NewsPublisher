#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runAutomation, ROOT } from "./pipeline.mjs";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (!t.startsWith("--")) { args._.push(t); continue; }
    const key = t.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) args[key] = true;
    else { args[key] = next; i++; }
  }
  return args;
}

function usage() {
  console.log(`Uso:
  node src/automation/run.mjs [opciones]

Opciones:
  --config <ruta>         Config de canales (default: config/youtube-channels.json)
  --dry-run               Detecta y puntúa, pero no descarga ni compone ni guarda cola/estado
  --discover-only         Solo descubre y encola; no procesa la cola
  --process-queue         Procesa la cola FIFO (default: true)
  --limit <n>             Máximo de vídeos a procesar en esta ejecución (default: 1)
  --news-file <ruta>      Usa un analisis_noticias.json local (para pruebas)
  --title-tags-file <ruta> Usa un tags_top30.json local para el filtro de título/descripción (para pruebas)
  --max-videos <n>        Máximo de vídeos recientes por canal
  --export                Exporta el render final (requiere --approve-video "APROBAR VIDEO")
  --publish               Sube/publica tras exportar (requiere --approve-upload "APROBAR UPLOAD")
  --approve-video <txt>   Aprobación explícita de exportación
  --approve-upload <txt>  Aprobación explícita de subida/publicación
  --privacy <modo>        YouTube: private|unlisted|public (default: private)
  --facebook-state <modo> Facebook: DRAFT|PUBLISHED|SCHEDULED (default: DRAFT)
  --help                  Muestra esta ayuda

Ejemplos:
  node src/automation/run.mjs --dry-run
  node src/automation/run.mjs --limit 1
  node src/automation/run.mjs --once --export --publish --approve-video "APROBAR VIDEO" --approve-upload "APROBAR UPLOAD"
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return usage();

  const limit = args.limit !== undefined ? Number(args.limit) : 1;
  if (!Number.isFinite(limit) || limit < 0) throw new Error("--limit debe ser un número >= 0");

  const publish = Boolean(args.publish);
  const result = await runAutomation({
    configPath: args.config ? path.resolve(String(args.config)) : path.join(ROOT, "config", "youtube-channels.json"),
    dryRun: Boolean(args["dry-run"]),
    process: args["discover-only"] ? false : args["process-queue"] !== "false",
    limit,
    newsFile: args["news-file"] ? path.resolve(String(args["news-file"])) : null,
    titleTagsFile: args["title-tags-file"] ? path.resolve(String(args["title-tags-file"])) : null,
    maxVideosPerChannel: args["max-videos"] !== undefined ? Number(args["max-videos"]) : undefined,
    exportVideo: Boolean(args.export) || publish,
    publish,
    approveVideo: args["approve-video"] ? String(args["approve-video"]) : "",
    approveUpload: args["approve-upload"] ? String(args["approve-upload"]) : "",
    privacy: args.privacy ? String(args.privacy) : "private",
    facebookState: args["facebook-state"] ? String(args["facebook-state"]) : "DRAFT",
  });

  const summary = result.processing?.summary || result.discovery?.queue?.summary || null;
  console.log("\nResumen:");
  console.log(`- detectados: ${result.discovery.discovered.length}`);
  console.log(`- encolados: ${result.discovery.enqueued.length}`);
  if (summary) console.log(`- cola: ${JSON.stringify(summary.counts)} (total ${summary.total})`);
  if (result.processing?.results?.length) {
    for (const r of result.processing.results) {
      console.log(`- procesado: ${r.slug} => ${r.status}${r.tema ? ` (${r.tema})` : ""}${r.error ? ` - ${r.error}` : ""}`);
    }
  }
  console.log(`- log: ${result.logFile}`);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
