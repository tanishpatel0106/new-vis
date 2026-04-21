import json
from datamodel import Order, TradingState


class Trader:
    LIMIT = 50        # shares — must match "Position Limit" in Configuration panel

    EMA_ALPHA = 0.04  # EMA speed: ~17-tick half-life (~85 s at 5-second data)
    WARMUP = 30       # ticks before trading while EMA stabilises

    # Dislocation thresholds relative to EMA fair value (dollars)
    THRESH_SMALL = 0.03   # small move  → small order (e.g. 3 cent deviation)
    THRESH_LARGE = 0.08   # large move  → larger order (e.g. 8 cent deviation)

    QTY_SMALL = 3
    QTY_LARGE = 10

    # Inventory skew: per share of current position, bias fair value against inventory
    # This prevents doubling down indefinitely in one direction
    INV_SKEW = 0.015

    def run(self, state: TradingState) -> tuple:
        data = json.loads(state.traderData) if state.traderData else {}
        result = {}

        for product, od in state.order_depths.items():
            best_bid = max(od.buy_orders) if od.buy_orders else None
            best_ask = min(od.sell_orders) if od.sell_orders else None
            if best_bid is None or best_ask is None:
                continue

            mid = (best_bid + best_ask) / 2.0

            ema_k = f"{product}_ema"
            cnt_k = f"{product}_n"
            data.setdefault(ema_k, mid)
            data.setdefault(cnt_k, 0)
            data[ema_k] = self.EMA_ALPHA * mid + (1.0 - self.EMA_ALPHA) * data[ema_k]
            data[cnt_k] += 1

            # Skip until EMA has had time to warm up
            if data[cnt_k] < self.WARMUP:
                result[product] = []
                continue

            fair = data[ema_k]
            pos = state.position.get(product, 0)
            buy_cap = self.LIMIT - pos
            sell_cap = self.LIMIT + pos

            # Adjusted dislocation: skew against inventory so we don't pile on one side
            d = (mid - fair) - pos * self.INV_SKEW

            orders = []

            # ── Buy signals: price below EMA ────────────────────────────────
            if d <= -self.THRESH_LARGE and buy_cap > 0:
                qty = min(abs(od.sell_orders[best_ask]), buy_cap, self.QTY_LARGE)
                if qty > 0:
                    orders.append(Order(product, best_ask, qty))
                    pos += qty
                    buy_cap -= qty
                    sell_cap = self.LIMIT + pos

            elif d <= -self.THRESH_SMALL and buy_cap > 0:
                qty = min(abs(od.sell_orders[best_ask]), buy_cap, self.QTY_SMALL)
                if qty > 0:
                    orders.append(Order(product, best_ask, qty))
                    pos += qty
                    buy_cap -= qty
                    sell_cap = self.LIMIT + pos

            # ── Sell signals: price above EMA ───────────────────────────────
            if d >= self.THRESH_LARGE and sell_cap > 0:
                qty = min(od.buy_orders[best_bid], sell_cap, self.QTY_LARGE)
                if qty > 0:
                    orders.append(Order(product, best_bid, -qty))
                    pos -= qty
                    sell_cap -= qty
                    buy_cap = self.LIMIT - pos

            elif d >= self.THRESH_SMALL and sell_cap > 0:
                qty = min(od.buy_orders[best_bid], sell_cap, self.QTY_SMALL)
                if qty > 0:
                    orders.append(Order(product, best_bid, -qty))
                    pos -= qty
                    sell_cap -= qty
                    buy_cap = self.LIMIT - pos

            result[product] = orders

        return result, 0, json.dumps(data)
