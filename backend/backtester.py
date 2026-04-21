from __future__ import annotations

import traceback
from collections import deque
from typing import Any, Dict, List, Optional

import pandas as pd

from datamodel import Listing, Observation, Order, OrderDepth, Trade, TradingState


# ── Data containers ──────────────────────────────────────────────────────────

class FillRecord:
    __slots__ = ("timestamp", "global_ts", "product", "price", "quantity", "side")

    def __init__(self, timestamp: int, global_ts: int, product: str, price: float, quantity: int, side: str) -> None:
        self.timestamp = timestamp
        self.global_ts = global_ts
        self.product = product
        self.price = price
        self.quantity = quantity  # always positive
        self.side = side          # 'BUY' or 'SELL'

    def to_dict(self) -> dict:
        return {
            "timestamp": self.timestamp,
            "global_ts": self.global_ts,
            "product": self.product,
            "price": self.price,
            "quantity": self.quantity,
            "side": self.side,
        }


class TradeLifecycle:
    def __init__(
        self,
        id: int,
        product: str,
        direction: str,
        open_ts: int,
        open_price: float,
        quantity: int,
    ) -> None:
        self.id = id
        self.product = product
        self.direction = direction   # 'LONG' or 'SHORT'
        self.open_ts = open_ts
        self.open_price = open_price
        self.quantity = quantity
        self.close_ts: Optional[int] = None
        self.close_price: Optional[float] = None
        self.pnl: Optional[float] = None
        self.status: str = "open"

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "product": self.product,
            "direction": self.direction,
            "open_ts": self.open_ts,
            "open_price": self.open_price,
            "quantity": self.quantity,
            "close_ts": self.close_ts,
            "close_price": self.close_price,
            "pnl": self.pnl,
            "status": self.status,
        }


class BacktestResult:
    def __init__(self) -> None:
        self.fills: List[FillRecord] = []
        self.pnl_history: List[dict] = []
        self.positions_history: List[dict] = []
        self.trade_lifecycles: List[TradeLifecycle] = []
        self.logs: List[str] = []


# ── Core backtester ───────────────────────────────────────────────────────────

