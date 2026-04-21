"""
IMC Prosperity-compatible datamodel.
Strategies can `from datamodel import Order, OrderDepth, TradingState, Trade`.
sell_orders uses negative volumes (Prosperity convention).
"""
from __future__ import annotations
from typing import Dict, List, Optional, Any

Symbol = str
Product = str
Position = int


class Order:
    def __init__(self, symbol: Symbol, price: float, quantity: int) -> None:
        self.symbol = symbol
        self.price = price
        self.quantity = quantity  # positive = buy, negative = sell

    def __str__(self) -> str:
        return f"({self.symbol}, {self.price}, {self.quantity})"

    def __repr__(self) -> str:
        return f"Order({self.symbol!r}, {self.price}, {self.quantity})"


class OrderDepth:
    def __init__(self) -> None:
        self.buy_orders: Dict[float, int] = {}   # price -> positive volume
        self.sell_orders: Dict[float, int] = {}  # price -> negative volume


class Trade:
    def __init__(
        self,
        symbol: Symbol,
        price: float,
        quantity: int,
        buyer: str = "",
        seller: str = "",
        timestamp: int = 0,
    ) -> None:
        self.symbol = symbol
        self.price = price
        self.quantity = quantity
        self.buyer = buyer
        self.seller = seller
        self.timestamp = timestamp

    def __str__(self) -> str:
        return f"({self.symbol}, {self.price}, {self.quantity}, {self.buyer}, {self.seller})"


class Listing:
    def __init__(self, symbol: Symbol, product: Product, denomination: Product) -> None:
        self.symbol = symbol
        self.product = product
        self.denomination = denomination


class ConversionObservation:
    def __init__(
        self,
        bidPrice: float = 0,
        askPrice: float = 0,
        transportFees: float = 0,
        exportTariff: float = 0,
        importTariff: float = 0,
        sugarPrice: float = 0,
        sunlightIndex: float = 0,
    ) -> None:
        self.bidPrice = bidPrice
        self.askPrice = askPrice
        self.transportFees = transportFees
        self.exportTariff = exportTariff
        self.importTariff = importTariff
        self.sugarPrice = sugarPrice
        self.sunlightIndex = sunlightIndex


class Observation:
    def __init__(
        self,
        plainValueObservations: Optional[Dict[str, int]] = None,
        conversionObservations: Optional[Dict[str, ConversionObservation]] = None,
    ) -> None:
        self.plainValueObservations: Dict[str, int] = plainValueObservations or {}
        self.conversionObservations: Dict[str, ConversionObservation] = (
            conversionObservations or {}
        )


class TradingState:
    def __init__(
        self,
        traderData: str,
        timestamp: int,
        listings: Dict[Symbol, Listing],
        order_depths: Dict[Symbol, OrderDepth],
        own_trades: Dict[Symbol, List[Trade]],
        market_trades: Dict[Symbol, List[Trade]],
        position: Dict[Product, Position],
        observations: Observation,
    ) -> None:
        self.traderData = traderData
        self.timestamp = timestamp
        self.listings = listings
        self.order_depths = order_depths
        self.own_trades = own_trades
        self.market_trades = market_trades
        self.position = position
        self.observations = observations

    def __str__(self) -> str:
        return (
            f"TradingState(ts={self.timestamp}, "
            f"products={list(self.order_depths.keys())}, "
            f"pos={self.position})"
        )


class ProsperityEncoder:
    def encode(self, obj: Any) -> str:
        import json

        def default(o: Any) -> Any:
            if hasattr(o, "__dict__"):
                return o.__dict__
            return str(o)

        return json.dumps(obj, default=default)
