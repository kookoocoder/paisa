from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import ta

V2_FEATURE_COLUMNS = [
    "returns_1",
    "returns_3",
    "returns_5",
    "returns_10",
    "hl_pct",
    "co_pct",
    "ema_spread_9_21",
    "ema_spread_21_50",
    "price_vs_sma20",
    "rsi_14",
    "rsi_7",
    "rsi_norm",
    "macd",
    "macd_sig",
    "macd_diff",
    "stoch_k",
    "stoch_d",
    "roc_5",
    "roc_10",
    "atr_pct",
    "bb_pct",
    "bb_width",
    "adx_14",
    "di_diff",
    "rel_vol",
    "obv_slope",
    "price_vs_vwap",
    "session_progress",
    "upper_shadow",
    "lower_shadow",
]

INTERVAL_TAGS = {
    "1minute": "3m",
    "3minute": "3m",
    "3m": "3m",
    "5minute": "5m",
    "5m": "5m",
    "15minute": "15m",
    "15m": "15m",
}


def interval_tag(interval: str | None) -> str:
    """Map Upstox or shorthand interval strings to v2 model tags.

    Args:
        interval: Candle interval such as ``5minute`` or ``5m``.

    Returns:
        Model tag such as ``5m``.

    Example:
        ``interval_tag("5minute")`` returns ``"5m"``.
    """
    if not interval:
        return "5m"
    return INTERVAL_TAGS.get(interval.strip().lower(), "5m")


def _safe_model_symbol(symbol: str) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", symbol.upper().removesuffix(".NS").removesuffix(".BO"))


def _to_v2_frame(candles: pd.DataFrame) -> pd.DataFrame:
    rename = {
        "Open": "open",
        "High": "high",
        "Low": "low",
        "Close": "close",
        "Volume": "volume",
    }
    frame = candles.copy()
    if any(col in frame.columns for col in rename):
        frame = frame.rename(columns=rename)
    for column in ("open", "high", "low", "close", "volume"):
        if column not in frame.columns and column == "close" and "close" in frame.columns:
            continue
    if "close" not in frame.columns:
        raise ValueError("Candle data missing close column for v2 features.")
    if not isinstance(frame.index, pd.DatetimeIndex) and "timestamp" in frame.columns:
        frame = frame.set_index(pd.to_datetime(frame["timestamp"]))
    return frame.sort_index()


def build_v2_features(candles: pd.DataFrame, label_horizon: int = 1) -> pd.DataFrame:
    """Build v2 training-compatible features from OHLCV candles.

    Args:
        candles: Canonical or lowercase OHLCV DataFrame.
        label_horizon: Bars ahead for the direction label.

    Returns:
        Feature DataFrame including ``label``.

    Example:
        ``build_v2_features(candles)["returns_1"].tail(1)`` returns the latest return.
    """
    d = _to_v2_frame(candles)

    d["returns_1"] = d["close"].pct_change(1)
    d["returns_3"] = d["close"].pct_change(3)
    d["returns_5"] = d["close"].pct_change(5)
    d["returns_10"] = d["close"].pct_change(10)
    d["hl_pct"] = (d["high"] - d["low"]) / d["close"].clip(lower=1e-9)
    d["co_pct"] = (d["close"] - d["open"]) / d["open"].clip(lower=1e-9)

    d["_ema9"] = ta.trend.ema_indicator(d["close"], 9)
    d["_ema21"] = ta.trend.ema_indicator(d["close"], 21)
    d["_ema50"] = ta.trend.ema_indicator(d["close"], 50)
    d["_sma20"] = ta.trend.sma_indicator(d["close"], 20)
    d["ema_spread_9_21"] = (d["_ema9"] - d["_ema21"]) / d["_ema21"].clip(lower=1e-9)
    d["ema_spread_21_50"] = (d["_ema21"] - d["_ema50"]) / d["_ema50"].clip(lower=1e-9)
    d["price_vs_sma20"] = (d["close"] - d["_sma20"]) / d["_sma20"].clip(lower=1e-9)

    d["rsi_14"] = ta.momentum.rsi(d["close"], 14)
    d["rsi_7"] = ta.momentum.rsi(d["close"], 7)
    d["rsi_norm"] = (d["rsi_14"] - 50) / 50
    macd = ta.trend.MACD(d["close"], 12, 26, 9)
    d["macd"] = macd.macd()
    d["macd_sig"] = macd.macd_signal()
    d["macd_diff"] = macd.macd_diff()
    stoch = ta.momentum.StochasticOscillator(d["high"], d["low"], d["close"], 14, 3)
    d["stoch_k"] = stoch.stoch()
    d["stoch_d"] = stoch.stoch_signal()
    d["roc_5"] = ta.momentum.roc(d["close"], 5)
    d["roc_10"] = ta.momentum.roc(d["close"], 10)

    atr = ta.volatility.AverageTrueRange(d["high"], d["low"], d["close"], 14)
    d["_atr14"] = atr.average_true_range()
    d["atr_pct"] = d["_atr14"] / d["close"].clip(lower=1e-9)
    bb = ta.volatility.BollingerBands(d["close"], 20, 2)
    d["bb_pct"] = bb.bollinger_pband()
    d["bb_width"] = bb.bollinger_wband()

    adx = ta.trend.ADXIndicator(d["high"], d["low"], d["close"], 14)
    d["adx_14"] = adx.adx()
    d["_dmp14"] = adx.adx_pos()
    d["_dmn14"] = adx.adx_neg()
    d["di_diff"] = (d["_dmp14"] - d["_dmn14"]) / 100

    has_volume = ("volume" in d.columns) and d["volume"].notna().sum() > 10
    if has_volume:
        d["_vol_sma20"] = d["volume"].rolling(20).mean()
        d["rel_vol"] = d["volume"] / (d["_vol_sma20"] + 1e-9)
        d["_obv"] = ta.volume.on_balance_volume(d["close"], d["volume"])
        d["_obv_sma10"] = d["_obv"].rolling(10).mean()
        d["obv_slope"] = (d["_obv"] - d["_obv_sma10"]) / (d["_obv_sma10"].abs() + 1e-9)
        d["_vwap"] = (d["close"] * d["volume"]).rolling(20).sum() / (
            d["volume"].rolling(20).sum() + 1e-9
        )
        d["price_vs_vwap"] = (d["close"] - d["_vwap"]) / (d["_vwap"] + 1e-9)
    else:
        d["rel_vol"] = 0.0
        d["obv_slope"] = 0.0
        d["price_vs_vwap"] = 0.0

    if hasattr(d.index, "hour"):
        raw = (d.index.hour * 60 + d.index.minute - 9 * 60 - 15) / (6 * 60 + 15)
        d["session_progress"] = pd.Series(raw, index=d.index).clip(0, 1).values
    else:
        d["session_progress"] = 0.5

    body_high = d[["open", "close"]].max(axis=1)
    body_low = d[["open", "close"]].min(axis=1)
    candle_range = (d["high"] - d["low"]).clip(lower=1e-9)
    d["upper_shadow"] = (d["high"] - body_high) / candle_range
    d["lower_shadow"] = (body_low - d["low"]) / candle_range

    d["label"] = (d["close"].shift(-label_horizon) > d["close"]).astype(int)

    drop_cols = ["_ema9", "_ema21", "_ema50", "_sma20", "_atr14", "_dmp14", "_dmn14"]
    if has_volume:
        drop_cols += ["_vol_sma20", "_obv", "_obv_sma10", "_vwap"]
    d.drop(columns=[col for col in drop_cols if col in d.columns], inplace=True)
    d.replace([np.inf, -np.inf], np.nan, inplace=True)
    return d.dropna(subset=V2_FEATURE_COLUMNS)


