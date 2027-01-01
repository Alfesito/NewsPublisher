# El Panoramax — Reels políticos

Flujo semiautomático para crear Reels verticales (1080x1920, 30 fps, <= 55 s) a partir de declaraciones políticas reales. Usa OpenCode como orquestador y HyperFrames como motor de composición. Mantiene el audio original y no genera voz ni narración.

## Metadatos de publicación

Al seleccionar, ajustar o subir un vídeo, el sistema genera un título reescrito a partir del título original y la transcripción del clip. OpenCode se usa por defecto para proponer el título y tags; la salida se valida contra las fuentes y existe un fallback local si el modelo no está disponible.

```bash
# Opcional: fijar un modelo disponible en tu configuración de OpenCode
export OPENCODE_METADATA_MODEL="provider/model"

# Desactivar la IA y usar únicamente el fallback local
export TITLE_AI=0
```

La noticia relacionada se elige entre las coincidencias válidas por `fecha_analisis` más reciente. YouTube recibe tags; Facebook los incorpora como hashtags en la descripción.

## Requisitos

- Node.js 22+
- FFmpeg y FFprobe
- HyperFrames (incluido en `.agents/skills/hyperframes/`)
- `yt-dlp` solo si vas a ingerir por URL de YouTube
- Whisper para transcripción (HyperFrames puede instalar `whisper-cpp` en el primer uso)
- Para subir a YouTube: dependencias Node instaladas (`npm install`) y credencial OAuth de Google Cloud
- Para subir a Facebook: una Página de Facebook y un token de acceso (Page access token) con permisos de publicación de Reels
- Para subir a Instagram: una cuenta profesional de Instagram vinculada a la Página, `ig_user_id` y token con permisos `instagram_basic` + `instagram_content_publish`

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

10. (Opcional) Subir a Facebook como Reel en borrador (requiere aprobación explícita):

```bash
node scripts/reel.mjs upload-facebook --slug noticia-001 --approve "APROBAR UPLOAD"
```

Opciones útiles:

```bash
node scripts/reel.mjs upload-facebook --slug noticia-001 --state DRAFT --title "Titular" --description "Descripción #politica" --approve "APROBAR UPLOAD"
# --state: DRAFT|PUBLISHED|SCHEDULED (default: DRAFT)
# --file: ruta a un mp4 concreto (por defecto usa reels/published/<slug>/final.mp4)
# --page-config: ruta al JSON de configuración (default: secrets/facebook/page.json)
```

11. (Opcional) Publicar en Instagram como Reel (requiere aprobación explícita):

```bash
node scripts/reel.mjs upload-instagram --slug noticia-001 --approve "APROBAR UPLOAD"
```

Opciones útiles:

