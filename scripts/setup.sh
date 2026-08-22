#!/usr/bin/env bash
# Bootstrap a local Paisa Trader development environment.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "==> Creating virtualenv at .venv"
python3 -m venv .venv
# shellcheck disable=SC1091
source .venv/bin/activate

echo "==> Installing paisa-trader with dev and dashboard extras"
pip install --upgrade pip
pip install -e ".[dev,dashboard]"

if [[ ! -f .env ]]; then
  echo "==> Copying .env.example to .env (add UPSTOX_ANALYTICS_TOKEN)"
  cp .env.example .env
else
  echo "==> .env already exists — skipping copy"
fi

echo "==> Running smoke tests"
pytest -q

echo ""
echo "Setup complete. Next steps:"
echo "  source .venv/bin/activate"
echo "  export UPSTOX_ANALYTICS_TOKEN=\"your-token\""
echo "  paisa symbols"
echo "  paisa download --symbols RELIANCE TCS INFY --period 5d --interval 5minute"
