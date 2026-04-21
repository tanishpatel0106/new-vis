export interface OHLCVCandle {
  time: number        // global_ts
  orig_time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface PnLPoint {
  timestamp: number
  global_ts: number
  cash: number
  unrealized_pnl: number
  realized_pnl: number
  total_pnl: number
}

export interface Fill {
  timestamp: number
  global_ts: number
  product: string
  price: number
  quantity: number
  side: 'BUY' | 'SELL'
}

export interface PositionPoint {
  timestamp: number
  global_ts: number
  product: string
  position: number
}

export interface TradeLifecycle {
  id: number
  product: string
  direction: 'LONG' | 'SHORT'
  open_ts: number
  open_price: number
  quantity: number
  close_ts: number | null
  close_price: number | null
  pnl: number | null
  status: 'open' | 'closed'
}

export interface BacktestSummary {
  total_fills: number
  closed_trades: number
  open_trades: number
  final_total_pnl: number
  final_realized_pnl: number
  final_unrealized_pnl: number
}

export interface BacktestResult {
  ohlcv: Record<string, OHLCVCandle[]>
  pnl_history: PnLPoint[]
  order_fills: Fill[]
  positions_history: PositionPoint[]
  trade_lifecycles: TradeLifecycle[]
  products: string[]
  logs: string[]
  summary: BacktestSummary
}

export interface OrderBookLevel {
  price: number
  volume: number
}

export interface OrderBookData {
  product: string
  timestamp: number
  global_ts: number
  bids: OrderBookLevel[]
  asks: OrderBookLevel[]
  mid_price: number | null
  market_trades: { price: number; quantity: number; buyer: string; seller: string }[]
  strategy_fills: Fill[]
}

export interface IndicatorInstance {
  key: string
  id: string
  params: Record<string, number>
  color: string
}