```bash
node scripts/reel.mjs upload-instagram --slug noticia-001 --caption "Texto del Reel #politica" --approve "APROBAR UPLOAD"
# --caption: texto del post (por defecto usa la descripción generada desde la EDL)
# --file: ruta a un mp4 concreto (por defecto usa reels/published/<slug>/final.mp4)
# --account-config: JSON de configuración (default: secrets/instagram/account.json; fallback: secrets/facebook/page.json)
# --share-to-feed: comparte también en el feed (opcional)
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

## Subida a Facebook (Reel en borrador)

La subida usa la **Graph API** de Meta (`/{page-id}/video_reels`) en 3 fases (start → upload → finish). Solo funciona con **Páginas de Facebook** (no perfiles personales).

1. Crea/usa una app en Meta for Developers con acceso a la Página y permisos de publicación (p. ej. `pages_manage_posts`, `pages_read_engagement`).
2. Obtén el `page_id` y un **Page access token** con permisos sobre esa Página.
3. Crea `secrets/facebook/page.json` (no se commitea):

```json
{
  "page_id": "TU_PAGE_ID",
  "page_access_token": "TU_PAGE_ACCESS_TOKEN"
}
```

También se admiten `key`/`token` como nombre del campo del token, o las variables de entorno `FACEBOOK_PAGE_ID` y `FACEBOOK_PAGE_ACCESS_TOKEN`.

4. Ejecuta la subida (por defecto queda en borrador):

```bash
node scripts/reel.mjs upload-facebook --slug noticia-001 --approve "APROBAR UPLOAD"
```

Notas:
- `DRAFT` deja el Reel como borrador en la Página (no publicado); se revisa/publica en Meta Business Suite.
- La API key de `.env` (`api_facebook`) no es un Page access token; la subida necesita un token de Página con permisos.
- `secrets/` y `.env` están ignorados por git; no los subas.

## Subida a Instagram (Reel publicado)

La subida usa la **Instagram Content Publishing API** (Graph API, ruta Page-linked) con subida resumable local. Solo funciona con cuentas **profesionales** de Instagram (Business/Creator) vinculadas a una Página.

1. Vincula la cuenta profesional de Instagram a la Página de Facebook.
2. Asegura permisos en la app/token: `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`.
3. Añade `ig_user_id` en `secrets/facebook/page.json` (o crea `secrets/instagram/account.json`):

```json
{
  "page_id": "TU_PAGE_ID",
  "ig_user_id": "TU_IG_USER_ID",
  "page_access_token": "TU_PAGE_ACCESS_TOKEN"
}
```

También se admiten `instagram_user_id` y variables de entorno `INSTAGRAM_USER_ID` / `FACEBOOK_PAGE_ACCESS_TOKEN`.

4. Ejecuta la publicación (requiere aprobación explícita):

```bash
node scripts/reel.mjs upload-instagram --slug noticia-001 --approve "APROBAR UPLOAD"
```

Notas:
- La API de Instagram **no soporta borrador** de Reels como Facebook; este comando publica el Reel cuando el contenedor termina de procesarse.
- El mismo Page access token puede servir si la cuenta IG está vinculada y el token tiene permisos de Instagram.
- `secrets/` y `.env` están ignorados por git; no los subas.

## Salidas

- `reels/incoming/<slug>/`: fuente original, metadatos y brief.
- `reels/work/<slug>/`: análisis, transcripción, candidatos, EDL, revisión y proyecto HyperFrames.
- `reels/published/<slug>/final.mp4`: vídeo final aprobado.
- `reels/published/<slug>/upload.json`: recibo de la subida a YouTube (si se subió).
- `reels/published/<slug>/upload-facebook.json`: recibo de la subida a Facebook (si se subió).
- `reels/published/<slug>/upload-instagram.json`: recibo de la publicación en Instagram (si se subió).

## Automatización (trigger)

Configura canales en `config/youtube-channels.json` y ejecuta:

```bash
# una ejecución (FIFO, 1 vídeo por defecto)
./script/run-automation.sh --once

# automático cada hora
./script/run-automation.sh --watch

# automático con intervalo personalizado (segundos)
./script/run-automation.sh --watch --interval 1800

# override explícito de cookies (opcional)
./script/run-automation.sh --once --cookies /ruta/otra-cookies.txt
```

- `--cookies <ruta>`: ruta de cookies para `yt-dlp` (override). Si no se indica, se usa por defecto `secrets/youtube/cookies.txt` cuando existe (recomendado para evitar bloqueos/verificación de YouTube). Si no hay cookies disponibles, se ejecuta sin cookies.

El trigger detecta vídeos nuevos en los canales configurados, filtra por título o descripción (debe contener al menos un tag de `titleTagsSourceUrl`, por defecto `tags_top30.json` de News_Intelligence), los relaciona con `tags_noticias` de `analisis_noticias.json`, encola en FIFO y prepara la edición hasta `compose`/revisión. Solo entran vídeos publicados hace menos de 24 horas (`maxAgeHours` en `config/youtube-channels.json`; se comprueba al detectar y antes de procesar). Si hay coincidencia con noticia, usa `tema` como título y `contexto` como descripción. Por defecto no exporta/publica; puede hacerlo en foreground con aprobaciones explícitas:

```bash
./script/run-automation.sh --once --export --publish --approve-video "APROBAR VIDEO" --approve-upload "APROBAR UPLOAD"
```

## Reglas importantes

- Usar solo material proporcionado manualmente, URL indicada manualmente, o vídeos detectados desde canales configurados en `config/youtube-channels.json`, con autorización de reutilización.
- No hay búsqueda abierta de vídeos; la detección automática solo usa los canales configurados. No hay publicación automática.
- No se elimina la marca de agua ni se oculta la procedencia.
- Los comandos no sobrescriben cambios manuales salvo `--force`.
- La EDL (`edit-decision-list.json`) es la fuente de verdad editorial.
- La exportación final exige aprobación explícita: `APROBAR VIDEO`.
- La subida/publicación (YouTube/Facebook/Instagram/TikTok) exige aprobación explícita: `APROBAR UPLOAD`. Por defecto queda no pública/borrador cuando la plataforma lo soporta (`private` en YouTube, `DRAFT` en Facebook). Instagram no soporta borrador por API: el comando publica. TikTok (app no auditada) se sube al **inbox/borrador** y se publica manualmente en la app (semiautomático).

## Pruebas

```bash
npm test
```
