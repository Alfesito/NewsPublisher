# Selección automática de vídeos y noticias

Este documento explica cómo decide el sistema qué vídeos de YouTube entran al flujo y con qué noticia de `analisis_noticias.json` se relacionan.

El objetivo es **reducir falsos positivos**: es preferible dejar un caso dudoso en revisión que encolar un vídeo que no corresponde a la noticia.

## Fuentes

- **Canales**: `config/youtube-channels.json` (`channels`).
- **Noticias**: `newsSourceUrl` en config (por defecto `analisis_noticias.json` de ObjectiveView). Campos usados: `tema`, `tags_noticias`, `secciones.contexto`, `secciones.desarrollo`.
- **Tags de gate (top30)**: `titleTagsSourceUrl` en config (por defecto `tags_top30.json` de News_Intelligence). Se usan solo como filtro previo por título/descripción.

Código principal:
- `src/automation/pipeline.mjs`: orquesta descubrimiento, cola y procesamiento.
- `src/automation/news-tags.mjs`: normalización, detección de tags, genericidad/anclas.
- `src/automation/relevance.mjs`: scoring y decisión de matching.

## Flujo de selección

### 1) Filtros previos del vídeo

Antes de evaluar noticias, un vídeo se descarta si:
- ya fue visto/procesado según `reels/automation/state.json`;
- no pasa el gate de tags top30 en título/descripción;
- no tiene fecha publicable verificable dentro de la ventana (`maxAgeHours`, por defecto 24h);
- su duración es desconocida o `>= maxDurationSeconds` (por defecto 300s).

### 2) Gate por título/descripción (top30)

El gate evita gastar scoring/análisis en vídeos claramente fuera de tema.

Un vídeo pasa el gate solo si el título o la descripción coincide de forma **estricta** con al menos un tag del top30 que sea **específico** (no genérico).

Reglas de coincidencia (`matchTagInText`):
- **Frase exacta** por límites de palabra (normalizando mayúsculas/acentos): señal fuerte.
- **Todos los tokens significativos** del tag presentes (orden independiente): señal válida para tags multi-palabra.
- **Tag de un solo token**: solo token exacto; si es genérico o muy corto no pasa como evidencia.
- No se acepta la regla antigua de “basta cualquier palabra del tag”.

Ejemplos:
- Pasa: título contiene `Pedro Sánchez` / `Lotería de Navidad` / `Ucrania` (frase/tokens completos).
- No pasa por sí solo: `España`, `Justicia`, `Seguridad`, `Policía`, `En directo`, `Premios` (genéricos).
- No pasa: un vídeo que solo menciona `congreso` para un tag largo genérico como `Congreso de los Diputados` salvo que el match completo sea válido y no genérico según las reglas.

Si no pasa el gate: `ignored` con motivo `sin-tag-top30-en-titulo-o-descripcion`.

### 3) Matching vídeo ↔ noticia

Para cada vídeo que pasa el gate, se compara contra todas las noticias cargadas (`rankNewsForVideo`).

Se evalúan:
- **Título** del vídeo (peso mayor).
- **Descripción** del vídeo (peso medio).
- **Transcripción** (peso bajo, solo como apoyo). En descubrimiento inicial normalmente no hay transcripción; se reevalúa tras `analyze`.

#### Qué cuenta como evidencia

- **Tag específico**: tag con tokens útiles no genéricos (personas, entidades, lugares, hechos concretos). Ej.: `Álvaro García Ortiz`, `Pedro Sánchez`, `Lotería de Navidad`.
- **Tag genérico**: aporta poco o nada y no puede ser ancla. Ej.: `España`, `Justicia`, `Seguridad`, `Policía`, `En directo`, `Premios`, `Congreso de los Diputados` (tratado como genérico por configuración de normalización).
- **Ancla**: tag específico suficiente para sostener la coincidencia (normalmente nombre/entidad multi-palabra o entidad corta permitida tipo `PSOE`, `VOX`, `ONU`, `PP`).
- **Evidencia fuerte**: match específico en título/descripción (no solo transcripción).

#### Scoring (resumen)

- Match de frase específica en título: alto.
- Match de tokens completos específico en título/descripción: medio/alto.
- Match solo en transcripción: bajo y limitado (no basta como ancla).
- Match genérico: muy bajo (capado).
- Coincidencia con tokens del `tema`: suma solo si hay >=2 tokens específicos en título/descripción (o apoyo menor si ya hay ancla).
- Bonus por evidencia independiente (varias anclas / ancla + otro match fuerte).
- Si no hay matches no genéricos, el score se capa a un valor bajo.

El score no decide solo: también se exige evidencia mínima.

### 4) Regla de decisión

Configuración: `minRelevanceScore` en `config/youtube-channels.json` (por defecto `6`, mínimo `3`).

Una noticia candidata se acepta solo si:
- `score >= minRelevanceScore`, y
- hay **al menos 2 evidencias específicas no genéricas** en título o descripción, y
- al menos una de esas evidencias es una **ancla** en título o descripción.

Esto evita falsos positivos por una sola entidad contextual (por ejemplo, una ciudad o país que aparece en títulos no relacionados).

Resultados:
- **Encola (`queued`)**: hay mejor candidata aceptada y no es ambigua.
- **Revisión (`needs_review`)**:
  - `evidencia-insuficiente`: el score llega al umbral pero no hay ancla/evidencia mínima.
  - `coincidencia-ambigua`: las dos mejores candidatas están demasiado cerca.
- **Ignora (`ignored`)**: no hay coincidencias útiles (`sin-coincidencias-tags`) o falla un filtro previo.

### 5) Reevaluación tras transcripción

Durante el procesamiento (`processQueue`), tras descargar y analizar el vídeo:
1. Se carga la transcripción (`reels/work/<slug>/transcript.json`).
2. Se recalcula el matching con transcripción (`rankNewsForVideo(..., { transcriptText })`).
3. Decisión:
   - si la mejor candidata es **otra noticia** y supera claramente a la esperada: `needs_review` y se limpian carpetas del slug;
   - si la coincidencia queda **ambigua**: `needs_review` y se limpian carpetas;
   - si la noticia esperada **ya no alcanza evidencia mínima**: `needs_review` y se limpian carpetas;
   - si la noticia esperada se confirma: continúa el flujo (`select`, `tighten`, `compose`/`split`).

Esto evita dejar carpetas y trabajo intermedio para vídeos que, al oírse/transcribirse, no corresponden realmente a la noticia.

## Estados y trazas

- Estado persistente: `reels/automation/state.json`.
- Cola FIFO: `reels/automation/queue.json`.
- Logs: `reels/automation/logs/`.

Campos útiles para depurar:
- `titleTagHits` / `titleTagMatchSource`: por qué pasó el gate.
- `score`, `matchedTags`: por qué se asoció a una noticia.
- `reason`: motivo de `ignored`/`needs_review`.
- `candidates`: ranking top de noticias cuando hubo ambigüedad o evidencia insuficiente.

## Ajustes recomendados

- Subir `minRelevanceScore` (ej. 7–8) si siguen entrando falsos positivos.
- Bajar con cuidado (ej. 5–6) solo si se están perdiendo casos claros.
- Añadir/quitar canales en `config/youtube-channels.json`.
- Revisar casos reales con:

```bash
node src/automation/run.mjs --dry-run --limit 10
```

El `--dry-run` detecta y puntúa sin descargar, componer ni guardar cola/estado.
