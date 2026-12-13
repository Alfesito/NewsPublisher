# Calidad editorial, identidad visual, imágenes y HTML

## Calidad editorial

- No inventes acontecimientos, cifras, fechas, declaraciones, citas ni enlaces.
- No confundas opiniones con hechos ni presentes escenarios como hechos confirmados.
- No presentes varios artículos sobre el mismo suceso como noticias distintas.
- Identifica agencias, sindicaciones y reproducciones del mismo despacho.
- Mantén un enfoque plural y no partidista, sin sensacionalismo ni conclusiones no respaldadas.
- Incluye enlaces a las publicaciones originales y comprueba que corresponden al artículo citado.
- No confundas popularidad mediática con importancia objetiva.
- Señala las limitaciones de cobertura y no infieras que la ausencia de cobertura equivale a ausencia de acontecimientos.
- Explica siglas y conceptos especializados cuando sea necesario.
- Si las fuentes discrepan, explica la discrepancia y no la resuelvas sin evidencia.
- No afirmes haber consultado el texto completo si solo dispones de titular o extracto.

## Identidad visual y composición

El HTML debe adoptar una presentación editorial sobria, cálida y contemporánea, inspirada en la identidad visual de El Panorama. La prioridad es la legibilidad; no reproduzcas navegación, buscadores, botones de suscripción ni filtros de una web.

### Paleta

| Uso | Color |
|---|---|
| Fondo exterior | `#2D2827` |
| Superficie principal | `#F4F0EA` |
| Superficie secundaria | `#EAE6DF` |
| Tarjeta destacada oscura | `#1A1919` |
| Texto principal | `#262321` |
| Texto secundario | `#706A63` |
| Bordes y separadores | `#D8D1C8` |
| Acento verde azulado | `#167D68` |
| Texto sobre tarjeta oscura | `#F4F0EA` |

Mantén contraste suficiente. Reserva el verde azulado para enlaces, indicadores, etiquetas o acciones; no lo uses como color de párrafo.

### Tipografía

- Titulares: `Georgia, 'Times New Roman', serif`.
- Texto, navegación, etiquetas y metadatos: `Arial, Helvetica, sans-serif`.
- Marca «El Panorama»: sans serif en negrita, aproximadamente 21–23 px.
- Titular principal: Georgia, 28–32 px en escritorio y 25–28 px en móvil, con interlineado 1.12–1.2.
- Titulares de acontecimientos: Georgia, 21–24 px en escritorio y 20–22 px en móvil, con interlineado 1.2.
- Cuerpo: Arial, 16 px e interlineado 1.5–1.65; nunca menos de 15 px para lectura continua.
- Metadatos: Arial, 11–12 px.
- Pies de foto y fuentes: Arial, 12–13 px.

No uses fuentes externas, decorativas o distintas por sección.

### Estructura editorial

- Usa un fondo exterior antracita y un contenedor central marfil de aproximadamente 700–740 px.
- Mantén una columna principal. Dentro de las tarjetas puede haber una composición horizontal imagen/texto en proporción aproximada 32/68.
- La cabecera debe incluir marca, nombre del informe, fecha y ventana temporal.
- Presenta **solo** un «Acontecimiento destacado» como tarjeta oscura principal, con desarrollo completo (qué ha ocurrido, contexto, por qué importa, consecuencias/escenarios y fuentes). No lo repitas como tarjeta en las secciones.
- Las demás noticias van en tarjetas claras dentro de sus secciones.
- Separa las secciones con título serif, etiqueta pequeña y divisor fino.
- Usa tarjetas para acontecimientos completos, no para cada párrafo.
- Integra cada acontecimiento en dos a cuatro párrafos naturales; no repitas mecánicamente las etiquetas «Qué ha ocurrido», «Contexto», «Por qué importa» y «Posibles consecuencias».
- Coloca las fuentes al final de cada tarjeta, en una línea diferenciada.
- No incluyas un pie visible con metadatos de cobertura, proceso o criterio editorial. El documento termina con el contenido editorial y, justo antes de `</body>`, solo el bloque oculto `analysis-news-ids`.

### Clases CSS (convención fija)

Usa siempre el mismo conjunto de clases en todos los HTML generados (puedes omitir las que no apliquen en un informe concreto, pero no inventes nombres alternativos para los mismos roles):

