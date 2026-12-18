---
name: video-analysis
description: Analiza vídeos políticos locales o descargados, genera transcripción con timestamps y propone fragmentos relevantes para Reels.
---

# Video Analysis

Usa esta skill para inspeccionar una fuente, transcribirla y preparar candidatos editoriales.

## Entradas

- `reels/incoming/<slug>/source/source.mp4`
- `reels/incoming/<slug>/brief.md` (opcional)

## Salidas

- `reels/work/<slug>/analysis.json`
- `reels/work/<slug>/transcript.json`
- `reels/work/<slug>/keyframes/`
- `reels/work/<slug>/candidates.json`
- `reels/work/<slug>/silences.json` (si está disponible)

## Procedimiento

1. Obtener metadatos técnicos con FFprobe.
2. Detectar cambios de escena y extraer fotogramas con FFmpeg.
3. Detectar silencios (silencedetect) y guardar sugerencias en `silences.json` cuando sea útil.
4. Transcribir con `npx hyperframes transcribe <video> --model small --language es --out reels/work/<slug>/transcript.json` (o idioma indicado).
5. Leer la transcripción completa antes de proponer cortes.
6. Revisar `silences.json`: proponer micro-cortes (rangos en EDL) para quitar pausas largas de “pensando” que resten ritmo, sin cortar a mitad de frase.
7. Proponer fragmentos con: inicio, fin (o rangos), duración, interlocutor, ubicación (si es posible), cita literal, motivo, titular/resumen (`headline`), confianza, contexto y advertencias.

## Criterios de texto

- Usar `source-metadata.json`, `input.json` y `brief.md` como contexto (título de YouTube, descripción, canal, fecha). Son pistas, no prueba automática.
- `speaker`: quién habla; solo si es identificable con certeza. Si no, dejar vacío (no mostrar rótulo "Interlocutor desconocido").
- `location`: dónde habla o contexto de lugar; solo si es verificable, si no vacío.
- `headline`: frase corta que resuma el tramo seleccionado (qué ha pasado o qué piensa/defiende); fiel a la cita. No usar solo las primeras palabras salvo que sean la mejor síntesis.
- Si la transcripción es incompleta, incoherente o no fiable, **no inventar ni forzar textos**: dejar `headline`/`quote` vacíos o el clip sin textos en pantalla y añadir advertencia para revisión manual.

## Criterios

- Priorizar relevancia informativa, interés público y claridad.
- No priorizar polémica por defecto.
- No unir frases separadas si cambia el sentido.
- Conservar contexto suficiente.
- Evitar pausas largas de silencio que rompan el ritmo; usar micro-cortes (rangos) cuando mejore la fluidez.
- Si el interlocutor no es identificable con certeza, dejar `speaker` vacío y añadir advertencia (no mostrar rótulo superior desconocido).
- Marcar como prescindibles (no seleccionar/no exportar) los segmentos cortos o sin sustancia, especulativos, confusos/garbled, procedimentales/de bajo impacto o redundantes; quedarse solo con los más importantes y conservar la versión más clara cuando haya repetición.
