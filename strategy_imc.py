from typing import Any
import json
import math
from datamodel import Order, TradingState, Symbol


class ProsperityEncoder(json.JSONEncoder):
    def default(self, obj):
        if hasattr(obj, "to_dict"):
            return obj.to_dict()
        return super().default(obj)


class Logger:
    def __init__(self) -> None:
        self.logs = ""
        self.max_log_length = 3750

    def print(self, *objects: Any, sep: str = " ", end: str = "\n") -> None:
        self.logs += sep.join(map(str, objects)) + end

    def flush(self, state: TradingState, orders: dict, conversions: int, trader_data: str) -> None:
        # Silenced in backtester context — output would go to server stdout, not the UI.
        self.logs = ""

    def compress_state(self, state, trader_data):
        return [state.timestamp, trader_data,
            self.compress_listings(state.listings), self.compress_order_depths(state.order_depths),
            self.compress_trades(state.own_trades), self.compress_trades(state.market_trades),
            state.position, self.compress_observations(state.observations)]

    def compress_listings(self, listings):
        return [[l.symbol, l.product, l.denomination] for l in listings.values()]

    def compress_order_depths(self, order_depths):
        return {s: [od.buy_orders, od.sell_orders] for s, od in order_depths.items()}

    def compress_trades(self, trades):
        return [[t.symbol, t.price, t.quantity, t.buyer, t.seller, t.timestamp]
                for arr in trades.values() for t in arr]

    def compress_observations(self, observations):
        conv = {}
        for product, o in observations.conversionObservations.items():
            conv[product] = [o.bidPrice, o.askPrice, o.transportFees,
                             o.exportTariff, o.importTariff, o.sugarPrice, o.sunlightIndex]
        return [observations.plainValueObservations, conv]

    def compress_orders(self, orders):
        return [[o.symbol, o.price, o.quantity] for arr in orders.values() for o in arr]

    def to_json(self, value):
        return json.dumps(value, cls=ProsperityEncoder, separators=(",", ":"))

    def truncate(self, value, max_length):
        if len(value) <= max_length:
            return value
        return value[:max_length - 3] + "..."


logger = Logger()


