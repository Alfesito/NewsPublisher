# El Panoramax — Reels políticos

Flujo semiautomático para crear Reels verticales (1080x1920, 30 fps, <= 55 s) a partir de declaraciones políticas reales. Usa OpenCode como orquestador y HyperFrames como motor de composición. Mantiene el audio original y no genera voz ni narración.

## Requisitos

- Node.js 22+
- FFmpeg y FFprobe
- HyperFrames (incluido en `.agents/skills/hyperframes/`)
- `yt-dlp` solo si vas a ingerir por URL de YouTube
- Whisper para transcripción (HyperFrames puede instalar `whisper-cpp` en el primer uso)
- Para subir a YouTube: dependencias Node instaladas (`npm install`) y credencial OAuth de Google Cloud

Comprobación rápida:

```bash
npm install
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

9. (Opcional) Subir a YouTube como borrador/privado (requiere aprobación explícita):

```bash
node scripts/reel.mjs upload --slug noticia-001 --approve "APROBAR UPLOAD"
```

Opciones útiles:

```bash
node scripts/reel.mjs upload --slug noticia-001 --privacy private --title "Titular" --description "Descripción" --tags "politica,panoramax" --approve "APROBAR UPLOAD"
# --privacy: private|unlisted|public (default: private)
# --file: ruta a un mp4 concreto (por defecto usa reels/published/<slug>/final.mp4)
```

## Subida a YouTube (OAuth)

La subida usa la **YouTube Data API v3** con OAuth 2.0 (la API key no sirve para subir vídeos).

1. En Google Cloud Console, habilita **YouTube Data API v3**.
2. Configura la pantalla de consentimiento OAuth (tipo **Externo**, modo **En prueba** está bien para uso personal) y añade tu cuenta como usuario de prueba.
3. Crea una credencial **OAuth Client ID** tipo **Desktop app** y descarga el JSON.
4. Guarda el JSON en `secrets/youtube/client_secret.json` (ruta por defecto, no se commitea).
5. Ejecuta el comando `upload`: la primera vez te pedirá autorizar en navegador y guardará `secrets/youtube/token.json` localmente.

Notas:
- `private` es el equivalente a “borrador/no público” en la API (YouTube no expone un estado `draft` por API).
- `secrets/` y `.env` están ignorados por git; no los subas.

## Salidas

- `reels/incoming/<slug>/`: fuente original, metadatos y brief.
- `reels/work/<slug>/`: análisis, transcripción, candidatos, EDL, revisión y proyecto HyperFrames.
- `reels/published/<slug>/final.mp4`: vídeo final aprobado.
- `reels/published/<slug>/upload.json`: recibo de la subida a YouTube (si se subió).

## Reglas importantes

- Solo usar material proporcionado manualmente y con autorización de reutilización.
- No hay búsqueda automática de vídeos ni publicación automática.
- No se elimina la marca de agua ni se oculta la procedencia.
- Los comandos no sobrescriben cambios manuales salvo `--force`.
- La EDL (`edit-decision-list.json`) es la fuente de verdad editorial.
- La exportación final exige aprobación explícita: `APROBAR VIDEO`.
- La subida a YouTube exige aprobación explícita: `APROBAR UPLOAD` y por defecto sube en `private`.

## Pruebas

```bash
npm test
```
