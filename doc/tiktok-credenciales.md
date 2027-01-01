# TikTok (Content Posting API) — subida semiautomática al inbox

Este proyecto sube el vídeo a TikTok usando la **Content Posting API (modo Inbox / Upload)**.  
Como la app no está auditada/aprobada para publicación pública directa, el flujo es **semiautomático**:

1. El comando sube el MP4 al **inbox/borrador** de la cuenta TikTok autorizada.
2. TikTok envía una notificación al usuario.
3. **Tú abres TikTok y publicas/terminas el borrador manualmente** en la app.

No se publica automáticamente en público.

## Requisitos

- App en [TikTok for Developers](https://developers.tiktok.com/) con producto **Content Posting API** añadido.
- Login Kit / OAuth configurado (redirect URI).
- Scope aprobado/solicitado para la cuenta: `video.upload` (y `user.info.basic`).
- Modo no auditado: usar tu propia cuenta / usuarios de prueba permitidos por TikTok.

## Credenciales locales

Guarda las credenciales en `secrets/tictoc/credentials.json` (ya ignorado por git):

```json
{
  "app_id": "TU_APP_ID",
  "client_id": "TU_CLIENT_KEY",
  "client_secret": "TU_CLIENT_SECRET"
}
```

También se aceptan `client_key` / `client_secret`. Ruta alternativa soportada: `secrets/tiktok/account.json`.

## Autorización OAuth (primera vez)

El comando abre el navegador y guarda el token local en `secrets/tictoc/token.json` (chmod 600).

- Redirect URI local usado por el flujo: `http://127.0.0.1:<puerto>/callback/`
- Registra ese redirect URI en la configuración Login Kit de tu app TikTok (o ajusta la app para permitirlo). Si TikTok exige un redirect fijo/HTTPS, usa un redirect registrado y adapta la config.

Variables opcionales:
- `TIKTOK_CLIENT_KEY`
- `TIKTOK_CLIENT_SECRET`
- `TIKTOK_REDIRECT_URI`
- `TIKTOK_SCOPES` (por defecto: `user.info.basic,video.upload`)

## Uso

```bash
node scripts/reel.mjs upload-tiktok --slug <slug> --approve "APROBAR UPLOAD"
```

Opciones:
- `--file ruta.mp4` (por defecto usa el exportado en `reels/published/<slug>/`)
- `--caption "..."` (por defecto usa título/descrición/hashtags generados)
- `--account-config secrets/tictoc/credentials.json`
- `--token secrets/tictoc/token.json`

## Salida

- Recibo: `reels/published/<slug>/upload-tiktok.json`
- Estado esperado: `uploaded_to_inbox` + `publish_id`

## Limitaciones

- Sin auditoría de app: **no** hay publicación pública automática (Direct Post público requiere auditoría).
- El borrador debe completarse/publicarse en la app TikTok.
- Máximo de borradores pendientes por usuario en 24h limitado por TikTok (normalmente 5).
- Requisitos de vídeo: MP4/H.264 recomendado, <= 4GB, duración/ratio válidos para TikTok.
