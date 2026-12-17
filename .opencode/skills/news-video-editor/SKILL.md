---
name: news-video-editor
description: Orquesta el flujo de edición semiautomática de Reels políticos de El Panoramax, desde la ingesta manual hasta la exportación aprobada.
---

# News Video Editor

Usa esta skill cuando el usuario quiera crear o continuar un Reel político en este repositorio.

## Alcance

- Aceptar solo una fuente manual: archivo local o URL de YouTube proporcionada por el usuario.
- Ejecutar el flujo en orden: ingesta, análisis, transcripción, propuesta editorial, EDL, composición HyperFrames, revisión, exportación.
- No buscar vídeos automáticamente. No publicar. No generar voz ni narración.

## Flujo

1. Confirmar slug, fuente y autorización de reutilización.
2. Ejecutar `node scripts/reel.mjs ingest ...`.
3. Ejecutar `node scripts/reel.mjs analyze --slug <slug>`.
4. Revisar `reels/work/<slug>/transcript.json` y generar/revisar `candidates.json`.
5. Crear o actualizar `edit-decision-list.json` sin borrar decisiones manuales.
6. Ejecutar `node scripts/reel.mjs compose --slug <slug>`.
7. Abrir preview con HyperFrames y pedir revisión humana.
8. Exportar solo con `APROBAR VIDEO`.

## Reglas

- La EDL es la fuente de verdad editorial.
- No sobrescribir `edit-decision-list.json` ni el proyecto HyperFrames si ya tienen cambios manuales, salvo petición explícita.
- Usar `source-metadata.json`, `brief.md` y el título/descripción de la fuente como contexto para proponer `speaker`, `location` y `headline`; nunca inventar.
- Cada clip debe incluir contexto visible: `speaker` + `location` (si es posible) arriba, y `headline` (resumen corto de lo ocurrido/lo que piensa) abajo.
- El `headline` debe resumir el tramo seleccionado, no solo sus primeras palabras.
- Revisar `silences.json` y el ritmo: si hay pausas largas de pensamiento, proponer micro-cortes con `ranges` en la EDL (varios tramos) para mejorar fluidez, sin cortar a mitad de frase.
- Antes de componer, valida que la suma de clips seleccionados no supere 55 s.
- Antes de exportar, ejecuta `node scripts/reel.mjs export ... --approve "APROBAR VIDEO"`.
