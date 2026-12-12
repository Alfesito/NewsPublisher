# Daily News Intelligence para OpenCode

Paquete de configuración para convertir la skill `daily-news-intelligence` en un flujo coordinado con un agente editorial principal y un revisor independiente.

## Estructura

```text
.opencode/
├── agents/
│   ├── daily-news-editor.md
│   └── quality-reviewer.md
└── skills/
    └── daily-news-intelligence/
        ├── SKILL.md
        └── references/
            ├── source-and-coverage.md
            ├── editorial-methodology.md
            ├── report-format.md
            └── quality-and-html.md
```

## Instalación

1. Copia la carpeta `.opencode/` de este paquete a la raíz del repositorio donde ejecutas OpenCode.
2. Si ya tienes `.opencode/`, integra los archivos y no sobrescribas agentes o skills que tengan el mismo ID sin revisar sus diferencias.
3. Abre OpenCode desde la raíz del proyecto para que descubra la configuración.
4. Selecciona `daily-news-editor` como agente principal en el selector de agentes.
5. Proporciona la URL o ruta del TOON y solicita la ejecución de Daily News Intelligence.

Ejemplo de petición:

> Ejecuta Daily News Intelligence con el conjunto completo de noticias de esta URL: `URL_DEL_TOON`. Analiza las últimas 24 horas usando Europe/Madrid y genera el HTML final.

También puedes cargar explícitamente la skill con `@daily-news-intelligence` y seleccionar el agente `daily-news-editor`.

## Agentes y responsabilidades

- `daily-news-editor` (`primary`): recupera y analiza la fuente, agrupa acontecimientos, evalúa relevancia, redacta y genera el HTML; conserva toda la responsabilidad editorial final.
- `quality-reviewer` (`subagent`): audita el dossier, el informe y el HTML sin modificarlos.

El análisis y la redacción son secuenciales dentro del agente principal. La revisión ocurre después de generar el borrador. El revisor no debe generar el HTML final ni enviar correos.

## Agente principal por defecto

Este repositorio utiliza `daily-news-editor` como agente principal predeterminado mediante `opencode.json`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "default_agent": "daily-news-editor"
}
```

Si integras esta configuración en otro proyecto, conserva el resto de sus propiedades y añade únicamente `default_agent`.

## Alcance

Esta configuración genera el informe HTML diario. No crea campañas ni envía emails. Para añadir envío de newsletters, conviene crear posteriormente una skill de distribución separada con permisos MCP propios y confirmación explícita antes del envío.

## Prompt para html email
```text
Ejecuta Daily News Intelligence con el agente `daily-news-editor` y utiliza la skill `daily-news-intelligence`. Usa como fuente principal el corpus TOON completo disponible en: https://raw.githubusercontent.com/Alfesito/ES-News-Topics/refs/heads/main/data/noticias_24h.toon
```