- Layout: `wrap` (fondo exterior), `container` (contenedor central), `pad` (padding lateral responsive), `stack` (columna que se apila en móvil), `divider` (separador fino).
- Texto/metadatos: `meta` (metadatos/pie), `kicker` (etiqueta pequeña de sección/bloque), `section-title` (título de sección), `headline` (titular de acontecimiento), `body-text` (párrafo de cuerpo), `sources` (línea de fuentes), `caption` (pie de foto).
- Tarjetas: `card` (tarjeta de acontecimiento).

Mantén los estilos en línea como fuente principal; las clases se usan para coherencia y para la media query móvil.

## Imágenes

- Prioriza imágenes originales asociadas a los artículos.
- Intenta incluir una imagen relevante por sección cuando exista una opción adecuada y verificable; no añadas imágenes para completar una cuota.
- No presentes una imagen ilustrativa como si documentara el acontecimiento real.
- Añade un pie de imagen breve y enlace a la fuente.
- Si no puedes obtener una imagen adecuada, omítela.
- No generes imágenes ficticias de personas, lugares o sucesos reales.

## Requisitos del HTML

- Guarda un único archivo `.html` con nombre `YYYY-MM-DD-summary.html`, usando la fecha del informe en `Europe/Madrid`.
- El texto debe estar justificado y ajustando el texto alrededor de la imagen.
- Incluye `<!doctype html>`, `<html lang="es">`, UTF-8 y diseño adaptable a móvil.
- Usa `<header>`, `<main>`, `<section>` y `<footer>`, con títulos navegables.
- Utiliza CSS sencillo y autocontenido, compatible con clientes de correo.
- Mantén una maquetación de una sola columna, legible en Gmail, Outlook y navegadores.
- Usa tablas HTML de presentación (`role="presentation"`), estilos en línea y, como máximo, un bloque `<style>` con una media query móvil.
- En móvil, las columnas de imagen y texto deben apilarse cuando el cliente admita media queries.
- No uses JavaScript, formularios, iframes, SVG complejo, fuentes web, hojas de estilo externas, `display:grid`, `flexbox`, `position:absolute` ni fondos con imágenes.
- Conserva enlaces directos `https://` a las publicaciones originales.
- Usa imágenes con URL absoluta `https://`.
- Escapa caracteres especiales y no insertes código ni etiquetas procedentes del contenido sin tratarlo.
- Las imágenes pueden conservar sus URL HTTPS originales; no las sustituyas silenciosamente descargándolas.
- No incluyas avisos técnicos o mensajes de proceso visibles dentro del HTML. La única excepción permitida es un metadato oculto de trazabilidad (ver abajo), que no debe mostrarse al lector.
- Incluye, justo antes de `</body>`, un apartado oculto con todos los IDs de las noticias utilizadas para el análisis del corpus descargado (artículos efectivamente analizados dentro de la ventana). Usa este formato:

```html
<div id="analysis-news-ids" hidden aria-hidden="true" style="display:none!important;mso-hide:all;visibility:hidden;max-height:0;max-width:0;overflow:hidden;font-size:0;line-height:0;">id1,id2,id3</div>
```

  - Los IDs deben ser los valores reales del campo `id` del corpus, separados por comas, sin inventar ni modificar.
  - No incluyas un recuento visible ni texto adicional dentro del bloque.

## Revisión

Comprueba como mínimo:

- HTML válido con estructura mínima, idioma español y codificación UTF-8.
- Ausencia de enlaces vacíos, incorrectos o asociados a otro artículo.
- Ausencia de scripts, iframes, recursos prohibidos y marcado sin escapar.
- Imágenes con URL absoluta, `alt` y atribución cuando corresponda.
- Diseño de una columna, legible en móvil y coherente con la identidad visual.
- Uso consistente de la convención fija de clases CSS (sin nombres alternativos para los mismos roles).
- Un único «Acontecimiento destacado» desarrollado en profundidad, sin repetición en secciones.
- Ausencia de pie visible con metadatos de cobertura/proceso/criterio editorial.
- Presencia del bloque oculto `analysis-news-ids` con todos los IDs reales de las noticias analizadas (campo `id` del corpus), sin recuento ni texto adicional.
- Nombre del archivo con la fecha correcta de `Europe/Madrid`.