def v2_model_paths(symbol: str, model_dir: str | Path, interval: str | None = None) -> tuple[Path, Path]:
    """Return XGBoost and LightGBM paths for a symbol-interval combo."""
    model_root = Path(model_dir)
    safe = _safe_model_symbol(symbol)
    tag = interval_tag(interval)
    return (
        model_root / f"{safe}_{tag}_xgb.pkl",
        model_root / f"{safe}_{tag}_lgbm.pkl",
    )


def has_v2_models(symbol: str, model_dir: str | Path, interval: str | None = None) -> bool:
    """Return True when cached v2 ensemble pickles exist."""
    xgb_path, lgbm_path = v2_model_paths(symbol, model_dir, interval)
    return xgb_path.exists() and lgbm_path.exists()


def load_cached_arima(symbol: str, model_dir: str | Path, interval: str | None = None) -> dict[str, Any]:
    """Load a pre-trained ARIMA summary JSON when available."""
    safe = _safe_model_symbol(symbol)
    tag = interval_tag(interval)
    arima_path = Path(model_dir) / f"{safe}_{tag}_arima.json"
    if not arima_path.exists():
        return {"direction": "NEUTRAL", "forecast": None, "confidence": 0.0}
    payload = json.loads(arima_path.read_text())
    direction = str(payload.get("direction", "NEUTRAL"))
    move_pct = float(payload.get("move_pct", 0.0))
    confidence = min(move_pct / 100.0, 1.0)
    return {
        "direction": direction,
        "forecast": payload.get("forecast"),
        "confidence": float(confidence),
        "source": "cached_v2",
    }


def predict_v2(
    candles: pd.DataFrame,
    symbol: str,
    model_dir: str | Path,
    interval: str | None = None,
) -> dict[str, Any]:
    """Predict next-bar direction using v2 interval-specific models.

    Args:
        candles: Canonical OHLCV candle DataFrame.
        symbol: Human-readable symbol used for model filenames.
        model_dir: Directory containing cached v2 models.
        interval: Candle interval such as ``5minute``.

    Returns:
        Dict containing direction, ensemble confidence, and model probabilities.

    Example:
        ``predict_v2(candles, "RELIANCE", "models/", "5minute")["direction"]`` returns ``"UP"``.
    """
    from joblib import load

    xgb_path, lgbm_path = v2_model_paths(symbol, model_dir, interval)
    if not xgb_path.exists() or not lgbm_path.exists():
        raise FileNotFoundError(
            f"v2 models not found for {symbol} ({interval_tag(interval)}); expected {xgb_path.name}"
        )

    xgb = load(xgb_path)
    lgbm = load(lgbm_path)
    features = build_v2_features(candles)
    if features.empty:
        raise ValueError("No v2 feature rows available for prediction.")
    x_last = features[V2_FEATURE_COLUMNS].tail(1)
    xgb_prob = float(xgb.predict_proba(x_last)[0][1])
    lgbm_prob = float(lgbm.predict_proba(x_last)[0][1])
    ensemble = (xgb_prob + lgbm_prob) / 2
    direction = "UP" if ensemble >= 0.5 else "DOWN"
    confidence = ensemble if direction == "UP" else 1 - ensemble
    return {
        "direction": direction,
        "confidence": float(max(0.0, min(1.0, confidence))),
        "xgb_prob": xgb_prob,
        "lgbm_prob": lgbm_prob,
        "model_version": "v2",
        "interval": interval_tag(interval),
    }
