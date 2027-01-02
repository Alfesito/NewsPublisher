# AGENTS.md — El Panoramax

## Propósito

Este repositorio contiene un flujo semiautomático para crear Reels políticos verticales a partir de declaraciones reales. OpenCode orquesta el proceso; HyperFrames compone el vídeo editable.

## Reglas editoriales

- Usar solo material proporcionado manualmente, una URL indicada manualmente por el usuario, o vídeos detectados automáticamente desde los canales configurados en `config/youtube-channels.json`.
- No hacer búsqueda abierta de vídeos en la web/redes; la detección automática se limita a los canales de YouTube configurados explícitamente.
- No generar voz, narración, música por defecto ni material ficticio.
- Mantener el audio original.
- No alterar el sentido de las declaraciones ni unir frases separadas si cambia el significado.
- No eliminar marcas de agua ni ocultar la procedencia.
- Trabajar solo con material cuya reutilización esté autorizada.

## Flujo

1. **Ingesta**: archivo local, URL de YouTube manual, o URL detectada por el trigger automático desde canales configurados (`yt-dlp`).
2. **Análisis**: `ffprobe` + `ffmpeg` + transcripción con Whisper (por defecto `--language auto`; no forzar `es` salvo confirmar que el audio es español).
3. **Subtítulos (opcional)**: si el audio no está en español, generar `captions.es.json`, traducir/revisar y activar en la EDL.
4. **Selección / split**: propuesta editorial con timestamps, título, interlocutor y advertencias. Si hay cambios de plano, `split` genera segmentos automáticamente.
5. **Curación editorial**: revisar segmentos/candidatos y quedarse solo con los más importantes; marcar prescindibles como no seleccionados y no exportarlos.
6. **EDL**: `edit-decision-list.json` es la fuente de verdad editorial.
7. **Composición**: proyecto HyperFrames vertical 1080x1920, 30 fps.
8. **Revisión humana**: preview y edición manual.
9. **Exportación**: solo tras aprobación explícita `APROBAR VIDEO`.

### Automatización (trigger)

- Configuración de canales: `config/youtube-channels.json`.
- Fuente de temáticas/noticias: `https://raw.githubusercontent.com/Alfesito/ObjectiveView/refs/heads/main/data/analisis_noticias.json` (`tags_noticias`, `tema`, `contexto`).
- Filtro de título/descripción (gate): el título o la descripción del vídeo debe coincidir de forma **estricta** con al menos un tag específico (no genérico) de `https://raw.githubusercontent.com/Alfesito/News_Intelligence/refs/heads/main/data/tags_top30.json` (`titleTagsSourceUrl` en config): frase exacta por límites de palabra o todos los tokens significativos del tag. Si no coincide, se ignora antes de encolar.
- Matching vídeo-noticia: se compara el vídeo (título/descripción y, tras analizar, transcripción) con las noticias por tags/tema. Solo se encola si supera `minRelevanceScore` (config, por defecto 6; mínimo 3) **y** hay evidencia suficiente: al menos 2 evidencias específicas no genéricas en título/descripción, incluyendo 1 ancla. Si la coincidencia es ambigua, borderline o la transcripción no confirma, queda en `needs_review`.
- Si tras analizar/transcribir se descarta el vídeo (p. ej. la transcripción apunta a otra noticia, o no confirma evidencia suficiente), no se dejan carpetas del slug en `reels/incoming`, `reels/work` ni `reels/published`.
- Ejecución: `./script/run-automation.sh` (lógica en `src/automation/`).
- Frecuencia: pasar `--watch` (o `--interval 3600`, por defecto 3600s = 1 hora). Para una sola ejecución usar `--once`.
- Solo entran al flujo vídeos publicados hace menos de 24 horas (`maxAgeHours` en config; se valida al detectar y antes de procesar la cola).
- Solo entran vídeos con duración menor de 5 minutos (`maxDurationSeconds` en config, por defecto 300s). Si la duración es desconocida, se omiten.
- Si detecta varios vídeos candidatos, los encola y procesa en FIFO.
- Si un vídeo coincide con una noticia, el **título de publicación parte del título original del vídeo** (lo que se está presentando) y se adapta con inteligencia/fidelidad al clip/edición; el `tema` se usa como contexto, no como título. La descripción usa `contexto` de la noticia y, si existe, el enlace de análisis (sin fuente original ni canal).
- Ingesta YouTube (yt-dlp): si aparece `Sign in to confirm you're not a bot`, refrescar cookies del navegador en `secrets/youtube/cookies.txt` (o `YTDLP_COOKIES`). La automatización reencola errores transitorios de ingesta (backoff) y recupera ítems atascados en `processing`.
- Por defecto prepara hasta `compose`/revisión. Puede exportar/publicar en foreground solo con aprobaciones explícitas (`--export --approve-video "APROBAR VIDEO" --publish --approve-upload "APROBAR UPLOAD"`); nunca en background.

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
node scripts/reel.mjs upload-tiktok --slug noticia-001 --approve "APROBAR UPLOAD" [--caption "..."]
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
  - **Portada (primer fotograma):** el vídeo empieza con una portada de 1 fotograma (~0.033s) generada desde un frame real del propio vídeo (1080x1920, calidad alta) + marca `EL PANORAMAX` + **gancho factual** (derivado del headline/EDL, sin inventar). La imagen se guarda como archivo real en `reels/work/<slug>/cover.jpg` y se copia a `hyperframes/assets/cover.jpg`.
  - **Sin rótulo de título de noticia durante el vídeo** (no mostrar headline/titular en pantalla durante los clips). El gancho textual solo se permite en la portada.
  - **Subtítulos siempre activos en español** con lo que se dice en el vídeo (generados desde la transcripción). Mantener marca `EL PANORAMAX` + subtítulos.
  - Estilo por defecto (código): **reveal palabra por palabra**, centrado, tipografía grande/alto contraste (viral legible), micro-zoom sutil del plano y cero aire muerto (tighten automático).
  - **Vídeo no español**: el pipeline detecta el idioma y traduce automáticamente los subtítulos al español (conservando `sourceText` original). Revisar fidelidad antes de exportar. Si la traducción automática falla, se conservan los artefactos y se marca como `needs_review` (traducción pendiente) para recuperación; la exportación/publicación automática queda bloqueada hasta que los subtítulos estén en español revisados (`needsReview:false`/sin `translationPending`). Nunca publicar sin subtítulos en español fieles.
  - No inventar texto. Si no hay transcripción/texto fiable, no forzar subtítulos inventados; marcar revisión manual.
