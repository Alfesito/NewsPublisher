---
name: editorial-style
description: Define el estilo editorial y visual de El Panoramax para Reels políticos basados en declaraciones originales.
---

# Editorial Style

Usa esta skill al redactar títulos, subtítulos, identificaciones y composición visual.

## Editorial

- Tono informativo, sobrio y claro.
- Títulos breves, fieles a la declaración, sin clickbait.
- No inventar contexto ni atribuciones.
- Usar el título/descripción/metadatos de la fuente como pista para identificar tema, interlocutor o lugar; confirmar solo con evidencia.
- El headline debe resumir el tramo seleccionado completo, no solo el inicio.
- No convertir una cita en titular si pierde matices esenciales.
- Si la transcripción no es fiable o no hay texto verificable, **no mostrar textos inventados en pantalla** (ni headline ni cita). Dejar el vídeo sin rótulos de texto y marcarlo para revisión manual.

## Subtítulos

- Sincronizados con el audio original.
- Frases cortas y legibles en móvil.
- Corregir errores evidentes de transcripción sin cambiar el sentido.
- No introducir palabras que no se hayan dicho.
- Cuando el audio está en otro idioma, mostrar subtítulos en español fieles al sentido original.
- Modo recomendado: mostrar primero el `headline` (resumen) y, después, los subtítulos traducidos en la misma zona inferior.
- La traducción debe revisarse antes de exportar; no publicar subtítulos automáticos sin revisión.
- Si no hay transcripción fiable, **no generar subtítulos** ni texto en pantalla; dejar solo audio/vídeo original y marcar revisión manual.

## Visual

- Formato 1080x1920, 30 fps.
- Branding discreto de El Panoramax.
- Texto en pantalla en dos zonas:
  - **Arriba**: quién habla y/o dónde (`speaker` + `location`) solo cuando se sepa. Pequeño, discreto, en zona segura.
  - **Abajo**: frase corta que resuma qué ha pasado o qué piensa/defiende (`headline`).
- Si hay subtítulos de traducción (`headline-then-captions`): mostrar el `headline` abajo al inicio y luego reemplazarlo por subtítulos en español sincronizados, en la misma zona inferior.
- No inventar identidad ni ubicación. Si no se puede verificar persona ni lugar, no mostrar rótulo superior. Nunca mostrar "Interlocutor desconocido".
- Márgenes de seguridad (UI de Reels/TikTok/Shorts): respetar zonas seguras para no quedar bajo botones/overlays de la plataforma.
  - Marca (top-left): `left >= 64px`, `top >= 200px` (agrupada junto al bloque superior).
  - Contexto superior (speaker/lugar): `left >= 64px`, `right >= 140px`, `top >= 268px` (justo debajo de la marca).
  - Frase inferior (headline/subtítulos): `left >= 64px`, `right >= 140px`, `bottom >= 360px`.
- Texto dentro de zonas seguras; no tapar caras ni rótulos relevantes.
- Sin animaciones innecesarias, sin voz en off, sin música por defecto.

## Revisión

- Verificar contexto, fidelidad, legibilidad y duración.
- Marcar para revisión humana cualquier ambigüedad de identidad o sentido.
