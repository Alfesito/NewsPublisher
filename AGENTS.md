# AGENTS.md — El Panoramax

## Propósito

Este repositorio contiene un flujo semiautomático para crear Reels políticos verticales a partir de declaraciones reales. OpenCode orquesta el proceso; HyperFrames compone el vídeo editable.

## Reglas editoriales

- Usar solo material proporcionado manualmente o una URL indicada manualmente por el usuario.
- No buscar vídeos automáticamente.
- No generar voz, narración, música por defecto ni material ficticio.
- Mantener el audio original.
- No alterar el sentido de las declaraciones ni unir frases separadas si cambia el significado.
- No eliminar marcas de agua ni ocultar la procedencia.
- Trabajar solo con material cuya reutilización esté autorizada.

## Flujo

1. **Ingesta**: archivo local o URL de YouTube manual (`yt-dlp`).
2. **Análisis**: `ffprobe` + `ffmpeg` + transcripción con Whisper (`--language es|auto|...`).
3. **Subtítulos (opcional)**: si el audio no está en español, generar `captions.es.json`, traducir/revisar y activar en la EDL.
4. **Selección / split**: propuesta editorial con timestamps, título, interlocutor y advertencias. Si hay cambios de plano, `split` genera segmentos automáticamente.
5. **Curación editorial**: revisar segmentos/candidatos y quedarse solo con los más importantes; marcar prescindibles como no seleccionados y no exportarlos.
6. **EDL**: `edit-decision-list.json` es la fuente de verdad editorial.
7. **Composición**: proyecto HyperFrames vertical 1080x1920, 30 fps.
8. **Revisión humana**: preview y edición manual.
9. **Exportación**: solo tras aprobación explícita `APROBAR VIDEO`.

## Comandos principales

```bash
node scripts/reel.mjs doctor
node scripts/reel.mjs ingest --slug noticia-001 --url "https://..."
node scripts/reel.mjs ingest --slug noticia-001 --file /ruta/video.mp4
node scripts/reel.mjs analyze --slug noticia-001 [--language es|auto|en|...]
node scripts/reel.mjs captions --slug noticia-001 --from en --headline-seconds 3
node scripts/reel.mjs select --slug noticia-001 [--tighten]
node scripts/reel.mjs tighten --slug noticia-001 [--min-gap 0.45] [--min-silence 0.7] [--pad 0.12] [--dry-run]
node scripts/reel.mjs compose --slug noticia-001
node scripts/reel.mjs split --slug noticia-001 [--min-seconds 8] [--max-seconds 120] [--scene-threshold 0.30] [--force] [--compose]
node scripts/reel.mjs merge --slug noticia-001 [--parts ...] [--out merged] [--force]
node scripts/reel.mjs preview --slug noticia-001
node scripts/reel.mjs export --slug noticia-001 --approve "APROBAR VIDEO" [--all]
node scripts/reel.mjs upload --slug noticia-001 --approve "APROBAR UPLOAD" [--privacy private|unlisted|public]
node scripts/reel.mjs upload-facebook --slug noticia-001 --approve "APROBAR UPLOAD" [--state DRAFT|PUBLISHED|SCHEDULED]
node scripts/reel.mjs upload-instagram --slug noticia-001 --approve "APROBAR UPLOAD" [--caption "..."]
```

## Estructura de trabajo

- `reels/incoming/<slug>/`: fuente original, `input.json`, `brief.md`.
- `reels/work/<slug>/`: análisis, transcripción, candidatos, EDL, proyecto HyperFrames.
- `reels/published/<slug>/`: render final aprobado.

## Convenciones

- No sobrescribir cambios manuales. Los comandos que regeneran artefactos deben preservar archivos existentes salvo `--force`.
- La EDL guarda selecciones y ajustes editoriales; el proyecto HyperFrames es la composición editable.
- Los textos en pantalla deben ser fieles, breves y legibles en móvil.
- Ritmo y micro-cortes: revisar `silences.json` (si existe) y las pausas largas donde el interlocutor solo piensa. Se pueden hacer micro-cortes (editar `ranges` en la EDL) para eliminar silencios incómodos y mejorar fluidez, sin cortar a mitad de frase ni cambiar el sentido.
- Formato de textos:
  - **Arriba (contexto)**: quién habla y/o dónde (`speaker` + `location`) **solo cuando se sepa**. Si no se sabe la persona ni el lugar, no mostrar rótulo superior.
  - **Abajo (mensaje)**: una frase corta que resuma qué ha pasado o qué piensa/defiende el protagonista (`headline`).
  - Usar metadatos de la fuente (`source-metadata.json`, título/descripción/canal) como pista; no inventar identidad ni ubicación.
  - El `headline` debe resumir el tramo seleccionado, no solo sus primeras palabras.
  - Si no hay transcripción/texto fiable, **no forzar textos en pantalla** (sin headline/subtítulos inventados); dejar sin rótulos y marcar revisión manual.
- Duración: objetivo preferente **60 s**, máximo **120 s** (margen flexible). Priorizar 1 minuto; usar hasta 2 minutos solo si hay contenido importante.
- `split` divide automáticamente por cambio de plano (regla determinista, sin confirmación manual) y genera una salida por segmento/grupo; `merge` une los finales en un solo vídeo si hace falta.
- **Preferencia operativa:** cuando se detecten cambios de plano, generar vídeos separados por segmento/plano (usar `split` y exportar cada parte). No fusionar con `merge` salvo petición explícita del usuario.
- **Curación de prescindibles:** después de `split`/selección, no añadir ni exportar partes prescindibles. Quedarse solo con las más importantes. Descartar (no seleccionar/no exportar) segmentos muy cortos o sin sustancia, especulativos, confusos/garbled, procedimentales/de bajo impacto, o redundantes cuando repiten el mismo mensaje (conservar la versión más clara y contundente). Dejar constancia breve del descarte.
- Antes de exportar: duración dentro del máximo permitido (objetivo 60 s, máx 120 s con margen flexible), 1080x1920, 30 fps, audio original, `hyperframes check` en verde.
- La subida/publicación (YouTube/Facebook/Instagram) exige aprobación explícita `APROBAR UPLOAD`. Por defecto queda no pública/borrador cuando la plataforma lo soporta (`private` en YouTube, `DRAFT` en Facebook). Instagram no soporta borrador por API: publica solo con aprobación explícita.

## Skills del proyecto

- `.opencode/skills/news-video-editor/SKILL.md`: orquestación.
- `.opencode/skills/video-analysis/SKILL.md`: análisis/transcripción/propuesta.
- `.opencode/skills/editorial-style/SKILL.md`: estilo editorial y visual.
