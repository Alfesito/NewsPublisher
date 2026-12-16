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

## Procedimiento

1. Obtener metadatos técnicos con FFprobe.
2. Detectar cambios de escena y extraer fotogramas con FFmpeg.
3. Transcribir con `npx hyperframes transcribe <video> --model small --language es --out reels/work/<slug>/transcript.json`.
4. Leer la transcripción completa antes de proponer cortes.
5. Proponer fragmentos con: inicio, fin, duración, interlocutor, ubicación (si es posible), cita literal, motivo, titular/resumen (`headline`), confianza, contexto y advertencias.

## Criterios de texto

- Usar `source-metadata.json`, `input.json` y `brief.md` como contexto (título de YouTube, descripción, canal, fecha). Son pistas, no prueba automática.
- `speaker`: quién habla; si no es identificable con certeza, `desconocido`. Puede sugerirse desde metadatos, pero solo confirmarlo si hay evidencia.
- `location`: dónde habla o contexto de lugar; solo si es verificable, si no vacío.
- `headline`: frase corta que resuma el tramo seleccionado (qué ha pasado o qué piensa/defiende); fiel a la cita. No usar solo las primeras palabras salvo que sean la mejor síntesis.

## Criterios

- Priorizar relevancia informativa, interés público y claridad.
- No priorizar polémica por defecto.
- No unir frases separadas si cambia el sentido.
- Conservar contexto suficiente.
- Si el interlocutor no es identificable con certeza, marcarlo como `desconocido` y añadir advertencia.
