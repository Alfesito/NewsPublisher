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
5. Si hay cambios de plano, usar `node scripts/reel.mjs split --slug <slug> ...` para generar segmentos.
6. **Curar antes de exportar:** revisar cada segmento/candidato y quedarse solo con los más importantes. Marcar prescindibles como no seleccionados y no componer/no exportar (cortos/sin sustancia, especulativos, confusos, procedimentales/de bajo impacto o redundantes; conservar la versión más clara).
7. Crear o actualizar `edit-decision-list.json` sin borrar decisiones manuales.
8. Ejecutar `node scripts/reel.mjs compose --slug <slug>` (o componer solo partes seleccionadas).
9. Abrir preview con HyperFrames y pedir revisión humana.
10. Exportar solo con `APROBAR VIDEO`.

## Reglas

- La EDL es la fuente de verdad editorial.
- No sobrescribir `edit-decision-list.json` ni el proyecto HyperFrames si ya tienen cambios manuales, salvo petición explícita.
- Usar `source-metadata.json`, `brief.md` y el título/descripción de la fuente como contexto para proponer `speaker`, `location` y `headline`; nunca inventar.
- Portada (primer fotograma): `compose` genera por defecto una portada de 1 frame (~0.033s) desde un frame real del clip (`cover.jpg`) con gancho factual (`cover.headline`, derivado del headline/EDL). Ajustable con `--cover-duration`, `--cover-frame-at`, `--cover-image`, `--cover-headline`, `--no-cover`. No inventar texto.
- Cada clip debe incluir contexto visible: arriba `speaker` + `location` solo cuando se sepan (si no, sin rótulo superior; nunca "Interlocutor desconocido"); abajo `headline` (resumen corto de lo ocurrido/lo que piensa).
- El `headline` debe resumir el tramo seleccionado, no solo sus primeras palabras.
- Si no hay transcripción/texto fiable, **no forzar textos en pantalla**: omitir headline/subtítulos no verificables y marcar revisión manual antes de componer/exportar.
- Revisar `silences.json` y el ritmo: si hay pausas largas de pensamiento, proponer micro-cortes con `ranges` en la EDL (varios tramos) para mejorar fluidez, sin cortar a mitad de frase.
- **Curación de prescindibles:** no añadir ni exportar partes prescindibles. Quedarse solo con las más importantes; descartar cortas/sin sustancia, especulativas, confusas, procedimentales/de bajo impacto o redundantes (conservar la más clara/contundente). Registrar brevemente el motivo.
- Antes de componer, valida la duración: objetivo 60 s, máximo 120 s (margen flexible). Prioriza 1 minuto.
- Antes de exportar, ejecuta `node scripts/reel.mjs export ... --approve "APROBAR VIDEO"`.
- **Evitar render negro/sin audio:** antes de renderizar, confirma que `reels/work/<slug>/hyperframes/assets/source.mp4` es un archivo real dentro del proyecto (no symlink externo). Si HyperFrames lo marca como "outside the project" y da `404/media_load_failed`, el MP4 sale negro y sin audio; solución: copiar el source dentro de `hyperframes/assets/` y volver a renderizar.
