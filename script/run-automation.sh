#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

# launchd/cron/entornos no interactivos usan un PATH mínimo; añadimos rutas habituales.
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"

resolve_node_bin() {
  if [[ -n "${NODE_BIN:-}" ]]; then
    if [[ -x "${NODE_BIN}" ]]; then
      echo "${NODE_BIN}"
      return 0
    fi
    echo "[automation] Error: NODE_BIN no es ejecutable: ${NODE_BIN}" >&2
    return 1
  fi

  if command -v node >/dev/null 2>&1; then
    command -v node
    return 0
  fi

  local candidates=(
    "/opt/homebrew/bin/node"
    "/usr/local/bin/node"
    "$HOME/.volta/bin/node"
    "$HOME/.asdf/shims/node"
  )
  local c
  for c in "${candidates[@]}"; do
    if [[ -x "$c" ]]; then
      echo "$c"
      return 0
    fi
  done

  # nvm (sin cargar shell interactiva)
  local nvm_dir="${NVM_DIR:-$HOME/.nvm}"
  if [[ -d "$nvm_dir/versions/node" ]]; then
    local latest
    latest="$(ls -1 "$nvm_dir/versions/node" 2>/dev/null | sort -V | tail -n 1 || true)"
    if [[ -n "$latest" && -x "$nvm_dir/versions/node/$latest/bin/node" ]]; then
      echo "$nvm_dir/versions/node/$latest/bin/node"
      return 0
    fi
  fi

  # fnm
  local fnm_dir="${FNM_DIR:-$HOME/.local/share/fnm}"
  if [[ -d "$fnm_dir/node-versions" ]]; then
    local fnm_latest
    fnm_latest="$(ls -1 "$fnm_dir/node-versions" 2>/dev/null | sort -V | tail -n 1 || true)"
    if [[ -n "$fnm_latest" && -x "$fnm_dir/node-versions/$fnm_latest/installation/bin/node" ]]; then
      echo "$fnm_dir/node-versions/$fnm_latest/installation/bin/node"
      return 0
    fi
  fi

  return 1
}

CONFIG_PATH="${CONFIG_PATH:-$ROOT_DIR/config/youtube-channels.json}"
LOG_DIR="$ROOT_DIR/reels/automation/logs"
mkdir -p "$LOG_DIR"

# Cookies de YouTube para yt-dlp. Por defecto usa secrets/youtube/cookies.txt si existe.
YTDLP_COOKIES="${YTDLP_COOKIES:-}"
YTDLP_COOKIES_EXPLICIT=false

INTERVAL_SECONDS=3600
WATCH=false
PASS_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --watch|--loop)
      WATCH=true
      shift
      ;;
    --once)
      WATCH=false
      shift
      ;;
    --interval)
      INTERVAL_SECONDS="${2:-}"
      if [[ -z "$INTERVAL_SECONDS" ]]; then
        echo "[automation] Error: --interval requiere segundos." >&2
        exit 1
      fi
      shift 2
      ;;
    --config)
      CONFIG_PATH="${2:-$CONFIG_PATH}"
      PASS_ARGS+=("$1" "${2:-}")
      shift 2
      ;;
    --cookies)
      YTDLP_COOKIES="${2:-}"
      YTDLP_COOKIES_EXPLICIT=true
      if [[ -z "$YTDLP_COOKIES" ]]; then
        echo "[automation] Error: --cookies requiere una ruta." >&2
        exit 1
      fi
      shift 2
      ;;
    *)
      PASS_ARGS+=("$1")
      shift
      ;;
  esac
done

if ! [[ "$INTERVAL_SECONDS" =~ ^[0-9]+$ ]] || [[ "$INTERVAL_SECONDS" -lt 1 ]]; then
  echo "[automation] Error: --interval debe ser un entero >= 1 (segundos)." >&2
  exit 1
fi

NODE_BIN_RESOLVED="$(resolve_node_bin || true)"
if [[ -z "$NODE_BIN_RESOLVED" ]]; then
  echo "[automation] Error: no se encontró Node.js. Instala Node 22+ o define NODE_BIN=/ruta/a/node" >&2
  exit 1
fi
echo "[automation] Node: $NODE_BIN_RESOLVED ($("$NODE_BIN_RESOLVED" -v 2>/dev/null || echo desconocido))"