- Duración: objetivo preferente **60 s**, máximo **120 s** (margen flexible). Priorizar 1 minuto; usar hasta 2 minutos solo si hay contenido importante.
- `split` divide automáticamente por cambio de plano (regla determinista, sin confirmación manual) y genera una salida por segmento/grupo; `merge` une los finales en un solo vídeo si hace falta.
- **Preferencia operativa:** cuando se detecten cambios de plano, generar vídeos separados por segmento/plano (usar `split` y exportar cada parte). No fusionar con `merge` salvo petición explícita del usuario.
- **Curación de prescindibles:** después de `split`/selección, no añadir ni exportar partes prescindibles. Quedarse solo con las más importantes. Descartar (no seleccionar/no exportar) segmentos muy cortos o sin sustancia, especulativos, confusos/garbled, procedimentales/de bajo impacto, o redundantes cuando repiten el mismo mensaje (conservar la versión más clara y contundente). Dejar constancia breve del descarte.
- Antes de exportar: duración dentro del máximo permitido (objetivo 60 s, máx 120 s con margen flexible), 1080x1920, 30 fps, audio original, `hyperframes check` en verde.
- **HyperFrames media (evitar render negro/sin audio):** `hyperframes/assets/source.mp4` debe ser un **archivo real dentro del proyecto** (no symlink a una ruta fuera del proyecto). HyperFrames puede omitir media “outside the project” en proyectos no creados en esta máquina, y entonces el render sale negro/sin audio (404 del asset, sin stream de audio, bitrate muy bajo). Si `compose` dejó un symlink, reemplazarlo por copia del source antes de renderizar/exportar.
- La subida/publicación (YouTube/Facebook/Instagram/TikTok) exige aprobación explícita `APROBAR UPLOAD`. Por defecto queda no pública/borrador cuando la plataforma lo soporta (`private` en YouTube, `DRAFT` en Facebook). Instagram no soporta borrador por API: publica solo con aprobación explícita. TikTok por defecto se sube al inbox/borrador (semiautomático, modo inbox) y requiere publicación manual en la app; en ese modo la API no acepta caption, así que el CLI guarda/imprime el caption para pegarlo. Con `--mode direct` usa Direct Post y envía caption/hashtags (`post_info.title`), pero requiere scope `video.publish` y el estado de auditoría de la app puede limitar la visibilidad.

## Skills del proyecto

- `.opencode/skills/news-video-editor/SKILL.md`: orquestación.
- `.opencode/skills/video-analysis/SKILL.md`: análisis/transcripción/propuesta.
- `.opencode/skills/editorial-style/SKILL.md`: estilo editorial y visual.
