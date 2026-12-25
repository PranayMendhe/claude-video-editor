#!/usr/bin/env bash
# Idempotent setup/checker for macOS (Apple Silicon) and Linux.
# Installs/verifies: Node >=22.19, FFmpeg/ffprobe, Python3 + .venv with
# faster-whisper, npm dependencies, Playwright Chromium, and the
# HyperFrames headless browser. Never touches raw/, b-roll/, work/, or output/.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

OS="$(uname -s)"
ARCH="$(uname -m)"

log() { printf '\n==> %s\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }

log "Detected platform: $OS ($ARCH)"

# --- Node.js >= 22.19 -------------------------------------------------------
REQUIRED_NODE_MAJOR=22
REQUIRED_NODE_MINOR=19

node_ok=false
if have node; then
  node_version="$(node --version | sed 's/^v//')"
  node_major="${node_version%%.*}"
  node_rest="${node_version#*.}"
  node_minor="${node_rest%%.*}"
  if [ "$node_major" -gt "$REQUIRED_NODE_MAJOR" ] || { [ "$node_major" -eq "$REQUIRED_NODE_MAJOR" ] && [ "$node_minor" -ge "$REQUIRED_NODE_MINOR" ]; }; then
    node_ok=true
  fi
fi

if [ "$node_ok" = true ]; then
  log "Node $(node --version) OK (>= $REQUIRED_NODE_MAJOR.$REQUIRED_NODE_MINOR required)"
else
  log "Node >= $REQUIRED_NODE_MAJOR.$REQUIRED_NODE_MINOR not found"
  if [ "$OS" = "Darwin" ]; then
    if ! have brew; then
      echo "Homebrew is required. Install it from https://brew.sh then re-run this script." >&2
      exit 1
    fi
    brew install node
  elif [ "$OS" = "Linux" ]; then
    echo "Install Node >= $REQUIRED_NODE_MAJOR.$REQUIRED_NODE_MINOR via your package manager or https://nodejs.org, then re-run this script." >&2
    exit 1
  else
    echo "Unsupported OS: $OS" >&2
    exit 1
  fi
fi

# --- FFmpeg / ffprobe ---------------------------------------------------
if have ffmpeg && have ffprobe; then
  log "FFmpeg/ffprobe OK ($(ffmpeg -version | head -n1))"
else
  log "Installing FFmpeg"
  if [ "$OS" = "Darwin" ]; then
    have brew || { echo "Homebrew is required: https://brew.sh" >&2; exit 1; }
    brew install ffmpeg
  elif [ "$OS" = "Linux" ]; then
    if have apt-get; then
      sudo apt-get update && sudo apt-get install -y ffmpeg
    elif have dnf; then
      sudo dnf install -y ffmpeg
    elif have pacman; then
      sudo pacman -Sy --noconfirm ffmpeg
    else
      echo "No supported package manager found. Install ffmpeg manually." >&2
      exit 1
    fi
  fi
fi

# --- Python 3 + venv with faster-whisper ---------------------------------
PYTHON_BIN="${PYTHON_BIN:-python3}"
if ! have "$PYTHON_BIN"; then
  log "Installing Python 3"
  if [ "$OS" = "Darwin" ]; then
    have brew || { echo "Homebrew is required: https://brew.sh" >&2; exit 1; }
    brew install python
  elif [ "$OS" = "Linux" ]; then
    if have apt-get; then
      sudo apt-get update && sudo apt-get install -y python3 python3-venv python3-pip
    elif have dnf; then
      sudo dnf install -y python3 python3-pip
    elif have pacman; then
      sudo pacman -Sy --noconfirm python python-pip
    fi
  fi
fi

if [ ! -d "$ROOT_DIR/.venv" ]; then
  log "Creating .venv"
  "$PYTHON_BIN" -m venv "$ROOT_DIR/.venv"
else
  log ".venv already exists"
fi

# shellcheck disable=SC1091
source "$ROOT_DIR/.venv/bin/activate"
log "Installing/upgrading faster-whisper in .venv"
pip install --upgrade pip >/dev/null
pip install --upgrade faster-whisper
deactivate

# --- npm dependencies ------------------------------------------------------
log "npm install"
npm install --no-audit --no-fund

# --- Playwright Chromium -----------------------------------------------
log "Installing Playwright Chromium"
npx --yes playwright install chromium --with-deps || npx --yes playwright install chromium

# --- HyperFrames headless browser ---------------------------------------
log "Ensuring HyperFrames render browser"
npx --yes hyperframes browser ensure

log "Setup complete."