class Backtester:
    def __init__(
        self,
        prices_df: pd.DataFrame,
        trades_df: Optional[pd.DataFrame],
        strategy_module: Any,
        position_limit: int = 50,
    ) -> None:
        self.prices_df = prices_df.copy()
        self.trades_df = trades_df.copy() if trades_df is not None and not trades_df.empty else pd.DataFrame()
        self.strategy_module = strategy_module
        self.position_limit = position_limit

        self._add_global_timestamps()

        # Pre-index trades by global_ts for O(1) lookup per tick
        self._trade_by_ts: Dict[int, pd.DataFrame] = {}
        if not self.trades_df.empty and "global_ts" in self.trades_df.columns:
            for gts, grp in self.trades_df.groupby("global_ts", sort=False):
                self._trade_by_ts[int(gts)] = grp

        # Mutable state
        self.positions: Dict[str, int] = {}
        self.cash: float = 0.0
        self.avg_costs: Dict[str, float] = {}
        self.realized_pnl: float = 0.0
        self.own_trades: Dict[str, List[Trade]] = {}
        self.trader_data: str = ""
        self._trade_id: int = 0
        self._open_lots: Dict[str, deque] = {}  # FIFO lifecycle tracking

        self.result = BacktestResult()

    # ── setup ─────────────────────────────────────────────────────────────────

    def _add_global_timestamps(self) -> None:
        if "day" in self.prices_df.columns:
            self.prices_df["global_ts"] = (
                (self.prices_df["day"].astype(int) + 1) * 1_000_000
                + self.prices_df["timestamp"].astype(int)
            )
        else:
            self.prices_df["global_ts"] = self.prices_df["timestamp"].astype(int)

        if not self.trades_df.empty:
            if "day" in self.trades_df.columns:
                self.trades_df["global_ts"] = (
                    (self.trades_df["day"].astype(int) + 1) * 1_000_000
                    + self.trades_df["timestamp"].astype(int)
                )
            else:
                self.trades_df["global_ts"] = self.trades_df["timestamp"].astype(int)

    # ── main loop ─────────────────────────────────────────────────────────────

    def run(self) -> BacktestResult:
        trader = self.strategy_module.Trader()

        # Pre-group prices by timestamp for O(1) lookup — avoids O(N²) scan per tick
        sorted_prices = self.prices_df.sort_values(["product", "global_ts"])
        price_by_ts: Dict[int, pd.DataFrame] = {}
        for gts, grp in sorted_prices.groupby("global_ts", sort=False):
            price_by_ts[int(gts)] = grp

        trade_ts = (
            set(int(x) for x in self.trades_df["global_ts"].unique())
            if not self.trades_df.empty else set()
        )
        timestamps = sorted(set(price_by_ts.keys()) | trade_ts)

        # Running latest price per product (avoids full re-scan each tick)
        current_state: Dict[str, Any] = {}
        for gts in timestamps:
            if gts in price_by_ts:
                for _, row in price_by_ts[gts].iterrows():
                    current_state[str(row["product"])] = row
            self._process_tick(gts, trader, current_state)

        self._finalise_open_trades()
        return self.result

    def _process_tick(self, global_ts: int, trader: Any, current_state: Dict[str, Any]) -> None:
        if not current_state:
            return

        original_ts = int(global_ts)

        # ── build order depths ──────────────────────────────────────────────
        order_depths: Dict[str, OrderDepth] = {}
        mid_prices: Dict[str, float] = {}

        for product, row in current_state.items():
            product = str(product)
            od = OrderDepth()

            for i in range(1, 4):
                bp, bv = f"bid_price_{i}", f"bid_volume_{i}"
                if bp in row.index and pd.notna(row.get(bp)):
                    try:
                        od.buy_orders[float(row[bp])] = int(row[bv])
                    except (ValueError, TypeError):
                        pass

            for i in range(1, 4):
                ap, av = f"ask_price_{i}", f"ask_volume_{i}"
                if ap in row.index and pd.notna(row.get(ap)):
                    try:
                        od.sell_orders[float(row[ap])] = -int(row[av])  # Prosperity: negative
                    except (ValueError, TypeError):
                        pass

            order_depths[product] = od
            try:
                mid_prices[product] = float(row["mid_price"]) if pd.notna(row.get("mid_price")) else 0.0
            except (ValueError, TypeError):
                mid_prices[product] = 0.0

        # ── build market trades ─────────────────────────────────────────────
        market_trades: Dict[str, List[Trade]] = {}
        if not self.trades_df.empty and global_ts in self._trade_by_ts:
            for _, row in self._trade_by_ts[global_ts].iterrows():
                sym = str(row["symbol"])
                try:
                    t = Trade(
                        symbol=sym,
                        price=float(row["price"]),
                        quantity=int(row["quantity"]),
                        buyer=str(row["buyer"]) if pd.notna(row.get("buyer")) else "",
                        seller=str(row["seller"]) if pd.notna(row.get("seller")) else "",
                        timestamp=original_ts,
                    )
                    market_trades.setdefault(sym, []).append(t)
                except Exception:
                    pass

        # ── call strategy ───────────────────────────────────────────────────
        listings = {
            p: Listing(symbol=p, product=p, denomination="SEASHELLS")
            for p in order_depths
        }
        state = TradingState(
            traderData=self.trader_data,
            timestamp=original_ts,
            listings=listings,
            order_depths=order_depths,
            own_trades=self.own_trades,
            market_trades=market_trades,
            position=dict(self.positions),
            observations=Observation(),
        )

        orders_dict: Dict[str, List[Order]] = {}
        try:
            raw = trader.run(state)
            if isinstance(raw, tuple):
                orders_dict = raw[0] or {}
                if len(raw) >= 3:
                    self.trader_data = raw[2] or ""
            else:
                orders_dict = raw or {}
        except Exception as exc:
            self.result.logs.append(
                f"[ts={original_ts}] Strategy error: {exc}\n{traceback.format_exc()}"
            )

        # ── match and fill orders ───────────────────────────────────────────
        self.own_trades = {}
        tick_fills: List[FillRecord] = []

        for product, orders in orders_dict.items():
            if product not in order_depths:
                continue
            fills = self._match_orders(product, orders, order_depths[product], original_ts, global_ts)
            tick_fills.extend(fills)
            if fills:
                self.own_trades[product] = [
                    Trade(
                        symbol=product,
                        price=f.price,
                        quantity=f.quantity if f.side == "BUY" else -f.quantity,
                        buyer="SUBMISSION" if f.side == "BUY" else "",
                        seller="SUBMISSION" if f.side == "SELL" else "",
                        timestamp=original_ts,
                    )
                    for f in fills
                ]

        self.result.fills.extend(tick_fills)

        # ── record PnL snapshot ─────────────────────────────────────────────
        # position_value = mark-to-market value of open positions (used for total)
        # unrealized = gain/loss on open positions relative to avg entry cost
        position_value = sum(self.positions.get(p, 0) * mid_prices.get(p, 0.0) for p in mid_prices)
        unrealized = sum(
            self.positions.get(p, 0) * (mid_prices.get(p, 0.0) - self.avg_costs.get(p, 0.0))
            for p in mid_prices
        )
        self.result.pnl_history.append({
            "timestamp": original_ts,
            "global_ts": global_ts,
            "cash": round(self.cash, 4),
            "unrealized_pnl": round(unrealized, 4),
            "realized_pnl": round(self.realized_pnl, 4),
            "total_pnl": round(self.cash + position_value, 4),
        })

        for product, pos in self.positions.items():
            self.result.positions_history.append({
                "timestamp": original_ts,
                "global_ts": global_ts,
                "product": product,
                "position": pos,
            })

    # ── order matching ────────────────────────────────────────────────────────

    def _match_orders(
        self,
        product: str,
        orders: List[Order],
        ob: OrderDepth,
        timestamp: int,
        global_ts: int,
    ) -> List[FillRecord]:
        fills: List[FillRecord] = []

        ask_book = {p: abs(v) for p, v in ob.sell_orders.items()}
        bid_book = dict(ob.buy_orders)

        for order in orders:
            if not isinstance(order, Order):
                continue

            if order.quantity > 0:  # BUY
                qty_remaining = order.quantity
                for ask_price in sorted(ask_book):
                    if ask_price > order.price or qty_remaining <= 0:
                        break
                    cur_pos = self.positions.get(product, 0)
                    headroom = self.position_limit - cur_pos
                    if headroom <= 0:
                        break
                    fill_qty = min(qty_remaining, ask_book[ask_price], headroom)
                    if fill_qty <= 0:
                        continue

                    fills.append(FillRecord(timestamp, global_ts, product, ask_price, fill_qty, "BUY"))
                    self._process_fill(product, ask_price, fill_qty, "BUY", timestamp)

                    ask_book[ask_price] -= fill_qty
                    if ask_book[ask_price] == 0:
                        del ask_book[ask_price]
                    qty_remaining -= fill_qty

            elif order.quantity < 0:  # SELL
                qty_remaining = abs(order.quantity)
                for bid_price in sorted(bid_book, reverse=True):
                    if bid_price < order.price or qty_remaining <= 0:
                        break
                    cur_pos = self.positions.get(product, 0)
                    headroom = cur_pos + self.position_limit
                    if headroom <= 0:
                        break
                    fill_qty = min(qty_remaining, bid_book[bid_price], headroom)
                    if fill_qty <= 0:
                        continue

                    fills.append(FillRecord(timestamp, global_ts, product, bid_price, fill_qty, "SELL"))
                    self._process_fill(product, bid_price, fill_qty, "SELL", timestamp)

                    bid_book[bid_price] -= fill_qty
                    if bid_book[bid_price] == 0:
                        del bid_book[bid_price]
                    qty_remaining -= fill_qty

        return fills

    # ── fill accounting ───────────────────────────────────────────────────────

    def _process_fill(self, product: str, price: float, qty: int, side: str, timestamp: int) -> None:
        cur_pos = self.positions.get(product, 0)
        cur_avg = self.avg_costs.get(product, float(price))

        if side == "BUY":
            self.cash -= price * qty
            if cur_pos >= 0:
                new_pos = cur_pos + qty
                self.avg_costs[product] = (cur_pos * cur_avg + qty * price) / new_pos
            else:
                close_qty = min(qty, abs(cur_pos))
                self.realized_pnl += close_qty * (cur_avg - price)
                remaining = qty - close_qty
                new_pos = cur_pos + qty
                if remaining > 0:
                    self.avg_costs[product] = float(price)
                elif new_pos == 0:
                    self.avg_costs[product] = 0.0
            self.positions[product] = cur_pos + qty
            self._track_lifecycle(product, price, qty, "BUY", timestamp)

        else:  # SELL
            self.cash += price * qty
            if cur_pos <= 0:
                abs_pos = abs(cur_pos)
                new_abs = abs_pos + qty
                self.avg_costs[product] = (abs_pos * cur_avg + qty * price) / new_abs
            else:
                close_qty = min(qty, cur_pos)
                self.realized_pnl += close_qty * (price - cur_avg)
                remaining = qty - close_qty
                new_pos = cur_pos - qty
                if remaining > 0:
                    self.avg_costs[product] = float(price)
                elif new_pos == 0:
                    self.avg_costs[product] = 0.0
            self.positions[product] = cur_pos - qty
            self._track_lifecycle(product, price, qty, "SELL", timestamp)

    # ── FIFO trade lifecycle ──────────────────────────────────────────────────

    def _track_lifecycle(self, product: str, price: int, qty: int, side: str, timestamp: int) -> None:
        if product not in self._open_lots:
            self._open_lots[product] = deque()

        lots = self._open_lots[product]
        lot_side = "LONG" if side == "BUY" else "SHORT"
        opposite = "SHORT" if side == "BUY" else "LONG"

        remaining = qty
        # Close opposite lots first (FIFO)
        while remaining > 0 and lots and lots[0]["direction"] == opposite:
            lot = lots[0]
            close_qty = min(remaining, lot["qty"])
            pnl = (
                (price - lot["price"]) * close_qty
                if lot["direction"] == "LONG"
                else (lot["price"] - price) * close_qty
            )
            lc = TradeLifecycle(
                id=self._trade_id,
                product=product,
                direction=lot["direction"],
                open_ts=lot["ts"],
                open_price=lot["price"],
                quantity=close_qty,
            )
            lc.close_ts = timestamp
            lc.close_price = price
            lc.pnl = round(pnl, 4)
            lc.status = "closed"
            self.result.trade_lifecycles.append(lc)
            self._trade_id += 1

            lot["qty"] -= close_qty
            if lot["qty"] == 0:
                lots.popleft()
            remaining -= close_qty

        # Remainder opens a new lot
        if remaining > 0:
            lots.append({"direction": lot_side, "price": price, "qty": remaining, "ts": timestamp})

    def _finalise_open_trades(self) -> None:
        for product, lots in self._open_lots.items():
            for lot in lots:
                lc = TradeLifecycle(
                    id=self._trade_id,
                    product=product,
                    direction=lot["direction"],
                    open_ts=lot["ts"],
                    open_price=lot["price"],
                    quantity=lot["qty"],
                )
                lc.status = "open"
                self.result.trade_lifecycles.append(lc)
                self._trade_id += 1


