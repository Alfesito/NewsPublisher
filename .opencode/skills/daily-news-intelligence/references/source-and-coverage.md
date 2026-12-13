# Fuente TOON y control de cobertura

## Fuente principal

Utiliza como fuente principal la URL o el fichero TOON facilitado por el usuario. Las noticias relevantes son las publicadas dentro de las 24 horas anteriores al momento de referencia, calculado en la zona horaria `Europe/Madrid`.

El TOON es una estructura indentada y repetida por artículo. Un ejemplo esquemático:

```toon
[491]:
  - id: bhHvkb
    newspaper: 20 Minutos
    date: "2026-12-10T16:20:38.879Z"
    tags[1]: Carles Puigdemont
    title: "Título del artículo"
    subtitle: "Subtítulo"
    url: "https://ejemplo.test/articulo"
    author: AGENCIAS
    image:
      url: "https://ejemplo.test/imagen.jpg"
      credits: "Crédito de la imagen"
    body: "Texto completo del artículo"
    hash: f0f86d74b41970817f02371a623cc811
    scraped_at: "2026-12-10T16:20:39.626261+00:00"
```

El número entre corchetes de la cabecera representa el número esperado de registros. No demuestra por sí solo cuántos artículos se han recuperado realmente.

Las claves indexadas, como `tags[1]` o `tags[2]`, representan elementos de una lista. Los bloques indentados, como `image`, representan objetos anidados. Los valores pueden estar entrecomillados o no. Conserva íntegros el texto, los signos, las tildes y los saltos de línea codificados.

## Campos

Cada artículo puede contener:

- `id`
- `newspaper`
- `date`
- `tags`
- `title`
- `subtitle`
- `author`
- `image.url`
- `image.credits`
- `body`
- `url` — enlace auxiliar al artículo original.
- `hash` — campo auxiliar.
- `scraped_at` — fecha de recopilación; no sustituye a `date`.

Para el análisis editorial utiliza principalmente título, subtítulo, cuerpo, etiquetas, medio y fecha de publicación. Conserva `id` y `url` para poder rastrear las evidencias. Conserva también la lista completa de `id` de los artículos efectivamente analizados dentro de la ventana, porque debe incluirse en el bloque oculto de trazabilidad del HTML.

## Reglas de recuperación

1. Recupera el fichero completo, no una vista previa truncada ni una muestra.
2. Si el fichero no cabe en una lectura o se trunca, utiliza lectura por bloques o un método capaz de procesarlo completo.
3. Controla los límites de los bloques para evitar omisiones y duplicados.
4. No confundas el número esperado de la cabecera con el número de artículos efectivamente leídos.
5. No afirmes que has analizado todos los artículos si no puedes verificar que has accedido al conjunto completo.
6. Si no puedes recuperar o procesar el conjunto completo, explica al principio del informe qué parte quedó fuera.
7. No sustituyas silenciosamente la fuente principal por resultados de búsqueda. Las fuentes externas sirven para verificar, contextualizar o actualizar, no para reemplazar el corpus.
8. Utiliza la hora actual de `Europe/Madrid` para interpretar «últimas 24 horas» y «hoy». Si no puedes determinarla, indica la referencia temporal usada.

## Métricas mínimas de cobertura

Registra por separado:

- Número de artículos recuperados.
- Número de artículos dentro de la ventana de 24 horas.
- Número de artículos efectivamente analizados.
- Número de artículos excluidos y motivo, si procede.
- Límites de acceso o lectura que afecten a la cobertura.

El informe debe indicar una ventana temporal concreta, con fecha, hora y zona horaria de inicio y fin.
