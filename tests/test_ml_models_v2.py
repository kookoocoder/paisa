import numpy as np
import pandas as pd
import pytest

from paisa_trader.config import PROJECT_ROOT
from paisa_trader.ml_models_v2 import (
    V2_FEATURE_COLUMNS,
    build_v2_features,
    has_v2_models,
    interval_tag,
    predict_v2,
)


def sample_v2_candles(rows: int = 180) -> pd.DataFrame:
    index = pd.date_range("2026-01-01 09:15", periods=rows, freq="5min", tz="Asia/Kolkata")
    trend = np.linspace(100, 130, rows)
    cycle = np.sin(np.arange(rows) / 3.0) * 1.5
    close = trend + cycle
    open_ = close - 0.2
    high = close + 0.8
    low = close - 0.8
    volume = np.linspace(120_000, 180_000, rows)
    return pd.DataFrame(
        {
            "Open": open_,
            "High": high,
            "Low": low,
            "Close": close,
            "Volume": volume,
        },
        index=index,
    )


def test_interval_tag_maps_upstox_intervals():
    assert interval_tag("5minute") == "5m"
    assert interval_tag("15minute") == "15m"
    assert interval_tag(None) == "5m"


def test_build_v2_features_outputs_expected_columns():
    features = build_v2_features(sample_v2_candles())

    for column in V2_FEATURE_COLUMNS:
        assert column in features.columns
    assert features[V2_FEATURE_COLUMNS].isna().sum().sum() == 0


def test_predict_v2_uses_cached_models():
    _require_ml_deps()
    model_dir = PROJECT_ROOT / "models"
    if not has_v2_models("RELIANCE", model_dir, "5minute"):
        pytest.skip("v2 RELIANCE 5m models not installed")

    result = predict_v2(sample_v2_candles(), "RELIANCE", model_dir, interval="5minute")

    assert result["direction"] in {"UP", "DOWN"}
    assert result["model_version"] == "v2"
    assert result["interval"] == "5m"
    assert 0.0 <= result["confidence"] <= 1.0


def _require_ml_deps() -> None:
    try:
        import lightgbm  # noqa: F401
        import ta  # noqa: F401
        import xgboost  # noqa: F401
    except Exception as exc:
        pytest.skip(f"ML dependencies unavailable: {exc}")