# ── OHLCV builder ─────────────────────────────────────────────────────────────

def build_ohlcv(
    prices_df: pd.DataFrame,
    trades_df: Optional[pd.DataFrame],
    interval: int,
) -> Dict[str, List[dict]]:
    """Aggregate mid_price ticks into OHLCV candles per product."""
    result: Dict[str, List[dict]] = {}

    # Ensure global_ts column exists
    if "global_ts" not in prices_df.columns:
        if "day" in prices_df.columns:
            prices_df = prices_df.copy()
            prices_df["global_ts"] = (
                (prices_df["day"].astype(int) + 1) * 1_000_000
                + prices_df["timestamp"].astype(int)
            )
        else:
            prices_df = prices_df.copy()
            prices_df["global_ts"] = prices_df["timestamp"].astype(int)

    has_trades = trades_df is not None and not trades_df.empty

    if has_trades and "global_ts" not in trades_df.columns:
        trades_df = trades_df.copy()
        if "day" in trades_df.columns:
            trades_df["global_ts"] = (
                (trades_df["day"].astype(int) + 1) * 1_000_000
                + trades_df["timestamp"].astype(int)
            )
        else:
            trades_df["global_ts"] = trades_df["timestamp"].astype(int)

    for product in prices_df["product"].unique():
        prod = prices_df[prices_df["product"] == product].sort_values("global_ts")
        if prod.empty:
            continue

        min_gts = int(prod["global_ts"].min())
        max_gts = int(prod["global_ts"].max())

        candles: List[dict] = []
        for start in range(min_gts, max_gts + interval, interval):
            end = start + interval
            window = prod[(prod["global_ts"] >= start) & (prod["global_ts"] < end)]
            if window.empty:
                continue

            mid = window["mid_price"].dropna()
            if mid.empty:
                continue

            volume = 0
            if has_trades:
                tw = trades_df[
                    (trades_df["symbol"] == product)
                    & (trades_df["global_ts"] >= start)
                    & (trades_df["global_ts"] < end)
                ]
                volume = int(tw["quantity"].sum()) if not tw.empty else 0

            # Store original timestamp for display alongside global_ts
            orig_start = int(window.iloc[0]["timestamp"])

            candles.append({
                "time": start,          # global_ts (used as x-axis key)
                "orig_time": orig_start,
                "open": round(float(mid.iloc[0]), 2),
                "high": round(float(mid.max()), 2),
                "low": round(float(mid.min()), 2),
                "close": round(float(mid.iloc[-1]), 2),
                "volume": volume,
            })

        result[product] = candles

    return result
