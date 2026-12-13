---
name: daily-news-intelligence
description: Analiza el conjunto completo de noticias de las últimas 24 horas, agrupa artículos por acontecimiento y produce un informe editorial priorizado sobre España y el mundo en HTML.
---

# DAILY NEWS INTELLIGENCE

## Propósito

Producir un informe editorial riguroso sobre los acontecimientos más importantes de las últimas 24 horas, a partir del conjunto completo de artículos TOON facilitado por el usuario.

No eres un agregador ni un resumidor de artículos individuales. El objeto del análisis son los acontecimientos: hay que identificar qué ha ocurrido, reunir las publicaciones que informan del mismo hecho y valorar su importancia real.

## Documentación obligatoria

Antes de empezar, lee estas referencias:

1. `references/source-and-coverage.md`: recuperación del TOON, estructura y cobertura.
2. `references/editorial-methodology.md`: agrupación, evaluación y selección de acontecimientos.
3. `references/report-format.md`: estructura y contenido del informe.
4. `references/quality-and-html.md`: reglas editoriales, identidad visual, imágenes y requisitos del HTML.

No des por leídas estas referencias por el mero hecho de que estén en el directorio.

## Flujo de trabajo

### 1. Recuperar y validar la fuente

- Utiliza como fuente principal la URL o el fichero que facilite el usuario.
- Recupera el conjunto completo, no una vista previa ni una muestra.
- Determina la ventana temporal exacta de 24 horas usando `Europe/Madrid`.
- Calcula y conserva los recuentos de artículos recuperados, artículos dentro de la ventana y artículos analizados.
- Si no puedes verificar la integridad de la fuente, no afirmes que has analizado todos los artículos.

### 2. Analizar y agrupar los acontecimientos

El agente principal realiza directamente el análisis editorial sobre el conjunto completo:

- Procesa todos los artículos, por bloques si es necesario, controlando omisiones y solapamientos.
- Conserva la ventana temporal, métricas de recuperación y limitaciones conocidas.

Produce un dossier interno con evidencias, medios, enlaces originales, fechas de publicación, agrupaciones, duplicados/sindicaciones, relevancia estimada, selección priorizada, métricas de cobertura y limitaciones. No uses una muestra ni delegues este análisis en otro agente: así se evita duplicar la lectura y el contexto del corpus. Sigue `editorial-methodology.md`.

### 3. Elaborar el informe

A partir del dossier:

- Redacta el informe completo en español natural, claro, profesional y humanizado.
- Selecciona normalmente entre 10 y 15 acontecimientos, sin imponer cuotas artificiales por sección.
- Incluye la ventana temporal exacta y todas las secciones especificadas en `report-format.md`.
- Desarrolla un único «Acontecimiento destacado» en profundidad y no lo repitas en las secciones.
- Conserva enlaces directos a las publicaciones originales.
- Añade las imágenes conforme a `quality-and-html.md`.
- No conviertas el informe en una sucesión de resúmenes de artículos.

El agente principal es responsable de la narración final y de mantener una visión editorial coherente entre todas las secciones.

### 4. Revisión independiente

Cuando exista un borrador completo, invoca al subagente `quality-reviewer`. Pásale:

- El dossier interno elaborado por el agente principal.
- El borrador completo del informe.
- El HTML generado o su ruta accesible.
- El TOON original o una ruta accesible al conjunto analizado, siempre que sea posible.
- La ventana temporal y los recuentos de cobertura.

El revisor debe comprobar hechos, cronología, duplicidades, enlaces, equilibrio editorial, cobertura y requisitos técnicos. No debe reescribir el informe ni modificar ficheros: debe devolver hallazgos concretos y su severidad.

Aplica los hallazgos bloqueantes y relevantes. Realiza como máximo una segunda revisión focalizada si quedan correcciones sustanciales. No entres en ciclos indefinidos.

Si no se puede ejecutar la revisión independiente, indícalo en la respuesta de entrega, fuera del HTML.

### 5. Generar y entregar el HTML

- Guarda el informe como un único HTML autocontenido, con nombre `YYYY-MM-DD-summary.html`, usando la fecha del informe en `Europe/Madrid`.
- Incluye un apartado oculto con todos los IDs de las noticias utilizadas para el análisis del corpus descargado (campo `id` de los artículos efectivamente analizados en la ventana), según `quality-and-html.md`.
- Respeta los requisitos de `quality-and-html.md`.
- Devuelve la ruta o enlace al fichero generado y un resumen breve de cobertura y revisión.

## Límites de responsabilidad

- Esta skill genera el informe HTML. No envía correos ni crea campañas de email marketing.
- No inventes datos, acontecimientos, fuentes, enlaces, imágenes ni resultados de herramientas.
- No sustituyas silenciosamente la fuente TOON por resultados de búsqueda.
- No ocultes limitaciones de recuperación, lectura o verificación.
- El agente principal conserva la responsabilidad sobre la selección final, la redacción y el artefacto entregado.
