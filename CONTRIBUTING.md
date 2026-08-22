# Contributing to Paisa Trader

Thank you for improving the research harness. This project is paper-only by design — keep that constraint in mind for every change.

## Development setup

```bash
git clone https://github.com/kookoocoder/paisa.git
cd paisa
python3 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev,dashboard]"
cp .env.example .env   # add UPSTOX_ANALYTICS_TOKEN
pytest -q
```

## Invariants (must not break)

Read `.cursor/rules/paisa-trader-invariants.mdc` before editing signal or broker code:

- **No lookahead** — design intent is fills at next-bar open; do not add signal-bar close fills without documenting the path.
- **India costs** — STT, GST, stamp duty, brokerage, spread, and slippage stay on every fill path.
- **Long-only** — no shorting; bearish signals block or exit longs.
- **No fake real-time claims** — Upstox REST is delayed; depth is synthetic unless explicitly documented.
- **Config thresholds** — read confidence gates from `paisa.toml` or calibration, not hardcoded magic numbers.

## Required tests after edits

| Files changed | Command |
|---------------|---------|
| `indicators.py`, `intelligence.py` | `pytest tests/test_indicators.py tests/test_intelligence.py -q` |
| `ai_harness/` | `pytest tests/test_ai_harness.py -q` |
| Any other module | `pytest -q` |

## Code style

- Python 3.11+, type hints on new public functions
- Docstrings with Args, Returns, and a short usage example
- Dataclasses for structured domain data
- `pathlib.Path` for filesystem paths; monetary values in INR
- Keep ML training logic in `ml_models.py`, not `intelligence.py`
- Signal outputs must expose `active_regime` and `active_weights`

## Pull request checklist

- [ ] Targeted pytest passes for touched modules
- [ ] No secrets or `.env` files in the diff
- [ ] New config keys documented in `docs/PAISA_MASTER.md` if behavior changes
- [ ] India cost stack unchanged unless intentionally updated with tests

## Documentation

- User-facing quick start: `README.md`
- Full architecture reference: `docs/PAISA_MASTER.md`
- Stage snapshot: `PROJECT_STATUS.md`
