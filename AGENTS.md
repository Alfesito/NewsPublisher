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
4. **Selección**: propuesta editorial con timestamps, título, interlocutor y advertencias.
5. **EDL**: `edit-decision-list.json` es la fuente de verdad editorial.
6. **Composición**: proyecto HyperFrames vertical 1080x1920, 30 fps.
7. **Revisión humana**: preview y edición manual.
8. **Exportación**: solo tras aprobación explícita `APROBAR VIDEO`.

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
node scripts/reel.mjs preview --slug noticia-001
node scripts/reel.mjs export --slug noticia-001 --approve "APROBAR VIDEO"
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
  - **Arriba (contexto)**: quién habla y dónde, si es posible (`speaker` + `location`). Si no se sabe, usar `Interlocutor desconocido` y omitir lugar.
  - **Abajo (mensaje)**: una frase corta que resuma qué ha pasado o qué piensa/defiende el protagonista (`headline`).
  - Usar metadatos de la fuente (`source-metadata.json`, título/descripción/canal) como pista; no inventar identidad ni ubicación.
  - El `headline` debe resumir el tramo seleccionado, no solo sus primeras palabras.
- Antes de exportar: duración <= 55 s, 1080x1920, 30 fps, audio original, `hyperframes check` en verde.

## Skills del proyecto

- `.opencode/skills/news-video-editor/SKILL.md`: orquestación.
- `.opencode/skills/video-analysis/SKILL.md`: análisis/transcripción/propuesta.
- `.opencode/skills/editorial-style/SKILL.md`: estilo editorial y visual.
