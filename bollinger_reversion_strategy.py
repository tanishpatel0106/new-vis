import json
import math
from datamodel import Order, TradingState


class Trader:
    LIMIT = 50              # must match configuration panel

    WINDOW = 30             # rolling window for Bollinger stats
    WARMUP = 30             # minimum ticks before trading
    MIN_STD = 0.01          # avoid division-by-zero / tiny-band overtrading

    ENTRY_Z_SMALL = 0.80    # mild band breach
    ENTRY_Z_LARGE = 1.60    # strong band breach
    EXIT_Z = 0.35           # flatten / lean out near the mean

    QTY_SMALL = 3
    QTY_LARGE = 10
    QTY_EXIT = 10

    INV_SKEW_Z = 0.015      # inventory penalty in z-score units per share

    @staticmethod
    def _mean(xs: list[float]) -> float:
        return sum(xs) / len(xs)

    @staticmethod
    def _std(xs: list[float], mean: float) -> float:
        if len(xs) < 2:
            return 0.0
        var = sum((x - mean) ** 2 for x in xs) / len(xs)
        return math.sqrt(var)

    def run(self, state: TradingState) -> tuple:
        data = json.loads(state.traderData) if state.traderData else {}
        result = {}

        for product, od in state.order_depths.items():
            best_bid = max(od.buy_orders) if od.buy_orders else None
            best_ask = min(od.sell_orders) if od.sell_orders else None

            if best_bid is None or best_ask is None:
                continue

            mid = (best_bid + best_ask) / 2.0

            hist_k = f"{product}_mid_hist"
            data.setdefault(hist_k, [])
            data[hist_k].append(mid)

            # keep only the latest WINDOW observations
            if len(data[hist_k]) > self.WINDOW:
                data[hist_k] = data[hist_k][-self.WINDOW:]

            # wait until window has enough data
            if len(data[hist_k]) < max(self.WINDOW, self.WARMUP):
                result[product] = []
                continue

            hist = data[hist_k]
            mean = self._mean(hist)
            std = max(self._std(hist, mean), self.MIN_STD)

            pos = state.position.get(product, 0)
            buy_cap = self.LIMIT - pos
            sell_cap = self.LIMIT + pos

            # Positive z => price rich vs rolling mean
            raw_z = (mid - mean) / std

            # Push signal against inventory so the strategy naturally de-risks
            signal_z = raw_z + pos * self.INV_SKEW_Z

            orders = []

            # -----------------------------------------------------------------
            # Exit / reduce inventory when price comes back near the mean
            # -----------------------------------------------------------------
            if abs(raw_z) <= self.EXIT_Z:
                if pos > 0 and sell_cap > 0 and best_bid is not None:
                    qty = min(pos, sell_cap, od.buy_orders[best_bid], self.QTY_EXIT)
                    if qty > 0:
                        orders.append(Order(product, best_bid, -qty))
                        pos -= qty
                        buy_cap = self.LIMIT - pos
                        sell_cap = self.LIMIT + pos

                elif pos < 0 and buy_cap > 0 and best_ask is not None:
                    qty = min(-pos, buy_cap, abs(od.sell_orders[best_ask]), self.QTY_EXIT)
                    if qty > 0:
                        orders.append(Order(product, best_ask, qty))
                        pos += qty
                        buy_cap = self.LIMIT - pos
                        sell_cap = self.LIMIT + pos

            # -----------------------------------------------------------------
            # Entry logic: fade excursions outside the Bollinger bands
            # Buy when price is too cheap; sell when price is too rich.
            # -----------------------------------------------------------------
            if signal_z <= -self.ENTRY_Z_LARGE and buy_cap > 0:
                qty = min(abs(od.sell_orders[best_ask]), buy_cap, self.QTY_LARGE)
                if qty > 0:
                    orders.append(Order(product, best_ask, qty))
                    pos += qty
                    buy_cap = self.LIMIT - pos
                    sell_cap = self.LIMIT + pos

            elif signal_z <= -self.ENTRY_Z_SMALL and buy_cap > 0:
                qty = min(abs(od.sell_orders[best_ask]), buy_cap, self.QTY_SMALL)
                if qty > 0:
                    orders.append(Order(product, best_ask, qty))
                    pos += qty
                    buy_cap = self.LIMIT - pos
                    sell_cap = self.LIMIT + pos

            if signal_z >= self.ENTRY_Z_LARGE and sell_cap > 0:
                qty = min(od.buy_orders[best_bid], sell_cap, self.QTY_LARGE)
                if qty > 0:
                    orders.append(Order(product, best_bid, -qty))
                    pos -= qty
                    buy_cap = self.LIMIT - pos
                    sell_cap = self.LIMIT + pos

            elif signal_z >= self.ENTRY_Z_SMALL and sell_cap > 0:
                qty = min(od.buy_orders[best_bid], sell_cap, self.QTY_SMALL)
                if qty > 0:
                    orders.append(Order(product, best_bid, -qty))
                    pos -= qty
                    buy_cap = self.LIMIT - pos
                    sell_cap = self.LIMIT + pos

            result[product] = orders

            # Optional diagnostics
            data[f"{product}_last_mean"] = mean
            data[f"{product}_last_std"] = std
            data[f"{product}_last_z"] = raw_z
            data[f"{product}_last_signal_z"] = signal_z

        return result, 0, json.dumps(data)