class Trader:
    LIMIT = 80

    # -----------------------------
    # INTARIAN_PEPPER_ROOT
    # -----------------------------
    PEPPER_TAKE_THRESHOLD = 7
    PEPPER_BID_OFFSET = 1
    PEPPER_FALLBACK_FROM_ASK = 2

    PEPPER_CORE_LONG = 60
    PEPPER_SWING_MAX = 20

    PEPPER_SELL_EDGE = 5
    PEPPER_PASSIVE_ASK_EDGE = 3
    PEPPER_MAX_PASSIVE = 20

    PEPPER_REBUY_DROP = 5
    PEPPER_REBUY_COOLDOWN = 800

    # -----------------------------
    # ASH_COATED_OSMIUM
    # -----------------------------
    OSM_FAIR_SEED = 10001.0
    OSM_EMA_ALPHA = 0.18
    OSM_TAKE_THRESHOLD = 2
    OSM_INV_SKEW_SPACE = 55.0
    OSM_INV_SKEW_MULT = 1.5
    OSM_REV_MULT = 1.55
    OSM_PASSIVE_SIZE = 35
    OSM_SHORT_GUARD = -40
    OSM_STRONG_EDGE = 3.0

    def run(self, state: TradingState) -> tuple:
        result = {}

        data = json.loads(state.traderData) if state.traderData else {}

        data.setdefault("PEPPER_BASE", None)
        data.setdefault("OSM_FAIR", self.OSM_FAIR_SEED)
        data.setdefault("LAST_TS", -1)

        data.setdefault("PEPPER_LAST_SWING_SELL_TS", -10**9)
        data.setdefault("PEPPER_LAST_SWING_SELL_PX", None)
        data.setdefault("PEPPER_SWING_OUT", 0)

        # reset on new day / wrapped timestamp
        if state.timestamp < data["LAST_TS"]:
            data["PEPPER_BASE"] = None
            data["OSM_FAIR"] = self.OSM_FAIR_SEED
            data["PEPPER_LAST_SWING_SELL_TS"] = -10**9
            data["PEPPER_LAST_SWING_SELL_PX"] = None
            data["PEPPER_SWING_OUT"] = 0

        data["LAST_TS"] = state.timestamp

        for product in ["ASH_COATED_OSMIUM", "INTARIAN_PEPPER_ROOT"]:
            if product not in state.order_depths:
                continue

            od = state.order_depths[product]
            orders: list = []

            if not od.sell_orders and not od.buy_orders:
                result[product] = orders
                continue

            best_ask = min(od.sell_orders) if od.sell_orders else None
            best_bid = max(od.buy_orders) if od.buy_orders else None

            if best_bid is not None and best_ask is not None:
                mid = (best_bid + best_ask) / 2.0
            elif best_bid is not None:
                mid = float(best_bid)
            else:
                mid = float(best_ask)

            pos = state.position.get(product, 0)
            buy_cap = self.LIMIT - pos
            sell_cap = self.LIMIT + pos

            if product == "INTARIAN_PEPPER_ROOT":
                # deterministic drift fair
                est_base = round((mid - 0.001 * state.timestamp) / 1000.0) * 1000
                if data["PEPPER_BASE"] is None or abs(est_base - data["PEPPER_BASE"]) >= 500:
                    data["PEPPER_BASE"] = est_base

                fair = data["PEPPER_BASE"] + 0.001 * state.timestamp

                # 1) Build / maintain only the core long aggressively
                if od.sell_orders:
                    core_deficit = max(0, self.PEPPER_CORE_LONG - pos)
                    for ask, vol in sorted(od.sell_orders.items()):
                        if core_deficit <= 0 or buy_cap <= 0:
                            break
                        if ask <= fair + self.PEPPER_TAKE_THRESHOLD:
                            qty = min(-vol, buy_cap, core_deficit)
                            if qty > 0:
                                orders.append(Order(product, ask, qty))
                                pos += qty
                                buy_cap -= qty
                                sell_cap = self.LIMIT + pos
                                core_deficit -= qty

                # 2) Rebuy swing inventory only after a real dip and cooldown
                last_swing_sell_px = data["PEPPER_LAST_SWING_SELL_PX"]
                can_rebuy_swing = (
                    data["PEPPER_SWING_OUT"] > 0
                    and best_ask is not None
                    and last_swing_sell_px is not None
                    and state.timestamp - data["PEPPER_LAST_SWING_SELL_TS"] >= self.PEPPER_REBUY_COOLDOWN
                    and (
                        best_ask <= last_swing_sell_px - self.PEPPER_REBUY_DROP
                        or best_ask <= fair + 1
                    )
                )

                if can_rebuy_swing and od.sell_orders:
                    for ask, vol in sorted(od.sell_orders.items()):
                        if buy_cap <= 0 or data["PEPPER_SWING_OUT"] <= 0:
                            break
                        if ask <= last_swing_sell_px - self.PEPPER_REBUY_DROP or ask <= fair + 1:
                            qty = min(-vol, buy_cap, data["PEPPER_SWING_OUT"])
                            if qty > 0:
                                orders.append(Order(product, ask, qty))
                                pos += qty
                                buy_cap -= qty
                                sell_cap = self.LIMIT + pos
                                data["PEPPER_SWING_OUT"] -= qty

                # 3) Sell only the swing sleeve into rich bids
                if od.buy_orders and pos > self.PEPPER_CORE_LONG:
                    for bid, vol in sorted(od.buy_orders.items(), reverse=True):
                        swing_room = min(
                            pos - self.PEPPER_CORE_LONG,
                            self.PEPPER_SWING_MAX - data["PEPPER_SWING_OUT"]
                        )
                        if sell_cap <= 0 or swing_room <= 0:
                            break
                        if bid >= fair + self.PEPPER_SELL_EDGE:
                            qty = min(vol, sell_cap, swing_room)
                            if qty > 0:
                                orders.append(Order(product, bid, -qty))
                                pos -= qty
                                sell_cap -= qty
                                buy_cap = self.LIMIT - pos
                                data["PEPPER_SWING_OUT"] += qty
                                data["PEPPER_LAST_SWING_SELL_TS"] = state.timestamp
                                data["PEPPER_LAST_SWING_SELL_PX"] = bid

                # 4) Passive bid only for rebuilding core or cautiously refilling swing
                if buy_cap > 0:
                    if pos < self.PEPPER_CORE_LONG:
                        if best_bid is not None:
                            bid_px = min(int(best_bid + self.PEPPER_BID_OFFSET), int(math.floor(fair - 1)))
                        else:
                            ref_ask = best_ask if best_ask is not None else fair + 8
                            bid_px = int(min(ref_ask - self.PEPPER_FALLBACK_FROM_ASK, math.floor(fair - 1)))

                        passive_buy = min(buy_cap, 25)
                        if passive_buy > 0:
                            orders.append(Order(product, bid_px, passive_buy))

                    elif data["PEPPER_SWING_OUT"] > 0 and best_bid is not None and best_bid <= fair:
                        bid_px = min(int(best_bid + 1), int(math.floor(fair)))
                        passive_buy = min(buy_cap, data["PEPPER_SWING_OUT"], 12)
                        if passive_buy > 0:
                            orders.append(Order(product, bid_px, passive_buy))

                # 5) Passive ask only for excess over core, not for the core itself
                if sell_cap > 0 and pos > self.PEPPER_CORE_LONG:
                    swing_room = min(
                        pos - self.PEPPER_CORE_LONG,
                        self.PEPPER_SWING_MAX - data["PEPPER_SWING_OUT"]
                    )
                    if swing_room > 0:
                        if best_ask is not None:
                            ask_px = max(int(best_ask - 1), int(math.ceil(fair + self.PEPPER_PASSIVE_ASK_EDGE)))
                        else:
                            ask_px = int(math.ceil(fair + self.PEPPER_PASSIVE_ASK_EDGE))

                        passive_sell = min(sell_cap, self.PEPPER_MAX_PASSIVE, swing_room)
                        if passive_sell > 0:
                            orders.append(Order(product, ask_px, -passive_sell))

            else:
                # Faster and stronger osmium mean reversion
                osm_fair = data["OSM_FAIR"]
                osm_fair = self.OSM_EMA_ALPHA * mid + (1.0 - self.OSM_EMA_ALPHA) * osm_fair
                data["OSM_FAIR"] = osm_fair

                dislocation = mid - osm_fair
                strong_sell = dislocation >= self.OSM_STRONG_EDGE
                strong_buy = dislocation <= -self.OSM_STRONG_EDGE

                inv_skew = (pos / self.OSM_INV_SKEW_SPACE) * self.OSM_INV_SKEW_MULT
                rev_skew = dislocation * self.OSM_REV_MULT
                total_skew = inv_skew + rev_skew

                raw_bid = math.floor(osm_fair - 1 - total_skew)
                raw_ask = math.ceil(osm_fair + 1 - total_skew)

                if best_bid is not None:
                    bid_px = min(best_bid + 1, raw_bid)
                else:
                    bid_px = raw_bid

                if best_ask is not None:
                    ask_px = max(best_ask - 1, raw_ask)
                else:
                    ask_px = raw_ask

                # Aggressive buy on cheap asks
                if od.sell_orders:
                    buy_thresh = osm_fair - (1 if strong_buy else self.OSM_TAKE_THRESHOLD)
                    max_take_buy = 40 if strong_buy else 25

                    for ask, vol in sorted(od.sell_orders.items()):
                        if buy_cap <= 0:
                            break
                        if ask <= buy_thresh:
                            qty = min(-vol, buy_cap, max_take_buy)
                            if qty > 0:
                                orders.append(Order(product, ask, qty))
                                pos += qty
                                buy_cap -= qty
                                sell_cap = self.LIMIT + pos

                # Aggressive sell on rich bids
                if od.buy_orders:
                    sell_thresh = osm_fair + (1 if strong_sell else self.OSM_TAKE_THRESHOLD)
                    max_take_sell = 40 if strong_sell else 25

                    for bid, vol in sorted(od.buy_orders.items(), reverse=True):
                        if sell_cap <= 0:
                            break
                        if bid >= sell_thresh:
                            qty = min(vol, sell_cap, max_take_sell)
                            if qty > 0:
                                orders.append(Order(product, bid, -qty))
                                pos -= qty
                                sell_cap -= qty
                                buy_cap = self.LIMIT - pos

                passive_buy_size = min(buy_cap, self.OSM_PASSIVE_SIZE)
                passive_sell_size = min(sell_cap, self.OSM_PASSIVE_SIZE)

                # One-sided pressure when clearly displaced
                if strong_sell:
                    bid_px -= 1
                    ask_px -= 1
                    passive_buy_size = min(buy_cap, 10)
                    passive_sell_size = min(sell_cap, self.OSM_PASSIVE_SIZE + 10)

                elif strong_buy:
                    bid_px += 1
                    ask_px += 1
                    passive_buy_size = min(buy_cap, self.OSM_PASSIVE_SIZE + 10)
                    passive_sell_size = min(sell_cap, 10)

                # Inventory guards
                if pos <= self.OSM_SHORT_GUARD:
                    passive_sell_size = 0
                if pos >= 60:
                    passive_buy_size = min(passive_buy_size, 10)

                if best_ask is not None:
                    bid_px = min(bid_px, best_ask - 1)
                if best_bid is not None:
                    ask_px = max(ask_px, best_bid + 1)
                if bid_px >= ask_px:
                    bid_px = ask_px - 1

                if passive_buy_size > 0:
                    orders.append(Order(product, int(bid_px), passive_buy_size))

                if passive_sell_size > 0:
                    orders.append(Order(product, int(ask_px), -passive_sell_size))

            result[product] = orders

        trader_data = json.dumps(data)
        logger.flush(state, result, 0, trader_data)
        return result, 0, trader_data
