# Paisa Trader

[![Python CI](https://github.com/kookoocoder/paisa/actions/workflows/python.yml/badge.svg)](https://github.com/kookoocoder/paisa/actions/workflows/python.yml)

No-demat research harness for Indian market experiments.

**Repository:** [github.com/kookoocoder/paisa](https://github.com/kookoocoder/paisa)

## Ideation

Most trading tools assume you already have a demat account, live order APIs, and US-style data feeds. Paisa starts earlier: **prove the idea in paper** before capital, compliance, or broker wiring.

The core question Paisa tries to answer:

> Can a rule-based, ML-assisted, or LLM-gated strategy beat simple baselines **after India-specific costs** on real NSE symbols?

Design principles:

1. **Baselines first** — `buy-hold`, `ma-cross`, and `mean-reversion` must work before trusting ML or AI overlays.
2. **India-first realism** — STT, GST, stamp duty, spread, and slippage on every simulated fill.
3. **Long-only, paper-only** — no demat, no real orders, no shorting; bearish signals exit or block longs.
4. **Layered signals** — indicators → regime-aware intelligence → optional XGB/LGBM + FinBERT → optional LLM harness.
5. **Honest data** — Upstox REST for candles/quotes; depth is synthetic and labeled as such.
6. **Observable decisions** — every signal exposes active regime, factor weights, and gate status.

What success looks like at this stage:

- Out-of-sample paper P&amp;L beats `ma-cross` after costs.
- Calibration and hit-rate metrics are stable across symbols.
- Shadow/cron reports run reliably without manual intervention.

What this is **not** (yet): live broker execution, licensed tick data, SEBI algo compliance, or production kill switches. See [docs/PAISA_MASTER.md](docs/PAISA_MASTER.md) for the full architecture and roadmap.

## What it uses

It uses:

- Upstox read-only tokens for broker-backed historical candles and current market quote snapshots.
- NSE public reports/bhavcopy URLs where available.
- A simulated broker for paper fills with configurable costs, slippage, latency, and spread.
- A StockSharp bridge export plus a StockSharp sample paper harness under `StockSharp/Samples/11_PaisaPaperHarness/`.
- Simple baselines so models must beat something real, not a toy benchmark.

This project does **not** place real orders. It is for research, paper trading, and building the control system before any broker account/API is connected.

## Prerequisites

| Requirement | Version | Purpose |
|-------------|---------|---------|
| Python | 3.11+ | Core runtime |
| pip / venv | latest | Package install |
| Upstox Developer app | — | Read-only market data token |
| .NET SDK | 10+ (optional) | StockSharp paper harness replay |

Optional for extended features:

| Package | Install | Purpose |
|---------|---------|---------|
| Streamlit | `pip install -e ".[dashboard]"` | Research dashboard (`paisa dashboard`) |
| transformers + torch | `pip install transformers torch accelerate` | FinBERT sentiment |
| LM Studio / Ollama | local install | AI harness LLM provider |

## Setup

### 1. Clone and install

Option A — automated script:

```bash
git clone https://github.com/kookoocoder/paisa.git
cd paisa
chmod +x scripts/setup.sh && ./scripts/setup.sh
```

Option B — manual:

```bash
git clone https://github.com/kookoocoder/paisa.git
cd paisa
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -e ".[dev,dashboard]"
```

### 2. Configure secrets

Copy the example env file and add your Upstox token:

```bash
cp .env.example .env
# Edit .env — never commit this file
```

Required variable:

```bash
export UPSTOX_ANALYTICS_TOKEN="your-upstox-analytics-token"
```

Get the token from [Upstox Developer](https://upstox.com/developer/apps) → your app → **Analytics Token** (read-only market data).

Optional for cloud LLM providers:

```bash
export ANTHROPIC_API_KEY="..."   # paisa.toml model_provider = "claude"
export OPENAI_API_KEY="..."      # paisa.toml model_provider = "openai"
```

Runtime defaults live in `paisa.toml` (AI provider, ML gates, sentiment). See [docs/PAISA_MASTER.md](docs/PAISA_MASTER.md) for every config key.

### 3. Verify install

```bash
paisa symbols
pytest -q
```

## Quick Start

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e ".[dev]"

paisa symbols
paisa download --symbols RELIANCE TCS INFY --period 60d --interval 1day
paisa download --symbols RELIANCE TCS INFY --period 5d --interval 5minute
paisa upstox-quote --symbols RELIANCE TCS INFY
paisa train-ml --symbols RELIANCE TCS INFY --period 60d --interval 5minute
paisa backtest --symbols RELIANCE TCS INFY --period 60d --interval 1day --strategy ma-cross
paisa stocksharp-export --symbols RELIANCE TCS INFY --period 60d --interval 1day --strategy ma-cross
paisa dashboard
pytest
```

Launch the paper dashboard:

```bash
pip install -e ".[dashboard]"
paisa dashboard
```

Open `http://localhost:8501`, pick symbols/strategy, and click **Refresh Upstox data** to pull fresh candles and replay the shadow paper strategy.

The dashboard gives your AI model/human operator:

- price and paper-equity charts,
- indicator overlays,
- indicator tables,
- tradability filters,
- estimated depth tables,
- next-move score/action/reasons,
- per-symbol AI snapshot JSON,
- combined AI snapshot JSON for all selected symbols,
- paper fills and current target exposure.

Depth is synthetic because there is no broker/exchange feed in the no-demat setup. It is estimated from range, volume, and spread assumptions and is clearly labeled in the UI.

Run a one-shot shadow session from the terminal (useful for cron / end-of-day reports):

```bash
paisa shadow --symbols RELIANCE TCS INFY --period 3mo --interval 1day --strategy ma-cross --export-bridge
```

### Autonomous Intraday Web Dashboard

The custom web dashboard replays historical intraday candles as a live paper environment. The algo runs continuously with no manual refresh — open the page and watch it trade.

```bash
paisa web
```

Open `http://localhost:8080`. The engine:

- downloads Upstox intraday candles on startup,
- streams bars in real time (1 bar/second by default),
- runs the selected strategy with an intelligence filter on entries,
- loops the session automatically when the window ends,
- pushes live updates over WebSocket (equity, fills, signals, activity log).

Useful flags:

```bash
paisa web --symbols RELIANCE TCS INFY --interval 5minute --period 5d --strategy ma-cross --tick-seconds 0.5
```

Generated data and reports are written under:

- `data/processed/`
- `reports/`

These paths are ignored by git because they are regenerated by download, backtest, shadow, and bridge-export commands.

## CLI

Show default symbols:

```bash
paisa symbols
```

Download candles:

```bash
paisa download --symbols RELIANCE TCS INFY --period 6mo --interval 1day
```

Run a backtest:

```bash
paisa backtest --symbols RELIANCE TCS INFY --period 6mo --interval 1day --strategy ma-cross
```

Export a StockSharp bridge package:

```bash
paisa stocksharp-export --symbols RELIANCE TCS INFY --period 6mo --interval 1day --strategy ma-cross
```

That writes:

```text
reports/stocksharp_bridge/<strategy>_<timestamp>/
  manifest.json
  *_candles.csv
  *_signals.csv
  *_fills.csv
  *_equity.csv
  summary.csv
```

Fetch an NSE equity bhavcopy for a date:

```bash
paisa nse-bhavcopy --date 2024-06-03
```

NSE changes public-report paths over time, so bhavcopy fetch has a fallback URL strategy and will fail loudly with the attempted URLs if the exchange changes its layout.
The current implementation supports both the old `cm03JUN2024bhav.csv.zip` style archive and the newer UDiFF `BhavCopy_NSE_CM_0_0_0_YYYYMMDD_F_0000.csv.zip` style archive.

## Upstox Data

Create an Upstox Developer app, then generate an Analytics Token from the app dashboard for read-only market data. Keep the API key, API secret, and token out of git.

```bash
export UPSTOX_ANALYTICS_TOKEN="your-upstox-analytics-token"

paisa download --symbols RELIANCE TCS INFY --period 5d --interval 5minute --force
paisa upstox-quote --symbols RELIANCE TCS INFY
paisa upstox-quote --ltp --symbols RELIANCE
```

The Upstox source accepts plain NSE symbols such as `RELIANCE`, `TCS`, and `INFY`, then resolves them through a common mapping or the Upstox BOD instrument master. Raw Upstox instrument keys like `NSE_EQ|INE002A01018` are also accepted.

## Strategies

Included baselines:

- `buy-hold`: one buy at first bar, hold to the end.
- `ma-cross`: moving-average crossover with no shorting by default.
- `mean-reversion`: z-score reversion around a rolling mean.

These are intentionally simple. The point is to verify data, costs, fills, and reporting before adding ML.

## Simulated Broker

The broker models:

- cash balance,
- long-only positions,
- market order fills at next bar open,
- configurable spread/slippage basis points,
- Indian-style cost stack approximation,
- order and fill logs,
- mark-to-market equity curve.

It is not a substitute for live broker behavior. It is a controlled paper environment for development.

## StockSharp Paper Harness

The StockSharp-facing sample lives at:

```text
StockSharp/Samples/11_PaisaPaperHarness/
```

It consumes a `manifest.json` generated by `paisa stocksharp-export`, then replays the candle/signal files as a deterministic paper-trading run.

Run it with the .NET SDK:

```bash
dotnet run --project StockSharp/Samples/11_PaisaPaperHarness/11_PaisaPaperHarness.csproj \
  -- reports/stocksharp_bridge/ma-cross_YYYYMMDD_HHMMSS/manifest.json
```

This workspace has been verified with .NET SDK 10.0.301.

## Project Layout

```text
paisa/
├── src/paisa_trader/           # Main Python package
│   ├── ai_harness/             # LLM decision pipeline
│   ├── web_static/             # Rule + live replay dashboard (port 8080)
│   └── static/ai_dashboard/    # AI replay dashboard (port 8082)
├── tests/                      # pytest suite (17 modules)
├── docs/
│   └── PAISA_MASTER.md         # Full architecture reference
├── StockSharp/Samples/11_PaisaPaperHarness/  # .NET bridge consumer
├── paisa.toml                  # Runtime config (AI, ML, sentiment)
├── pyproject.toml              # Package metadata
├── PROJECT_STATUS.md           # Stage and technology snapshot
├── data/processed/             # Cached candles (gitignored, regenerated)
├── reports/                    # Backtest, shadow, AI outputs (gitignored)
└── models/                     # Trained XGB/LGBM pickles (gitignored)
```

## Documentation

| Document | Purpose |
|----------|---------|
| [README.md](README.md) | Quick start, setup, CLI overview (this file) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Developer setup, invariants, PR checklist |
| [docs/PAISA_MASTER.md](docs/PAISA_MASTER.md) | Single source of truth — architecture, modules, limits |
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | Current stage, stack, and roadmap snapshot |
| [docs/quant_source_mapping.md](docs/quant_source_mapping.md) | Quant concepts mapped to modules |
| [automated_intraday_india_plan.md](automated_intraday_india_plan.md) | Long-term India intraday roadmap |

## Dashboards

| Command | URL | Purpose |
|---------|-----|---------|
| `paisa dashboard` | http://localhost:8501 | Streamlit research UI — manual refresh, indicators, AI snapshots |
| `paisa web` | http://localhost:8080 | Rule intraday replay — autonomous bar streaming over WebSocket |
| `paisa live` | http://localhost:8080 | Live Upstox paper trading — full NSE screener + ATR trade calls |
| `paisa ai-web` | http://localhost:8082 | AI harness replay — LLM decisions, calibration, WaveTrail chart |

Note: `paisa web` and `paisa live` both default to port 8080 — use `--port` to run both.

## AI and ML

Train per-symbol direction classifiers:

```bash
paisa train-ml --symbols RELIANCE TCS INFY --period 60d --interval 5minute
```

Run batch AI backtest (requires local LM Studio or cloud API key):

```bash
paisa ai-backtest --symbols RELIANCE TCS INFY
paisa ai-report
```

Configure provider in `paisa.toml`:

```toml
[ai_harness]
model_provider = "lmstudio"   # mock | lmstudio | local | claude | openai
local_url = "http://127.0.0.1:1234"
decision_min_confidence = 0.55
```

## Next Step

The dashboard and `paisa shadow` command provide the Upstox-backed paper loop. A natural follow-up is scheduling `paisa shadow` for end-of-day reports and wiring the StockSharp harness into that cron path.

## Verification

```bash
.venv/bin/python -m pytest -q
```
