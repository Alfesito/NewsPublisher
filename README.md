# El Panoramax — Reels políticos

Flujo semiautomático para crear Reels verticales (1080x1920, 30 fps, <= 55 s) a partir de declaraciones políticas reales. Usa OpenCode como orquestador y HyperFrames como motor de composición. Mantiene el audio original y no genera voz ni narración.

## Requisitos

- Node.js 22+
- FFmpeg y FFprobe
- HyperFrames (incluido en `.agents/skills/hyperframes/`)
- `yt-dlp` solo si vas a ingerir por URL de YouTube
- Whisper para transcripción (HyperFrames puede instalar `whisper-cpp` en el primer uso)

Comprobación rápida:

```bash
node scripts/reel.mjs doctor
```

Si falta `yt-dlp` en macOS: `brew install yt-dlp`.

## Uso

1. Ingerir una fuente manual (archivo local o URL de YouTube proporcionada por ti):

```bash
node scripts/reel.mjs ingest --slug noticia-001 --file /ruta/video.mp4
# o
node scripts/reel.mjs ingest --slug noticia-001 --url "https://www.youtube.com/watch?v=..."
```

2. Analizar y transcribir:

```bash
node scripts/reel.mjs analyze --slug noticia-001
```

3. Generar propuesta editorial y EDL editable:

```bash
node scripts/reel.mjs select --slug noticia-001
```

4. (Opcional, recomendado) Recortar pausas/silencios para dar más ritmo (micro-cortes en la EDL, sin tocar palabras):

```bash
node scripts/reel.mjs tighten --slug noticia-001 --dry-run   # previsualiza
node scripts/reel.mjs tighten --slug noticia-001             # aplica
```

5. Revisar/editar `reels/work/noticia-001/edit-decision-list.json` (títulos, timestamps/ranges, clips seleccionados, interlocutor).

6. Componer el proyecto HyperFrames:

```bash
node scripts/reel.mjs compose --slug noticia-001
```

7. Previsualizar y ajustar manualmente en HyperFrames:

```bash
node scripts/reel.mjs preview --slug noticia-001
```

8. Exportar solo tras revisión humana:

```bash
node scripts/reel.mjs export --slug noticia-001 --approve "APROBAR VIDEO"
```

## Salidas

- `reels/incoming/<slug>/`: fuente original, metadatos y brief.
- `reels/work/<slug>/`: análisis, transcripción, candidatos, EDL, revisión y proyecto HyperFrames.
- `reels/published/<slug>/final.mp4`: vídeo final aprobado.

## Reglas importantes

- Solo usar material proporcionado manualmente y con autorización de reutilización.
- No hay búsqueda automática de vídeos ni publicación automática.
- No se elimina la marca de agua ni se oculta la procedencia.
- Los comandos no sobrescriben cambios manuales salvo `--force`.
- La EDL (`edit-decision-list.json`) es la fuente de verdad editorial.
- La exportación final exige aprobación explícita: `APROBAR VIDEO`.

## Pruebas

```bash
npm test
```
