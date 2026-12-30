---
name: editorial-style
description: Define el estilo editorial y visual de El Panoramax para Reels políticos basados en declaraciones originales.
---

# Editorial Style

Usa esta skill al redactar títulos, subtítulos, identificaciones y composición visual.

## Editorial

- Tono informativo, claro y directo (alto impacto, pero fiel).
- No inventar contexto ni atribuciones.
- No convertir una cita en titular si pierde matices esenciales.
- Si la transcripción no es fiable o no hay texto verificable, **no mostrar textos inventados en pantalla**. Dejar el vídeo sin subtítulos inventados y marcarlo para revisión manual.

## Subtítulos

- **Siempre activos, en español**, con lo que se dice en el vídeo (generados desde la transcripción).
- Sincronizados con el audio original.
- Estilo por defecto: **reveal palabra por palabra** (la frase se construye progresivamente), centrado, alta legibilidad móvil.
- Cues cortos (pocas palabras por bloque) para máxima densidad visual y retención.
- Frases cortas y legibles en móvil; tipografía grande, alto contraste y peso fuerte.
- Corregir errores evidentes de transcripción sin cambiar el sentido.
- No introducir palabras que no se hayan dicho.
- Cuando el audio está en otro idioma: **traducir** al español con fidelidad antes de exportar. Mantener `sourceText` original y marcar revisión hasta validar la traducción. El timing palabra a palabra puede repartirse proporcionalmente dentro del cue traducido.
- Si no hay transcripción fiable, **no generar subtítulos inventados**; marcar revisión manual.

## Visual

- Formato 1080x1920, 30 fps.
- Branding discreto de El Panoramax.
- **Portada (primer fotograma, ~0.033s por defecto):** frame real del vídeo (recorte/encuadre 9:16 de calidad) + marca `EL PANORAMAX` + gancho textual **fiel** (derivado del headline/EDL). El gancho debe ser corto, legible y no inventado. Sirve como miniatura/primer frame.
- **Sin rótulo de título de noticia durante los clips** (no headline/titular en pantalla durante la declaración). Sin rótulo de contexto superior.
- Mostrar durante el vídeo: **marca EL PANORAMAX + subtítulos en español**.
- Márgenes de seguridad (UI de Reels/TikTok/Shorts): respetar zonas seguras para no quedar bajo botones/overlays de la plataforma.
  - Marca (top-left): `left >= 64px`, `top >= 200px`.
  - Gancho de portada / subtítulos (zona inferior): `left >= 64px`, `right >= 140px`, `bottom >= 360px`.
- Texto dentro de zonas seguras; no tapar caras ni rótulos relevantes.
- Movimiento permitido para retención: micro-zoom sutil sobre el mismo plano y animación de subtítulo (reveal/palabra activa). Sin voz en off, sin música por defecto, sin material inventado.

## Revisión

- Verificar contexto, fidelidad, legibilidad y duración.
- Marcar para revisión humana cualquier ambigüedad de identidad o sentido.