COOKIES_SOURCE="--cookies"
if [[ -z "$YTDLP_COOKIES" ]]; then
  DEFAULT_YTDLP_COOKIES="$ROOT_DIR/secrets/youtube/cookies.txt"
  if [[ -f "$DEFAULT_YTDLP_COOKIES" ]]; then
    YTDLP_COOKIES="$DEFAULT_YTDLP_COOKIES"
    COOKIES_SOURCE="default"
  fi
fi

if [[ -n "$YTDLP_COOKIES" ]]; then
  if [[ -f "$YTDLP_COOKIES" ]]; then
    YTDLP_COOKIES="$(cd "$(dirname "$YTDLP_COOKIES")" && pwd)/$(basename "$YTDLP_COOKIES")"
    export YTDLP_COOKIES
    if [[ "$COOKIES_SOURCE" == "default" ]]; then
      echo "[automation] Cookies YouTube: $YTDLP_COOKIES (default; usa --cookies para override)"
    else
      echo "[automation] Cookies YouTube: $YTDLP_COOKIES"
    fi
  else
    echo "[automation] Error: no existe el archivo de cookies: $YTDLP_COOKIES" >&2
    exit 1
  fi
else
  unset YTDLP_COOKIES || true
  echo "[automation] Cookies YouTube: no (no se encontró $ROOT_DIR/secrets/youtube/cookies.txt; pasa --cookies <ruta>)"
fi

if ! command -v yt-dlp >/dev/null 2>&1; then
  echo "[automation] Aviso: yt-dlp no está en PATH. La detección de canales fallará." >&2
fi

# Por defecto procesa 1 vídeo por ejecución (FIFO). Se puede sobreescribir con --limit N.
HAS_LIMIT=false
HAS_EXPORT=false
HAS_PUBLISH=false
if [[ ${#PASS_ARGS[@]} -gt 0 ]]; then
  for arg in "${PASS_ARGS[@]}"; do
    if [[ "$arg" == "--limit" ]]; then HAS_LIMIT=true; break; fi
    if [[ "$arg" == "--export" ]]; then HAS_EXPORT=true; fi
    if [[ "$arg" == "--publish" ]]; then HAS_PUBLISH=true; fi
  done
fi
RUN_ARGS=()
if [[ ${#PASS_ARGS[@]} -gt 0 ]]; then
  RUN_ARGS=("${PASS_ARGS[@]}")
fi
if [[ "$HAS_LIMIT" == false ]]; then
  RUN_ARGS=("--limit" "1" ${RUN_ARGS[@]+"${RUN_ARGS[@]}"})
fi
# Por defecto exporta y publica (destinos según config: YouTube/Facebook/TikTok/Instagram) con aprobaciones explícitas.
# Nota: Instagram no soporta borrador por API; se publica manteniendo título/descripción/tags (caption compuesta).
if [[ "$HAS_EXPORT" == false ]]; then
  RUN_ARGS+=("--export" "--approve-video" "APROBAR VIDEO")
fi
if [[ "$HAS_PUBLISH" == false ]]; then
  RUN_ARGS+=("--publish" "--approve-upload" "APROBAR UPLOAD")
fi

run_once() {
  local LOCK_DIR="$ROOT_DIR/reels/automation/.run.lockdir"
  if ! mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "[automation] Ya hay una ejecución en curso ($LOCK_DIR). Se omite esta ejecución."
    return 0
  fi
  cleanup() {
    rmdir "$LOCK_DIR" 2>/dev/null || true
  }
  trap cleanup EXIT INT TERM

  echo "[automation] Inicio $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  echo "[automation] Config: $CONFIG_PATH"
  echo "[automation] Modo: foreground (sin background)"

  "$NODE_BIN_RESOLVED" "$ROOT_DIR/src/automation/run.mjs" --config "$CONFIG_PATH" ${RUN_ARGS[@]+"${RUN_ARGS[@]}"}
  local status=$?

  cleanup
  trap - EXIT INT TERM
  echo "[automation] Fin $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  return $status
}

if [[ "$WATCH" == true ]]; then
  echo "[automation] Modo watch activo (cada ${INTERVAL_SECONDS}s). Ctrl+C para detener."
  while true; do
    run_once || echo "[automation] Ejecución fallida (se reintentará en el siguiente ciclo)." >&2
    sleep "$INTERVAL_SECONDS"
  done
else
  run_once
fi
