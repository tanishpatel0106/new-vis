from __future__ import annotations

import importlib.util
import io
import os
import sys
import tempfile
import traceback
from datetime import datetime, timedelta, timezone
from typing import List, Optional

import json
import numpy as np
import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backtester import Backtester, build_ohlcv


class _NumpyEncoder(json.JSONEncoder):
    def default(self, obj):
        if isinstance(obj, (np.integer,)):
            return int(obj)
        if isinstance(obj, (np.floating,)):
            return float(obj)
        if isinstance(obj, np.ndarray):
            return obj.tolist()
        return super().default(obj)


def _jsonify(data) -> JSONResponse:
    return JSONResponse(content=json.loads(json.dumps(data, cls=_NumpyEncoder)))

app = FastAPI(title="Backtester API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000", "http://localhost:4173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── In-memory session state ───────────────────────────────────────────────────
_state: dict = {
    "prices_df": None,
    "trades_df": None,
    "strategy_code": None,
    "backtest_result": None,
    "products": [],
}


# ── Helpers ───────────────────────────────────────────────────────────────────

def _read_csv(content: bytes) -> pd.DataFrame:
    text = content.decode("utf-8", errors="replace")
    # Try semicolon first, then comma
    df = pd.read_csv(io.StringIO(text), sep=";")
    if len(df.columns) <= 1:
        df = pd.read_csv(io.StringIO(text), sep=",")
    return df

def _find_col(df: pd.DataFrame, candidates: list[str], required: bool = True) -> Optional[str]:
    lower_to_actual = {str(c).strip().lower(): c for c in df.columns}
    for candidate in candidates:
        actual = lower_to_actual.get(candidate.strip().lower())
        if actual is not None:
            return actual
    if required:
        raise HTTPException(400, f"Missing required column. Tried: {candidates}")
    return None


def _to_epoch_ms(series: pd.Series) -> pd.Series:
    if pd.api.types.is_numeric_dtype(series):
        numeric = pd.to_numeric(series, errors="coerce")
        median_abs = numeric.dropna().abs().median()
        out = pd.Series(pd.NA, index=numeric.index, dtype="Int64")

        if pd.isna(median_abs):
            return out

        if median_abs > 1e17:      # ns
            out = (numeric // 1_000_000).astype("Int64")
        elif median_abs > 1e14:    # us
            out = (numeric // 1_000).astype("Int64")
        elif median_abs > 1e11:    # ms
            out = numeric.astype("Int64")
        elif median_abs > 1e9:     # s
            out = (numeric * 1000).round().astype("Int64")
        else:
            out = numeric.round().astype("Int64")
        return out

    dt = pd.to_datetime(series, errors="coerce", utc=True)
    out = pd.Series(pd.NA, index=series.index, dtype="Int64")
    mask = dt.notna()
    out.loc[mask] = (dt.loc[mask].astype("int64") // 1_000_000).astype("int64")
    return out


def _normalize_prices_df(df: pd.DataFrame) -> pd.DataFrame:
    # Already in your internal schema
    if {"timestamp", "product", "bid_price_1", "ask_price_1"}.issubset(df.columns):
        out = df.copy()
        out["timestamp"] = _to_epoch_ms(out["timestamp"]).astype("int64")
        out["product"] = out["product"].astype(str).str.upper()

        out["bid_price_1"] = pd.to_numeric(out["bid_price_1"], errors="coerce")
        out["ask_price_1"] = pd.to_numeric(out["ask_price_1"], errors="coerce")

        out["bid_volume_1"] = pd.to_numeric(
            out.get("bid_volume_1", 0), errors="coerce"
        ).fillna(0).astype(int)
        out["ask_volume_1"] = pd.to_numeric(
            out.get("ask_volume_1", 0), errors="coerce"
        ).fillna(0).astype(int)

        if "mid_price" not in out.columns:
            out["mid_price"] = (out["bid_price_1"] + out["ask_price_1"]) / 2.0

        return (
            out.dropna(subset=["timestamp", "product", "bid_price_1", "ask_price_1"])
               .sort_values(["product", "timestamp"])
               .reset_index(drop=True)
        )

    # Generic stock quote schema mapping
    ts_col = _find_col(df, [
        "timestamp", "ts", "time", "datetime",
        "sip_timestamp", "participant_timestamp", "exchange_timestamp"
    ])
    sym_col = _find_col(df, ["product", "symbol", "ticker", "sym"])
    bid_col = _find_col(df, ["bid_price_1", "bid_price", "bid", "best_bid", "bid_px"])
    ask_col = _find_col(df, ["ask_price_1", "ask_price", "ask", "best_ask", "ask_px"])
    bid_sz_col = _find_col(df, ["bid_volume_1", "bid_volume", "bid_size", "bidsize", "bid_qty"], required=False)
    ask_sz_col = _find_col(df, ["ask_volume_1", "ask_volume", "ask_size", "asksize", "ask_qty"], required=False)

    out = pd.DataFrame({
        "timestamp": _to_epoch_ms(df[ts_col]),
        "product": df[sym_col].astype(str).str.upper(),
        "bid_price_1": pd.to_numeric(df[bid_col], errors="coerce"),
        "ask_price_1": pd.to_numeric(df[ask_col], errors="coerce"),
        "bid_volume_1": pd.to_numeric(df[bid_sz_col], errors="coerce").fillna(0).astype(int) if bid_sz_col else 0,
        "ask_volume_1": pd.to_numeric(df[ask_sz_col], errors="coerce").fillna(0).astype(int) if ask_sz_col else 0,
    })
    out["mid_price"] = (out["bid_price_1"] + out["ask_price_1"]) / 2.0

    return (
        out.dropna(subset=["timestamp", "product", "bid_price_1", "ask_price_1"])
           .astype({"timestamp": "int64"})
           .sort_values(["product", "timestamp"])
           .reset_index(drop=True)
    )


def _normalize_trades_df(df: pd.DataFrame) -> pd.DataFrame:
    if df is None or df.empty:
        return pd.DataFrame(columns=["timestamp", "symbol", "price", "quantity", "buyer", "seller"])

    # Already in your internal schema
    if {"timestamp", "symbol", "price", "quantity"}.issubset(df.columns):
        out = df.copy()
        out["timestamp"] = _to_epoch_ms(out["timestamp"]).astype("int64")
        out["symbol"] = out["symbol"].astype(str).str.upper()
        out["price"] = pd.to_numeric(out["price"], errors="coerce")
        out["quantity"] = pd.to_numeric(out["quantity"], errors="coerce").fillna(0).abs().astype(int)

        if "buyer" not in out.columns:
            out["buyer"] = ""
        if "seller" not in out.columns:
            out["seller"] = ""

        return (
            out.dropna(subset=["timestamp", "symbol", "price"])
               .sort_values(["symbol", "timestamp"])
               .reset_index(drop=True)
        )

    # Generic stock trade schema mapping
    ts_col = _find_col(df, [
        "timestamp", "ts", "time", "datetime",
        "sip_timestamp", "participant_timestamp", "exchange_timestamp"
    ])
    sym_col = _find_col(df, ["symbol", "ticker", "sym", "product"])
    px_col = _find_col(df, ["price", "trade_price", "last_price"])
    qty_col = _find_col(df, ["quantity", "qty", "size", "trade_size", "volume"])
    buyer_col = _find_col(df, ["buyer"], required=False)
    seller_col = _find_col(df, ["seller"], required=False)

    out = pd.DataFrame({
        "timestamp": _to_epoch_ms(df[ts_col]),
        "symbol": df[sym_col].astype(str).str.upper(),
        "price": pd.to_numeric(df[px_col], errors="coerce"),
        "quantity": pd.to_numeric(df[qty_col], errors="coerce").fillna(0).abs().astype(int),
        "buyer": df[buyer_col].astype(str) if buyer_col else "",
        "seller": df[seller_col].astype(str) if seller_col else "",
    })

    return (
        out.dropna(subset=["timestamp", "symbol", "price"])
           .astype({"timestamp": "int64"})
           .sort_values(["symbol", "timestamp"])
           .reset_index(drop=True)
    )

def _load_strategy(code: str):
    backend_dir = os.path.dirname(os.path.abspath(__file__))
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)

    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".py", delete=False, dir=tempfile.gettempdir()
    ) as f:
        f.write(code)
        tmp_path = f.name

    tmpdir = os.path.dirname(tmp_path)
    if tmpdir not in sys.path:
        sys.path.insert(0, tmpdir)

    try:
        spec = importlib.util.spec_from_file_location("_user_strategy", tmp_path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass

    if not hasattr(module, "Trader"):
        raise ValueError("Strategy file must define a class named 'Trader'.")
    return module


# ── Endpoints ─────────────────────────────────────────────────────────────────

@app.get("/api/status")
def status():
    return {
        "prices_loaded": _state["prices_df"] is not None,
        "trades_loaded": _state["trades_df"] is not None,
        "strategy_loaded": _state["strategy_code"] is not None,
        "backtest_done": _state["backtest_result"] is not None,
        "products": _state["products"],
    }


@app.post("/api/upload")
async def upload(
    prices_files: List[UploadFile] = File(...),
    trades_files: List[UploadFile] = File(default=[]),
    strategy_file: Optional[UploadFile] = File(default=None),
):
    # Prices
    price_dfs = []
    for f in prices_files:
        content = await f.read()
        try:
            price_dfs.append(_read_csv(content))
        except Exception as e:
            raise HTTPException(400, f"Error reading prices file '{f.filename}': {e}")
    raw_prices_df = pd.concat(price_dfs, ignore_index=True)
    prices_df = _normalize_prices_df(raw_prices_df)
    prices_df["global_ts"] = prices_df["timestamp"].astype("int64")

    _state["prices_df"] = prices_df
    _state["products"] = sorted(prices_df["product"].unique().tolist())

    # Trades (optional)
    if trades_files and len(trades_files) > 0:
        trade_dfs = []
        for f in trades_files:
            content = await f.read()
            try:
                trade_dfs.append(_read_csv(content))
            except Exception as e:
                raise HTTPException(400, f"Error reading trades file '{f.filename}': {e}")
        raw_trades_df = pd.concat(trade_dfs, ignore_index=True)
        trades_df = _normalize_trades_df(raw_trades_df)
        trades_df["global_ts"] = trades_df["timestamp"].astype("int64")
        _state["trades_df"] = trades_df
    else:
        _state["trades_df"] = pd.DataFrame()

    # Strategy (optional at upload time)
    if strategy_file:
        content = await strategy_file.read()
        _state["strategy_code"] = content.decode("utf-8", errors="replace")

    _state["backtest_result"] = None

    return {
        "message": "Upload successful",
        "products": _state["products"],
        "price_rows": len(prices_df),
        "trade_rows": len(_state["trades_df"]) if _state["trades_df"] is not None else 0,
        "strategy_loaded": _state["strategy_code"] is not None,
    }


@app.post("/api/upload-strategy")
async def upload_strategy(strategy_file: UploadFile = File(...)):
    content = await strategy_file.read()
    _state["strategy_code"] = content.decode("utf-8", errors="replace")
    return {"message": "Strategy uploaded"}


@app.post("/api/run-backtest")
async def run_backtest(
    position_limit: int = Form(50),
    candle_interval: int = Form(5000),
):
    if _state["prices_df"] is None:
        raise HTTPException(400, "No prices data loaded. Call /api/upload first.")
    if _state["strategy_code"] is None:
        raise HTTPException(400, "No strategy loaded.")

    try:
        strategy_module = _load_strategy(_state["strategy_code"])
    except Exception as e:
        raise HTTPException(400, f"Strategy load error: {e}")

    try:
        bt = Backtester(
            prices_df=_state["prices_df"],
            trades_df=_state["trades_df"],
            strategy_module=strategy_module,
            position_limit=position_limit,
        )
        result = bt.run()
    except Exception as e:
        raise HTTPException(500, f"Backtest error: {e}\n{traceback.format_exc()}")

    _state["backtest_result"] = result

    ohlcv = build_ohlcv(_state["prices_df"], _state["trades_df"], candle_interval)

    fills_serialised = [f.to_dict() for f in result.fills]
    lifecycles_serialised = [t.to_dict() for t in result.trade_lifecycles]

    final = result.pnl_history[-1] if result.pnl_history else {}

    return _jsonify({
        "ohlcv": ohlcv,
        "pnl_history": result.pnl_history,
        "order_fills": fills_serialised,
        "positions_history": result.positions_history,
        "trade_lifecycles": lifecycles_serialised,
        "products": _state["products"],
        "logs": result.logs[:200],
        "summary": {
            "total_fills": len(fills_serialised),
            "closed_trades": sum(1 for t in result.trade_lifecycles if t.status == "closed"),
            "open_trades": sum(1 for t in result.trade_lifecycles if t.status == "open"),
            "final_total_pnl": round(float(final.get("total_pnl", 0)), 4),
            "final_realized_pnl": round(float(final.get("realized_pnl", 0)), 4),
            "final_unrealized_pnl": round(float(final.get("unrealized_pnl", 0)), 4),
        },
    })


@app.post("/api/fetch-market-data")
async def fetch_market_data(request: Request):
    body = await request.json()
    symbol = body.get("symbol", "").upper().strip()
    start_date = body.get("start_date", "")
    end_date = body.get("end_date", "") or start_date
    api_key = body.get("api_key", "").strip()
    api_secret = body.get("api_secret", "").strip()

    if not symbol:
        raise HTTPException(400, "Symbol is required")
    if not start_date:
        raise HTTPException(400, "start_date is required (YYYY-MM-DD)")

    try:
        from alpaca.data.historical import StockHistoricalDataClient
        from alpaca.data.requests import StockQuotesRequest
    except ImportError:
        raise HTTPException(
            500,
            "alpaca-py not installed. Run: pip install alpaca-py",
        )

    try:
        start_dt = datetime.strptime(start_date, "%Y-%m-%d").replace(
            hour=13, minute=30, second=0, tzinfo=timezone.utc
        )
        end_dt = datetime.strptime(end_date, "%Y-%m-%d").replace(
            hour=20, minute=0, second=0, tzinfo=timezone.utc
        )
        if end_dt < start_dt:
            raise HTTPException(400, "end_date must be >= start_date")
    except ValueError as exc:
        raise HTTPException(400, f"Invalid date format: {exc}")

    client = StockHistoricalDataClient(
        api_key=api_key or None,
        secret_key=api_secret or None,
    )

    try:
        req = StockQuotesRequest(symbol_or_symbols=symbol, start=start_dt, end=end_dt)
        quotes_response = client.get_stock_quotes(req)
    except Exception as exc:
        raise HTTPException(400, f"Alpaca API error: {exc}")

    df = quotes_response.df
    if df is None or df.empty:
        raise HTTPException(
            400,
            f"No quotes returned for {symbol} between {start_date} and {end_date}. "
            "Check symbol, dates (markets closed on weekends/holidays), and API credentials.",
        )

    # Flatten MultiIndex if present (multi-symbol responses)
    if isinstance(df.index, pd.MultiIndex):
        df = df.reset_index()
        ts_col = "timestamp"
    else:
        df = df.reset_index()
        ts_col = "timestamp"

    # Convert timezone-aware timestamps to epoch milliseconds
    ts_ms = pd.to_datetime(df[ts_col], utc=True).astype("int64") // 1_000_000

    # Bucket into 5-second snapshots (last quote wins per bucket)
    df["ts_bucket"] = (ts_ms // 5_000) * 5_000
    df = df.groupby("ts_bucket", as_index=False).last()

    tick = 0.01  # standard minimum price increment
    rows = []
    for _, row in df.iterrows():
        bp = float(row.get("bid_price") or 0)
        ap = float(row.get("ask_price") or 0)
        bs = max(int(row.get("bid_size") or 100), 1)
        az = max(int(row.get("ask_size") or 100), 1)

        if bp <= 0 or ap <= 0 or ap < bp:
            continue

        rows.append({
            "timestamp": int(row["ts_bucket"]),
            "product": symbol,
            "bid_price_1": round(bp, 4),
            "bid_volume_1": bs,
            "ask_price_1": round(ap, 4),
            "ask_volume_1": az,
            # Synthetic depth: wider spread, proportionally larger size
            "bid_price_2": round(bp - tick, 4),
            "bid_volume_2": int(bs * 1.5),
            "ask_price_2": round(ap + tick, 4),
            "ask_volume_2": int(az * 1.5),
            "bid_price_3": round(bp - 2 * tick, 4),
            "bid_volume_3": int(bs * 2.5),
            "ask_price_3": round(ap + 2 * tick, 4),
            "ask_volume_3": int(az * 2.5),
            "mid_price": round((bp + ap) / 2, 4),
        })

    if not rows:
        raise HTTPException(400, "No valid quotes after filtering (all had zero bid/ask prices)")

    prices_df = pd.DataFrame(rows).sort_values("timestamp").reset_index(drop=True)
    prices_df["global_ts"] = prices_df["timestamp"].astype("int64")

    _state["prices_df"] = prices_df
    _state["trades_df"] = pd.DataFrame()
    _state["products"] = [symbol]
    _state["backtest_result"] = None

    return _jsonify({
        "message": "Market data fetched",
        "products": [symbol],
        "price_rows": len(prices_df),
    })


@app.get("/api/orderbook/{product}/{timestamp}")
def get_orderbook(product: str, timestamp: int):
    if _state["prices_df"] is None:
        raise HTTPException(400, "No data loaded.")

    df = _state["prices_df"]
    # Try exact match first; fall back to closest global_ts
    if "global_ts" in df.columns:
        row_df = df[(df["product"] == product) & (df["global_ts"] == timestamp)]
        if row_df.empty:
            prod_df = df[
                (df["product"] == product) & (df["global_ts"] <= timestamp)
            ].sort_values("global_ts")
            if prod_df.empty:
                raise HTTPException(404, f"No quote available at or before timestamp for '{product}'.")
            row_df = prod_df.tail(1)
    else:
        row_df = df[(df["product"] == product) & (df["timestamp"] == timestamp)]
        if row_df.empty:
            prod_df = df[
                (df["product"] == product) & (df["timestamp"] <= timestamp)
            ].sort_values("timestamp")
            if prod_df.empty:
                raise HTTPException(404, f"No quote available at or before timestamp for '{product}'.")
            row_df = prod_df.tail(1)

    row = row_df.iloc[0]

    bids, asks = [], []
    for i in range(1, 4):
        bp, bv = f"bid_price_{i}", f"bid_volume_{i}"
        if bp in row.index and pd.notna(row.get(bp)):
            try:
                bids.append({"price": float(row[bp]), "volume": int(row[bv])})
            except (ValueError, TypeError):
                pass
    for i in range(1, 4):
        ap, av = f"ask_price_{i}", f"ask_volume_{i}"
        if ap in row.index and pd.notna(row.get(ap)):
            try:
                asks.append({"price": float(row[ap]), "volume": int(row[av])})
            except (ValueError, TypeError):
                pass

    # Market trades at this timestamp
    market_trades = []
    if _state["trades_df"] is not None and not _state["trades_df"].empty:
        tdf = _state["trades_df"]
        key_col = "global_ts" if "global_ts" in tdf.columns else "timestamp"
        t_rows = tdf[(tdf["symbol"] == product) & (tdf[key_col] == timestamp)]
        for _, r in t_rows.iterrows():
            market_trades.append({
                "price": float(r["price"]),
                "quantity": int(r["quantity"]),
                "buyer": str(r.get("buyer", "")) if pd.notna(r.get("buyer")) else "",
                "seller": str(r.get("seller", "")) if pd.notna(r.get("seller")) else "",
            })

    # Strategy fills at this timestamp
    strategy_fills = []
    if _state["backtest_result"] is not None:
        strategy_fills = [
            f.to_dict()
            for f in _state["backtest_result"].fills
            if f.global_ts == timestamp and f.product == product
        ]

    return _jsonify({
        "product": product,
        "timestamp": int(row.get("timestamp", timestamp)),
        "global_ts": timestamp,
        "bids": sorted(bids, key=lambda x: -x["price"]),
        "asks": sorted(asks, key=lambda x: x["price"]),
        "mid_price": float(row["mid_price"]) if pd.notna(row.get("mid_price")) else None,
        "market_trades": market_trades,
        "strategy_fills": strategy_fills,
    })
