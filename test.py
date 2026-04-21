from pathlib import Path

code = r'''import json
from datamodel import Order, TradingState


class Trader:
    # Safer USAR breakout strategy:
    # - long only
    # - no add-on pyramiding
    # - earlier weakness exits
    # - optional end-of-session flatten if timestamp exists

    TARGET_PRODUCT = "USAR"
    LIMIT = 50

    OPENING_TICKS = 24
    WARMUP = 8

    BREAKOUT_BUFFER = 0.01
    VWAP_BUFFER = 0.00
    EMA_ALPHA = 0.15

    ENTRY_QTY = 10
    EXIT_QTY = 10

    LIQ_MULT_MIN = 1.00
    BID_ASK_IMBALANCE = 1.00

    STOP_BUFFER = 0.06
    VWAP_FAIL_BUFFER = 0.02
    TRAIL_BUFFER = 0.05

    TP1_R = 0.8
    TP2_R = 1.5

    # Set this if your engine has an intraday timestamp scale you know.
    # If unknown, leave as None and the rule is skipped.
    FORCE_FLATTEN_TIMESTAMP = None

    @staticmethod
    def _liq(best_bid_sz: int, best_ask_sz: int) -> float:
        return float(max(best_bid_sz, 0) + max(best_ask_sz, 0))

    def run(self, state: TradingState) -> tuple:
        data = json.loads(state.traderData) if state.traderData else {}
        result = {}

        for product, od in state.order_depths.items():
            if self.TARGET_PRODUCT is not None and product != self.TARGET_PRODUCT:
                result[product] = []
                continue

            best_bid = max(od.buy_orders) if od.buy_orders else None
            best_ask = min(od.sell_orders) if od.sell_orders else None
            if best_bid is None or best_ask is None:
                result[product] = []
                continue

            best_bid_sz = od.buy_orders[best_bid]
            best_ask_sz = abs(od.sell_orders[best_ask])
            mid = (best_bid + best_ask) / 2.0
            liquidity = self._liq(best_bid_sz, best_ask_sz)

            # keys
            n_k = f"{product}_n"
            or_high_k = f"{product}_or_high"
            or_low_k = f"{product}_or_low"
            or_locked_k = f"{product}_or_locked"
            open_liq_sum_k = f"{product}_open_liq_sum"
            avg_open_liq_k = f"{product}_avg_open_liq"
            pv_sum_k = f"{product}_pv_sum"
            vol_sum_k = f"{product}_vol_sum"
            vwap_k = f"{product}_vwap"
            ema_k = f"{product}_ema"

            entry_k = f"{product}_entry"
            stop_k = f"{product}_stop"
            risk_k = f"{product}_risk"
            tp1_k = f"{product}_tp1_done"
            tp2_k = f"{product}_tp2_done"

            data.setdefault(n_k, 0)
            data.setdefault(or_high_k, mid)
            data.setdefault(or_low_k, mid)
            data.setdefault(or_locked_k, False)
            data.setdefault(open_liq_sum_k, 0.0)
            data.setdefault(avg_open_liq_k, liquidity)
            data.setdefault(pv_sum_k, 0.0)
            data.setdefault(vol_sum_k, 0.0)
            data.setdefault(vwap_k, mid)
            data.setdefault(ema_k, mid)

            data.setdefault(entry_k, None)
            data.setdefault(stop_k, None)
            data.setdefault(risk_k, None)
            data.setdefault(tp1_k, False)
            data.setdefault(tp2_k, False)

            # update stats
            data[n_k] += 1
            n = data[n_k]

            data[pv_sum_k] += mid * max(liquidity, 1.0)
            data[vol_sum_k] += max(liquidity, 1.0)
            data[vwap_k] = data[pv_sum_k] / max(data[vol_sum_k], 1.0)
            data[ema_k] = self.EMA_ALPHA * mid + (1.0 - self.EMA_ALPHA) * data[ema_k]

            vwap = data[vwap_k]
            ema = data[ema_k]

            if not data[or_locked_k]:
                data[or_high_k] = max(data[or_high_k], mid)
                data[or_low_k] = min(data[or_low_k], mid)
                data[open_liq_sum_k] += liquidity

                if n >= self.OPENING_TICKS:
                    data[or_locked_k] = True
                    data[avg_open_liq_k] = data[open_liq_sum_k] / max(self.OPENING_TICKS, 1)

                result[product] = []
                continue

            if n < self.OPENING_TICKS + self.WARMUP:
                result[product] = []
                continue

            pos = state.position.get(product, 0)
            buy_cap = self.LIMIT - pos
            sell_cap = self.LIMIT + pos

            or_high = data[or_high_k]
            avg_open_liq = max(data[avg_open_liq_k], 1.0)

            entry_price = data[entry_k]
            stop_price = data[stop_k]
            risk = data[risk_k]

            orders = []

            # optional session flatten
            if self.FORCE_FLATTEN_TIMESTAMP is not None:
                ts = getattr(state, "timestamp", None)
                if ts is not None and ts >= self.FORCE_FLATTEN_TIMESTAMP and pos > 0:
                    qty = min(pos, sell_cap, best_bid_sz)
                    if qty > 0:
                        orders.append(Order(product, best_bid, -qty))
                    data[entry_k] = None
                    data[stop_k] = None
                    data[risk_k] = None
                    data[tp1_k] = False
                    data[tp2_k] = False
                    result[product] = orders
                    continue

            # entry
            breakout_ok = (
                mid >= or_high + self.BREAKOUT_BUFFER
                and mid >= vwap + self.VWAP_BUFFER
                and liquidity >= avg_open_liq * self.LIQ_MULT_MIN
                and best_bid_sz >= best_ask_sz * self.BID_ASK_IMBALANCE
            )

            if pos == 0 and buy_cap > 0 and breakout_ok:
                qty = min(best_ask_sz, buy_cap, self.ENTRY_QTY)
                if qty > 0:
                    orders.append(Order(product, best_ask, qty))
                    assumed_entry = best_ask
                    initial_stop = min(or_high - self.STOP_BUFFER, vwap - self.STOP_BUFFER)
                    risk_per_share = max(assumed_entry - initial_stop, 0.05)

                    data[entry_k] = assumed_entry
                    data[stop_k] = assumed_entry - risk_per_share
                    data[risk_k] = risk_per_share
                    data[tp1_k] = False
                    data[tp2_k] = False

                    pos += qty
                    buy_cap = self.LIMIT - pos
                    sell_cap = self.LIMIT + pos

            # management
            if pos > 0 and entry_price is not None and stop_price is not None and risk is not None:
                tp1_price = entry_price + self.TP1_R * risk
                tp2_price = entry_price + self.TP2_R * risk

                stop_hit = mid <= stop_price
                vwap_fail = mid <= vwap - self.VWAP_FAIL_BUFFER
                ema_fail = mid < ema and mid < vwap

                if stop_hit or vwap_fail or ema_fail:
                    qty = min(pos, sell_cap, best_bid_sz)
                    if qty > 0:
                        orders.append(Order(product, best_bid, -qty))
                    data[entry_k] = None
                    data[stop_k] = None
                    data[risk_k] = None
                    data[tp1_k] = False
                    data[tp2_k] = False
                    result[product] = orders
                    continue

                if (not data[tp1_k]) and mid >= tp1_price:
                    qty = min(max(1, pos // 2), sell_cap, best_bid_sz, self.EXIT_QTY)
                    if qty > 0:
                        orders.append(Order(product, best_bid, -qty))
                        data[tp1_k] = True
                        data[stop_k] = max(data[stop_k], entry_price, ema - self.TRAIL_BUFFER)

                if (not data[tp2_k]) and mid >= tp2_price:
                    qty = min(max(1, pos), sell_cap, best_bid_sz, self.EXIT_QTY)
                    if qty > 0:
                        orders.append(Order(product, best_bid, -qty))
                        data[tp2_k] = True
                        data[stop_k] = max(data[stop_k], ema - self.TRAIL_BUFFER)

                if data[tp1_k]:
                    data[stop_k] = max(data[stop_k], ema - self.TRAIL_BUFFER, vwap - self.VWAP_FAIL_BUFFER)

            data[f"{product}_last_mid"] = mid
            data[f"{product}_last_vwap"] = vwap
            data[f"{product}_last_ema"] = ema
            data[f"{product}_last_or_high"] = or_high

            result[product] = orders

        return result, 0, json.dumps(data)
'''

path = Path('usar_orb_vwap_strategy_safer.py')
path.write_text(code)
print(path)
