# Credenciales de Facebook (Reels) — Resumen

Este proyecto sube Reels a una Página de Facebook con la Graph API (`/{page_id}/video_reels`).

Configuración usada por el script: `secrets/facebook/page.json` (o variable de entorno).

## 1) Crear el archivo de config

Ruta: `secrets/facebook/page.json`

```json
{
  "page_id": "TU_PAGE_ID",
  "page_access_token": "TU_PAGE_ACCESS_TOKEN",
  "graph_version": "v20.0"
}
```

Campos aceptados por el script:
- `page_id` (también `pageId` / `id`)
- `page_access_token` (también `pageAccessToken` / `access_token` / `key` / `token`)

Alternativa por entorno:
- `FACEBOOK_PAGE_ID`
- `FACEBOOK_PAGE_ACCESS_TOKEN`

## 2) Obtener ID y token (paso a paso)

1. Entra en Meta for Developers y usa la app conectada a la Página: https://developers.facebook.com/apps/
2. Abre Graph API Explorer: https://developers.facebook.com/tools/explorer/
3. Selecciona tu app y genera un **User Access Token** con permisos:
   - `pages_show_list`
   - `pages_read_engagement`
   - `pages_manage_posts`
4. Obtén las páginas y el token de página con:
   - `GET /me/accounts?fields=id,name,access_token`
5. De la respuesta, copia:
   - `id` de la Página → `page_id`
   - `access_token` de esa Página → `page_access_token` (**Page Access Token**, no el user token)
6. Guarda ambos valores en `secrets/facebook/page.json`.

## 3) Verificar que el token es de la Página

```bash
curl -sG "https://graph.facebook.com/v20.0/me?fields=id,name" \
  --data-urlencode "access_token=TU_PAGE_ACCESS_TOKEN"
```

El `id` devuelto debe coincidir con `page_id`.

## 4) Subir un Reel (borrador por defecto)

```bash
node scripts/reel.mjs upload-facebook --slug <slug> --approve "APROBAR UPLOAD"
```

- Estado por defecto: `DRAFT` (no público).
- Otros estados: `PUBLISHED`, `SCHEDULED`.

## Errores comunes

- **`100 / subcode 33` ("Object does not exist / missing permissions")**: `page_id` incorrecto o el token no tiene acceso a ese objeto. Suele pasar al usar el ID de usuario en vez del ID de la Página.
- **`#200 Subject does not have permission to post videos on this target`**: el token no es un Page Access Token válido para esa Página, faltan permisos, o la app/rol no tiene permiso de publicación de vídeo/Reels.

## Caducidad del token

- User token corto: ~1–2 horas.
- User token long-lived: ~60 días.
- Page Access Token derivado de un user token long-lived: suele ser long-lived (puede no caducar por tiempo), pero puede invalidarse por cambios de contraseña, permisos o acceso de la app.
- Para automatización estable: usar System User en Business Manager (token no expirante).

Comprobar caducidad/validez:
- https://developers.facebook.com/tools/debug/accesstoken/
- API (requiere app access token): `GET /debug_token?input_token=...&access_token={app_id}|{app_secret}` (`expires_at`, `is_valid`).
